import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  TARGET_MINECRAFT_VERSION,
  getVanillaCacheStatus,
  inspectPack,
} from "../../../lib/worldgen-files/index.js";
import {
  readVolumeBytes,
  readVolumeFile,
  summarizeBlockVolume,
} from "../../../lib/chunk-sampler/index.js";
import { permanent, timeRangeNow, transient } from "./errors.js";
import {
  copyFileVerified,
  looksLikeUtf8Text,
  newId,
  pathExists,
  readFileSafe,
  rmrf,
  sha256Hex,
  sleep,
  writeFileAtomic,
} from "./fsutil.js";
import {
  armCrashAfterAccept,
  consumeCrashAfterAccept,
  consumeSequenceGap,
  faultsFor,
  pathForcedUnreadable,
  setStoreFaults,
} from "./faults.js";
import {
  clearHeldWrite,
  heldWriteCount,
  heldWriteInFlight,
  markHeldInFlight,
  persistHeldWrite,
  unmarkHeldInFlight,
} from "./held.js";
import {
  buildEventPayload,
  publishDurableEvents,
  watchExperiments as watchExperimentsImpl,
} from "./events.js";
import {
  maybeCompactDuringCustomerWork,
  resumeBackgroundWork,
  runStoreCompaction,
  scheduleCompaction,
  stopBackgroundWork,
} from "./compact.js";
import { isRecovering, recoverHeldWrites } from "./recover.js";
import {
  beginCustomerOp,
  diagnosticsSnapshot,
  recordSaveOutcome,
  recordTelemetry,
} from "./runtime-state.js";
import {
  appendWriteLog,
  ensureStoreLayout,
  listExperimentRecords,
  missingStoreFailure,
  readExperimentRecord,
  readIdempotency,
  readMeta,
  readWriteLog,
  snapshotFolderStatus,
  writeExperimentRecord,
  writeIdempotency,
  writeMeta,
} from "./persist.js";
import {
  experimentDir,
  fixture64BitVolumePath,
  fixturePackFolder,
  fixtureVolumePath,
  isInside,
  packSnapshotPath,
  productionStorePath,
  resolveStorePath,
  sandboxStorePath,
  scratchWorldFixturePath,
  toPosix,
  truncatedVolumePath,
  volumeLocation,
  volumesDir,
} from "./paths.js";
import { enqueueWrite, queueDepth, retryUntilDurable } from "./queue.js";

export {
  fixture64BitVolumePath,
  fixturePackFolder,
  fixtureVolumePath,
  productionStorePath,
  sandboxStorePath,
  scratchWorldFixturePath,
  truncatedVolumePath,
};

const SESSION_OUTCOMES = new Set([
  "world-ready",
  "spectator",
  "stopped",
  "stopped-without-save",
  "crashed",
]);
const SESSION_MODES = new Set(["client", "server"]);
const DECIMAL_SEED = /^-?\d+$/;
const MIN_MINECRAFT_SEED = -(2n ** 63n);
const MAX_MINECRAFT_SEED = 2n ** 63n - 1n;

function requireStorePath(options) {
  const storePath = options?.storePath;
  if (storePath == null || String(storePath).trim() === "") {
    return { error: missingStoreFailure(storePath) };
  }
  return { storePath: resolveStorePath(storePath) };
}

async function inspectStoreReadable(storePath) {
  if (pathForcedUnreadable(storePath)) {
    return {
      ok: false,
      failure: permanent("store-path-unreadable", `Store path is unreadable: ${storePath}.`, { storePath }),
    };
  }
  if (!(await pathExists(storePath))) {
    return { ok: true, empty: true };
  }
  try {
    await fs.access(storePath, fs.constants.R_OK);
    const stat = await fs.stat(storePath);
    if (!stat.isDirectory()) {
      return {
        ok: false,
        failure: permanent("store-path-unreadable", `Store path is not a readable directory: ${storePath}.`, {
          storePath,
        }),
      };
    }
    return { ok: true, empty: false };
  } catch (error) {
    if (error?.code === "ENOENT") return { ok: true, empty: true };
    return {
      ok: false,
      failure: permanent("store-path-unreadable", `Store path is unreadable: ${storePath}.`, { storePath }),
    };
  }
}

function fingerprint(value) {
  return sha256Hex(Buffer.from(JSON.stringify(value)));
}

function payloadConflict(existing, nextFingerprint, extras) {
  if (existing.fingerprint === nextFingerprint) return null;
  return permanent(
    "idempotency-conflict",
    `Idempotency key ${extras.idempotencyKey} was already used with a different payload.`,
    extras,
  );
}

async function recordedMinecraftVersion(requested) {
  if (requested) return String(requested);
  const status = await getVanillaCacheStatus(TARGET_MINECRAFT_VERSION);
  if (status?.ok || status?.present) return TARGET_MINECRAFT_VERSION;
  return "current-targeted-release";
}

function inspectVersion(requested) {
  if (!requested || requested === "current-targeted-release") return TARGET_MINECRAFT_VERSION;
  return String(requested);
}

function mapLoadable(inspection) {
  if (inspection.loadable === "unknown" || inspection.loadable === "unchecked") {
    return {
      loadable: "unchecked",
      loadableReason:
        inspection.failure?.message ||
        "Loadability could not be checked because the vanilla cache is missing.",
    };
  }
  return {
    loadable: Boolean(inspection.loadable),
    loadableReason: inspection.loadable ? null : inspection.failure?.message || null,
  };
}

function mapInspectFailure(inspection, extras) {
  const code = inspection?.failure?.code;
  if (
    code === "write-incomplete" ||
    inspection?.writeState === "write-incomplete" ||
    inspection?.incompleteWrite
  ) {
    return transient("write-incomplete", inspection.failure?.message || "Pack folder is write-incomplete.", extras);
  }
  if (code === "io-busy" || code === "write-wait-timeout") {
    return transient("disk-busy", inspection.failure?.message || "Pack inventory is busy.", extras);
  }
  if (code === "pack-folder-missing") {
    return permanent(
      "pack-snapshot-missing",
      `Pack folder is missing: ${extras.packSnapshotFolder}. Store path: ${extras.storePath}. Idea: ${extras.idea}.`,
      extras,
    );
  }
  if (code === "permission-denied" || code === "unreadable-pack") {
    return permanent(
      "pack-snapshot-unreadable",
      `Pack folder is unreadable: ${extras.packSnapshotFolder}. Store path: ${extras.storePath}. Idea: ${extras.idea}.`,
      extras,
    );
  }
  if (code === "path-outside-pack") {
    return permanent(
      "path-outside-snapshot",
      inspection.failure?.message || "A pack path escapes the pack folder.",
      extras,
    );
  }
  return permanent(
    "pack-snapshot-incomplete",
    inspection?.failure?.message ||
      `Pack folder ${extras.packSnapshotFolder} is missing pack.mcmeta, has no biome files, or is otherwise incomplete.`,
    extras,
  );
}

async function inventoryCompletedPack(minecraftVersion, packFolder, extras) {
  const inspection = await inspectPack(inspectVersion(minecraftVersion), packFolder);
  if (
    inspection?.writeState === "write-incomplete" ||
    inspection?.incompleteWrite ||
    inspection?.failure?.code === "write-incomplete"
  ) {
    return mapInspectFailure(inspection, extras);
  }
  const completeFiles = Array.isArray(inspection?.files) && inspection.files.length > 0;
  const completeEnough =
    completeFiles &&
    inspection.writeState === "complete" &&
    (inspection.ok === true || inspection.loadable === false || inspection.loadable === "unknown");
  if (!completeEnough) {
    return mapInspectFailure(inspection || {}, extras);
  }
  for (const file of inspection.files) {
    const relative = toPosix(file.path || "");
    if (!relative || relative.includes("..") || path.isAbsolute(relative)) {
      return permanent("path-outside-snapshot", `Pack copy list path escapes the pack: ${file.path}.`, {
        ...extras,
        relativePath: file.path,
      });
    }
  }
  return { ok: true, inspection };
}

