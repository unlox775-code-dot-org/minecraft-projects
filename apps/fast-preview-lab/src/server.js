import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appRoot, launchDefaults } from "./defaults.js";
import {
  clearIdeaBench,
  explainBiomePack,
  getExperiment,
  getPackSnapshotFile,
  getRuntimeStatus,
  ideaBenchStatus,
  listExperiments,
  listVanillaBiomes,
  listWriteHistory,
  prepareRuntime,
  proposeBiomePack,
  readPackFile,
  readVanillaBiome,
  recentLogs,
  saveExperiment,
  setupSnapshot,
  vanillaCacheStatus,
  writeBiomePack,
  drawPreviewFrame,
  exportPreviewPng,
  generateAndPreview,
  inspectPreviewBlock,
  loadFixturePreview,
  previewBlockVolume,
  previewGenerationSnapshot,
  previewRuntimeBadge,
  previewStatus,
  saveBlockVolume,
  startPreviewEvents,
  cancelSweep,
  declareSeeds,
  previewSeedSweep,
  refreshSweep,
  saveFinishedSweepVolumes,
  saveSeedFailure,
  selectSweepSeed,
  stepSweepSeed,
  sweepSeeds,
  sweepThumbnail,
  waitForSweep,
  experimentsStatus,
  getBlockVolume,
  inspectPack,
  recoverExperiments,
  reopenExperiment,
  startWatchExperiments,
  updateNotes,
  watchExperiments,
  handOffToMinecraftLab,
  handoffStatus,
} from "./operations.js";

const PUBLIC_ROOT = path.join(appRoot(), "public");
const SEARCH_FILE = path.join(appRoot(), "src", "search.js");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function send(res, status, body, headers = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, {
    "content-length": payload.length,
    ...headers,
  });
  res.end(payload);
}

