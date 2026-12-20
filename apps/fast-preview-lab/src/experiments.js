import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  explainBiomePack as packageExplainBiomePack,
  inspectPack as packageInspectPack,
  readVanillaBiome as packageReadVanillaBiome,
} from "../../../packages/lib/worldgen-files/index.js";
import { readVolumeFile as packageReadVolumeFile } from "../../../packages/lib/chunk-sampler/index.js";
import {
  getBlockVolume as packageGetBlockVolume,
  getExperiment as packageGetExperiment,
  getPackSnapshotFile as packageGetPackSnapshotFile,
  listExperiments as packageListExperiments,
  updateNotes as packageUpdateNotes,
  watchExperiments as packageWatchExperiments,
} from "../../../packages/datastore/experiment-store/index.js";
import { launchDefaults } from "./defaults.js";
import { applyReopenedIdea, founderWriteCount } from "./new-idea.js";
import { recordLog } from "./logs.js";
import { previewBlockVolume, previewStatus, founderPreviewCount } from "./preview.js";
import { founderSweepCount, loadSavedSweep, sweepStatus } from "./sweep.js";

const READ_RETRY_START_MS = 40;
const READ_RETRY_CAP_MS = 1000;
const READ_RETRY_BUDGET_MS = 15_000;
const WRITE_RETRY_START_MS = 40;
const WRITE_RETRY_CAP_MS = 1000;

const experiments = {
  storePath: null,
  sample: false,
  filter: "",
  list: [],
  lastList: null,
  openExperimentId: null,
  openRecord: null,
  lastOpen: null,
  lastReopen: null,
  lastNotes: null,
  lastVolume: null,
  lastFailure: null,
  events: [],
  seenKeys: new Set(),
  lastSeenSequenceNumber: 0,
  eventGap: null,
  watching: false,
  watchDropped: false,
  notesQueueDepth: 0,
  notesRunning: false,
  notesState: "idle",
  founderWork: 0,
  backgroundWork: 0,
};

let notesTail = Promise.resolve();
let watchHandle = null;
let watchUnsubscribe = null;
let reconnectTimer = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function failureKind(result) {
  return result?.failure?.kind || result?.failure?.class || result?.kind || result?.class || null;
}

function isTransient(result) {
  if (!result || result.ok !== false) return false;
  if (result.stillHeld === true) return true;
  return failureKind(result) === "transient";
}

function namedFailure({
  kind = "permanent",
  code,
  message,
  storePath = null,
  experimentId = null,
  volumeId = null,
  fileName = null,
  path: failurePath = null,
} = {}) {
  return {
    ok: false,
    class: kind,
    kind,
    code,
    reason: message,
    storePath,
    experimentId,
    volumeId,
    fileName,
    path: failurePath,
    failure: {
      kind,
      class: kind,
      code,
      message,
      storePath,
      experimentId,
      volumeId,
      fileName,
      path: failurePath,
    },
  };
}

function decorateStoreFailure(result, extras = {}) {
  if (!result || result.ok !== false) return result;
  const failure = result.failure || {};
  const storePath = extras.storePath || failure.storePath || result.storePath || null;
  const experimentId = extras.experimentId || failure.experimentId || result.experimentId || null;
  const volumeId = extras.volumeId || failure.volumeId || result.volumeId || null;
  const fileName = extras.fileName || failure.fileName || result.fileName || null;
  const code = failure.code || result.code || "store-failed";
  let message = failure.message || result.reason || "The store named a failure.";
  if (code === "experiment-not-found" && experimentId) {
    message = `Experiment ${experimentId} was not found in store ${storePath}.`;
  }
  if ((code === "store-path-unreadable" || code === "store-unreadable" || code === "store-path-missing") && storePath) {
    message = `Store path is unreadable: ${storePath}. ${failure.message || ""}`.trim();
  }
  if (code === "volume-not-found" && volumeId) {
    message = `Volume ${volumeId} was not found in store ${storePath}.`;
  }
  return {
    ...result,
    ok: false,
    storePath,
    experimentId,
    volumeId,
    fileName,
    failure: {
      ...failure,
      kind: failure.kind || failure.class || "permanent",
      class: failure.class || failure.kind || "permanent",
      code,
      message,
      storePath,
      experimentId,
      volumeId,
      fileName,
    },
  };
}

