import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  inspectPack as packageInspectPack,
  expectedVanillaCachePath,
} from "../../../packages/lib/worldgen-files/index.js";
import {
  DEFAULT_REGION,
  MAX_REGION,
  cancelSweep as packageCancelSweep,
  detectGenerationEventGap,
  getBlockGrid as packageGetBlockGrid,
  getGenerationRequest as packageGetGenerationRequest,
  getGenerationSnapshot as packageGetGenerationSnapshot,
  getSweepStatus as packageGetSweepStatus,
  prepareRuntime as packagePrepareRuntime,
  summarizeBlockVolume as packageSummarizeBlockVolume,
  sweepSeeds as packageSweepSeeds,
  readVolumeFile as packageReadVolumeFile,
  writeVolumeFile as packageWriteVolumeFile,
} from "../../../packages/lib/chunk-sampler/index.js";
import {
  declareSeeds as packageDeclareSeeds,
  saveBlockVolume as packageSaveBlockVolume,
  saveSeedFailure as packageSaveSeedFailure,
} from "../../../packages/datastore/experiment-store/index.js";
import { appRoot, launchDefaults } from "./defaults.js";
import { recordLog } from "./logs.js";
import { encodePng, renderPreviewPng } from "./preview-png.js";
import {
  previewBlockVolume,
  previewStatus,
  startPreviewEvents,
} from "./preview.js";
import { workFlags } from "./work-flags.js";

const SAVE_RETRY_START_MS = 40;
const SAVE_RETRY_CAP_MS = 1000;
const GENERATE_WAIT_MS = 180_000;
const DECIMAL_SEED = /^-?\d+$/;
const DEFAULT_SWEEP_COUNT = 8;

const sweep = {
  current: null,
  lastAccept: null,
  lastFailure: null,
  lastCancel: null,
  lastDeclare: null,
  lastSave: null,
  lastPng: null,
  selectedSeed: null,
  inspectCache: null,
  events: [],
  lastEventSequenceNumber: 0,
  eventGap: null,
  generateQueueDepth: 0,
  generateRunning: false,
  saveQueueDepth: 0,
  saveRunning: false,
  founderWork: 0,
};

let generateTail = Promise.resolve();
let saveTail = Promise.resolve();
let watchHandle = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function failureKind(result) {
  return (
    result?.failure?.kind ||
    result?.failure?.class ||
    result?.class ||
    result?.kind ||
    null
  );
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
  packFolder = null,
  seed = null,
  region = null,
  experimentId = null,
  sweepId = null,
  requestId = null,
  path: failurePath = null,
  missingReferences = [],
} = {}) {
  return {
    ok: false,
    class: kind,
    kind,
    code,
    reason: message,
    packFolder,
    seed,
    region,
    experimentId,
    sweepId,
    requestId,
    path: failurePath,
    missingReferences,
    failure: {
      kind,
      class: kind,
      code,
      message,
      packFolder,
      seed,
      region,
      experimentId,
      sweepId,
      requestId,
      path: failurePath,
      missingReferences,
    },
  };
}

function asDecimalSeed(seed, fallback = "42") {
  if (seed == null || seed === "") return fallback;
  if (typeof seed === "bigint") return seed.toString();
  return String(seed).trim();
}

function isDecimalSeed(seed) {
  return typeof seed === "string" && DECIMAL_SEED.test(seed);
}

export function defaultSeedList(startSeed = "42", count = DEFAULT_SWEEP_COUNT) {
  const start = asDecimalSeed(startSeed, "42");
  if (!isDecimalSeed(start)) return null;
  const seeds = [];
  let current = BigInt(start);
  for (let i = 0; i < count; i += 1) {
    seeds.push(current.toString());
    current += 1n;
  }
  return seeds;
}