async function copySnapshot(sourceFolder, destFolder, files) {
  await fs.mkdir(destFolder, { recursive: true });
  const saved = [];
  for (const file of files) {
    const relative = toPosix(file.path);
    const source = path.join(sourceFolder, relative);
    const dest = path.join(destFolder, relative);
    if (!isInside(sourceFolder, source) || !isInside(destFolder, dest)) {
      const error = new Error(`path escapes pack: ${relative}`);
      error.code = "path-outside-snapshot";
      throw error;
    }
    const copied = await copyFileVerified(source, dest, file.sha256);
    saved.push({
      relativePath: relative,
      roleHint: file.role || null,
      kind: file.kind || null,
      byteLength: copied.byteLength,
      sha256: copied.sha256,
    });
  }
  return saved;
}

function publicPackFiles(record) {
  return (record.packFiles || []).map((file) => ({
    relativePath: file.relativePath,
    roleHint: file.roleHint ?? null,
    kind: file.kind ?? null,
    byteLength: file.byteLength ?? null,
    sha256: file.sha256 ?? null,
  }));
}

async function nextSequence(storePath) {
  const meta = await readMeta(storePath);
  let next = (meta.lastSequenceNumber || 0) + 1;
  if (consumeSequenceGap(storePath)) next += 1;
  return next;
}

async function withCustomerOp(storePath, worker) {
  const end = beginCustomerOp(storePath);
  try {
    return await worker();
  } finally {
    end();
  }
}

async function replayHeldWrite(item) {
  const storePath = item.options?.storePath;
  if (storePath && heldWriteInFlight(storePath, item.id)) return { ok: true, skipped: true };
  const options = { ...(item.options || {}) };
  switch (item.operation) {
    case "saveExperiment":
      return saveExperiment(options);
    case "updateNotes":
      return updateNotes(options);
    case "saveSessionPointer":
      return saveSessionPointer(options);
    case "declareSeeds":
      return declareSeeds(options);
    case "saveBlockVolume":
      return saveBlockVolume(options);
    case "saveSeedFailure":
      return saveSeedFailure(options);
    default:
      return permanent("invalid-input", `Unknown held write operation ${item.operation}.`, {
        storePath: options.storePath,
        experimentId: item.experimentId,
        recordKind: item.recordKind,
      });
  }
}

async function prepareStore(storePath) {
  if (!isRecovering(storePath)) {
    await recoverHeldWrites(storePath, replayHeldWrite);
  }
}

async function applyWriteFaults(storePath, extras) {
  const faults = faultsFor(storePath);
  if (faults.compactDuringSave) {
    maybeCompactDuringCustomerWork(storePath);
  }
  if (faults.delayMs) {
    await sleep(Number(faults.delayMs) || 0);
  }
  if (pathForcedUnreadable(storePath)) {
    return permanent(
      "store-path-unreadable",
      `Store path is unreadable: ${storePath}. Experiment ${extras.experimentId || "(pending)"}. Record ${extras.recordKind}. Time ${extras.timeRange?.startedAt} to ${extras.timeRange?.endedAt}.`,
      extras,
    );
  }
  if (faults.transientDisk) {
    const code = faults.transientCode || "disk-busy";
    return transient(code, `Transient ${code} while writing ${extras.recordKind} at ${storePath}.`, extras);
  }
  return null;
}

async function acceptHeldWrite(storePath, held) {
  await persistHeldWrite(storePath, held);
  markHeldInFlight(storePath, held.id);
  recordTelemetry(storePath, {
    event: "save-accepted",
    operation: held.operation,
    experimentId: held.experimentId ?? null,
    idempotencyKey: held.id,
    recordKind: held.recordKind,
  });
  recordSaveOutcome(storePath, {
    operation: held.operation,
    status: "accepted",
    idempotencyKey: held.id,
    experimentId: held.experimentId ?? null,
  });
  if (consumeCrashAfterAccept(storePath)) {
    process.exit(75);
  }
}

async function finishMutation(storePath, held, result, extras = {}) {
  if (result?.ok) {
    const time = new Date().toISOString();
    const payloads = [
      buildEventPayload(storePath, held.operation, result, {
        ...extras,
        experimentId: extras.experimentId || result.experimentId || held.experimentId,
        time,
      }),
    ];
    if (held.operation === "updateNotes") {
      payloads.push(
        buildEventPayload(storePath, held.operation, result, {
          ...extras,
          event: "experiment-updated",
          experimentId: extras.experimentId || held.experimentId,
          time,
        }),
      );
    }
    await publishDurableEvents(storePath, payloads);
    await clearHeldWrite(storePath, held.id);
    unmarkHeldInFlight(storePath, held.id);
    recordTelemetry(storePath, {
      event: "save-durable",
      operation: held.operation,
      experimentId: extras.experimentId || result.experimentId || held.experimentId,
      sequenceNumber: result.sequenceNumber,
      idempotencyKey: held.id,
    });
    recordSaveOutcome(storePath, {
      operation: held.operation,
      status: "durable",
      idempotencyKey: held.id,
      experimentId: extras.experimentId || result.experimentId || held.experimentId,
      sequenceNumber: result.sequenceNumber,
      pointerId: result.pointerId ?? extras.pointerId ?? null,
    });
    scheduleCompaction(storePath);
    return result;
  }
  if (result?.ok === false && result.failure?.class === "permanent") {
    await clearHeldWrite(storePath, held.id);
    unmarkHeldInFlight(storePath, held.id);
    recordTelemetry(storePath, {
      event: "save-permanently-failed",
      operation: held.operation,
      experimentId: extras.experimentId || held.experimentId,
      recordKind: held.recordKind,
      code: result.failure.code,
    });
    recordSaveOutcome(storePath, {
      operation: held.operation,
      status: "permanently-failed",
      idempotencyKey: held.id,
      experimentId: extras.experimentId || held.experimentId,
      failure: result.failure,
    });
  }
  return result;
}

function heldRecord(operation, options, extras) {
  return {
    id: options.idempotencyKey,
    operation,
    acceptedAt: new Date().toISOString(),
    recordKind: extras.recordKind,
    experimentId: extras.experimentId ?? options.experimentId ?? null,
    options: { ...options, storePath: extras.storePath },
  };
}

async function commitSequence(storePath, sequenceNumber) {
  const meta = await readMeta(storePath);
  await writeMeta(storePath, { ...meta, lastSequenceNumber: sequenceNumber });
}

function historyWithGaps(entries, lastSequenceNumber = 0) {
  const sorted = [...entries].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const output = [];
  let expected = 1;
  for (const entry of sorted) {
    if (entry.sequenceNumber > expected) {
      output.push({
        gap: true,
        fromSequenceNumber: expected,
        toSequenceNumber: entry.sequenceNumber - 1,
        outcome: "gap",
      });
    }
    output.push({
      sequenceNumber: entry.sequenceNumber,
      time: entry.time,
      operation: entry.operation,
      experimentId: entry.experimentId,
      outcome: entry.outcome,
      idempotencyKey: entry.idempotencyKey ?? null,
    });
    expected = Math.max(expected, entry.sequenceNumber + 1);
  }
  if (lastSequenceNumber >= expected) {
    output.push({
      gap: true,
      fromSequenceNumber: expected,
      toSequenceNumber: lastSequenceNumber,
      outcome: "gap",
    });
  }
  return output;
}

