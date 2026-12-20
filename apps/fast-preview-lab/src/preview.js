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
  detectGenerationEventGap,
  fixturePackPath,
  fixtureVolumePath,
  generateBlockVolume as packageGenerateBlockVolume,
  generationEvents as packageGenerationEvents,
  getBlockGrid as packageGetBlockGrid,
  getGenerationRequest as packageGetGenerationRequest,
  getGenerationSnapshot as packageGetGenerationSnapshot,
  getRuntimeStatus as packageGetRuntimeStatus,
  prepareRuntime as packagePrepareRuntime,
  readBlock as packageReadBlock,
  readVolumeFile as packageReadVolumeFile,
  releaseVolume as packageReleaseVolume,
  summarizeBlockVolume as packageSummarizeBlockVolume,
  surfaceHeight as packageSurfaceHeight,
  waitForGenerationRequest as packageWaitForGenerationRequest,
  writeVolumeFile as packageWriteVolumeFile,
} from "../../../packages/lib/chunk-sampler/index.js";
import { saveBlockVolume as packageSaveBlockVolume } from "../../../packages/datastore/experiment-store/index.js";
import { colorForBlock, colorHex } from "./colors.js";
import { appRoot, launchDefaults } from "./defaults.js";
import { recordLog } from "./logs.js";
import { renderPreviewPng } from "./preview-png.js";
import { workFlags } from "./work-flags.js";

const SAVE_RETRY_START_MS = 40;
const SAVE_RETRY_CAP_MS = 1000;
const GENERATE_WAIT_MS = 180_000;
const DECIMAL_SEED = /^-?\d+$/;

const preview = {
  generateQueueDepth: 0,
  generateRunning: false,
  generateState: "idle",
  saveQueueDepth: 0,
  saveRunning: false,
  saveState: "idle",
  current: null,
  previousRequestId: null,
  lastFailure: null,
  lastGenerate: null,
  lastPng: null,
  lastSave: null,
  lastInspect: null,
  events: [],
    lastEventSequenceNumber: 0,
  eventGap: null,
  drawBlockReads: 0,
  founderWork: 0,
  reopened: false,
  regenerated: false,
};

let generateTail = Promise.resolve();
let saveTail = Promise.resolve();
let eventsStarted = false;
let eventsHandle = null;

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
      path: failurePath,
      missingReferences,
    },
  };
}

function asDecimalSeed(seed, fallback = "42") {
  if (seed == null || seed === "") return fallback;
  if (typeof seed === "bigint") return seed.toString();
  const text = String(seed).trim();
  return text;
}

