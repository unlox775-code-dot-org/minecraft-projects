import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { minecraftWindowOpenForPid } from "../src/client.js";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  defaultCachePath,
  enableSessionFaultInjection,
  fixturePackPath,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
  openSpectator,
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
  const cachePath = await tempDir("minecraft-session-supervisor-client-");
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

async function readyServerCache() {
  const cachePath = await tempDir("minecraft-session-supervisor-");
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

async function waitForState(sessionId, wanted, cachePath, budgetMs = 180_000) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : [wanted]);
  const started = Date.now();
  let last = null;
  while (Date.now() - started < budgetMs) {
    last = await getMinecraftSession({ sessionId, cachePath });
    if (last.ok && wantedSet.has(last.state)) return last;
    if (last.ok && ["stopped", "stopped-without-save", "cancelled", "crashed"].includes(last.state) && !wantedSet.has(last.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${sessionId} to reach ${[...wantedSet].join("|")}; last=${JSON.stringify(last)}`);
}

async function stopIfLive(sessionId, cachePath) {
  if (!sessionId) return;
  const snap = await getMinecraftSession({ sessionId, cachePath });
  if (!snap.ok) return;
  if (["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snap.state)) {
    await stopMinecraftSession({ sessionId, cachePath });
  }
}

test.afterEach(async () => {
  await enableSessionFaultInjection(null);
  for (const item of [...startedSessions]) {
    try {
      await stopIfLive(item.sessionId, item.cachePath);
    } catch {
      // Later tests still need a clean live-session slot.
    }
    startedSessions.delete(item);
  }
});

function remember(started, cachePath) {
  startedSessions.add({ sessionId: started.sessionId, cachePath });
}

test("enableSessionFaultInjection is exported and off by default", async () => {
  const api = await import("../index.js");
  assert.equal(typeof api.enableSessionFaultInjection, "function");
  const cleared = await enableSessionFaultInjection(null);
  assert.equal(cleared.ok, true);
  assert.equal(cleared.faults.crashAfterReady, false);
  assert.equal(cleared.faults.failWorldSave, false);
});

test("caller-process restart keeps Minecraft running and getMinecraftSession reattaches", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { startMinecraftSession, getMinecraftSession } from ${JSON.stringify(path.join(PACKAGE_ROOT, "index.js"))};
    const cachePath = ${JSON.stringify(cachePath)};
    const started = await startMinecraftSession({
      packFolder: "vanilla",
      seed: "42",
      mode: "server",
      minecraftVersion: ${JSON.stringify(TARGET_MINECRAFT_VERSION)},
      cachePath,
    });
    let snap;
    for (let i = 0; i < 800; i += 1) {
      snap = await getMinecraftSession({ sessionId: started.sessionId, cachePath });
      if (["world-ready", "stopped", "crashed"].includes(snap.state)) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    process.stdout.write(JSON.stringify({ sessionId: started.sessionId, state: snap.state, worldPath: snap.worldPath }));
  `], { cwd: PACKAGE_ROOT, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0, out);
  const parsed = JSON.parse(out);
  remember({ sessionId: parsed.sessionId }, cachePath);
  assert.equal(parsed.state, "world-ready");
  const diagnostics = await getSessionDiagnostics({ sessionId: parsed.sessionId, cachePath });
  assert.ok(diagnostics.pid);
  process.kill(diagnostics.pid, 0);
  const reattached = await getMinecraftSession({ cachePath });
  assert.equal(reattached.sessionId, parsed.sessionId);
  assert.equal(reattached.state, "world-ready");
  const replayed = [];
  const unsubscribe = sessionEvents({
    onEvent: (event) => replayed.push(event),
    lastSeenSequenceNumber: 0,
    sessionId: parsed.sessionId,
  });
  unsubscribe();
  assert.ok(replayed.some((event) => event.event === "world-ready"));
  const stopped = await stopMinecraftSession({ sessionId: parsed.sessionId, cachePath });
  assert.equal(stopped.saveResult, "saved");
  assert.equal(fsSync.existsSync(stopped.worldPath), true);
});

