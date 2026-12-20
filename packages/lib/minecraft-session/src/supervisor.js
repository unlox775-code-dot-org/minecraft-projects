import fs from "node:fs/promises";
import fsSync from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cancelQueuedSession,
  captureSessionView,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
  openSpectator,
  resumeOwnedSessions,
  startMinecraftSession,
  stopMinecraftSession,
} from "./api.js";
import { rotateSessionLog, runCacheCleanup } from "./cleanup.js";
import { recordedEvents, subscribeSessionEvents } from "./events.js";
import { applyFaults, currentFaults, loadFaultsFromEnv } from "./faults.js";
import { sessionsDir } from "./records.js";
import { sleep } from "./runtime.js";

const cachePath = path.resolve(process.argv[2] || "");
if (!cachePath) {
  process.stderr.write("minecraft-session supervisor needs a cache path.\n");
  process.exit(1);
}

loadFaultsFromEnv();

const sockets = new Set();
const eventSockets = new Set();
let lastCustomerAt = Date.now();
let liveCheckTimer = null;

export function supervisorInfoPath(root) {
  return path.join(sessionsDir(root), "supervisor.json");
}

function writeLine(socket, payload) {
  if (!socket.destroyed) socket.write(`${JSON.stringify(payload)}\n`);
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

function lockPath() {
  return path.join(sessionsDir(cachePath), "supervisor.lock");
}

function readLockPid() {
  try {
    return Number(fsSync.readFileSync(lockPath(), "utf8").trim()) || 0;
  } catch {
    return 0;
  }
}

async function acquireSupervisorLock() {
  await fs.mkdir(sessionsDir(cachePath), { recursive: true });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const fd = fsSync.openSync(lockPath(), "wx");
      fsSync.writeFileSync(fd, `${process.pid}\n`);
      fsSync.closeSync(fd);
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = readLockPid();
      if (owner && owner !== process.pid && pidAlive(owner)) return false;
      try {
        fsSync.unlinkSync(lockPath());
      } catch {
        // The next exclusive create wins the cache.
      }
    }
    await sleep(50);
  }
  return false;
}

function releaseSupervisorLock() {
  try {
    if (readLockPid() === process.pid && fsSync.existsSync(lockPath())) fsSync.unlinkSync(lockPath());
  } catch {
    // A later supervisor start replaces a stale lock.
  }
}

async function writeInfo(port) {
  await fs.mkdir(sessionsDir(cachePath), { recursive: true });
  const info = {
    pid: process.pid,
    port,
    cachePath,
    startedAt: new Date().toISOString(),
  };
  const filePath = supervisorInfoPath(cachePath);
  const temp = `${filePath}.partial-${process.pid}`;
  await fs.writeFile(temp, `${JSON.stringify(info, null, 2)}\n`);
  await fs.rename(temp, filePath);
}

async function handleMethod(method, args = {}) {
  lastCustomerAt = Date.now();
  if (method === "ping") {
    return { ok: true, pid: process.pid, cachePath, faults: currentFaults() };
  }
  if (method === "setFaults") {
    const faults = applyFaults(args?.clear === true ? null : args);
    if (faults.dropEventSubscriber) {
      for (const socket of eventSockets) {
        writeLine(socket, { type: "subscriber-dropped" });
        socket.end();
      }
      eventSockets.clear();
    }
    return { ok: true, faults };
  }
  if (method === "getFaults") {
    return { ok: true, faults: currentFaults() };
  }
  if (method === "recordedEvents") {
    return { ok: true, events: recordedEvents() };
  }
  if (method === "startMinecraftSession") return startMinecraftSession(args);
  if (method === "stopMinecraftSession") return stopMinecraftSession(args);
  if (method === "getMinecraftSession") return getMinecraftSession(args);
  if (method === "getSessionLogs") return getSessionLogs(args);
  if (method === "getSessionDiagnostics") return getSessionDiagnostics(args);
  if (method === "cancelQueuedSession") return cancelQueuedSession(args);
  if (method === "openSpectator") return openSpectator(args);
  if (method === "captureSessionView") return captureSessionView(args);
  if (method === "runCacheCleanup") return runCacheCleanup(args);
  if (method === "rotateSessionLog") return rotateSessionLog(args.logPath);
  const error = new Error(`Unknown supervisor method ${method}`);
  error.code = "unknown-supervisor-method";
  throw error;
}

function attachSocket(socket) {
  sockets.add(socket);
  socket.setEncoding("utf8");
  let buffer = "";
  let unsubscribe = null;
  socket.on("data", async (chunk) => {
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
        writeLine(socket, { ok: false, error: { message: "Invalid supervisor message." } });
        continue;
      }
      if (message.method === "subscribeEvents") {
        lastCustomerAt = Date.now();
        eventSockets.add(socket);
        if (unsubscribe) unsubscribe();
        let delivered = 0;
        unsubscribe = subscribeSessionEvents({
          onEvent: (record) => {
            delivered += 1;
            writeLine(socket, { type: "event", record });
            if (currentFaults().dropEventSubscriber && delivered >= 1) {
              writeLine(socket, { type: "subscriber-dropped", sequenceNumber: record.sequenceNumber });
              if (unsubscribe) unsubscribe();
              unsubscribe = null;
              socket.end();
            }
          },
          lastSeenSequenceNumber: message.lastSeenSequenceNumber,
          sessionId: message.sessionId,
        });
        writeLine(socket, { id: message.id, ok: true, result: { subscribed: true } });
        continue;
      }
      try {
        const result = await handleMethod(message.method, message.args || {});
        writeLine(socket, { id: message.id, ok: true, result });
      } catch (error) {
        writeLine(socket, {
          id: message.id,
          ok: false,
          error: { message: error.message, code: error.code || "supervisor-error" },
        });
      }
    }
  });
  socket.on("close", () => {
    sockets.delete(socket);
    eventSockets.delete(socket);
    if (unsubscribe) unsubscribe();
  });
  socket.on("error", () => {
    sockets.delete(socket);
    eventSockets.delete(socket);
    if (unsubscribe) unsubscribe();
  });
}

async function idleExitLoop() {
  while (true) {
    await sleep(2_000);
    try {
      const snap = await getMinecraftSession({ cachePath });
      const live = snap?.ok && ["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snap.state);
      if (live) {
        lastCustomerAt = Date.now();
        continue;
      }
      if (Date.now() - lastCustomerAt > 20_000 && sockets.size === 0) {
        shutdown();
      }
    } catch {
      // Keep the supervisor alive while session records remain readable.
    }
  }
}

async function main() {
  await fs.mkdir(sessionsDir(cachePath), { recursive: true });
  const locked = await acquireSupervisorLock();
  if (!locked) process.exit(0);
  await resumeOwnedSessions(cachePath);
  const server = net.createServer(attachSocket);
  await new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", resolve);
    server.on("error", reject);
  });
  const address = server.address();
  await writeInfo(address.port);
  liveCheckTimer = setInterval(() => {}, 1 << 30);
  idleExitLoop().catch(() => {});
}

function shutdown() {
  if (liveCheckTimer) clearInterval(liveCheckTimer);
  try {
    if (fsSync.existsSync(supervisorInfoPath(cachePath))) fsSync.unlinkSync(supervisorInfoPath(cachePath));
  } catch {
    // The next supervisor start replaces a stale info file.
  }
  releaseSupervisorLock();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exit(1);
  });
}
