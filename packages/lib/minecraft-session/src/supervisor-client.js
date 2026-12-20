import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { currentFaults } from "./faults.js";
import { sessionsDir } from "./records.js";
import { defaultCachePath, lastPrepareRuntime, sleep } from "./runtime.js";

const SUPERVISOR_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "supervisor.js");
const sessionCache = new Map();
const knownCaches = new Set();
const eventSockets = new Map();
const localEvents = [];
const localListeners = new Set();
let lastCachePath = null;
let lastDelivered = new Map();
let droppedSubscriber = false;

function registryPath() {
  return path.join(os.homedir(), ".cache", "minecraft-projects", "minecraft-session-supervisors.json");
}

function readRegistry() {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath(), "utf8"));
    return Array.isArray(parsed?.caches) ? parsed.caches : [];
  } catch {
    return [];
  }
}

function rememberCache(cachePath) {
  const root = path.resolve(cachePath);
  knownCaches.add(root);
  lastCachePath = root;
  try {
    fs.mkdirSync(path.dirname(registryPath()), { recursive: true });
    const caches = [...new Set([...readRegistry(), root])];
    fs.writeFileSync(registryPath(), `${JSON.stringify({ caches }, null, 2)}\n`);
  } catch {
    // Lookup still works from this process and from the cache sessions folder.
  }
  return root;
}

export function rememberSessionCache(sessionId, cachePath) {
  if (sessionId && cachePath) sessionCache.set(sessionId, path.resolve(cachePath));
  if (cachePath) rememberCache(cachePath);
}

export function resolveCallerCachePath(cachePath, sessionId) {
  if (cachePath) return rememberCache(cachePath);
  if (sessionId && sessionCache.has(sessionId)) return sessionCache.get(sessionId);
  if (lastCachePath) return lastCachePath;
  const last = lastPrepareRuntime();
  if (last?.cachePath) return rememberCache(last.cachePath);
  return rememberCache(defaultCachePath());
}

export function knownCachePaths() {
  const caches = new Set([...knownCaches, ...readRegistry(), defaultCachePath()]);
  if (lastCachePath) caches.add(lastCachePath);
  const last = lastPrepareRuntime();
  if (last?.cachePath) caches.add(path.resolve(last.cachePath));
  return [...caches];
}

function supervisorInfoPath(cachePath) {
  return path.join(sessionsDir(cachePath), "supervisor.json");
}

function supervisorLockPath(cachePath) {
  return path.join(sessionsDir(cachePath), "supervisor.lock");
}

function readLockPid(cachePath) {
  try {
    return Number(fs.readFileSync(supervisorLockPath(cachePath), "utf8").trim()) || 0;
  } catch {
    return 0;
  }
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readInfo(cachePath) {
  try {
    return JSON.parse(fs.readFileSync(supervisorInfoPath(cachePath), "utf8"));
  } catch {
    return null;
  }
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => resolve(socket));
    socket.on("error", reject);
  });
}

async function ping(cachePath) {
  const info = readInfo(cachePath);
  if (!info?.port || !pidAlive(info.pid)) return false;
  try {
    const result = await rpcOnPort(info.port, "ping", {});
    return result?.ok === true;
  } catch {
    return false;
  }
}

async function spawnSupervisor(cachePath) {
  fs.mkdirSync(sessionsDir(cachePath), { recursive: true });
  const child = spawn(process.execPath, [SUPERVISOR_PATH, cachePath], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, MINECRAFT_SESSION_FAULTS: JSON.stringify(currentFaults()) },
  });
  child.unref();
}

export async function ensureSupervisor(cachePath) {
  const root = rememberCache(cachePath);
  if (await ping(root)) return readInfo(root);
  const info = readInfo(root);
  const lockPid = readLockPid(root);
  const ownerAlive = (info?.pid && pidAlive(info.pid)) || (lockPid && pidAlive(lockPid));
  if (!ownerAlive) await spawnSupervisor(root);
  const started = Date.now();
  while (Date.now() - started < 8_000) {
    if (await ping(root)) return readInfo(root);
    await sleep(25);
  }
  if (!ownerAlive) {
    await spawnSupervisor(root);
    const retryStarted = Date.now();
    while (Date.now() - retryStarted < 8_000) {
      if (await ping(root)) return readInfo(root);
      await sleep(25);
    }
  }
  throw new Error(`Session supervisor did not start for cache ${root}.`);
}

function rpcOnPort(port, method, args, timeoutMs = 0) {
  return new Promise(async (resolve, reject) => {
    let socket;
    try {
      socket = await connect(port);
    } catch (error) {
      reject(error);
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let buffer = "";
    const timer = timeoutMs > 0 ? setTimeout(() => {
      socket.destroy();
      reject(new Error(`Supervisor call ${method} timed out.`));
    }, timeoutMs) : null;
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!line.trim()) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id !== id) continue;
        if (timer) clearTimeout(timer);
        socket.end();
        if (message.ok) resolve(message.result);
        else reject(new Error(message.error?.message || "Supervisor call failed."));
        return;
      }
    });
    socket.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    socket.write(`${JSON.stringify({ id, method, args })}\n`);
  });
}

export async function supervisorCall(cachePath, method, args = {}, timeoutMs = 0) {
  const info = await ensureSupervisor(cachePath);
  return rpcOnPort(info.port, method, args, timeoutMs);
}

