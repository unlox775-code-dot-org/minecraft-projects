import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appRoot, defaultPort, launchDefaults } from "./defaults.js";
import {
  acceptLabEula,
  bootLab,
  cancelLabQueuedSession,
  checkRuntime,
  downloadMissingGameFiles,
  enterSpectator,
  explainPackForSession,
  labSnapshot,
  listSavedExperiments,
  loadExperimentForSession,
  readLabSession,
  readLabSessionLogs,
  readPackFileForSession,
  readPackForSession,
  receiveHandoff,
  recentHelperEvents,
  recentSessionEvents,
  recentStoreEvents,
  recordSessionHistory,
  recoverSavedExperiments,
  reopenLabSession,
  runtimeSetupScreen,
  sessionStatusScreen,
  startLabSession,
  startSessionScreen,
  stopLabSession,
  vanillaLaunchToken,
  watchSavedExperiments,
  watchSessionEvents,
} from "./operations.js";

const PUBLIC_ROOT = path.join(appRoot(), "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const sseClients = new Set();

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

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) {
    client.write(payload);
  }
}

function attachEventFanout() {
  watchSavedExperiments(launchDefaults().storePath, (event) => {
    broadcast({ channel: "experiments", event });
  }).catch(() => {});
  watchSessionEvents(undefined, (event) => {
    broadcast({ channel: "session", event });
  }).catch(() => {});
}

