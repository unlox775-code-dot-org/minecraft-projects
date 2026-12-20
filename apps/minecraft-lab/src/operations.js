import crypto from "node:crypto";
import path from "node:path";
import {
  getExperiment,
  getPackSnapshotFile,
  getStoreDiagnostics,
  listExperiments,
  listWriteHistory,
  updateNotes,
  watchExperiments,
} from "../../../packages/datastore/experiment-store/index.js";
import {
  acceptRuntimeEula,
  cancelQueuedSession,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
  openSpectator,
  prepareRuntime,
  sessionEvents,
  startMinecraftSession,
  stopMinecraftSession,
} from "../../../packages/lib/minecraft-session/index.js";
import {
  explainBiomePack,
  getVanillaGenerationSource,
  inspectPack,
  listVanillaBiomes,
  readPackFile,
} from "../../../packages/lib/worldgen-files/index.js";
import {
  DEFAULT_SEED,
  defaultGameCachePath,
  defaultMinecraftVersion,
  defaultStorePath,
  launchDefaults,
} from "./defaults.js";
import {
  drainPointerOutbox,
  keepSessionPointer,
  listOutbox,
  pointerKey,
  pointerRetryInFlight,
  readCurrentSession,
  writeCurrentSession,
} from "./history.js";

const DECIMAL_SEED = /^-?\d+$/;
const LIVE_STATES = new Set(["queued", "starting", "world-ready", "spectator-ready", "stopping"]);
const HISTORY_OUTCOMES = new Set(["world-ready", "spectator", "stopped", "stopped-without-save", "crashed"]);
const STOPPED_STATES = new Set(["stopped", "stopped-without-save", "cancelled", "crashed"]);