function resolvedStorePath(input = {}) {
  const defaults = launchDefaults();
  if (input.sample === true) return defaults.sampleStorePath;
  return input.storePath || defaults.storePath;
}

function isSampleStore(storePath) {
  const defaults = launchDefaults();
  return path.resolve(String(storePath || "")) === path.resolve(defaults.sampleStorePath);
}

function sampleLabel(storePath) {
  return isSampleStore(storePath) ? "SAMPLE" : null;
}

export function founderExperimentCount() {
  return experiments.founderWork;
}

export function experimentsStatus() {
  const defaults = launchDefaults();
  const storePath = experiments.storePath || defaults.storePath;
  return {
    ok: true,
    storePath,
    sample: isSampleStore(storePath),
    sampleBanner: sampleLabel(storePath),
    filter: experiments.filter,
    experiments: experiments.list,
    lastList: experiments.lastList,
    openExperimentId: experiments.openExperimentId,
    openRecord: experiments.openRecord,
    lastReopen: experiments.lastReopen,
    lastNotes: experiments.lastNotes,
    lastVolume: experiments.lastVolume,
    lastFailure: experiments.lastFailure,
    events: experiments.events.slice(-80),
    lastSeenSequenceNumber: experiments.lastSeenSequenceNumber,
    eventGap: experiments.eventGap,
    watching: experiments.watching,
    watchDropped: experiments.watchDropped,
    notesQueueDepth: experiments.notesQueueDepth,
    notesState: experiments.notesState,
    ideaBench: null,
    preview: previewStatus(),
    sweep: sweepStatus(),
  };
}

async function yieldToFounderWork() {
  const started = Date.now();
  while (
    (experiments.founderWork > 0 ||
      founderWriteCount() > 0 ||
      founderPreviewCount() > 0 ||
      founderSweepCount() > 0) &&
    Date.now() - started < 30_000
  ) {
    await sleep(20);
  }
}

async function withReadRetry(operation, worker) {
  const started = Date.now();
  let delay = READ_RETRY_START_MS;
  let attempts = 0;
  let last = null;
  while (true) {
    attempts += 1;
    last = await worker();
    if (!isTransient(last)) {
      if (attempts > 1) {
        recordLog({
          operation,
          retryAttempts: attempts - 1,
          outcome: last?.ok === false ? "failed" : "ok",
        });
      }
      return last;
    }
    const elapsed = Date.now() - started;
    if (elapsed + delay >= READ_RETRY_BUDGET_MS) {
      recordLog({
        operation,
        retryAttempts: attempts,
        backoffMs: delay,
        outcome: "transient-budget-exhausted",
        code: last?.failure?.code || last?.code || null,
      });
      return last;
    }
    recordLog({
      operation,
      retryAttempts: attempts,
      backoffMs: delay,
      outcome: "retry-transient",
      code: last?.failure?.code || last?.code || null,
    });
    await sleep(delay);
    delay = Math.min(delay * 2, READ_RETRY_CAP_MS);
  }
}

async function founderRead(operation, worker) {
  experiments.founderWork += 1;
  const started = Date.now();
  try {
    const result = await withReadRetry(operation, worker);
    recordLog({
      operation,
      durationMs: Date.now() - started,
      ok: result?.ok !== false,
      code: result?.failure?.code || result?.code || null,
      storePath: result?.storePath || null,
      experimentId: result?.experimentId || null,
    });
    return result;
  } finally {
    experiments.founderWork -= 1;
  }
}