async function loadDurableExperiment(storePath, experimentId) {
  const loaded = await readExperimentRecord(storePath, experimentId);
  if (loaded.missing) {
    return permanent("experiment-not-found", `Experiment ${experimentId} was not found in ${storePath}.`, {
      storePath,
      experimentId,
    });
  }
  if (!loaded.ok) {
    return permanent("experiment-corrupt", `Experiment ${experimentId} in ${storePath} is corrupt.`, {
      storePath,
      experimentId,
      recordKind: "experiment",
    });
  }
  const snapshot = await snapshotFolderStatus(storePath, experimentId);
  if (!snapshot.ok) {
    return permanent(snapshot.code, `Pack snapshot for ${experimentId} is ${snapshot.code} at ${snapshot.folder}.`, {
      storePath,
      experimentId,
      recordKind: "pack snapshot",
      packSnapshotPath: snapshot.folder,
    });
  }
  return { ok: true, record: loaded.record };
}

async function finishSaveExperiment(storePath, options, extras, queuedAt) {
  const idea = options.idea;
  const packSnapshotFolder = options.packSnapshotFolder;
  const notes = options.notes ?? "";
  const idempotencyKey = options.idempotencyKey;

  await ensureStoreLayout(storePath);
  const table = await readIdempotency(storePath);
  const nextFingerprint = fingerprint({
    operation: "saveExperiment",
    idea,
    packSnapshotFolder: path.resolve(packSnapshotFolder),
    notes,
    minecraftVersion: options.minecraftVersion ?? null,
    biomeName: options.biomeName ?? null,
  });
  const existing = table[idempotencyKey];
  if (existing) {
    const conflict = payloadConflict(existing, nextFingerprint, extras);
    if (conflict) return conflict;
    return existing.result;
  }

  const source = path.resolve(packSnapshotFolder);
  if (!(await pathExists(source))) {
    return permanent(
      "pack-snapshot-missing",
      `Pack folder is missing: ${source}. Store path: ${storePath}. Idea: ${idea}.`,
      extras,
    );
  }

  const inventoried = await inventoryCompletedPack(options.minecraftVersion, source, extras);
  if (!inventoried.ok) return inventoried;

  const experimentId = newId("exp");
  const packSnapshotId = newId("snap");
  const snapshotPath = packSnapshotPath(storePath, experimentId);
  const staging = path.join(storePath, "experiments", `.tmp-${experimentId}`);
  await rmrf(staging);
  let savedPackFiles;
  try {
    savedPackFiles = await copySnapshot(source, path.join(staging, "pack"), inventoried.inspection.files);
  } catch (error) {
    await rmrf(staging);
    if (error?.code === "path-outside-snapshot") {
      return permanent("path-outside-snapshot", error.message, extras);
    }
    return transient("interrupted-copy", `Copying pack snapshot from ${source} was interrupted.`, {
      ...extras,
      timeRange: timeRangeNow(queuedAt),
    });
  }

  const now = new Date().toISOString();
  const minecraftVersion = await recordedMinecraftVersion(options.minecraftVersion);
  const loadableInfo = mapLoadable(inventoried.inspection);
  const sequenceNumber = await nextSequence(storePath);
  const record = {
    experimentId,
    idea,
    notes,
    createdAt: now,
    savedAt: now,
    updatedAt: now,
    minecraftVersion,
    biomeName: options.biomeName ?? inventoried.inspection.biomeName ?? null,
    packSnapshotId,
    packSnapshotPath: snapshotPath,
    savedPackFiles: savedPackFiles.map((file) => file.relativePath),
    packFiles: savedPackFiles,
    loadable: loadableInfo.loadable,
    loadableReason: loadableInfo.loadableReason,
    missingReferences: inventoried.inspection.missingReferences || [],
    packContentHash: inventoried.inspection.packContentHash || null,
    seedTable: [],
    volumeIds: [],
    sessionPointers: [],
    lastSequenceNumber: sequenceNumber,
  };

  try {
    await fs.writeFile(path.join(staging, "experiment.json"), `${JSON.stringify(record, null, 2)}\n`);
    await fs.rename(staging, experimentDir(storePath, experimentId));
  } catch {
    await rmrf(staging);
    return transient("interrupted-copy", `Durable rename of experiment ${experimentId} was interrupted.`, {
      ...extras,
      experimentId,
      timeRange: timeRangeNow(queuedAt),
    });
  }

  const result = {
    ok: true,
    experimentId,
    sequenceNumber,
    savedPackFiles: record.savedPackFiles,
    packSnapshotPath: snapshotPath,
    packSnapshotId,
    createdAt: now,
    updatedAt: now,
    loadable: record.loadable,
    missingReferences: record.missingReferences,
  };
  await appendWriteLog(storePath, {
    sequenceNumber,
    time: now,
    operation: "saveExperiment",
    experimentId,
    outcome: "saved",
    idempotencyKey,
    idea,
  });
  await commitSequence(storePath, sequenceNumber);
  table[idempotencyKey] = { fingerprint: nextFingerprint, operation: "saveExperiment", result };
  await writeIdempotency(storePath, table);
  return result;
}

export async function saveExperiment(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const idea = options.idea;
  const packSnapshotFolder = options.packSnapshotFolder;
  const idempotencyKey = options.idempotencyKey;
  const startedAt = new Date().toISOString();
  const extras = {
    storePath,
    idea: idea ?? null,
    packSnapshotFolder: packSnapshotFolder ?? null,
    idempotencyKey: idempotencyKey ?? null,
    recordKind: "experiment",
    timeRange: timeRangeNow(startedAt),
  };

  if (typeof idea !== "string" || idea.trim() === "") {
    return permanent("invalid-input", "saveExperiment requires a non-empty idea.", extras);
  }
  if (!idempotencyKey) {
    return permanent("invalid-input", "saveExperiment requires an idempotencyKey.", extras);
  }
  if (!packSnapshotFolder) {
    return permanent(
      "pack-snapshot-missing",
      `Pack folder is missing. Store path: ${storePath}. Idea: ${idea}. Pack folder: (none).`,
      extras,
    );
  }

  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const held = heldRecord("saveExperiment", options, extras);
    await acceptHeldWrite(storePath, held);
    return enqueueWrite(storePath, async ({ startedAt: queuedAt, settleCaller }) => {
      const result = await retryUntilDurable(
        async () => {
          const fault = await applyWriteFaults(storePath, extras);
          if (fault) return fault;
          return finishSaveExperiment(storePath, options, extras, queuedAt);
        },
        {
          startedAt: queuedAt,
          settleCaller,
          storePath,
          extras,
        },
      );
      return finishMutation(storePath, held, result, { idea, experimentId: result?.experimentId });
    });
  });
}

export async function updateNotes(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const { experimentId, notes, idempotencyKey } = options;
  const startedAt = new Date().toISOString();
  const extras = {
    storePath,
    experimentId: experimentId ?? null,
    idempotencyKey: idempotencyKey ?? null,
    recordKind: "note",
    timeRange: timeRangeNow(startedAt),
  };
  if (!experimentId) {
    return permanent("invalid-input", "updateNotes requires an experimentId.", extras);
  }
  if (!idempotencyKey) {
    return permanent("invalid-input", "updateNotes requires an idempotencyKey.", extras);
  }
  if (typeof notes !== "string") {
    return permanent("invalid-input", "updateNotes requires notes as a string.", extras);
  }

  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const held = heldRecord("updateNotes", options, extras);
    await acceptHeldWrite(storePath, held);
    return enqueueWrite(storePath, async ({ startedAt: queuedAt, settleCaller }) => {
      const result = await retryUntilDurable(
        async () => {
          const fault = await applyWriteFaults(storePath, extras);
          if (fault) return fault;
          const readable = await inspectStoreReadable(storePath);
          if (!readable.ok) return readable.failure;
          if (readable.empty) {
            return permanent("experiment-not-found", `Experiment ${experimentId} was not found in ${storePath}.`, extras);
          }
          await ensureStoreLayout(storePath);
          const table = await readIdempotency(storePath);
          const nextFingerprint = fingerprint({ operation: "updateNotes", experimentId, notes });
          const existing = table[idempotencyKey];
          if (existing) {
            const conflict = payloadConflict(existing, nextFingerprint, extras);
            if (conflict) return conflict;
            return existing.result;
          }
          const loaded = await loadDurableExperiment(storePath, experimentId);
          if (!loaded.ok) return loaded;
          const now = new Date().toISOString();
          const sequenceNumber = await nextSequence(storePath);
          const record = {
            ...loaded.record,
            notes,
            updatedAt: now,
            lastSequenceNumber: sequenceNumber,
          };
          await writeExperimentRecord(storePath, record);
          const saved = { ok: true, sequenceNumber, notes };
          await appendWriteLog(storePath, {
            sequenceNumber,
            time: now,
            operation: "updateNotes",
            experimentId,
            outcome: "saved",
            idempotencyKey,
          });
          await commitSequence(storePath, sequenceNumber);
          table[idempotencyKey] = { fingerprint: nextFingerprint, operation: "updateNotes", result: saved };
          await writeIdempotency(storePath, table);
          return saved;
        },
        { startedAt: queuedAt, settleCaller, storePath, extras },
      );
      return finishMutation(storePath, held, result, { experimentId });
    });
  });
}

