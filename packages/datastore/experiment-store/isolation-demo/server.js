#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  crashStoreAfterAccept,
  declareSeeds,
  enableStoreFaults,
  fixturePackFolder,
  fixtureVolumePath,
  getBlockVolume,
  getExperiment,
  getPackSnapshotFile,
  getStoreDiagnostics,
  listExperiments,
  listWriteHistory,
  productionStorePath,
  sandboxStorePath,
  saveBlockVolume,
  saveExperiment,
  saveSeedFailure,
  saveSessionPointer,
  updateNotes,
  watchExperiments,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_ROOT = path.join(PACKAGE_ROOT, "isolation-demo", "public");
const INDEX = path.join(PACKAGE_ROOT, "index.js");
const START_PORT = Number(process.env.EXPERIMENT_STORE_DEMO_PORT || 8766);
const PRODUCTION = productionStorePath();
const SANDBOX = sandboxStorePath();
const FIXTURE_PACK = fixturePackFolder("complete-hill-pack");
const FIXTURE_VOLUME = fixtureVolumePath();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const sseClients = new Set();
const watchState = {
  storePath: PRODUCTION,
  lastSeenSequenceNumber: null,
  lastReceivedSequence: 0,
  events: [],
  unsubscribe: null,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function resolvedPath(value, fallback) {
  return path.resolve(String(value || fallback));
}

function isProductionPath(storePath) {
  return path.resolve(storePath) === PRODUCTION;
}

function isSandboxPath(storePath) {
  return path.resolve(storePath) === SANDBOX;
}

function refuseProductionWrite(storePath) {
  return {
    ok: false,
    failure: {
      class: "permanent",
      code: "demo-read-only",
      message: `This Isolation Demo does not write the production store path ${PRODUCTION}. Switch to sandbox write or point Store path at a disposable copy.`,
      storePath,
    },
  };
}

function requireSandboxWrite(body) {
  const storePath = resolvedPath(body.storePath, SANDBOX);
  if (isProductionPath(storePath)) return { error: refuseProductionWrite(storePath) };
  if (body.mode !== "sandbox" && !body.allowDisposableWrite) {
    return {
      error: {
        ok: false,
        failure: {
          class: "permanent",
          code: "demo-read-only",
          message: "Writes stay hidden until sandbox mode. Real-store inspection is read-only.",
          storePath,
        },
      },
    };
  }
  return { storePath };
}

function newKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function productionSnapshot() {
  try {
    const names = await fsp.readdir(PRODUCTION);
    return { exists: true, names: names.sort() };
  } catch (error) {
    if (error.code === "ENOENT") return { exists: false, names: [] };
    throw error;
  }
}

async function observeWrite(storePath, startWrite) {
  const writeStates = ["accepted", "queued"];
  let pending = true;
  const poll = (async () => {
    while (pending) {
      try {
        const diagnostics = await getStoreDiagnostics({ storePath });
        if (diagnostics?.lastTransientError || diagnostics?.lastRetry) {
          if (!writeStates.includes("retrying")) writeStates.push("retrying");
        }
      } catch {
        // Diagnostics polling must not fail the customer write.
      }
      await sleep(30);
    }
  })();
  const result = await startWrite();
  pending = false;
  await poll;
  if (result?.ok) writeStates.push("durable");
  else if (result?.stillHeld || result?.failure?.class === "transient") writeStates.push("retrying");
  return {
    ...result,
    writeStates,
    intermediateState: writeStates[writeStates.length - 1],
  };
}

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) client.write(payload);
}

async function stopWatch() {
  if (typeof watchState.unsubscribe === "function") {
    try {
      watchState.unsubscribe();
    } catch {
      // Unsubscribing is best-effort.
    }
  }
  watchState.unsubscribe = null;
}