test("crash keeps pack folder, seed, world path, and log path", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "99",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(started, cachePath);
  await waitForState(started.sessionId, "world-ready", cachePath);
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId, cachePath });
  process.kill(diagnostics.pid, "SIGKILL");
  const crashed = await waitForState(started.sessionId, "crashed", cachePath);
  unsubscribe();
  assert.equal(crashed.packFolder, "vanilla");
  assert.equal(crashed.seed, "99");
  assert.ok(crashed.worldPath);
  assert.ok(crashed.logPath);
  const crashEvent = events.find((event) => event.event === "crashed" && event.sessionId === started.sessionId);
  assert.ok(crashEvent);
  assert.equal(crashEvent.payload.logPath, crashed.logPath);
  const logs = await getSessionLogs({ sessionId: started.sessionId, cachePath });
  assert.equal(logs.logPath, crashed.logPath);
});

test("stop save failure reports stopped-without-save and keeps the world folder", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(started, cachePath);
  const ready = await waitForState(started.sessionId, "world-ready", cachePath);
  await enableSessionFaultInjection({ failWorldSave: true });
  const stopped = await stopMinecraftSession({ sessionId: started.sessionId, cachePath });
  await enableSessionFaultInjection(null);
  assert.equal(stopped.state, "stopped-without-save");
  assert.equal(stopped.saveResult, "not-saved");
  assert.equal(stopped.worldPath, ready.worldPath);
  assert.equal(fsSync.existsSync(ready.worldPath), true);
});

test("forced subscriber drop recovers via getMinecraftSession", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const seen = [];
  let unsubscribe = sessionEvents({ onEvent: (event) => seen.push(event) });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(started, cachePath);
  await waitForState(started.sessionId, "world-ready", cachePath);
  const beforeDrop = seen.at(-1)?.sequenceNumber || 0;
  await enableSessionFaultInjection({ dropEventSubscriber: true });
  unsubscribe();
  await stopMinecraftSession({ sessionId: started.sessionId, cachePath });
  await enableSessionFaultInjection(null);
  const snap = await getMinecraftSession({ sessionId: started.sessionId, cachePath });
  assert.ok(snap.lastSequenceNumber >= beforeDrop);
  const recovered = [];
  const replay = sessionEvents({
    onEvent: (event) => recovered.push(event),
    lastSeenSequenceNumber: beforeDrop,
    sessionId: started.sessionId,
  });
  replay();
  assert.ok(snap.state === "stopped" || snap.state === "stopped-without-save");
});

test("cache cleanup during a start does not reject or drop the start", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  await fs.writeFile(path.join(cachePath, "leftover.partial"), "tmp");
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(started, cachePath);
  const cleanup = runCacheCleanup({ cachePath });
  const ready = await waitForState(started.sessionId, "world-ready", cachePath);
  const cleaned = await cleanup;
  assert.equal(started.ok, true);
  assert.equal(ready.state, "world-ready");
  assert.equal(cleaned.ok, true);
  await stopMinecraftSession({ sessionId: started.sessionId, cachePath });
});

test("start while stop is saving is queued, then runs", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "7",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(first, cachePath);
  await waitForState(first.sessionId, "world-ready", cachePath);
  await enableSessionFaultInjection({ delayStopSaveMs: 1500 });
  const stopPromise = stopMinecraftSession({ sessionId: first.sessionId, cachePath });
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "8",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(second, cachePath);
  assert.equal(second.ok, true);
  assert.equal(second.state, "queued");
  const stopped = await stopPromise;
  assert.equal(stopped.ok, true);
  await enableSessionFaultInjection(null);
  const ready = await waitForState(second.sessionId, "world-ready", cachePath);
  assert.equal(ready.seed, "8");
  await stopMinecraftSession({ sessionId: second.sessionId, cachePath });
});

