import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  cancelQueuedSession,
  defaultCachePath,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
  prepareRuntime,
  runCacheCleanup,
  sessionEvents,
  startMinecraftSession,
  stopMinecraftSession,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const startedSessions = new Set();

async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function writeDummyGameFiles(cachePath, { eula = false } = {}) {
  const versionDir = path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION);
  await fs.mkdir(versionDir, { recursive: true });
  await fs.mkdir(path.join(cachePath, "libraries"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "assets"), { recursive: true });
  await fs.writeFile(path.join(versionDir, "client.jar"), "dummy-client");
  await fs.writeFile(path.join(versionDir, "server.jar"), "dummy-server");
  if (eula) {
    await fs.writeFile(path.join(cachePath, "eula-accepted.json"), `${JSON.stringify({ accepted: true })}\n`);
  }
}

async function linkSharedGameFiles(cachePath) {
  const shared = defaultCachePath();
  await fs.mkdir(cachePath, { recursive: true });
  for (const name of ["versions", "libraries", "assets"]) {
    const source = path.join(shared, name);
    const dest = path.join(cachePath, name);
    if (!fsSync.existsSync(source)) {
      throw new Error(`Shared game-file cache is missing ${source}`);
    }
    if (!fsSync.existsSync(dest)) await fs.symlink(source, dest);
  }
}

async function readyServerCache() {
  const cachePath = await tempDir("minecraft-session-ready-");
  const sharedJar = path.join(defaultCachePath(), "versions", TARGET_MINECRAFT_VERSION, "server.jar");
  if (!fsSync.existsSync(sharedJar)) {
    const downloaded = await prepareRuntime({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: defaultCachePath(),
      downloadMissingGameFiles: true,
    });
    assert.equal(downloaded.ok, true, downloaded.error?.message);
  }
  await linkSharedGameFiles(cachePath);
  const accepted = await acceptRuntimeEula({ cachePath, confirmed: true });
  assert.equal(accepted.ok, true);
  const prepared = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(prepared.status, "ready", prepared.help);
  return cachePath;
}

async function waitForState(sessionId, wanted, budgetMs = 120_000) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : [wanted]);
  const started = Date.now();
  let last = null;
  while (Date.now() - started < budgetMs) {
    last = await getMinecraftSession({ sessionId });
    if (last.ok && wantedSet.has(last.state)) return last;
    if (last.ok && ["stopped", "stopped-without-save", "cancelled", "crashed"].includes(last.state) && !wantedSet.has(last.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${sessionId} to reach ${[...wantedSet].join("|")}; last=${JSON.stringify(last)}`);
}

async function stopIfLive(sessionId) {
  if (!sessionId) return;
  const snap = await getMinecraftSession({ sessionId });
  if (!snap.ok) return;
  if (["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snap.state)) {
    if (snap.state === "queued") await cancelQueuedSession({ sessionId });
    else await stopMinecraftSession({ sessionId });
  }
}

test.afterEach(async () => {
  for (const sessionId of [...startedSessions]) {
    try {
      await stopIfLive(sessionId);
    } catch {
      // Later tests still need a clean live-session slot.
    }
    startedSessions.delete(sessionId);
  }
  const live = await getMinecraftSession({});
  if (live.ok && live.sessionId) await stopIfLive(live.sessionId);
});

function sha1(buffer) {
  return crypto.createHash("sha1").update(buffer).digest("hex");
}

async function withDownloadServer({ failFirst = 0, alwaysFail = false } = {}, worker) {
  const client = Buffer.from("client-bytes");
  const serverJar = Buffer.from("server-bytes");
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    if (alwaysFail || hits <= failFirst) {
      res.writeHead(503);
      res.end("interrupted");
      return;
    }
    const host = `http://127.0.0.1:${server.address().port}`;
    if (req.url === "/manifest.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        versions: [{ id: TARGET_MINECRAFT_VERSION, url: `${host}/version.json` }],
      }));
      return;
    }
    if (req.url === "/version.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: TARGET_MINECRAFT_VERSION,
        downloads: {
          client: { url: `${host}/client.jar`, sha1: sha1(client), size: client.length },
          server: { url: `${host}/server.jar`, sha1: sha1(serverJar), size: serverJar.length },
        },
        libraries: [],
      }));
      return;
    }
    if (req.url === "/client.jar") {
      res.writeHead(200);
      res.end(client);
      return;
    }
    if (req.url === "/server.jar") {
      res.writeHead(200);
      res.end(serverJar);
      return;
    }
    res.writeHead(404);
    res.end("missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const previous = process.env.MINECRAFT_SESSION_VERSION_MANIFEST_URL;
  process.env.MINECRAFT_SESSION_VERSION_MANIFEST_URL = `http://127.0.0.1:${server.address().port}/manifest.json`;
  try {
    return await worker({ hits: () => hits });
  } finally {
    if (previous == null) delete process.env.MINECRAFT_SESSION_VERSION_MANIFEST_URL;
    else process.env.MINECRAFT_SESSION_VERSION_MANIFEST_URL = previous;
    await new Promise((resolve) => server.close(resolve));
  }
}

