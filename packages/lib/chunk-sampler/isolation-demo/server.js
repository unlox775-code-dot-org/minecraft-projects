#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  DEFAULT_REGION,
  QUEUE_CAPACITY,
  TARGET_MINECRAFT_VERSION,
  cancelGeneration,
  defaultCachePath,
  detectGenerationEventGap,
  fixturePackPath,
  fixtureVolumePath,
  generateBlockVolume,
  generationEvents,
  getBlockGrid,
  getGenerationEvents,
  getGenerationRequest,
  getGenerationSnapshot,
  getGenerationTelemetry,
  getRuntimeStatus,
  getSweepStatus,
  prepareRuntime,
  readBlock,
  readVolumeFile,
  releaseVolume,
  runCacheCleanup,
  summarizeBlockVolume,
  surfaceHeight,
  sweepSeeds,
  waitForGenerationRequest,
  writeSurfacePng,
  writeVolumeFile,
} from "../index.js";
import { simulateMissingSweepSequence } from "../src/generate.js";
import {
  armGeneratorCrashOnce,
  armGeneratorFailSeed,
  clearGeneratorFailSeeds,
  setGeneratorCrashAlways,
} from "../src/minecraft-generator.js";
import {
  PACKAGE_ROOT,
  PUBLIC_ROOT,
  START_PORT,
  demoDefaults,
  isFixturePack,
  parseRegion,
  parseSeedList,
  publicVolumeView,
  sequentialSeeds,
  serializeGrid,
} from "./defaults.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const UNLOADABLE_PACK = path.resolve(PACKAGE_ROOT, "../worldgen-files/fixtures/unloadable-missing-feature");
const sseClients = new Set();

const session = {
  displayedVolume: null,
  displayedGrid: null,
  displayedSummary: null,
  displayedRequestId: null,
  displayedSource: null,
  currentRequestId: null,
  currentSweepId: null,
  generateRequests: [],
  sweepRows: [],
  sandboxFolder: "",
  lastRuntime: null,
  lastExport: null,
  lastInspect: null,
  lastFailure: null,
  eventFeed: [],
  lastEventSequence: 0,
  dropNextEvent: false,
  receivedRequestIds: new Set(),
  displayedRequestIds: new Set(),
  heldVolumes: new Map(),
  simulationRunning: false,
};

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

function runtimeInputs(body = {}) {
  const defaults = demoDefaults();
  return {
    minecraftVersion: body.minecraftVersion || defaults.minecraftVersion,
    cachePath: body.cachePath || defaults.cachePath,
  };
}

function generateInputs(body = {}) {
  const defaults = demoDefaults();
  const region = parseRegion(body.region) || { ...DEFAULT_REGION };
  return {
    minecraftVersion: body.minecraftVersion || defaults.minecraftVersion,
    cachePath: body.cachePath || defaults.cachePath,
    packFolder: body.packFolder || defaults.packFolder,
    seed: body.seed == null || body.seed === "" ? defaults.seed : String(body.seed),
    region,
    generationDepth: body.generationDepth || defaults.generationDepth,
    waitTimeoutMs: body.waitTimeoutMs,
    generateTimeoutMs: body.generateTimeoutMs,
  };
}

function dataModeFor(packFolder) {
  return isFixturePack(packFolder) ? "fixture" : "real";
}

function bannerFor(packFolder, sandboxWrite = false) {
  if (sandboxWrite && session.sandboxFolder) {
    return { kind: "sandbox", text: "SANDBOX WRITE", packLabel: session.sandboxFolder };
  }
  if (isFixturePack(packFolder)) {
    return { kind: "sample", text: "SAMPLE DATA", packLabel: `FIXTURE ${fixturePackPath()}` };
  }
  return { kind: "real", text: "REAL PACK", packLabel: packFolder };
}

async function refreshRuntime(body = {}) {
  const result = await getRuntimeStatus(runtimeInputs(body));
  session.lastRuntime = result;
  return result;
}