test("two overlapping starts are both accepted and the second stays queued", { timeout: 180_000 }, async () => {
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
  remember(first, cachePath);
  remember(second, cachePath);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.state, "queued");
  await waitForState(first.sessionId, "world-ready", cachePath);
  const stillQueued = await getMinecraftSession({ sessionId: second.sessionId, cachePath });
  assert.equal(stillQueued.state, "queued");
  await stopMinecraftSession({ sessionId: first.sessionId, cachePath });
  const ready = await waitForState(second.sessionId, "world-ready", cachePath);
  assert.equal(ready.seed, "12");
  await stopMinecraftSession({ sessionId: second.sessionId, cachePath });
});

test("same requestId does not queue a second world", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "21",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    requestId: "same-click-05",
  });
  remember(first, cachePath);
  const again = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "21",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    requestId: "same-click-05",
  });
  assert.equal(again.sessionId, first.sessionId);
  await waitForState(first.sessionId, "world-ready", cachePath);
  await stopMinecraftSession({ sessionId: first.sessionId, cachePath });
});

test("omitting packFolder fails with pack-folder-required and does not load the fixture", async () => {
  const result = await startMinecraftSession({ seed: "42", mode: "server" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "pack-folder-required");
});

test("seed 9223372036854775807 survives start, snapshot, events, crash, and reopen", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "9223372036854775807",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(started, cachePath);
  const ready = await waitForState(started.sessionId, "world-ready", cachePath);
  assert.equal(ready.seed, "9223372036854775807");
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId, cachePath });
  process.kill(diagnostics.pid, "SIGKILL");
  const crashed = await waitForState(started.sessionId, "crashed", cachePath);
  assert.equal(crashed.seed, "9223372036854775807");
  const reopen = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "9223372036854775807",
    mode: "server",
    worldSavePath: ready.worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(reopen, cachePath);
  const reopened = await waitForState(reopen.sessionId, "world-ready", cachePath);
  unsubscribe();
  assert.equal(reopened.seed, "9223372036854775807");
  assert.equal(reopened.worldPath, ready.worldPath);
  const seedEvent = events.find((event) => event.payload?.seed === "9223372036854775807");
  assert.ok(seedEvent, `expected seed event, got ${JSON.stringify(events)}`);
  await stopMinecraftSession({ sessionId: reopen.sessionId, cachePath });
});

test("short soak of start and stop keeps every world save and queued start", { timeout: 300_000 }, async () => {
  const cachePath = await readyServerCache();
  for (let i = 0; i < 3; i += 1) {
    const first = await startMinecraftSession({
      packFolder: "vanilla",
      seed: String(100 + i),
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
    });
    remember(first, cachePath);
    await waitForState(first.sessionId, "world-ready", cachePath);
    await enableSessionFaultInjection({ delayStopSaveMs: 400 });
    const stopPromise = stopMinecraftSession({ sessionId: first.sessionId, cachePath });
    const second = await startMinecraftSession({
      packFolder: "vanilla",
      seed: String(200 + i),
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
    });
    remember(second, cachePath);
    assert.equal(second.state, "queued");
    const stopped = await stopPromise;
    assert.equal(stopped.saveResult, "saved");
    assert.equal(fsSync.existsSync(stopped.worldPath), true);
    const ready = await waitForState(second.sessionId, "world-ready", cachePath);
    const stoppedSecond = await stopMinecraftSession({ sessionId: second.sessionId, cachePath });
    assert.equal(stoppedSecond.saveResult, "saved");
    assert.equal(ready.seed, String(200 + i));
    await enableSessionFaultInjection(null);
  }
});

