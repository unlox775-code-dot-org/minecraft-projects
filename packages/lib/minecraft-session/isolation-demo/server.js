#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  cancelQueuedSession,
  captureSessionView,
  defaultCachePath,
  enableSessionFaultInjection,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
  openSpectator,
  prepareRuntime,
  runCacheCleanup,
  sessionEvents,
  startMinecraftSession,
  stopMinecraftSession,
} from "../index.js";
import {
  FIXTURE_PACK,
  INCOMPLETE_PACK,
  PUBLIC_ROOT,
  REAL_PACK_CANDIDATE,
  START_PORT,
  bannersFor,
  demoDefaults,
  isFixturePack,
} from "./defaults.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
};

const sseClients = new Set();
const events = [];
let lastSequence = 0;
let unsubscribe = null;

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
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

function focusFrom(body = {}) {
  const defaults = demoDefaults();
  const packFolder = body.packFolder ? path.resolve(body.packFolder) : FIXTURE_PACK;
  return {
    minecraftVersion: body.minecraftVersion || defaults.minecraftVersion,
    cachePath: body.cachePath ? path.resolve(body.cachePath) : defaults.cachePath,
    packFolder,
    seed: body.seed == null || body.seed === "" ? defaults.seed : String(body.seed),
    mode: body.mode === "server" ? "server" : "client",
    worldSavePath: body.worldSavePath ? path.resolve(body.worldSavePath) : "",
    sessionId: body.sessionId || "",
  };
}

function ensureEvents() {
  if (unsubscribe) return;
  unsubscribe = sessionEvents({
    onEvent: (record) => {
      events.push(record);
      if (typeof record.sequenceNumber === "number") {
        lastSequence = Math.max(lastSequence, record.sequenceNumber);
      }
      for (const client of sseClients) {
        client.write(`data: ${JSON.stringify(record)}\n\n`);
      }
    },
  });
}

async function snapshotBundle(focus) {
  const session = await getMinecraftSession({
    sessionId: focus.sessionId || undefined,
    cachePath: focus.cachePath,
  });
  const diagnostics = session.sessionId
    ? await getSessionDiagnostics({ sessionId: session.sessionId, cachePath: focus.cachePath })
    : await getSessionDiagnostics({ cachePath: focus.cachePath });
  return {
    session,
    diagnostics,
    banners: bannersFor({
      packFolder: focus.packFolder,
      worldSavePath: focus.worldSavePath,
      worldPath: session.worldPath,
      state: session.state,
    }),
    lastSequence,
    gap: detectGap(),
  };
}

function detectGap() {
  const numbers = events.map((event) => event.sequenceNumber).filter((value) => typeof value === "number");
  for (let i = 1; i < numbers.length; i += 1) {
    if (numbers[i] > numbers[i - 1] + 1) {
      return { from: numbers[i - 1], to: numbers[i] };
    }
  }
  return null;
}