function enqueueNotes(worker) {
  experiments.notesQueueDepth += 1;
  if (experiments.notesRunning) experiments.notesState = "saving";
  else experiments.notesState = experiments.notesQueueDepth > 1 ? "queued" : "saving";
  const run = notesTail.then(async () => {
    experiments.notesRunning = true;
    experiments.notesState = "saving";
    experiments.founderWork += 1;
    try {
      return await worker();
    } finally {
      experiments.founderWork -= 1;
      experiments.notesRunning = false;
      experiments.notesQueueDepth = Math.max(0, experiments.notesQueueDepth - 1);
      if (experiments.notesRunning) experiments.notesState = "saving";
      else if (experiments.notesQueueDepth > 0) experiments.notesState = "queued";
      else experiments.notesState = "idle";
    }
  });
  notesTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

function eventKey(event) {
  const sequenceNumber = event?.sequenceNumber ?? "";
  const experimentId = event?.experimentId ?? "";
  const extra = event?.seed || event?.volumeId || event?.pointerId || "";
  return `${sequenceNumber}:${experimentId}:${extra}`;
}

function rememberEvent(event) {
  if (!event) return false;
  if (event.gap || event.event === "sequence-gap") {
    experiments.eventGap = {
      from: event.fromSequenceNumber,
      to: event.toSequenceNumber,
      missing:
        event.fromSequenceNumber === event.toSequenceNumber
          ? String(event.fromSequenceNumber)
          : `${event.fromSequenceNumber}-${event.toSequenceNumber}`,
    };
    experiments.events.push({
      event: "sequence-gap",
      gap: true,
      fromSequenceNumber: event.fromSequenceNumber,
      toSequenceNumber: event.toSequenceNumber,
      sequenceNumber: event.sequenceNumber ?? event.fromSequenceNumber,
      storePath: event.storePath || experiments.storePath,
      time: event.time || new Date().toISOString(),
    });
    if (experiments.events.length > 200) experiments.events.splice(0, experiments.events.length - 200);
    return true;
  }
  const key = eventKey(event);
  if (experiments.seenKeys.has(key)) return false;
  experiments.seenKeys.add(key);
  if (event.sequenceNumber != null) {
    const sequenceNumber = Number(event.sequenceNumber);
    if (
      experiments.lastSeenSequenceNumber &&
      sequenceNumber > experiments.lastSeenSequenceNumber + 1 &&
      !experiments.eventGap
    ) {
      experiments.eventGap = {
        from: experiments.lastSeenSequenceNumber + 1,
        to: sequenceNumber - 1,
        missing:
          experiments.lastSeenSequenceNumber + 1 === sequenceNumber - 1
            ? String(experiments.lastSeenSequenceNumber + 1)
            : `${experiments.lastSeenSequenceNumber + 1}-${sequenceNumber - 1}`,
      };
    }
    experiments.lastSeenSequenceNumber = Math.max(experiments.lastSeenSequenceNumber, sequenceNumber);
  }
  experiments.events.push({
    event: event.event,
    sequenceNumber: event.sequenceNumber ?? null,
    experimentId: event.experimentId || null,
    seed: event.seed != null ? String(event.seed) : null,
    volumeId: event.volumeId || null,
    pointerId: event.pointerId || null,
    storePath: event.storePath || experiments.storePath,
    time: event.time || null,
    idea: event.idea || null,
  });
  if (experiments.events.length > 200) experiments.events.splice(0, experiments.events.length - 200);
  return true;
}

async function recoverFromStore(storePath) {
  const listed = await packageListExperiments({ storePath, filter: experiments.filter || "" });
  if (listed?.ok === true) {
    experiments.list = listed.experiments || [];
    experiments.lastList = {
      ok: true,
      storePath,
      sample: isSampleStore(storePath),
      sampleBanner: sampleLabel(storePath),
      experiments: experiments.list,
      lastSequenceNumber: listed.lastSequenceNumber ?? experiments.lastSeenSequenceNumber,
    };
  } else if (listed?.ok === false) {
    experiments.lastFailure = decorateStoreFailure(listed, { storePath });
  }
  if (experiments.openExperimentId) {
    const opened = await packageGetExperiment({
      storePath,
      experimentId: experiments.openExperimentId,
    });
    if (opened?.ok === true) {
      experiments.openRecord = opened;
    } else if (opened?.failure?.code === "experiment-not-found") {
      experiments.openRecord = null;
    }
  }
}

async function applyWatchEvent(event) {
  rememberEvent(event);
  await yieldToFounderWork();
  experiments.backgroundWork += 1;
  try {
    const storePath = event?.storePath || experiments.storePath;
    if (!storePath) return;
    if (event?.gap || event?.event === "sequence-gap") {
      await recoverFromStore(storePath);
      return;
    }
    await recoverFromStore(storePath);
    const kind = event?.event;
    if (
      experiments.openExperimentId &&
      event?.experimentId === experiments.openExperimentId &&
      ["seeds-declared", "volume-saved", "seed-failed", "notes-updated", "session-pointer-saved", "experiment-updated"].includes(
        kind,
      )
    ) {
      const opened = await packageGetExperiment({
        storePath,
        experimentId: experiments.openExperimentId,
      });
      if (opened?.ok === true) {
        experiments.openRecord = opened;
        const liveSweep = sweepStatus();
        if (
          ["seeds-declared", "volume-saved", "seed-failed"].includes(kind) &&
          liveSweep.reopened === true &&
          liveSweep.experimentId === opened.experimentId
        ) {
          await loadSavedSweep({
            experimentId: opened.experimentId,
            storePath,
            packFolder: opened.packSnapshotPath,
            seedTable: opened.seedTable || [],
            minecraftVersion: opened.minecraftVersion,
            getVolume: (volumeId) => getBlockVolume({ storePath, volumeId }),
          }).catch(() => {});
        }
      }
    }
  } finally {
    experiments.backgroundWork -= 1;
  }
}

function scheduleReconnect(storePath) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startWatchExperiments({ storePath, lastSeenSequenceNumber: experiments.lastSeenSequenceNumber }).catch(() => {});
  }, 200);
}