test("client session survives caller exit, reattaches, and spectator still works", { timeout: 420_000 }, async () => {
  const cachePath = await readyClientCache();
  const packFolder = fixturePackPath();
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { startMinecraftSession, getMinecraftSession } from ${JSON.stringify(path.join(PACKAGE_ROOT, "index.js"))};
    const cachePath = ${JSON.stringify(cachePath)};
    const started = await startMinecraftSession({
      packFolder: ${JSON.stringify(packFolder)},
      seed: "42",
      mode: "client",
      minecraftVersion: ${JSON.stringify(TARGET_MINECRAFT_VERSION)},
      cachePath,
    });
    let snap;
    for (let i = 0; i < 2000; i += 1) {
      snap = await getMinecraftSession({ sessionId: started.sessionId, cachePath });
      if (["world-ready", "stopped", "crashed"].includes(snap.state)) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    process.stdout.write(JSON.stringify({ sessionId: started.sessionId, state: snap.state, lastError: snap.lastError }));
  `], { cwd: PACKAGE_ROOT, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0, out);
  const parsed = JSON.parse(out);
  remember({ sessionId: parsed.sessionId }, cachePath);
  assert.equal(parsed.state, "world-ready", parsed.lastError?.message);
  const diagnostics = await getSessionDiagnostics({ sessionId: parsed.sessionId, cachePath });
  process.kill(diagnostics.pid, 0);
  const logs = await getSessionLogs({ sessionId: parsed.sessionId, cachePath, maxLines: 400 });
  const windowOpen = minecraftWindowOpenForPid(diagnostics.pid) || /Created window/i.test((logs.lines || []).join("\n"));
  assert.equal(windowOpen, true);
  const reattached = await getMinecraftSession({ cachePath });
  assert.equal(reattached.sessionId, parsed.sessionId);
  assert.equal(reattached.state, "world-ready");
  const spectator = await openSpectator({ sessionId: parsed.sessionId, cachePath });
  assert.equal(spectator.ok, true, spectator.error?.message);
  assert.equal(spectator.state, "spectator-ready");
  assert.ok(spectator.viewpoint);
  const stopped = await stopMinecraftSession({ sessionId: parsed.sessionId, cachePath });
  assert.equal(stopped.saveResult, "saved");
});

test("getMinecraftSession with cachePath stays on that cache", { timeout: 180_000 }, async () => {
  const liveCache = await readyServerCache();
  const otherCache = await readyServerCache();
  const started = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: liveCache,
  });
  remember(started, liveCache);
  await waitForState(started.sessionId, "world-ready", liveCache);
  const scoped = await getMinecraftSession({ cachePath: otherCache });
  assert.notEqual(scoped.sessionId, started.sessionId);
  assert.equal(scoped.state, "none");
  const reattached = await getMinecraftSession({ cachePath: liveCache });
  assert.equal(reattached.sessionId, started.sessionId);
  await stopMinecraftSession({ sessionId: started.sessionId, cachePath: liveCache });
});

test("crashAfterReady is one-shot so a later start stays live", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  await enableSessionFaultInjection({ crashAfterReady: true });
  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "51",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(first, cachePath);
  const crashed = await waitForState(first.sessionId, "crashed", cachePath);
  assert.equal(crashed.state, "crashed");
  assert.equal(crashed.packFolder, "vanilla");
  assert.equal(crashed.seed, "51");
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "52",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  remember(second, cachePath);
  const ready = await waitForState(second.sessionId, "world-ready", cachePath);
  assert.equal(ready.state, "world-ready");
  await stopMinecraftSession({ sessionId: second.sessionId, cachePath });
  await enableSessionFaultInjection(null);
});

test("mode server runs with no display for the agent path", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const previousDisplay = process.env.DISPLAY;
  delete process.env.DISPLAY;
  try {
    const started = await startMinecraftSession({
      packFolder: "vanilla",
      seed: "42",
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
    });
    remember(started, cachePath);
    const ready = await waitForState(started.sessionId, "world-ready", cachePath);
    assert.equal(ready.mode, "server");
    await stopMinecraftSession({ sessionId: started.sessionId, cachePath });
  } finally {
    if (previousDisplay == null) delete process.env.DISPLAY;
    else process.env.DISPLAY = previousDisplay;
  }
});
