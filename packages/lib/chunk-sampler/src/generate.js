import crypto from "node:crypto";
import { failResult, okResult } from "./result.js";
import { preflightPack } from "./preflight.js";
import {
  cleanupScratchWorld,
  isGeneratorFailSeed,
  runMinecraftGenerator,
} from "./minecraft-generator.js";
import { recordGenerationTelemetry } from "./telemetry.js";
import { getRuntimeStatus } from "./api.js";
import { summarizeBlockVolume } from "./inspect.js";
import { normalizeRegion } from "./volume.js";
import {
  emitGenerationEvent,
  generationEvents,
  getGenerationEvents,
  detectGenerationEventGap,
  lastGenerationEventSequenceNumber,
} from "./events.js";
import {
  GENERATE_BUDGET_MS,
  GENERATE_SETUP_BUDGET_MS,
  MAX_REGION,
  QUEUE_CAPACITY,
  QUEUE_WAIT_MS,
  TARGET_MINECRAFT_VERSION,
  beginCustomerOp,
  defaultCachePath,
  generationWorkerBound,
  isDecimalSeed,
  path,
  sleep,
} from "./runtime.js";

const requests = new Map();
const sweeps = new Map();
const idempotency = new Map();
const queue = [];
let runningWorkers = 0;
let acceptChain = Promise.resolve();
let cacheBusyOnceArmed = process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY_ONCE === "1";
let cacheBusyAlways = process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY === "1";

export function armCacheBusyOnce() {
  cacheBusyOnceArmed = true;
}

export function setCacheBusyAlways(value) {
  cacheBusyAlways = Boolean(value);
}

export function clearCacheBusy() {
  cacheBusyOnceArmed = false;
  cacheBusyAlways = false;
  delete process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY_ONCE;
  delete process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY;
}

function shouldForceCacheBusy() {
  if (cacheBusyAlways || process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY === "1") return true;
  if (cacheBusyOnceArmed || process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY_ONCE === "1") {
    cacheBusyOnceArmed = false;
    delete process.env.CHUNK_SAMPLER_FORCE_CACHE_BUSY_ONCE;
    return true;
  }
  return false;
}

function requestId() {
  return `gen-${crypto.randomUUID()}`;
}

function sweepId() {
  return `sweep-${crypto.randomUUID()}`;
}

function failureExtras(request, extras = {}) {
  return {
    packFolder: request?.packFolder ?? extras.packFolder ?? null,
    seed: request?.seed ?? extras.seed ?? null,
    region: request?.region ?? extras.region ?? null,
    minecraftVersion: request?.minecraftVersion ?? extras.minecraftVersion ?? null,
    cachePath: request?.cachePath ?? extras.cachePath ?? null,
    requestId: request?.requestId ?? extras.requestId ?? null,
    sweepId: request?.sweepId ?? extras.sweepId ?? null,
    sequenceNumber: request?.sequenceNumber ?? extras.sequenceNumber ?? null,
  };
}

function regionTooLarge(region) {
  return region.sizeX > MAX_REGION.sizeX || region.sizeY > MAX_REGION.sizeY || region.sizeZ > MAX_REGION.sizeZ;
}

function queuedOrRunningCount() {
  let count = 0;
  for (const request of requests.values()) {
    if (request.status === "queued" || request.status === "running") count += 1;
  }
  return count;
}

function isTerminal(status) {
  return status === "finished" || status === "failed" || status === "cancelled";
}

function serializeAccept(worker) {
  const run = acceptChain.then(worker, worker);
  acceptChain = run.then(
    () => {},
    () => {},
  );
  return run;
}

function snapshotAccept(request, status) {
  return okResult({
    requestId: request.requestId,
    status,
    seed: request.seed,
    packFolder: request.packFolder,
    region: { ...request.region },
  });
}

function snapshotSweep(sweep, status) {
  return okResult({
    sweepId: sweep.sweepId,
    status,
    packFolder: sweep.packFolder,
    region: { ...sweep.region },
    seeds: sweep.seeds.map((row) => ({
      seed: row.seed,
      sequenceNumber: row.sequenceNumber,
      requestId: row.requestId,
    })),
  });
}