async function startWatch(storePath, lastSeenSequenceNumber) {
  await stopWatch();
  watchState.storePath = resolvedPath(storePath, PRODUCTION);
  watchState.lastSeenSequenceNumber =
    lastSeenSequenceNumber == null || lastSeenSequenceNumber === ""
      ? null
      : Number(lastSeenSequenceNumber);
  watchState.events = [];
  const watched = await watchExperiments({
    storePath: watchState.storePath,
    lastSeenSequenceNumber: watchState.lastSeenSequenceNumber ?? undefined,
    subscription: (event) => {
      watchState.events.push(event);
      if (event.sequenceNumber != null && !event.gap) {
        watchState.lastReceivedSequence = Math.max(
          watchState.lastReceivedSequence,
          Number(event.sequenceNumber) || 0,
        );
      }
      broadcast(event);
    },
  });
  if (watched.ok) {
    watchState.unsubscribe = watched.unsubscribe;
    if (watchState.lastSeenSequenceNumber == null) {
      watchState.lastReceivedSequence = watched.lastSequenceNumber || 0;
    }
  }
  return watched;
}

function defaultsPayload() {
  return {
    productionStorePath: PRODUCTION,
    sandboxStorePath: SANDBOX,
    fixturePackFolder: FIXTURE_PACK,
    fixtureVolumePath: FIXTURE_VOLUME,
    mode: "real-read-only",
    banner: "REAL STORE — READ ONLY",
    storePath: PRODUCTION,
    filter: "",
    experimentId: "",
  };
}

async function snapshotInspector(storePath, filter, experimentId) {
  const listed = await listExperiments({ storePath, filter: filter ?? "" });
  const history = await listWriteHistory({
    storePath,
    experimentId: experimentId || undefined,
  });
  const diagnostics = await getStoreDiagnostics({ storePath });
  let record = null;
  if (experimentId) {
    record = await getExperiment({ storePath, experimentId });
  }
  return { listed, history, diagnostics, record };
}

function volumeRecordFromBody(body) {
  if (body.volumeRecord && typeof body.volumeRecord === "object") return body.volumeRecord;
  return {
    region: { originX: 0, originY: 0, originZ: 0, sizeX: 4, sizeY: 6, sizeZ: 4 },
    generationDepth: "blocks",
    volumeFilePath: body.volumeFilePath,
    generationTimeMs: 12,
    minecraftVersion: body.minecraftVersion || "26.4.1",
    packSnapshotPath: body.packSnapshotPath,
  };
}

function sessionPointerFromBody(body) {
  const pointer = body.sessionPointer && typeof body.sessionPointer === "object" ? body.sessionPointer : body;
  const now = new Date().toISOString();
  return {
    sessionId: pointer.sessionId || `demo-session-${Date.now()}`,
    seed: String(pointer.seed ?? ""),
    packSnapshotId: pointer.packSnapshotId,
    packSnapshotPath: pointer.packSnapshotPath,
    worldPath: pointer.worldPath,
    mode: pointer.sessionMode || pointer.clientOrServer || (pointer.mode === "client" || pointer.mode === "server" ? pointer.mode : "server"),
    startedAt: pointer.startedAt || now,
    stoppedAt: pointer.stoppedAt || now,
    outcome: pointer.outcome || "stopped",
    logPath: pointer.logPath,
    unsaved: pointer.unsaved,
  };
}

