#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectEventGap,
  explainBiomePack,
  expectedVanillaCachePath,
  getVanillaCacheStatus,
  getVanillaGenerationSource,
  getWorldgenFilesEvents,
  getWorldgenFilesTelemetry,
  inspectPack,
  listVanillaBiomes,
  readPackFile,
  readVanillaBiome,
  sandboxPackFolder,
  subscribeWorldgenFiles,
  TARGET_MINECRAFT_VERSION,
  writeBiomePack,
} from "../index.js";
import {
  clearSandboxFolder,
  clearSimulatedTransientIoBusy,
  prepareSandboxFolder,
  runSandboxCleanup,
  simulateTransientIoBusy,
  waitForCustomerWrites,
} from "../src/runtime.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_ROOT = path.join(PACKAGE_ROOT, "isolation-demo", "public");
const FIXTURES = path.join(PACKAGE_ROOT, "fixtures");
const START_PORT = Number(process.env.WORLDGEN_FILES_DEMO_PORT || 8766);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const sseClients = new Set();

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

function defaultsFor(version = TARGET_MINECRAFT_VERSION) {
  return {
    minecraftVersion: version,
    packFolder: expectedVanillaCachePath(version),
    writeDestination: sandboxPackFolder(),
    sandboxFolder: sandboxPackFolder(),
    vanillaCache: expectedVanillaCachePath(version),
    namespace: "workshop",
    samplePack: path.join(FIXTURES, "complete-hill-pack"),
    incompletePack: path.join(FIXTURES, "write-incomplete"),
    unloadablePack: path.join(FIXTURES, "unloadable-missing-feature"),
    versionMismatchPack: path.join(FIXTURES, "version-mismatch"),
  };
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/defaults") {
    const version = url.searchParams.get("version") || TARGET_MINECRAFT_VERSION;
    const cache = await getVanillaCacheStatus(version);
    sendJson(res, 200, { ...defaultsFor(version), cache });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    const events = getWorldgenFilesEvents();
    sendJson(res, 200, { events, gap: detectEventGap(events) });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/telemetry") {
    sendJson(res, 200, { telemetry: getWorldgenFilesTelemetry() });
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

  if (req.method !== "POST") {
    sendJson(res, 404, { ok: false, failure: { code: "not-found", message: "Unknown demo route." } });
    return;
  }

  const body = await readBody(req);
  const version = body.minecraftVersion || TARGET_MINECRAFT_VERSION;
  const packFolder = body.packFolder;
  const biomeName = body.biomeName || null;

  if (url.pathname === "/api/list") {
    sendJson(res, 200, await listVanillaBiomes(version, packFolder));
    return;
  }
  if (url.pathname === "/api/read") {
    sendJson(res, 200, await readVanillaBiome(version, biomeName, packFolder));
    return;
  }
  if (url.pathname === "/api/write") {
    sendJson(
      res,
      200,
      await writeBiomePack({
        minecraftVersion: version,
        packFolder: body.writeDestination || body.packFolder,
        biomeIdea: body.biomeIdea ?? "",
        biomeName: body.biomeName || undefined,
        namespace: body.namespace || undefined,
        baseBiome: body.baseBiome || undefined,
      }),
    );
    return;
  }
  if (url.pathname === "/api/explain") {
    sendJson(res, 200, await explainBiomePack(version, packFolder, biomeName));
    return;
  }
  if (url.pathname === "/api/inspect") {
    sendJson(res, 200, await inspectPack(version, packFolder, biomeName));
    return;
  }
  if (url.pathname === "/api/read-file") {
    sendJson(res, 200, await readPackFile(version, packFolder, body.relativePath));
    return;
  }
  if (url.pathname === "/api/cache-status") {
    sendJson(res, 200, await getVanillaCacheStatus(version));
    return;
  }
  if (url.pathname === "/api/vanilla-source") {
    sendJson(res, 200, await getVanillaGenerationSource(version));
    return;
  }
  if (url.pathname === "/api/reset-wait") {
    const destination = body.writeDestination || sandboxPackFolder();
    const waited = await waitForCustomerWrites(destination);
    sendJson(res, 200, { ok: true, waited });
    return;
  }
  if (url.pathname === "/api/clear-sandbox") {
    sendJson(res, 200, await clearSandboxFolder());
    return;
  }
  if (url.pathname === "/api/simulate") {
    sendJson(res, 200, await runSimulation(body));
    return;
  }
  sendJson(res, 404, { ok: false, failure: { code: "not-found", message: "Unknown demo route." } });
}