function notifyWaiters(request) {
  request.waiters.splice(0).forEach((resolve) => resolve());
}

async function waitForCancelledWorker(request, timeoutMs = 20_000) {
  const started = Date.now();
  while (request.releaseCustomerOp && Date.now() - started < timeoutMs) {
    await sleep(50);
  }
}

function releaseRequestOp(request) {
  request.releaseCustomerOp?.();
  request.releaseCustomerOp = null;
}

function emitProgress(request, status) {
  emitGenerationEvent("sweep-progress", {
    requestId: request.requestId,
    sweepId: request.sweepId,
    seed: request.seed,
    sequenceNumber: request.sequenceNumber,
    status,
    packFolder: request.packFolder,
    region: { ...request.region },
  });
}

function markCancelled(request) {
  if (isTerminal(request.status) && request.status !== "cancelled") return false;
  if (request.status === "finished") return false;
  const wasQueued = request.status === "queued";
  request.status = "cancelled";
  request.failure = null;
  request.abortController?.abort();
  const index = queue.indexOf(request);
  if (index >= 0) queue.splice(index, 1);
  if (wasQueued) releaseRequestOp(request);
  emitProgress(request, "cancelled");
  recordGenerationTelemetry({
    event: "request-cancelled",
    requestId: request.requestId,
    sweepId: request.sweepId,
    seed: request.seed,
    sequenceNumber: request.sequenceNumber,
  });
  notifyWaiters(request);
  return true;
}

async function waitForRuntime(request, budgetMs) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started <= budgetMs) {
    if (request.status === "cancelled") return last;
    last = await getRuntimeStatus({
      minecraftVersion: request.minecraftVersion,
      cachePath: request.cachePath,
      jdkPath: request.jdkPath,
    });
    if (last.status === "ready") return last;
    recordGenerationTelemetry({
      event: "setup-wait",
      requestId: request.requestId,
      status: last.status,
      remainingMs: budgetMs - (Date.now() - started),
    });
    await sleep(200);
  }
  return last;
}

async function waitForQueueSlots(needed, waitTimeoutMs) {
  const budget = Number(waitTimeoutMs) > 0 ? Number(waitTimeoutMs) : QUEUE_WAIT_MS;
  const started = Date.now();
  while (queuedOrRunningCount() + needed > QUEUE_CAPACITY) {
    if (Date.now() - started >= budget) {
      recordGenerationTelemetry({
        event: "queue-busy",
        queueDepth: queuedOrRunningCount(),
        needed,
        waitTimeoutMs: budget,
      });
      return failResult(
        "transient",
        "busy",
        `The generation queue is full (${QUEUE_CAPACITY} queued-or-running requests). Wait timed out after ${budget} ms.`,
        { queueDepth: queuedOrRunningCount() },
      );
    }
    await sleep(25);
  }
  return null;
}

function validateGenerateInputs(options, extras) {
  const generationDepth = options.generationDepth || "blocks";
  const region = options.region == null ? null : normalizeRegion(options.region);
  if (options.region == null || !region) {
    return {
      error: failResult(
        "permanent",
        "region-invalid",
        "Library callers must pass a region { originX, originY, originZ, sizeX, sizeY, sizeZ }.",
        extras,
      ),
    };
  }
  if (regionTooLarge(region)) {
    return {
      error: failResult(
        "permanent",
        "region-too-large",
        `Region ${region.sizeX}x${region.sizeY}x${region.sizeZ} is larger than the first-version maximum 64x128x64.`,
        { ...extras, region },
      ),
    };
  }
  if (generationDepth !== "blocks") {
    return {
      error: failResult(
        "permanent",
        "generation-depth-unknown",
        `Unknown generation depth ${generationDepth}.`,
        { ...extras, region },
      ),
    };
  }
  if (!options.packFolder || typeof options.packFolder !== "string") {
    return {
      error: failResult("permanent", "pack-missing", "A pack folder is required.", { ...extras, region }),
    };
  }
  return { region, generationDepth };
}