async function handleApi(req, res, url) {
  ensureEvents();
  if (req.method === "GET" && url.pathname === "/api/defaults") {
    sendJson(res, 200, { ok: true, defaults: demoDefaults(), eula: "https://aka.ms/MinecraftEULA" });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ type: "hello", lastSequence })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/state") {
    const focus = focusFrom(Object.fromEntries(url.searchParams.entries()));
    sendJson(res, 200, { ok: true, ...(await snapshotBundle(focus)), events });
    return;
  }

  const body = req.method === "POST" ? await readBody(req) : {};
  const focus = focusFrom(body);

  if (url.pathname === "/api/recheck") {
    const runtime = await prepareRuntime({
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      downloadMissingGameFiles: false,
    });
    sendJson(res, 200, { ok: true, runtime, ...(await snapshotBundle(focus)) });
    return;
  }
  if (url.pathname === "/api/download") {
    const runtime = await prepareRuntime({
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      downloadMissingGameFiles: true,
    });
    sendJson(res, 200, { ok: runtime.ok !== false, runtime, ...(await snapshotBundle(focus)) });
    return;
  }
  if (url.pathname === "/api/eula") {
    const accepted = await acceptRuntimeEula({ cachePath: focus.cachePath, confirmed: body.confirmed === true });
    sendJson(res, 200, { ...accepted, ...(await snapshotBundle(focus)) });
    return;
  }
  if (url.pathname === "/api/start") {
    const started = await startMinecraftSession({
      packFolder: focus.packFolder,
      seed: focus.seed,
      mode: focus.mode,
      worldSavePath: focus.worldSavePath || undefined,
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: body.requestId || `demo-${Date.now()}`,
    });
    sendJson(res, 200, { start: started, ...(await snapshotBundle({ ...focus, sessionId: started.sessionId || focus.sessionId })) });
    return;
  }
  if (url.pathname === "/api/spectator") {
    const sessionId = focus.sessionId || (await getMinecraftSession({ cachePath: focus.cachePath })).sessionId;
    const spectator = await openSpectator({ sessionId, cachePath: focus.cachePath });
    sendJson(res, 200, { spectator, ...(await snapshotBundle({ ...focus, sessionId })) });
    return;
  }
  if (url.pathname === "/api/stop") {
    const sessionId = focus.sessionId || (await getMinecraftSession({ cachePath: focus.cachePath })).sessionId;
    const stopped = await stopMinecraftSession({ sessionId, cachePath: focus.cachePath });
    sendJson(res, 200, { stop: stopped, ...(await snapshotBundle({ ...focus, sessionId })) });
    return;
  }
  if (url.pathname === "/api/inspect") {
    sendJson(res, 200, { ok: true, ...(await snapshotBundle(focus)), events });
    return;
  }
  if (url.pathname === "/api/logs") {
    const sessionId = focus.sessionId || (await getMinecraftSession({ cachePath: focus.cachePath })).sessionId;
    const logs = await getSessionLogs({ sessionId, cachePath: focus.cachePath, maxLines: 200 });
    sendJson(res, 200, { logs, ...(await snapshotBundle({ ...focus, sessionId })) });
    return;
  }
  if (url.pathname === "/api/capture") {
    const sessionId = focus.sessionId || (await getMinecraftSession({ cachePath: focus.cachePath })).sessionId;
    const outputImagePath = body.outputImagePath
      || path.join(focus.cachePath, "sessions", `${sessionId || "capture"}.png`);
    const capture = await captureSessionView({ sessionId, outputImagePath, cachePath: focus.cachePath });
    sendJson(res, 200, { capture, ...(await snapshotBundle({ ...focus, sessionId })) });
    return;
  }
  if (url.pathname === "/api/cancel") {
    const sessionId = focus.sessionId || (await getMinecraftSession({ cachePath: focus.cachePath })).sessionId;
    const cancelled = await cancelQueuedSession({ sessionId, cachePath: focus.cachePath });
    sendJson(res, 200, { cancelled, ...(await snapshotBundle({ ...focus, sessionId })) });
    return;
  }
  if (url.pathname === "/api/reset") {
    const live = await getMinecraftSession({ cachePath: focus.cachePath });
    let stopped = null;
    if (live.ok && ["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(live.state)) {
      if (live.state === "queued") stopped = await cancelQueuedSession({ sessionId: live.sessionId, cachePath: focus.cachePath });
      else stopped = await stopMinecraftSession({ sessionId: live.sessionId, cachePath: focus.cachePath });
    }
    await enableSessionFaultInjection(null);
    events.length = 0;
    lastSequence = 0;
    sendJson(res, 200, {
      ok: true,
      stopped,
      defaults: demoDefaults(),
      worldKept: live.worldPath || null,
    });
    return;
  }
  if (url.pathname === "/api/delete-world") {
    const target = body.worldPath ? path.resolve(body.worldPath) : "";
    if (!target || body.confirmed !== true) {
      sendJson(res, 200, { ok: false, error: { class: "permanent", code: "delete-not-confirmed", message: "Delete needs a named path and confirmation." } });
      return;
    }
    if (body.realWorldSave === true && body.confirmRealWorldSave !== true) {
      sendJson(res, 200, { ok: false, error: { class: "permanent", code: "real-world-delete-not-confirmed", message: "REAL WORLD SAVE delete needs a second confirmation." } });
      return;
    }
    fs.rmSync(target, { recursive: true, force: true });
    sendJson(res, 200, { ok: true, deleted: target });
    return;
  }
  if (url.pathname === "/api/simulate") {
    const result = await runSimulation(body.simulation, focus, body);
    sendJson(res, 200, result);
    return;
  }
  sendJson(res, 404, { ok: false, error: { message: "Unknown demo action." } });
}

