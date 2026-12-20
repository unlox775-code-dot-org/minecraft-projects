import {
  getVanillaCacheStatus,
  getWorldgenFilesEvents,
  getWorldgenFilesTelemetry,
  inspectPack as packageInspectPack,
  listVanillaBiomes as packageListVanillaBiomes,
  readPackFile as packageReadPackFile,
  readVanillaBiome as packageReadVanillaBiome,
} from "../../../packages/lib/worldgen-files/index.js";
import {
  getRuntimeStatus as packageGetRuntimeStatus,
  prepareRuntime as packagePrepareRuntime,
} from "../../../packages/lib/chunk-sampler/index.js";
import { listWriteHistory as packageListWriteHistory } from "../../../packages/datastore/experiment-store/index.js";
import { launchDefaults } from "./defaults.js";
import { founderExperimentCount } from "./experiments.js";
import { founderHandoffCount } from "./handoff.js";
import { recentLogs, recordLog } from "./logs.js";
import { founderWriteCount, saveExperiment as packageSaveExperiment } from "./new-idea.js";
import {
  exportPreviewPng as previewExportPreviewPng,
  founderPreviewCount,
  previewStatus,
  saveBlockVolume as previewSaveBlockVolume,
} from "./preview.js";
import {
  exportPreviewPng as sweepExportPreviewPng,
  founderSweepCount,
  persistSweepAfterExperimentSave,
  saveBlockVolume as sweepSaveBlockVolume,
  sweepStatus,
} from "./sweep.js";

const TRANSIENT_BUDGET_MS = 15_000;

let founderReads = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export { recentLogs, recordLog };

function failureKind(result) {
  return result?.failure?.kind || result?.failure?.class || result?.kind || result?.class || null;
}

function isTransient(result) {
  return result && result.ok === false && failureKind(result) === "transient";
}

async function withTimeBoundedRetry(operation, worker) {
  const started = Date.now();
  let delay = 40;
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
    if (elapsed + delay >= TRANSIENT_BUDGET_MS) {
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
    delay = Math.min(delay * 2, 1000);
  }
}

async function founderRead(operation, worker) {
  founderReads += 1;
  const started = Date.now();
  try {
    const result = await withTimeBoundedRetry(operation, worker);
    recordLog({
      operation,
      durationMs: Date.now() - started,
      ok: result?.ok !== false,
      code: result?.failure?.code || result?.code || null,
      packFolder: result?.packFolder || null,
      biomeName: result?.biomeName || result?.name || null,
    });
    return result;
  } finally {
    founderReads -= 1;
  }
}

async function diagnostics(operation, worker) {
  const waitStarted = Date.now();
  while (
    (founderReads > 0 ||
      founderWriteCount() > 0 ||
      founderPreviewCount() > 0 ||
      founderSweepCount() > 0 ||
      founderExperimentCount() > 0 ||
      founderHandoffCount() > 0) &&
    Date.now() - waitStarted < 2000
  ) {
    await sleep(20);
  }
  const started = Date.now();
  const result = await worker();
  recordLog({
    operation,
    durationMs: Date.now() - started,
    yieldedMs: started - waitStarted,
    ok: result?.ok !== false,
    code: result?.failure?.code || result?.code || result?.status || null,
  });
  return result;
}

export async function listVanillaBiomes(minecraftVersion, packFolder) {
  return founderRead("listVanillaBiomes", () => packageListVanillaBiomes(minecraftVersion, packFolder));
}

export async function readVanillaBiome(minecraftVersion, biomeName, packFolder) {
  return founderRead("readVanillaBiome", () =>
    packageReadVanillaBiome(minecraftVersion, biomeName, packFolder),
  );
}

export async function readPackFile(minecraftVersion, packFolder, relativePath) {
  return founderRead("readPackFile", () => packageReadPackFile(minecraftVersion, packFolder, relativePath));
}

export async function inspectPack(minecraftVersion, packFolder, biomeName) {
  return founderRead("inspectPack", () => packageInspectPack(minecraftVersion, packFolder, biomeName));
}

export async function prepareRuntime(options = {}) {
  return founderRead("prepareRuntime", () => packagePrepareRuntime(options));
}