export async function startWatchExperiments(input = {}) {
  const storePath = resolvedStorePath(input);
  if (experiments.watching && experiments.storePath === storePath && watchUnsubscribe) {
    return {
      ok: true,
      watching: true,
      storePath,
      lastSeenSequenceNumber: experiments.lastSeenSequenceNumber,
    };
  }
  if (watchUnsubscribe) {
    try {
      watchUnsubscribe();
    } catch {
      // Previous subscription is gone.
    }
    watchUnsubscribe = null;
  }
  experiments.storePath = storePath;
  experiments.sample = isSampleStore(storePath);
  const lastSeen =
    input.lastSeenSequenceNumber ??
    (experiments.lastSeenSequenceNumber > 0 ? experiments.lastSeenSequenceNumber : 0);
  const subscription = await packageWatchExperiments({
    storePath,
    lastSeenSequenceNumber: lastSeen,
    subscription: (event) => {
      applyWatchEvent(event).catch((error) => {
        recordLog({
          operation: "watchExperiments",
          ok: false,
          message: error?.message || "watch event handling failed",
        });
      });
    },
  });
  if (subscription?.ok === false) {
    experiments.watching = false;
    experiments.watchDropped = true;
    experiments.lastFailure = decorateStoreFailure(subscription, { storePath });
    scheduleReconnect(storePath);
    return decorateStoreFailure(subscription, { storePath });
  }
  watchUnsubscribe = subscription.unsubscribe || null;
  experiments.watching = subscription.dropped !== true;
  experiments.watchDropped = subscription.dropped === true;
  if (subscription.lastSequenceNumber != null && lastSeen === 0 && experiments.lastSeenSequenceNumber === 0) {
    // Recovery still lists from the store. Sequence tracking starts from replayed events.
  }
  if (subscription.dropped === true) {
    scheduleReconnect(storePath);
  }
  await recoverFromStore(storePath);
  recordLog({
    operation: "watchExperiments",
    ok: true,
    storePath,
    lastSeenSequenceNumber: lastSeen,
    dropped: subscription.dropped === true,
  });
  return {
    ok: true,
    watching: experiments.watching,
    dropped: experiments.watchDropped,
    storePath,
    lastSeenSequenceNumber: experiments.lastSeenSequenceNumber,
    lastSequenceNumber: subscription.lastSequenceNumber ?? experiments.lastSeenSequenceNumber,
    unsubscribe: watchUnsubscribe,
  };
}