function parseSeedList(input, startSeed) {
  if (input == null || input === "") return defaultSeedList(startSeed);
  const raw = Array.isArray(input)
    ? input
    : String(input)
        .split(/[,\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
  if (!raw.length) return defaultSeedList(startSeed);
  return raw.map((seed) => asDecimalSeed(seed, ""));
}

function normalizeRegion(region) {
  if (!region || typeof region !== "object") return { ...DEFAULT_REGION };
  const next = {
    originX: Number(region.originX ?? DEFAULT_REGION.originX),
    originY: Number(region.originY ?? DEFAULT_REGION.originY),
    originZ: Number(region.originZ ?? DEFAULT_REGION.originZ),
    sizeX: Number(region.sizeX ?? DEFAULT_REGION.sizeX),
    sizeY: Number(region.sizeY ?? DEFAULT_REGION.sizeY),
    sizeZ: Number(region.sizeZ ?? DEFAULT_REGION.sizeZ),
  };
  if (Object.values(next).some((value) => !Number.isInteger(value))) return null;
  if (next.sizeX <= 0 || next.sizeY <= 0 || next.sizeZ <= 0) return null;
  return next;
}

function regionTooLarge(region) {
  return region.sizeX > MAX_REGION.sizeX || region.sizeY > MAX_REGION.sizeY || region.sizeZ > MAX_REGION.sizeZ;
}

function jsonGrid(grid) {
  return {
    region: { ...grid.region },
    axisOrder: grid.axisOrder || "x-then-z-then-y",
    palette: [...grid.palette],
    indices: Array.from(grid.indices),
  };
}

function headerFor(packFolder) {
  return `generated from pack ${packFolder}`;
}

function sampleBannerFor(volume, extras = {}) {
  const source = volume?.generationSource || extras.generationSource || null;
  const packFolder = String(volume?.packFolder || extras.packFolder || "");
  const fixture =
    extras.sample === true ||
    source === "fixture-pack" ||
    packFolder.includes("fixtures/packs/sample-hills");
  if (!fixture) return null;
  return "SAMPLE";
}

function publicRow(row) {
  return {
    seed: row.seed,
    sequenceNumber: row.sequenceNumber,
    requestId: row.requestId,
    status: row.status,
    missing: row.status === "missing" || row.missing === true,
    volumeId: row.volumeId || null,
    saved: row.saved === true,
    failure: row.failure || null,
    thumbnailReady: Boolean(row.thumbnailPng),
    sampleBanner: row.sampleBanner || null,
  };
}

function missingSequenceNumbers(rows) {
  const missing = [];
  const bySequence = new Map(rows.map((row) => [row.sequenceNumber, row]));
  for (let sequenceNumber = 1; sequenceNumber <= rows.length; sequenceNumber += 1) {
    const row = bySequence.get(sequenceNumber);
    if (!row || row.status === "missing" || row.missing === true) missing.push(sequenceNumber);
  }
  return missing;
}

function sweepComplete(current) {
  if (!current) return false;
  if (missingSequenceNumbers(current.rows).length) return false;
  return current.rows.every((row) =>
    ["finished", "failed", "cancelled"].includes(row.status),
  );
}

export function founderSweepCount() {
  return sweep.founderWork + workFlags.sweepSaveWork;
}

export function sweepInFlight() {
  return workFlags.sweepInFlight > 0;
}

function refreshGenerateState() {
  if (sweep.generateRunning) return "running";
  if (sweep.generateQueueDepth > 0) return "queued";
  return "idle";
}

function refreshSaveState() {
  if (sweep.saveRunning) return "saving";
  if (sweep.saveQueueDepth > 0) return "queued";
  return "idle";
}

function enqueueGenerate(worker) {
  sweep.generateQueueDepth += 1;
  const queued = sweep.generateRunning || sweep.generateQueueDepth > 1 || workFlags.sweepInFlight > 0;
  const run = generateTail.then(async () => {
    sweep.generateRunning = true;
    sweep.founderWork += 1;
    workFlags.sweepFounderWork += 1;
    try {
      return await worker({ queued });
    } finally {
      sweep.founderWork -= 1;
      workFlags.sweepFounderWork = Math.max(0, workFlags.sweepFounderWork - 1);
      sweep.generateRunning = false;
      sweep.generateQueueDepth = Math.max(0, sweep.generateQueueDepth - 1);
    }
  });
  generateTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

function enqueueSave(worker) {
  sweep.saveQueueDepth += 1;
  const queued = sweep.saveRunning || sweep.saveQueueDepth > 1;
  const run = saveTail.then(async () => {
    sweep.saveRunning = true;
    sweep.founderWork += 1;
    workFlags.sweepSaveWork += 1;
    try {
      return await worker({ queued });
    } finally {
      sweep.founderWork -= 1;
      workFlags.sweepSaveWork = Math.max(0, workFlags.sweepSaveWork - 1);
      sweep.saveRunning = false;
      sweep.saveQueueDepth = Math.max(0, sweep.saveQueueDepth - 1);
    }
  });
  saveTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function yieldToFounderWork() {
  const started = Date.now();
  while (
    (sweep.founderWork > 0 || workFlags.sweepSaveWork > 0) &&
    Date.now() - started < 30_000
  ) {
    await sleep(20);
  }
}

async function resolvePackFolder(packFolder, minecraftVersion) {
  const defaults = launchDefaults();
  const requested = packFolder || defaults.previewPackFolder;
  const vanillaCache = expectedVanillaCachePath(minecraftVersion);
  if (
    requested === vanillaCache ||
    requested === defaults.packFolder ||
    requested === `vanilla:${minecraftVersion}`
  ) {
    return `vanilla:${minecraftVersion}`;
  }
  return requested;
}

async function defaultPreviewPackFolder(minecraftVersion) {
  const defaults = launchDefaults();
  try {
    await fs.access(path.join(defaults.workingPackFolder, "pack.mcmeta"));
    return defaults.workingPackFolder;
  } catch {
    return `vanilla:${minecraftVersion}`;
  }
}

async function inspectLoadablePack(minecraftVersion, packFolder, seed, region) {
  if (
    sweep.inspectCache &&
    sweep.inspectCache.packFolder === packFolder &&
    sweep.inspectCache.minecraftVersion === minecraftVersion &&
    sweep.inspectCache.result?.ok === true
  ) {
    return sweep.inspectCache.result;
  }
  const inspection = await packageInspectPack(minecraftVersion, packFolder);
  const missing = [
    ...new Set([
      ...(inspection?.missingReferences || []),
      ...(inspection?.failure?.missingReferences || []),
    ]),
  ];
  if (inspection?.loadable === true && inspection?.completeForGenerator !== false) {
    const result = { ok: true, inspection, packFolder, missingReferences: missing };
    sweep.inspectCache = { packFolder, minecraftVersion, result };
    return result;
  }
  const message = missing.length
    ? `Pack ${packFolder} is unloadable. Missing ids: ${missing.join(", ")}.`
    : inspection?.failure?.message || `Pack ${packFolder} is unloadable.`;
  return namedFailure({
    kind: "permanent",
    code: inspection?.failure?.code || "pack-failed-to-load",
    message,
    packFolder,
    seed,
    region,
    missingReferences: missing,
  });
}

async function retryTransient(operation, worker, budgetMs = 30_000) {
  const started = Date.now();
  let delay = 40;
  let last = null;
  while (true) {
    last = await worker();
    if (!isTransient(last)) return last;
    if (Date.now() - started + delay >= budgetMs) return last;
    recordLog({
      operation,
      outcome: "retry-transient",
      code: last?.failure?.code || last?.code || null,
      backoffMs: delay,
    });
    await sleep(delay);
    delay = Math.min(delay * 2, 1000);
  }
}

async function retryUntilKept(operation, worker) {
  let delay = SAVE_RETRY_START_MS;
  let attempts = 0;
  let last = null;
  while (true) {
    attempts += 1;
    try {
      last = await worker();
    } catch (error) {
      last = {
        ok: false,
        stillHeld: true,
        failure: {
          kind: "transient",
          class: "transient",
          code: "disk-busy",
          message: error.message,
        },
      };
    }
    if (last?.ok === true) return { ...last, retryAttempts: attempts - 1 };
    if (!isTransient(last)) return last;
    sweep.lastSave = {
      ok: false,
      saved: false,
      saving: true,
      stillHeld: last?.stillHeld === true,
      retryAttempts: attempts,
      failure: last?.failure || null,
    };
    recordLog({
      operation,
      retryAttempts: attempts,
      backoffMs: delay,
      outcome: "retry-transient",
      code: last?.failure?.code || last?.code || null,
    });
    await sleep(delay);
    delay = Math.min(delay * 2, SAVE_RETRY_CAP_MS);
  }
}

function shrinkRgba(src, srcW, srcH, destW, destH) {
  const dest = Buffer.alloc(destW * destH * 4);
  for (let y = 0; y < destH; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor((y * srcH) / destH));
    for (let x = 0; x < destW; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor((x * srcW) / destW));
      const from = (sy * srcW + sx) * 4;
      const to = (y * destW + x) * 4;
      dest[to] = src[from];
      dest[to + 1] = src[from + 1];
      dest[to + 2] = src[from + 2];
      dest[to + 3] = src[from + 3];
    }
  }
  return dest;
}

function fillRect(rgba, width, height, x, y, w, h, color) {
  for (let py = y; py < y + h; py += 1) {
    for (let px = x; px < x + w; px += 1) {
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const offset = (py * width + px) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = color[3];
    }
  }
}

async function buildThumbnail(grid) {
  await yieldToFounderWork();
  workFlags.thumbnailWork += 1;
  try {
    const rendered = renderPreviewPng(grid, { surfaceOnly: true });
    const thumbW = 160;
    const thumbH = 100;
    const rgba = shrinkRgba(rendered.rgba, rendered.width, rendered.height, thumbW, thumbH);
    return {
      png: encodePng(thumbW, thumbH, rgba),
      width: thumbW,
      height: thumbH,
      rgba,
    };
  } finally {
    workFlags.thumbnailWork = Math.max(0, workFlags.thumbnailWork - 1);
  }
}

async function adoptFinishedVolume(row, volume) {
  const grid = await packageGetBlockGrid(volume);
  if (grid.ok === false) return grid;
  const summary = await packageSummarizeBlockVolume(volume);
  const sampleBanner = sampleBannerFor(volume, { packFolder: volume.packFolder });
  row.volume = volume;
  row.grid = jsonGrid(grid);
  row.summary = summary.ok === false ? null : summary;
  row.sampleBanner = sampleBanner;
  row.status = "finished";
  row.missing = false;
  row.payload = {
    packFolder: volume.packFolder,
    packContentHash: volume.packContentHash || null,
    minecraftVersion: volume.minecraftVersion,
    seed: String(volume.seed),
    region: { ...volume.region },
    generationDepth: volume.generationDepth,
    generationTimeMs: volume.generationTimeMs ?? 0,
    generationSource: volume.generationSource || null,
    requestId: row.requestId,
    sequenceNumber: row.sequenceNumber,
    sampleBanner,
    header: `generated from pack ${volume.packFolder} seed ${String(volume.seed)}`,
    summary: row.summary,
    grid: row.grid,
    usedBulkGrid: true,
    axisOrder: grid.axisOrder || "x-then-z-then-y",
  };
  const thumb = await buildThumbnail(row.grid);
  row.thumbnailPng = thumb.png;
  row.thumbnailRgba = thumb.rgba;
  row.thumbnailWidth = thumb.width;
  row.thumbnailHeight = thumb.height;
  if (row.requestId) {
    await packageGetGenerationRequest(row.requestId).catch(() => {});
  }
  return { ok: true };
}

function currentStartSeed(input = {}) {
  if (input.startSeed) return asDecimalSeed(input.startSeed);
  if (input.seed) return asDecimalSeed(input.seed);
  const preview = previewStatus();
  if (preview.seed) return asDecimalSeed(preview.seed);
  return launchDefaults().previewSeed || "42";
}

export function sweepStatus() {
  const current = sweep.current;
  const rows = current?.rows || [];
  const missing = current ? missingSequenceNumbers(rows) : [];
  const selected =
    rows.find((row) => row.seed === sweep.selectedSeed) ||
    rows.find((row) => row.status === "finished") ||
    null;
  return {
    ok: true,
    sweepId: current?.sweepId || null,
    status: current?.status || "idle",
    packFolder: current?.packFolder || null,
    header: current ? headerFor(current.packFolder) : "generated from pack …",
    region: current?.region || { ...DEFAULT_REGION },
    generationDepth: current?.generationDepth || "blocks",
    seedList: current?.seedList || defaultSeedList(currentStartSeed()),
    seeds: rows.map(publicRow),
    missingSequenceNumbers: missing,
    complete: current ? sweepComplete(current) : false,
    selectedSeed: selected?.seed || sweep.selectedSeed || null,
    selectedVolume: selected?.payload || null,
    experimentId: current?.experimentId || null,
    generateQueueDepth: sweep.generateQueueDepth,
    generateState: refreshGenerateState(),
    saveQueueDepth: sweep.saveQueueDepth,
    saveState: refreshSaveState(),
    lastFailure: sweep.lastFailure,
    lastAccept: sweep.lastAccept,
    lastCancel: sweep.lastCancel,
    lastDeclare: sweep.lastDeclare,
    lastSave: sweep.lastSave,
    lastPng: sweep.lastPng,
    events: sweep.events.slice(-40),
    eventGap: sweep.eventGap,
    sampleBanner: selected?.sampleBanner || current?.sampleBanner || null,
    reopened: current?.reopened === true,
    regenerated: current?.reopened === true ? false : current?.status === "finished",
  };
}

async function refreshSweepRows(current) {
  if (current?.reopened === true) return sweepStatus();
  if (!current?.sweepId) return sweepStatus();
  const status = await packageGetSweepStatus(current.sweepId);
  if (status.ok === false) {
    for (const row of current.rows) {
      if (!["finished", "failed", "cancelled"].includes(row.status)) {
        row.status = "missing";
        row.missing = true;
      }
    }
    return sweepStatus();
  }
  const bySequence = new Map((status.seeds || []).map((row) => [row.sequenceNumber, row]));
  for (const row of current.rows) {
    const remote = bySequence.get(row.sequenceNumber);
    if (!remote || remote.missing) {
      row.status = "missing";
      row.missing = true;
      continue;
    }
    row.missing = false;
    row.requestId = remote.requestId || row.requestId;
    if (remote.status === "queued" || remote.status === "running") {
      row.status = remote.status;
      continue;
    }
    if (remote.status === "cancelled") {
      row.status = "cancelled";
      continue;
    }
    if (remote.status === "failed") {
      const record = await packageGetGenerationRequest(row.requestId);
      const failure = record.failure || record;
      row.status = "failed";
      row.failure = namedFailure({
        kind: failure?.class || failure?.kind || "permanent",
        code: failure?.code || "generation-failed",
        message: `Generation failed for pack ${current.packFolder}, seed ${row.seed}, region origin ${current.region.originX},${current.region.originY},${current.region.originZ} size ${current.region.sizeX}x${current.region.sizeY}x${current.region.sizeZ}. ${failure?.reason || failure?.message || ""}`.trim(),
        packFolder: current.packFolder,
        seed: row.seed,
        region: current.region,
        experimentId: current.experimentId,
        sweepId: current.sweepId,
        requestId: row.requestId,
      });
      if (current.experimentId && !row.saved && !row.saveFailed) {
        const saved = await saveSeedFailure({
          storePath: current.storePath,
          experimentId: current.experimentId,
          seed: row.seed,
          reason: row.failure.failure.message,
          packFolder: current.packFolder,
          region: current.region,
        });
        if (saved.ok === false && !isTransient(saved)) row.saveFailed = saved;
      }
      continue;
    }
    if (remote.status === "finished") {
      if (!row.volume) {
        const record = await packageGetGenerationRequest(row.requestId);
        if (record.ok === false || !record.volume) {
          row.status = "missing";
          row.missing = true;
          continue;
        }
        const adopted = await adoptFinishedVolume(row, record.volume);
        if (adopted.ok === false) {
          row.status = "missing";
          row.missing = true;
          continue;
        }
        if (!sweep.selectedSeed) sweep.selectedSeed = row.seed;
      } else {
        row.status = "finished";
      }
      if (current.experimentId && row.volume && !row.saved && !row.saveFailed) {
        const saved = await saveBlockVolume({
          storePath: current.storePath,
          experimentId: current.experimentId,
          seed: row.seed,
        });
        if (saved.ok === false && !isTransient(saved)) row.saveFailed = saved;
      }
    }
  }
  if (sweepComplete(current) || current.cancelled) {
    current.status = current.cancelled ? "cancelled" : "finished";
    if (current.inFlight) {
      current.inFlight = false;
      workFlags.sweepInFlight = Math.max(0, workFlags.sweepInFlight - 1);
    }
    current.watching = false;
  }
  return sweepStatus();
}

function startWatch(current) {
  current.watching = true;
  if (!current.inFlight) {
    current.inFlight = true;
    workFlags.sweepInFlight += 1;
  }
  if (watchHandle) return;
  watchHandle = (async () => {
    try {
      while (sweep.current?.watching) {
        const active = sweep.current;
        await refreshSweepRows(active);
        if (!active.watching) {
          if (sweep.current && sweep.current !== active) continue;
          break;
        }
        await sleep(120);
      }
    } catch (error) {
      recordLog({ operation: "sweepWatch", ok: false, message: error?.message || "sweep watch stopped" });
    } finally {
      watchHandle = null;
      if (sweep.current?.watching) startWatch(sweep.current);
    }
  })();
}

export async function waitForSweep(options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : GENERATE_WAIT_MS;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const current = sweep.current;
    if (!current) {
      return namedFailure({ code: "no-sweep", message: "No Seed Sweep is running." });
    }
    if (current.reopened === true) return sweepStatus();
    await refreshSweepRows(current);
    const status = sweepStatus();
    if (status.complete || current.cancelled) return status;
    await sleep(120);
  }
  return namedFailure({
    kind: "transient",
    code: "sweep-timeout",
    message: `Timed out waiting for Seed Sweep ${sweep.current?.sweepId || ""}.`.trim(),
    sweepId: sweep.current?.sweepId || null,
    packFolder: sweep.current?.packFolder || null,
  });
}

export async function declareSeeds(input = {}) {
  const defaults = launchDefaults();
  const storePath = input.storePath || defaults.storePath;
  const experimentId = input.experimentId;
  const seedList = parseSeedList(input.seedList, currentStartSeed(input));
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: "declareSeeds requires a saved Experiment id.",
    });
  }
  if (!seedList || seedList.some((seed) => !isDecimalSeed(seed))) {
    return namedFailure({
      code: "invalid-seed",
      message: "Every sweep seed must be a decimal string.",
      experimentId,
    });
  }
  return enqueueSave(async ({ queued }) => {
    const kept = await retryUntilKept("declareSeeds", () =>
      packageDeclareSeeds({
        storePath,
        experimentId,
        seedList,
        idempotencyKey: input.idempotencyKey || `declare-${experimentId}-${seedList.join("-")}-${randomUUID()}`,
      }),
    );
    if (kept?.ok === true) {
      const result = {
        ok: true,
        queued,
        saved: true,
        experimentId,
        seedList,
        seedTable: kept.seedTable,
        sequenceNumber: kept.sequenceNumber,
      };
      sweep.lastDeclare = result;
      recordLog({ operation: "declareSeeds", ok: true, experimentId, seedCount: seedList.length });
      return result;
    }
    const failed = namedFailure({
      kind: "permanent",
      code: kept?.failure?.code || kept?.code || "declare-failed",
      message: `Permanent declareSeeds failure for Experiment ${experimentId}. ${kept?.failure?.message || kept?.reason || ""}`.trim(),
      experimentId,
    });
    sweep.lastDeclare = failed;
    sweep.lastFailure = failed;
    return failed;
  });
}