function createRequest({
  minecraftVersion,
  cachePath,
  packFolder,
  seed,
  region,
  generationDepth,
  waitTimeoutMs,
  generateTimeoutMs,
  jdkPath,
  sweepId: owningSweepId,
  sequenceNumber,
}) {
  const id = requestId();
  const request = {
    requestId: id,
    sweepId: owningSweepId || null,
    sequenceNumber: sequenceNumber ?? null,
    status: "queued",
    minecraftVersion,
    cachePath,
    packFolder,
    seed: String(seed),
    region,
    generationDepth,
    waitTimeoutMs: Number(waitTimeoutMs) > 0 ? Number(waitTimeoutMs) : GENERATE_SETUP_BUDGET_MS,
    generateTimeoutMs: Number(generateTimeoutMs) > 0 ? Number(generateTimeoutMs) : GENERATE_BUDGET_MS,
    jdkPath,
    volume: null,
    summary: null,
    failure: null,
    delivered: false,
    held: false,
    waiters: [],
    abortController: new AbortController(),
    releaseCustomerOp: beginCustomerOp(),
  };
  requests.set(id, request);
  return request;
}

function failRequest(request, klass, code, reason) {
  if (request.status === "cancelled" || request.status === "finished") return;
  request.status = "failed";
  request.failure = failResult(klass, code, reason, failureExtras(request));
  emitGenerationEvent("volume-failed", {
    requestId: request.requestId,
    sweepId: request.sweepId,
    seed: request.seed,
    sequenceNumber: request.sequenceNumber,
    status: "failed",
    packFolder: request.packFolder,
    region: { ...request.region },
    failure: request.failure.failure,
    class: klass,
    code,
    reason,
  });
  recordGenerationTelemetry({
    event: "request-failed",
    requestId: request.requestId,
    sweepId: request.sweepId,
    seed: request.seed,
    sequenceNumber: request.sequenceNumber,
    code,
    class: klass,
  });
}

async function finishRequest(request, volume) {
  if (request.status === "cancelled") return;
  request.status = "finished";
  request.volume = volume;
  request.held = true;
  request.delivered = false;
  const summary = await summarizeBlockVolume(volume);
  request.summary = summary.ok ? summary : null;
  emitProgress(request, "finished");
  emitGenerationEvent("volume-ready", {
    requestId: request.requestId,
    sweepId: request.sweepId,
    seed: request.seed,
    sequenceNumber: request.sequenceNumber,
    status: "finished",
    packFolder: request.packFolder,
    region: { ...request.region },
    summary: request.summary,
  });
  recordGenerationTelemetry({
    event: "request-finished",
    requestId: request.requestId,
    sweepId: request.sweepId,
    seed: request.seed,
    sequenceNumber: request.sequenceNumber,
    generationTimeMs: volume.generationTimeMs,
    packContentHash: volume.packContentHash,
  });
}