const lab = {
  selection: {
    experimentId: null,
    packFolder: "",
    seed: DEFAULT_SEED,
    mode: "server",
    minecraftVersion: defaultMinecraftVersion(),
    cachePath: defaultGameCachePath(),
    storePath: defaultStorePath(),
    worldSavePath: "",
    biomeName: null,
  },
  inspection: null,
  inspectionKey: null,
  runtime: null,
  sessionId: null,
  experimentContext: null,
  historyStatus: {},
  storeWatch: null,
  sessionWatch: null,
  lastStoreSequence: 0,
  lastSessionSequence: 0,
  storeGap: null,
  sessionGap: null,
  storeEvents: [],
  sessionEvents: [],
  helperEvents: [],
  started: false,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function newRequestId() {
  return `req-${crypto.randomUUID()}`;
}

export function asDecimalSeed(seed) {
  if (typeof seed !== "string") return null;
  const trimmed = seed.trim();
  if (!DECIMAL_SEED.test(trimmed)) return null;
  return trimmed;
}

function isVanillaToken(packFolder) {
  return packFolder === "vanilla" || (typeof packFolder === "string" && packFolder.startsWith("vanilla:"));
}

function resolvePackFolder(packFolder) {
  if (!packFolder) return "";
  if (isVanillaToken(packFolder)) return packFolder;
  return path.resolve(packFolder);
}

function namedFailure(klass, code, message, extras = {}) {
  return {
    ok: false,
    failure: {
      class: klass,
      kind: klass,
      code,
      message,
      ...extras,
    },
    ...extras,
  };
}

function normalizeProducerFailure(result, extras = {}) {
  const source = result?.failure || result?.error || {};
  const klass = source.class || source.kind || (result?.ok === false ? "permanent" : "transient");
  return namedFailure(klass, source.code || "producer-failed", source.message || "The producer call failed.", {
    ...extras,
    ...source,
    class: klass,
    kind: klass,
  });
}

function inspectionKey({ minecraftVersion, packFolder, biomeName }) {
  return `${minecraftVersion || ""}::${packFolder || ""}::${biomeName || ""}`;
}

function packCanStart(inspection) {
  return Boolean(inspection && inspection.completeForLaunch === true && inspection.loadable === true);
}

function defaultSeedFromExperiment(experiment) {
  const table = Array.isArray(experiment?.seedTable) ? experiment.seedTable : [];
  const finished = table.find((row) => row.status === "finished" && asDecimalSeed(row.seed));
  if (finished) return finished.seed;
  const declared = table.find((row) => asDecimalSeed(row.seed));
  if (declared) return declared.seed;
  const pointers = Array.isArray(experiment?.sessionPointers) ? experiment.sessionPointers : [];
  const last = [...pointers].reverse().find((pointer) => asDecimalSeed(pointer.seed));
  if (last) return last.seed;
  return DEFAULT_SEED;
}

function rememberSelection(patch = {}) {
  lab.selection = { ...lab.selection, ...patch };
  return lab.selection;
}

function currentInspectionMatches(minecraftVersion, packFolder) {
  return (
    lab.inspection &&
    lab.inspectionKey === inspectionKey({ minecraftVersion, packFolder, biomeName: null }) &&
    packCanStart(lab.inspection)
  );
}

async function persistSelection() {
  const current = await readCurrentSession();
  await writeCurrentSession({
    ...(current || {}),
    selection: lab.selection,
    sessionId: lab.sessionId,
    experimentContext: lab.experimentContext,
    historyStatus: lab.historyStatus,
    updatedAt: new Date().toISOString(),
  });
}

export function labSnapshot() {
  return {
    selection: { ...lab.selection },
    inspection: lab.inspection,
    runtime: lab.runtime,
    sessionId: lab.sessionId,
    experimentContext: lab.experimentContext,
    historyStatus: { ...lab.historyStatus },
    storeGap: lab.storeGap,
    sessionGap: lab.sessionGap,
    lastStoreSequence: lab.lastStoreSequence,
    lastSessionSequence: lab.lastSessionSequence,
  };
}

export async function checkRuntime(minecraftVersion, cachePath, options = {}) {
  const version = minecraftVersion || lab.selection.minecraftVersion || defaultMinecraftVersion();
  const cache = cachePath || lab.selection.cachePath || defaultGameCachePath();
  const downloadMissingGameFiles = options.downloadMissingGameFiles === true;
  const prepared = await prepareRuntime({
    minecraftVersion: version,
    cachePath: cache,
    downloadMissingGameFiles,
    jdkPath: options.jdkPath,
  });
  if (prepared?.ok === false) {
    lab.runtime = prepared;
    return normalizeProducerFailure(prepared, { minecraftVersion: version, cachePath: cache });
  }
  const status = prepared.status;
  const ready = status === "ready";
  const result = {
    ok: true,
    ready,
    status,
    minecraftVersion: prepared.minecraftVersion || version,
    cachePath: prepared.cachePath || cache,
    jdkPath: prepared.jdkPath || null,
    jdkMatchesRelease: prepared.jdkMatchesRelease === true,
    jarsPresent: prepared.jarsPresent === true,
    eulaAccepted: prepared.eulaAccepted === true,
    help: prepared.help || null,
    downloaded: downloadMissingGameFiles,
    recheckDownloaded: false,
    missing:
      status === "missing-jdk"
        ? "missing JDK"
        : status === "missing-jars"
          ? "missing game files"
          : status === "eula-needed"
            ? "EULA needed"
            : null,
  };
  lab.runtime = result;
  rememberSelection({ minecraftVersion: version, cachePath: cache });
  return result;
}

export async function downloadMissingGameFiles(minecraftVersion, cachePath) {
  return checkRuntime(minecraftVersion, cachePath, { downloadMissingGameFiles: true });
}

export async function acceptLabEula(cachePath, confirmed) {
  const cache = cachePath || lab.selection.cachePath || defaultGameCachePath();
  if (confirmed !== true) {
    return namedFailure(
      "permanent",
      "eula-not-confirmed",
      "EULA acceptance requires the founder to confirm the EULA text.",
      { cachePath: cache },
    );
  }
  const accepted = await acceptRuntimeEula({ cachePath: cache, confirmed: true });
  if (accepted?.ok === false) return normalizeProducerFailure(accepted, { cachePath: cache });
  const runtime = await checkRuntime(lab.selection.minecraftVersion, cache);
  return {
    ok: true,
    eulaAccepted: true,
    acceptedAt: accepted.acceptedAt,
    cachePath: cache,
    runtime,
  };
}

export async function listSavedExperiments(storePath, filter = "") {
  const store = storePath || lab.selection.storePath || defaultStorePath();
  const listed = await listExperiments({ storePath: store, filter: filter ?? "" });
  if (listed?.ok === false) {
    return normalizeProducerFailure(listed, { storePath: store });
  }
  rememberSelection({ storePath: store });
  return {
    ok: true,
    storePath: store,
    experiments: listed.experiments || [],
    lastSequenceNumber: listed.lastSequenceNumber || 0,
    empty: (listed.experiments || []).length === 0,
  };
}

export async function loadExperimentForSession(storePath, experimentId) {
  const store = storePath || lab.selection.storePath || defaultStorePath();
  if (!experimentId) {
    return namedFailure("permanent", "experiment-not-found", "Experiment id is missing.", {
      storePath: store,
      experimentId: experimentId ?? null,
    });
  }
  const loaded = await getExperiment({ storePath: store, experimentId });
  if (loaded?.ok === false) {
    return normalizeProducerFailure(loaded, { storePath: store, experimentId });
  }
  const seed = defaultSeedFromExperiment(loaded);
  rememberSelection({
    storePath: store,
    experimentId: loaded.experimentId,
    packFolder: loaded.packSnapshotPath,
    seed,
  });
  lab.experimentContext = {
    experimentId: loaded.experimentId,
    packSnapshotId: loaded.packSnapshotId,
    packSnapshotPath: loaded.packSnapshotPath,
  };
  return {
    ok: true,
    experimentId: loaded.experimentId,
    idea: loaded.idea,
    notes: loaded.notes,
    packSnapshotPath: loaded.packSnapshotPath,
    packSnapshotId: loaded.packSnapshotId,
    packFolder: loaded.packSnapshotPath,
    seeds: (loaded.seedTable || []).map((row) => row.seed),
    seedTable: loaded.seedTable || [],
    sessionHistory: loaded.sessionPointers || [],
    sessionPointers: loaded.sessionPointers || [],
    loadable: loaded.loadable,
    missingReferences: loaded.missingReferences || [],
    minecraftVersion: loaded.minecraftVersion,
    defaultSeed: seed,
    biomeName: loaded.biomeName || null,
  };
}

export async function readPackForSession(minecraftVersion, packFolder, optionalBiomeName = null) {
  const version = minecraftVersion || lab.selection.minecraftVersion || defaultMinecraftVersion();
  const folder = resolvePackFolder(packFolder);
  if (!folder) {
    const failure = namedFailure("permanent", "pack-folder-required", "A pack folder is required before Start.", {
      minecraftVersion: version,
      packFolder: packFolder || null,
    });
    lab.inspection = failure;
    lab.inspectionKey = inspectionKey({ minecraftVersion: version, packFolder: folder, biomeName: null });
    return failure;
  }
  const sourceHint =
    lab.experimentContext?.packSnapshotPath &&
    resolvePackFolder(lab.experimentContext.packSnapshotPath) === folder
      ? "experiment-snapshot"
      : null;
  const inspection = await inspectPack(version, folder, optionalBiomeName ?? null, sourceHint);
  const biomeNames = inspection.biomeNames || (inspection.biomes || []).map((biome) => biome.name || biome);
  let supportingBiomes = biomeNames;
  if ((!supportingBiomes || supportingBiomes.length === 0) && inspection.ok) {
    const listed = await listVanillaBiomes(version, folder);
    if (listed?.ok) supportingBiomes = (listed.biomes || []).map((biome) => biome.name);
  }
  const result = {
    ok: inspection.ok !== false || inspection.readable === true,
    readable: inspection.readable === true,
    loadable: inspection.loadable === true,
    completeForLaunch: inspection.completeForLaunch === true,
    canStart: packCanStart(inspection),
    minecraftVersion: version,
    packFolder: folder,
    biomeName: optionalBiomeName ?? null,
    biomes: inspection.biomes || [],
    biomeNames: supportingBiomes || [],
    missingReferences: inspection.missingReferences || inspection.failure?.missingReferences || [],
    packContentHash: inspection.packContentHash || null,
    generationSource: inspection.generationSource || null,
    failure: inspection.failure
      ? {
          class: inspection.failure.kind || inspection.failure.class || "permanent",
          kind: inspection.failure.kind || inspection.failure.class || "permanent",
          code: inspection.failure.code,
          message: inspection.failure.message,
          packFolder: folder,
          missingReferences: inspection.missingReferences || inspection.failure.missingReferences || [],
        }
      : inspection.loadable === true
        ? null
        : {
            class: "permanent",
            kind: "permanent",
            code: inspection.failure?.code || "pack-not-loadable",
            message:
              inspection.failure?.message ||
              `Pack folder ${folder} is not a completed loadable pack.`,
            packFolder: folder,
            missingReferences: inspection.missingReferences || [],
          },
    inspectedAt: new Date().toISOString(),
  };
  lab.inspection = result;
  lab.inspectionKey = inspectionKey({ minecraftVersion: version, packFolder: folder, biomeName: null });
  rememberSelection({ minecraftVersion: version, packFolder: folder });
  return result;
}

export async function readPackFileForSession(minecraftVersion, packFolder, relativePath, options = {}) {
  const version = minecraftVersion || lab.selection.minecraftVersion || defaultMinecraftVersion();
  const folder = resolvePackFolder(packFolder);
  if (options.experimentId && options.storePath) {
    const snapshot = await getPackSnapshotFile({
      storePath: options.storePath,
      experimentId: options.experimentId,
      fileName: relativePath,
    });
    if (snapshot?.ok === false) return normalizeProducerFailure(snapshot, { packFolder: folder, relativePath });
    return snapshot;
  }
  const read = await readPackFile(version, folder, relativePath);
  if (read?.ok === false) return normalizeProducerFailure(read, { packFolder: folder, relativePath });
  return read;
}

export async function explainPackForSession(minecraftVersion, packFolder, biomeName = null) {
  return explainBiomePack(minecraftVersion, packFolder, biomeName);
}

export async function vanillaLaunchToken(minecraftVersion) {
  return getVanillaGenerationSource(minecraftVersion || defaultMinecraftVersion());
}

function startBlockedReasons({ runtime, inspection, mode, experimentFailure }) {
  const reasons = [];
  if (experimentFailure) reasons.push(experimentFailure.failure?.message || "The Experiment could not be loaded.");
  if (mode !== "client" && mode !== "server") {
    reasons.push(`Mode must be client or server. Received ${mode}.`);
  }
  if (!runtime?.ready) {
    reasons.push(runtime?.help || runtime?.missing || "Runtime is not ready.");
  }
  if (!inspection || !packCanStart(inspection)) {
    reasons.push(
      inspection?.failure?.message ||
        "Start stays off until pack inspection returns a completed loadable pack.",
    );
  }
  return reasons;
}

function emitHelperEvent(event) {
  lab.helperEvents.push({
    ...event,
    time: event.time || new Date().toISOString(),
  });
}

function mismatchFailureFromSession(session) {
  const error = session?.lastError;
  if (!error) return null;
  if (error.code === "world-seed-mismatch") {
    return namedFailure(
      "permanent",
      "world-seed-mismatch",
      error.message ||
        `World seed ${error.worldSeed} does not match requested seed ${error.requestedSeed || session.seed}.`,
      {
        packFolder: error.packFolder || session.packFolder,
        seed: error.requestedSeed || session.seed,
        worldPath: error.worldPath || session.worldPath,
        worldSeed: error.worldSeed,
        requestedSeed: error.requestedSeed || session.seed,
        sessionId: session.sessionId,
        logPath: session.logPath,
      },
    );
  }
  if (error.code === "world-pack-mismatch") {
    return namedFailure(
      "permanent",
      "world-pack-mismatch",
      error.message ||
        `World pack hash ${error.worldPackHash} does not match requested pack hash ${error.requestedPackHash}.`,
      {
        packFolder: error.packFolder || session.packFolder,
        seed: error.seed || session.seed,
        worldPath: error.worldPath || session.worldPath,
        worldPackHash: error.worldPackHash,
        requestedPackHash: error.requestedPackHash,
        sessionId: session.sessionId,
        logPath: session.logPath,
      },
    );
  }
  return null;
}

export async function startLabSession(
  packFolder,
  seed,
  mode,
  worldSavePath,
  minecraftVersion,
  cachePath,
  requestId,
  options = {},
) {
  const version = minecraftVersion || lab.selection.minecraftVersion || defaultMinecraftVersion();
  const cache = cachePath || lab.selection.cachePath || defaultGameCachePath();
  const folder = resolvePackFolder(packFolder || lab.selection.packFolder);
  const decimalSeed = asDecimalSeed(seed);
  const chosenMode = mode || "server";
  const id = requestId || newRequestId();

  if (chosenMode !== "server" && chosenMode !== "client") {
    return namedFailure("permanent", "invalid-mode", `Mode must be client or server. Received ${chosenMode}.`, {
      packFolder: folder,
      seed,
      mode: chosenMode,
    });
  }
  if (!decimalSeed) {
    return namedFailure("permanent", "seed-not-decimal-string", "Seed must be a decimal string.", {
      packFolder: folder,
      seed: seed == null ? null : String(seed),
    });
  }

  const runtime = await checkRuntime(version, cache);
  if (!runtime.ready) {
    return namedFailure("permanent", "runtime-not-ready", runtime.help || runtime.missing || "Runtime is not ready.", {
      packFolder: folder,
      seed: decimalSeed,
      cachePath: cache,
      minecraftVersion: version,
      status: runtime.status,
    });
  }

  const inspection = await readPackForSession(version, folder, null);
  if (!packCanStart(inspection)) {
    return namedFailure(
      "permanent",
      inspection.failure?.code || "pack-not-loadable",
      inspection.failure?.message || `Pack folder ${folder} is not a completed loadable pack.`,
      {
        packFolder: folder,
        seed: decimalSeed,
        missingReferences: inspection.missingReferences || [],
      },
    );
  }

  const started = await startMinecraftSession({
    packFolder: folder,
    seed: decimalSeed,
    mode: chosenMode,
    worldSavePath: worldSavePath || undefined,
    minecraftVersion: version,
    cachePath: cache,
    requestId: id,
  });
  if (started?.ok === false) {
    return normalizeProducerFailure(started, { packFolder: folder, seed: decimalSeed, requestId: id });
  }

  const experimentId = Object.prototype.hasOwnProperty.call(options, "experimentId")
    ? options.experimentId || null
    : lab.selection.experimentId || null;
  lab.sessionId = started.sessionId;
  lab.experimentContext = experimentId
    ? {
        experimentId,
        packSnapshotId: options.packSnapshotId || lab.experimentContext?.packSnapshotId || null,
        packSnapshotPath: options.packSnapshotPath || folder,
        storePath: options.storePath || lab.selection.storePath,
        seed: decimalSeed,
        startedAt: new Date().toISOString(),
      }
    : null;
  rememberSelection({
    packFolder: folder,
    seed: decimalSeed,
    mode: chosenMode,
    minecraftVersion: version,
    cachePath: cache,
    worldSavePath: worldSavePath || started.worldPath || "",
    experimentId,
  });
  emitHelperEvent({
    event: "session-queued",
    sessionId: started.sessionId,
    state: started.state,
    mode: chosenMode,
  });
  await persistSelection();
  await watchSessionEvents(started.sessionId);
  return {
    ok: true,
    sessionId: started.sessionId,
    state: started.state,
    packFolder: started.packFolder || folder,
    seed: started.seed || decimalSeed,
    mode: started.mode || chosenMode,
    requestId: started.requestId || id,
    minecraftVersion: started.minecraftVersion || version,
    cachePath: started.cachePath || cache,
    worldPath: started.worldPath || worldSavePath || null,
    ports: started.ports || null,
    queued: started.state === "queued",
    experimentId,
    clientWindow: chosenMode === "client",
  };
}

export async function enterSpectator(sessionId) {
  const id = sessionId || lab.sessionId;
  if (!id) {
    return namedFailure("permanent", "unknown-session-id", "No session id is available for Spectator.", {
      sessionId: null,
    });
  }
  const snap = await readLabSession(id);
  if (!snap.ok) return snap;
  if (snap.mode === "server") {
    return namedFailure(
      "permanent",
      "no-client-window",
      `Session ${id} is a server session and has no client window.`,
      { sessionId: id, mode: snap.mode, state: snap.state, packFolder: snap.packFolder, seed: snap.seed },
    );
  }
  if (snap.state !== "world-ready" && snap.state !== "spectator-ready") {
    return namedFailure(
      snap.state === "starting" || snap.state === "queued" ? "transient" : "permanent",
      snap.state === "starting" || snap.state === "queued" ? "world-not-ready" : "session-not-ready-for-spectator",
      `Spectator stays off until a client world is world-ready. Session ${id} is ${snap.state}.`,
      { sessionId: id, mode: snap.mode, state: snap.state, logPath: snap.logPath },
    );
  }
  const spectator = await openSpectator({ sessionId: id, cachePath: lab.selection.cachePath });
  if (spectator?.ok === false) {
    return normalizeProducerFailure(spectator, { sessionId: id, mode: snap.mode, state: snap.state });
  }
  const ready = await readLabSession(id);
  emitHelperEvent({
    event: "spectator-ready",
    sessionId: id,
    viewpoint: ready.viewpoint || spectator.viewpoint || null,
    worldPath: ready.worldPath || spectator.worldPath || null,
  });
  if (ready.ok) await maybeRecordHistory(ready);
  return {
    ok: true,
    sessionId: id,
    state: ready.state || spectator.state,
    viewpoint: ready.viewpoint || spectator.viewpoint || null,
    worldPath: ready.worldPath || spectator.worldPath || null,
    mode: ready.mode || "client",
    seed: ready.seed == null ? snap.seed : String(ready.seed),
    packFolder: ready.packFolder || snap.packFolder,
    logPath: ready.logPath || snap.logPath,
  };
}

export async function reopenLabSession(options = {}) {
  const sessionId = options.sessionId || lab.sessionId;
  const snap = sessionId ? await readLabSession(sessionId) : await readLabSession();
  const packFolder = options.packFolder || snap.packFolder || lab.selection.packFolder;
  const seed = asDecimalSeed(String(options.seed ?? snap.seed ?? lab.selection.seed ?? ""));
  const mode = options.mode || snap.mode || lab.selection.mode || "server";
  const worldSavePath = options.worldSavePath || snap.worldPath || lab.selection.worldSavePath;
  const version = options.minecraftVersion || snap.minecraftVersion || lab.selection.minecraftVersion;
  const cache = options.cachePath || snap.cachePath || lab.selection.cachePath;
  const requestId = options.requestId || newRequestId();

  if (!worldSavePath) {
    return namedFailure("permanent", "world-path-required", "Reopen needs the saved world path.", {
      packFolder,
      seed,
      sessionId: sessionId || null,
    });
  }
  if (!seed) {
    return namedFailure("permanent", "seed-not-decimal-string", "Seed must be a decimal string.", {
      packFolder,
      seed: options.seed ?? snap.seed ?? null,
      worldPath: worldSavePath,
    });
  }

  const inspection = await readPackForSession(version, packFolder, null);
  if (!packCanStart(inspection)) {
    return namedFailure(
      "permanent",
      inspection.failure?.code || "pack-not-loadable",
      inspection.failure?.message || `Pack folder ${packFolder} is gone or no longer loadable. Reopen stays off.`,
      {
        packFolder,
        seed,
        worldPath: worldSavePath,
        missingReferences: inspection.missingReferences || [],
        reopenEnabled: false,
      },
    );
  }

  const started = await startLabSession(
    packFolder,
    seed,
    mode,
    worldSavePath,
    version,
    cache,
    requestId,
    {
      experimentId: Object.prototype.hasOwnProperty.call(options, "experimentId")
        ? options.experimentId
        : lab.selection.experimentId,
      packSnapshotId: options.packSnapshotId || lab.experimentContext?.packSnapshotId,
      packSnapshotPath: options.packSnapshotPath || packFolder,
      storePath: options.storePath || lab.selection.storePath,
    },
  );
  if (!started.ok) return started;

  if (options.waitForOutcome === true) {
    const settled = await waitForLabSession(started.sessionId, ["world-ready", "spectator-ready"], options.budgetMs || 240_000);
    const mismatch = mismatchFailureFromSession(settled);
    if (mismatch) return mismatch;
    if (settled.state !== "world-ready" && settled.state !== "spectator-ready") {
      return namedFailure(
        settled.lastError?.class || "permanent",
        settled.lastError?.code || "reopen-failed",
        settled.lastError?.message || `Reopen of ${worldSavePath} did not reach world-ready.`,
        {
          packFolder,
          seed,
          worldPath: worldSavePath,
          sessionId: started.sessionId,
          logPath: settled.logPath,
          lastError: settled.lastError || null,
        },
      );
    }
    return { ...started, ...settled, ok: true, reopened: true };
  }

  return { ...started, reopened: true, worldSavePath };
}

export async function readLabSession(sessionId, cachePath) {
  const snap = await getMinecraftSession({
    sessionId: sessionId || undefined,
    cachePath: cachePath || lab.selection.cachePath,
  });
  if (snap?.ok === false) return normalizeProducerFailure(snap, { sessionId: sessionId || null });
  if (snap.sessionId) lab.sessionId = snap.sessionId;
  return {
    ok: true,
    ...snap,
    seed: snap.seed == null ? null : String(snap.seed),
  };
}

export async function readLabSessionLogs(sessionId, maxLines) {
  const id = sessionId || lab.sessionId;
  if (!id) {
    return namedFailure("permanent", "unknown-session-id", "No session id is available for logs.", { sessionId: null });
  }
  const logs = await getSessionLogs({ sessionId: id, maxLines });
  if (logs?.ok === false) return normalizeProducerFailure(logs, { sessionId: id });
  return logs;
}

export async function stopLabSession(sessionId) {
  const id = sessionId || lab.sessionId;
  if (!id) {
    return namedFailure("permanent", "unknown-session-id", "No session id is available to stop.", { sessionId: null });
  }
  const stopped = await stopMinecraftSession({ sessionId: id });
  if (stopped?.ok === false) return normalizeProducerFailure(stopped, { sessionId: id });
  const snap = await readLabSession(id);
  if (stopped.worldPath) rememberSelection({ worldSavePath: stopped.worldPath });
  await persistSelection();
  await maybeRecordHistory(snap.ok ? snap : { ...stopped, sessionId: id, state: stopped.state });
  return {
    ok: true,
    sessionId: stopped.sessionId || id,
    state: stopped.state,
    worldPath: stopped.worldPath,
    saveResult: stopped.saveResult,
    unsaved: stopped.unsaved || null,
    logPath: stopped.logPath || snap.logPath || null,
    packFolder: lab.selection.packFolder,
    seed: lab.selection.seed,
    mode: lab.selection.mode,
  };
}

export async function cancelLabQueuedSession(sessionId) {
  const id = sessionId || lab.sessionId;
  const cancelled = await cancelQueuedSession({ sessionId: id });
  if (cancelled?.ok === false) return normalizeProducerFailure(cancelled, { sessionId: id });
  return cancelled;
}

function pointerFromSession(session, outcome, extras = {}) {
  return {
    sessionId: session.sessionId,
    seed: String(session.seed),
    packSnapshotId: lab.experimentContext?.packSnapshotId || extras.packSnapshotId || null,
    packSnapshotPath: lab.experimentContext?.packSnapshotPath || session.packFolder,
    worldPath: session.worldPath,
    mode: session.mode || lab.selection.mode || "server",
    startedAt: lab.experimentContext?.startedAt || extras.startedAt || new Date().toISOString(),
    stoppedAt: extras.stoppedAt,
    outcome,
    logPath: session.logPath || extras.logPath,
    unsaved: extras.unsaved ?? session.unsaved,
  };
}

async function maybeRecordHistory(session) {
  if (!lab.experimentContext?.experimentId) return null;
  const state = session.state;
  let outcome = null;
  if (state === "world-ready") outcome = "world-ready";
  else if (state === "spectator-ready") outcome = "spectator";
  else if (state === "stopped") outcome = "stopped";
  else if (state === "stopped-without-save") outcome = "stopped-without-save";
  else if (state === "crashed") outcome = "crashed";
  if (!outcome || !HISTORY_OUTCOMES.has(outcome)) return null;
  if (!session.worldPath) return null;
  rememberSelection({ worldSavePath: session.worldPath, seed: String(session.seed || lab.selection.seed) });
  return recordSessionHistory(
    lab.experimentContext.storePath || lab.selection.storePath,
    lab.experimentContext.experimentId,
    pointerFromSession(session, outcome, {
      stoppedAt: outcome === "world-ready" || outcome === "spectator" ? undefined : new Date().toISOString(),
      unsaved: session.unsaved,
      logPath: session.logPath,
    }),
    pointerKey(lab.experimentContext.experimentId, session.sessionId, outcome),
  );
}

export async function recordSessionHistory(storePath, experimentId, sessionPointer, idempotencyKey) {
  if (!experimentId) {
    return {
      ok: true,
      skipped: true,
      reason: "pack-folder-only",
      message: "Pack-folder-only starts write no Experiment history.",
    };
  }
  const store = storePath || lab.selection.storePath || defaultStorePath();
  const key = idempotencyKey || pointerKey(experimentId, sessionPointer.sessionId, sessionPointer.outcome);
  const pointer = {
    ...sessionPointer,
    seed: String(sessionPointer.seed),
    mode: sessionPointer.mode || lab.selection.mode || "server",
  };
  const kept = await keepSessionPointer({
    storePath: store,
    experimentId,
    sessionPointer: pointer,
    idempotencyKey: key,
  });
  lab.historyStatus[key] = kept;
  await persistSelection();
  return kept;
}

export async function historyStatusFor(experimentId, sessionId, outcome) {
  const key = pointerKey(experimentId, sessionId, outcome);
  if (lab.historyStatus[key]) return lab.historyStatus[key];
  const pending = (await listOutbox()).find((entry) => entry.idempotencyKey === key);
  if (pending || pointerRetryInFlight(key)) {
    return {
      ok: false,
      status: "retry-in-progress",
      stillHeld: true,
      experimentId,
      idempotencyKey: key,
    };
  }
  return { ok: true, status: "unknown", idempotencyKey: key };
}

export async function watchSavedExperiments(storePath, onEvent) {
  const store = storePath || lab.selection.storePath || defaultStorePath();
  if (lab.storeWatch?.unsubscribe) lab.storeWatch.unsubscribe();
  const watched = await watchExperiments({
    storePath: store,
    lastSeenSequenceNumber: lab.lastStoreSequence || undefined,
    subscription: (event) => {
      lab.storeEvents.push(event);
      if (event.event === "subscription-gap") {
        lab.storeGap = event;
      } else if (typeof event.sequenceNumber === "number") {
        if (lab.lastStoreSequence && event.sequenceNumber > lab.lastStoreSequence + 1) {
          lab.storeGap = {
            event: "subscription-gap",
            fromSequenceNumber: lab.lastStoreSequence + 1,
            toSequenceNumber: event.sequenceNumber - 1,
          };
        }
        lab.lastStoreSequence = Math.max(lab.lastStoreSequence, event.sequenceNumber);
      }
      if (typeof onEvent === "function") onEvent(event);
    },
  });
  if (watched?.ok === false) return normalizeProducerFailure(watched, { storePath: store });
  lab.lastStoreSequence = watched.lastSequenceNumber || lab.lastStoreSequence;
  lab.storeWatch = watched;
  return watched;
}

export async function recoverSavedExperiments(storePath, experimentId) {
  const listed = await listSavedExperiments(storePath, "");
  let experiment = null;
  if (experimentId) {
    experiment = await loadExperimentForSession(storePath, experimentId);
  }
  lab.storeGap = null;
  return { ok: listed.ok, list: listed, experiment };
}

export async function watchSessionEvents(sessionId, onEvent) {
  if (typeof lab.sessionWatch === "function") lab.sessionWatch();
  const id = sessionId || lab.sessionId;
  lab.sessionWatch = sessionEvents({
    sessionId: id || undefined,
    lastSeenSequenceNumber: lab.lastSessionSequence || undefined,
    onEvent: async (event) => {
      lab.sessionEvents.push(event);
      if (typeof event.sequenceNumber === "number") {
        if (lab.lastSessionSequence && event.sequenceNumber > lab.lastSessionSequence + 1) {
          lab.sessionGap = {
            fromSequenceNumber: lab.lastSessionSequence + 1,
            toSequenceNumber: event.sequenceNumber - 1,
          };
          const recovered = await readLabSession(event.sessionId);
          if (recovered.ok) await maybeRecordHistory(recovered);
        }
        lab.lastSessionSequence = Math.max(lab.lastSessionSequence, event.sequenceNumber);
      }
      if (["world-ready", "spectator-ready", "stopped", "crashed"].includes(event.event)) {
        const snap = await readLabSession(event.sessionId);
        if (snap.ok) {
          if (snap.worldPath) rememberSelection({ worldSavePath: snap.worldPath });
          await maybeRecordHistory(snap);
        }
        if (event.event === "spectator-ready") {
          emitHelperEvent({
            event: "spectator-ready",
            sessionId: event.sessionId,
            viewpoint: event.payload?.viewpoint || snap.viewpoint || null,
            worldPath: snap.worldPath || null,
          });
        }
      }
      if (typeof onEvent === "function") onEvent(event);
    },
  });
  return { ok: true, sessionId: id, unsubscribe: lab.sessionWatch };
}

export async function waitForLabSession(sessionId, wanted, budgetMs = 240_000) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : [wanted]);
  const started = Date.now();
  let last = await readLabSession(sessionId);
  if (last.ok && wantedSet.has(last.state)) return last;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const finish = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const consider = (snap) => {
        last = snap;
      if (last.ok && wantedSet.has(last.state)) finish(last);
      if (last.ok && STOPPED_STATES.has(last.state) && !wantedSet.has(last.state)) {
        finish(last);
      }
    };
    watchSessionEvents(sessionId, async () => {
      consider(await readLabSession(sessionId));
    }).catch(fail);
    timer = setInterval(async () => {
      if (Date.now() - started >= budgetMs) {
        fail(new Error(`Timed out waiting for session ${sessionId} to reach ${[...wantedSet].join("|")}`));
        return;
      }
      consider(await readLabSession(sessionId));
    }, 1_000);
  });
}