async function runSimulation(body) {
  const name = body.name;
  const version = body.minecraftVersion || TARGET_MINECRAFT_VERSION;
  const defaults = defaultsFor(version);
  const cacheBefore = await getVanillaCacheStatus(version);

  const finish = async (result, extra = {}) => {
    const cacheAfter = await getVanillaCacheStatus(version);
    return {
      simulation: name,
      labeled: "SIMULATION",
      cacheUnchanged: cacheBefore.present === cacheAfter.present && cacheBefore.cachePath === cacheAfter.cachePath,
      result,
      ...extra,
    };
  };

  if (name === "missing-vanilla-cache") {
    const missing = path.join(PACKAGE_ROOT, ".local", `missing-cache-${Date.now()}`, version);
    const listed = await listVanillaBiomes(version, missing);
    const read = await readVanillaBiome(version, "minecraft:windswept_hills", missing);
    return finish({ listed, read });
  }
  if (name === "missing-pack-folder") {
    const missing = path.join(PACKAGE_ROOT, ".local", `missing-pack-${Date.now()}`);
    return finish(await listVanillaBiomes(version, missing));
  }
  if (name === "biome-not-found") {
    return finish(await readVanillaBiome(version, "minecraft:not_a_real_biome", defaults.packFolder));
  }
  if (name === "empty-idea") {
    return finish(
      await writeBiomePack({
        minecraftVersion: version,
        packFolder: defaults.sandboxFolder,
        biomeIdea: "   ",
      }),
    );
  }
  if (name === "write-into-vanilla-cache") {
    return finish(
      await writeBiomePack({
        minecraftVersion: version,
        packFolder: defaults.vanillaCache,
        biomeIdea: "hills a bit steeper and closer than vanilla hills, grass on top.",
        baseBiome: "minecraft:windswept_hills",
      }),
    );
  }
  if (name === "missing-referenced-feature") {
    const explained = await explainBiomePack(version, defaults.unloadablePack, "workshop:steep_hills");
    const inspected = await inspectPack(version, defaults.unloadablePack, "workshop:steep_hills");
    return finish({ explained, inspected });
  }
  if (name === "write-incomplete") {
    return finish(await inspectPack(version, defaults.incompletePack));
  }
  if (name === "path-outside-pack") {
    return finish(await readPackFile(version, defaults.samplePack, "../secret.json"));
  }
  if (name === "version-mismatch") {
    return finish(await inspectPack(version, defaults.versionMismatchPack));
  }
  if (name === "overlapping-writes") {
    const first = writeBiomePack({
      minecraftVersion: version,
      packFolder: defaults.sandboxFolder,
      biomeIdea: "hills a bit steeper and closer than vanilla hills, grass on top.",
      biomeName: "overlap_hills",
      baseBiome: "minecraft:windswept_hills",
    });
    const second = writeBiomePack({
      minecraftVersion: version,
      packFolder: defaults.sandboxFolder,
      biomeIdea: "hills a bit taller than vanilla hills, grass on top.",
      biomeName: "overlap_hills",
      baseBiome: "minecraft:windswept_hills",
    });
    const [one, two] = await Promise.all([first, second]);
    return finish({ one, two });
  }
  if (name === "read-during-write") {
    const write = writeBiomePack({
      minecraftVersion: version,
      packFolder: defaults.sandboxFolder,
      biomeIdea: "hills a bit steeper and closer than vanilla hills, grass on top.",
      biomeName: "during_write_hills",
      baseBiome: "minecraft:windswept_hills",
    });
    const inspected = inspectPack(version, defaults.sandboxFolder);
    const listed = listVanillaBiomes(version, defaults.sandboxFolder);
    const [writeResult, inspectResult, listResult] = await Promise.all([write, inspected, listed]);
    return finish({ writeResult, inspectResult, listResult });
  }
  if (name === "transient-io-busy") {
    simulateTransientIoBusy(80);
    try {
      const listed = await listVanillaBiomes(version, defaults.packFolder);
      return finish(listed, { retrying: true });
    } finally {
      clearSimulatedTransientIoBusy();
    }
  }
  if (name === "event-sequence-gap") {
    const before = getWorldgenFilesEvents();
    await listVanillaBiomes(version, defaults.packFolder);
    const after = getWorldgenFilesEvents();
    const dropped = after.filter((event) => event.sequence !== (before.at(-1)?.sequence || 0) + 1);
    const visible = before.concat(dropped.slice(1));
    return finish(
      { events: visible, gap: detectEventGap(visible), latest: after.at(-1) || null },
      { pausedSubscriber: true },
    );
  }
  if (name === "sandbox-cleanup-during-write") {
    const callerDest = body.callerDestination || path.join(PACKAGE_ROOT, ".local", `caller-dest-${Date.now()}`);
    fs.mkdirSync(callerDest, { recursive: true });
    const marker = path.join(callerDest, "keep-me.txt");
    fs.writeFileSync(marker, "caller destination stays\n");
    const write = writeBiomePack({
      minecraftVersion: version,
      packFolder: defaults.sandboxFolder,
      biomeIdea: "hills a bit steeper and closer than vanilla hills, grass on top.",
      biomeName: "cleanup_hills",
      baseBiome: "minecraft:windswept_hills",
    });
    const cleanup = runSandboxCleanup({ destinationFolder: callerDest });
    const [writeResult, cleanupResult] = await Promise.all([write, cleanup]);
    return finish({
      writeResult,
      cleanupResult,
      callerDestinationExists: fs.existsSync(marker),
    });
  }
  return {
    simulation: name,
    labeled: "SIMULATION",
    result: { ok: false, failure: { kind: "permanent", code: "unknown-simulation", message: `Unknown simulation ${name}.` } },
  };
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
      failure: { kind: "transient", code: "demo-server-error", message: error.message },
    });
  }
});

subscribeWorldgenFiles((event) => {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) client.write(payload);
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

await prepareSandboxFolder();
const port = await listen(START_PORT);
process.stdout.write(`Isolation Demo: http://127.0.0.1:${port}/\n`);