async function runOneGenerate(request) {
  if (request.status === "cancelled") return;
  const setupBudget = request.waitTimeoutMs || GENERATE_SETUP_BUDGET_MS;
  const generateBudget = isGeneratorFailSeed(request.seed)
    ? Math.min(request.generateTimeoutMs || GENERATE_BUDGET_MS, 800)
    : request.generateTimeoutMs || GENERATE_BUDGET_MS;
  const started = Date.now();
  request.status = "running";
  emitProgress(request, "running");
  recordGenerationTelemetry({
    event: "request-started",
    requestId: request.requestId,
    sweepId: request.sweepId,
    packFolder: request.packFolder,
    seed: request.seed,
    region: request.region,
    sequenceNumber: request.sequenceNumber,
  });

  const runtime = await waitForRuntime(request, setupBudget);
  if (request.status === "cancelled") return;
  if (!runtime || runtime.status !== "ready") {
    const code = runtime?.code || runtime?.status || "missing-game-files";
    failRequest(
      request,
      "setup",
      code,
      runtime?.reason || `Generation setup ${code} was not ready inside the time budget.`,
    );
    return;
  }

  let delay = 100;
  let lastTransient = null;
  while (Date.now() - started <= generateBudget) {
    if (request.status === "cancelled" || request.abortController.signal.aborted) {
      request.status = "cancelled";
      return;
    }
    if (shouldForceCacheBusy()) {
      lastTransient = {
        class: "transient",
        code: "io-busy",
        reason: "Forced cache-busy for retry testing.",
      };
      recordGenerationTelemetry({
        event: "cache-forced-busy",
        requestId: request.requestId,
        seed: request.seed,
        cachePath: request.cachePath,
      });
      const remainingBusy = generateBudget - (Date.now() - started);
      if (remainingBusy <= 0) break;
      recordGenerationTelemetry({
        event: "retry",
        requestId: request.requestId,
        code: lastTransient.code,
        delay,
        reason: lastTransient.reason,
      });
      await sleep(Math.min(delay, remainingBusy));
      delay = Math.min(delay * 2, 2_000);
      continue;
    }
    const preflight = await preflightPack({
      minecraftVersion: request.minecraftVersion,
      packFolder: request.packFolder,
      seed: request.seed,
      region: request.region,
    });
    recordGenerationTelemetry({
      event: "pack-preflight",
      requestId: request.requestId,
      sweepId: request.sweepId,
      packFolder: request.packFolder,
      loadable: preflight.inspection?.loadable ?? false,
      packContentHash: preflight.packContentHash || null,
      missingReferences: preflight.missingReferences || preflight.inspection?.missingReferences || [],
    });
    if (!preflight.ok) {
      if (preflight.class === "transient") {
        lastTransient = preflight;
        const remaining = generateBudget - (Date.now() - started);
        if (remaining <= 0) break;
        recordGenerationTelemetry({
          event: "retry",
          requestId: request.requestId,
          code: preflight.code,
          delay,
        });
        await sleep(Math.min(delay, remaining));
        delay = Math.min(delay * 2, 2_000);
        continue;
      }
      failRequest(request, preflight.class, preflight.code, preflight.reason);
      return;
    }

    let generated = null;
    try {
      generated = await runMinecraftGenerator({
        requestId: request.requestId,
        minecraftVersion: request.minecraftVersion,
        cachePath: request.cachePath,
        packFolder: request.packFolder,
        seed: request.seed,
        region: request.region,
        files: preflight.files,
        suggestedWorldDatapackName: preflight.suggestedWorldDatapackName,
        generationSource: preflight.generationSource,
        jdkPath: request.jdkPath,
        timeoutMs: Math.max(5_000, generateBudget - (Date.now() - started)),
        abortSignal: request.abortController.signal,
      });
    } catch (error) {
      await cleanupScratchWorld(path.join(request.cachePath, "worlds", `generate-${request.requestId}`));
      if (error?.cancelled || error?.code === "cancelled" || request.status === "cancelled") {
        request.status = "cancelled";
        return;
      }
      if (error?.permanent || error?.code === "pack-failed-to-load") {
        failRequest(
          request,
          "permanent",
          "pack-failed-to-load",
          error.message || `Pack folder ${request.packFolder} failed to load.`,
        );
        return;
      }
      if (error?.setup || error?.code === "missing-game-files") {
        failRequest(request, "setup", error.code || "missing-game-files", error.message);
        return;
      }
      lastTransient = {
        class: "transient",
        code: error.code || "generator-crash",
        reason: error.message || "Minecraft generator crashed.",
      };
      const remaining = generateBudget - (Date.now() - started);
      if (remaining <= 0) break;
      recordGenerationTelemetry({
        event: "retry",
        requestId: request.requestId,
        code: lastTransient.code,
        delay,
        reason: lastTransient.reason,
      });
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 2_000);
      continue;
    }

    if (request.status === "cancelled" || request.abortController.signal.aborted) {
      await cleanupScratchWorld(generated.scratchWorldPath);
      request.status = "cancelled";
      return;
    }

    const after = await preflightPack({
      minecraftVersion: request.minecraftVersion,
      packFolder: request.packFolder,
      seed: request.seed,
      region: request.region,
    });
    if (!after.ok || after.packContentHash !== preflight.packContentHash) {
      await cleanupScratchWorld(generated.scratchWorldPath);
      failRequest(
        request,
        "permanent",
        "pack-changed",
        `Pack folder ${request.packFolder} changed after preflight and before generation finished.`,
      );
      return;
    }

    const volume = {
      requestId: request.requestId,
      sweepId: request.sweepId,
      sequenceNumber: request.sequenceNumber,
      packFolder: request.packFolder,
      packContentHash: preflight.packContentHash,
      generationSource: preflight.generationSource,
      minecraftVersion: request.minecraftVersion,
      seed: request.seed,
      region: { ...request.region },
      generationDepth: request.generationDepth,
      generationTimeMs: generated.generationTimeMs,
      palette: generated.palette,
      indices: Uint16Array.from(generated.indices),
      axisOrder: "x-then-z-then-y",
    };
    await cleanupScratchWorld(generated.scratchWorldPath);
    await finishRequest(request, volume);
    return;
  }

  if (request.status === "cancelled") return;
  failRequest(
    request,
    "transient",
    lastTransient?.code || "generator-crash",
    lastTransient?.reason || "Transient generator retries exhausted the time budget.",
  );
}