export async function watchExperiments(input = {}) {
  const storePath = resolvedStorePath(input);
  const started = await startWatchExperiments({
    storePath,
    lastSeenSequenceNumber: input.lastSeenSequenceNumber ?? input.lastSeenSequence ?? experiments.lastSeenSequenceNumber,
  });
  if (typeof input.subscription === "function" || typeof input.subscription?.onEvent === "function") {
    const onEvent =
      typeof input.subscription === "function" ? input.subscription : (event) => input.subscription.onEvent(event);
    for (const event of experiments.events) onEvent(event);
  }
  return {
    ...started,
    events: experiments.events.slice(),
    eventGap: experiments.eventGap,
    lastSeenSequenceNumber: experiments.lastSeenSequenceNumber,
  };
}

export async function listExperiments(input = {}) {
  const storePath = resolvedStorePath(input);
  const filter = input.filter ?? "";
  experiments.filter = filter;
  experiments.storePath = storePath;
  experiments.sample = isSampleStore(storePath);
  if (input.background === true) {
    await yieldToFounderWork();
  }
  return founderRead("listExperiments", async () => {
    let listed;
    try {
      listed = await packageListExperiments({ storePath, filter });
    } catch (error) {
      listed = namedFailure({
        kind: "transient",
        code: "disk-busy",
        message: `The store stayed busy while listing ${storePath}. ${error.message}`,
        storePath,
      });
    }
    if (listed?.ok === false) {
      const failed = decorateStoreFailure(listed, { storePath });
      experiments.lastFailure = failed;
      experiments.lastList = failed;
      return failed;
    }
    const rows = listed.experiments || [];
    const result = {
      ok: true,
      storePath,
      filter,
      sample: isSampleStore(storePath),
      sampleBanner: sampleLabel(storePath),
      experiments: rows,
      lastSequenceNumber: listed.lastSequenceNumber ?? 0,
    };
    experiments.list = rows;
    experiments.lastList = result;
    experiments.lastFailure = null;
    if (!experiments.watching || experiments.storePath !== storePath) {
      startWatchExperiments({ storePath }).catch(() => {});
    }
    return result;
  });
}

export async function getExperiment(input = {}) {
  const storePath = resolvedStorePath(input);
  const experimentId = input.experimentId;
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: `Experiment id is missing for store ${storePath}.`,
      storePath,
      experimentId: null,
    });
  }
  return founderRead("getExperiment", async () => {
    let loaded;
    try {
      loaded = await packageGetExperiment({ storePath, experimentId });
    } catch (error) {
      loaded = namedFailure({
        kind: "transient",
        code: "disk-busy",
        message: `The store stayed busy while reading Experiment ${experimentId} in ${storePath}. ${error.message}`,
        storePath,
        experimentId,
      });
    }
    if (loaded?.ok === false) {
      const failed = decorateStoreFailure(loaded, { storePath, experimentId });
      experiments.lastFailure = failed;
      return failed;
    }
    experiments.openExperimentId = experimentId;
    experiments.openRecord = loaded;
    experiments.lastOpen = loaded;
    experiments.storePath = storePath;
    return {
      ...loaded,
      storePath,
      sample: isSampleStore(storePath),
      sampleBanner: sampleLabel(storePath),
    };
  });
}