function validateSessionPointer(sessionPointer, extras) {
  if (!sessionPointer || typeof sessionPointer !== "object") {
    return permanent("invalid-session-pointer", "sessionPointer is required.", extras);
  }
  const { sessionId, seed, worldPath, outcome, mode, logPath, unsaved } = sessionPointer;
  if (!sessionId || seed == null || seed === "" || !worldPath || !outcome) {
    return permanent(
      "invalid-session-pointer",
      "Session pointer is missing seed, world path, session id, or outcome.",
      extras,
    );
  }
  if (typeof seed !== "string" || !DECIMAL_SEED.test(seed)) {
    return permanent("invalid-session-pointer", "Session pointer seed must be a decimal string.", extras);
  }
  if (!SESSION_OUTCOMES.has(outcome)) {
    return permanent("invalid-session-pointer", `Unknown session outcome ${outcome}.`, extras);
  }
  if (mode && !SESSION_MODES.has(mode)) {
    return permanent("invalid-session-pointer", "Session mode must be client or server.", extras);
  }
  if (outcome === "crashed" && Object.prototype.hasOwnProperty.call(sessionPointer, "logPath") && !logPath) {
    return permanent(
      "invalid-session-pointer",
      "logPath is required when outcome is crashed and the session named it.",
      extras,
    );
  }
  if (outcome === "stopped-without-save" && unsaved == null) {
    return permanent("invalid-session-pointer", "unsaved is required when outcome is stopped-without-save.", extras);
  }
  return null;
}

export async function saveSessionPointer(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const { experimentId, sessionPointer, idempotencyKey } = options;
  const startedAt = new Date().toISOString();
  const extras = {
    storePath,
    experimentId: experimentId ?? null,
    idempotencyKey: idempotencyKey ?? null,
    recordKind: "session pointer",
    timeRange: timeRangeNow(startedAt),
  };
  if (!experimentId) {
    return permanent("experiment-not-found", "saveSessionPointer requires an experimentId.", extras);
  }
  if (!idempotencyKey) {
    return permanent("invalid-input", "saveSessionPointer requires an idempotencyKey.", extras);
  }
  const invalid = validateSessionPointer(sessionPointer, extras);
  if (invalid) return invalid;

  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const held = heldRecord("saveSessionPointer", options, extras);
    await acceptHeldWrite(storePath, held);
    return enqueueWrite(storePath, async ({ startedAt: queuedAt, settleCaller }) => {
      const result = await retryUntilDurable(
        async () => {
          const fault = await applyWriteFaults(storePath, extras);
          if (fault) return fault;
          const readable = await inspectStoreReadable(storePath);
          if (!readable.ok) return readable.failure;
          if (readable.empty) {
            return permanent("experiment-not-found", `Experiment ${experimentId} was not found in ${storePath}.`, extras);
          }
          await ensureStoreLayout(storePath);
          const table = await readIdempotency(storePath);
          const nextFingerprint = fingerprint({
            operation: "saveSessionPointer",
            experimentId,
            sessionPointer,
          });
          const existing = table[idempotencyKey];
          if (existing) {
            const conflict = payloadConflict(existing, nextFingerprint, extras);
            if (conflict) return conflict;
            return existing.result;
          }
          const loaded = await loadDurableExperiment(storePath, experimentId);
          if (!loaded.ok) return loaded;
          const now = new Date().toISOString();
          const sequenceNumber = await nextSequence(storePath);
          const pointerId = newId("ptr");
          const pointer = {
            pointerId,
            sessionId: sessionPointer.sessionId,
            seed: sessionPointer.seed,
            packSnapshotId: sessionPointer.packSnapshotId || loaded.record.packSnapshotId,
            packSnapshotPath: sessionPointer.packSnapshotPath || loaded.record.packSnapshotPath,
            worldPath: sessionPointer.worldPath,
            mode: sessionPointer.mode || "client",
            startedAt: sessionPointer.startedAt || now,
            outcome: sessionPointer.outcome,
            sequenceNumber,
          };
          if (sessionPointer.stoppedAt) pointer.stoppedAt = sessionPointer.stoppedAt;
          if (sessionPointer.logPath) pointer.logPath = sessionPointer.logPath;
          if (sessionPointer.unsaved != null) pointer.unsaved = sessionPointer.unsaved;
          const record = {
            ...loaded.record,
            sessionPointers: [...(loaded.record.sessionPointers || []), pointer],
            updatedAt: now,
            lastSequenceNumber: sequenceNumber,
          };
          await writeExperimentRecord(storePath, record);
          const saved = { ok: true, pointerId, sequenceNumber };
          await appendWriteLog(storePath, {
            sequenceNumber,
            time: now,
            operation: "saveSessionPointer",
            experimentId,
            outcome: "saved",
            idempotencyKey,
            pointerId,
            seed: sessionPointer.seed,
          });
          await commitSequence(storePath, sequenceNumber);
          table[idempotencyKey] = { fingerprint: nextFingerprint, operation: "saveSessionPointer", result: saved };
          await writeIdempotency(storePath, table);
          return saved;
        },
        { startedAt: queuedAt, settleCaller, storePath, extras },
      );
      return finishMutation(storePath, held, result, {
        experimentId,
        pointerId: result?.pointerId,
        seed: sessionPointer.seed,
      });
    });
  });
}

export async function getExperiment(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const experimentId = options.experimentId;
  if (!experimentId) {
    return permanent("experiment-not-found", `Experiment id is missing for store ${storePath}.`, {
      storePath,
      experimentId: null,
    });
  }
  return withCustomerOp(storePath, async () => {
  await prepareStore(storePath);
  if (faultsFor(storePath).compactDuringRead) maybeCompactDuringCustomerWork(storePath);
  const readable = await inspectStoreReadable(storePath);
  if (!readable.ok) return readable.failure;
  if (readable.empty) {
    return permanent("experiment-not-found", `Experiment ${experimentId} was not found in ${storePath}.`, {
      storePath,
      experimentId,
    });
  }
  const loaded = await loadDurableExperiment(storePath, experimentId);
  if (!loaded.ok) return loaded;
  const record = loaded.record;
  const meta = await readMeta(storePath);
  const result = {
    ok: true,
    experimentId: record.experimentId,
    idea: record.idea,
    notes: record.notes,
    savedAt: record.savedAt || record.createdAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    minecraftVersion: record.minecraftVersion,
    packSnapshotPath: record.packSnapshotPath,
    packSnapshotId: record.packSnapshotId,
    savedPackFiles: record.savedPackFiles,
    packFiles: publicPackFiles(record),
    loadable: record.loadable,
    loadableReason: record.loadableReason ?? null,
    missingReferences: record.missingReferences || [],
    seedTable: publicSeedTable(record.seedTable),
    volumeIds: record.volumeIds || [],
    sessionPointers: record.sessionPointers || [],
    lastSequenceNumber: record.lastSequenceNumber ?? meta.lastSequenceNumber ?? 0,
  };
  if (record.biomeName) result.biomeName = record.biomeName;
  return result;
  });
}