export async function saveSeedFailure(input = {}) {
  const defaults = launchDefaults();
  const storePath = input.storePath || defaults.storePath;
  const experimentId = input.experimentId;
  const seed = asDecimalSeed(input.seed, "");
  const current = sweep.current;
  const packFolder = input.packFolder || current?.packFolder || null;
  const region = input.region || current?.region || null;
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: "saveSeedFailure requires a saved Experiment id.",
      seed,
      packFolder,
      region,
    });
  }
  if (!isDecimalSeed(seed)) {
    return namedFailure({
      code: "invalid-seed",
      message: `Seed must be a decimal string. Received ${String(input.seed)}.`,
      experimentId,
    });
  }
  const reason =
    input.reason ||
    `pack ${packFolder || "unknown"}, seed ${seed}, region origin ${region?.originX},${region?.originY},${region?.originZ} size ${region?.sizeX}x${region?.sizeY}x${region?.sizeZ}`;
  return enqueueSave(async ({ queued }) => {
    const kept = await retryUntilKept("saveSeedFailure", () =>
      packageSaveSeedFailure({
        storePath,
        experimentId,
        seed,
        reason,
        idempotencyKey: input.idempotencyKey || `fail-${experimentId}-${seed}`,
      }),
    );
    if (kept?.ok === true) {
      const row = current?.rows.find((item) => item.seed === seed);
      if (row) {
        row.saved = true;
        row.savedFailure = true;
      }
      const result = {
        ok: true,
        queued,
        saved: true,
        experimentId,
        seed,
        packFolder,
        region,
        sequenceNumber: kept.sequenceNumber,
        seedRow: kept.seedRow,
      };
      sweep.lastSave = result;
      recordLog({ operation: "saveSeedFailure", ok: true, experimentId, seed });
      return result;
    }
    const failed = namedFailure({
      kind: "permanent",
      code: kept?.failure?.code || kept?.code || "save-failed",
      message: `Permanent seed-failure save for Experiment ${experimentId}, pack ${packFolder}, seed ${seed}. ${kept?.failure?.message || kept?.reason || ""}`.trim(),
      experimentId,
      seed,
      packFolder,
      region,
    });
    sweep.lastSave = { ...failed, saved: false, saving: false };
    return failed;
  });
}

