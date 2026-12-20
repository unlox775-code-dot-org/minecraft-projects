import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  declareSeeds,
  enableStoreFaults,
  getExperiment,
  openTempStore,
} from "../../../packages/datastore/experiment-store/index.js";
import {
  enableSessionFaultInjection,
  getMinecraftSession,
} from "../../../packages/lib/minecraft-session/index.js";
import { pointerKey } from "../src/history.js";
import {
  bootLab,
  listSavedExperiments,
  readLabSession,
  readLabSessionLogs,
  recordSessionHistory,
  startLabSession,
  startSessionScreen,
  stopLabSession,
  waitForLabSession,
} from "../src/operations.js";
import { startServer } from "../src/server.js";
import {
  APP_ROOT,
  BIG_SEED,
  SESSION_PACK,
  VERSION,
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

test("server start with a real custom pack and 64-bit seed shows ports and world path", { timeout: 240_000 }, async () => {
  const cachePath = await readyServerCache();
  const store = await openTempStore();
  const stateDir = await tempDir("minecraft-lab-state-");
  process.env.MINECRAFT_LAB_STATE = stateDir;
  try {
    await bootLab({ storePath: store.storePath, cachePath, minecraftVersion: VERSION });
    const startedSession = await startLabSession(
      SESSION_PACK,
      BIG_SEED,
      "server",
      null,
      VERSION,
      cachePath,
      "req-big-seed",
    );
    assert.equal(startedSession.ok, true, startedSession.failure?.message);
    started.push(startedSession.sessionId);
    assert.equal(startedSession.seed, BIG_SEED);
    const ready = await waitForLabSession(startedSession.sessionId, "world-ready", 180_000);
    assert.equal(ready.state, "world-ready");
    assert.equal(ready.seed, BIG_SEED);
    assert.ok(ready.worldPath);
    assert.ok(ready.ports?.game);
    assert.equal(ready.mode, "server");
    const logs = await readLabSessionLogs(startedSession.sessionId);
    assert.ok(logs.logPath);
    const stopped = await stopLabSession(startedSession.sessionId);
    assert.equal(stopped.ok, true, stopped.failure?.message);
    assert.equal(stopped.state, "stopped");
    assert.equal(stopped.worldPath, ready.worldPath);
    const after = await readLabSession(startedSession.sessionId);
    assert.equal(after.seed, BIG_SEED);
  } finally {
    await store.close();
  }
});

test("start clicked while stop is saving shows queued, then starts", { timeout: 240_000 }, async () => {
  const cachePath = await readyServerCache();
  await bootLab({ cachePath, minecraftVersion: VERSION });
  const first = await startLabSession(SESSION_PACK, "7", "server", null, VERSION, cachePath, "req-first");
  assert.equal(first.ok, true, first.failure?.message);
  started.push(first.sessionId);
  await waitForLabSession(first.sessionId, "world-ready", 180_000);
  await enableSessionFaultInjection({ delayStopSaveMs: 2000 });
  const stopPromise = stopLabSession(first.sessionId);
  const second = await startLabSession(SESSION_PACK, "8", "server", null, VERSION, cachePath, "req-second");
  started.push(second.sessionId);
  assert.equal(second.ok, true, second.failure?.message);
  assert.equal(second.state, "queued");
  assert.equal(second.queued, true);
  const stopped = await stopPromise;
  assert.equal(stopped.ok, true);
  await enableSessionFaultInjection(null);
  const ready = await waitForLabSession(second.sessionId, "world-ready", 180_000);
  assert.equal(ready.seed, "8");
  const listedDuring = listSavedExperiments(undefined, "");
  const stoppedSecond = stopLabSession(second.sessionId);
  await listedDuring;
  await stoppedSecond;
});

test("Experiment session writes a history pointer, pack-folder start writes none, retry stays visible", { timeout: 240_000 }, async () => {
  const cachePath = await readyServerCache();
  const store = await openTempStore();
  try {
    const saved = await saveFixtureExperiment(store.storePath, {
      idea: "session hills",
      packFolder: SESSION_PACK,
      key: "session-hills",
    });
    await declareSeeds({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seedList: [BIG_SEED, "42"],
      idempotencyKey: "declare-session",
    });
    await bootLab({ storePath: store.storePath, cachePath, minecraftVersion: VERSION });
    const screen = await startSessionScreen({ storePath: store.storePath, cachePath });
    assert.equal(screen.selectedExperiment.experimentId, saved.experimentId);

    await enableStoreFaults(store.storePath, { transientDisk: true, waitBudgetMs: 250 });
    const startedSession = await startLabSession(
      saved.packSnapshotPath,
      BIG_SEED,
      "server",
      null,
      VERSION,
      cachePath,
      "req-history",
      {
        experimentId: saved.experimentId,
        packSnapshotId: saved.packSnapshotId,
        packSnapshotPath: saved.packSnapshotPath,
        storePath: store.storePath,
      },
    );
    assert.equal(startedSession.ok, true, startedSession.failure?.message);
    started.push(startedSession.sessionId);
    const ready = await waitForLabSession(startedSession.sessionId, "world-ready", 180_000);
    assert.equal(ready.state, "world-ready");
    const held = await recordSessionHistory(
      store.storePath,
      saved.experimentId,
      {
        sessionId: ready.sessionId,
        seed: String(ready.seed),
        packSnapshotId: saved.packSnapshotId,
        packSnapshotPath: saved.packSnapshotPath,
        worldPath: ready.worldPath,
        mode: "server",
        startedAt: new Date().toISOString(),
        outcome: "world-ready",
        logPath: ready.logPath,
      },
      pointerKey(saved.experimentId, ready.sessionId, "world-ready"),
    );
    assert.equal(held.status === "retry-in-progress" || held.ok === true, true);
    await enableStoreFaults(store.storePath, {});
    const deadline = Date.now() + 20_000;
    let experiment = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    while (Date.now() < deadline && !(experiment.sessionPointers || []).length) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      experiment = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    }
    assert.ok((experiment.sessionPointers || []).length >= 1);
    assert.equal(experiment.sessionPointers[0].seed, BIG_SEED);

    const stopped = await stopLabSession(startedSession.sessionId);
    assert.equal(stopped.state, "stopped");
    experiment = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.ok(experiment.sessionPointers.some((pointer) => pointer.outcome === "stopped" || pointer.outcome === "world-ready"));

    const packOnly = await startLabSession(SESSION_PACK, "42", "server", null, VERSION, cachePath, "req-pack-only", {
      experimentId: null,
      storePath: store.storePath,
    });
    started.push(packOnly.sessionId);
    await waitForLabSession(packOnly.sessionId, "world-ready", 180_000);
    await stopLabSession(packOnly.sessionId);
    const listed = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    const invented = listed.sessionPointers.filter((pointer) => pointer.sessionId === packOnly.sessionId);
    assert.equal(invented.length, 0);
  } finally {
    await enableStoreFaults(store.storePath, {});
    await store.close();
  }
});