export async function getRuntimeStatus(options = {}) {
  return diagnostics("getRuntimeStatus", () => packageGetRuntimeStatus(options));
}

export async function listWriteHistory(options = {}) {
  return diagnostics("listWriteHistory", () => packageListWriteHistory(options));
}

export async function vanillaCacheStatus(minecraftVersion) {
  return diagnostics("getVanillaCacheStatus", () => getVanillaCacheStatus(minecraftVersion));
}

export async function setupSnapshot({ minecraftVersion, cachePath, storePath } = {}) {
  const defaults = launchDefaults();
  const version = minecraftVersion || defaults.minecraftVersion;
  const cache = cachePath || defaults.cachePath;
  const store = storePath || defaults.storePath;
  const [vanillaCache, runtime, writeHistory] = await Promise.all([
    vanillaCacheStatus(version),
    getRuntimeStatus({ minecraftVersion: version, cachePath: cache }),
    listWriteHistory({ storePath: store }),
  ]);
  return {
    ok: true,
    minecraftVersion: version,
    cachePath: cache,
    storePath: store,
    packFolder: defaults.packFolder,
    vanillaCache,
    runtime,
    writeHistory,
    logs: recentLogs(),
    telemetry: {
      worldgenFiles: getWorldgenFilesTelemetry(),
      worldgenEvents: getWorldgenFilesEvents(),
      appLogs: recentLogs(),
    },
  };
}

export { launchDefaults };
export {
  applyReopenedIdea,
  clearIdeaBench,
  explainBiomePack,
  ideaBenchStatus,
  proposeBiomePack,
  resetIdeaBench,
  writeBiomePack,
} from "./new-idea.js";
export {
  experimentsStatus,
  getBlockVolume,
  getExperiment,
  getPackSnapshotFile,
  listExperiments,
  recoverExperiments,
  reopenExperiment,
  resetExperimentsState,
  startWatchExperiments,
  updateNotes,
  watchExperiments,
} from "./experiments.js";
export {
  handOffToMinecraftLab,
  handoffEvents,
  handoffStatus,
  resetHandoffState,
  stopStartedMinecraftLab,
} from "./handoff.js";
export {
  drawPreviewFrame,
  generateAndPreview,
  inspectPreviewBlock,
  loadFixturePreview,
  previewBlockVolume,
  previewGenerationSnapshot,
  previewRuntimeBadge,
  previewStatus,
  resetPreviewState,
  startPreviewEvents,
} from "./preview.js";
export {
  cancelSweep,
  declareSeeds,
  defaultSeedList,
  previewSeedSweep,
  refreshSweep,
  resetSweepState,
  saveFinishedSweepVolumes,
  saveSeedFailure,
  selectSweepSeed,
  stepSweepSeed,
  sweepGenerationSnapshot,
  sweepSeeds,
  sweepStatus,
  sweepThumbnail,
  waitForSweep,
  loadSavedSweep,
} from "./sweep.js";

export async function saveExperiment(input = {}) {
  const saved = await packageSaveExperiment(input);
  if (saved?.ok === true && saved.saved === true && saved.experimentId) {
    const persisted = await persistSweepAfterExperimentSave({
      ...saved,
      storePath: input.storePath || saved.storePath,
    });
    return { ...saved, sweepPersisted: persisted.persisted === true, sweepPersist: persisted };
  }
  return saved;
}

export async function saveBlockVolume(input = {}) {
  const preview = previewStatus();
  const sweep = sweepStatus();
  const seed = String(input.seed || preview.seed || sweep.selectedSeed || "");
  const sweepRow = (sweep.seeds || []).find((row) => String(row.seed) === seed && row.status === "finished");
  if (input.fromSweep === true || (sweepRow && String(preview.seed) !== seed)) {
    return sweepSaveBlockVolume(input);
  }
  if (sweepRow && input.experimentId && sweep.experimentId === input.experimentId && String(preview.seed) !== seed) {
    return sweepSaveBlockVolume(input);
  }
  return previewSaveBlockVolume(input);
}

export async function exportPreviewPng(input = {}) {
  if (input.seedSweep === true || input.kind === "seed-sweep") {
    return sweepExportPreviewPng(input);
  }
  return previewExportPreviewPng(input);
}