export async function listExperiments(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const filter = options.filter ?? "";
  return withCustomerOp(storePath, async () => {
  await prepareStore(storePath);
  if (faultsFor(storePath).compactDuringRead) maybeCompactDuringCustomerWork(storePath);
  const readable = await inspectStoreReadable(storePath);
  if (!readable.ok) return readable.failure;
  if (readable.empty) {
    return { ok: true, experiments: [], lastSequenceNumber: 0 };
  }
  try {
    const records = await listExperimentRecords(storePath);
    const meta = await readMeta(storePath);
    const needle = String(filter);
    const rows = records
      .filter((record) => (needle ? String(record.idea || "").includes(needle) : true))
      .sort((a, b) => {
        const updated = String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
        if (updated !== 0) return updated;
        return String(b.savedAt || b.createdAt || "").localeCompare(String(a.savedAt || a.createdAt || ""));
      })
      .map((record) => ({
        experimentId: record.experimentId,
        idea: record.idea,
        savedAt: record.savedAt || record.createdAt,
        updatedAt: record.updatedAt,
        seedStatusSummary: seedStatusSummary(record.seedTable),
        lastSequenceNumber: record.lastSequenceNumber ?? meta.lastSequenceNumber ?? 0,
      }));
    return { ok: true, experiments: rows, lastSequenceNumber: meta.lastSequenceNumber || 0 };
  } catch (error) {
    return permanent("store-path-unreadable", `Store path is unreadable: ${storePath}. ${error.message}`, { storePath });
  }
  });
}

function resolveSnapshotRelative(snapshotRoot, fileName) {
  const raw = String(fileName || "");
  const posix = raw.replace(/\\/g, "/");
  if (!posix || posix.startsWith("/") || posix.split("/").includes("..")) {
    return { error: "path-outside-snapshot" };
  }
  const resolved = path.resolve(snapshotRoot, posix);
  if (!isInside(snapshotRoot, resolved)) {
    return { error: "path-outside-snapshot" };
  }
  return { relativePath: posix, resolved };
}

export async function getPackSnapshotFile(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const experimentId = options.experimentId;
  const fileName = options.fileName ?? options.relativePath;
  const extras = {
    storePath,
    experimentId: experimentId ?? null,
    fileName: fileName ?? null,
    relativePath: fileName ?? null,
  };
  if (!experimentId) {
    return permanent("experiment-not-found", `Experiment id is missing for store ${storePath}.`, extras);
  }
  const loaded = await getExperiment({ storePath, experimentId });
  if (!loaded.ok) return loaded;
  const snapshotRoot = loaded.packSnapshotPath;
  const resolved = resolveSnapshotRelative(snapshotRoot, fileName);
  if (resolved.error) {
    return permanent("path-outside-snapshot", `Path ${fileName} escapes the pack snapshot for ${experimentId}.`, extras);
  }
  if (!(await pathExists(resolved.resolved))) {
    return permanent(
      "pack-file-not-found",
      `Pack file ${resolved.relativePath} was not found in experiment ${experimentId}.`,
      extras,
    );
  }
  const read = await readFileSafe(resolved.resolved);
  if (!read.ok) {
    return permanent(
      "pack-snapshot-unreadable",
      `Pack file ${resolved.relativePath} in experiment ${experimentId} is unreadable.`,
      extras,
    );
  }
  const stored = (loaded.packFiles || []).find((file) => file.relativePath === resolved.relativePath);
  const text = looksLikeUtf8Text(read.bytes);
  return {
    ok: true,
    experimentId,
    fileName: resolved.relativePath,
    relativePath: resolved.relativePath,
    roleHint: stored?.roleHint ?? null,
    contents: text ? read.bytes.toString("utf8") : read.bytes.toString("base64"),
    encoding: text ? "utf-8" : "base64",
  };
}

export async function listWriteHistory(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  return withCustomerOp(storePath, async () => {
  await prepareStore(storePath);
  const readable = await inspectStoreReadable(storePath);
  if (!readable.ok) return readable.failure;
  if (readable.empty) {
    return { ok: true, entries: [], lastSequenceNumber: 0 };
  }
  try {
    const meta = await readMeta(storePath);
    const entries = historyWithGaps(await readWriteLog(storePath), meta.lastSequenceNumber || 0);
    const filtered = options.experimentId
      ? entries.filter((entry) => entry.gap || entry.experimentId === options.experimentId)
      : entries;
    return {
      ok: true,
      entries: filtered,
      lastSequenceNumber: meta.lastSequenceNumber || 0,
    };
  } catch (error) {
    return permanent("store-path-unreadable", `Write log in ${storePath} is unreadable. ${error.message}`, {
      storePath,
    });
  }
  });
}

function parseDecimalSeed(seed) {
  if (typeof seed !== "string" || !DECIMAL_SEED.test(seed)) return null;
  try {
    const value = BigInt(seed);
    if (value < MIN_MINECRAFT_SEED || value > MAX_MINECRAFT_SEED) return null;
    return seed;
  } catch {
    return null;
  }
}

function publicSeedRow(row) {
  const out = {
    seed: String(row.seed),
    status: row.status,
  };
  if (row.sequenceNumber != null) out.sequenceNumber = row.sequenceNumber;
  if (row.volumeId) out.volumeId = row.volumeId;
  if (row.failureReason) out.failureReason = row.failureReason;
  return out;
}

function publicSeedTable(seedTable) {
  return (seedTable || []).map(publicSeedRow);
}

function seedStatusSummary(seedTable) {
  const rows = seedTable || [];
  if (rows.length === 0) return "no seeds declared";
  const finished = rows.filter((row) => row.status === "finished").length;
  return `${finished} of ${rows.length} seeds finished`;
}

function findSeedRow(seedTable, seed) {
  return (seedTable || []).find((row) => String(row.seed) === String(seed)) || null;
}

function upsertSeedRow(seedTable, nextRow) {
  const rows = [...(seedTable || [])];
  const index = rows.findIndex((row) => String(row.seed) === String(nextRow.seed));
  if (index === -1) rows.push(nextRow);
  else rows[index] = { ...rows[index], ...nextRow };
  return rows;
}

function mergeDeclaredSeeds(existingTable, seedList) {
  const previous = existingTable || [];
  const bySeed = new Map(previous.map((row) => [String(row.seed), row]));
  const next = [];
  const seen = new Set();
  for (const seed of seedList) {
    if (seen.has(seed)) continue;
    seen.add(seed);
    next.push(bySeed.get(seed) || { seed, status: "missing" });
  }
  for (const row of previous) {
    if (!seen.has(String(row.seed))) next.push(row);
  }
  return next;
}

function asVolumeBytes(value) {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (Array.isArray(value)) return Buffer.from(value);
  return null;
}

function contentHashOf(bytes) {
  return `sha256:${sha256Hex(bytes)}`;
}

function mapVolumeReadFailure(read, extras) {
  const code = read?.failure?.code || read?.code;
  const reason = read?.failure?.reason || read?.reason || "Volume input could not be read.";
  if (code === "io-busy") {
    return transient("disk-busy", reason, extras);
  }
  if (code === "cannot-read-volume") {
    return permanent(
      "volume-file-unreadable",
      `Volume file is unreadable: ${extras.volumeFilePath || extras.volumePath || "(none)"}. Experiment ${extras.experimentId}. Seed ${extras.seed}.`,
      extras,
    );
  }
  return permanent(
    "invalid-volume",
    `${reason} Experiment ${extras.experimentId}. Seed ${extras.seed}.`,
    extras,
  );
}

