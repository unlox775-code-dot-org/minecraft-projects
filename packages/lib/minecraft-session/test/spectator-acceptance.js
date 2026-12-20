import assert from "node:assert/strict";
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
  cancelQueuedSession,
  captureSessionView,
  defaultCachePath,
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
const FIXTURE_PACK = path.join(PACKAGE_ROOT, "fixtures/vanilla-fixture-pack");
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

async function readyCache() {
  const cachePath = await tempDir("minecraft-session-spectator-ready-");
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

function continueIfStopped(pid) {
  if (!pid) return;
  try {
    process.kill(pid, "SIGCONT");
  } catch {
    // The process may already have exited.
  }
}

test.afterEach(async () => {
  for (const sessionId of [...startedSessions]) {
    try {
      const diagnostics = await getSessionDiagnostics({ sessionId });
      continueIfStopped(diagnostics.pid);
      await stopIfLive(sessionId);
    } catch {
      // Later tests still need a clean live-session slot.
    }
    startedSessions.delete(sessionId);
  }
  const live = await getMinecraftSession({});
  if (live.ok && live.sessionId) {
    const diagnostics = await getSessionDiagnostics({ sessionId: live.sessionId });
    continueIfStopped(diagnostics.pid);
    await stopIfLive(live.sessionId);
  }
});

async function startAndReady(options) {
  const started = await startMinecraftSession(options);
  assert.equal(started.ok, true, started.error?.message);
  startedSessions.add(started.sessionId);
  const ready = await waitForState(started.sessionId, ["world-ready", "stopped", "crashed"]);
  return { started, ready };
}

function agentStatusPath(cachePath, sessionId) {
  return path.join(cachePath, "sessions", sessionId, "client-agent", "status.txt");
}

function agentBusyPath(cachePath, sessionId) {
  return path.join(cachePath, "sessions", sessionId, "client-agent", "window-busy");
}

async function readAgentStatus(cachePath, sessionId, predicate = null, budgetMs = 10_000) {
  const filePath = agentStatusPath(cachePath, sessionId);
  const started = Date.now();
  let last = null;
  while (Date.now() - started < budgetMs) {
    if (fsSync.existsSync(filePath)) {
      const text = await fs.readFile(filePath, "utf8");
      const status = {};
      for (const line of text.split("\n")) {
        const eq = line.indexOf("=");
        if (eq <= 0) continue;
        status[line.slice(0, eq)] = line.slice(eq + 1);
      }
      last = status;
      if (!predicate || predicate(status)) return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (last && !predicate) return last;
  throw new Error(`Client agent status was not ready for ${sessionId}: ${JSON.stringify(last)}`);
}

async function assertPng(imagePath) {
  const bytes = await fs.readFile(imagePath);
  assert.ok(bytes.length > 32, `PNG at ${imagePath} is too small`);
  assert.equal(bytes[0], 0x89);
  assert.equal(bytes[1], 0x50);
  assert.equal(bytes[2], 0x4e);
  assert.equal(bytes[3], 0x47);
}

test("openSpectator after client world-ready puts the player in spectator", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(ready.viewpoint, null);
  const before = await readAgentStatus(cachePath, started.sessionId);
  assert.notEqual(before.spectator, "true");
  const spectator = await openSpectator({ sessionId: started.sessionId });
  unsubscribe();
  assert.equal(spectator.ok, true, spectator.error?.message);
  assert.equal(spectator.state, "spectator-ready");
  assert.equal(typeof spectator.viewpoint?.x, "number");
  assert.equal(typeof spectator.viewpoint?.y, "number");
  assert.equal(typeof spectator.viewpoint?.z, "number");
  const snap = await getMinecraftSession({ sessionId: started.sessionId });
  assert.equal(snap.state, "spectator-ready");
  assert.equal(snap.viewpoint.x, spectator.viewpoint.x);
  const status = await readAgentStatus(
    cachePath,
    started.sessionId,
    (item) => item.spectator === "true" && item.gameMode === "spectator",
  );
  assert.equal(status.spectator, "true");
  assert.equal(status.gameMode, "spectator");
  const readyEvent = events.find((event) => event.event === "spectator-ready" && event.sessionId === started.sessionId);
  assert.ok(readyEvent);
  assert.equal(typeof readyEvent.sequenceNumber, "number");
  assert.equal(readyEvent.sessionId, started.sessionId);
  assert.ok(readyEvent.time);
  assert.equal(readyEvent.payload.sessionId, started.sessionId);
  assert.equal(readyEvent.payload.viewpoint.x, spectator.viewpoint.x);
  const replayed = [];
  const replayUnsub = sessionEvents({
    onEvent: (event) => replayed.push(event),
    lastSeenSequenceNumber: readyEvent.sequenceNumber - 1,
    sessionId: started.sessionId,
  });
  replayUnsub();
  assert.ok(replayed.some((event) => event.event === "spectator-ready" && event.sequenceNumber === readyEvent.sequenceNumber));
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("spectator is not automatic at world-ready", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const snap = await getMinecraftSession({ sessionId: started.sessionId });
  assert.equal(snap.state, "world-ready");
  assert.equal(snap.viewpoint, null);
  const status = await readAgentStatus(cachePath, started.sessionId);
  assert.notEqual(status.spectator, "true");
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("openSpectator on a server session fails permanently with no-client-window", { timeout: 180_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const spectator = await openSpectator({ sessionId: started.sessionId });
  assert.equal(spectator.ok, false);
  assert.equal(spectator.error.class, "permanent");
  assert.equal(spectator.error.code, "no-client-window");
  assert.equal(spectator.error.sessionId, started.sessionId);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("openSpectator on stopped, crashed, or cancelled sessions fails permanently", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const stoppedStart = await startAndReady({
    packFolder: "vanilla",
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(stoppedStart.ready.state, "world-ready", stoppedStart.ready.lastError?.message);
  await stopMinecraftSession({ sessionId: stoppedStart.started.sessionId });
  const stoppedSpectator = await openSpectator({ sessionId: stoppedStart.started.sessionId });
  assert.equal(stoppedSpectator.ok, false);
  assert.equal(stoppedSpectator.error.class, "permanent");
  assert.equal(stoppedSpectator.error.code, "session-not-ready-for-spectator");
  assert.equal(stoppedSpectator.error.sessionId, stoppedStart.started.sessionId);

  const crashedStart = await startAndReady({
    packFolder: "vanilla",
    seed: "43",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(crashedStart.ready.state, "world-ready", crashedStart.ready.lastError?.message);
  const diagnostics = await getSessionDiagnostics({ sessionId: crashedStart.started.sessionId });
  process.kill(diagnostics.pid, "SIGKILL");
  await waitForState(crashedStart.started.sessionId, "crashed");
  const crashedSpectator = await openSpectator({ sessionId: crashedStart.started.sessionId });
  assert.equal(crashedSpectator.ok, false);
  assert.equal(crashedSpectator.error.code, "session-not-ready-for-spectator");

  const first = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "44",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  const second = await startMinecraftSession({
    packFolder: "vanilla",
    seed: "45",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(first.sessionId);
  startedSessions.add(second.sessionId);
  assert.equal(second.state, "queued");
  const cancelled = await cancelQueuedSession({ sessionId: second.sessionId });
  assert.equal(cancelled.state, "cancelled");
  const cancelledSpectator = await openSpectator({ sessionId: second.sessionId });
  assert.equal(cancelledSpectator.ok, false);
  assert.equal(cancelledSpectator.error.code, "session-not-ready-for-spectator");
  await waitForState(first.sessionId, "world-ready");
  await stopMinecraftSession({ sessionId: first.sessionId });
});

test("openSpectator before world-ready waits, then succeeds or returns world-not-ready", { timeout: 780_000 }, async () => {
  const cachePath = await readyCache();
  const started = await startMinecraftSession({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(started.sessionId);
  const waitStarted = Date.now();
  const spectator = await openSpectator({ sessionId: started.sessionId });
  assert.ok(Date.now() - waitStarted >= 200, "openSpectator returned before the world could become ready");
  if (spectator.ok) {
    assert.equal(spectator.state, "spectator-ready");
    assert.equal(typeof spectator.viewpoint?.y, "number");
    await stopMinecraftSession({ sessionId: started.sessionId });
    return;
  }
  assert.equal(spectator.error.class, "transient");
  assert.equal(spectator.error.code, "world-not-ready");
  assert.ok(spectator.error.state);
  await stopIfLive(started.sessionId);
});

test("openSpectator returns transient world-not-ready if generation stays unfinished", { timeout: 960_000 }, async () => {
  const cachePath = await readyCache();
  const started = await startMinecraftSession({
    packFolder: FIXTURE_PACK,
    seed: "46",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(started.sessionId);
  const diagnosticsStarted = Date.now();
  let pid = null;
  while (Date.now() - diagnosticsStarted < 180_000) {
    const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
    const snap = await getMinecraftSession({ sessionId: started.sessionId });
    if (diagnostics.pid && snap.state === "starting") {
      pid = diagnostics.pid;
      break;
    }
    if (snap.state === "world-ready") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!pid) {
    const snap = await getMinecraftSession({ sessionId: started.sessionId });
    assert.equal(snap.state, "world-ready");
    await stopMinecraftSession({ sessionId: started.sessionId });
    return;
  }
  process.kill(pid, "SIGSTOP");
  const waitStarted = Date.now();
  const spectator = await openSpectator({ sessionId: started.sessionId });
  const elapsed = Date.now() - waitStarted;
  continueIfStopped(pid);
  assert.equal(spectator.ok, false);
  assert.equal(spectator.error.class, "transient");
  assert.equal(spectator.error.code, "world-not-ready");
  assert.equal(spectator.error.sessionId, started.sessionId);
  assert.ok(spectator.error.state);
  assert.ok(elapsed >= 9 * 60_000, `spectator wait ended after ${elapsed}ms`);
  await stopIfLive(started.sessionId);
});

test("captureSessionView writes a PNG of a client world-ready session", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const imagePath = path.join(cachePath, "client-still.png");
  const captured = await captureSessionView({ sessionId: started.sessionId, outputImagePath: imagePath });
  assert.equal(captured.ok, true, captured.error?.message);
  assert.equal(captured.imagePath, imagePath);
  await assertPng(imagePath);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("captureSessionView on a server session returns no-window and writes no still", { timeout: 180_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const imagePath = path.join(cachePath, "server-still.png");
  const captured = await captureSessionView({ sessionId: started.sessionId, outputImagePath: imagePath });
  assert.equal(captured.ok, true, captured.error?.message);
  assert.equal(captured.worldPath, ready.worldPath);
  assert.equal(captured.reason, "no-window");
  assert.equal(fsSync.existsSync(imagePath), false);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("captureSessionView retries a busy window for 30 seconds, then returns window-busy", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  await fs.writeFile(agentBusyPath(cachePath, started.sessionId), "busy\n");
  const imagePath = path.join(cachePath, "busy-still.png");
  const waitStarted = Date.now();
  const captured = await captureSessionView({ sessionId: started.sessionId, outputImagePath: imagePath });
  const elapsed = Date.now() - waitStarted;
  assert.equal(captured.ok, false);
  assert.equal(captured.error.class, "transient");
  assert.equal(captured.error.code, "window-busy");
  assert.equal(captured.error.sessionId, started.sessionId);
  assert.ok(elapsed >= 30_000, `capture returned window-busy after ${elapsed}ms`);
  assert.equal(fsSync.existsSync(imagePath), false);
  await fs.unlink(agentBusyPath(cachePath, started.sessionId));
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("spectator and capture during cache cleanup are not rejected", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  await fs.writeFile(path.join(cachePath, "leftover.partial"), "tmp");
  const cleanup = runCacheCleanup({ cachePath });
  const spectator = await openSpectator({ sessionId: started.sessionId });
  const imagePath = path.join(cachePath, "cleanup-still.png");
  const captured = await captureSessionView({ sessionId: started.sessionId, outputImagePath: imagePath });
  const cleaned = await cleanup;
  assert.equal(spectator.ok, true, spectator.error?.message);
  assert.equal(spectator.state, "spectator-ready");
  assert.equal(captured.ok, true, captured.error?.message);
  await assertPng(imagePath);
  assert.equal(cleaned.ok, true);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("stop after spectator saves the world or reports stopped-without-save", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const spectator = await openSpectator({ sessionId: started.sessionId });
  assert.equal(spectator.ok, true, spectator.error?.message);
  const stopped = await stopMinecraftSession({ sessionId: started.sessionId });
  assert.equal(stopped.ok, true);
  assert.ok(["saved", "not-saved"].includes(stopped.saveResult));
  if (stopped.saveResult === "saved") {
    assert.equal(stopped.state, "stopped");
  } else {
    assert.equal(stopped.state, "stopped-without-save");
    assert.equal(stopped.worldPath, ready.worldPath);
  }
  assert.equal(fsSync.existsSync(stopped.worldPath), true);
});

test("server start and stop still work with no window", { timeout: 180_000 }, async () => {
  const cachePath = await readyCache();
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
    const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
    assert.ok(diagnostics.pid);
    assert.equal(minecraftWindowOpenForPid(diagnostics.pid), false);
    const logs = await getSessionLogs({ sessionId: started.sessionId });
    assert.equal(logs.ok, true);
    const stopped = await stopMinecraftSession({ sessionId: started.sessionId });
    assert.equal(stopped.ok, true);
    assert.equal(stopped.saveResult, "saved");
  } finally {
    if (previousDisplay == null) delete process.env.DISPLAY;
    else process.env.DISPLAY = previousDisplay;
  }
});

test("openSpectator with an unknown id fails permanently", async () => {
  const result = await openSpectator({ sessionId: "sess_does_not_exist" });
  assert.equal(result.ok, false);
  assert.equal(result.error.class, "permanent");
  assert.equal(result.error.code, "unknown-session-id");
});
