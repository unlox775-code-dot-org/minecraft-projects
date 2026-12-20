import assert from "node:assert/strict";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectPack } from "../../worldgen-files/index.js";
import { minecraftWindowOpenForPid } from "../src/client.js";
import { readEnabledDatapacks } from "../src/nbt.js";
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
const FIXTURE_PACK = path.join(PACKAGE_ROOT, "fixtures/vanilla-fixture-pack");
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

async function readyClientCache() {
  const cachePath = await tempDir("minecraft-session-client-ready-");
  const sharedJar = path.join(defaultCachePath(), "versions", TARGET_MINECRAFT_VERSION, "client.jar");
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

async function waitForState(sessionId, wanted, budgetMs = 240_000) {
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

async function copyPack(source) {
  const dest = await tempDir("minecraft-session-client-pack-");
  await fs.cp(source, dest, { recursive: true });
  await fs.rm(path.join(dest, ".worldgen-files-fixture"), { force: true });
  return dest;
}

async function startAndReady(options) {
  const startedAt = Date.now();
  const started = await startMinecraftSession(options);
  assert.equal(started.ok, true, started.error?.message);
  assert.ok(Date.now() - startedAt < 1_000);
  startedSessions.add(started.sessionId);
  const ready = await waitForState(started.sessionId, ["world-ready", "stopped", "crashed"]);
  return { started, ready };
}

async function assertClientWindow(sessionId) {
  const diagnostics = await getSessionDiagnostics({ sessionId });
  assert.ok(diagnostics.pid, "client session should have a pid");
  const logs = await getSessionLogs({ sessionId, maxLines: 400 });
  const logText = (logs.lines || []).join("\n");
  const windowOpen = minecraftWindowOpenForPid(diagnostics.pid) || /Created window/i.test(logText);
  assert.equal(windowOpen, true, `Minecraft window did not open for pid ${diagnostics.pid}`);
  assert.match(diagnostics.launchCommand || "", /net\.minecraft\.client\.main\.Main/);
  assert.match(diagnostics.launchCommand || "", /client\.jar/);
  assert.doesNotMatch(diagnostics.launchCommand || "", /--nogui/);
  return { diagnostics, logs, logText };
}

async function assertFailedBeforeLaunch(sessionId, code) {
  const snap = await waitForState(sessionId, ["stopped", "crashed"]);
  assert.equal(snap.lastError?.code, code, snap.lastError?.message);
  assert.equal(snap.lastError?.class, "permanent");
  const diagnostics = await getSessionDiagnostics({ sessionId });
  assert.equal(diagnostics.pid, null);
  return snap;
}

test("client fixture pack start opens a world-ready Minecraft window and stays out of spectator", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  unsubscribe();
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(ready.mode, "client");
  assert.equal(ready.seed, "42");
  assert.equal(ready.packFolder, FIXTURE_PACK);
  assert.equal(fsSync.existsSync(ready.worldPath), true);
  assert.equal(fsSync.existsSync(path.join(ready.worldPath, "level.dat")), true);
  assert.equal(ready.viewpoint, null);
  const { logText } = await assertClientWindow(started.sessionId);
  assert.match(logText, /Player joined the game|logged in with entity id/);
  assert.doesNotMatch(logText, /spectator/i);
  const snap = await getMinecraftSession({ sessionId: started.sessionId });
  assert.equal(snap.mode, "client");
  assert.equal(snap.state, "world-ready");
  const logs = await getSessionLogs({ sessionId: started.sessionId });
  assert.equal(logs.ok, true);
  assert.equal(logs.logPath, snap.logPath);
  assert.ok((logs.lines || []).length > 0);
  const readyEvent = events.find((event) => event.event === "world-ready" && event.sessionId === started.sessionId);
  assert.ok(readyEvent);
  assert.equal(readyEvent.payload.mode, "client");
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("client vanilla token start reaches world-ready and opens the Minecraft window", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const { started, ready } = await startAndReady({
    packFolder: "vanilla",
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(ready.mode, "client");
  assert.ok(["vanilla-datapack", "vanilla-token"].includes(ready.generationSource), ready.generationSource);
  await assertClientWindow(started.sessionId);
  await stopMinecraftSession({ sessionId: started.sessionId });

  const versioned = await startAndReady({
    packFolder: "vanilla:26.4.1",
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(versioned.ready.state, "world-ready", versioned.ready.lastError?.message);
  await assertClientWindow(versioned.started.sessionId);
  await stopMinecraftSession({ sessionId: versioned.started.sessionId });
});

test("client custom pack start copies the datapack, records hash, and opens the window", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const inspected = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  assert.equal(inspected.ok, true, inspected.failure?.message);
  const { started, ready } = await startAndReady({
    packFolder,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(ready.packContentHash, inspected.packContentHash);
  assert.equal(ready.generationSource, "custom-pack");
  const datapackDir = path.join(ready.worldPath, "datapacks", ready.worldDatapackName);
  assert.equal(fsSync.existsSync(path.join(datapackDir, "pack.mcmeta")), true);
  const enabled = await readEnabledDatapacks(ready.worldPath);
  assert.ok(
    enabled.some((name) => name === ready.worldDatapackName || name === `file/${ready.worldDatapackName}`),
    `copied datapack ${ready.worldDatapackName} was not enabled: ${enabled.join(", ")}`,
  );
  await assertClientWindow(started.sessionId);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("client stop saves the world and client reopen loads that world", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const first = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(first.ready.state, "world-ready", first.ready.lastError?.message);
  const stopped = await stopMinecraftSession({ sessionId: first.started.sessionId });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.saveResult, "saved");
  assert.equal(fsSync.existsSync(stopped.worldPath), true);
  const marker = path.join(first.ready.worldPath, "client-reopen-marker.txt");
  await fs.writeFile(marker, "kept");

  const reopen = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    worldSavePath: first.ready.worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(reopen.ready.state, "world-ready", reopen.ready.lastError?.message);
  assert.equal(reopen.ready.worldPath, first.ready.worldPath);
  assert.equal(reopen.ready.mode, "client");
  assert.equal(await fs.readFile(marker, "utf8"), "kept");
  await assertClientWindow(reopen.started.sessionId);
  await stopMinecraftSession({ sessionId: reopen.started.sessionId });
});

test("client reopen seed mismatch and pack-hash mismatch fail permanently", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const first = await startAndReady({
    packFolder,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(first.ready.state, "world-ready", first.ready.lastError?.message);
  const worldPath = first.ready.worldPath;
  const originalHash = first.ready.packContentHash;
  await stopMinecraftSession({ sessionId: first.started.sessionId });

  const seedMismatch = await startMinecraftSession({
    packFolder,
    seed: "99",
    mode: "client",
    worldSavePath: worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(seedMismatch.ok, true);
  startedSessions.add(seedMismatch.sessionId);
  const seedSnap = await assertFailedBeforeLaunch(seedMismatch.sessionId, "world-seed-mismatch");
  assert.equal(String(seedSnap.lastError.worldSeed), "42");
  assert.equal(String(seedSnap.lastError.requestedSeed), "99");
  assert.match(seedSnap.lastError.message, /42/);
  assert.match(seedSnap.lastError.message, /99/);

  const metaPath = path.join(packFolder, "pack.mcmeta");
  const originalMeta = await fs.readFile(metaPath, "utf8");
  await fs.writeFile(
    metaPath,
    `${JSON.stringify({ pack: { description: "edited for client hash mismatch", min_format: [129, 0], max_format: [129, 0] } }, null, 2)}\n`,
  );
  const rewritten = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  assert.notEqual(rewritten.packContentHash, originalHash);
  const packMismatch = await startMinecraftSession({
    packFolder,
    seed: "42",
    mode: "client",
    worldSavePath: worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(packMismatch.ok, true);
  startedSessions.add(packMismatch.sessionId);
  const packSnap = await assertFailedBeforeLaunch(packMismatch.sessionId, "world-pack-mismatch");
  assert.equal(packSnap.lastError.worldPackHash, originalHash);
  assert.equal(packSnap.lastError.requestedPackHash, rewritten.packContentHash);
  assert.match(packSnap.lastError.message, new RegExp(originalHash));
  assert.match(packSnap.lastError.message, new RegExp(rewritten.packContentHash));
  await fs.writeFile(metaPath, originalMeta);
});

test("client start without EULA fails permanently and does not open a window", { timeout: 60_000 }, async () => {
  const cachePath = await tempDir("minecraft-session-client-noeula-");
  await writeDummyGameFiles(cachePath, { eula: false });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "client",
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
  assert.equal(minecraftWindowOpenForPid(diagnostics.pid), false);
});

test("client start while a server session is stopping is queued, then runs", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const server = await startAndReady({
    packFolder: "vanilla",
    seed: "7",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(server.ready.state, "world-ready", server.ready.lastError?.message);
  const stopPromise = stopMinecraftSession({ sessionId: server.started.sessionId });
  const client = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "8",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(client.sessionId);
  assert.equal(client.ok, true);
  assert.equal(client.state, "queued");
  const stopped = await stopPromise;
  assert.equal(stopped.ok, true);
  const ready = await waitForState(client.sessionId, "world-ready");
  assert.equal(ready.mode, "client");
  assert.equal(ready.seed, "8");
  await assertClientWindow(client.sessionId);
  await stopMinecraftSession({ sessionId: client.sessionId });
});

test("two overlapping client starts are both accepted and the second stays queued", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "11",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "12",
    mode: "client",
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
  assert.equal(ready.mode, "client");
  await assertClientWindow(second.sessionId);
  await stopMinecraftSession({ sessionId: second.sessionId });
});

test("crash a client session after launch keeps pack folder, seed, and log path", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "99",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
  assert.ok(diagnostics.pid);
  process.kill(diagnostics.pid, "SIGKILL");
  const crashed = await waitForState(started.sessionId, "crashed");
  unsubscribe();
  assert.equal(crashed.packFolder, FIXTURE_PACK);
  assert.equal(crashed.seed, "99");
  assert.ok(crashed.logPath);
  const crashEvent = events.find((event) => event.event === "crashed" && event.sessionId === started.sessionId);
  assert.ok(crashEvent);
  assert.equal(crashEvent.payload.logPath, crashed.logPath);
  assert.equal(crashEvent.payload.packFolder, FIXTURE_PACK);
  assert.equal(crashEvent.payload.seed, "99");
});

test("seed 9223372036854775807 survives client start, snapshot, events, and reopen", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const first = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "9223372036854775807",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(first.ready.state, "world-ready", first.ready.lastError?.message);
  assert.equal(first.ready.seed, "9223372036854775807");
  const startingEvent = events.find((event) => event.event === "starting" && event.sessionId === first.started.sessionId);
  const readyEvent = events.find((event) => event.event === "world-ready" && event.sessionId === first.started.sessionId);
  assert.equal(startingEvent.payload.seed, "9223372036854775807");
  assert.ok(readyEvent);
  await stopMinecraftSession({ sessionId: first.started.sessionId });
  const reopen = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "9223372036854775807",
    mode: "client",
    worldSavePath: first.ready.worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  unsubscribe();
  assert.equal(reopen.ready.state, "world-ready", reopen.ready.lastError?.message);
  assert.equal(reopen.ready.seed, "9223372036854775807");
  await stopMinecraftSession({ sessionId: reopen.started.sessionId });
});

test("cache cleanup during a client start does not reject or drop the start", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  await fs.writeFile(path.join(cachePath, "leftover.partial"), "tmp");
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(started.sessionId);
  assert.equal(started.ok, true);
  const cleanup = runCacheCleanup({ cachePath });
  const ready = await waitForState(started.sessionId, "world-ready");
  const cleaned = await cleanup;
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(cleaned.ok, true);
  await assertClientWindow(started.sessionId);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("server mode still starts with no game window", { timeout: 180_000 }, async () => {
  const cachePath = await readyClientCache();
  const previousDisplay = process.env.DISPLAY;
  delete process.env.DISPLAY;
  try {
    const { started, ready } = await startAndReady({
      packFolder: "vanilla",
      seed: "42",
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
    });
    assert.equal(ready.state, "world-ready", ready.lastError?.message);
    assert.equal(ready.mode, "server");
    const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
    assert.ok(diagnostics.pid);
    assert.match(diagnostics.launchCommand, /--nogui/);
    assert.equal(minecraftWindowOpenForPid(diagnostics.pid), false);
    await stopMinecraftSession({ sessionId: started.sessionId });
  } finally {
    if (previousDisplay == null) delete process.env.DISPLAY;
    else process.env.DISPLAY = previousDisplay;
  }
});