function pumpQueue() {
  const bound = generationWorkerBound();
  while (runningWorkers < bound && queue.length) {
    const request = queue.shift();
    if (!request || request.status === "cancelled") continue;
    runningWorkers += 1;
    Promise.resolve()
      .then(() => runOneGenerate(request))
      .catch((error) => {
        if (request.status !== "cancelled") {
          failRequest(request, "transient", "generator-crash", error.message || "Generate worker failed.");
        }
      })
      .finally(() => {
        if (request.status === "cancelled" && !isTerminal(request.status)) {
          request.status = "cancelled";
        }
        releaseRequestOp(request);
        notifyWaiters(request);
        runningWorkers = Math.max(0, runningWorkers - 1);
        pumpQueue();
      });
  }
}

function enqueueRequest(request, acceptStatus) {
  queue.push(request);
  emitProgress(request, "queued");
  recordGenerationTelemetry({
    event: acceptStatus === "queued" ? "request-queued" : "request-accepted",
    requestId: request.requestId,
    sweepId: request.sweepId,
    status: acceptStatus,
    packFolder: request.packFolder,
    seed: request.seed,
    region: request.region,
    sequenceNumber: request.sequenceNumber,
    queueDepth: queuedOrRunningCount(),
  });
  pumpQueue();
}

export async function generateBlockVolume(options = {}) {
  const minecraftVersion = options.minecraftVersion || TARGET_MINECRAFT_VERSION;
  const cachePath = options.cachePath || defaultCachePath();
  const packFolder = options.packFolder;
  const seed = options.seed;
  const extras = { packFolder, seed, region: options.region || null, minecraftVersion, cachePath };
  const checked = validateGenerateInputs(options, extras);
  if (checked.error) return checked.error;
  if (!isDecimalSeed(seed)) {
    return failResult(
      "permanent",
      "region-invalid",
      "Library callers must pass a seed as a decimal string.",
      { ...extras, region: checked.region },
    );
  }

  const done = beginCustomerOp();
  try {
    return await serializeAccept(async () => {
      if (options.idempotencyKey && idempotency.has(options.idempotencyKey)) {
        const existingId = idempotency.get(options.idempotencyKey);
        const existing = requests.get(existingId);
        if (existing) {
          return snapshotAccept(
            existing,
            existing.status === "queued" || existing.status === "accepted" ? existing.status : "accepted",
          );
        }
        const existingSweep = sweeps.get(existingId);
        if (existingSweep) {
          const first = requests.get(existingSweep.seeds[0]?.requestId);
          if (first) return snapshotAccept(first, "accepted");
        }
      }

      const busy = await waitForQueueSlots(1, options.waitTimeoutMs);
      if (busy) return busy;

      const acceptStatus = queuedOrRunningCount() > 0 || runningWorkers > 0 || queue.length > 0 ? "queued" : "accepted";
      const request = createRequest({
        minecraftVersion,
        cachePath,
        packFolder,
        seed,
        region: checked.region,
        generationDepth: checked.generationDepth,
        waitTimeoutMs: options.waitTimeoutMs,
        generateTimeoutMs: options.generateTimeoutMs,
        jdkPath: options.jdkPath,
      });
      if (options.idempotencyKey) idempotency.set(options.idempotencyKey, request.requestId);
      enqueueRequest(request, acceptStatus);
      return snapshotAccept(request, acceptStatus);
    });
  } finally {
    done();
  }
}