function sessionSnapshot() {
  const defaults = demoDefaults();
  const packFolder = session.displayedVolume?.packFolder || defaults.packFolder;
  return {
    ok: true,
    defaults,
    runtime: session.lastRuntime,
    banner: bannerFor(packFolder, Boolean(session.lastExport)),
    dataMode: dataModeFor(packFolder),
    sandboxFolder: session.sandboxFolder,
    sandboxWriteEnabled: Boolean(session.sandboxFolder),
    currentRequestId: session.currentRequestId,
    currentSweepId: session.currentSweepId,
    generateRequests: session.generateRequests,
    sweepRows: session.sweepRows,
    displayed: session.displayedVolume
      ? {
          source: session.displayedSource,
          requestId: session.displayedRequestId,
          volume: publicVolumeView(session.displayedVolume),
          summary: session.displayedSummary,
          grid: session.displayedGrid,
        }
      : null,
    lastInspect: session.lastInspect,
    lastExport: session.lastExport,
    lastFailure: session.lastFailure,
    events: session.eventFeed,
    eventGap: detectGenerationEventGap(session.eventFeed),
  };
}

function sanitizeRequest(request) {
  if (!request || typeof request !== "object") return request;
  const copy = { ...request };
  if (copy.volume) copy.volume = publicVolumeView(copy.volume);
  if (copy.failure?.volume) copy.failure = { ...copy.failure, volume: publicVolumeView(copy.failure.volume) };
  return copy;
}

async function displayVolume(volume, { requestId = null, source = "generate" } = {}) {
  if (!volume) return { ok: false, reason: "No Block Volume to display." };
  const summary = await summarizeBlockVolume(volume);
  const grid = await getBlockGrid(volume);
  if (!summary.ok || !grid.ok) {
    session.lastFailure = summary.ok ? grid : summary;
    return summary.ok ? grid : summary;
  }
  const empty =
    Object.entries(summary.blockCounts || {}).every(([blockId, count]) => blockId === "minecraft:air" || count === 0) &&
    summary.minSurfaceHeight == null;
  if (empty) {
    session.lastFailure = {
      ok: false,
      class: "permanent",
      code: "invalid-volume",
      reason: "An empty volume is never shown as success.",
      packFolder: volume.packFolder,
      seed: volume.seed,
      region: volume.region,
    };
    return session.lastFailure;
  }
  session.displayedVolume = volume;
  session.displayedSummary = summary;
  session.displayedGrid = serializeGrid(grid);
  session.displayedRequestId = requestId;
  session.displayedSource = source;
  session.lastFailure = null;
  if (requestId) {
    session.receivedRequestIds.add(requestId);
    session.displayedRequestIds.add(requestId);
    session.heldVolumes.set(requestId, volume);
    await releaseVolume(requestId);
  }
  return { ok: true, summary, grid: session.displayedGrid, volume: publicVolumeView(volume) };
}

async function receiveFinishedRequest(requestId, { display = true } = {}) {
  const request = await getGenerationRequest(requestId);
  if (!request.ok) return sanitizeRequest(request);
  if (request.status === "finished" && request.volume) {
    session.receivedRequestIds.add(requestId);
    session.heldVolumes.set(requestId, request.volume);
    if (display) {
      await displayVolume(request.volume, { requestId, source: request.sweepId ? "sweep" : "generate" });
    }
  }
  return sanitizeRequest(request);
}

function noteEvent(event) {
  if (session.dropNextEvent) {
    session.dropNextEvent = false;
    return;
  }
  const lastSeen = session.eventFeed.length ? session.eventFeed[session.eventFeed.length - 1].eventSequenceNumber : 0;
  const delivered = { ...event };
  if (event.eventSequenceNumber !== lastSeen + 1 && !(lastSeen === 0 && event.eventSequenceNumber === 1)) {
    const from = lastSeen + 1;
    const to = event.eventSequenceNumber - 1;
    delivered.gap = { from, to, missing: from === to ? String(from) : `${from}-${to}` };
  }
  session.eventFeed.push(delivered);
  session.lastEventSequence = event.eventSequenceNumber;
  const payload = `data: ${JSON.stringify(delivered)}\n\n`;
  for (const client of sseClients) client.write(payload);
}