export async function saveBlockVolume(input = {}) {
  const defaults = launchDefaults();
  const storePath = input.storePath || defaults.storePath;
  const experimentId = input.experimentId;
  const current = sweep.current;
  const seed = asDecimalSeed(input.seed || sweep.selectedSeed || current?.rows.find((row) => row.status === "finished")?.seed, "");
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: "Save volume requires a saved Experiment id.",
      seed,
      packFolder: current?.packFolder || null,
    });
  }
  if (!isDecimalSeed(seed)) {
    return namedFailure({
      code: "invalid-seed",
      message: `Seed must be a decimal string. Received ${String(input.seed)}.`,
      experimentId,
    });
  }
  const row = current?.rows.find((item) => item.seed === seed);
  if (!row?.volume) {
    return namedFailure({
      code: "no-sweep-volume",
      message: `No finished Block Volume is available for seed ${seed}. The missing seed stays missing.`,
      experimentId,
      seed,
      packFolder: current?.packFolder || null,
      region: current?.region || null,
    });
  }

  return enqueueSave(async ({ queued }) => {
    sweep.lastSave = {
      ok: false,
      saved: false,
      saving: true,
      queued,
      volumeId: null,
      experimentId,
      seed,
    };
    const volumeDir = input.volumeDir || path.join(appRoot(), ".local", "volumes");
    const volumePath =
      input.volumeFilePath ||
      input.volumePath ||
      path.join(volumeDir, `${experimentId}-sweep-seed-${seed}-${Date.now()}.chunkvol`);
    const written = await packageWriteVolumeFile(row.volume, volumePath);
    if (written.ok === false) {
      const failed = namedFailure({
        kind: written.class || "permanent",
        code: written.code || "cannot-write-volume",
        message: written.reason || `Cannot write volume file ${volumePath}.`,
        path: volumePath,
        experimentId,
        seed,
        packFolder: current.packFolder,
        region: current.region,
      });
      sweep.lastSave = { ...failed, saved: false, saving: false, volumeId: null };
      return failed;
    }

    const kept = await retryUntilKept("saveBlockVolume", () =>
      packageSaveBlockVolume({
        storePath,
        experimentId,
        seed,
        idempotencyKey: input.idempotencyKey || `sweep-vol-${experimentId}-${seed}`,
        volumeRecord: {
          volumeFilePath: written.volumePath || volumePath,
          packSnapshotPath: input.packSnapshotPath,
          sequenceNumber: row.sequenceNumber,
        },
      }),
    );
    if (kept?.ok === true && kept.volumeId) {
      row.saved = true;
      row.volumeId = kept.volumeId;
      const result = {
        ok: true,
        queued,
        saved: true,
        saving: false,
        volumeId: kept.volumeId,
        sequenceNumber: kept.sequenceNumber,
        experimentId,
        seed,
        volumeFilePath: written.volumePath || volumePath,
        retryAttempts: kept.retryAttempts || 0,
      };
      sweep.lastSave = result;
      recordLog({
        operation: "saveBlockVolume",
        ok: true,
        experimentId,
        seed,
        volumeId: kept.volumeId,
      });
      return result;
    }
    const failed = namedFailure({
      kind: "permanent",
      code: kept?.failure?.code || kept?.code || "save-failed",
      message: `Permanent volume save failure for Experiment ${experimentId}, seed ${seed}. ${kept?.failure?.message || kept?.reason || ""}`.trim(),
      experimentId,
      seed,
      packFolder: current.packFolder,
      region: current.region,
      path: volumePath,
    });
    sweep.lastSave = { ...failed, saved: false, saving: false, volumeId: null };
    return failed;
  });
}