export async function sweepSeeds(options = {}) {
  const minecraftVersion = options.minecraftVersion || TARGET_MINECRAFT_VERSION;
  const cachePath = options.cachePath || defaultCachePath();
  const packFolder = options.packFolder;
  const extras = {
    packFolder,
    seed: Array.isArray(options.seedList) ? options.seedList[0] : null,
    region: options.region || null,
    minecraftVersion,
    cachePath,
  };
  const checked = validateGenerateInputs(options, extras);
  if (checked.error) return checked.error;
  if (!Array.isArray(options.seedList) || options.seedList.length === 0) {
    return failResult(
      "permanent",
      "region-invalid",
      "Library callers must pass seedList as a non-empty array of decimal strings.",
      { ...extras, region: checked.region },
    );
  }
  const seedList = options.seedList.map((seed) => String(seed));
  if (seedList.some((seed) => !isDecimalSeed(seed))) {
    return failResult(
      "permanent",
      "region-invalid",
      "Every sweep seed must be a decimal string.",
      { ...extras, region: checked.region },
    );
  }

  const done = beginCustomerOp();
  try {
    return await serializeAccept(async () => {
      if (options.idempotencyKey && idempotency.has(options.idempotencyKey)) {
        const existingId = idempotency.get(options.idempotencyKey);
        const existingSweep = sweeps.get(existingId);
        if (existingSweep) return snapshotSweep(existingSweep, "accepted");
      }

      const busy = await waitForQueueSlots(seedList.length, options.waitTimeoutMs);
      if (busy) return busy;

      const acceptStatus = queuedOrRunningCount() > 0 || runningWorkers > 0 || queue.length > 0 ? "queued" : "accepted";
      const id = sweepId();
      const sweep = {
        sweepId: id,
        packFolder,
        region: checked.region,
        generationDepth: checked.generationDepth,
        minecraftVersion,
        cachePath,
        seeds: [],
      };
      seedList.forEach((seed, index) => {
        const request = createRequest({
          minecraftVersion,
          cachePath,
          packFolder,
          seed,
          region: checked.region,
          generationDepth: checked.generationDepth,
          waitTimeoutMs: options.waitTimeoutMs,
          generateTimeoutMs: options.generateTimeoutMs,
          jdkPath: options.jdkPath,
          sweepId: id,
          sequenceNumber: index + 1,
        });
        sweep.seeds.push({
          seed: request.seed,
          sequenceNumber: request.sequenceNumber,
          requestId: request.requestId,
        });
        enqueueRequest(request, acceptStatus);
      });
      sweeps.set(id, sweep);
      if (options.idempotencyKey) idempotency.set(options.idempotencyKey, id);
      recordGenerationTelemetry({
        event: "sweep-accepted",
        sweepId: id,
        status: acceptStatus,
        packFolder,
        seedCount: seedList.length,
        queueDepth: queuedOrRunningCount(),
      });
      return snapshotSweep(sweep, acceptStatus);
    });
  } finally {
    done();
  }
}

function requestSnapshot(request, { markDelivered = false } = {}) {
  const heldVolume = request.held && request.volume ? request.volume : undefined;
  if (markDelivered && heldVolume) request.delivered = true;
  return okResult({
    requestId: request.requestId,
    sweepId: request.sweepId || undefined,
    seed: request.seed,
    packFolder: request.packFolder,
    region: { ...request.region },
    generationDepth: request.generationDepth,
    status: request.status,
    sequenceNumber: request.sequenceNumber ?? undefined,
    volume: heldVolume,
    summary: request.summary || undefined,
    failure: request.failure || undefined,
    delivered: request.delivered,
    held: request.held,
  });
}