async function watchEvents() {
  const stream = await generationEvents();
  for await (const event of stream) {
    noteEvent(event);
    if (event.type === "volume-ready" && event.requestId) {
      const current = session.generateRequests.find((row) => row.requestId === event.requestId);
      if (current) current.status = "finished";
      const sweepRow = session.sweepRows.find((row) => row.requestId === event.requestId);
      if (sweepRow) sweepRow.status = "finished";
      if (!event.sweepId) {
        await receiveFinishedRequest(event.requestId, { display: true });
      }
    }
    if (event.type === "volume-failed" && event.requestId) {
      const current = session.generateRequests.find((row) => row.requestId === event.requestId);
      if (current) {
        current.status = "failed";
        current.failure = event.failure || { class: event.class, code: event.code, reason: event.reason };
      }
      const sweepRow = session.sweepRows.find((row) => row.requestId === event.requestId);
      if (sweepRow) {
        sweepRow.status = "failed";
        sweepRow.failure = event.failure || {
          class: event.class,
          code: event.code,
          reason: event.reason,
          packFolder: event.packFolder,
          seed: event.seed,
          region: event.region,
        };
      }
      session.lastFailure = event.failure || event;
    }
    if (event.type === "sweep-progress" && event.requestId) {
      const current = session.generateRequests.find((row) => row.requestId === event.requestId);
      if (current && event.status) current.status = event.status;
      const sweepRow = session.sweepRows.find((row) => row.requestId === event.requestId);
      if (sweepRow && event.status) sweepRow.status = event.status;
    }
  }
}

async function requireReady(body) {
  const runtime = await refreshRuntime(body);
  if (runtime.status !== "ready") {
    return {
      ok: false,
      blocked: true,
      class: "setup",
      code: runtime.code || runtime.status,
      reason: runtime.reason || `Generation stays blocked until readiness is real (${runtime.status}).`,
      runtime,
    };
  }
  return null;
}