test("package entry exports the spec 01 surface", async () => {
  const api = await import("../index.js");
  for (const name of [
    "prepareRuntime",
    "acceptRuntimeEula",
    "startMinecraftSession",
    "stopMinecraftSession",
    "getMinecraftSession",
    "getSessionLogs",
    "sessionEvents",
    "getSessionDiagnostics",
    "cancelQueuedSession",
  ]) {
    assert.equal(typeof api[name], "function", name);
  }
  assert.equal(typeof api.openSpectator, "function");
  assert.equal(typeof api.captureSessionView, "function");
});

test("prepareRuntime on a machine missing JDK returns missing-jdk and a help sentence", async () => {
  const cachePath = await tempDir("minecraft-session-nojdk-");
  const result = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
    jdkPath: path.join(cachePath, "no-jdk", "bin", "java"),
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, "missing-jdk");
  assert.equal(typeof result.help, "string");
  assert.ok(result.help.length > 0);
  assert.match(result.help, /JDK/);
});

test("prepareRuntime inspects without downloading and returns within 5 seconds", async () => {
  const cachePath = await tempDir("minecraft-session-inspect-");
  const started = Date.now();
  const result = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.ok(Date.now() - started < 5_000);
  assert.equal(result.ok, true);
  assert.equal(result.status, "missing-jars");
  await assert.rejects(() => fs.stat(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "client.jar")));
});

test("prepareRuntime downloads into the cache and retries an interrupted download", async () => {
  const cachePath = await tempDir("minecraft-session-dl-");
  await withDownloadServer({ failFirst: 2 }, async ({ hits }) => {
    const prepared = await prepareRuntime({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
      downloadMissingGameFiles: true,
      downloadTimeoutMs: 5_000,
    });
    assert.equal(prepared.ok, true);
    assert.ok(hits() > 2);
    assert.equal(
      await fs.readFile(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "client.jar"), "utf8"),
      "client-bytes",
    );
    assert.equal(
      await fs.readFile(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "server.jar"), "utf8"),
      "server-bytes",
    );
  });

  const failCache = await tempDir("minecraft-session-dl-fail-");
  await withDownloadServer({ alwaysFail: true }, async () => {
    const started = Date.now();
    const failed = await prepareRuntime({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: failCache,
      downloadMissingGameFiles: true,
      downloadTimeoutMs: 400,
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.error.class, "transient");
    assert.equal(failed.error.code, "download-interrupted");
    assert.ok(failed.error.file);
    assert.match(failed.error.message, /File:/);
    assert.ok(Date.now() - started >= 400);
  });

  const gitJars = [];
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".jar")) gitJars.push(full);
    }
  }
  await walk(PACKAGE_ROOT);
  assert.deepEqual(gitJars, []);
});

test("acceptRuntimeEula without confirmed fails; prepareRuntime never writes EULA acceptance", async () => {
  const cachePath = await tempDir("minecraft-session-eula-");
  await writeDummyGameFiles(cachePath, { eula: false });
  const refused = await acceptRuntimeEula({ cachePath, confirmed: false });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.class, "permanent");
  assert.equal(refused.error.code, "eula-not-confirmed");

  const prepared = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(prepared.status, "eula-needed");
  await assert.rejects(() => fs.stat(path.join(cachePath, "eula-accepted.json")));

  const accepted = await acceptRuntimeEula({ cachePath, confirmed: true });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.eulaAccepted, true);
  const ready = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(ready.status, "ready");
});

test("start without EULA fails permanently and does not launch Minecraft", async () => {
  const cachePath = await tempDir("minecraft-session-noeula-");
  await writeDummyGameFiles(cachePath, { eula: false });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(started.ok, true);
  startedSessions.add(started.sessionId);
  const snap = await waitForState(started.sessionId, ["stopped", "crashed"]);
  assert.equal(snap.lastError.code, "runtime-not-ready");
  assert.equal(snap.lastError.setupStatus, "eula-needed");
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
  assert.equal(diagnostics.pid, null);
});