export async function getPackSnapshotFile(input = {}) {
  const storePath = resolvedStorePath(input);
  const experimentId = input.experimentId;
  const fileName = input.fileName ?? input.relativePath;
  return founderRead("getPackSnapshotFile", async () => {
    let read;
    try {
      read = await packageGetPackSnapshotFile({ storePath, experimentId, fileName });
    } catch (error) {
      read = namedFailure({
        kind: "transient",
        code: "disk-busy",
        message: `The store stayed busy while reading snapshot file ${fileName} for Experiment ${experimentId} in ${storePath}. ${error.message}`,
        storePath,
        experimentId,
        fileName,
      });
    }
    if (read?.ok === false) {
      return decorateStoreFailure(read, { storePath, experimentId, fileName });
    }
    return { ...read, storePath };
  });
}

export async function getBlockVolume(input = {}) {
  const storePath = resolvedStorePath(input);
  const volumeId = input.volumeId;
  if (!volumeId) {
    return namedFailure({
      code: "volume-not-found",
      message: `Volume id is missing for store ${storePath}.`,
      storePath,
      volumeId: null,
    });
  }
  return founderRead("getBlockVolume", async () => {
    let located;
    try {
      located = await packageGetBlockVolume({ storePath, volumeId });
    } catch (error) {
      located = namedFailure({
        kind: "transient",
        code: "disk-busy",
        message: `The store stayed busy while reading volume ${volumeId} in ${storePath}. ${error.message}`,
        storePath,
        volumeId,
      });
    }
    if (located?.ok === false) {
      const failed = decorateStoreFailure(located, { storePath, volumeId });
      experiments.lastVolume = failed;
      return failed;
    }
    const read = await packageReadVolumeFile(located.volumeLocation);
    if (read?.ok === false) {
      const failed = namedFailure({
        kind: read.class || read.kind || "permanent",
        code: read.code || "cannot-read-volume",
        message: `Volume ${volumeId} could not be reopened from ${located.volumeLocation}. ${read.reason || read.message || ""}`.trim(),
        storePath,
        volumeId,
        experimentId: located.experimentId,
        path: located.volumeLocation,
      });
      experiments.lastVolume = failed;
      return failed;
    }
    const volume = read.volume || read;
    const result = {
      ok: true,
      storePath,
      volumeId,
      experimentId: located.experimentId,
      seed: String(located.seed || volume.seed),
      region: located.region || volume.region,
      generationDepth: located.generationDepth || volume.generationDepth,
      blockCounts: located.blockCounts || null,
      generationTimeMs: located.generationTimeMs ?? volume.generationTimeMs ?? 0,
      volumeLocation: located.volumeLocation,
      minecraftVersion: located.minecraftVersion || volume.minecraftVersion,
      formatVersion: located.formatVersion || volume.formatVersion,
      contentHash: located.contentHash || volume.contentHash,
      volume,
      regenerated: false,
      jdkRequired: false,
    };
    experiments.lastVolume = result;
    return result;
  });
}