function sandboxTarget(filename) {
  if (!session.sandboxFolder) {
    return {
      ok: false,
      class: "permanent",
      code: "sandbox-path-required",
      reason: "Sandbox export stays off until an output path is chosen.",
    };
  }
  return { ok: true, outputPath: path.join(session.sandboxFolder, filename) };
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/defaults") {
    const runtime = await refreshRuntime();
    sendJson(res, 200, { ...demoDefaults(), runtime, banner: bannerFor(fixturePackPath()) });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/session") {
    await refreshRuntime();
    sendJson(res, 200, sessionSnapshot());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/runtime") {
    sendJson(res, 200, await refreshRuntime({
      minecraftVersion: url.searchParams.get("version") || undefined,
      cachePath: url.searchParams.get("cache") || undefined,
    }));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    const events = session.eventFeed.length ? session.eventFeed : getGenerationEvents();
    sendJson(res, 200, { events, gap: detectGenerationEventGap(events) });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/telemetry") {
    sendJson(res, 200, {
      telemetry: getGenerationTelemetry(),
      snapshot: await getGenerationSnapshot(),
      logHint: "chunk-sampler writes generation telemetry to the demo process stderr.",
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/snapshot") {
    sendJson(res, 200, await getGenerationSnapshot());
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
  if (req.method === "GET" && url.pathname === "/api/request") {
    const requestId = url.searchParams.get("id");
    sendJson(res, 200, sanitizeRequest(await getGenerationRequest(requestId)));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/sweep-status") {
    sendJson(res, 200, await getSweepStatus(url.searchParams.get("id")));
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 404, { ok: false, failure: { code: "not-found", reason: "Unknown demo route." } });
    return;
  }

  const body = await readBody(req);

  if (url.pathname === "/api/prepare") {
    const download = body.downloadMissingGameFiles === true || body.download === true;
    const result = await prepareRuntime({
      ...runtimeInputs(body),
      downloadMissingGameFiles: download,
    });
    session.lastRuntime = result;
    sendJson(res, 200, result);
    return;
  }
  if (url.pathname === "/api/check-runtime") {
    sendJson(res, 200, await refreshRuntime(body));
    return;
  }
  if (url.pathname === "/api/generate") {
    const blocked = await requireReady(body);
    if (blocked) {
      sendJson(res, 200, blocked);
      return;
    }
    const accepted = await generateBlockVolume(generateInputs(body));
    if (accepted.ok) {
      session.currentRequestId = accepted.requestId;
      session.generateRequests.push({
        requestId: accepted.requestId,
        seed: accepted.seed,
        status: accepted.status,
        packFolder: accepted.packFolder,
        region: accepted.region,
      });
    } else {
      session.lastFailure = accepted;
    }
    sendJson(res, 200, accepted);
    return;
  }
  if (url.pathname === "/api/sweep") {
    const blocked = await requireReady(body);
    if (blocked) {
      sendJson(res, 200, blocked);
      return;
    }
    const inputs = generateInputs(body);
    const seedList = parseSeedList(body.seedList || body.seeds, inputs.seed);
    const accepted = await sweepSeeds({ ...inputs, seedList });
    if (accepted.ok) {
      session.currentSweepId = accepted.sweepId;
      session.sweepRows = accepted.seeds.map((row) => ({
        ...row,
        status: accepted.status === "queued" ? "queued" : "queued",
        packFolder: accepted.packFolder,
        region: accepted.region,
      }));
    } else {
      session.lastFailure = accepted;
    }
    sendJson(res, 200, accepted);
    return;
  }
  if (url.pathname === "/api/cancel") {
    const id = body.requestId || body.sweepId || session.currentSweepId || session.currentRequestId;
    const result = await cancelGeneration(id);
    sendJson(res, 200, result);
    return;
  }
  if (url.pathname === "/api/poll-request") {
    const requestId = body.requestId || session.currentRequestId;
    const live = await getGenerationRequest(requestId);
    if (live.ok && live.status === "finished" && live.volume && body.display !== false) {
      session.heldVolumes.set(requestId, live.volume);
      await displayVolume(live.volume, { requestId, source: live.sweepId ? "sweep" : "generate" });
    }
    sendJson(res, 200, { request: sanitizeRequest(live), session: sessionSnapshot() });
    return;
  }
  if (url.pathname === "/api/poll-sweep") {
    const sweepId = body.sweepId || session.currentSweepId;
    const status = await getSweepStatus(sweepId);
    if (status.ok) {
      for (const row of status.seeds) {
        const existing = session.sweepRows.find((item) => item.requestId === row.requestId);
        if (existing) existing.status = row.status;
        else session.sweepRows.push(row);
        if (row.status === "failed" || row.status === "finished") {
          const request = await getGenerationRequest(row.requestId);
          if (existing && row.status === "failed") existing.failure = request.failure || request;
          if (request.volume) session.heldVolumes.set(row.requestId, request.volume);
        }
      }
    }
    sendJson(res, 200, { status, session: sessionSnapshot() });
    return;
  }
  if (url.pathname === "/api/select-seed") {
    const request = await receiveFinishedRequest(body.requestId, { display: true });
    sendJson(res, 200, { request, session: sessionSnapshot() });
    return;
  }
  if (url.pathname === "/api/inspect") {
    if (!session.displayedVolume) {
      sendJson(res, 200, { ok: false, reason: "Generate or load a volume before inspecting a cell." });
      return;
    }
    const x = Number(body.x);
    const z = Number(body.z);
    const height = await surfaceHeight(session.displayedVolume, x, z);
    const y = Number.isInteger(body.y) ? Number(body.y) : height.height;
    const block = y == null ? { ok: true, blockId: "minecraft:air", x, y: null, z } : await readBlock(session.displayedVolume, x, y, z);
    session.lastInspect = { x, y, z, block, height };
    sendJson(res, 200, session.lastInspect);
    return;
  }
  if (url.pathname === "/api/load-volume") {
    const volumePath = body.path || body.volumePath || fixtureVolumePath();
    const loaded = await readVolumeFile(volumePath);
    if (!loaded.ok) {
      session.lastFailure = loaded;
      sendJson(res, 200, loaded);
      return;
    }
    const displayed = await displayVolume(loaded.volume, { source: "load" });
    sendJson(res, 200, { ...loaded, displayed, session: sessionSnapshot() });
    return;
  }
  if (url.pathname === "/api/choose-sandbox") {
    session.sandboxFolder = body.path || body.sandboxFolder || "";
    session.lastExport = null;
    sendJson(res, 200, {
      ok: true,
      sandboxFolder: session.sandboxFolder,
      sandboxWriteEnabled: Boolean(session.sandboxFolder),
      banner: session.sandboxFolder ? bannerFor(session.displayedVolume?.packFolder, true) : bannerFor(fixturePackPath()),
    });
    return;
  }
  if (url.pathname === "/api/export-volume") {
    const seed = session.displayedVolume?.seed || "volume";
    const target = sandboxTarget(`volume-seed-${seed}.chunkvol`);
    if (!target.ok) {
      sendJson(res, 200, target);
      return;
    }
    if (!session.displayedVolume) {
      sendJson(res, 200, { ok: false, reason: "No Block Volume is loaded to export." });
      return;
    }
    fs.mkdirSync(session.sandboxFolder, { recursive: true });
    const written = await writeVolumeFile(session.displayedVolume, target.outputPath);
    session.lastExport = written.ok ? { kind: "volume", path: written.volumePath || target.outputPath, contentHash: written.contentHash } : written;
    sendJson(res, 200, {
      ok: written.ok,
      volumePath: written.volumePath || written.path || null,
      contentHash: written.contentHash || null,
      failure: written.failure || null,
      reason: written.reason || null,
      sandbox: true,
      banner: "SANDBOX WRITE",
    });
    return;
  }
  if (url.pathname === "/api/export-png") {
    const seed = session.displayedVolume?.seed || "volume";
    const target = sandboxTarget(`volume-seed-${seed}.png`);
    if (!target.ok) {
      sendJson(res, 200, target);
      return;
    }
    if (!session.displayedVolume) {
      sendJson(res, 200, { ok: false, reason: "No Block Volume is loaded to export." });
      return;
    }
    fs.mkdirSync(session.sandboxFolder, { recursive: true });
    const written = await writeSurfacePng(session.displayedVolume, target.outputPath);
    if (!written.ok) {
      sendJson(res, 200, { ...written, volumeAvailable: true });
      return;
    }
    session.lastExport = { kind: "png", path: written.pngPath || target.outputPath };
    sendJson(res, 200, {
      ok: true,
      pngPath: written.pngPath || target.outputPath,
      sandbox: true,
      banner: "SANDBOX WRITE",
      volumeAvailable: true,
    });
    return;
  }
  if (url.pathname === "/api/reset") {
    sendJson(res, 200, await resetSession(body));
    return;
  }
  if (url.pathname === "/api/simulate") {
    sendJson(res, 200, await runSimulation(body));
    return;
  }
  sendJson(res, 404, { ok: false, failure: { code: "not-found", reason: "Unknown demo route." } });
}

async function resetSession(body = {}) {
  const snapshot = await getGenerationSnapshot();
  if (session.currentSweepId) await cancelGeneration(session.currentSweepId);
  if (session.currentRequestId) await cancelGeneration(session.currentRequestId);
  for (const held of snapshot.heldVolumes || []) {
    if (session.displayedRequestIds.has(held.requestId) && session.receivedRequestIds.has(held.requestId)) {
      await releaseVolume(held.requestId);
    }
  }
  session.displayedVolume = null;
  session.displayedGrid = null;
  session.displayedSummary = null;
  session.displayedRequestId = null;
  session.displayedSource = null;
  session.currentRequestId = null;
  session.currentSweepId = null;
  session.generateRequests = [];
  session.sweepRows = [];
  session.sandboxFolder = "";
  session.lastExport = null;
  session.lastInspect = null;
  session.lastFailure = null;
  session.eventFeed = [];
  session.lastEventSequence = 0;
  session.dropNextEvent = false;
  session.receivedRequestIds = new Set();
  session.displayedRequestIds = new Set();
  session.heldVolumes = new Map();
  const runtime = await refreshRuntime(body);
  return {
    ok: true,
    defaults: demoDefaults(),
    runtime,
    banner: bannerFor(fixturePackPath()),
    heldUntilReceipt: (await getGenerationSnapshot()).heldVolumes,
    cacheUntouched: true,
    eulaUntouched: true,
  };
}

async function runSimulation(body) {
  const name = body.name;
  if (session.simulationRunning) {
    return {
      simulation: name,
      labeled: "SIMULATION",
      ok: false,
      refused: true,
      reason: "One SIMULATION run at a time.",
    };
  }
  session.simulationRunning = true;
  const runtimeBefore = await getRuntimeStatus({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: defaultCachePath(),
  });
  const finish = async (result, extra = {}) => {
    const runtimeAfter = await getRuntimeStatus({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: defaultCachePath(),
    });
    session.simulationRunning = false;
    clearGeneratorFailSeeds();
    setGeneratorCrashAlways(false);
    return {
      simulation: name,
      labeled: "SIMULATION",
      runtimeUnchanged: runtimeBefore.status === runtimeAfter.status,
      runtime: runtimeAfter,
      result,
      ...extra,
    };
  };

  try {
    if (name === "missing-pack-folder" || name === "pack-failed-to-load") {
      const ready = await getRuntimeStatus(runtimeInputs(body));
      if (ready.status !== "ready") {
        return finish({
          ok: false,
          refused: true,
          class: "setup",
          code: ready.code || ready.status,
          reason: `SIMULATION ${name} needs a ready runtime so the pack failure is the named result. Current answer: ${ready.status}.`,
        });
      }
      const packFolder =
        name === "missing-pack-folder"
          ? path.join(PACKAGE_ROOT, ".local", `missing-pack-${Date.now()}`)
          : UNLOADABLE_PACK;
      const accepted = await generateBlockVolume({
        ...generateInputs(body),
        packFolder,
      });
      const finished = accepted.ok ? await waitForGenerationRequest(accepted.requestId, { timeoutMs: 60_000 }) : accepted;
      return finish({ accepted, finished });
    }
    if (name === "region-too-large") {
      const accepted = await generateBlockVolume({
        ...generateInputs(body),
        region: { originX: 0, originY: 0, originZ: 0, sizeX: 65, sizeY: 64, sizeZ: 32 },
      });
      return finish(accepted);
    }
    if (name === "event-sequence-gap") {
      session.dropNextEvent = true;
      const runtime = await getRuntimeStatus(runtimeInputs(body));
      return finish(
        { dropped: true, gapHint: "The next generation event is omitted from the demo feed so the following event names the missing range." },
        { runtimeStillReal: runtime.status },
      );
    }
    if (name === "queue-wait-busy") {
      const fillers = [];
      const busyCache = path.join(PACKAGE_ROOT, ".local", `sim-busy-cache-${Date.now()}`);
      fs.mkdirSync(busyCache, { recursive: true });
      for (let index = 0; index < QUEUE_CAPACITY; index += 1) {
        fillers.push(
          generateBlockVolume({
            minecraftVersion: TARGET_MINECRAFT_VERSION,
            cachePath: busyCache,
            packFolder: fixturePackPath(),
            seed: String(index + 1),
            region: DEFAULT_REGION,
            waitTimeoutMs: 2_500,
          }),
        );
      }
      const accepted = await Promise.all(fillers);
      const busy = await generateBlockVolume({
        minecraftVersion: TARGET_MINECRAFT_VERSION,
        cachePath: busyCache,
        packFolder: fixturePackPath(),
        seed: "99",
        region: DEFAULT_REGION,
        waitTimeoutMs: 400,
      });
      const second = accepted[1];
      for (const row of accepted) {
        if (row.requestId) await cancelGeneration(row.requestId);
      }
      return finish({
        firstAccepted: accepted[0],
        secondAccepted: second,
        busy,
        queuedOrAccepted: accepted.filter((row) => row.ok).length,
      });
    }

    const ready = await getRuntimeStatus(runtimeInputs(body));
    if (ready.status !== "ready" && ["one-seed-fails", "generator-crash", "cleanup-during-generate"].includes(name)) {
      return finish({
        ok: false,
        refused: true,
        class: "setup",
        code: ready.code || ready.status,
        reason: `SIMULATION ${name} needs a ready runtime. Current machine answer: ${ready.status}.`,
      });
    }

    if (name === "one-seed-fails") {
      const failSeed = String(body.failSeed || "43");
      armGeneratorFailSeed(failSeed);
      const accepted = await sweepSeeds({
        ...generateInputs(body),
        seedList: parseSeedList(body.seedList || `42,${failSeed},44`),
      });
      const rows = [];
      if (accepted.ok) {
        for (const row of accepted.seeds) {
          const finished = await waitForGenerationRequest(row.requestId, { timeoutMs: 180_000 });
          rows.push({ ...row, finished });
        }
      }
      return finish({ accepted, rows });
    }
    if (name === "generator-crash") {
      armGeneratorCrashOnce();
      const accepted = await generateBlockVolume(generateInputs(body));
      const finished = accepted.ok ? await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 }) : accepted;
      const telemetry = getGenerationTelemetry().filter((line) => line.requestId === accepted.requestId);
      return finish({ accepted, finished, retries: telemetry.filter((line) => line.event === "retry") });
    }
    if (name === "cleanup-during-generate") {
      const accepted = await generateBlockVolume(generateInputs(body));
      const cleanup = runCacheCleanup({ cachePath: runtimeInputs(body).cachePath });
      const finished = accepted.ok ? waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 }) : Promise.resolve(accepted);
      const [cleanupResult, finishedResult] = await Promise.all([cleanup, finished]);
      let held = null;
      if (accepted.requestId) held = await getGenerationRequest(accepted.requestId);
      return finish({ accepted, cleanupResult, finished: finishedResult, held });
    }
    if (name === "missing-sweep-sequence") {
      const accepted = await sweepSeeds({
        ...generateInputs(body),
        seedList: parseSeedList(body.seedList || "42,43,44"),
      });
      if (!accepted.ok) return finish(accepted);
      for (const row of accepted.seeds) {
        await waitForGenerationRequest(row.requestId, { timeoutMs: 180_000 });
      }
      simulateMissingSweepSequence(accepted.sweepId, 2);
      const status = await getSweepStatus(accepted.sweepId);
      return finish({ accepted, status });
    }
    return finish({
      ok: false,
      failure: { class: "permanent", code: "unknown-simulation", reason: `Unknown simulation ${name}.` },
    });
  } catch (error) {
    return finish({
      ok: false,
      failure: { class: "transient", code: "simulation-error", reason: error.message },
    });
  }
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
      failure: { class: "transient", code: "demo-server-error", reason: error.message },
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

watchEvents().catch((error) => {
  process.stderr.write(`generationEvents watcher stopped: ${error?.stack || error}\n`);
});

await refreshRuntime();
const port = await listen(START_PORT);
process.stdout.write(`Isolation Demo: http://127.0.0.1:${port}/\n`);
