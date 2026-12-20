import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import test from "node:test";
import { declareSeeds, getExperiment, openTempStore } from "../../../packages/datastore/experiment-store/index.js";
import {
  enableSessionFaultInjection,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
} from "../../../packages/lib/minecraft-session/index.js";
import {
  bootLab,
  enterSpectator,
  readLabSession,
  readLabSessionLogs,
  receiveHandoff,
  reopenLabSession,
  sessionStatusScreen,
  startLabSession,
  startSessionScreen,
  stopLabSession,
  waitForLabSession,
} from "../src/operations.js";
import { startServer } from "../src/server.js";
import {
  APP_ROOT,
  BIG_SEED,
  COMPLETE_PACK,
  SESSION_PACK,
  VERSION,
  readyClientCache,
  readyServerCache,
  saveFixtureExperiment,
  tempDir,
} from "./helpers.mjs";

const started = [];

async function stopIfLive(sessionId) {
  if (!sessionId) return;
  const snap = await getMinecraftSession({ sessionId });
  if (!snap.ok) return;
  if (["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snap.state)) {
    await stopLabSession(sessionId);
  }
}

async function copyPack(source) {
  const dest = await tempDir("minecraft-lab-pack-");
  await fs.cp(source, dest, { recursive: true });
  await fs.rm(path.join(dest, ".worldgen-files-fixture"), { force: true });
  return dest;
}

async function assertClientWindow(sessionId) {
  const diagnostics = await getSessionDiagnostics({ sessionId });
  const logs = await getSessionLogs({ sessionId, maxLines: 400 });
  const logText = (logs.lines || []).join("\n");
  assert.ok(diagnostics.pid, "client session should have a pid");
  assert.match(diagnostics.launchCommand || "", /net\.minecraft\.client\.main\.Main/);
  assert.match(diagnostics.launchCommand || "", /client\.jar/);
  assert.doesNotMatch(diagnostics.launchCommand || "", /--nogui/);
  assert.match(logText, /Created window|Player joined the game|logged in with entity id/);
  return { diagnostics, logs, logText };
}

test.afterEach(async () => {
  await enableSessionFaultInjection(null);
  for (const sessionId of started.splice(0)) {
    try {
      await stopIfLive(sessionId);
    } catch {
      // Later tests still need a free live-session slot.
    }
  }
});

test("handoff loads an existing Experiment and names a missing id without substituting another pack", async () => {
  const store = await openTempStore();
  const cachePath = await tempDir("minecraft-lab-handoff-runtime-");
  try {
    await saveFixtureExperiment(store.storePath, { idea: "older hills", key: "older-handoff" });
    const latest = await saveFixtureExperiment(store.storePath, {
      idea: "handed steep hills",
      packFolder: COMPLETE_PACK,
      key: "handed-hills",
    });
    await declareSeeds({
      storePath: store.storePath,
      experimentId: latest.experimentId,
      seedList: [BIG_SEED, "42"],
      idempotencyKey: "declare-handoff",
    });

    const loaded = await receiveHandoff(store.storePath, latest.experimentId, BIG_SEED);
    assert.equal(loaded.selectedExperiment.experimentId, latest.experimentId);
    assert.equal(loaded.packFolder, latest.packSnapshotPath);
    assert.equal(loaded.seed, BIG_SEED);
    assert.equal(loaded.inspection.canStart, true);
    assert.equal(loaded.handoff.loaded, true);
    assert.notEqual(loaded.packFolder, "");

    const missing = await startSessionScreen({
      storePath: store.storePath,
      cachePath,
      experimentId: "exp-handoff-missing",
    });
    assert.equal(missing.startEnabled, false);
    assert.equal(missing.experimentFailure.code, "experiment-not-found");
    assert.match(missing.experimentFailure.message, /exp-handoff-missing|not found/i);
    assert.equal(missing.packFolder, "");
    assert.equal(missing.selectedExperiment, null);
    assert.equal(missing.fixturePack, null);
    assert.equal(missing.handoff.missing, true);

    const previousStore = process.env.MINECRAFT_LAB_STORE;
    process.env.MINECRAFT_LAB_STORE = store.storePath;
    process.env.MINECRAFT_LAB_NO_OPEN = "1";
    const page = await startServer({ port: 0 });
    try {
      const html = await fetch(`${page.url}/?experimentId=exp-handoff-missing`).then((response) => response.text());
      assert.match(html, /Start Session/);
      const screen = await fetch(
        `${page.url}/api/start-session?storePath=${encodeURIComponent(store.storePath)}&experimentId=exp-handoff-missing`,
      ).then((response) => response.json());
      assert.equal(screen.startEnabled, false);
      assert.equal(screen.selectedExperiment, null);
      assert.equal(screen.packFolder, "");
    } finally {
      await new Promise((resolve) => page.server.close(resolve));
      if (previousStore == null) delete process.env.MINECRAFT_LAB_STORE;
      else process.env.MINECRAFT_LAB_STORE = previousStore;
    }
  } finally {
    await store.close();
  }
});

test("client start opens the Minecraft window, Spectator is a button, stop saves, and reopen keeps the same world", { timeout: 900_000 }, async () => {
  const cachePath = await readyClientCache();
  const store = await openTempStore();
    const packFolder = await copyPack(SESSION_PACK);
    const stateDir = await tempDir("minecraft-lab-client-state-");
  process.env.MINECRAFT_LAB_STATE = stateDir;
  try {
    const saved = await saveFixtureExperiment(store.storePath, {
      idea: "client steep hills",
      packFolder,
      key: "client-hills",
    });
    await bootLab({ storePath: store.storePath, cachePath, minecraftVersion: VERSION });
    const screen = await startSessionScreen({
      storePath: store.storePath,
      cachePath,
      packFolder,
      seed: BIG_SEED,
      mode: "client",
      clearExperiment: true,
    });
    assert.equal(screen.mode, "client");
    assert.equal(screen.runtime.ready, true);
    assert.equal(screen.inspection.canStart, true);
    assert.equal(screen.startEnabled, true);

    const startedSession = await startLabSession(
      packFolder,
      BIG_SEED,
      "client",
      null,
      VERSION,
      cachePath,
      "req-client-big-seed",
      {
        experimentId: saved.experimentId,
        packSnapshotId: saved.packSnapshotId,
        packSnapshotPath: saved.packSnapshotPath,
        storePath: store.storePath,
      },
    );
    assert.equal(startedSession.ok, true, startedSession.failure?.message);
    started.push(startedSession.sessionId);
    assert.equal(startedSession.seed, BIG_SEED);
    assert.equal(startedSession.mode, "client");

    const ready = await waitForLabSession(startedSession.sessionId, "world-ready", 420_000);
    assert.equal(ready.state, "world-ready", ready.lastError?.message);
    assert.equal(ready.seed, BIG_SEED);
    assert.equal(ready.mode, "client");
    assert.ok(ready.worldPath);
    assert.equal(ready.viewpoint, null);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const stillReady = await readLabSession(startedSession.sessionId);
    assert.equal(stillReady.state, "world-ready");
    assert.equal(stillReady.viewpoint, null);
    await assertClientWindow(startedSession.sessionId);

    const status = await sessionStatusScreen(startedSession.sessionId);
    assert.equal(status.banner, "LIVE SESSION");
    assert.equal(status.spectatorEnabled, true);
    const logs = await readLabSessionLogs(startedSession.sessionId);
    assert.ok(logs.logPath);
    assert.ok((logs.lines || []).length > 0);

    const spectator = await enterSpectator(startedSession.sessionId);
    assert.equal(spectator.ok, true, spectator.failure?.message);
    assert.equal(spectator.state, "spectator-ready");
    assert.equal(typeof spectator.viewpoint?.x, "number");
    assert.equal(typeof spectator.viewpoint?.y, "number");
    assert.equal(typeof spectator.viewpoint?.z, "number");

    const deadline = Date.now() + 20_000;
    let experiment = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    while (Date.now() < deadline && !(experiment.sessionPointers || []).some((pointer) => pointer.outcome === "spectator")) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      experiment = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    }
    const spectatorPointer = (experiment.sessionPointers || []).find((pointer) => pointer.outcome === "spectator");
    assert.ok(spectatorPointer, "spectator history pointer should be saved or retry still in progress");
    assert.equal(spectatorPointer.seed, BIG_SEED);
    assert.equal(spectatorPointer.mode, "client");

    const stopped = await stopLabSession(startedSession.sessionId);
    assert.equal(stopped.ok, true, stopped.failure?.message);
    assert.equal(stopped.state, "stopped");
    assert.equal(stopped.worldPath, ready.worldPath);
    assert.equal(fsSync.existsSync(path.join(ready.worldPath, "level.dat")), true);

    const afterStop = await sessionStatusScreen(startedSession.sessionId);
    assert.equal(afterStop.reopenEnabled, true);
    const reopened = await reopenLabSession({
      sessionId: startedSession.sessionId,
      packFolder,
      seed: BIG_SEED,
      mode: "client",
      worldSavePath: ready.worldPath,
      minecraftVersion: VERSION,
      cachePath,
      requestId: "req-client-reopen",
      experimentId: saved.experimentId,
      storePath: store.storePath,
      waitForOutcome: true,
      budgetMs: 420_000,
    });
    assert.equal(reopened.ok, true, reopened.failure?.message);
    started.push(reopened.sessionId);
    assert.equal(reopened.worldPath, ready.worldPath);
    assert.equal(reopened.seed, BIG_SEED);
    assert.equal(reopened.mode, "client");
    await assertClientWindow(reopened.sessionId);
    await stopLabSession(reopened.sessionId);

    await fs.rm(packFolder, { recursive: true, force: true });
    const missing = await sessionStatusScreen(reopened.sessionId);
    assert.equal(missing.reopenEnabled, false);
    assert.match(missing.reopenBlockedReason || "", new RegExp(packFolder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const refused = await reopenLabSession({
      sessionId: reopened.sessionId,
      packFolder,
      seed: BIG_SEED,
      mode: "client",
      worldSavePath: ready.worldPath,
      minecraftVersion: VERSION,
      cachePath,
    });
    assert.equal(refused.ok, false);
    assert.match(refused.failure.message, new RegExp(packFolder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    await store.close();
  }
});

test("Spectator stays off for a server session and returns no-client-window", { timeout: 240_000 }, async () => {
  const cachePath = await readyServerCache();
  await bootLab({ cachePath, minecraftVersion: VERSION });
  const startedSession = await startLabSession(SESSION_PACK, "42", "server", null, VERSION, cachePath, "req-server-spectator");
  assert.equal(startedSession.ok, true, startedSession.failure?.message);
  started.push(startedSession.sessionId);
  const ready = await waitForLabSession(startedSession.sessionId, "world-ready", 180_000);
  assert.equal(ready.state, "world-ready");
  const status = await sessionStatusScreen(startedSession.sessionId);
  assert.equal(status.spectatorEnabled, false);
  assert.match(status.spectatorBlockedReason, /no client window/i);
  const spectator = await enterSpectator(startedSession.sessionId);
  assert.equal(spectator.ok, false);
  assert.equal(spectator.failure.code, "no-client-window");
  await stopLabSession(startedSession.sessionId);
});

test("reopen seed or pack-hash mismatch names both values and does not replace the saved datapack", { timeout: 300_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await copyPack(SESSION_PACK);
  await bootLab({ cachePath, minecraftVersion: VERSION });
  const first = await startLabSession(packFolder, "42", "server", null, VERSION, cachePath, "req-mismatch-first");
  assert.equal(first.ok, true, first.failure?.message);
  started.push(first.sessionId);
  const ready = await waitForLabSession(first.sessionId, "world-ready", 180_000);
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const worldPath = ready.worldPath;
  const originalHash = ready.packContentHash;
  const datapackFile = path.join(worldPath, "datapacks", ready.worldDatapackName, "pack.mcmeta");
  const copiedBefore = await fs.readFile(datapackFile, "utf8");
  await stopLabSession(first.sessionId);

  await fs.writeFile(
    path.join(packFolder, "pack.mcmeta"),
    `${JSON.stringify({ pack: { description: "edited after copy", min_format: [129, 0], max_format: [129, 0] } }, null, 2)}\n`,
  );
  const packMismatch = await reopenLabSession({
    packFolder,
    seed: "42",
    mode: "server",
    worldSavePath: worldPath,
    minecraftVersion: VERSION,
    cachePath,
    requestId: "req-pack-mismatch",
    waitForOutcome: true,
    budgetMs: 60_000,
  });
  assert.equal(packMismatch.ok, false);
  assert.equal(packMismatch.failure.code, "world-pack-mismatch");
  assert.equal(packMismatch.failure.worldPackHash, originalHash);
  assert.ok(packMismatch.failure.requestedPackHash);
  assert.notEqual(packMismatch.failure.requestedPackHash, originalHash);
  assert.match(packMismatch.failure.message, new RegExp(originalHash));
  assert.match(packMismatch.failure.message, new RegExp(packMismatch.failure.requestedPackHash));
  assert.equal(await fs.readFile(datapackFile, "utf8"), copiedBefore);

  await fs.writeFile(path.join(packFolder, "pack.mcmeta"), copiedBefore);
  const seedMismatch = await reopenLabSession({
    packFolder,
    seed: "99",
    mode: "server",
    worldSavePath: worldPath,
    minecraftVersion: VERSION,
    cachePath,
    requestId: "req-seed-mismatch",
    waitForOutcome: true,
    budgetMs: 60_000,
  });
  assert.equal(seedMismatch.ok, false);
  assert.equal(seedMismatch.failure.code, "world-seed-mismatch");
  assert.equal(String(seedMismatch.failure.worldSeed), "42");
  assert.equal(String(seedMismatch.failure.requestedSeed), "99");
  assert.match(seedMismatch.failure.message, /42/);
  assert.match(seedMismatch.failure.message, /99/);
  assert.equal(await fs.readFile(datapackFile, "utf8"), copiedBefore);
});

test("client start clicked while stop is saving shows queued, then starts", { timeout: 720_000 }, async () => {
  const cachePath = await readyClientCache();
  await bootLab({ cachePath, minecraftVersion: VERSION });
  const first = await startLabSession(SESSION_PACK, "7", "server", null, VERSION, cachePath, "req-queue-first");
  assert.equal(first.ok, true, first.failure?.message);
  started.push(first.sessionId);
  await waitForLabSession(first.sessionId, "world-ready", 180_000);
  await enableSessionFaultInjection({ delayStopSaveMs: 2000 });
  const stopPromise = stopLabSession(first.sessionId);
  const second = await startLabSession(SESSION_PACK, "8", "client", null, VERSION, cachePath, "req-queue-client");
  started.push(second.sessionId);
  assert.equal(second.ok, true, second.failure?.message);
  assert.equal(second.state, "queued");
  assert.equal(second.queued, true);
  assert.equal(second.mode, "client");
  const stopped = await stopPromise;
  assert.equal(stopped.ok, true);
  await enableSessionFaultInjection(null);
  const ready = await waitForLabSession(second.sessionId, "world-ready", 420_000);
  assert.equal(ready.seed, "8");
  assert.equal(ready.mode, "client");
  await assertClientWindow(second.sessionId);
  await stopLabSession(second.sessionId);
});

test("Session Status reattaches to a live client session and offers Spectator or Stop", { timeout: 720_000 }, async () => {
  const cachePath = await readyClientCache();
  const store = await openTempStore();
  const stateDir = await tempDir("minecraft-lab-client-reattach-");
  const env = {
    MINECRAFT_LAB_STORE: store.storePath,
    MINECRAFT_LAB_CACHE: cachePath,
    MINECRAFT_LAB_STATE: stateDir,
    MINECRAFT_LAB_NO_OPEN: "1",
  };
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  let first;
  let second;
  try {
    first = await startServer({ port: 0 });
    const startedSession = await fetch(`${first.url}/api/start-session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        packFolder: SESSION_PACK,
        seed: BIG_SEED,
        mode: "client",
        cachePath,
        minecraftVersion: VERSION,
        requestId: "req-client-reattach",
      }),
    }).then((response) => response.json());
    assert.equal(startedSession.ok, true, startedSession.failure?.message);
    started.push(startedSession.sessionId);
    const readyDeadline = Date.now() + 420_000;
    let status;
    while (Date.now() < readyDeadline) {
      status = await fetch(`${first.url}/api/session-status`).then((response) => response.json());
      if (status.session?.state === "world-ready") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(status.session.state, "world-ready");
    assert.equal(status.session.mode, "client");
    assert.equal(status.spectatorEnabled, true);
    await new Promise((resolve) => first.server.close(resolve));
    first = null;
    second = await startServer({ port: 0 });
    const reattached = await fetch(`${second.url}/api/session-status`).then((response) => response.json());
    assert.equal(reattached.reattached, true);
    assert.equal(reattached.session.sessionId, startedSession.sessionId);
    assert.equal(reattached.session.state, "world-ready");
    assert.equal(reattached.session.mode, "client");
    assert.equal(reattached.spectatorEnabled, true);
    assert.equal(reattached.banner, "LIVE SESSION");
    const stopped = await fetch(`${second.url}/api/stop-session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: startedSession.sessionId }),
    }).then((response) => response.json());
    assert.equal(stopped.ok, true);
  } finally {
    if (first) await new Promise((resolve) => first.server.close(resolve));
    if (second) await new Promise((resolve) => second.server.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
    await store.close();
  }
});

test("agent CLI starts a client session with a 64-bit seed and prints world and log paths", { timeout: 480_000 }, async () => {
  const cachePath = await readyClientCache();
  const store = await openTempStore();
  const stateDir = await tempDir("minecraft-lab-cli-client-");
  try {
    const saved = await saveFixtureExperiment(store.storePath, {
      idea: "cli client hills",
      packFolder: SESSION_PACK,
      key: "cli-client-hills",
    });
    const child = spawn(
      "make",
      ["-C", APP_ROOT, "session", `EXPERIMENT=${saved.experimentId}`, `SEED=${BIG_SEED}`, "MODE=client", "ARGS=--stop"],
      {
        env: {
          ...process.env,
          MINECRAFT_LAB_STORE: store.storePath,
          MINECRAFT_LAB_CACHE: cachePath,
          MINECRAFT_LAB_STATE: stateDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const output = await new Promise((resolve, reject) => {
      let text = "";
      const timer = setTimeout(() => reject(new Error(`CLI timed out:\n${text}`)), 450_000);
      child.stdout.on("data", (chunk) => {
        text += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        text += chunk.toString("utf8");
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(text);
        else reject(new Error(text));
      });
    });
    const parsed = JSON.parse(output.slice(output.indexOf("{")));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.seed, BIG_SEED);
    assert.equal(parsed.mode, "client");
    assert.ok(parsed.worldPath);
    assert.ok(parsed.logPath);
    assert.equal(parsed.stop.state, "stopped");
  } finally {
    await store.close();
  }
});