async function waitForSessionState(sessionId, cachePath, wanted, budgetMs = 180_000) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : [wanted]);
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < budgetMs) {
    last = await getMinecraftSession({ sessionId, cachePath });
    if (last?.ok && wantedSet.has(last.state)) return last;
    if (last?.ok && ["stopped", "stopped-without-save", "cancelled", "crashed"].includes(last.state) && !wantedSet.has(last.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return last;
}

async function waitUntilNoLiveSession(cachePath, budgetMs = 180_000) {
  const startedAt = Date.now();
  let last = null;
  while (Date.now() - startedAt < budgetMs) {
    last = await getMinecraftSession({ cachePath });
    if (!last?.sessionId || !["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(last.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return last;
}

async function runSimulation(name, focus, body) {
  const label = "SIMULATION";
  if (name === "runtime-not-ready") {
    const runtime = await prepareRuntime({
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      downloadMissingGameFiles: false,
      jdkPath: body.missingJdk ? path.join(focus.cachePath, "missing-jdk", "bin", "java") : undefined,
    });
    return { ok: true, label, simulation: name, runtime, explanation: runtime.help || runtime.status };
  }
  if (name === "missing-pack") {
    const start = await startMinecraftSession({
      packFolder: path.join(focus.cachePath, "missing-pack-folder"),
      seed: focus.seed,
      mode: "server",
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: `sim-missing-pack-${Date.now()}`,
    });
    return { ok: true, label, simulation: name, start, explanation: start.error?.message };
  }
  if (name === "pack-rejected") {
    const packFolder = body.incompletePackFolder || INCOMPLETE_PACK;
    const start = await startMinecraftSession({
      packFolder,
      seed: focus.seed,
      mode: "server",
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: `sim-pack-${Date.now()}`,
    });
    const session = start.sessionId
      ? await waitForSessionState(start.sessionId, focus.cachePath, ["crashed", "stopped", "stopped-without-save"])
      : start;
    return { ok: true, label, simulation: name, start, session, explanation: session?.lastError?.message || start.error?.message || "Watch the Session Card for pack-incomplete or pack-rejected-by-minecraft." };
  }
  if (name === "seed-mismatch") {
    const start = await startMinecraftSession({
      packFolder: focus.packFolder,
      seed: body.otherSeed || "99",
      mode: "server",
      worldSavePath: body.worldSavePath || focus.worldSavePath,
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: `sim-seed-${Date.now()}`,
    });
    const session = start.sessionId
      ? await waitForSessionState(start.sessionId, focus.cachePath, ["crashed", "stopped", "stopped-without-save"])
      : start;
    return {
      ok: true,
      label,
      simulation: name,
      start,
      session,
      explanation: session?.lastError?.message || start.error?.message,
    };
  }
  if (name === "spectator-too-early") {
    const sessionId = focus.sessionId || (await getMinecraftSession({ cachePath: focus.cachePath })).sessionId;
    const spectator = await openSpectator({ sessionId, cachePath: focus.cachePath });
    return { ok: true, label, simulation: name, spectator, explanation: spectator.error?.message || spectator.state };
  }
  if (name === "start-while-stopping") {
    await enableSessionFaultInjection({ delayStopSaveMs: 4_000 });
    const live = focus.sessionId
      ? await getMinecraftSession({ sessionId: focus.sessionId, cachePath: focus.cachePath })
      : await getMinecraftSession({ cachePath: focus.cachePath });
    const stopPromise = live.sessionId ? stopMinecraftSession({ sessionId: live.sessionId, cachePath: focus.cachePath }) : Promise.resolve(null);
    const start = await startMinecraftSession({
      packFolder: focus.packFolder,
      seed: focus.seed,
      mode: "server",
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: `sim-queue-${Date.now()}`,
    });
    const stopped = await stopPromise;
    await enableSessionFaultInjection(null);
    return { ok: true, label, simulation: name, start, stopped, explanation: "The new start was accepted and queued while stop was saving." };
  }
  if (name === "crash") {
    await waitUntilNoLiveSession(focus.cachePath);
    await enableSessionFaultInjection({ crashAfterReady: true });
    const start = await startMinecraftSession({
      packFolder: focus.packFolder,
      seed: focus.seed,
      mode: "server",
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: `sim-crash-${Date.now()}`,
    });
    let crashed = start;
    if (start.sessionId) {
      const startedAt = Date.now();
      while (Date.now() - startedAt < 180_000) {
        crashed = await getMinecraftSession({ sessionId: start.sessionId, cachePath: focus.cachePath });
        if (["crashed", "stopped", "stopped-without-save"].includes(crashed.state)) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    await enableSessionFaultInjection(null);
    return { ok: true, label, simulation: name, start, session: crashed, explanation: "Crash after world-ready kept pack folder, seed, world path, and log path. A new Start still works." };
  }
  if (name === "stop-without-save") {
    await enableSessionFaultInjection({ failWorldSave: true });
    const live = focus.sessionId
      ? await getMinecraftSession({ sessionId: focus.sessionId, cachePath: focus.cachePath })
      : await getMinecraftSession({ cachePath: focus.cachePath });
    const stopped = live.sessionId && ["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(live.state)
      ? await stopMinecraftSession({ sessionId: live.sessionId, cachePath: focus.cachePath })
      : { ok: false, error: { message: "Start a session before Stop without save." } };
    await enableSessionFaultInjection(null);
    return { ok: true, label, simulation: name, stopped, explanation: stopped.worldPath ? `World path ${stopped.worldPath} was not saved.` : stopped.error?.message };
  }
  if (name === "event-gap") {
    await enableSessionFaultInjection({ dropEventSubscriber: true });
    return { ok: true, label, simulation: name, gap: detectGap(), explanation: "The event subscriber was dropped. Use Inspect / getMinecraftSession to recover." };
  }
  if (name === "download-interrupt") {
    await enableSessionFaultInjection({ interruptDownload: "always" });
    const runtime = await prepareRuntime({
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      downloadMissingGameFiles: true,
      downloadTimeoutMs: 800,
    });
    await enableSessionFaultInjection(null);
    return { ok: true, label, simulation: name, runtime, explanation: runtime.error?.message || "Download retried with backoff bounded by time." };
  }
  if (name === "cleanup-during-start") {
    const start = await startMinecraftSession({
      packFolder: focus.packFolder,
      seed: focus.seed,
      mode: "server",
      minecraftVersion: focus.minecraftVersion,
      cachePath: focus.cachePath,
      requestId: `sim-cleanup-${Date.now()}`,
    });
    const cleanup = await runCacheCleanup({ cachePath: focus.cachePath });
    return { ok: true, label, simulation: name, start, cleanup, explanation: "Cache cleanup ran during start and did not reject the start." };
  }
  return { ok: false, label, error: { message: `Unknown simulation ${name}` } };
}

function serveStatic(req, res, url) {
  const relative = url.pathname === "/" ? "/index.html" : url.pathname;
  const resolved = path.resolve(PUBLIC_ROOT, `.${relative}`);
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    sendJson(res, 500, { ok: false, error: { class: "transient", code: "demo-server-error", message: error.message } });
  }
});

ensureEvents();
const port = await listen(START_PORT);
const url = `http://127.0.0.1:${port}/`;
process.stdout.write(`Isolation Demo: ${url}\n`);
if (process.env.MINECRAFT_SESSION_DEMO_NO_OPEN !== "1" && process.platform === "darwin") {
  spawn("open", [url], { stdio: "ignore", detached: true }).unref();
}

export { REAL_PACK_CANDIDATE, TARGET_MINECRAFT_VERSION, defaultCachePath, isFixturePack };