export async function saveFinishedSweepVolumes(input = {}) {
  const current = sweep.current;
  if (!current) {
    return namedFailure({ code: "no-sweep", message: "No Seed Sweep is on screen." });
  }
  const experimentId = input.experimentId || current.experimentId;
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: "Save finished volumes requires a saved Experiment id.",
    });
  }
  const saved = [];
  for (const row of current.rows) {
    if (row.status === "finished" && row.volume && !row.saved) {
      const result = await saveBlockVolume({
        ...input,
        experimentId,
        seed: row.seed,
      });
      saved.push(result);
    }
    if (row.status === "failed" && !row.saved) {
      const result = await saveSeedFailure({
        ...input,
        experimentId,
        seed: row.seed,
        reason: row.failure?.failure?.message,
        packFolder: current.packFolder,
        region: current.region,
      });
      saved.push(result);
    }
  }
  return { ok: saved.every((item) => item.ok !== false), saved, seeds: sweepStatus().seeds };
}

export async function persistSweepAfterExperimentSave(saved) {
  const current = sweep.current;
  if (!current || !saved?.experimentId) return { ok: true, persisted: false };
  current.experimentId = saved.experimentId;
  current.storePath = saved.storePath || current.storePath || launchDefaults().storePath;
  const declared = await declareSeeds({
    storePath: current.storePath,
    experimentId: current.experimentId,
    seedList: current.seedList,
    idempotencyKey: `declare-after-save-${current.experimentId}-${current.sweepId}`,
  });
  const stored = await saveFinishedSweepVolumes({
    storePath: current.storePath,
    experimentId: current.experimentId,
  });
  return { ok: declared.ok !== false && stored.ok !== false, declared, stored, persisted: true };
}