async function readAndSummarizeVolume(volumeRecord, extras) {
  const volumeFilePath = volumeRecord?.volumeFilePath || volumeRecord?.volumePath || null;
  const volumeBytes = asVolumeBytes(volumeRecord?.volumeBytes);
  let read;
  let bytes;
  let sourcePath = null;

  if (volumeFilePath) {
    sourcePath = path.resolve(String(volumeFilePath));
    extras.volumeFilePath = sourcePath;
    extras.volumePath = sourcePath;
    read = await readVolumeFile(sourcePath);
    if (!read.ok) return mapVolumeReadFailure(read, extras);
    const file = await readFileSafe(sourcePath);
    if (!file.ok) {
      if (file.transient) {
        return transient("disk-busy", `Volume file stayed busy: ${sourcePath}.`, extras);
      }
      return permanent(
        "volume-file-unreadable",
        `Volume file is unreadable: ${sourcePath}. Experiment ${extras.experimentId}. Seed ${extras.seed}.`,
        extras,
      );
    }
    bytes = file.bytes;
  } else if (volumeBytes) {
    bytes = volumeBytes;
    read = await readVolumeBytes(bytes, volumeRecord?.volumeFilePath || null);
    if (!read.ok) return mapVolumeReadFailure(read, extras);
  } else {
    return permanent(
      "volume-file-unreadable",
      `saveBlockVolume requires volumeFilePath or volumeBytes. Experiment ${extras.experimentId}. Seed ${extras.seed}.`,
      extras,
    );
  }

  const summary = await summarizeBlockVolume(read.volume || read);
  if (!summary.ok) {
    return permanent(
      "invalid-volume",
      `${summary.failure?.reason || summary.reason || "Volume summary failed."} Experiment ${extras.experimentId}. Seed ${extras.seed}.`,
      extras,
    );
  }

  const hashed = contentHashOf(bytes);
  if (read.contentHash && read.contentHash !== hashed) {
    return permanent(
      "invalid-volume",
      `Volume bytes no longer match the contentHash read from ${sourcePath || "volumeBytes"}.`,
      extras,
    );
  }

  return { ok: true, read, summary, bytes, sourcePath, contentHash: hashed };
}

async function copyVerifiedVolumeBytes(bytes, dest, extras) {
  try {
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await writeFileAtomic(dest, bytes);
    const copied = await fs.readFile(dest);
    if (contentHashOf(copied) !== contentHashOf(bytes)) {
      const error = new Error(`copied volume bytes changed for ${dest}`);
      error.code = "EINTR";
      throw error;
    }
    return { ok: true };
  } catch (error) {
    return transient("interrupted-copy", `Copying volume bytes to ${dest} was interrupted.`, {
      ...extras,
      timeRange: extras.timeRange,
    });
  }
}

async function findVolumeRecord(storePath, volumeId) {
  const records = await listExperimentRecords(storePath);
  for (const record of records) {
    const volume = (record.volumes || []).find((entry) => entry.volumeId === volumeId);
    if (volume) return { record, volume };
    if ((record.volumeIds || []).includes(volumeId)) {
      return {
        record,
        volume: {
          volumeId,
          experimentId: record.experimentId,
          volumeLocation: volumeLocation(storePath, record.experimentId, volumeId),
        },
      };
    }
  }
  return null;
}

export async function declareSeeds(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const { experimentId, seedList, idempotencyKey } = options;
  const startedAt = new Date().toISOString();
  const extras = {
    storePath,
    experimentId: experimentId ?? null,
    idempotencyKey: idempotencyKey ?? null,
    recordKind: "seed",
    timeRange: timeRangeNow(startedAt),
  };
  if (!experimentId) {
    return permanent("experiment-not-found", `Experiment id is missing for store ${storePath}.`, extras);
  }
  if (!idempotencyKey) {
    return permanent("invalid-input", "declareSeeds requires an idempotencyKey.", extras);
  }
  if (!Array.isArray(seedList)) {
    return permanent("invalid-input", "declareSeeds requires seedList as an array of decimal strings.", extras);
  }
  const normalized = [];
  for (const seed of seedList) {
    const parsed = parseDecimalSeed(seed);
    if (!parsed) {
      return permanent("invalid-input", `Malformed seed string: ${String(seed)}.`, { ...extras, seed: seed ?? null });
    }
    normalized.push(parsed);
  }

  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const held = heldRecord("declareSeeds", { ...options, seedList: normalized }, extras);
    await acceptHeldWrite(storePath, held);
    return enqueueWrite(storePath, async ({ startedAt: queuedAt, settleCaller }) => {
      const result = await retryUntilDurable(
        async () => {
          const fault = await applyWriteFaults(storePath, extras);
          if (fault) return fault;
          const readable = await inspectStoreReadable(storePath);
          if (!readable.ok) return readable.failure;
          if (readable.empty) {
            return permanent("experiment-not-found", `Experiment ${experimentId} was not found in ${storePath}.`, extras);
          }
          await ensureStoreLayout(storePath);
          const table = await readIdempotency(storePath);
          const nextFingerprint = fingerprint({ operation: "declareSeeds", experimentId, seedList: normalized });
          const existing = table[idempotencyKey];
          if (existing) {
            const conflict = payloadConflict(existing, nextFingerprint, extras);
            if (conflict) return conflict;
            return existing.result;
          }
          const loaded = await loadDurableExperiment(storePath, experimentId);
          if (!loaded.ok) {
            if (loaded.failure?.code === "experiment-not-found") {
              loaded.failure.message = `Experiment ${experimentId} was not found in ${storePath}.`;
            }
            return loaded;
          }
          const now = new Date().toISOString();
          const sequenceNumber = await nextSequence(storePath);
          const seedTable = mergeDeclaredSeeds(loaded.record.seedTable, normalized);
          const record = {
            ...loaded.record,
            declaredSeedLists: [...(loaded.record.declaredSeedLists || []), { seedList: normalized, sequenceNumber }],
            seedTable,
            updatedAt: now,
            lastSequenceNumber: sequenceNumber,
          };
          await writeExperimentRecord(storePath, record);
          const saved = { ok: true, seedTable: publicSeedTable(seedTable), sequenceNumber };
          await appendWriteLog(storePath, {
            sequenceNumber,
            time: now,
            operation: "declareSeeds",
            experimentId,
            outcome: "saved",
            idempotencyKey,
            seedList: normalized,
          });
          await commitSequence(storePath, sequenceNumber);
          table[idempotencyKey] = { fingerprint: nextFingerprint, operation: "declareSeeds", result: saved };
          await writeIdempotency(storePath, table);
          return saved;
        },
        { startedAt: queuedAt, settleCaller, storePath, extras },
      );
      return finishMutation(storePath, held, result, { experimentId, seedList: normalized });
    });
  });
}