async function handleApi(req, res, url) {
  const defaults = launchDefaults();

  if (req.method === "GET" && url.pathname === "/api/defaults") {
    sendJson(res, 200, { ok: true, ...defaults });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ channel: "hello", snapshot: labSnapshot() })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/start-session") {
    sendJson(
      res,
      200,
      await startSessionScreen({
        storePath: url.searchParams.get("storePath") || defaults.storePath,
        cachePath: url.searchParams.get("cachePath") || defaults.cachePath,
        minecraftVersion: url.searchParams.get("minecraftVersion") || defaults.minecraftVersion,
        experimentId: url.searchParams.has("experimentId")
          ? url.searchParams.get("experimentId")
          : undefined,
        packFolder: url.searchParams.get("packFolder") || undefined,
        seed: url.searchParams.get("seed") || undefined,
        filter: url.searchParams.get("filter") || "",
        mode: url.searchParams.get("mode") || undefined,
      }),
    );
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/session-status") {
    sendJson(res, 200, await sessionStatusScreen(url.searchParams.get("sessionId") || undefined));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/runtime-setup") {
    sendJson(
      res,
      200,
      await runtimeSetupScreen({
        storePath: url.searchParams.get("storePath") || defaults.storePath,
        cachePath: url.searchParams.get("cachePath") || defaults.cachePath,
        minecraftVersion: url.searchParams.get("minecraftVersion") || defaults.minecraftVersion,
      }),
    );
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/lab-snapshot") {
    sendJson(res, 200, { ok: true, ...labSnapshot(), helperEvents: recentHelperEvents() });
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, failure: { class: "permanent", code: "method-not-allowed", message: "Use POST." } });
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch {
    sendJson(res, 400, {
      ok: false,
      failure: { class: "permanent", code: "invalid-json", message: "Request body is not JSON." },
    });
    return;
  }

  const storePath = body.storePath || defaults.storePath;
  const cachePath = body.cachePath || defaults.cachePath;
  const minecraftVersion = body.minecraftVersion || defaults.minecraftVersion;

  const routes = {
    "/api/check-runtime": () => checkRuntime(minecraftVersion, cachePath, { jdkPath: body.jdkPath }),
    "/api/recheck-runtime": () => checkRuntime(minecraftVersion, cachePath, { jdkPath: body.jdkPath }),
    "/api/download-game-files": () => downloadMissingGameFiles(minecraftVersion, cachePath),
    "/api/accept-eula": () => acceptLabEula(cachePath, body.confirmed === true),
    "/api/list-experiments": () => listSavedExperiments(storePath, body.filter ?? ""),
    "/api/load-experiment": () => loadExperimentForSession(storePath, body.experimentId),
    "/api/inspect-pack": () => readPackForSession(minecraftVersion, body.packFolder, body.biomeName ?? null),
    "/api/read-pack-file": () =>
      readPackFileForSession(minecraftVersion, body.packFolder, body.relativePath, {
        storePath,
        experimentId: body.experimentId,
      }),
    "/api/explain-pack": () => explainPackForSession(minecraftVersion, body.packFolder, body.biomeName ?? null),
    "/api/vanilla-token": () => vanillaLaunchToken(minecraftVersion),
    "/api/start-session": () =>
      startLabSession(
        body.packFolder,
        body.seed,
        body.mode || "server",
        body.worldSavePath,
        minecraftVersion,
        cachePath,
        body.requestId,
        {
          experimentId: body.experimentId,
          packSnapshotId: body.packSnapshotId,
          packSnapshotPath: body.packSnapshotPath,
          storePath,
        },
      ),
    "/api/read-session": () => readLabSession(body.sessionId, cachePath),
    "/api/read-logs": () => readLabSessionLogs(body.sessionId, body.maxLines),
    "/api/stop-session": () => stopLabSession(body.sessionId),
    "/api/spectator": () => enterSpectator(body.sessionId),
    "/api/reopen": () =>
      reopenLabSession({
        sessionId: body.sessionId,
        packFolder: body.packFolder,
        seed: body.seed,
        mode: body.mode,
        worldSavePath: body.worldSavePath,
        minecraftVersion,
        cachePath,
        requestId: body.requestId,
        experimentId: body.experimentId,
        packSnapshotId: body.packSnapshotId,
        packSnapshotPath: body.packSnapshotPath,
        storePath,
        waitForOutcome: body.waitForOutcome === true,
      }),
    "/api/handoff": () => receiveHandoff(storePath, body.experimentId, body.seed),
    "/api/cancel-queued": () => cancelLabQueuedSession(body.sessionId),
    "/api/record-history": () =>
      recordSessionHistory(storePath, body.experimentId, body.sessionPointer, body.idempotencyKey),
    "/api/recover-experiments": () => recoverSavedExperiments(storePath, body.experimentId),
    "/api/start-session-screen": () =>
      startSessionScreen({
        storePath,
        cachePath,
        minecraftVersion,
        experimentId: body.experimentId,
        packFolder: body.packFolder,
        seed: body.seed,
        filter: body.filter,
        mode: body.mode,
        clearExperiment: body.clearExperiment,
        keepSeed: body.keepSeed,
        jdkPath: body.jdkPath,
      }),
    "/api/session-events": () => ({
      ok: true,
      events: recentSessionEvents(),
      storeEvents: recentStoreEvents(),
      helperEvents: recentHelperEvents(),
    }),
  };

  const handler = routes[url.pathname];
  if (!handler) {
    sendJson(res, 404, { ok: false, failure: { class: "permanent", code: "not-found", message: "Unknown API route." } });
    return;
  }
  sendJson(res, 200, await handler());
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
          class: "transient",
          code: "app-request-failed",
          message: error?.message || "The app request failed.",
        },
      });
    }
  });
}

function openBrowser(url) {
  if (process.env.MINECRAFT_LAB_NO_OPEN === "1") return;
  if (process.platform === "darwin") {
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  }
}

export function startServer({ port, host = "127.0.0.1" } = {}) {
  const server = createServer();
  const listenPort = port ?? defaultPort();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, host, async () => {
      const address = server.address();
      const url = `http://${host}:${address.port}`;
      try {
        await bootLab({
          storePath: process.env.MINECRAFT_LAB_STORE,
          cachePath: process.env.MINECRAFT_LAB_CACHE,
        });
        attachEventFanout();
      } catch {
        // The first screen still names missing runtime or store pieces.
      }
      resolve({ server, url, port: address.port, host });
    });
  });
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const started = await startServer();
  process.stdout.write(`Minecraft Lab\nOpen ${started.url}\nFirst screen: Start Session\nViewport: 1280x800\n`);
  openBrowser(started.url);
}