export async function reattachLabSession(cachePath) {
  const stored = await readCurrentSession();
  if (stored?.selection) rememberSelection(stored.selection);
  if (stored?.experimentContext) lab.experimentContext = stored.experimentContext;
  if (stored?.historyStatus) lab.historyStatus = stored.historyStatus;
  await drainPointerOutbox();
  const snap = await readLabSession(undefined, cachePath || lab.selection.cachePath);
  if (snap.ok && snap.sessionId && LIVE_STATES.has(snap.state)) {
    lab.sessionId = snap.sessionId;
    if (snap.packFolder) {
      rememberSelection({
        packFolder: snap.packFolder,
        seed: String(snap.seed || lab.selection.seed),
        mode: snap.mode || lab.selection.mode,
        worldSavePath: snap.worldPath || lab.selection.worldSavePath,
      });
    }
    await watchSessionEvents(snap.sessionId);
    await maybeRecordHistory(snap);
    return { ok: true, reattached: true, session: snap };
  }
  if (snap.ok && snap.sessionId) {
    lab.sessionId = snap.sessionId;
    return { ok: true, reattached: false, session: snap };
  }
  return { ok: true, reattached: false, session: snap };
}

export async function startSessionScreen(options = {}) {
  const defaults = launchDefaults();
  const storePath = options.storePath || lab.selection.storePath || defaults.storePath;
  const minecraftVersion = options.minecraftVersion || lab.selection.minecraftVersion || defaults.minecraftVersion;
  const cachePath = options.cachePath || lab.selection.cachePath || defaults.cachePath;
  const filter = options.filter ?? "";
  const requestedId =
    Object.prototype.hasOwnProperty.call(options, "experimentId") && options.experimentId != null
      ? String(options.experimentId)
      : null;
  rememberSelection({ storePath, minecraftVersion, cachePath });

  const runtime = await checkRuntime(minecraftVersion, cachePath, { jdkPath: options.jdkPath });
  const listed = await listSavedExperiments(storePath, filter);
  let experiment = null;
  let experimentFailure = null;
  let packFolder = options.packFolder != null ? options.packFolder : lab.selection.packFolder;
  let seed = options.seed != null ? options.seed : lab.selection.seed;
  let emptyStore = false;

  if (listed.ok === false) {
    experimentFailure = listed;
  } else if (requestedId != null) {
    experiment = await loadExperimentForSession(storePath, requestedId);
    if (experiment.ok === false) {
      experimentFailure = experiment;
      packFolder = "";
      lab.experimentContext = null;
      rememberSelection({ experimentId: null, packFolder: "" });
      emitHelperEvent({
        event: "handoff-missing",
        experimentId: requestedId,
        storePath,
        message: experiment.failure?.message || `Experiment ${requestedId} was not found.`,
      });
    } else {
      packFolder = experiment.packSnapshotPath;
      if (options.seed == null) seed = experiment.defaultSeed;
      emitHelperEvent({
        event: "handoff-loaded",
        experimentId: experiment.experimentId,
        packSnapshotPath: experiment.packSnapshotPath,
        seed: options.seed != null ? String(options.seed) : experiment.defaultSeed,
      });
    }
  } else if (options.clearExperiment) {
    experiment = null;
    lab.experimentContext = null;
    rememberSelection({ experimentId: null });
    if (listed.ok && listed.empty) emptyStore = true;
  } else if (listed.empty) {
    emptyStore = true;
    if (!options.packFolder) packFolder = options.keepPackFolder ? packFolder : "";
    lab.experimentContext = null;
    rememberSelection({ experimentId: null });
  } else {
    const latestId = listed.experiments[0].experimentId;
    const chosenId = options.experimentId === "" ? null : lab.selection.experimentId || latestId;
    if (chosenId) {
      experiment = await loadExperimentForSession(storePath, chosenId);
      if (experiment.ok === false) {
        experimentFailure = experiment;
      } else {
        packFolder = experiment.packSnapshotPath;
        if (options.seed == null && !options.keepSeed) {
          seed = experiment.defaultSeed;
        }
      }
    }
  }

  if (options.packFolder) {
    packFolder = options.packFolder;
    if (!requestedId && options.clearExperiment) {
      experiment = null;
      lab.experimentContext = null;
      rememberSelection({ experimentId: null, packFolder });
    }
  }

  const decimalSeed = asDecimalSeed(String(seed ?? DEFAULT_SEED)) || DEFAULT_SEED;
  rememberSelection({
    packFolder: packFolder || "",
    seed: decimalSeed,
    mode: options.mode || lab.selection.mode || "server",
  });

  let inspection = null;
  if (packFolder) {
    inspection = await readPackForSession(minecraftVersion, packFolder, null);
  }

  const mode = lab.selection.mode || "server";
  const reasons = startBlockedReasons({ runtime, inspection, mode, experimentFailure });
  const startEnabled = reasons.length === 0;

  return {
    ok: true,
    firstScreen: "start-session",
    banners: ["REAL EXPERIMENTS", "REAL PACK", "REAL SESSION"],
    storePath,
    minecraftVersion,
    cachePath,
    runtime,
    experiments: listed.ok ? listed.experiments : [],
    storeFailure: listed.ok ? null : listed.failure,
    emptyStore,
    emptyStoreMessage: emptyStore
      ? "There is no saved Experiment. Type or paste a pack folder to start."
      : null,
    selectedExperiment: experiment?.ok ? experiment : null,
    experimentFailure: experimentFailure?.failure || null,
    packFolder: packFolder || "",
    seed: decimalSeed,
    mode,
    worldSavePath: lab.selection.worldSavePath || "",
    inspection,
    startEnabled,
    startBlockedReasons: reasons,
    clientWindow: mode === "client",
    handoff: requestedId
      ? {
          experimentId: requestedId,
          loaded: Boolean(experiment?.ok),
          missing: Boolean(experimentFailure),
        }
      : null,
    fixturePack: null,
  };
}