export async function saveBlockVolume(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const { experimentId, seed, volumeRecord, idempotencyKey } = options;
  const startedAt = new Date().toISOString();
  const extras = {
    storePath,
    experimentId: experimentId ?? null,
    seed: seed ?? null,
    requestedSeed: seed ?? null,
    idempotencyKey: idempotencyKey ?? null,
    recordKind: "volume",
    volumeFilePath: volumeRecord?.volumeFilePath ?? null,
    timeRange: timeRangeNow(startedAt),
  };
  if (!experimentId) {
    return permanent("experiment-not-found", `Experiment id is missing for store ${storePath}.`, extras);
  }
  if (!idempotencyKey) {
    return permanent("invalid-input", "saveBlockVolume requires an idempotencyKey.", extras);
  }
  const parsedSeed = parseDecimalSeed(seed);
  if (!parsedSeed) {
    return permanent("invalid-input", `Malformed seed string: ${String(seed)}.`, extras);
  }
  extras.seed = parsedSeed;
  if (!volumeRecord || typeof volumeRecord !== "object") {
    return permanent("invalid-input", "saveBlockVolume requires a volumeRecord.", extras);
  }

  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const held = heldRecord("saveBlockVolume", options, extras);
    await acceptHeldWrite(storePath, held);
    return enqueueWrite(storePath, async ({ startedAt: queuedAt, settleCaller }) => {
    const result = await retryUntilDurable(
      async () => {
        const fault = await applyWriteFaults(storePath, extras);
        if (fault) return fault;
        const readable = await inspectStoreReadable(storePath);
        if (!readable.ok) return readable.failure;
        if (readable.empty) {
          return permanent(
            "experiment-not-found",
            `Experiment ${experimentId} was not found in ${storePath}.`,
            extras,
          );
        }
        await ensureStoreLayout(storePath);
        const table = await readIdempotency(storePath);
        const existing = table[idempotencyKey];
        if (existing) {
          const verifiedRetry = await readAndSummarizeVolume(volumeRecord, extras);
          if (verifiedRetry.ok) {
            const retryFingerprint = fingerprint({
              operation: "saveBlockVolume",
              experimentId,
              seed: parsedSeed,
              contentHash: verifiedRetry.contentHash,
              volumeFilePath: volumeRecord.volumeFilePath ? path.resolve(volumeRecord.volumeFilePath) : null,
            });
            const conflict = payloadConflict(existing, retryFingerprint, extras);
            if (conflict) return conflict;
          } else if (existing.operation !== "saveBlockVolume") {
            return permanent(
              "idempotency-conflict",
              `Idempotency key ${idempotencyKey} was already used with a different payload.`,
              extras,
            );
          }
          return existing.result;
        }
        const loaded = await loadDurableExperiment(storePath, experimentId);
        if (!loaded.ok) return loaded;
        const verified = await readAndSummarizeVolume(volumeRecord, extras);
        if (!verified.ok) return verified;
        const nextFingerprint = fingerprint({
          operation: "saveBlockVolume",
          experimentId,
          seed: parsedSeed,
          contentHash: verified.contentHash,
          volumeFilePath: volumeRecord.volumeFilePath ? path.resolve(volumeRecord.volumeFilePath) : null,
        });

        const fileSeed = String(verified.read.seed);
        if (fileSeed !== parsedSeed) {
          return permanent(
            "seed-mismatch",
            `Volume file seed ${fileSeed} does not match requested seed ${parsedSeed}.`,
            { ...extras, seed: parsedSeed, fileSeed, requestedSeed: parsedSeed },
          );
        }

        const current = findSeedRow(loaded.record.seedTable, parsedSeed);
        if (current?.status === "finished") {
          return permanent(
            "seed-volume-conflict",
            `Seed ${parsedSeed} in experiment ${experimentId} already has a saved volume. The previous volume was kept.`,
            { ...extras, volumeId: current.volumeId },
          );
        }
        if (current?.status === "failed") {
          return permanent(
            "seed-failure-conflict",
            `Seed ${parsedSeed} in experiment ${experimentId} already has a failed-seed record. The failure was kept.`,
            extras,
          );
        }

        if (verified.sourcePath) {
          const again = await readFileSafe(verified.sourcePath);
          if (!again.ok || contentHashOf(again.bytes) !== verified.contentHash) {
            return permanent(
              "invalid-volume",
              `Volume source file changed during save: ${verified.sourcePath}.`,
              extras,
            );
          }
        }

        const volumeId = newId("vol");
        const dest = volumeLocation(storePath, experimentId, volumeId);
        await fs.mkdir(volumesDir(storePath, experimentId), { recursive: true });
        const copied = await copyVerifiedVolumeBytes(verified.bytes, dest, extras);
        if (!copied.ok) {
          await fs.rm(dest, { force: true }).catch(() => {});
          return copied;
        }

        if (verified.sourcePath) {
          const afterCopy = await readFileSafe(verified.sourcePath);
          if (!afterCopy.ok || contentHashOf(afterCopy.bytes) !== verified.contentHash) {
            await fs.rm(dest, { force: true }).catch(() => {});
            return permanent(
              "invalid-volume",
              `Volume source file changed during save: ${verified.sourcePath}.`,
              extras,
            );
          }
        }

        const now = new Date().toISOString();
        const sequenceNumber = await nextSequence(storePath);
        const savedVolume = {
          volumeId,
          experimentId,
          seed: parsedSeed,
          region: verified.summary.region,
          generationDepth: verified.summary.generationDepth,
          blockCounts: verified.summary.blockCounts,
          generationTimeMs: verified.summary.generationTimeMs,
          minecraftVersion: verified.read.minecraftVersion || verified.summary.minecraftVersion,
          formatVersion: verified.read.formatVersion,
          contentHash: verified.contentHash,
          packContentHash: verified.read.packContentHash || verified.summary.packContentHash || null,
          generationSource: verified.read.generationSource || null,
          volumeLocation: dest,
          packSnapshotPath: volumeRecord.packSnapshotPath || loaded.record.packSnapshotPath,
          samplerSequenceNumber: volumeRecord.sequenceNumber ?? verified.read.sequenceNumber ?? null,
          sequenceNumber,
        };
        const seedTable = upsertSeedRow(loaded.record.seedTable, {
          seed: parsedSeed,
          status: "finished",
          volumeId,
          sequenceNumber,
        });
        const record = {
          ...loaded.record,
          seedTable,
          volumeIds: [...(loaded.record.volumeIds || []), volumeId],
          volumes: [...(loaded.record.volumes || []), savedVolume],
          updatedAt: now,
          lastSequenceNumber: sequenceNumber,
        };
        await writeExperimentRecord(storePath, record);
        const result = { ok: true, volumeId, sequenceNumber };
        await appendWriteLog(storePath, {
          sequenceNumber,
          time: now,
          operation: "saveBlockVolume",
          experimentId,
          outcome: "saved",
          idempotencyKey,
          seed: parsedSeed,
          volumeId,
        });
        await commitSequence(storePath, sequenceNumber);
        table[idempotencyKey] = { fingerprint: nextFingerprint, operation: "saveBlockVolume", result };
        await writeIdempotency(storePath, table);
        return result;
      },
      { startedAt: queuedAt, settleCaller, storePath, extras },
    );
    return finishMutation(storePath, held, result, {
      experimentId,
      seed: parsedSeed,
      volumeId: result?.volumeId,
    });
    });
  });
}