export async function updateNotes(input = {}) {
  const storePath = resolvedStorePath(input);
  const experimentId = input.experimentId;
  const notes = input.notes;
  const idempotencyKey = input.idempotencyKey || randomUUID();
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: `Experiment id is missing for store ${storePath}.`,
      storePath,
    });
  }
  if (typeof notes !== "string") {
    return namedFailure({
      code: "invalid-input",
      message: "updateNotes requires notes as a string.",
      storePath,
      experimentId,
    });
  }
  return enqueueNotes(async () => {
    experiments.lastNotes = {
      ok: false,
      saved: false,
      saving: true,
      experimentId,
      storePath,
      notes,
    };
    let delay = WRITE_RETRY_START_MS;
    let attempts = 0;
    let last = null;
    const started = Date.now();
    while (true) {
      attempts += 1;
      try {
        last = await packageUpdateNotes({
          storePath,
          experimentId,
          notes,
          idempotencyKey,
        });
      } catch (error) {
        last = namedFailure({
          kind: "transient",
          code: "disk-busy",
          message: `The store stayed busy while updating notes for Experiment ${experimentId} in ${storePath}. ${error.message}`,
          storePath,
          experimentId,
        });
      }
      if (last?.ok === true) {
        const kept = {
          ok: true,
          saved: true,
          saving: false,
          experimentId,
          storePath,
          notes: last.notes ?? notes,
          sequenceNumber: last.sequenceNumber,
          idempotencyKey,
          retryAttempts: attempts - 1,
        };
        experiments.lastNotes = kept;
        if (experiments.openRecord?.experimentId === experimentId) {
          experiments.openRecord = { ...experiments.openRecord, notes: kept.notes };
        }
        recordLog({
          operation: "updateNotes",
          durationMs: Date.now() - started,
          ok: true,
          experimentId,
          storePath,
          retryAttempts: attempts - 1,
        });
        return kept;
      }
      if (!isTransient(last)) {
        const failed = decorateStoreFailure(last, { storePath, experimentId });
        experiments.lastNotes = { ...failed, saved: false, saving: false };
        recordLog({
          operation: "updateNotes",
          durationMs: Date.now() - started,
          ok: false,
          code: failed.failure.code,
          experimentId,
          storePath,
        });
        return failed;
      }
      experiments.lastNotes = {
        ok: false,
        saved: false,
        saving: true,
        stillHeld: last?.stillHeld === true,
        experimentId,
        storePath,
        retryAttempts: attempts,
        failure: last?.failure || null,
      };
      recordLog({
        operation: "updateNotes",
        retryAttempts: attempts,
        backoffMs: delay,
        outcome: "retry-transient",
        code: last?.failure?.code || last?.code || null,
        stillHeld: last?.stillHeld === true,
        experimentId,
        storePath,
      });
      await sleep(delay);
      delay = Math.min(delay * 2, WRITE_RETRY_CAP_MS);
    }
  });
}

async function readSnapshotFiles(storePath, experimentId, packFiles) {
  const files = [];
  for (const file of packFiles || []) {
    const fileName = file.relativePath || file.path || file.fileName || file;
    if (!fileName || typeof fileName !== "string") continue;
    const read = await getPackSnapshotFile({ storePath, experimentId, fileName });
    files.push({
      path: fileName,
      relativePath: fileName,
      role: file.roleHint || file.role || null,
      ok: read.ok === true,
      contents: read.ok === true ? read.contents : null,
      encoding: read.encoding || null,
      failure: read.ok === false ? read.failure : null,
    });
  }
  return files;
}

export async function inspectPack(input = {}) {
  const defaults = launchDefaults();
  const minecraftVersion = input.minecraftVersion || defaults.minecraftVersion;
  const packFolder = input.packFolder;
  return founderRead("inspectPack", () => packageInspectPack(minecraftVersion, packFolder, input.biomeName));
}