export async function receiveHandoff(storePath, experimentId, seed) {
  return startSessionScreen({
    storePath,
    experimentId,
    seed: seed == null || seed === "" ? undefined : String(seed),
  });
}

export async function sessionStatusScreen(sessionId) {
  const reattach = sessionId ? { session: await readLabSession(sessionId) } : await reattachLabSession();
  const session = reattach.session || (await readLabSession(sessionId));
  const logs = session?.sessionId ? await readLabSessionLogs(session.sessionId) : null;
  let history = null;
  if (lab.experimentContext?.experimentId && session?.sessionId) {
    const outcome =
      session.state === "world-ready"
        ? "world-ready"
        : session.state === "spectator-ready"
          ? "spectator"
          : session.state === "stopped"
            ? "stopped"
            : session.state === "stopped-without-save"
              ? "stopped-without-save"
              : session.state === "crashed"
                ? "crashed"
                : null;
    if (outcome) history = await historyStatusFor(lab.experimentContext.experimentId, session.sessionId, outcome);
  }

  const spectatorEnabled =
    session?.mode === "client" && (session.state === "world-ready" || session.state === "spectator-ready");
  const spectatorBlockedReason =
    session?.mode === "server"
      ? "A server session has no client window."
      : session?.mode === "client" && session.state !== "world-ready" && session.state !== "spectator-ready"
        ? `Spectator stays off until a client world is world-ready. Session is ${session.state || "none"}.`
        : null;

  let reopenEnabled = false;
  let reopenBlockedReason = null;
  let reopenInspection = null;
  const stoppedForReopen = session?.sessionId && ["stopped", "stopped-without-save"].includes(session.state);
  const reopenPackFolder = session?.packFolder || lab.selection.packFolder;
  const reopenWorldPath = session?.worldPath || lab.selection.worldSavePath;
  if (stoppedForReopen) {
    if (!reopenWorldPath) {
      reopenBlockedReason = "Reopen stays off because the saved world path is missing.";
    } else if (!reopenPackFolder) {
      reopenBlockedReason = "Reopen stays off because the pack folder is missing.";
    } else {
      reopenInspection = await readPackForSession(
        session.minecraftVersion || lab.selection.minecraftVersion,
        reopenPackFolder,
        null,
      );
      if (!packCanStart(reopenInspection)) {
        reopenBlockedReason =
          reopenInspection.failure?.message ||
          `Pack folder ${reopenPackFolder} is gone or no longer loadable. Reopen stays off.`;
      } else {
        reopenEnabled = true;
      }
    }
  }

  const mismatch = mismatchFailureFromSession(session);

  return {
    ok: true,
    banner: "LIVE SESSION",
    session,
    logs,
    selection: { ...lab.selection },
    history,
    sessionGap: lab.sessionGap,
    spectatorEnabled,
    spectatorBlockedReason,
    reopenEnabled,
    reopenBlockedReason,
    reopenInspection,
    lastError: session?.lastError || null,
    mismatch: mismatch?.failure || null,
    reattached: Boolean(reattach.reattached),
  };
}