export async function getGenerationRequest(id) {
  const done = beginCustomerOp();
  try {
    const request = requests.get(id);
    if (!request) {
      return failResult("permanent", "unknown-request", `Unknown generation request ${id}.`, { requestId: id });
    }
    return requestSnapshot(request, { markDelivered: true });
  } finally {
    done();
  }
}

export async function getGenerationSnapshot() {
  const done = beginCustomerOp();
  try {
    const inFlight = [];
    const heldVolumes = [];
    for (const request of requests.values()) {
      if (request.status === "queued" || request.status === "running") {
        inFlight.push({
          requestId: request.requestId,
          sweepId: request.sweepId || undefined,
          seed: request.seed,
          status: request.status,
        });
      }
      if (request.held && request.volume) {
        heldVolumes.push({ requestId: request.requestId, seed: request.seed });
      }
    }
    return okResult({
      lastEventSequenceNumber: lastGenerationEventSequenceNumber(),
      inFlight,
      heldVolumes,
      queueDepth: queuedOrRunningCount(),
      runningWorkers,
      workerBound: generationWorkerBound(),
    });
  } finally {
    done();
  }
}

function sweepSeedRows(sweep) {
  return sweep.seeds.map((row) => {
    const request = requests.get(row.requestId);
    return {
      seed: row.seed,
      sequenceNumber: row.sequenceNumber,
      requestId: row.requestId,
      status: request?.status || "missing",
      missing: !request,
    };
  });
}

export async function getSweepStatus(id) {
  const done = beginCustomerOp();
  try {
    const sweep = sweeps.get(id);
    if (!sweep) {
      return failResult("permanent", "unknown-request", `Unknown generation sweep ${id}.`, { sweepId: id });
    }
    const seeds = sweepSeedRows(sweep);
    const missingSequenceNumbers = [];
    for (let sequenceNumber = 1; sequenceNumber <= sweep.seeds.length; sequenceNumber += 1) {
      const row = seeds.find((item) => item.sequenceNumber === sequenceNumber);
      if (!row || row.missing) missingSequenceNumbers.push(sequenceNumber);
    }
    const terminal = seeds.every((row) => isTerminal(row.status));
    return okResult({
      sweepId: sweep.sweepId,
      packFolder: sweep.packFolder,
      region: { ...sweep.region },
      complete: missingSequenceNumbers.length === 0 && terminal,
      missingSequenceNumbers,
      seeds,
    });
  } finally {
    done();
  }
}

export function simulateMissingSweepSequence(sweepIdValue, sequenceNumber) {
  const sweep = sweeps.get(sweepIdValue);
  if (!sweep) return false;
  const row = sweep.seeds.find((item) => item.sequenceNumber === sequenceNumber);
  if (!row) return false;
  requests.delete(row.requestId);
  return true;
}

function finishedSweepSeeds(sweep) {
  return sweep.seeds
    .map((row) => {
      const request = requests.get(row.requestId);
      if (request?.status !== "finished") return null;
      return {
        seed: row.seed,
        sequenceNumber: row.sequenceNumber,
        requestId: row.requestId,
        status: "finished",
      };
    })
    .filter(Boolean);
}