export async function reopenExperiment(input = {}) {
  const defaults = launchDefaults();
  const storePath = resolvedStorePath(input);
  const experimentId = input.experimentId;
  const minecraftVersion = input.minecraftVersion || defaults.minecraftVersion;
  const opened = await getExperiment({ storePath, experimentId });
  if (opened.ok === false) {
    experiments.lastReopen = opened;
    return opened;
  }
  const packSnapshotPath = opened.packSnapshotPath;
  const packFiles = opened.packFiles || (opened.savedPackFiles || []).map((file) =>
    typeof file === "string" ? { relativePath: file } : file,
  );
  const snapshotFiles = await readSnapshotFiles(storePath, experimentId, packFiles);
  const inspected = await packageInspectPack(minecraftVersion, packSnapshotPath, opened.biomeName);
  const explained = await packageExplainBiomePack(minecraftVersion, packSnapshotPath, opened.biomeName);
  let card = null;
  if (opened.biomeName) {
    const carded = await packageReadVanillaBiome(minecraftVersion, opened.biomeName, packSnapshotPath);
    if (carded?.ok === true) card = carded;
  }

  applyReopenedIdea({
    experimentId: opened.experimentId,
    packSnapshotPath,
    idea: opened.idea,
    notes: opened.notes,
    workingPackFolder: packSnapshotPath,
  });

  const seedTable = opened.seedTable || [];
  const finished = seedTable.filter((row) => row.status === "finished" && row.volumeId);
  let preview = null;
  let volume = null;
  if (finished.length) {
    const preferred =
      finished.find((row) => String(row.seed) === String(input.seed || defaults.previewSeed)) || finished[0];
    volume = await getBlockVolume({ storePath, volumeId: preferred.volumeId });
    if (volume.ok === true) {
      preview = await previewBlockVolume({
        volume: volume.volume,
        volumePath: volume.volumeLocation,
        reopened: true,
        experimentId: opened.experimentId,
        volumeId: preferred.volumeId,
      });
    }
  }

  const sweep = await loadSavedSweep({
    experimentId: opened.experimentId,
    storePath,
    packFolder: packSnapshotPath,
    seedTable,
    minecraftVersion: opened.minecraftVersion || minecraftVersion,
    getVolume: (volumeId) => getBlockVolume({ storePath, volumeId }),
  });

  const result = {
    ok: true,
    reopened: true,
    regenerated: false,
    storePath,
    experimentId: opened.experimentId,
    idea: opened.idea,
    notes: opened.notes,
    packSnapshotPath,
    packFiles,
    snapshotFiles,
    seedTable,
    sessionPointers: opened.sessionPointers || [],
    biomeName: opened.biomeName || null,
    minecraftVersion: opened.minecraftVersion || minecraftVersion,
    inspect: inspected,
    explain: explained,
    card,
    preview,
    volume,
    sweep,
    loadable: explained?.loadable ?? inspected?.loadable ?? opened.loadable,
    missingReferences: explained?.missingReferences || inspected?.missingReferences || opened.missingReferences || [],
  };
  experiments.lastReopen = result;
  experiments.openExperimentId = opened.experimentId;
  experiments.openRecord = opened;
  recordLog({
    operation: "reopenExperiment",
    ok: true,
    experimentId: opened.experimentId,
    storePath,
    regenerated: false,
    volumeId: volume?.volumeId || null,
  });
  return result;
}

export async function recoverExperiments(input = {}) {
  const storePath = resolvedStorePath(input);
  const listed = await listExperiments({ storePath, filter: input.filter ?? experiments.filter ?? "" });
  let opened = null;
  const openId = input.experimentId || experiments.openExperimentId;
  if (openId) {
    opened = await getExperiment({ storePath, experimentId: openId });
  }
  const watched = await watchExperiments({
    storePath,
    lastSeenSequenceNumber: input.lastSeenSequenceNumber ?? experiments.lastSeenSequenceNumber,
  });
  return {
    ok: listed.ok !== false,
    listed,
    opened,
    watched,
    lastSeenSequenceNumber: experiments.lastSeenSequenceNumber,
    eventGap: experiments.eventGap,
  };
}

export function resetExperimentsState() {
  if (watchUnsubscribe) {
    try {
      watchUnsubscribe();
    } catch {
      // ignore
    }
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  watchUnsubscribe = null;
  watchHandle = null;
  experiments.storePath = null;
  experiments.sample = false;
  experiments.filter = "";
  experiments.list = [];
  experiments.lastList = null;
  experiments.openExperimentId = null;
  experiments.openRecord = null;
  experiments.lastOpen = null;
  experiments.lastReopen = null;
  experiments.lastNotes = null;
  experiments.lastVolume = null;
  experiments.lastFailure = null;
  experiments.events = [];
  experiments.seenKeys = new Set();
  experiments.lastSeenSequenceNumber = 0;
  experiments.eventGap = null;
  experiments.watching = false;
  experiments.watchDropped = false;
  experiments.notesQueueDepth = 0;
  experiments.notesRunning = false;
  experiments.notesState = "idle";
}

export { watchHandle };