function sendJson(res, status, value) {
  send(res, status, `${JSON.stringify(value)}\n`, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

function safePublicPath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const relative = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(PUBLIC_ROOT, `.${relative}`);
  if (resolved !== PUBLIC_ROOT && !resolved.startsWith(PUBLIC_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

async function serveStatic(req, res, urlPath) {
  if (urlPath === "/search.js") {
    const body = await fs.readFile(SEARCH_FILE);
    send(res, 200, body, { "content-type": MIME[".js"] });
    return;
  }
  const filePath = safePublicPath(urlPath);
  if (!filePath) {
    send(res, 403, "Forbidden");
    return;
  }
  try {
    const body = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    send(res, 200, body, { "content-type": MIME[ext] || "application/octet-stream" });
  } catch (error) {
    if (error?.code === "ENOENT") {
      send(res, 404, "Not found");
      return;
    }
    send(res, 500, "Could not read file");
  }
}

async function handleApi(req, res, url) {
  const defaults = launchDefaults();
  if (req.method === "GET" && url.pathname === "/api/defaults") {
    sendJson(res, 200, { ok: true, ...defaults });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/cache-status") {
    const minecraftVersion = url.searchParams.get("minecraftVersion") || defaults.minecraftVersion;
    sendJson(res, 200, await vanillaCacheStatus(minecraftVersion));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/setup") {
    sendJson(
      res,
      200,
      await setupSnapshot({
        minecraftVersion: url.searchParams.get("minecraftVersion") || defaults.minecraftVersion,
        cachePath: url.searchParams.get("cachePath") || defaults.cachePath,
        storePath: url.searchParams.get("storePath") || defaults.storePath,
      }),
    );
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/logs") {
    sendJson(res, 200, { ok: true, logs: recentLogs() });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/idea-bench") {
    sendJson(res, 200, ideaBenchStatus());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/preview-status") {
    sendJson(res, 200, previewStatus());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/preview-snapshot") {
    sendJson(res, 200, await previewGenerationSnapshot());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/sweep-status") {
    sendJson(res, 200, await refreshSweep());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/experiments-status") {
    sendJson(res, 200, experimentsStatus());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/handoff-status") {
    sendJson(res, 200, handoffStatus());
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/sweep-thumb") {
    const png = sweepThumbnail(url.searchParams.get("seed"));
    if (!png) {
      send(res, 404, "No thumbnail");
      return;
    }
    send(res, 200, png, { "content-type": "image/png", "cache-control": "no-store" });
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, failure: { kind: "permanent", code: "method-not-allowed", message: "Use POST." } });
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch {
    sendJson(res, 400, {
      ok: false,
      failure: { kind: "permanent", code: "invalid-json", message: "Request body is not JSON." },
    });
    return;
  }

  const minecraftVersion = body.minecraftVersion || defaults.minecraftVersion;
  const packFolder = body.packFolder || defaults.packFolder;
  const cachePath = body.cachePath || defaults.cachePath;
  const storePath = body.storePath || defaults.storePath;
  const workingPackFolder = body.packFolder || body.workingPackFolder || defaults.workingPackFolder;

  if (url.pathname === "/api/list-vanilla-biomes") {
    sendJson(res, 200, await listVanillaBiomes(minecraftVersion, packFolder));
    return;
  }
  if (url.pathname === "/api/read-vanilla-biome") {
    sendJson(res, 200, await readVanillaBiome(minecraftVersion, body.biomeName, packFolder));
    return;
  }
  if (url.pathname === "/api/read-pack-file") {
    sendJson(res, 200, await readPackFile(minecraftVersion, packFolder, body.relativePath));
    return;
  }
  if (url.pathname === "/api/runtime-status") {
    sendJson(res, 200, await getRuntimeStatus({ minecraftVersion, cachePath, jdkPath: body.jdkPath }));
    return;
  }
  if (url.pathname === "/api/prepare-runtime") {
    sendJson(
      res,
      200,
      await prepareRuntime({
        minecraftVersion,
        cachePath,
        jdkPath: body.jdkPath,
        downloadMissingGameFiles: body.downloadMissingGameFiles === true,
        downloadTimeoutMs: body.downloadTimeoutMs,
      }),
    );
    return;
  }
  if (url.pathname === "/api/write-history") {
    sendJson(res, 200, await listWriteHistory({ storePath, experimentId: body.experimentId }));
    return;
  }
  if (url.pathname === "/api/write-biome-pack") {
    sendJson(
      res,
      200,
      await writeBiomePack({
        minecraftVersion,
        packFolder: workingPackFolder,
        biomeIdea: body.biomeIdea ?? body.idea,
        biomeName: body.biomeName,
        namespace: body.namespace,
        baseBiome: body.baseBiome,
      }),
    );
    return;
  }
  if (url.pathname === "/api/explain-biome-pack") {
    sendJson(
      res,
      200,
      await explainBiomePack({
        minecraftVersion,
        packFolder: body.packFolder || workingPackFolder,
        biomeName: body.biomeName,
      }),
    );
    return;
  }
  if (url.pathname === "/api/propose-biome-pack") {
    sendJson(
      res,
      200,
      await proposeBiomePack({
        minecraftVersion,
        packFolder: workingPackFolder,
        biomeIdea: body.biomeIdea ?? body.idea,
        biomeName: body.biomeName,
        namespace: body.namespace,
        baseBiome: body.baseBiome,
        helperRewording: body.helperRewording,
        cachePath,
        seed: body.seed,
        region: body.region,
        generationDepth: body.generationDepth,
        jdkPath: body.jdkPath,
      }),
    );
    return;
  }
  if (url.pathname === "/api/save-experiment") {
    sendJson(
      res,
      200,
      await saveExperiment({
        storePath,
        idea: body.idea ?? body.biomeIdea,
        packSnapshotFolder: body.packSnapshotFolder || workingPackFolder,
        notes: body.notes,
        idempotencyKey: body.idempotencyKey,
        minecraftVersion,
        biomeName: body.biomeName,
      }),
    );
    return;
  }
  if (url.pathname === "/api/list-experiments") {
    sendJson(
      res,
      200,
      await listExperiments({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        filter: body.filter ?? "",
        sample: body.sample === true,
        background: body.background === true,
      }),
    );
    return;
  }
  if (url.pathname === "/api/get-experiment") {
    sendJson(
      res,
      200,
      await getExperiment({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        experimentId: body.experimentId,
        sample: body.sample === true,
      }),
    );
    return;
  }
  if (url.pathname === "/api/get-pack-snapshot-file") {
    sendJson(
      res,
      200,
      await getPackSnapshotFile({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        experimentId: body.experimentId,
        fileName: body.fileName,
      }),
    );
    return;
  }
  if (url.pathname === "/api/get-block-volume") {
    sendJson(
      res,
      200,
      await getBlockVolume({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        volumeId: body.volumeId,
      }),
    );
    return;
  }
  if (url.pathname === "/api/update-notes") {
    sendJson(
      res,
      200,
      await updateNotes({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        experimentId: body.experimentId,
        notes: body.notes,
        idempotencyKey: body.idempotencyKey,
      }),
    );
    return;
  }
  if (url.pathname === "/api/reopen-experiment") {
    sendJson(
      res,
      200,
      await reopenExperiment({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        experimentId: body.experimentId,
        minecraftVersion,
        seed: body.seed,
      }),
    );
    return;
  }
  if (url.pathname === "/api/watch-experiments") {
    sendJson(
      res,
      200,
      await watchExperiments({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        lastSeenSequenceNumber: body.lastSeenSequenceNumber,
      }),
    );
    return;
  }
  if (url.pathname === "/api/recover-experiments") {
    sendJson(
      res,
      200,
      await recoverExperiments({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        experimentId: body.experimentId,
        lastSeenSequenceNumber: body.lastSeenSequenceNumber,
        filter: body.filter ?? "",
      }),
    );
    return;
  }
  if (url.pathname === "/api/inspect-pack") {
    sendJson(res, 200, await inspectPack(minecraftVersion, body.packFolder || workingPackFolder, body.biomeName));
    return;
  }
  if (url.pathname === "/api/clear-idea-bench") {
    sendJson(res, 200, clearIdeaBench());
    return;
  }
  if (url.pathname === "/api/preview-runtime") {
    sendJson(
      res,
      200,
      await previewRuntimeBadge({
        minecraftVersion,
        cachePath,
        jdkPath: body.jdkPath,
      }),
    );
    return;
  }
  if (url.pathname === "/api/generate-and-preview") {
    sendJson(
      res,
      200,
      await generateAndPreview({
        minecraftVersion,
        cachePath,
        packFolder: body.packFolder || workingPackFolder,
        seed: body.seed,
        region: body.region,
        generationDepth: body.generationDepth,
        jdkPath: body.jdkPath,
        idempotencyKey: body.idempotencyKey,
        waitTimeoutMs: body.waitTimeoutMs,
        generateTimeoutMs: body.generateTimeoutMs,
        timeoutMs: body.timeoutMs,
      }),
    );
    return;
  }
  if (url.pathname === "/api/preview-block-volume") {
    sendJson(
      res,
      200,
      await previewBlockVolume({
        volume: body.volume,
        volumePath: body.volumePath || body.path,
        sample: body.sample === true,
      }),
    );
    return;
  }
  if (url.pathname === "/api/load-fixture-preview") {
    sendJson(res, 200, await loadFixturePreview({ volumePath: body.volumePath }));
    return;
  }
  if (url.pathname === "/api/inspect-preview-block") {
    sendJson(res, 200, await inspectPreviewBlock({ x: body.x, y: body.y, z: body.z }));
    return;
  }
  if (url.pathname === "/api/draw-preview-frame") {
    sendJson(
      res,
      200,
      drawPreviewFrame({
        surfaceOnly: body.surfaceOnly === true,
        sliceY: body.sliceY,
      }),
    );
    return;
  }
  if (url.pathname === "/api/save-block-volume") {
    sendJson(
      res,
      200,
      await saveBlockVolume({
        storePath,
        experimentId: body.experimentId,
        seed: body.seed,
        volumeFilePath: body.volumeFilePath,
        idempotencyKey: body.idempotencyKey,
        packSnapshotPath: body.packSnapshotPath,
        fromSweep: body.fromSweep === true,
      }),
    );
    return;
  }
  if (url.pathname === "/api/sweep-seeds") {
    sendJson(
      res,
      200,
      await sweepSeeds({
        minecraftVersion,
        cachePath,
        packFolder: body.packFolder || workingPackFolder,
        seedList: body.seedList,
        seed: body.seed,
        startSeed: body.startSeed,
        region: body.region,
        generationDepth: body.generationDepth,
        jdkPath: body.jdkPath,
        idempotencyKey: body.idempotencyKey,
        waitTimeoutMs: body.waitTimeoutMs,
        generateTimeoutMs: body.generateTimeoutMs,
        timeoutMs: body.timeoutMs,
        experimentId: body.experimentId,
        storePath,
        wait: body.wait === true,
      }),
    );
    return;
  }
  if (url.pathname === "/api/preview-seed-sweep") {
    sendJson(res, 200, await previewSeedSweep({ seed: body.seed }));
    return;
  }
  if (url.pathname === "/api/cancel-sweep") {
    sendJson(
      res,
      200,
      await cancelSweep({
        sweepId: body.sweepId,
        requestId: body.requestId,
        id: body.id,
      }),
    );
    return;
  }
  if (url.pathname === "/api/declare-seeds") {
    sendJson(
      res,
      200,
      await declareSeeds({
        storePath,
        experimentId: body.experimentId,
        seedList: body.seedList,
        idempotencyKey: body.idempotencyKey,
      }),
    );
    return;
  }
  if (url.pathname === "/api/save-seed-failure") {
    sendJson(
      res,
      200,
      await saveSeedFailure({
        storePath,
        experimentId: body.experimentId,
        seed: body.seed,
        reason: body.reason,
        idempotencyKey: body.idempotencyKey,
        packFolder: body.packFolder,
        region: body.region,
      }),
    );
    return;
  }
  if (url.pathname === "/api/save-finished-sweep-volumes") {
    sendJson(
      res,
      200,
      await saveFinishedSweepVolumes({
        storePath,
        experimentId: body.experimentId,
      }),
    );
    return;
  }
  if (url.pathname === "/api/select-sweep-seed") {
    sendJson(res, 200, await selectSweepSeed({ seed: body.seed }));
    return;
  }
  if (url.pathname === "/api/step-sweep-seed") {
    sendJson(res, 200, await stepSweepSeed(body.direction === -1 || body.direction === "previous" ? -1 : 1));
    return;
  }
  if (url.pathname === "/api/wait-for-sweep") {
    sendJson(res, 200, await waitForSweep({ timeoutMs: body.timeoutMs }));
    return;
  }
  if (url.pathname === "/api/hand-off-to-minecraft-lab") {
    sendJson(
      res,
      200,
      await handOffToMinecraftLab({
        storePath: body.sample === true ? defaults.sampleStorePath : storePath,
        experimentId: body.experimentId,
        seed: body.seed,
        packFolder: body.packFolder || workingPackFolder,
        minecraftLabUrl: body.minecraftLabUrl,
        openBrowser: body.openBrowser !== false,
      }),
    );
    return;
  }
  if (url.pathname === "/api/export-preview-png") {
    sendJson(
      res,
      200,
      await exportPreviewPng({
        pngPath: body.pngPath || body.path,
        surfaceOnly: body.surfaceOnly === true,
        sliceY: body.sliceY,
        seedSweep: body.seedSweep === true,
        kind: body.kind,
      }),
    );
    return;
  }

  sendJson(res, 404, { ok: false, failure: { kind: "permanent", code: "unknown-route", message: url.pathname } });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
        return;
      }
      await serveStatic(req, res, url.pathname);
    } catch (error) {
      sendJson(res, 500, {
        ok: false,
        failure: {
          kind: "transient",
          code: "app-request-failed",
          message: error?.message || "The app request failed.",
        },
      });
    }
  });
}

function openBrowser(url) {
  if (process.env.FAST_PREVIEW_LAB_NO_OPEN === "1") return;
  if (process.platform === "darwin") {
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  }
}

export function startServer({ port, host = "127.0.0.1" } = {}) {
  const server = createServer();
  const listenPort = port ?? Number(process.env.PORT || process.env.FAST_PREVIEW_LAB_PORT || 4173);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, host, () => {
      const address = server.address();
      const url = `http://${host}:${address.port}`;
      startPreviewEvents().catch(() => {});
      startWatchExperiments().catch(() => {});
      resolve({ server, url, port: address.port, host });
    });
  });
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const started = await startServer();
  process.stdout.write(`Fast Preview Lab\nOpen ${started.url}\nFirst screen: Vanilla Biomes\n`);
  openBrowser(started.url);
}