export async function sweepSeeds(input = {}) {
  await startPreviewEvents();
  const defaults = launchDefaults();
  const minecraftVersion = input.minecraftVersion || defaults.minecraftVersion;
  const generationDepth = input.generationDepth || "blocks";
  const region = normalizeRegion(input.region);
  const cachePath = input.cachePath || defaults.cachePath;
  const packFolder = await resolvePackFolder(
    input.packFolder || (await defaultPreviewPackFolder(minecraftVersion)),
    minecraftVersion,
  );
  const startSeed = currentStartSeed(input);
  const seedList = parseSeedList(input.seedList, startSeed);

  if (!seedList || seedList.some((seed) => !isDecimalSeed(seed))) {
    return namedFailure({
      code: "invalid-seed",
      message: `Every sweep seed must be a decimal string. Received ${JSON.stringify(input.seedList ?? startSeed)}.`,
      packFolder,
      seed: String(seedList?.find((seed) => !isDecimalSeed(seed)) || startSeed),
      region,
    });
  }
  if (!region) {
    return namedFailure({
      code: "region-invalid",
      message: "Region must include integer origin and size fields.",
      packFolder,
      seed: seedList[0],
    });
  }
  if (regionTooLarge(region)) {
    return namedFailure({
      code: "region-too-large",
      message: `Region ${region.sizeX}x${region.sizeY}x${region.sizeZ} is larger than the first-version maximum 64x128x64.`,
      packFolder,
      seed: seedList[0],
      region,
    });
  }

  return enqueueGenerate(async ({ queued }) => {
    const inspected = await inspectLoadablePack(minecraftVersion, packFolder, seedList[0], region);
    if (inspected.ok === false) {
      sweep.lastFailure = inspected;
      sweep.lastAccept = { ...inspected, queued };
      recordLog({
        operation: "sweepSeeds",
        ok: false,
        code: inspected.failure.code,
        packFolder,
      });
      return { ...inspected, queued, seedsGenerated: false };
    }

    await packagePrepareRuntime({
      minecraftVersion,
      cachePath,
      jdkPath: input.jdkPath,
      downloadMissingGameFiles: false,
    });

    const accepted = await retryTransient("sweepSeeds", () =>
      packageSweepSeeds({
        minecraftVersion,
        cachePath,
        packFolder,
        seedList,
        region,
        generationDepth,
        idempotencyKey: input.idempotencyKey,
        waitTimeoutMs: input.waitTimeoutMs,
        generateTimeoutMs: input.generateTimeoutMs,
        jdkPath: input.jdkPath,
      }),
    );
    if (accepted?.ok !== true || !accepted.sweepId) {
      const failed = namedFailure({
        kind: accepted?.class || "permanent",
        code: accepted?.code || "sweep-failed",
        message:
          accepted?.reason ||
          `Sweep failed for pack ${packFolder}, seeds ${seedList.join(", ")}, region ${region.sizeX}x${region.sizeY}x${region.sizeZ}.`,
        packFolder,
        seed: seedList[0],
        region,
      });
      sweep.lastFailure = failed;
      sweep.lastAccept = { ...failed, queued };
      return { ...failed, queued, seedsGenerated: false };
    }

    const current = {
      sweepId: accepted.sweepId,
      status: accepted.status,
      packFolder,
      region,
      generationDepth,
      minecraftVersion,
      cachePath,
      seedList,
      experimentId: input.experimentId || null,
      storePath: input.storePath || defaults.storePath,
      cancelled: false,
      watching: false,
      inFlight: false,
      sampleBanner: packFolder.includes("fixtures/packs/sample-hills") ? "SAMPLE" : null,
      rows: accepted.seeds.map((row) => ({
        seed: String(row.seed),
        sequenceNumber: row.sequenceNumber,
        requestId: row.requestId,
        status: accepted.status === "queued" || queued ? "queued" : "queued",
        missing: false,
        volume: null,
        payload: null,
        saved: false,
        failure: null,
        thumbnailPng: null,
      })),
    };
    sweep.current = current;
    sweep.selectedSeed = current.rows[0]?.seed || null;
    sweep.lastFailure = null;

    if (current.experimentId) {
      await declareSeeds({
        storePath: current.storePath,
        experimentId: current.experimentId,
        seedList,
        idempotencyKey: input.declareKey || `declare-${current.experimentId}-${accepted.sweepId}`,
      });
    }

    startWatch(current);
    const result = {
      ok: true,
      queued: queued || accepted.status === "queued",
      sweepId: accepted.sweepId,
      status: accepted.status,
      packFolder,
      region,
      seeds: accepted.seeds.map((row) => ({
        seed: String(row.seed),
        sequenceNumber: row.sequenceNumber,
        requestId: row.requestId,
      })),
      seedList,
      experimentId: current.experimentId,
    };
    sweep.lastAccept = result;
    recordLog({
      operation: "sweepSeeds",
      ok: true,
      sweepId: accepted.sweepId,
      packFolder,
      seedCount: seedList.length,
    });
    if (input.wait === true) {
      const finished = await waitForSweep({ timeoutMs: input.timeoutMs });
      return { ...result, ...finished, accepted: result };
    }
    return result;
  });
}

export async function previewSeedSweep(input = {}) {
  await yieldToFounderWork();
  const current = sweep.current;
  if (input.volumes || input.records) {
    return {
      ok: true,
      seeds: input.volumes || input.records,
      thumbnails: [],
    };
  }
  if (!current) {
    return namedFailure({
      code: "no-sweep",
      message: "No Seed Sweep is available to preview.",
    });
  }
  await refreshSweepRows(current);
  const selected =
    current.rows.find((row) => row.seed === (input.seed || sweep.selectedSeed) && row.status === "finished") ||
    current.rows.find((row) => row.status === "finished");
  if (selected?.volume) {
    sweep.selectedSeed = selected.seed;
    await previewBlockVolume({ volume: selected.volume, sample: selected.sampleBanner === "SAMPLE" });
  }
  const status = sweepStatus();
  return {
    ok: true,
    ...status,
    thumbnails: current.rows.map((row) => ({
      seed: row.seed,
      sequenceNumber: row.sequenceNumber,
      status: row.status,
      thumbnailReady: Boolean(row.thumbnailPng),
    })),
    currentVolume: selected?.payload || null,
  };
}