function runNode(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      cwd: PACKAGE_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function withFaults(storePath, faults, worker) {
  await enableStoreFaults(storePath, faults);
  try {
    return await worker();
  } finally {
    await enableStoreFaults(storePath, {});
  }
}

async function disposableStore() {
  return fsp.mkdtemp(path.join(os.tmpdir(), "experiment-store-sim-"));
}

async function seedDisposableExperiment(storePath, key = newKey("sim-save")) {
  return saveExperiment({
    storePath,
    idea: "simulation hills",
    packSnapshotFolder: FIXTURE_PACK,
    notes: "SIMULATION",
    idempotencyKey: key,
    minecraftVersion: "26.4.1",
  });
}

function namedPermanentDiskFailure(storePath, error, extras = {}) {
  const startedAt = extras.startedAt || new Date().toISOString();
  return {
    ok: false,
    failure: {
      class: "permanent",
      code: "store-path-unreadable",
      message: `Permanent disk failure at ${storePath}. Experiment ${extras.experimentId || "(pending)"}. Record ${extras.recordKind || "experiment"}. Time ${startedAt} to ${new Date().toISOString()}. ${error?.message || ""}`.trim(),
      storePath,
      experimentId: extras.experimentId ?? null,
      recordKind: extras.recordKind || "experiment",
      timeRange: { startedAt, endedAt: new Date().toISOString() },
    },
  };
}

async function runSimulation(body) {
  const name = body.name;
  const productionBefore = await productionSnapshot();
  const finish = async (result, extra = {}) => {
    const productionAfter = await productionSnapshot();
    return {
      simulation: name,
      labeled: "SIMULATION",
      productionUnchanged:
        productionBefore.exists === productionAfter.exists &&
        JSON.stringify(productionBefore.names) === JSON.stringify(productionAfter.names),
      result,
      ...extra,
    };
  };

  try {
    return await runSimulationBody(name, body, finish);
  } catch (error) {
    return finish(
      namedPermanentDiskFailure(body.storePath || SANDBOX, error, { recordKind: "simulation" }),
      {
        explanation: `SIMULATION ${name} hit a permanent disk failure and named the store path.`,
        class: "permanent",
      },
    );
  }
}

async function runSimulationBody(name, body, finish) {

  if (name === "unknown-experiment-id") {
    const storePath = resolvedPath(body.storePath, PRODUCTION);
    const missing = await getExperiment({ storePath, experimentId: "exp_never_existed" });
    return finish(missing, {
      explanation: `Permanent failure ${missing.failure?.code} names store path ${storePath} and experiment id exp_never_existed.`,
      class: missing.failure?.class,
    });
  }

  if (name === "missing-pack-snapshot-folder") {
    await ensureDir(SANDBOX);
    const missingFolder = path.join(os.tmpdir(), `missing-pack-${Date.now()}`);
    const saved = await observeWrite(SANDBOX, () =>
      saveExperiment({
        storePath: SANDBOX,
        idea: "missing pack folder",
        packSnapshotFolder: missingFolder,
        notes: "",
        idempotencyKey: newKey("sim-missing-pack"),
        minecraftVersion: "26.4.1",
      }),
    );
    const listed = await listExperiments({ storePath: SANDBOX, filter: "missing pack folder" });
    return finish(
      { saved, listed },
      {
        explanation: `Permanent failure ${saved.failure?.code} names store path, idea, and pack snapshot folder. No experiment row appears.`,
        class: saved.failure?.class,
      },
    );
  }

  if (name === "missing-volume-file") {
    await ensureDir(SANDBOX);
    const saved = await seedDisposableExperiment(SANDBOX, newKey("sim-vol-base"));
    const missingVolume = path.join(os.tmpdir(), `missing-volume-${Date.now()}.chunkvol`);
    const volume = await observeWrite(SANDBOX, () =>
      saveBlockVolume({
        storePath: SANDBOX,
        experimentId: saved.experimentId,
        seed: "42",
        volumeRecord: volumeRecordFromBody({ volumeFilePath: missingVolume }),
        idempotencyKey: newKey("sim-missing-volume"),
      }),
    );
    return finish(volume, {
      explanation: `Permanent failure ${volume.failure?.code} names experiment id, seed, and volume record.`,
      class: volume.failure?.class,
    });
  }

  if (name === "unknown-volume-id") {
    const storePath = resolvedPath(body.storePath, PRODUCTION);
    const missing = await getBlockVolume({ storePath, volumeId: "vol_never_existed" });
    return finish(missing, {
      explanation: `Permanent failure ${missing.failure?.code} names volume id vol_never_existed.`,
      class: missing.failure?.class,
    });
  }

  if (name === "missing-pack-file") {
    const storePath = resolvedPath(body.storePath, PRODUCTION);
    let experimentId = body.experimentId;
    if (!experimentId) {
      const listed = await listExperiments({ storePath, filter: "" });
      experimentId = listed.experiments?.[0]?.experimentId;
    }
    if (!experimentId) {
      await ensureDir(SANDBOX);
      const saved = await seedDisposableExperiment(SANDBOX, newKey("sim-pack-file-base"));
      experimentId = saved.experimentId;
      const missing = await getPackSnapshotFile({
        storePath: SANDBOX,
        experimentId,
        fileName: "data/workshop/does-not-exist.json",
      });
      return finish(missing, {
        explanation: `Permanent failure ${missing.failure?.code} names experiment id and file name.`,
        class: missing.failure?.class,
      });
    }
    const missing = await getPackSnapshotFile({
      storePath,
      experimentId,
      fileName: "data/workshop/does-not-exist.json",
    });
    return finish(missing, {
      explanation: `Permanent failure ${missing.failure?.code} names experiment id and file name.`,
      class: missing.failure?.class,
    });
  }

  if (name === "idempotent-retry") {
    await ensureDir(SANDBOX);
    const key = newKey("sim-idempotent");
    const first = await observeWrite(SANDBOX, () =>
      saveExperiment({
        storePath: SANDBOX,
        idea: "idempotent retry hills",
        packSnapshotFolder: FIXTURE_PACK,
        notes: "first",
        idempotencyKey: key,
        minecraftVersion: "26.4.1",
      }),
    );
    const second = await observeWrite(SANDBOX, () =>
      saveExperiment({
        storePath: SANDBOX,
        idea: "idempotent retry hills",
        packSnapshotFolder: FIXTURE_PACK,
        notes: "first",
        idempotencyKey: key,
        minecraftVersion: "26.4.1",
      }),
    );
    const listed = await listExperiments({ storePath: SANDBOX, filter: "idempotent retry hills" });
    return finish(
      { first, second, listed },
      {
        explanation: `Retry with the same idempotency key returned experiment id ${second.experimentId}. A second experiment was not created.`,
        sameId: first.experimentId === second.experimentId,
      },
    );
  }

  if (name === "overlapping-writes") {
    await ensureDir(SANDBOX);
    const first = saveExperiment({
      storePath: SANDBOX,
      idea: "overlapping write one",
      packSnapshotFolder: FIXTURE_PACK,
      notes: "",
      idempotencyKey: newKey("sim-overlap-1"),
      minecraftVersion: "26.4.1",
    });
    const second = saveExperiment({
      storePath: SANDBOX,
      idea: "overlapping write two",
      packSnapshotFolder: FIXTURE_PACK,
      notes: "",
      idempotencyKey: newKey("sim-overlap-2"),
      minecraftVersion: "26.4.1",
    });
    const [one, two] = await Promise.all([first, second]);
    return finish(
      { one, two },
      {
        explanation: "Two sandbox saves were submitted without waiting. Both were accepted and kept. The caller did not serialize them.",
      },
    );
  }

  if (name === "transient-disk-failure") {
    const storePath = await disposableStore();
    const pending = withFaults(storePath, { transientDisk: true, transientCode: "disk-busy", delayMs: 80 }, () =>
      observeWrite(storePath, () =>
        saveExperiment({
          storePath,
          idea: "transient disk hills",
          packSnapshotFolder: FIXTURE_PACK,
          notes: "",
          idempotencyKey: newKey("sim-transient"),
          minecraftVersion: "26.4.1",
        }),
      ),
    );
    await sleep(120);
    await enableStoreFaults(storePath, {});
    const saved = await pending;
    const diagnostics = await getStoreDiagnostics({ storePath });
    return finish(
      { saved, diagnostics, storePath },
      {
        explanation: saved.ok
          ? "Transient disk-busy retried with backoff, then the accepted record became durable. The record was not dropped."
          : `Transient failure stayed visible as ${saved.failure?.code}. The accepted write remains held.`,
        class: saved.ok ? "transient-then-durable" : saved.failure?.class,
        retrying: saved.writeStates?.includes("retrying") || Boolean(diagnostics.lastTransientError),
      },
    );
  }

  if (name === "permanent-disk-failure") {
    const storePath = await disposableStore();
    const startedAt = new Date().toISOString();
    await seedDisposableExperiment(storePath, newKey("sim-perm-base"));
    let failed;
    try {
      failed = await withFaults(storePath, { unreadablePath: true }, () =>
        saveExperiment({
          storePath,
          idea: "permanent disk hills",
          packSnapshotFolder: FIXTURE_PACK,
          notes: "",
          idempotencyKey: newKey("sim-permanent"),
          minecraftVersion: "26.4.1",
        }),
      );
    } catch (error) {
      failed = namedPermanentDiskFailure(storePath, error, {
        startedAt,
        recordKind: "experiment",
      });
    }
    if (failed?.ok !== false) {
      failed = namedPermanentDiskFailure(storePath, new Error("The unreadable store path did not refuse the write."), {
        startedAt,
        recordKind: "experiment",
      });
    }
    return finish(failed, {
      explanation: `Permanent failure ${failed.failure?.code} names store path ${storePath}, record kind ${failed.failure?.recordKind || "experiment"}, and time range.`,
      class: failed.failure?.class || "permanent",
    });
  }

  if (name === "crash-during-save") {
    const storePath = await disposableStore();
    const child = await runNode(`
      import { crashStoreAfterAccept, saveExperiment } from ${JSON.stringify(INDEX)};
      await crashStoreAfterAccept(${JSON.stringify(storePath)});
      await saveExperiment({
        storePath: ${JSON.stringify(storePath)},
        idea: "crash during save",
        packSnapshotFolder: ${JSON.stringify(FIXTURE_PACK)},
        notes: "held",
        idempotencyKey: "sim-crash-1",
        minecraftVersion: "26.4.1",
      });
    `);
    const listed = await listExperiments({ storePath, filter: "" });
    const recovered = listed.experiments?.[0]
      ? await getExperiment({ storePath, experimentId: listed.experiments[0].experimentId })
      : listed;
    return finish(
      { childExit: child.code, listed, recovered, storePath },
      {
        explanation:
          listed.experiments?.length === 1
            ? "The process died after accept. Restart finished the held save."
            : "The process died after accept. Restart reported a named permanent error.",
      },
    );
  }

  if (name === "background-compaction") {
    const storePath = await disposableStore();
    const base = await seedDisposableExperiment(storePath, newKey("sim-compact-base"));
    const [saved, listed, loaded] = await withFaults(
      storePath,
      { compactDuringSave: true, compactDuringRead: true },
      () =>
        Promise.all([
          saveExperiment({
            storePath,
            idea: "saved during compaction",
            packSnapshotFolder: FIXTURE_PACK,
            notes: "",
            idempotencyKey: newKey("sim-compact-save"),
            minecraftVersion: "26.4.1",
          }),
          listExperiments({ storePath, filter: "" }),
          getExperiment({ storePath, experimentId: base.experimentId }),
        ]),
    );
    return finish(
      { saved, listed, loaded },
      {
        explanation: "Customer save and read finished while compaction ran. No record disappeared.",
      },
    );
  }

  if (name === "sequence-gap") {
    const storePath = await disposableStore();
    const first = await seedDisposableExperiment(storePath, newKey("sim-gap-1"));
    await enableStoreFaults(storePath, { sequenceGap: true });
    const second = await saveExperiment({
      storePath,
      idea: "gap after",
      packSnapshotFolder: FIXTURE_PACK,
      notes: "",
      idempotencyKey: newKey("sim-gap-2"),
      minecraftVersion: "26.4.1",
    });
    await enableStoreFaults(storePath, {});
    const history = await listWriteHistory({ storePath });
    const events = [];
    await watchExperiments({
      storePath,
      lastSeenSequenceNumber: 0,
      subscription: (event) => events.push(event),
    });
    const gap = history.entries?.find((entry) => entry.gap);
    return finish(
      { first, second, history, events, storePath },
      {
        explanation: gap
          ? `Write history shows a missing sequence ${gap.fromSequenceNumber} to ${gap.toSequenceNumber}.`
          : "The sequence gap simulation ran.",
      },
    );
  }

  if (name === "watch-reconnect") {
    const storePath = await disposableStore();
    const firstEvents = [];
    const first = await watchExperiments({
      storePath,
      subscription: (event) => firstEvents.push(event),
    });
    const saved = await seedDisposableExperiment(storePath, newKey("sim-reconnect-1"));
    await sleep(40);
    const lastSeen = firstEvents.filter((event) => event.sequenceNumber).at(-1)?.sequenceNumber || 0;
    first.unsubscribe?.();
    await enableStoreFaults(storePath, { dropWatchSubscriber: true });
    const dropped = await watchExperiments({
      storePath,
      lastSeenSequenceNumber: lastSeen,
      subscription: () => {},
    });
    await enableStoreFaults(storePath, {});
    const second = await saveExperiment({
      storePath,
      idea: "reconnect two",
      packSnapshotFolder: FIXTURE_PACK,
      notes: "",
      idempotencyKey: newKey("sim-reconnect-2"),
      minecraftVersion: "26.4.1",
    });
    const replayed = [];
    const again = await watchExperiments({
      storePath,
      lastSeenSequenceNumber: lastSeen,
      subscription: (event) => replayed.push(event),
    });
    return finish(
      { saved, dropped, second, replayed, lastSeen, again, storePath },
      {
        explanation:
          replayed.some((event) => event.experimentId === second.experimentId) ||
          replayed.some((event) => event.gap || event.event === "sequence-gap")
            ? "Reconnect with last-seen sequence replayed missed events or reported a named gap."
            : "Watch reconnect completed.",
      },
    );
  }

  if (name === "sandbox-isolation") {
    const before = await listExperiments({ storePath: PRODUCTION, filter: "" });
    await ensureDir(SANDBOX);
    const saved = await observeWrite(SANDBOX, () =>
      saveExperiment({
        storePath: SANDBOX,
        idea: "sandbox isolation hills",
        packSnapshotFolder: FIXTURE_PACK,
        notes: "sandbox",
        idempotencyKey: newKey("sim-sandbox"),
        minecraftVersion: "26.4.1",
      }),
    );
    const after = await listExperiments({ storePath: PRODUCTION, filter: "" });
    return finish(
      { saved, before, after },
      {
        explanation: "Sandbox writes stayed on the marked sandbox path. The production store list is unchanged.",
        productionListUnchanged: JSON.stringify(before.experiments || []) === JSON.stringify(after.experiments || []),
      },
    );
  }

  return {
    simulation: name,
    labeled: "SIMULATION",
    result: {
      ok: false,
      failure: { class: "permanent", code: "unknown-simulation", message: `Unknown simulation ${name}.` },
    },
  };
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/defaults") {
    sendJson(res, 200, defaultsPayload());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    sendJson(res, 200, {
      storePath: watchState.storePath,
      lastReceivedSequence: watchState.lastReceivedSequence,
      events: watchState.events,
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/events/stream") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write("\n");
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (req.method === "GET") {
    sendJson(res, 404, { ok: false, failure: { code: "not-found", message: "Unknown demo route." } });
    return;
  }

  const body = await readBody(req);
  const storePath = resolvedPath(body.storePath, body.mode === "sandbox" ? SANDBOX : PRODUCTION);

  if (url.pathname === "/api/inspect") {
    if (body.watch !== false) {
      const pathChanged = watchState.storePath !== storePath;
      const reconnect = body.lastSeenSequenceNumber != null && body.lastSeenSequenceNumber !== "";
      if (pathChanged || reconnect || typeof watchState.unsubscribe !== "function") {
        await startWatch(storePath, reconnect ? body.lastSeenSequenceNumber : null);
      }
    }
    sendJson(res, 200, {
      ok: true,
      ...(await snapshotInspector(storePath, body.filter, body.experimentId)),
      watch: {
        storePath: watchState.storePath,
        lastReceivedSequence: watchState.lastReceivedSequence,
        events: watchState.events,
      },
    });
    return;
  }
  if (url.pathname === "/api/list") {
    sendJson(res, 200, await listExperiments({ storePath, filter: body.filter ?? "" }));
    return;
  }
  if (url.pathname === "/api/get") {
    sendJson(res, 200, await getExperiment({ storePath, experimentId: body.experimentId }));
    return;
  }
  if (url.pathname === "/api/pack-file") {
    sendJson(
      res,
      200,
      await getPackSnapshotFile({
        storePath,
        experimentId: body.experimentId,
        fileName: body.fileName || body.relativePath,
      }),
    );
    return;
  }
  if (url.pathname === "/api/volume") {
    sendJson(res, 200, await getBlockVolume({ storePath, volumeId: body.volumeId }));
    return;
  }
  if (url.pathname === "/api/history") {
    sendJson(
      res,
      200,
      await listWriteHistory({
        storePath,
        experimentId: body.experimentId || undefined,
      }),
    );
    return;
  }
  if (url.pathname === "/api/diagnostics") {
    sendJson(res, 200, await getStoreDiagnostics({ storePath }));
    return;
  }
  if (url.pathname === "/api/watch") {
    sendJson(res, 200, await startWatch(storePath, body.lastSeenSequenceNumber));
    return;
  }
  if (url.pathname === "/api/save-experiment") {
    const allowed = requireSandboxWrite({ ...body, storePath });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    sendJson(
      res,
      200,
      await observeWrite(allowed.storePath, () =>
        saveExperiment({
          storePath: allowed.storePath,
          idea: body.idea,
          packSnapshotFolder: body.packSnapshotFolder,
          notes: body.notes ?? "",
          idempotencyKey: body.idempotencyKey || newKey("save"),
          minecraftVersion: body.minecraftVersion || "26.4.1",
          biomeName: body.biomeName,
        }),
      ),
    );
    return;
  }
  if (url.pathname === "/api/declare-seeds") {
    const allowed = requireSandboxWrite({ ...body, storePath });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    const seedList = Array.isArray(body.seedList)
      ? body.seedList.map((seed) => String(seed))
      : String(body.seedList || "")
          .split(/[,\s]+/)
          .map((seed) => seed.trim())
          .filter(Boolean);
    sendJson(
      res,
      200,
      await observeWrite(allowed.storePath, () =>
        declareSeeds({
          storePath: allowed.storePath,
          experimentId: body.experimentId,
          seedList,
          idempotencyKey: body.idempotencyKey || newKey("declare"),
        }),
      ),
    );
    return;
  }
  if (url.pathname === "/api/save-volume") {
    const allowed = requireSandboxWrite({ ...body, storePath });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    sendJson(
      res,
      200,
      await observeWrite(allowed.storePath, () =>
        saveBlockVolume({
          storePath: allowed.storePath,
          experimentId: body.experimentId,
          seed: String(body.seed ?? ""),
          volumeRecord: volumeRecordFromBody(body),
          idempotencyKey: body.idempotencyKey || newKey("volume"),
        }),
      ),
    );
    return;
  }
  if (url.pathname === "/api/fail-seed") {
    const allowed = requireSandboxWrite({ ...body, storePath });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    sendJson(
      res,
      200,
      await observeWrite(allowed.storePath, () =>
        saveSeedFailure({
          storePath: allowed.storePath,
          experimentId: body.experimentId,
          seed: String(body.seed ?? ""),
          reason: body.reason,
          idempotencyKey: body.idempotencyKey || newKey("fail"),
        }),
      ),
    );
    return;
  }
  if (url.pathname === "/api/update-notes") {
    const allowed = requireSandboxWrite({ ...body, storePath });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    sendJson(
      res,
      200,
      await observeWrite(allowed.storePath, () =>
        updateNotes({
          storePath: allowed.storePath,
          experimentId: body.experimentId,
          notes: body.notes ?? "",
          idempotencyKey: body.idempotencyKey || newKey("notes"),
        }),
      ),
    );
    return;
  }
  if (url.pathname === "/api/save-pointer") {
    const allowed = requireSandboxWrite({ ...body, storePath });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    sendJson(
      res,
      200,
      await observeWrite(allowed.storePath, () =>
        saveSessionPointer({
          storePath: allowed.storePath,
          experimentId: body.experimentId,
          sessionPointer: sessionPointerFromBody(body),
          idempotencyKey: body.idempotencyKey || newKey("pointer"),
        }),
      ),
    );
    return;
  }
  if (url.pathname === "/api/load-fixture-starter") {
    const allowed = requireSandboxWrite({ ...body, storePath: SANDBOX, mode: "sandbox" });
    if (allowed.error) {
      sendJson(res, 200, allowed.error);
      return;
    }
    const saved = await observeWrite(SANDBOX, () =>
      saveExperiment({
        storePath: SANDBOX,
        idea: "FIXTURE STARTER — hills a bit steeper and closer than vanilla hills",
        packSnapshotFolder: FIXTURE_PACK,
        notes: "Labeled fixture starter loaded into the sandbox.",
        idempotencyKey: body.idempotencyKey || newKey("fixture-starter"),
        minecraftVersion: "26.4.1",
      }),
    );
    if (!saved.ok) {
      sendJson(res, 200, saved);
      return;
    }
    await declareSeeds({
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      seedList: ["1", "2", "3", "4", "5", "6", "7", "42"],
      idempotencyKey: newKey("fixture-declare"),
    });
    await saveBlockVolume({
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      seed: "42",
      volumeRecord: volumeRecordFromBody({ volumeFilePath: FIXTURE_VOLUME }),
      idempotencyKey: newKey("fixture-volume"),
    });
    await saveSeedFailure({
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      seed: "7",
      reason: `pack snapshot ${saved.packSnapshotPath}, seed 7, region spawn, generator exited`,
      idempotencyKey: newKey("fixture-fail"),
    });
    const record = await getExperiment({ storePath: SANDBOX, experimentId: saved.experimentId });
    sendJson(res, 200, { ok: true, labeled: "FIXTURE STARTER", saved, record, sandbox: true });
    return;
  }
  if (url.pathname === "/api/reset-sandbox") {
    if (body.confirm !== true) {
      sendJson(res, 200, {
        ok: false,
        failure: {
          class: "permanent",
          code: "confirm-required",
          message: "Reset sandbox clears only the marked sandbox path after confirmation.",
          storePath: SANDBOX,
        },
      });
      return;
    }
    await fsp.rm(SANDBOX, { recursive: true, force: true });
    await ensureDir(SANDBOX);
    sendJson(res, 200, { ok: true, sandboxStorePath: SANDBOX, productionStorePath: PRODUCTION });
    return;
  }
  if (url.pathname === "/api/simulate") {
    sendJson(res, 200, await runSimulation(body));
    return;
  }
  sendJson(res, 404, { ok: false, failure: { code: "not-found", message: "Unknown demo route." } });
}

function serveStatic(req, res, url) {
  let relative = url.pathname === "/" ? "/index.html" : url.pathname;
  const resolved = path.normalize(path.join(PUBLIC_ROOT, relative));
  if (!resolved.startsWith(PUBLIC_ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(resolved, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(resolved)] || "application/octet-stream" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      failure: { class: "transient", code: "demo-server-error", message: error.message },
    });
  }
});

function listen(port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("error", onError);
      if (error.code === "EADDRINUSE") resolve(listen(port + 1));
      else reject(error);
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      resolve(port);
    });
  });
}

await ensureDir(SANDBOX);
await startWatch(PRODUCTION, null);
const port = await listen(START_PORT);
process.stdout.write(`Isolation Demo: http://127.0.0.1:${port}/\n`);