test("crash keeps pack and seed selected and names the log path", { timeout: 240_000 }, async () => {
  const cachePath = await readyServerCache();
  await bootLab({ cachePath, minecraftVersion: VERSION });
  await enableSessionFaultInjection({ crashAfterReady: true });
  const startedSession = await startLabSession(SESSION_PACK, "99", "server", null, VERSION, cachePath, "req-crash");
  started.push(startedSession.sessionId);
  const crashed = await waitForLabSession(startedSession.sessionId, "crashed", 180_000);
  assert.equal(crashed.state, "crashed");
  assert.equal(crashed.seed, "99");
  assert.equal(crashed.packFolder, SESSION_PACK);
  assert.ok(crashed.logPath);
  await enableSessionFaultInjection(null);
});

test("agent CLI inspects, starts a server, prints world and log paths, records history, and stops", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const store = await openTempStore();
  const stateDir = await tempDir("minecraft-lab-cli-state-");
  try {
    const saved = await saveFixtureExperiment(store.storePath, {
      idea: "cli hills",
      packFolder: SESSION_PACK,
      key: "cli-hills",
    });
    const inspect = spawn(
      "node",
      ["src/agent.js", "inspect", "--pack", SESSION_PACK, "--cache", cachePath, "--store", store.storePath],
      { cwd: APP_ROOT, stdio: ["ignore", "pipe", "pipe"] },
    );
    const inspectOut = await new Promise((resolve, reject) => {
      let text = "";
      inspect.stdout.on("data", (chunk) => {
        text += chunk.toString("utf8");
      });
      inspect.on("close", (code) => (code === 0 ? resolve(text) : reject(new Error(text))));
    });
    assert.match(inspectOut, /"canStart": true/);

    const child = spawn(
      "make",
      ["-C", APP_ROOT, "session", `EXPERIMENT=${saved.experimentId}`, `SEED=${BIG_SEED}`, "MODE=server", "ARGS=--stop"],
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
      const timer = setTimeout(() => reject(new Error(`CLI timed out:\n${text}`)), 160_000);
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
    assert.ok(parsed.worldPath);
    assert.ok(parsed.logPath);
    assert.equal(parsed.stop.state, "stopped");
    const experiment = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.ok((experiment.sessionPointers || []).length >= 1);
    assert.equal(experiment.sessionPointers[0].seed, BIG_SEED);
  } finally {
    await store.close();
  }
});

test("Session Status reattaches to a live session after a lab UI restart", { timeout: 240_000 }, async () => {
  const cachePath = await readyServerCache();
  const store = await openTempStore();
  const stateDir = await tempDir("minecraft-lab-reattach-");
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
        seed: "42",
        mode: "server",
        cachePath,
        minecraftVersion: VERSION,
        requestId: "req-reattach",
      }),
    }).then((response) => response.json());
    assert.equal(startedSession.ok, true, startedSession.failure?.message);
    started.push(startedSession.sessionId);
    const readyDeadline = Date.now() + 180_000;
    let status;
    while (Date.now() < readyDeadline) {
      status = await fetch(`${first.url}/api/session-status`).then((response) => response.json());
      if (status.session?.state === "world-ready") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(status.session.state, "world-ready");
    await new Promise((resolve) => first.server.close(resolve));
    first = null;
    second = await startServer({ port: 0 });
    const reattached = await fetch(`${second.url}/api/session-status`).then((response) => response.json());
    assert.equal(reattached.reattached, true);
    assert.equal(reattached.session.sessionId, startedSession.sessionId);
    assert.equal(reattached.session.state, "world-ready");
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