export async function selectSweepSeed(input = {}) {
  const current = sweep.current;
  if (!current) {
    return namedFailure({ code: "no-sweep", message: "No Seed Sweep is on screen." });
  }
  await refreshSweepRows(current);
  const seed = asDecimalSeed(input.seed, "");
  const row = current.rows.find((item) => item.seed === seed);
  if (!row) {
    return namedFailure({
      code: "unknown-seed",
      message: `Seed ${seed} is not on this Seed Sweep.`,
      seed,
      packFolder: current.packFolder,
    });
  }
  if (row.status !== "finished" || !row.volume) {
    return namedFailure({
      code: "seed-not-finished",
      message: `Seed ${seed} sequence ${row.sequenceNumber} is ${row.status}. Preview is redrawn only for a finished volume.`,
      seed,
      packFolder: current.packFolder,
      region: current.region,
    });
  }
  sweep.selectedSeed = seed;
  const drawn = await previewBlockVolume({
    volume: row.volume,
    sample: row.sampleBanner === "SAMPLE",
  });
  if (drawn.ok === false) return drawn;
  return {
    ok: true,
    seed,
    sequenceNumber: row.sequenceNumber,
    ...drawn,
    sweep: sweepStatus(),
  };
}

export async function stepSweepSeed(direction = 1) {
  const current = sweep.current;
  if (!current) {
    return namedFailure({ code: "no-sweep", message: "No Seed Sweep is on screen." });
  }
  const finished = current.rows.filter((row) => row.status === "finished");
  if (!finished.length) {
    return namedFailure({
      code: "no-finished-seed",
      message: "No finished seed is available to flip through.",
      packFolder: current.packFolder,
    });
  }
  const index = Math.max(
    0,
    finished.findIndex((row) => row.seed === sweep.selectedSeed),
  );
  const next = finished[(index + direction + finished.length) % finished.length];
  return selectSweepSeed({ seed: next.seed });
}

export async function cancelSweep(input = {}) {
  const id = input.sweepId || input.requestId || input.id || sweep.current?.sweepId;
  if (!id) {
    const failed = namedFailure({
      code: "unknown-request",
      message: "Unknown sweep id. No Seed Sweep is running.",
    });
    sweep.lastCancel = failed;
    return failed;
  }
  const cancelled = await packageCancelSweep(id);
  if (cancelled.ok === false) {
    const failed = namedFailure({
      kind: cancelled.class || "permanent",
      code: cancelled.code || "unknown-request",
      message: cancelled.reason || `Unknown generation sweep ${id}.`,
      sweepId: id,
      requestId: id,
    });
    sweep.lastCancel = failed;
    sweep.lastFailure = failed;
    return failed;
  }
  const current = sweep.current;
  if (current && (current.sweepId === id || current.rows.some((row) => row.requestId === id))) {
    current.cancelled = true;
    await refreshSweepRows(current);
    for (const row of current.rows) {
      const cancelledRow = (cancelled.cancelledSeeds || []).find(
        (item) => item.seed === row.seed || item.requestId === row.requestId,
      );
      if (cancelledRow && row.status !== "finished" && row.status !== "failed") {
        row.status = "cancelled";
      }
    }
    current.status = "cancelled";
  }
  const result = {
    ok: true,
    sweepId: cancelled.sweepId || id,
    status: "cancelled",
    finishedSeeds: cancelled.finishedSeeds || [],
    cancelledSeeds: cancelled.cancelledSeeds || [],
    seeds: sweep.current?.rows.map(publicRow) || [],
  };
  sweep.lastCancel = result;
  recordLog({ operation: "cancelSweep", ok: true, sweepId: result.sweepId });
  return result;
}

export function sweepThumbnail(seed) {
  const current = sweep.current;
  const row = current?.rows.find((item) => item.seed === String(seed));
  if (!row?.thumbnailPng) return null;
  return row.thumbnailPng;
}

export async function exportPreviewPng(input = {}) {
  await yieldToFounderWork();
  const current = sweep.current;
  if (!current) {
    return namedFailure({
      code: "no-sweep",
      message: "No Seed Sweep is available to export.",
    });
  }
  await refreshSweepRows(current);
  const defaultsFolder = path.join(appRoot(), ".local", "exports");
  const pngPath =
    input.pngPath ||
    input.path ||
    path.join(defaultsFolder, `seed-sweep-${current.sweepId}-${Date.now()}.png`);
  const resolved = path.resolve(pngPath);
  try {
    const cols = Math.min(4, Math.max(1, current.rows.length));
    const rows = Math.ceil(current.rows.length / cols);
    const cellW = 168;
    const cellH = 124;
    const width = cols * cellW + 16;
    const height = rows * cellH + 16;
    const rgba = Buffer.alloc(width * height * 4);
    fillRect(rgba, width, height, 0, 0, width, height, [244, 241, 234, 255]);
    current.rows.forEach((row, index) => {
      const col = index % cols;
      const gridRow = Math.floor(index / cols);
      const x = 8 + col * cellW;
      const y = 8 + gridRow * cellH;
      if (row.thumbnailRgba) {
        for (let py = 0; py < row.thumbnailHeight; py += 1) {
          for (let px = 0; px < row.thumbnailWidth; px += 1) {
            const from = (py * row.thumbnailWidth + px) * 4;
            const to = ((y + py) * width + (x + px)) * 4;
            rgba[to] = row.thumbnailRgba[from];
            rgba[to + 1] = row.thumbnailRgba[from + 1];
            rgba[to + 2] = row.thumbnailRgba[from + 2];
            rgba[to + 3] = row.thumbnailRgba[from + 3];
          }
        }
      } else {
        const gap = row.status === "missing" || row.missing;
        fillRect(
          rgba,
          width,
          height,
          x,
          y,
          160,
          100,
          gap ? [232, 196, 196, 255] : [220, 220, 220, 255],
        );
      }
      fillRect(rgba, width, height, x, y + 102, 160, 14, [36, 49, 44, 255]);
    });
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    const temp = `${resolved}.partial-${process.pid}-${Date.now()}`;
    await fs.writeFile(temp, encodePng(width, height, rgba));
    await fs.rename(temp, resolved);
    const result = {
      ok: true,
      pngPath: resolved,
      path: resolved,
      sweepId: current.sweepId,
      packFolder: current.packFolder,
      seeds: current.rows.map(publicRow),
      summary: {
        sweepId: current.sweepId,
        packFolder: current.packFolder,
        seedList: current.seedList,
        missingSequenceNumbers: missingSequenceNumbers(current.rows),
        complete: sweepComplete(current),
      },
    };
    sweep.lastPng = result;
    sweep.events.push({
      type: "preview-png-written",
      path: resolved,
      sweepId: current.sweepId,
    });
    recordLog({ operation: "exportPreviewPng", ok: true, path: resolved, sweepId: current.sweepId });
    return result;
  } catch (error) {
    const failed = namedFailure({
      code: "png-write-failed",
      message: `PNG write failed for path ${resolved}. ${error.message}`,
      path: resolved,
      packFolder: current.packFolder,
      sweepId: current.sweepId,
    });
    sweep.lastPng = failed;
    sweep.lastFailure = failed;
    return { ...failed, sweepAvailable: true };
  }
}