export async function cancelGeneration(requestIdOrSweepId) {
  const done = beginCustomerOp();
  try {
    const sweep = sweeps.get(requestIdOrSweepId);
    if (sweep) {
      const cancelled = [];
      const stopping = [];
      for (const row of sweep.seeds) {
        const request = requests.get(row.requestId);
        if (!request) continue;
        if (request.status === "finished") continue;
        if (request.status === "failed") continue;
        if (markCancelled(request) || request.status === "cancelled") {
          cancelled.push({
            seed: row.seed,
            sequenceNumber: row.sequenceNumber,
            requestId: row.requestId,
            status: "cancelled",
          });
          stopping.push(request);
        }
      }
      pumpQueue();
      await Promise.all(stopping.map((request) => waitForCancelledWorker(request)));
      return okResult({
        sweepId: sweep.sweepId,
        status: "cancelled",
        finishedSeeds: finishedSweepSeeds(sweep),
        cancelledSeeds: cancelled,
      });
    }

    const request = requests.get(requestIdOrSweepId);
    if (!request) {
      return failResult("permanent", "unknown-request", `Unknown generation request ${requestIdOrSweepId}.`, {
        requestId: requestIdOrSweepId,
      });
    }
    if (request.status === "finished") {
      return okResult({
        requestId: request.requestId,
        sweepId: request.sweepId || undefined,
        status: "finished",
        held: request.held,
        finishedSeeds: [
          {
            seed: request.seed,
            sequenceNumber: request.sequenceNumber,
            requestId: request.requestId,
            status: "finished",
          },
        ],
      });
    }
    if (request.status === "failed") {
      return okResult({
        requestId: request.requestId,
        status: "failed",
        failure: request.failure,
      });
    }
    markCancelled(request);
    pumpQueue();
    await waitForCancelledWorker(request);
    return okResult({
      requestId: request.requestId,
      sweepId: request.sweepId || undefined,
      status: "cancelled",
      finishedSeeds: [],
      cancelledSeeds: [
        {
          seed: request.seed,
          sequenceNumber: request.sequenceNumber,
          requestId: request.requestId,
          status: "cancelled",
        },
      ],
    });
  } finally {
    done();
  }
}

export async function cancelSweep(id) {
  return cancelGeneration(id);
}

export async function releaseVolume(id) {
  const done = beginCustomerOp();
  try {
    const request = requests.get(id);
    if (!request) {
      return failResult("permanent", "unknown-request", `Unknown generation request ${id}.`, { requestId: id });
    }
    if (request.status !== "finished" || !request.held || !request.volume) {
      if (request.status === "finished" && !request.held && request.delivered) {
        return okResult({ requestId: request.requestId, status: "released", released: true });
      }
      return failResult(
        "permanent",
        "volume-not-delivered",
        `Volume for request ${id} has not been delivered to the caller.`,
        failureExtras(request),
      );
    }
    if (!request.delivered) {
      return failResult(
        "permanent",
        "volume-not-delivered",
        `Volume for request ${id} has not been delivered to the caller.`,
        failureExtras(request),
      );
    }
    request.held = false;
    request.volume = null;
    recordGenerationTelemetry({
      event: "volume-released",
      requestId: request.requestId,
      seed: request.seed,
    });
    return okResult({ requestId: request.requestId, status: "released", released: true });
  } finally {
    done();
  }
}

export async function waitForGenerationRequest(id, options = {}) {
  const request = requests.get(id);
  if (!request) {
    return failResult("permanent", "unknown-request", `Unknown generation request ${id}.`, { requestId: id });
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : GENERATE_BUDGET_MS + GENERATE_SETUP_BUDGET_MS;
  const started = Date.now();
  while (!isTerminal(request.status)) {
    if (Date.now() - started > timeoutMs) {
      return failResult(
        "transient",
        "generator-crash",
        `Timed out waiting for generation request ${id}.`,
        failureExtras(request),
      );
    }
    await new Promise((resolve) => {
      request.waiters.push(resolve);
      setTimeout(resolve, 100);
    });
  }
  if (request.status === "failed") return request.failure;
  if (request.status === "cancelled") {
    return okResult({
      requestId: request.requestId,
      sweepId: request.sweepId || undefined,
      status: "cancelled",
      seed: request.seed,
      packFolder: request.packFolder,
      region: { ...request.region },
      sequenceNumber: request.sequenceNumber ?? undefined,
    });
  }
  request.delivered = true;
  return okResult({
    requestId: request.requestId,
    sweepId: request.sweepId || undefined,
    status: "finished",
    volume: request.volume,
    seed: request.seed,
    packFolder: request.packFolder,
    region: { ...request.region },
    sequenceNumber: request.sequenceNumber ?? undefined,
    packContentHash: request.volume?.packContentHash,
    generationSource: request.volume?.generationSource,
    generationTimeMs: request.volume?.generationTimeMs,
  });
}

export function getGenerationRecord(id) {
  return requests.get(id) || null;
}

export function getGenerationWorkerBound() {
  return generationWorkerBound();
}

export {
  generationEvents,
  getGenerationEvents,
  detectGenerationEventGap,
  lastGenerationEventSequenceNumber,
};
