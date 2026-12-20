import fs from "node:fs";
import path from "node:path";
import {
  acceptRuntimeEula as acceptRuntimeEulaOwned,
  prepareRuntime as prepareRuntimeOwned,
} from "./api.js";
import { runCacheCleanup as runCacheCleanupLocal, rotateSessionLog as rotateSessionLogLocal } from "./cleanup.js";
import { applyFaults, currentFaults } from "./faults.js";
import { sessionsDir } from "./records.js";
import {
  defaultCachePath,
  lastPrepareRuntime,
  TARGET_MINECRAFT_VERSION,
} from "./runtime.js";
import { publishCallerPackWrite } from "./write-wait.js";
import {
  ensureEventStream,
  findSessionCache,
  flushEvents,
  knownCachePaths,
  rememberSessionCache,
  replayLocalEvents,
  resolveCallerCachePath,
  setSupervisorFaults,
  subscribeLocalEvents,
  supervisorCall,
} from "./supervisor-client.js";

function resolvedVersion(minecraftVersion) {
  if (minecraftVersion) return minecraftVersion;
  return lastPrepareRuntime()?.minecraftVersion || TARGET_MINECRAFT_VERSION;
}

export async function prepareRuntime(options = {}) {
  return prepareRuntimeOwned(options);
}

export async function acceptRuntimeEula(options = {}) {
  return acceptRuntimeEulaOwned(options);
}

export async function startMinecraftSession(options = {}) {
  const cachePath = resolveCallerCachePath(options.cachePath);
  const minecraftVersion = resolvedVersion(options.minecraftVersion);
  publishCallerPackWrite(cachePath, options.packFolder);
  await ensureEventStream(cachePath);
  const result = await supervisorCall(cachePath, "startMinecraftSession", {
    ...options,
    cachePath,
    minecraftVersion,
  });
  if (result?.sessionId) rememberSessionCache(result.sessionId, cachePath);
  await flushEvents(cachePath);
  return result;
}

async function sessionCall(method, options = {}, timeoutMs = 0) {
  const cachePath = await findSessionCache(options.sessionId, options.cachePath);
  await ensureEventStream(cachePath);
  const result = await supervisorCall(cachePath, method, { ...options, cachePath }, timeoutMs);
  if (result?.sessionId) rememberSessionCache(result.sessionId, cachePath);
  await flushEvents(cachePath);
  return result;
}

export async function stopMinecraftSession(options = {}) {
  return sessionCall("stopMinecraftSession", options);
}

export async function getMinecraftSession(options = {}) {
  if (options.sessionId) {
    const cachePath = await findSessionCache(options.sessionId, options.cachePath);
    await flushEvents(cachePath);
    const result = await supervisorCall(cachePath, "getMinecraftSession", { ...options, cachePath });
    if (result?.sessionId) rememberSessionCache(result.sessionId, cachePath);
    await flushEvents(cachePath);
    return result;
  }
  const preferred = resolveCallerCachePath(options.cachePath);
  const none = {
    ok: true,
    sessionId: null,
    state: "none",
    packFolder: null,
    seed: null,
    mode: null,
    minecraftVersion: null,
    cachePath: preferred,
    worldPath: null,
    ports: { game: null, query: null, rcon: null },
    logPath: null,
    lastEvent: null,
    lastSequenceNumber: null,
    lastError: null,
    requestId: null,
  };
  if (options.cachePath) {
    try {
      await flushEvents(preferred);
      const snap = await supervisorCall(preferred, "getMinecraftSession", { cachePath: preferred });
      if (snap?.sessionId) rememberSessionCache(snap.sessionId, preferred);
      return snap;
    } catch {
      return none;
    }
  }
  const caches = [preferred, ...knownCachePaths().filter((item) => item !== preferred)];
  let recent = null;
  for (const cachePath of caches) {
    const infoPath = path.join(sessionsDir(cachePath), "supervisor.json");
    const indexPath = path.join(sessionsDir(cachePath), "index.json");
    if (!fs.existsSync(infoPath) && !fs.existsSync(indexPath) && cachePath !== preferred) continue;
    try {
      await flushEvents(cachePath);
      const snap = await supervisorCall(cachePath, "getMinecraftSession", { cachePath });
      if (snap?.ok && ["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snap.state)) {
        if (snap.sessionId) rememberSessionCache(snap.sessionId, cachePath);
        return snap;
      }
      if (snap?.ok && snap.sessionId && !recent) recent = snap;
    } catch {
      // Try the next known cache.
    }
  }
  if (recent) return recent;
  try {
    return await supervisorCall(preferred, "getMinecraftSession", { cachePath: preferred });
  } catch {
    return none;
  }
}

export async function getSessionLogs(options = {}) {
  return sessionCall("getSessionLogs", options);
}

export async function getSessionDiagnostics(options = {}) {
  return sessionCall("getSessionDiagnostics", options);
}

export async function cancelQueuedSession(options = {}) {
  return sessionCall("cancelQueuedSession", options);
}

export async function openSpectator(options = {}) {
  return sessionCall("openSpectator", options);
}

export async function captureSessionView(options = {}) {
  return sessionCall("captureSessionView", options);
}

export function sessionEvents(options = {}) {
  const onEvent = options.onEvent;
  if (typeof onEvent !== "function") return () => {};
  const listener = {
    onEvent,
    sessionId: options.sessionId || null,
    lastDelivered: typeof options.lastSeenSequenceNumber === "number" ? options.lastSeenSequenceNumber : 0,
    seen: new Set(),
  };
  const wrapped = {
    ...listener,
    onEvent: (record) => {
      const key = `${record.sessionId}:${record.sequenceNumber}`;
      if (wrapped.seen.has(key)) return;
      wrapped.seen.add(key);
      onEvent(record);
    },
  };
  replayLocalEvents({
    onEvent: wrapped.onEvent,
    lastSeenSequenceNumber: options.lastSeenSequenceNumber,
    sessionId: options.sessionId,
  });
  const unsubscribe = subscribeLocalEvents(wrapped);
  for (const cachePath of knownCachePaths()) {
    ensureEventStream(cachePath).catch(() => {});
  }
  return unsubscribe;
}

export async function runCacheCleanup(options = {}) {
  const cachePath = resolveCallerCachePath(options.cachePath);
  try {
    return await supervisorCall(cachePath, "runCacheCleanup", { ...options, cachePath });
  } catch {
    return runCacheCleanupLocal({ ...options, cachePath });
  }
}

export async function rotateSessionLog(logPath) {
  const cachePath = resolveCallerCachePath();
  try {
    return await supervisorCall(cachePath, "rotateSessionLog", { logPath, cachePath });
  } catch {
    return rotateSessionLogLocal(logPath);
  }
}

export async function enableSessionFaultInjection(options) {
  const faults = applyFaults(options);
  await setSupervisorFaults(options == null || options === false ? { clear: true } : options);
  return { ok: true, faults: currentFaults(), enabled: options != null && options !== false };
}

export { defaultCachePath };