export async function sweepGenerationSnapshot() {
  const snapshot = await packageGetGenerationSnapshot();
  const gap = detectGenerationEventGap();
  return { ...snapshot, eventGap: sweep.eventGap || (gap.gap ? gap : null), sweep: sweepStatus() };
}

export async function loadSavedSweep(input = {}) {
  const seedTable = Array.isArray(input.seedTable) ? input.seedTable : [];
  const packFolder = input.packFolder || launchDefaults().workingPackFolder;
  const rows = [];
  for (let index = 0; index < seedTable.length; index += 1) {
    const saved = seedTable[index] || {};
    const seed = String(saved.seed ?? "");
    const sequenceNumber = saved.sequenceNumber || index + 1;
    const row = {
      seed,
      sequenceNumber,
      requestId: null,
      status: saved.status === "finished" || saved.status === "failed" ? saved.status : "missing",
      missing: saved.status !== "finished" && saved.status !== "failed",
      volume: null,
      payload: null,
      saved: saved.status === "finished" || saved.status === "failed",
      volumeId: saved.volumeId || null,
      failure: saved.failureReason
        ? namedFailure({
            code: "seed-failed",
            message: saved.failureReason,
            packFolder,
            seed,
            experimentId: input.experimentId || null,
          })
        : null,
      thumbnailPng: null,
    };
    if (saved.status === "finished" && saved.volumeId && typeof input.getVolume === "function") {
      const located = await input.getVolume(saved.volumeId);
      if (located?.ok === true) {
        let volume = located.volume || null;
        if (!volume && located.volumeLocation) {
          const read = await packageReadVolumeFile(located.volumeLocation);
          if (read?.ok !== false) volume = read.volume || read;
        }
        if (volume) {
          const adopted = await adoptFinishedVolume(row, volume);
          if (adopted.ok === false) {
            row.status = "missing";
            row.missing = true;
          } else {
            row.saved = true;
            row.volumeId = saved.volumeId;
          }
        } else {
          row.status = "missing";
          row.missing = true;
        }
      } else {
        row.status = "missing";
        row.missing = true;
      }
    }
    rows.push(row);
  }
  if (sweep.current) {
    sweep.current.watching = false;
    if (sweep.current.inFlight) {
      sweep.current.inFlight = false;
      workFlags.sweepInFlight = Math.max(0, workFlags.sweepInFlight - 1);
    }
  }
  const current = {
    sweepId: input.experimentId ? `reopened-${input.experimentId}` : "reopened",
    status: "reopened",
    packFolder,
    region: { ...DEFAULT_REGION },
    generationDepth: "blocks",
    minecraftVersion: input.minecraftVersion || launchDefaults().minecraftVersion,
    cachePath: launchDefaults().cachePath,
    seedList: rows.map((row) => row.seed),
    experimentId: input.experimentId || null,
    storePath: input.storePath || launchDefaults().storePath,
    cancelled: false,
    watching: false,
    inFlight: false,
    reopened: true,
    sampleBanner: packFolder.includes("fixtures/packs/sample-hills") ? "SAMPLE" : null,
    rows,
  };
  sweep.current = current;
  const firstFinished = rows.find((row) => row.status === "finished");
  sweep.selectedSeed = firstFinished?.seed || rows[0]?.seed || null;
  if (firstFinished?.volume) {
    await previewBlockVolume({
      volume: firstFinished.volume,
      sample: firstFinished.sampleBanner === "SAMPLE",
      reopened: true,
      experimentId: input.experimentId,
      volumeId: firstFinished.volumeId,
    });
  }
  recordLog({
    operation: "loadSavedSweep",
    ok: true,
    experimentId: input.experimentId || null,
    seedCount: rows.length,
    regenerated: false,
  });
  return {
    ok: true,
    reopened: true,
    regenerated: false,
    ...sweepStatus(),
  };
}

export async function refreshSweep() {
  if (!sweep.current) return sweepStatus();
  return refreshSweepRows(sweep.current);
}

export function resetSweepState() {
  if (sweep.current) {
    sweep.current.watching = false;
    if (sweep.current.inFlight) {
      sweep.current.inFlight = false;
      workFlags.sweepInFlight = Math.max(0, workFlags.sweepInFlight - 1);
    }
  }
  sweep.current = null;
  sweep.lastAccept = null;
  sweep.lastFailure = null;
  sweep.lastCancel = null;
  sweep.lastDeclare = null;
  sweep.lastSave = null;
  sweep.lastPng = null;
  sweep.selectedSeed = null;
  sweep.inspectCache = null;
  sweep.events = [];
  sweep.eventGap = null;
  sweep.generateQueueDepth = 0;
  sweep.generateRunning = false;
  sweep.saveQueueDepth = 0;
  sweep.saveRunning = false;
  workFlags.sweepInFlight = 0;
  workFlags.sweepFounderWork = 0;
  workFlags.sweepSaveWork = 0;
}

export { DEFAULT_REGION };