test("omitting packFolder fails with pack-folder-required and does not load a fixture", async () => {
  const result = await startMinecraftSession({
    seed: "42",
    mode: "server",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.class, "permanent");
  assert.equal(result.error.code, "pack-folder-required");
});

test("a missing absolute pack folder fails with pack-folder-missing and names the path", async () => {
  const missing = path.join(os.tmpdir(), "minecraft-session-missing-pack-does-not-exist");
  const result = await startMinecraftSession({
    packFolder: missing,
    seed: "42",
    mode: "server",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "pack-folder-missing");
  assert.equal(result.error.packFolder, missing);
  assert.match(result.error.message, /minecraft-session-missing-pack-does-not-exist/);
});

test("seed that is not a decimal string fails; max signed 64-bit seed survives start, snapshot, and events", async () => {
  const bad = await startMinecraftSession({
    packFolder: "vanilla",
    seed: 42,
    mode: "server",
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "seed-not-decimal-string");

  const cachePath = await readyServerCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "9223372036854775807",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    requestId: "seed-64",
  });
  assert.equal(started.ok, true);
  assert.equal(started.seed, "9223372036854775807");
  startedSessions.add(started.sessionId);
  const ready = await waitForState(started.sessionId, "world-ready");
  assert.equal(ready.seed, "9223372036854775807");
  const readyEvent = events.find((event) => event.event === "world-ready" && event.sessionId === started.sessionId);
  const startingEvent = events.find((event) => event.event === "starting" && event.sessionId === started.sessionId);
  assert.equal(startingEvent.payload.seed, "9223372036854775807");
  assert.ok(readyEvent);
  unsubscribe();
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("server mode with vanilla token returns a session id, world-ready, game port, and no window", async () => {
  const cachePath = await readyServerCache();
  const previousDisplay = process.env.DISPLAY;
  delete process.env.DISPLAY;
  try {
    const startedAt = Date.now();
    const started = await startMinecraftSession({
      packFolder: "vanilla",
      seed: "42",
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
    });
    assert.equal(started.ok, true);
    assert.ok(Date.now() - startedAt < 1_000);
    assert.ok(started.sessionId);
    startedSessions.add(started.sessionId);
    const ready = await waitForState(started.sessionId, "world-ready");
    assert.equal(ready.mode, "server");
    assert.ok(ready.ports.game);
    assert.ok(ready.worldPath);
    assert.equal(fsSync.existsSync(ready.worldPath), true);
    assert.equal(fsSync.existsSync(path.join(ready.worldPath, "level.dat")), true);
    const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
    assert.ok(diagnostics.pid);
    assert.match(diagnostics.launchCommand, /--nogui/);
    const stopped = await stopMinecraftSession({ sessionId: started.sessionId });
    assert.equal(stopped.ok, true);
    assert.equal(stopped.saveResult, "saved");
    assert.equal(fsSync.existsSync(stopped.worldPath), true);
    assert.equal(fsSync.existsSync(stopped.logPath), true);
  } finally {
    if (previousDisplay == null) delete process.env.DISPLAY;
    else process.env.DISPLAY = previousDisplay;
  }
});

test("stop saves the world and reopening the same world save path loads that world", async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla:26.4.1",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(first.sessionId);
  const ready = await waitForState(first.sessionId, "world-ready");
  const stopped = await stopMinecraftSession({ sessionId: first.sessionId });
  assert.equal(stopped.saveResult, "saved");
  const marker = path.join(ready.worldPath, "session-reopen-marker.txt");
  await fs.writeFile(marker, "kept");

  const reopen = await startMinecraftSession({
    packFolder: "vanilla:26.4.1",
    seed: "42",
    mode: "server",
    worldSavePath: ready.worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(reopen.sessionId);
  const reopened = await waitForState(reopen.sessionId, "world-ready");
  assert.equal(reopened.worldPath, ready.worldPath);
  assert.equal(await fs.readFile(marker, "utf8"), "kept");
  await stopMinecraftSession({ sessionId: reopen.sessionId });
});

test("crash after launch keeps pack folder, seed, and log path; missing log still returns the path", async () => {
  const cachePath = await readyServerCache();
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "99",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(started.sessionId);
  await waitForState(started.sessionId, "world-ready");
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
  assert.ok(diagnostics.pid);
  process.kill(diagnostics.pid, "SIGKILL");
  const crashed = await waitForState(started.sessionId, "crashed");
  assert.equal(crashed.packFolder, "vanilla");
  assert.equal(crashed.seed, "99");
  assert.ok(crashed.logPath);
  const logs = await getSessionLogs({ sessionId: started.sessionId });
  assert.equal(logs.logPath, crashed.logPath);
  await fs.unlink(crashed.logPath);
  const missing = await getSessionLogs({ sessionId: started.sessionId });
  assert.equal(missing.logPath, crashed.logPath);
  assert.equal(missing.logFileMissing, true);
});

test("start while stop is saving is queued, then runs", async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "7",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(first.sessionId);
  await waitForState(first.sessionId, "world-ready");
  const stopPromise = stopMinecraftSession({ sessionId: first.sessionId });
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "8",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(second.sessionId);
  assert.equal(second.ok, true);
  assert.equal(second.state, "queued");
  const stopped = await stopPromise;
  assert.equal(stopped.ok, true);
  const ready = await waitForState(second.sessionId, "world-ready");
  assert.equal(ready.seed, "8");
  await stopMinecraftSession({ sessionId: second.sessionId });
});

test("two overlapping starts are both accepted and the second stays queued until the first stops", async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "11",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "12",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(first.sessionId);
  startedSessions.add(second.sessionId);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.state, "queued");
  await waitForState(first.sessionId, "world-ready");
  const stillQueued = await getMinecraftSession({ sessionId: second.sessionId });
  assert.equal(stillQueued.state, "queued");
  await stopMinecraftSession({ sessionId: first.sessionId });
  const ready = await waitForState(second.sessionId, "world-ready");
  assert.equal(ready.seed, "12");
  await stopMinecraftSession({ sessionId: second.sessionId });
});

test("same requestId does not queue a second world", async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "21",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    requestId: "same-click",
  });
  startedSessions.add(first.sessionId);
  const again = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "21",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    requestId: "same-click",
  });
  assert.equal(again.sessionId, first.sessionId);
  await waitForState(first.sessionId, "world-ready");
  const third = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "21",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    requestId: "same-click",
  });
  assert.equal(third.sessionId, first.sessionId);
  await stopMinecraftSession({ sessionId: first.sessionId });
});