function deliverLocal(record) {
  if (!record || typeof record.sequenceNumber !== "number") return;
  if (!localEvents.some((item) => item.sequenceNumber === record.sequenceNumber && item.sessionId === record.sessionId)) {
    localEvents.push(record);
    localEvents.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }
  for (const listener of localListeners) {
    if (listener.sessionId && listener.sessionId !== record.sessionId) continue;
    if (listener.lastDelivered && record.sequenceNumber <= listener.lastDelivered && !listener.replaying) continue;
    try {
      listener.onEvent(record);
      listener.lastDelivered = Math.max(listener.lastDelivered || 0, record.sequenceNumber);
    } catch {
      // Subscriber errors never drop the event log or other subscribers.
    }
  }
}

function readDiskEvents(cachePath, sessionId) {
  const dir = sessionsDir(cachePath);
  if (!fs.existsSync(dir)) return [];
  const names = sessionId ? [`${sessionId}.events.jsonl`] : fs.readdirSync(dir).filter((name) => name.endsWith(".events.jsonl"));
  const records = [];
  for (const name of names) {
    const filePath = path.join(dir, name);
    if (!fs.existsSync(filePath)) continue;
    const text = fs.readFileSync(filePath, "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        // A partial line is ignored until the supervisor finishes the write.
      }
    }
  }
  return records;
}

export function replayLocalEvents({ onEvent, lastSeenSequenceNumber, sessionId }) {
  const caches = knownCachePaths();
  for (const cachePath of caches) {
    for (const record of readDiskEvents(cachePath, sessionId)) deliverLocal(record);
  }
  if (typeof lastSeenSequenceNumber !== "number") return;
  for (const record of localEvents) {
    if (record.sequenceNumber <= lastSeenSequenceNumber) continue;
    if (sessionId && record.sessionId !== sessionId) continue;
    try {
      onEvent(record);
    } catch {
      // Replay delivery is at least once.
    }
  }
}

export function subscribeLocalEvents(listener) {
  localListeners.add(listener);
  return () => {
    localListeners.delete(listener);
  };
}

export function localRecordedEvents() {
  return localEvents.slice();
}

export function subscriberWasDropped() {
  return droppedSubscriber;
}

export function clearDroppedSubscriber() {
  droppedSubscriber = false;
}

async function attachEventStream(cachePath) {
  const root = path.resolve(cachePath);
  if (eventSockets.has(root) && !eventSockets.get(root).destroyed) return;
  const info = await ensureSupervisor(root);
  const socket = await connect(info.port);
  socket.unref();
  socket.setEncoding("utf8");
  let buffer = "";
  socket.on("data", (chunk) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line.trim()) continue;
      try {
        const message = JSON.parse(line);
        if (message.type === "event" && message.record) {
          deliverLocal(message.record);
          lastDelivered.set(root, Math.max(lastDelivered.get(root) || 0, message.record.sequenceNumber));
        }
        if (message.type === "subscriber-dropped") {
          droppedSubscriber = true;
          eventSockets.delete(root);
          for (const listener of [...localListeners]) localListeners.delete(listener);
        }
      } catch {
        // Ignore a partial supervisor event line.
      }
    }
  });
  socket.on("close", () => {
    if (eventSockets.get(root) === socket) eventSockets.delete(root);
  });
  eventSockets.set(root, socket);
  const lastSeen = lastDelivered.get(root) || 0;
  socket.write(`${JSON.stringify({
    id: `sub-${Date.now()}`,
    method: "subscribeEvents",
    lastSeenSequenceNumber: lastSeen || undefined,
  })}\n`);
}

export async function ensureEventStream(cachePath) {
  await attachEventStream(cachePath);
}

export async function flushEvents(cachePath) {
  const root = resolveCallerCachePath(cachePath);
  for (const record of readDiskEvents(root)) deliverLocal(record);
  try {
    const result = await supervisorCall(root, "recordedEvents", {});
    for (const record of result.events || []) deliverLocal(record);
  } catch {
    // Disk replay still recovers the snapshot path.
  }
}

export async function findSessionCache(sessionId, cachePathHint) {
  if (cachePathHint) return resolveCallerCachePath(cachePathHint, sessionId);
  if (sessionId && sessionCache.has(sessionId)) return sessionCache.get(sessionId);
  for (const cachePath of knownCachePaths()) {
    const recordPath = path.join(sessionsDir(cachePath), `${sessionId}.json`);
    if (sessionId && fs.existsSync(recordPath)) {
      rememberSessionCache(sessionId, cachePath);
      return cachePath;
    }
  }
  return resolveCallerCachePath(cachePathHint, sessionId);
}

export async function setSupervisorFaults(faults) {
  const results = [];
  for (const cachePath of knownCachePaths()) {
    const info = readInfo(cachePath);
    if (!info?.port || !pidAlive(info.pid)) continue;
    try {
      results.push(await rpcOnPort(info.port, "setFaults", faults || { clear: true }));
    } catch {
      // A stopped supervisor picks up env faults on the next start.
    }
  }
  if (!faults || faults.clear === true || faults.dropEventSubscriber === false) {
    droppedSubscriber = false;
    for (const cachePath of knownCachePaths()) {
      ensureEventStream(cachePath).catch(() => {});
    }
  }
  return results;
}