export async function saveSeedFailure(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const { experimentId, seed, reason, idempotencyKey } = options;
  const startedAt = new Date().toISOString();
  const extras = {
    storePath,
    experimentId: experimentId ?? null,
    seed: seed ?? null,
    idempotencyKey: idempotencyKey ?? null,
    recordKind: "seed",
    reason: reason ?? null,
    timeRange: timeRangeNow(startedAt),
  };
  if (!experimentId) {
    return permanent("experiment-not-found", `Experiment id is missing for store ${storePath}.`, extras);
  }
  if (!idempotencyKey) {
    return permanent("invalid-input", "saveSeedFailure requires an idempotencyKey.", extras);
  }
  const parsedSeed = parseDecimalSeed(seed);
  if (!parsedSeed) {
    return permanent("invalid-input", `Malformed seed string: ${String(seed)}.`, extras);
  }
  extras.seed = parsedSeed;
  if (typeof reason !== "string" || reason.trim() === "") {
    return permanent("invalid-input", "saveSeedFailure requires a reason naming pack snapshot, seed, and region.", extras);
  }

  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const held = heldRecord("saveSeedFailure", options, extras);
    await acceptHeldWrite(storePath, held);
    return enqueueWrite(storePath, async ({ startedAt: queuedAt, settleCaller }) => {
    const result = await retryUntilDurable(
      async () => {
        const fault = await applyWriteFaults(storePath, extras);
        if (fault) return fault;
        const readable = await inspectStoreReadable(storePath);
        if (!readable.ok) return readable.failure;
        if (readable.empty) {
          return permanent(
            "experiment-not-found",
            `Experiment ${experimentId} was not found in ${storePath}.`,
            extras,
          );
        }
        await ensureStoreLayout(storePath);
        const table = await readIdempotency(storePath);
        const nextFingerprint = fingerprint({
          operation: "saveSeedFailure",
          experimentId,
          seed: parsedSeed,
          reason,
        });
        const existing = table[idempotencyKey];
        if (existing) {
          const conflict = payloadConflict(existing, nextFingerprint, extras);
          if (conflict) return conflict;
          return existing.result;
        }
        const loaded = await loadDurableExperiment(storePath, experimentId);
        if (!loaded.ok) return loaded;
        const current = findSeedRow(loaded.record.seedTable, parsedSeed);
        if (current?.status === "finished") {
          return permanent(
            "seed-volume-conflict",
            `Seed ${parsedSeed} in experiment ${experimentId} already has a saved volume. The previous volume was kept.`,
            { ...extras, volumeId: current.volumeId },
          );
        }
        if (current?.status === "failed") {
          return permanent(
            "seed-failure-conflict",
            `Seed ${parsedSeed} in experiment ${experimentId} already has a failed-seed record. The failure was kept.`,
            extras,
          );
        }
        const now = new Date().toISOString();
        const sequenceNumber = await nextSequence(storePath);
        const seedRow = {
          seed: parsedSeed,
          status: "failed",
          failureReason: reason,
          sequenceNumber,
        };
        const seedTable = upsertSeedRow(loaded.record.seedTable, seedRow);
        const record = {
          ...loaded.record,
          seedTable,
          seedFailures: [
            ...(loaded.record.seedFailures || []),
            {
              experimentId,
              seed: parsedSeed,
              reason,
              packSnapshotPath: loaded.record.packSnapshotPath,
              sequenceNumber,
            },
          ],
          updatedAt: now,
          lastSequenceNumber: sequenceNumber,
        };
        await writeExperimentRecord(storePath, record);
        const result = { ok: true, sequenceNumber, seedRow: publicSeedRow(seedRow) };
        await appendWriteLog(storePath, {
          sequenceNumber,
          time: now,
          operation: "saveSeedFailure",
          experimentId,
          outcome: "saved",
          idempotencyKey,
          seed: parsedSeed,
          reason,
        });
        await commitSequence(storePath, sequenceNumber);
        table[idempotencyKey] = { fingerprint: nextFingerprint, operation: "saveSeedFailure", result };
        await writeIdempotency(storePath, table);
        return result;
      },
      { startedAt: queuedAt, settleCaller, storePath, extras },
    );
    return finishMutation(storePath, held, result, {
      experimentId,
      seed: parsedSeed,
      reason,
    });
    });
  });
}

export async function getBlockVolume(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const volumeId = options.volumeId;
  const extras = {
    storePath,
    volumeId: volumeId ?? null,
    recordKind: "volume",
  };
  if (!volumeId) {
    return permanent("volume-not-found", `Volume id is missing for store ${storePath}.`, extras);
  }
  return withCustomerOp(storePath, async () => {
  await prepareStore(storePath);
  if (faultsFor(storePath).compactDuringRead) maybeCompactDuringCustomerWork(storePath);
  const readable = await inspectStoreReadable(storePath);
  if (!readable.ok) return readable.failure;
  if (readable.empty) {
    return permanent("volume-not-found", `Volume ${volumeId} was not found in ${storePath}.`, extras);
  }
  const found = await findVolumeRecord(storePath, volumeId);
  if (!found) {
    return permanent("volume-not-found", `Volume ${volumeId} was not found in ${storePath}.`, extras);
  }
  const location = found.volume.volumeLocation || volumeLocation(storePath, found.record.experimentId, volumeId);
  if (!(await pathExists(location))) {
    return permanent("volume-not-found", `Volume ${volumeId} was not found in ${storePath}.`, {
      ...extras,
      experimentId: found.record.experimentId,
    });
  }
  const read = await readVolumeFile(location);
  if (!read.ok) {
    return permanent(
      "volume-not-found",
      `Volume ${volumeId} in ${storePath} could not be reopened from ${location}.`,
      { ...extras, experimentId: found.record.experimentId, volumeFilePath: location },
    );
  }
  const summary = await summarizeBlockVolume(read.volume || read);
  return {
    ok: true,
    experimentId: found.record.experimentId,
    seed: String(found.volume.seed || read.seed),
    region: found.volume.region || summary.region || read.region,
    generationDepth: found.volume.generationDepth || read.generationDepth,
    blockCounts: found.volume.blockCounts || summary.blockCounts,
    generationTimeMs: found.volume.generationTimeMs ?? read.generationTimeMs,
    volumeLocation: location,
    minecraftVersion: found.volume.minecraftVersion || read.minecraftVersion,
    formatVersion: found.volume.formatVersion || read.formatVersion,
    contentHash: found.volume.contentHash || read.contentHash,
  };
  });
}

export async function watchExperiments(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  return withCustomerOp(storePath, async () => {
    await prepareStore(storePath);
    const readable = await inspectStoreReadable(storePath);
    if (!readable.ok) return readable.failure;
    return watchExperimentsImpl({ ...options, storePath });
  });
}

export async function getStoreDiagnostics(options = {}) {
  const storePathInput = options?.storePath ?? options;
  const store = requireStorePath(typeof storePathInput === "string" ? { storePath: storePathInput } : options);
  if (store.error) return store.error;
  const storePath = store.storePath;
  const readable = await inspectStoreReadable(storePath);
  if (!readable.ok) return readable.failure;
  const meta = readable.empty ? { lastSequenceNumber: 0 } : await readMeta(storePath);
  const snap = diagnosticsSnapshot(storePath);
  return {
    ok: true,
    storePath,
    lastSequenceNumber: meta.lastSequenceNumber || 0,
    writeQueueDepth: queueDepth(storePath),
    queueDepth: queueDepth(storePath),
    lastRetry: snap.lastRetryAt,
    lastRetryAt: snap.lastRetryAt,
    lastBackoff: snap.lastBackoffMs,
    lastBackoffMs: snap.lastBackoffMs,
    lastTransientError: snap.lastTransientError,
    compactionState: snap.compactionState,
    indexState: snap.indexState,
    lastIdempotencyKey: snap.lastIdempotencyKey,
    lastSaveOutcome: snap.lastSaveOutcome,
    lastPointerOutcome: snap.lastPointerOutcome,
    lastPointerOrSaveOutcome: snap.lastPointerOutcome || snap.lastSaveOutcome,
    backgroundWaitedForCustomer: snap.backgroundWaitedForCustomer,
    heldWriteCount: readable.empty ? 0 : await heldWriteCount(storePath),
    telemetry: snap.telemetry,
  };
}

export async function enableStoreFaults(storePath, faults = {}) {
  const resolved = resolveStorePath(typeof storePath === "object" ? storePath.storePath : storePath);
  const next = typeof storePath === "object" && faults && Object.keys(faults).length === 0 ? storePath.faults || {} : faults;
  await setStoreFaults(resolved, next || {});
  if (next?.dropWatchSubscriber) {
    const { dropAllSubscribers } = await import("./events.js");
    dropAllSubscribers(resolved);
  }
  return { ok: true, storePath: resolved, faults: faultsFor(resolved) };
}

export async function crashStoreAfterAccept(storePath) {
  const resolved = resolveStorePath(typeof storePath === "object" ? storePath.storePath : storePath);
  armCrashAfterAccept(resolved);
  return { ok: true, storePath: resolved, crashAfterAccept: true };
}

export async function compactStore(options = {}) {
  const store = requireStorePath(options);
  if (store.error) return store.error;
  return runStoreCompaction(store.storePath);
}

export async function openTempStore() {
  const storePath = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-store-"));
  resumeBackgroundWork(storePath);
  return {
    storePath,
    async close() {
      await stopBackgroundWork(storePath);
      await rmrf(storePath);
    },
  };
}