test("cancelQueuedSession cancels a still-queued start; cancel after starting fails", async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "31",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(first.sessionId);
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "32",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(second.sessionId);
  assert.equal(second.state, "queued");
  const cancelled = await cancelQueuedSession({ sessionId: second.sessionId });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.state, "cancelled");
  const snap = await getMinecraftSession({ sessionId: second.sessionId });
  assert.equal(snap.state, "cancelled");

  await waitForState(first.sessionId, ["starting", "world-ready"]);
  const tooLate = await cancelQueuedSession({ sessionId: first.sessionId });
  assert.equal(tooLate.ok, false);
  assert.equal(tooLate.error.code, "session-already-starting");
  await waitForState(first.sessionId, "world-ready");
  await stopMinecraftSession({ sessionId: first.sessionId });
});

test("event sequence numbers increase, replay works, and delivery is at least once", async () => {
  const cachePath = await readyServerCache();
  const seen = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => seen.push(event) });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(started.sessionId);
  await waitForState(started.sessionId, "world-ready");
  await stopMinecraftSession({ sessionId: started.sessionId });
  unsubscribe();
  const sessionEventsSeen = seen.filter((event) => event.sessionId === started.sessionId);
  assert.ok(sessionEventsSeen.length >= 3);
  for (let i = 1; i < sessionEventsSeen.length; i += 1) {
    assert.ok(sessionEventsSeen[i].sequenceNumber > sessionEventsSeen[i - 1].sequenceNumber);
  }
  const lastSeen = sessionEventsSeen[0].sequenceNumber;
  const replayed = [];
  const replayUnsub = sessionEvents({
    onEvent: (event) => replayed.push(event),
    lastSeenSequenceNumber: lastSeen,
    sessionId: started.sessionId,
  });
  replayUnsub();
  assert.ok(replayed.length >= 1);
  assert.ok(replayed.every((event) => event.sequenceNumber > lastSeen));
});

test("cache cleanup or log rotation during a start does not reject or drop the start", async () => {
  const cachePath = await readyServerCache();
  await fs.writeFile(path.join(cachePath, "leftover.partial"), "tmp");
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(started.sessionId);
  const cleanup = runCacheCleanup({ cachePath });
  const ready = await waitForState(started.sessionId, "world-ready");
  const cleaned = await cleanup;
  assert.equal(started.ok, true);
  assert.equal(ready.state, "world-ready");
  assert.equal(cleaned.ok, true);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("getMinecraftSession with an unknown id fails permanently", async () => {
  const result = await getMinecraftSession({ sessionId: "sess_does_not_exist" });
  assert.equal(result.ok, false);
  assert.equal(result.error.class, "permanent");
  assert.equal(result.error.code, "unknown-session-id");
});

test("shared cache inspect sees downloaded jars", async () => {
  const shared = defaultCachePath();
  const inspected = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: shared,
    downloadMissingGameFiles: false,
  });
  assert.equal(inspected.ok, true);
  assert.equal(inspected.jarsPresent, true);
  assert.ok(["ready", "eula-needed"].includes(inspected.status));
});