export async function runtimeSetupScreen(options = {}) {
  const minecraftVersion = options.minecraftVersion || lab.selection.minecraftVersion;
  const cachePath = options.cachePath || lab.selection.cachePath;
  const storePath = options.storePath || lab.selection.storePath;
  const runtime = await checkRuntime(minecraftVersion, cachePath, { jdkPath: options.jdkPath });
  const diagnostics = await getSessionDiagnostics({ cachePath }).catch(() => null);
  const storeDiagnostics = await getStoreDiagnostics({ storePath });
  const writeHistory = await listWriteHistory({ storePath });
  return {
    ok: true,
    banner: "REAL MACHINE",
    runtime,
    minecraftVersion,
    cachePath,
    storePath,
    eulaText: launchDefaults().eulaText,
    eulaUrl: launchDefaults().eulaUrl,
    cacheNote: "Game files stay in this local gitignored cache. Recheck inspects without downloading.",
    diagnostics,
    storeDiagnostics,
    writeHistory,
    lastInspection: lab.inspection,
    lastRuntime: lab.runtime,
  };
}

export async function saveSessionNote(storePath, experimentId, notes, idempotencyKey) {
  return updateNotes({
    storePath: storePath || lab.selection.storePath,
    experimentId,
    notes,
    idempotencyKey,
  });
}

export async function bootLab(options = {}) {
  if (options.storePath) rememberSelection({ storePath: options.storePath });
  if (options.cachePath) rememberSelection({ cachePath: options.cachePath });
  if (options.minecraftVersion) rememberSelection({ minecraftVersion: options.minecraftVersion });
  await drainPointerOutbox();
  await watchSavedExperiments(lab.selection.storePath);
  await reattachLabSession(lab.selection.cachePath);
  lab.started = true;
  return labSnapshot();
}

export function recentStoreEvents() {
  return [...lab.storeEvents];
}

export function recentSessionEvents() {
  return [...lab.sessionEvents];
}

export function recentHelperEvents() {
  return [...lab.helperEvents];
}

export { currentInspectionMatches, packCanStart, defaultSeedFromExperiment };