function isDecimalSeed(seed) {
  return typeof seed === "string" && DECIMAL_SEED.test(seed);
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

function sampleBannerFor(volume, extras = {}) {
  const source = volume?.generationSource || extras.generationSource || null;
  const packFolder = String(volume?.packFolder || extras.packFolder || "");
  const fixture =
    extras.sample === true ||
    source === "fixture-pack" ||
    packFolder.includes("fixtures/packs/sample-hills") ||
    packFolder.includes("fixture-default.chunkvol") ||
    packFolder.includes("fixture-64bit-seed.chunkvol");
  if (!fixture) return null;
  return "SAMPLE";
}

function headerFor(packFolder, seed) {
  return `generated from pack ${packFolder} seed ${seed}`;
}

export function founderPreviewCount() {
  return preview.founderWork;
}

export function previewStatus() {
  const current = preview.current;
  return {
    ok: true,
    generateQueueDepth: preview.generateQueueDepth,
    generateState: preview.generateState,
    saveQueueDepth: preview.saveQueueDepth,
    saveState: preview.saveState,
    header: current
      ? current.payload?.header || headerFor(current.packFolder, current.seed)
      : "generated from pack … seed …",
    packFolder: current?.packFolder || null,
    seed: current?.seed || null,
    sampleBanner: current?.sampleBanner || null,
    volume: current?.payload || null,
    lastFailure: preview.lastFailure,
    lastGenerate: preview.lastGenerate,
    lastPng: preview.lastPng,
    lastSave: preview.lastSave,
    lastInspect: preview.lastInspect,
    events: preview.events.slice(-40),
    lastEventSequenceNumber: preview.lastEventSequenceNumber,
    eventGap: preview.eventGap,
    previousVolumeHeld: Boolean(preview.previousRequestId),
    reopened: preview.reopened === true,
    regenerated: preview.regenerated === true,
  };
}

function refreshGenerateState() {
  if (preview.generateRunning) preview.generateState = "running";
  else if (preview.generateQueueDepth > 0) preview.generateState = "queued";
  else preview.generateState = "idle";
}

function refreshSaveState() {
  if (preview.saveRunning) preview.saveState = "saving";
  else if (preview.saveQueueDepth > 0) preview.saveState = "queued";
  else preview.saveState = "idle";
}

function enqueueGenerate(worker) {
  preview.generateQueueDepth += 1;
  const queued =
    preview.generateRunning || preview.generateQueueDepth > 1 || workFlags.sweepInFlight > 0;
  refreshGenerateState();
  const run = generateTail.then(async () => {
    preview.generateRunning = true;
    refreshGenerateState();
    preview.founderWork += 1;
    try {
      return await worker({ queued });
    } finally {
      preview.founderWork -= 1;
      preview.generateRunning = false;
      preview.generateQueueDepth = Math.max(0, preview.generateQueueDepth - 1);
      refreshGenerateState();
    }
  });
  generateTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

function enqueueSave(worker) {
  preview.saveQueueDepth += 1;
  refreshSaveState();
  const run = saveTail.then(async () => {
    preview.saveRunning = true;
    refreshSaveState();
    preview.founderWork += 1;
    try {
      return await worker();
    } finally {
      preview.founderWork -= 1;
      preview.saveRunning = false;
      preview.saveQueueDepth = Math.max(0, preview.saveQueueDepth - 1);
      refreshSaveState();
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
  while (preview.founderWork > 0 && Date.now() - started < 30_000) {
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

export async function startPreviewEvents() {
  if (eventsStarted) return;
  eventsStarted = true;
  const subscription = await packageGenerationEvents({
    lastSequenceNumber: preview.lastEventSequenceNumber || undefined,
  });
  eventsHandle = subscription;
  (async () => {
    try {
      for await (const event of subscription) {
        if (event.gap) {
          preview.eventGap = event.gap;
        }
        if (event.eventSequenceNumber) {
          if (
            preview.lastEventSequenceNumber &&
            event.eventSequenceNumber !== preview.lastEventSequenceNumber + 1
          ) {
            preview.eventGap = {
              from: preview.lastEventSequenceNumber + 1,
              to: event.eventSequenceNumber - 1,
              missing:
                preview.lastEventSequenceNumber + 1 === event.eventSequenceNumber - 1
                  ? String(preview.lastEventSequenceNumber + 1)
                  : `${preview.lastEventSequenceNumber + 1}-${event.eventSequenceNumber - 1}`,
            };
          }
          preview.lastEventSequenceNumber = event.eventSequenceNumber;
        }
        preview.events.push({
          type: event.type || event.event,
          eventSequenceNumber: event.eventSequenceNumber,
          requestId: event.requestId,
          seed: event.seed,
          packFolder: event.packFolder,
          region: event.region,
          status: event.status,
          gap: event.gap || null,
        });
        if (preview.events.length > 200) preview.events.splice(0, preview.events.length - 200);
      }
    } catch (error) {
      recordLog({ operation: "generationEvents", ok: false, message: error?.message || "event loop stopped" });
    }
  })();
}

export function stopPreviewEvents() {
  eventsHandle?.close?.();
  eventsHandle = null;
  eventsStarted = false;
}

async function inspectLoadablePack(minecraftVersion, packFolder, seed, region) {
  const inspection = await packageInspectPack(minecraftVersion, packFolder);
  const missing = [
    ...new Set([
      ...(inspection?.missingReferences || []),
      ...(inspection?.failure?.missingReferences || []),
    ]),
  ];
  if (inspection?.loadable === true && inspection?.completeForGenerator !== false) {
    return { ok: true, inspection, packFolder, missingReferences: missing };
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

async function buildPreviewPayload(volume, extras = {}) {
  const grid = await packageGetBlockGrid(volume);
  if (grid.ok === false) return grid;
  const summary = await packageSummarizeBlockVolume(volume);
  const sampleBanner = sampleBannerFor(volume, extras);
  const payload = {
    packFolder: volume.packFolder,
    packContentHash: volume.packContentHash || null,
    minecraftVersion: volume.minecraftVersion,
    seed: String(volume.seed),
    region: { ...volume.region },
    generationDepth: volume.generationDepth,
    generationTimeMs: volume.generationTimeMs ?? 0,
    generationSource: volume.generationSource || extras.generationSource || null,
    requestId: volume.requestId || extras.requestId || null,
    sampleBanner,
    header: headerFor(volume.packFolder, String(volume.seed)),
    summary: summary.ok === false ? null : summary,
    grid: jsonGrid(grid),
    usedBulkGrid: true,
    axisOrder: grid.axisOrder || "x-then-z-then-y",
  };
  return { ok: true, volume, payload, grid, summary };
}

async function adoptVolume(volume, extras = {}) {
  const built = await buildPreviewPayload(volume, extras);
  if (built.ok === false) return built;
  const previousRequestId = preview.current?.requestId || preview.previousRequestId;
  preview.current = {
    volume,
    payload: built.payload,
    packFolder: built.payload.packFolder,
    seed: built.payload.seed,
    requestId: extras.requestId || volume.requestId || null,
    sampleBanner: built.payload.sampleBanner,
    reopened: extras.reopened === true,
    volumeId: extras.volumeId || null,
    experimentId: extras.experimentId || null,
  };
  preview.reopened = extras.reopened === true;
  preview.regenerated = extras.reopened === true ? false : extras.regenerated === true;
  if (extras.reopened === true) {
    built.payload.header = `reopened from store pack ${built.payload.packFolder} seed ${built.payload.seed}`;
    built.payload.reopened = true;
    built.payload.regenerated = false;
  }
  preview.lastFailure = null;
  if (previousRequestId && previousRequestId !== preview.current.requestId) {
    await packageReleaseVolume(previousRequestId).catch(() => {});
  }
  preview.previousRequestId = preview.current.requestId;
  return built;
}

export async function prepareRuntime(options = {}) {
  const defaults = launchDefaults();
  return packagePrepareRuntime({
    minecraftVersion: options.minecraftVersion || defaults.minecraftVersion,
    cachePath: options.cachePath || defaults.cachePath,
    jdkPath: options.jdkPath,
    downloadMissingGameFiles: false,
  });
}

export async function previewBlockVolume(input = {}) {
  await startPreviewEvents();
  let volume = input.volume || null;
  let volumePath = input.volumePath || input.path || null;
  if (!volume && volumePath) {
    const loaded = await packageReadVolumeFile(volumePath);
    if (loaded.ok === false) {
      return namedFailure({
        kind: loaded.class || "permanent",
        code: loaded.code || "cannot-read-volume",
        message: loaded.reason || `Cannot read volume file ${volumePath}.`,
        path: volumePath,
        packFolder: loaded.packFolder,
        seed: loaded.seed,
        region: loaded.region,
      });
    }
    volume = loaded.volume || loaded;
  }
  if (!volume) {
    return namedFailure({
      code: "invalid-volume",
      message: "previewBlockVolume needs a Block Volume or a volume record path.",
    });
  }
  const built = await adoptVolume(volume, {
    sample: input.sample === true,
    generationSource: volume.generationSource,
    requestId: volume.requestId,
    reopened: input.reopened === true,
    volumeId: input.volumeId || null,
    experimentId: input.experimentId || null,
  });
  if (built.ok === false) return built;
  return {
    ok: true,
    ...built.payload,
    volume: built.payload,
    reopened: input.reopened === true,
    regenerated: false,
  };
}

export async function loadFixturePreview(options = {}) {
  const volumePath = options.volumePath || fixtureVolumePath();
  return previewBlockVolume({ volumePath, sample: true });
}

export async function generateAndPreview(input = {}) {
  await startPreviewEvents();
  const defaults = launchDefaults();
  const minecraftVersion = input.minecraftVersion || defaults.minecraftVersion;
  const seed = asDecimalSeed(input.seed, "42");
  const generationDepth = input.generationDepth || "blocks";
  const region = normalizeRegion(input.region);
  const cachePath = input.cachePath || defaults.cachePath;
  const packFolder = await resolvePackFolder(
    input.packFolder || (await defaultPreviewPackFolder(minecraftVersion)),
    minecraftVersion,
  );

  if (!isDecimalSeed(seed)) {
    return namedFailure({
      code: "invalid-seed",
      message: `Seed must be a decimal string. Received ${String(input.seed)}.`,
      packFolder,
      seed: String(input.seed ?? ""),
      region,
    });
  }
  if (!region) {
    return namedFailure({
      code: "region-invalid",
      message: "Region must include integer origin and size fields.",
      packFolder,
      seed,
    });
  }
  if (regionTooLarge(region)) {
    return namedFailure({
      code: "region-too-large",
      message: `Region ${region.sizeX}x${region.sizeY}x${region.sizeZ} is larger than the first-version maximum 64x128x64.`,
      packFolder,
      seed,
      region,
    });
  }

  return enqueueGenerate(async ({ queued }) => {
    const previousPayload = preview.current?.payload || null;
    preview.lastGenerate = {
      ok: false,
      queued,
      status: queued ? "queued" : "accepted",
      packFolder,
      seed,
      region,
      generationDepth,
    };

    const inspected = await inspectLoadablePack(minecraftVersion, packFolder, seed, region);
    if (inspected.ok === false) {
      preview.lastFailure = inspected;
      preview.lastGenerate = { ...inspected, queued, previousVolumeKept: Boolean(previousPayload) };
      recordLog({
        operation: "generateAndPreview",
        ok: false,
        code: inspected.failure.code,
        packFolder,
        seed,
      });
      return {
        ...inspected,
        queued,
        previousVolumeKept: Boolean(previousPayload),
        current: previousPayload,
      };
    }

    await packagePrepareRuntime({
      minecraftVersion,
      cachePath,
      jdkPath: input.jdkPath,
      downloadMissingGameFiles: false,
    });

    let accepted = null;
    let delay = 40;
    const acceptStarted = Date.now();
    while (true) {
      accepted = await packageGenerateBlockVolume({
        minecraftVersion,
        cachePath,
        packFolder,
        seed,
        region,
        generationDepth,
        idempotencyKey: input.idempotencyKey,
        waitTimeoutMs: input.waitTimeoutMs,
        generateTimeoutMs: input.generateTimeoutMs,
        jdkPath: input.jdkPath,
      });
      if (accepted?.ok === true && accepted.requestId) break;
      if (!isTransient(accepted) || Date.now() - acceptStarted > 30_000) {
        const failed = namedFailure({
          kind: accepted?.class || "permanent",
          code: accepted?.code || "generate-failed",
          message:
            accepted?.reason ||
            `Generation failed for pack ${packFolder}, seed ${seed}, region ${region.sizeX}x${region.sizeY}x${region.sizeZ}.`,
          packFolder,
          seed,
          region,
        });
        preview.lastFailure = failed;
        preview.lastGenerate = { ...failed, queued, previousVolumeKept: Boolean(previousPayload) };
        return { ...failed, queued, previousVolumeKept: Boolean(previousPayload), current: previousPayload };
      }
      await sleep(delay);
      delay = Math.min(delay * 2, 1000);
    }

    preview.lastGenerate = {
      ok: true,
      queued: queued || accepted.status === "queued" || workFlags.sweepInFlight > 0,
      status: accepted.status,
      requestId: accepted.requestId,
      packFolder,
      seed,
      region,
    };

    const finished = await packageWaitForGenerationRequest(accepted.requestId, {
      timeoutMs: input.timeoutMs || GENERATE_WAIT_MS,
    });
    if (finished?.ok === false || finished?.status === "failed" || !finished?.volume) {
      const snapshot = await packageGetGenerationRequest(accepted.requestId);
      const failure = finished?.failure || snapshot?.failure || finished;
      const failed = namedFailure({
        kind: failure?.class || failure?.kind || finished?.class || "permanent",
        code: failure?.code || finished?.code || "generation-failed",
        message: `Generation failed for pack ${packFolder}, seed ${seed}, region origin ${region.originX},${region.originY},${region.originZ} size ${region.sizeX}x${region.sizeY}x${region.sizeZ}. ${failure?.reason || failure?.message || finished?.reason || ""}`.trim(),
        packFolder,
        seed,
        region,
      });
      preview.lastFailure = failed;
      preview.lastGenerate = { ...failed, queued, requestId: accepted.requestId, previousVolumeKept: Boolean(previousPayload) };
      recordLog({
        operation: "generateAndPreview",
        ok: false,
        code: failed.failure.code,
        packFolder,
        seed,
        requestId: accepted.requestId,
      });
      return {
        ...failed,
        queued,
        requestId: accepted.requestId,
        previousVolumeKept: Boolean(previousPayload),
        current: previousPayload,
      };
    }

    const delivered = await packageGetGenerationRequest(accepted.requestId);
    const volume = delivered.volume || finished.volume;
    const adopted = await adoptVolume(volume, {
      requestId: accepted.requestId,
      generationSource: volume.generationSource,
      reopened: false,
      regenerated: true,
    });
    if (adopted.ok === false) {
      preview.lastFailure = adopted;
      return { ...adopted, queued, previousVolumeKept: Boolean(previousPayload), current: previousPayload };
    }
    const result = {
      ok: true,
      queued: queued || accepted.status === "queued" || workFlags.sweepInFlight > 0,
      status: "finished",
      requestId: accepted.requestId,
      ...adopted.payload,
      volume: adopted.payload,
      reopened: false,
      regenerated: true,
    };
    preview.lastGenerate = result;
    recordLog({
      operation: "generateAndPreview",
      ok: true,
      packFolder,
      seed,
      requestId: accepted.requestId,
      generationTimeMs: volume.generationTimeMs,
    });
    return result;
  });
}

export async function inspectPreviewBlock(input = {}) {
  const current = preview.current;
  if (!current?.volume) {
    return namedFailure({
      code: "no-preview-volume",
      message: "No Block Volume is on the Preview screen.",
    });
  }
  const x = Number(input.x);
  const y = Number(input.y);
  const z = Number(input.z);
  const block = await packageReadBlock(current.volume, x, y, z);
  if (block.ok === false) {
    return namedFailure({
      kind: block.class || "permanent",
      code: block.code || "out-of-region",
      message: block.reason || `Coordinate ${x},${y},${z} is outside the volume region.`,
      packFolder: current.packFolder,
      seed: current.seed,
      region: current.volume.region,
    });
  }
  const height = await packageSurfaceHeight(current.volume, x, z);
  const color = colorForBlock(block.blockId);
  const inspected = {
    ok: true,
    blockId: block.blockId,
    x,
    y,
    z,
    displayColor: colorHex(block.blockId),
    color,
    surfaceHeight: height.height ?? height.y ?? null,
    surfaceStatus: height.status || null,
    seed: current.seed,
    packFolder: current.packFolder,
  };
  preview.lastInspect = inspected;
  return inspected;
}

export function drawPreviewFrame(options = {}) {
  const current = preview.current;
  if (!current?.payload?.grid) {
    return namedFailure({
      code: "no-preview-volume",
      message: "No Block Volume is on the Preview screen.",
    });
  }
  preview.drawBlockReads = 0;
  const rendered = renderPreviewPng(current.payload.grid, options);
  return {
    ok: true,
    usedBulkGrid: true,
    readBlockCalls: preview.drawBlockReads,
    cellsDrawn: rendered.cellsDrawn,
    width: rendered.width,
    height: rendered.height,
    seed: current.seed,
    packFolder: current.packFolder,
  };
}

export async function exportPreviewPng(input = {}) {
  await yieldToFounderWork();
  const current = preview.current;
  if (!current?.payload?.grid) {
    return namedFailure({
      code: "no-preview-volume",
      message: "No Block Volume is available to export.",
    });
  }
  const defaultsFolder = path.join(appRoot(), ".local", "exports");
  const pngPath =
    input.pngPath ||
    input.path ||
    path.join(defaultsFolder, `preview-seed-${current.seed}-${Date.now()}.png`);
  const resolved = path.resolve(pngPath);
  try {
    const rendered = renderPreviewPng(current.payload.grid, {
      surfaceOnly: input.surfaceOnly === true,
      sliceY: input.sliceY ?? null,
    });
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    const temp = `${resolved}.partial-${process.pid}-${Date.now()}`;
    await fs.writeFile(temp, rendered.png);
    await fs.rename(temp, resolved);
    const summary = current.payload.summary;
    const result = {
      ok: true,
      pngPath: resolved,
      path: resolved,
      summary,
      seed: current.seed,
      packFolder: current.packFolder,
      header: current.payload.header,
      volumeAvailable: true,
    };
    preview.lastPng = result;
    preview.events.push({
      type: "preview-png-written",
      eventSequenceNumber: null,
      path: resolved,
      seed: current.seed,
      packFolder: current.packFolder,
    });
    recordLog({ operation: "exportPreviewPng", ok: true, path: resolved, seed: current.seed });
    return result;
  } catch (error) {
    const failed = namedFailure({
      code: "png-write-failed",
      message: `PNG write failed for path ${resolved}. ${error.message}`,
      path: resolved,
      packFolder: current.packFolder,
      seed: current.seed,
      region: current.volume.region,
    });
    preview.lastPng = failed;
    preview.lastFailure = failed;
    recordLog({ operation: "exportPreviewPng", ok: false, path: resolved, message: error.message });
    return { ...failed, volumeAvailable: true, current: current.payload };
  }
}

export async function saveBlockVolume(input = {}) {
  const defaults = launchDefaults();
  const storePath = input.storePath || defaults.storePath;
  const experimentId = input.experimentId;
  const seed = asDecimalSeed(input.seed || preview.current?.seed, preview.current?.seed || "42");
  if (!experimentId) {
    return namedFailure({
      code: "experiment-not-found",
      message: "Save volume requires a saved Experiment id.",
      seed,
      packFolder: preview.current?.packFolder || null,
    });
  }
  if (!isDecimalSeed(seed)) {
    return namedFailure({
      code: "invalid-seed",
      message: `Seed must be a decimal string. Received ${String(input.seed)}.`,
      experimentId,
    });
  }
  if (!preview.current?.volume) {
    return namedFailure({
      code: "no-preview-volume",
      message: "No Block Volume is available to save.",
      experimentId,
      seed,
    });
  }
  if (String(preview.current.seed) !== String(seed)) {
    return namedFailure({
      code: "seed-mismatch",
      message: `Preview seed ${preview.current.seed} does not match requested seed ${seed}. The missing seed stays missing.`,
      experimentId,
      seed,
      packFolder: preview.current.packFolder,
    });
  }

  return enqueueSave(async () => {
    preview.lastSave = {
      ok: false,
      saved: false,
      saving: true,
      volumeId: null,
      experimentId,
      seed,
    };
    const volumeDir = input.volumeDir || path.join(appRoot(), ".local", "volumes");
    const volumePath =
      input.volumeFilePath ||
      input.volumePath ||
      path.join(volumeDir, `${experimentId}-seed-${seed}-${Date.now()}.chunkvol`);
    const written = await packageWriteVolumeFile(preview.current.volume, volumePath);
    if (written.ok === false) {
      const failed = namedFailure({
        kind: written.class || "permanent",
        code: written.code || "cannot-write-volume",
        message: written.reason || `Cannot write volume file ${volumePath}.`,
        path: volumePath,
        experimentId,
        seed,
        packFolder: preview.current.packFolder,
        region: preview.current.volume.region,
      });
      preview.lastSave = { ...failed, saved: false, saving: false, volumeId: null };
      return failed;
    }

    const idempotencyKey = input.idempotencyKey || randomUUID();
    let delay = SAVE_RETRY_START_MS;
    let attempts = 0;
    let last = null;
    while (true) {
      attempts += 1;
      try {
        last = await packageSaveBlockVolume({
          storePath,
          experimentId,
          seed,
          idempotencyKey,
          volumeRecord: {
            volumeFilePath: written.volumePath || volumePath,
            packSnapshotPath: input.packSnapshotPath,
          },
        });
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
      if (last?.ok === true && last.volumeId) {
        const kept = {
          ok: true,
          saved: true,
          saving: false,
          volumeId: last.volumeId,
          sequenceNumber: last.sequenceNumber,
          experimentId,
          seed,
          volumeFilePath: written.volumePath || volumePath,
          retryAttempts: attempts - 1,
        };
        preview.lastSave = kept;
        recordLog({
          operation: "saveBlockVolume",
          ok: true,
          experimentId,
          seed,
          volumeId: last.volumeId,
          retryAttempts: attempts - 1,
        });
        return kept;
      }
      if (!isTransient(last)) {
        const failed = namedFailure({
          kind: "permanent",
          code: last?.failure?.code || last?.code || "save-failed",
          message: `Permanent volume save failure for Experiment ${experimentId}, seed ${seed}. ${last?.failure?.message || last?.reason || ""}`.trim(),
          experimentId,
          seed,
          packFolder: preview.current.packFolder,
          region: preview.current.volume.region,
          path: volumePath,
        });
        preview.lastSave = { ...failed, saved: false, saving: false, volumeId: null };
        return failed;
      }
      preview.lastSave = {
        ok: false,
        saved: false,
        saving: true,
        volumeId: null,
        stillHeld: last?.stillHeld === true,
        experimentId,
        seed,
        retryAttempts: attempts,
        failure: last?.failure || null,
      };
      recordLog({
        operation: "saveBlockVolume",
        retryAttempts: attempts,
        backoffMs: delay,
        outcome: "retry-transient",
        code: last?.failure?.code || last?.code || null,
      });
      await sleep(delay);
      delay = Math.min(delay * 2, SAVE_RETRY_CAP_MS);
    }
  });
}

export async function previewRuntimeBadge(options = {}) {
  const defaults = launchDefaults();
  return packageGetRuntimeStatus({
    minecraftVersion: options.minecraftVersion || defaults.minecraftVersion,
    cachePath: options.cachePath || defaults.cachePath,
    jdkPath: options.jdkPath,
  });
}

export async function previewGenerationSnapshot() {
  const snapshot = await packageGetGenerationSnapshot();
  const gap = detectGenerationEventGap();
  return { ...snapshot, eventGap: preview.eventGap || (gap.gap ? gap : null) };
}

export function resetPreviewState() {
  preview.generateQueueDepth = 0;
  preview.generateRunning = false;
  preview.generateState = "idle";
  preview.saveQueueDepth = 0;
  preview.saveRunning = false;
  preview.saveState = "idle";
  preview.current = null;
  preview.previousRequestId = null;
  preview.lastFailure = null;
  preview.lastGenerate = null;
  preview.lastPng = null;
  preview.lastSave = null;
  preview.lastInspect = null;
  preview.events = [];
  preview.eventGap = null;
  preview.drawBlockReads = 0;
  preview.reopened = false;
  preview.regenerated = false;
}

export { DEFAULT_REGION, fixturePackPath, fixtureVolumePath, colorForBlock };
