import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { downloadGameFiles } from "./download.js";
import { emitSessionEvent, restoreEventLog, subscribeSessionEvents } from "./events.js";
import { applyFaults, currentFaults } from "./faults.js";
import {
  appendSessionEvent,
  listSessionRecords,
  readSessionEvents,
  readSessionIndex,
  readSessionRecord,
  sessionLogPath,
  sessionWorkDir,
  writeSessionRecord,
} from "./records.js";
import { failResult, okResult } from "./result.js";
import {
  INSPECT_BUDGET_MS,
  SPECTATOR_WAIT_BUDGET_MS,
  TARGET_MINECRAFT_VERSION,
  beginCustomerOp,
  defaultCachePath,
  ensureCacheLayout,
  eulaAcceptedPath,
  eulaIsAccepted,
  helpForStatus,
  inspectJdk,
  isDecimalSeed,
  isKnownMinecraftVersion,
  isVanillaPackToken,
  lastPrepareRuntime,
  missingGamePaths,
  rememberPrepare,
  requiredJdkMajor,
  sleep,
  vanillaTokenVersion,
  withIoRetry,
  yieldToCustomerOps,
} from "./runtime.js";
import { preflightSessionPack } from "./pack.js";
import {
  captureClientWindow,
  launchClientSession,
  putClientInSpectator,
  stopClientSession,
} from "./client.js";
import {
  chooseWorldPath,
  launchDedicatedServer,
  readLogLines,
  stopDedicatedServer,
  worldPathReadable,
} from "./server.js";

const sessions = new Map();
const requestIndex = new Map();
const queue = [];
let workerRunning = false;
let liveSessionId = null;
let hydratedCaches = new Set();
let acceptChain = Promise.resolve();

function withAcceptLock(fn) {
  const run = acceptChain.then(fn, fn);
  acceptChain = run.then(
    () => {},
    () => {},
  );
  return run;
}

function occupyingSession() {
  if (liveSessionId) {
    const live = sessions.get(liveSessionId);
    if (live && sessionIsLive(live)) return live;
  }
  for (const session of sessions.values()) {
    if (sessionIsLive(session)) return session;
  }
  return null;
}

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function resolveCachePath(cachePath) {
  if (cachePath) return path.resolve(cachePath);
  const last = lastPrepareRuntime();
  if (last?.cachePath) return last.cachePath;
  return defaultCachePath();
}

function resolveMinecraftVersion(minecraftVersion) {
  if (minecraftVersion) return minecraftVersion;
  const last = lastPrepareRuntime();
  if (last?.minecraftVersion) return last.minecraftVersion;
  return TARGET_MINECRAFT_VERSION;
}

function publicPorts(ports) {
  if (!ports) return { game: null, query: null, rcon: null };
  return {
    game: ports.game ?? null,
    query: ports.query ?? null,
    rcon: ports.rcon ?? null,
  };
}

function snapshotFromSession(session) {
  if (!session) {
    return okResult({
      sessionId: null,
      state: "none",
      packFolder: null,
      seed: null,
      mode: null,
      minecraftVersion: null,
      cachePath: null,
      worldPath: null,
      ports: { game: null, query: null, rcon: null },
      logPath: null,
      lastEvent: null,
      lastSequenceNumber: null,
      lastError: null,
      requestId: null,
      packContentHash: null,
      generationSource: null,
      worldDatapackName: null,
      sourcePackFolderMissing: null,
      viewpoint: null,
    });
  }
  return okResult({
    sessionId: session.sessionId,
    state: session.state,
    packFolder: session.packFolder,
    seed: session.seed,
    mode: session.mode,
    minecraftVersion: session.minecraftVersion,
    cachePath: session.cachePath,
    worldPath: session.worldPath,
    ports: publicPorts(session.ports),
    logPath: session.logPath,
    lastEvent: session.lastEvent,
    lastSequenceNumber: session.lastSequenceNumber,
    lastError: session.lastError,
    requestId: session.requestId,
    packContentHash: session.packContentHash ?? null,
    generationSource: session.generationSource ?? null,
    worldDatapackName: session.worldDatapackName ?? null,
    sourcePackFolderMissing: session.sourcePackFolderMissing ?? null,
    viewpoint: session.viewpoint ?? null,
    saveResult: session.saveResult ?? null,
  });
}

function persistable(session) {
  const copy = { ...session };
  delete copy.process;
  delete copy.onGeneratingNotice;
  delete copy.onSaveDelayed;
  delete copy.minecraftLogPath;
  delete copy.workDir;
  delete copy.jdkPath;
  delete copy.ignoreProcessExit;
  delete copy.preparingWorldWithServer;
  delete copy.clientGameDir;
  delete copy.clientSaveName;
  delete copy.adoptWatch;
  delete copy.crashAfterReadyArmed;
  return copy;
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

function adoptPidProcess(pid) {
  return {
    pid,
    stdin: null,
    killed: false,
    get exitCode() {
      return pidAlive(pid) ? null : 1;
    },
    get signalCode() {
      return null;
    },
    kill(signal = "SIGTERM") {
      try {
        process.kill(pid, signal);
        this.killed = true;
      } catch {
        // The process may already have exited.
      }
    },
  };
}

function watchAdoptedPid(session, onExit) {
  if (session.adoptWatch) clearInterval(session.adoptWatch);
  session.adoptWatch = setInterval(() => {
    if (pidAlive(session.pid)) return;
    clearInterval(session.adoptWatch);
    session.adoptWatch = null;
    session.process = null;
    if (onExit) onExit({ code: session.exitCode ?? 1, signal: session.exitSignal ?? null });
  }, 200);
  session.adoptWatch.unref?.();
}

async function persistSession(session) {
  await writeSessionRecord(session.cachePath, persistable(session));
}

async function emitFor(session, event, payload) {
  const record = emitSessionEvent({
    sessionId: session.sessionId,
    event,
    payload,
    cachePath: session.cachePath,
    persist: (item) => {
      appendSessionEvent(session.cachePath, session.sessionId, item).catch(() => {});
    },
  });
  session.lastEvent = event;
  session.lastSequenceNumber = record.sequenceNumber;
  await persistSession(session);
  return record;
}

function readinessSnapshot({ minecraftVersion, cachePath, jdkPath }) {
  const jdk = inspectJdk({ minecraftVersion, jdkPath });
  const missingPaths = missingGamePaths(cachePath, minecraftVersion);
  const requiredJdk = requiredJdkMajor(minecraftVersion);
  const jarsPresent = missingPaths.length === 0;
  const eulaAccepted = eulaIsAccepted(cachePath);
  const jdkMatchesRelease = Boolean(jdk.found && jdk.matches);
  let status = "ready";
  if (!jdk.found || !jdk.matches) status = "missing-jdk";
  else if (!jarsPresent) status = "missing-jars";
  else if (!eulaAccepted) status = "eula-needed";
  return {
    status,
    minecraftVersion,
    cachePath,
    jdkPath: jdk.jdkPath,
    jdkMatchesRelease,
    jarsPresent,
    eulaAccepted,
    help: helpForStatus(status, { minecraftVersion, cachePath, requiredJdk }),
    requiredJdk,
    missingPaths,
  };
}

async function cacheWritable(cachePath) {
  try {
    if (fsSync.existsSync(cachePath) && !fsSync.statSync(cachePath).isDirectory()) {
      return false;
    }
    await ensureCacheLayout(cachePath);
    const probe = path.join(cachePath, `.write-probe-${process.pid}`);
    await fs.writeFile(probe, "ok");
    await fs.unlink(probe);
    return true;
  } catch {
    return false;
  }
}

async function hydrateCache(cachePath) {
  const root = path.resolve(cachePath);
  if (hydratedCaches.has(root)) return;
  hydratedCaches.add(root);
  const records = await listSessionRecords(root);
  for (const record of records) {
    if (!record?.sessionId) continue;
    if (!sessions.has(record.sessionId)) {
      sessions.set(record.sessionId, {
        ...record,
        process: null,
        workDir: record.workDir || sessionWorkDir(root, record.sessionId),
        logPath: record.logPath || sessionLogPath(root, record.sessionId),
      });
    }
    if (record.requestId) requestIndex.set(record.requestId, record.sessionId);
    const events = await readSessionEvents(root, record.sessionId);
    restoreEventLog(events);
  }
}

async function inspectWithTimeout(options) {
  let timer = null;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), INSPECT_BUDGET_MS);
    });
    const winner = await Promise.race([
      Promise.resolve().then(() => ({ timedOut: false, snapshot: readinessSnapshot(options) })),
      timeout,
    ]);
    return winner;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function prepareRuntime(options = {}) {
  const done = beginCustomerOp();
  try {
    const minecraftVersion = options.minecraftVersion || TARGET_MINECRAFT_VERSION;
    const cachePath = path.resolve(options.cachePath || defaultCachePath());
    if (!isKnownMinecraftVersion(minecraftVersion)) {
      return failResult("permanent", "unknown-minecraft-version", `Minecraft version ${minecraftVersion} is unknown.`, {
        minecraftVersion,
        cachePath,
      });
    }
    if (!(await cacheWritable(cachePath))) {
      return failResult("permanent", "cache-unwritable", `Cache path ${cachePath} cannot be created or written.`, {
        minecraftVersion,
        cachePath,
      });
    }
    const inspected = await inspectWithTimeout({
      minecraftVersion,
      cachePath,
      jdkPath: options.jdkPath,
    });
    if (inspected.timedOut) {
      return failResult(
        "permanent",
        "prepare-timeout",
        `Runtime inspect exceeded 5 seconds for cache ${cachePath} and Minecraft ${minecraftVersion}.`,
        { minecraftVersion, cachePath },
      );
    }
    let snapshot = inspected.snapshot;
    const downloadMissingGameFiles = options.downloadMissingGameFiles === true;
    if (!downloadMissingGameFiles) {
      rememberPrepare(snapshot);
      return okResult({
        status: snapshot.status,
        minecraftVersion: snapshot.minecraftVersion,
        cachePath: snapshot.cachePath,
        jdkPath: snapshot.jdkPath,
        jdkMatchesRelease: snapshot.jdkMatchesRelease,
        jarsPresent: snapshot.jarsPresent,
        eulaAccepted: snapshot.eulaAccepted,
        help: snapshot.help,
      });
    }
    if (snapshot.status === "missing-jdk") {
      rememberPrepare(snapshot);
      return okResult({
        status: snapshot.status,
        minecraftVersion: snapshot.minecraftVersion,
        cachePath: snapshot.cachePath,
        jdkPath: snapshot.jdkPath,
        jdkMatchesRelease: snapshot.jdkMatchesRelease,
        jarsPresent: snapshot.jarsPresent,
        eulaAccepted: snapshot.eulaAccepted,
        help: snapshot.help,
      });
    }
    if (snapshot.status === "missing-jars" || !snapshot.jarsPresent) {
      try {
        await downloadGameFiles({
          minecraftVersion,
          cachePath,
          downloadTimeoutMs: options.downloadTimeoutMs,
          onProgress: options.onProgress,
        });
      } catch (error) {
        if (error?.permanent) {
          return failResult("permanent", error.code || "unknown-minecraft-version", error.message, {
            minecraftVersion,
            cachePath,
            file: error.file || null,
          });
        }
        return failResult(
          "transient",
          "download-interrupted",
          `${error?.message || "Game-file download was interrupted."} File: ${error?.file || "unknown"}.`,
          {
            minecraftVersion,
            cachePath,
            file: error?.file || null,
          },
        );
      }
      snapshot = readinessSnapshot({ minecraftVersion, cachePath, jdkPath: options.jdkPath });
    }
    rememberPrepare(snapshot);
    return okResult({
      status: snapshot.status,
      minecraftVersion: snapshot.minecraftVersion,
      cachePath: snapshot.cachePath,
      jdkPath: snapshot.jdkPath,
      jdkMatchesRelease: snapshot.jdkMatchesRelease,
      jarsPresent: snapshot.jarsPresent,
      eulaAccepted: snapshot.eulaAccepted,
      help: snapshot.help,
    });
  } catch (error) {
    return failResult("transient", "io-busy", error.message || "Runtime prepare stayed busy.", {
      minecraftVersion: options.minecraftVersion,
      cachePath: options.cachePath,
    });
  } finally {
    done();
  }
}

export async function acceptRuntimeEula(options = {}) {
  const done = beginCustomerOp();
  try {
    const cachePath = path.resolve(options.cachePath || defaultCachePath());
    if (options.confirmed !== true) {
      return failResult("permanent", "eula-not-confirmed", "EULA acceptance requires confirmed: true.", {
        cachePath,
      });
    }
    if (!(await cacheWritable(cachePath))) {
      return failResult("permanent", "cache-unwritable", `Cache path ${cachePath} is missing or not writable.`, {
        cachePath,
      });
    }
    const acceptedAt = new Date().toISOString();
    const marker = eulaAcceptedPath(cachePath);
    const payload = { accepted: true, acceptedAt };
    const written = await withIoRetry(() => fs.writeFile(marker, `${JSON.stringify(payload, null, 2)}\n`));
    if (!written.ok) {
      return failResult("permanent", "cache-unwritable", `Cache path ${cachePath} is missing or not writable.`, {
        cachePath,
      });
    }
    return okResult({ eulaAccepted: true, acceptedAt, cachePath });
  } finally {
    done();
  }
}

function liveSession() {
  return liveSessionId ? sessions.get(liveSessionId) : null;
}

async function markSessionCrashed(session) {
  if (!session) return;
  session.state = "crashed";
  session.lastError = {
    class: "permanent",
    code: "session-crashed",
    message: `Session ${session.sessionId} crashed. Log: ${session.logPath}`,
    packFolder: session.packFolder,
    seed: session.seed,
    worldPath: session.worldPath,
    sessionId: session.sessionId,
    logPath: session.logPath,
  };
  session.process = null;
  if (session.adoptWatch) {
    clearInterval(session.adoptWatch);
    session.adoptWatch = null;
  }
  await emitFor(session, "crashed", {
    sessionId: session.sessionId,
    logPath: session.logPath,
    packFolder: session.packFolder,
    seed: session.seed,
    worldPath: session.worldPath,
  });
  if (liveSessionId === session.sessionId) liveSessionId = null;
}

async function reconcileDeadProcesses() {
  for (const session of sessions.values()) {
    if (!["world-ready", "spectator-ready"].includes(session.state)) continue;
    if (session.preparingWorldWithServer || session.ignoreProcessExit) continue;
    if (!session.pid || pidAlive(session.pid)) continue;
    await markSessionCrashed(session);
  }
}

function sessionIsLive(session) {
  return session && ["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(session.state);
}

async function failStartBeforeLaunch(session, error) {
  session.lastError = {
    class: error.class || "permanent",
    code: error.code,
    message: error.message,
    packFolder: session.packFolder,
    seed: session.seed,
    worldPath: session.worldPath,
    sessionId: session.sessionId,
    logPath: session.logPath,
    cachePath: session.cachePath,
    setupStatus: error.setupStatus || null,
    missingIds: error.missingIds || error.missingReferences || null,
    missingReferences: error.missingReferences || error.missingIds || null,
    worldSeed: error.worldSeed || null,
    requestedSeed: error.requestedSeed || null,
    worldPackHash: error.worldPackHash || null,
    requestedPackHash: error.requestedPackHash || null,
  };
  const worldCreated = session.worldPath && fsSync.existsSync(session.worldPath);
  if (worldCreated) {
    session.state = "stopped";
    session.saveResult = "not-saved";
    await emitFor(session, "stopped", {
      sessionId: session.sessionId,
      worldPath: session.worldPath,
      saveResult: "not-saved",
    });
  } else {
    session.state = "stopped";
    await persistSession(session);
  }
  if (liveSessionId === session.sessionId) liveSessionId = null;
}

async function runStart(session) {
  const done = beginCustomerOp();
  try {
    await runStartBody(session);
  } finally {
    done();
  }
}

async function runStartBody(session) {
  if (session.state === "cancelled") return;
  session.state = "starting";
  liveSessionId = session.sessionId;
  await emitFor(session, "starting", {
    sessionId: session.sessionId,
    mode: session.mode,
    packFolder: session.packFolder,
    seed: session.seed,
    minecraftVersion: session.minecraftVersion,
  });

  const ready = readinessSnapshot({
    minecraftVersion: session.minecraftVersion,
    cachePath: session.cachePath,
    jdkPath: session.jdkPath,
  });
  if (ready.status !== "ready") {
    await failStartBeforeLaunch(session, {
      class: "permanent",
      code: "runtime-not-ready",
      message: `Runtime is not ready (${ready.status}) for cache ${session.cachePath}.`,
      setupStatus: ready.status,
    });
    return;
  }

  const reopenExisting = Boolean(session.worldSavePath && fsSync.existsSync(session.worldSavePath));
  if (!isVanillaPackToken(session.packFolder) && !reopenExisting) {
    if (!fsSync.existsSync(session.packFolder)) {
      await failStartBeforeLaunch(session, {
        class: "permanent",
        code: "pack-folder-missing",
        message: `Pack folder ${session.packFolder} is missing.`,
      });
      return;
    }
  }

  if (session.worldSavePath) {
    if (fsSync.existsSync(session.worldSavePath) && !(await worldPathReadable(session.worldSavePath))) {
      await failStartBeforeLaunch(session, {
        class: "permanent",
        code: "world-unreadable",
        message: `World save path ${session.worldSavePath} cannot be opened.`,
      });
      return;
    }
  }

  session.worldPath = await chooseWorldPath({
    cachePath: session.cachePath,
    packFolder: session.packFolder,
    seed: session.seed,
    worldSavePath: session.worldSavePath,
  });
  await persistSession(session);

  const preflight = await preflightSessionPack(session);
  session.packInspectDurationMs = preflight.durationMs ?? session.packInspectDurationMs;
  await persistSession(session);
  if (!preflight.ok) {
    await failStartBeforeLaunch(session, preflight.error);
    return;
  }

  session.onGeneratingNotice = async (error) => {
    session.lastError = error;
    await persistSession(session);
  };

  const startedAt = Date.now();
  const onExit = ({ code, signal }) => {
    if (session.ignoreProcessExit) return;
    if (session.state === "stopping" || session.state === "stopped" || session.state === "stopped-without-save") {
      return;
    }
    if (session.state === "starting" || session.state === "world-ready" || session.state === "spectator-ready") {
      session.state = "crashed";
      session.lastError = {
        class: "permanent",
        code: "session-crashed",
        message: `Session ${session.sessionId} crashed. Log: ${session.logPath}`,
        packFolder: session.packFolder,
        seed: session.seed,
        worldPath: session.worldPath,
        sessionId: session.sessionId,
        logPath: session.logPath,
      };
      emitFor(session, "crashed", {
        sessionId: session.sessionId,
        logPath: session.logPath,
        packFolder: session.packFolder,
        seed: session.seed,
        worldPath: session.worldPath,
      }).catch(() => {});
      if (liveSessionId === session.sessionId) liveSessionId = null;
      session.process = null;
      kickWorker();
    }
    session.exitCode = code;
    session.exitSignal = signal;
  };
  try {
    const onLaunch = async () => {
      await persistSession(session);
    };
    if (session.mode === "client") {
      await launchClientSession(session, { onExit, onLaunch });
    } else {
      await launchDedicatedServer(session, { onExit, onLaunch });
    }
  } catch (error) {
    session.startDurationMs = Date.now() - startedAt;
    if (session.state === "crashed") return;
    const transient = error.code === "port-busy" || error.code === "process-start-hiccup" || error.code === "download-interrupted";
    await failStartBeforeLaunch(session, {
      class: transient ? "transient" : "permanent",
      code: error.code || "process-start-hiccup",
      message: `${error.message || (session.mode === "client" ? "Minecraft client failed to start." : "Dedicated server failed to start.")} Log: ${session.logPath}`,
    });
    return;
  }

  session.startDurationMs = Date.now() - startedAt;
  if (session.state === "crashed") return;
  session.state = "world-ready";
  session.lastError = session.lastError?.code === "world-still-generating" ? session.lastError : null;
  await emitFor(session, "world-ready", {
    sessionId: session.sessionId,
    worldPath: session.worldPath,
    ports: publicPorts(session.ports),
    mode: session.mode,
    packContentHash: session.packContentHash,
  });
  if (currentFaults().crashAfterReady && session.pid) {
    session.crashAfterReadyArmed = true;
    applyFaults({ ...currentFaults(), crashAfterReady: false });
    try {
      process.kill(session.pid, "SIGKILL");
    } catch {
      // Crash reporting still runs from the process exit watcher.
    }
  }
}

async function runStop(session) {
  const done = beginCustomerOp();
  try {
    return await runStopBody(session);
  } finally {
    done();
  }
}

async function runStopBody(session) {
  if (!session) return failResult("permanent", "unknown-session-id", "Unknown session id.", {});
  if (session.state === "queued") {
    return cancelQueuedSession({ sessionId: session.sessionId });
  }
  if (["stopped", "stopped-without-save", "cancelled", "crashed"].includes(session.state)) {
    return okResult({
      sessionId: session.sessionId,
      state: session.state === "crashed" ? "stopped-without-save" : session.state,
      worldPath: session.worldPath,
      saveResult: session.saveResult || (session.state === "stopped" ? "saved" : "not-saved"),
      unsaved: session.unsaved ?? (session.state === "stopped" ? null : session.worldPath),
      logPath: session.logPath,
    });
  }
  session.state = "stopping";
  await emitFor(session, "stopping", {
    sessionId: session.sessionId,
    worldPath: session.worldPath,
  });
  session.onSaveDelayed = async (error) => {
    session.lastError = error;
    await persistSession(session);
  };
  const faults = currentFaults();
  if (faults.delayStopSaveMs > 0) {
    await sleep(faults.delayStopSaveMs);
  }
  const stopStarted = Date.now();
  let result = session.mode === "client" ? await stopClientSession(session) : await stopDedicatedServer(session);
  session.saveDurationMs = Date.now() - stopStarted;
  if (faults.failWorldSave) {
    result = { saved: false, unsaved: session.worldPath };
  }
  session.process = null;
  session.pid = session.pid;
  if (session.adoptWatch) {
    clearInterval(session.adoptWatch);
    session.adoptWatch = null;
  }
  if (result.saved) {
    session.state = "stopped";
    session.saveResult = "saved";
    session.unsaved = null;
  } else {
    session.state = "stopped-without-save";
    session.saveResult = "not-saved";
    session.unsaved = result.unsaved || session.worldPath;
  }
  await emitFor(session, "stopped", {
    sessionId: session.sessionId,
    worldPath: session.worldPath,
    saveResult: session.saveResult,
  });
  if (liveSessionId === session.sessionId) liveSessionId = null;
  return okResult({
    sessionId: session.sessionId,
    state: session.state,
    worldPath: session.worldPath,
    saveResult: session.saveResult,
    unsaved: session.unsaved,
    logPath: session.logPath,
  });
}

async function workerLoop() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (queue.length) {
      const live = liveSession();
      const nextIndex = queue.findIndex((job) => {
        if (job.type === "stop") return true;
        if (job.type === "spectator" || job.type === "capture") return true;
        if (job.type === "start") {
          if (live && sessionIsLive(live) && live.sessionId !== job.sessionId) return false;
          return true;
        }
        return false;
      });
      if (nextIndex < 0) break;
      const job = queue.splice(nextIndex, 1)[0];
      const session = sessions.get(job.sessionId);
      if (!session) continue;
      if (job.type === "start") {
        if (session.state === "cancelled") continue;
        await runStart(session);
      } else if (job.type === "stop") {
        job.resolve(await runStop(session));
      } else if (job.type === "spectator") {
        job.resolve(await runSpectator(session));
      } else if (job.type === "capture") {
        job.resolve(await runCapture(session, job.outputImagePath));
      }
    }
  } finally {
    workerRunning = false;
    if (queue.length) {
      const live = liveSession();
      const canRun = queue.some(
        (job) => job.type === "stop" || job.type === "spectator" || job.type === "capture" || !live || !sessionIsLive(live),
      );
      if (canRun) queueMicrotask(() => workerLoop());
    }
  }
}

function kickWorker() {
  queueMicrotask(() => {
    workerLoop().catch(() => {});
  });
}

export async function startMinecraftSession(options = {}) {
  const done = beginCustomerOp();
  const startedAt = Date.now();
  try {
    const packFolder = options.packFolder;
    const seed = options.seed;
    const mode = options.mode;
    const requestId = options.requestId || newId("req");
    const minecraftVersion = resolveMinecraftVersion(options.minecraftVersion);
    const cachePath = resolveCachePath(options.cachePath);

    if (packFolder == null || packFolder === "") {
      return failResult("permanent", "pack-folder-required", "packFolder is required and no fixture pack is substituted.", {
        seed: typeof seed === "string" ? seed : null,
        cachePath,
        minecraftVersion,
        requestId,
      });
    }
    if (!isDecimalSeed(seed)) {
      return failResult("permanent", "seed-not-decimal-string", "seed must be a decimal string of the signed 64-bit world seed.", {
        packFolder,
        seed: seed == null ? null : String(seed),
        cachePath,
        minecraftVersion,
        requestId,
      });
    }
    if (mode !== "server" && mode !== "client") {
      return failResult("permanent", "runtime-not-ready", `mode must be "client" or "server".`, {
        packFolder,
        seed,
        cachePath,
        minecraftVersion,
        requestId,
        mode,
      });
    }
    if (!isKnownMinecraftVersion(minecraftVersion)) {
      return failResult("permanent", "unknown-minecraft-version", `Minecraft version ${minecraftVersion} is unknown.`, {
        packFolder,
        seed,
        cachePath,
        minecraftVersion,
        requestId,
      });
    }
    const tokenVersion = vanillaTokenVersion(packFolder);
    if (tokenVersion && tokenVersion !== minecraftVersion) {
      return failResult(
        "permanent",
        "unknown-minecraft-version",
        `Vanilla token version ${tokenVersion} does not match Minecraft ${minecraftVersion}.`,
        { packFolder, seed, cachePath, minecraftVersion, requestId },
      );
    }
    const reopenExisting = Boolean(options.worldSavePath && fsSync.existsSync(path.resolve(options.worldSavePath)));
    if (!isVanillaPackToken(packFolder)) {
      const resolvedPack = path.resolve(packFolder);
      if (!fsSync.existsSync(resolvedPack) && !reopenExisting) {
        return failResult("permanent", "pack-folder-missing", `Pack folder ${resolvedPack} is missing.`, {
          packFolder: resolvedPack,
          seed,
          cachePath,
          minecraftVersion,
          requestId,
        });
      }
    }
    if (options.worldSavePath && fsSync.existsSync(options.worldSavePath)) {
      if (!(await worldPathReadable(options.worldSavePath))) {
        return failResult("permanent", "world-unreadable", `World save path ${path.resolve(options.worldSavePath)} cannot be opened.`, {
          packFolder,
          seed,
          worldPath: path.resolve(options.worldSavePath),
          cachePath,
          minecraftVersion,
          requestId,
        });
      }
    }

    return await withAcceptLock(async () => {
      await hydrateCache(cachePath);
      await reconcileDeadProcesses();

      if (requestIndex.has(requestId)) {
        const existing = sessions.get(requestIndex.get(requestId));
        if (existing) {
          return okResult({
            sessionId: existing.sessionId,
            state: existing.state === "queued" ? "queued" : existing.state === "starting" ? "starting" : existing.state,
            packFolder: existing.packFolder,
            seed: existing.seed,
            mode: existing.mode,
            requestId: existing.requestId,
            minecraftVersion: existing.minecraftVersion,
            cachePath: existing.cachePath,
          });
        }
      }

      const sessionId = newId("sess");
      const workDir = sessionWorkDir(cachePath, sessionId);
      const logPath = sessionLogPath(cachePath, sessionId);
      await fs.mkdir(workDir, { recursive: true });
      await fs.writeFile(logPath, "");

      const live = occupyingSession();
      const queued = Boolean(live && sessionIsLive(live));
      const session = {
        sessionId,
        state: queued ? "queued" : "starting",
        packFolder: isVanillaPackToken(packFolder) ? packFolder : path.resolve(packFolder),
        seed,
        mode,
        requestId,
        minecraftVersion,
        cachePath,
        worldSavePath: options.worldSavePath ? path.resolve(options.worldSavePath) : null,
        worldPath: options.worldSavePath ? path.resolve(options.worldSavePath) : null,
        ports: { game: null, query: null, rcon: null },
        logPath,
        workDir,
        lastEvent: null,
        lastSequenceNumber: null,
        lastError: null,
        packContentHash: null,
        generationSource: isVanillaPackToken(packFolder) ? "vanilla-token" : null,
        worldDatapackName: null,
        sourcePackFolderMissing: false,
        sourceHint: options.sourceHint || null,
        waitedForWrite: false,
        packInspectDurationMs: null,
        copyFileCount: 0,
        viewpoint: null,
        saveResult: null,
        unsaved: null,
        pid: null,
        process: null,
        launchCommand: null,
        retryCounts: { start: 0, save: 0, download: 0 },
        prepareDurationMs: null,
        startDurationMs: null,
        saveDurationMs: null,
        leftoverProcessSweep: null,
        jdkPath: options.jdkPath && options.jdkPath !== "java"
          ? options.jdkPath
          : lastPrepareRuntime()?.jdkPath && lastPrepareRuntime().jdkPath !== "java"
            ? lastPrepareRuntime().jdkPath
            : null,
        createdAt: new Date().toISOString(),
      };
      sessions.set(sessionId, session);
      requestIndex.set(requestId, sessionId);
      if (!queued) liveSessionId = sessionId;
      await persistSession(session);
      if (queued) {
        await emitFor(session, "queued", {
          sessionId,
          packFolder: session.packFolder,
          seed,
          mode,
          requestId,
        });
      }
      queue.push({ type: "start", sessionId });
      kickWorker();

      const immediateState = queued ? "queued" : "starting";
      if (Date.now() - startedAt > 1000) {
        // Queueing is local; still return the session id.
      }
      return okResult({
        sessionId,
        state: immediateState,
        packFolder: session.packFolder,
        seed,
        mode,
        requestId,
        minecraftVersion,
        cachePath,
      });
    });
  } finally {
    done();
  }
}

export async function stopMinecraftSession(options = {}) {
  const done = beginCustomerOp();
  try {
    const sessionId = options.sessionId;
    const session = sessionId ? sessions.get(sessionId) : liveSession();
    if (!session) {
      if (sessionId) {
        for (const cacheGuess of hydratedCaches) {
          const record = await readSessionRecord(cacheGuess, sessionId);
          if (record) {
            sessions.set(sessionId, { ...record, process: null });
            break;
          }
        }
      }
    }
    const found = sessionId ? sessions.get(sessionId) : liveSession();
    if (!found) {
      return failResult("permanent", "unknown-session-id", `Unknown session id ${sessionId || "(none)"}.`, {
        sessionId: sessionId || null,
      });
    }
    return await new Promise((resolve) => {
      queue.push({ type: "stop", sessionId: found.sessionId, resolve });
      kickWorker();
    });
  } finally {
    done();
  }
}

export async function getMinecraftSession(options = {}) {
  const done = beginCustomerOp();
  try {
    const cachePath = resolveCachePath(options.cachePath);
    await hydrateCache(cachePath);
    await reconcileDeadProcesses();
    if (options.sessionId) {
      let session = sessions.get(options.sessionId);
      if (!session) {
        const record = await readSessionRecord(cachePath, options.sessionId);
        if (record) {
          session = { ...record, process: null };
          sessions.set(record.sessionId, session);
        }
      }
      if (!session) {
        return failResult("permanent", "unknown-session-id", `Unknown session id ${options.sessionId}.`, {
          sessionId: options.sessionId,
          cachePath,
        });
      }
      return snapshotFromSession(session);
    }
    const live = liveSession();
    if (live) return snapshotFromSession(live);
    const index = await readSessionIndex(cachePath);
    const recentId = index?.liveSessionId || index?.mostRecentSessionId;
    if (recentId && sessions.has(recentId)) return snapshotFromSession(sessions.get(recentId));
    if (recentId) {
      const record = await readSessionRecord(cachePath, recentId);
      if (record) {
        sessions.set(record.sessionId, { ...record, process: null });
        return snapshotFromSession(sessions.get(record.sessionId));
      }
    }
    let latest = null;
    for (const session of sessions.values()) {
      if (!latest || String(session.createdAt) > String(latest.createdAt)) latest = session;
    }
    return snapshotFromSession(latest);
  } finally {
    done();
  }
}

export async function getSessionLogs(options = {}) {
  const done = beginCustomerOp();
  try {
    const sessionId = options.sessionId;
    if (!sessionId || !sessions.has(sessionId)) {
      const cachePath = resolveCachePath(options.cachePath);
      await hydrateCache(cachePath);
    }
    const session = sessions.get(sessionId);
    if (!session) {
      return failResult("permanent", "unknown-session-id", `Unknown session id ${sessionId}.`, {
        sessionId: sessionId || null,
      });
    }
    const maxLines = Number(options.maxLines) > 0 ? Number(options.maxLines) : 200;
    const read = await readLogLines(session.logPath, maxLines);
    return okResult({
      sessionId: session.sessionId,
      logPath: session.logPath,
      lines: read.lines,
      logFileMissing: read.logFileMissing,
    });
  } finally {
    done();
  }
}

export function sessionEvents(options = {}) {
  const onEvent = options.onEvent;
  if (typeof onEvent !== "function") {
    return () => {};
  }
  return subscribeSessionEvents({
    onEvent,
    lastSeenSequenceNumber: options.lastSeenSequenceNumber,
    sessionId: options.sessionId,
  });
}

export async function getSessionDiagnostics(options = {}) {
  const done = beginCustomerOp();
  try {
    const cachePath = resolveCachePath(options.cachePath);
    await hydrateCache(cachePath);
    let session = null;
    if (options.sessionId) {
      session = sessions.get(options.sessionId);
      if (!session) {
        return failResult("permanent", "unknown-session-id", `Unknown session id ${options.sessionId}.`, {
          sessionId: options.sessionId,
        });
      }
    } else {
      session = liveSession();
      if (!session) {
        const snap = await getMinecraftSession({ cachePath });
        if (snap.sessionId) session = sessions.get(snap.sessionId);
      }
    }
    const version = session?.minecraftVersion || resolveMinecraftVersion();
    const jdk = inspectJdk({ minecraftVersion: version, jdkPath: session?.jdkPath });
    return okResult({
      sessionId: session?.sessionId || null,
      jdkPath: jdk.jdkPath,
      cachePath: session?.cachePath || cachePath,
      packFolder: session?.packFolder || null,
      seed: session?.seed || null,
      worldSavePath: session?.worldSavePath || session?.worldPath || null,
      launchCommand: session?.launchCommand || null,
      ports: publicPorts(session?.ports),
      logPath: session?.logPath || null,
      prepareDurationMs: session?.prepareDurationMs ?? null,
      startDurationMs: session?.startDurationMs ?? null,
      pid: session?.pid || null,
      retryCounts: session?.retryCounts || { start: 0, save: 0, download: 0 },
      lastError: session?.lastError || null,
      packInspectDurationMs: session?.packInspectDurationMs ?? null,
      packContentHash: session?.packContentHash ?? null,
      copyFileCount: session?.copyFileCount ?? null,
      waitedForWrite: session?.waitedForWrite ?? null,
      saveDurationMs: session?.saveDurationMs ?? null,
      leftoverProcessSweep: session?.leftoverProcessSweep ?? null,
      downloadProgress: session?.downloadProgress ?? null,
      eulaAccepted: session?.cachePath ? eulaIsAccepted(session.cachePath) : eulaIsAccepted(cachePath),
    });
  } finally {
    done();
  }
}

async function findSession(sessionId, cachePathHint) {
  if (!sessionId) return null;
  let session = sessions.get(sessionId);
  if (session) return session;
  const cachePath = resolveCachePath(cachePathHint);
  await hydrateCache(cachePath);
  session = sessions.get(sessionId);
  if (session) return session;
  for (const cacheGuess of hydratedCaches) {
    const record = await readSessionRecord(cacheGuess, sessionId);
    if (record) {
      session = { ...record, process: null };
      sessions.set(sessionId, session);
      return session;
    }
  }
  return null;
}

function namedSessionError(session, klass, code, message, extras = {}) {
  return failResult(klass, code, message, {
    sessionId: session?.sessionId ?? extras.sessionId ?? null,
    packFolder: session?.packFolder ?? null,
    seed: session?.seed ?? null,
    worldPath: session?.worldPath ?? null,
    logPath: session?.logPath ?? null,
    cachePath: session?.cachePath ?? null,
    mode: session?.mode ?? null,
    state: session?.state ?? extras.state ?? null,
    ...extras,
  });
}

async function waitForSpectatorReadyState(session, budgetMs) {
  const started = Date.now();
  while (Date.now() - started < budgetMs) {
    if (session.state === "world-ready" || session.state === "spectator-ready") return session.state;
    if (["stopped", "stopped-without-save", "cancelled", "crashed", "stopping"].includes(session.state)) {
      return session.state;
    }
    await sleep(150);
  }
  return session.state;
}

async function runSpectator(session) {
  const done = beginCustomerOp();
  try {
    if (!session) {
      return failResult("permanent", "unknown-session-id", "Unknown session id.", {});
    }
    if (session.mode === "server") {
      return namedSessionError(
        session,
        "permanent",
        "no-client-window",
        `Session ${session.sessionId} is a server session and has no client window.`,
      );
    }
    if (["stopped", "stopped-without-save", "cancelled", "crashed", "stopping"].includes(session.state)) {
      return namedSessionError(
        session,
        "permanent",
        "session-not-ready-for-spectator",
        `Session ${session.sessionId} is ${session.state} and cannot enter spectator.`,
      );
    }
    if (session.state !== "world-ready" && session.state !== "spectator-ready") {
      return namedSessionError(
        session,
        "transient",
        "world-not-ready",
        `Session ${session.sessionId} is ${session.state}; spectator waited and the world is still not ready.`,
      );
    }
    if (session.state === "spectator-ready" && session.viewpoint) {
      return snapshotFromSession(session);
    }
    const viewpoint = await putClientInSpectator(session);
    session.viewpoint = viewpoint;
    session.state = "spectator-ready";
    session.lastError = null;
    await emitFor(session, "spectator-ready", {
      sessionId: session.sessionId,
      viewpoint,
    });
    return snapshotFromSession(session);
  } catch (error) {
    if (session && ["stopped", "stopped-without-save", "cancelled", "crashed", "stopping"].includes(session.state)) {
      return namedSessionError(
        session,
        "permanent",
        "session-not-ready-for-spectator",
        `Session ${session.sessionId} is ${session.state} and cannot enter spectator.`,
      );
    }
    return namedSessionError(
      session,
      "transient",
      error.code === "world-not-ready" ? "world-not-ready" : "world-not-ready",
      error.message || `Spectator stayed unfinished for session ${session?.sessionId}.`,
    );
  } finally {
    done();
  }
}

async function runCapture(session, outputImagePath) {
  const done = beginCustomerOp();
  try {
    if (!session) {
      return failResult("permanent", "unknown-session-id", "Unknown session id.", {});
    }
    if (session.mode === "server") {
      return okResult({
        worldPath: session.worldPath,
        reason: "no-window",
      });
    }
    if (!outputImagePath) {
      return namedSessionError(
        session,
        "permanent",
        "unknown-session-id",
        `captureSessionView for session ${session.sessionId} needs outputImagePath.`,
      );
    }
    if (session.state !== "world-ready" && session.state !== "spectator-ready") {
      return namedSessionError(
        session,
        "permanent",
        "world-not-ready",
        `Session ${session.sessionId} is ${session.state} and is not world-ready for capture.`,
      );
    }
    const captured = await captureClientWindow(session, outputImagePath);
    return okResult({ imagePath: captured.imagePath });
  } catch (error) {
    if (error.code === "window-busy" || error.transient) {
      return namedSessionError(
        session,
        "transient",
        "window-busy",
        error.message || `Client window stayed busy for session ${session.sessionId}.`,
      );
    }
    return namedSessionError(
      session,
      "permanent",
      error.code || "world-not-ready",
      error.message || `Capture failed for session ${session.sessionId}.`,
    );
  } finally {
    done();
  }
}

export async function openSpectator(options = {}) {
  const done = beginCustomerOp();
  try {
    const sessionId = options.sessionId;
    const session = await findSession(sessionId, options.cachePath);
    if (!session) {
      return failResult("permanent", "unknown-session-id", `Unknown session id ${sessionId || "(none)"}.`, {
        sessionId: sessionId || null,
      });
    }
    if (session.mode === "server") {
      return namedSessionError(
        session,
        "permanent",
        "no-client-window",
        `Session ${session.sessionId} is a server session and has no client window.`,
      );
    }
    if (["stopped", "stopped-without-save", "cancelled", "crashed"].includes(session.state)) {
      return namedSessionError(
        session,
        "permanent",
        "session-not-ready-for-spectator",
        `Session ${session.sessionId} is ${session.state} and cannot enter spectator.`,
      );
    }
    const waited = await waitForSpectatorReadyState(session, SPECTATOR_WAIT_BUDGET_MS);
    if (["stopped", "stopped-without-save", "cancelled", "crashed", "stopping"].includes(waited)) {
      return namedSessionError(
        session,
        "permanent",
        "session-not-ready-for-spectator",
        `Session ${session.sessionId} is ${session.state} and cannot enter spectator.`,
      );
    }
    if (waited !== "world-ready" && waited !== "spectator-ready") {
      return namedSessionError(
        session,
        "transient",
        "world-not-ready",
        `Session ${session.sessionId} is still ${session.state} after waiting for world-ready.`,
      );
    }
    return await new Promise((resolve) => {
      queue.push({ type: "spectator", sessionId: session.sessionId, resolve });
      kickWorker();
    });
  } finally {
    done();
  }
}

export async function captureSessionView(options = {}) {
  const done = beginCustomerOp();
  try {
    const sessionId = options.sessionId;
    const session = await findSession(sessionId, options.cachePath);
    if (!session) {
      return failResult("permanent", "unknown-session-id", `Unknown session id ${sessionId || "(none)"}.`, {
        sessionId: sessionId || null,
      });
    }
    if (session.mode === "server") {
      if (!session.worldPath) {
        await waitForSpectatorReadyState(session, SPECTATOR_WAIT_BUDGET_MS);
      }
      return okResult({
        worldPath: session.worldPath,
        reason: "no-window",
      });
    }
    const waited = await waitForSpectatorReadyState(session, SPECTATOR_WAIT_BUDGET_MS);
    if (waited !== "world-ready" && waited !== "spectator-ready") {
      return namedSessionError(
        session,
        "permanent",
        ["stopped", "stopped-without-save", "cancelled", "crashed"].includes(session.state)
          ? "session-not-ready-for-spectator"
          : "world-not-ready",
        `Session ${session.sessionId} is ${session.state} and is not world-ready for capture.`,
      );
    }
    return await new Promise((resolve) => {
      queue.push({
        type: "capture",
        sessionId: session.sessionId,
        outputImagePath: options.outputImagePath,
        resolve,
      });
      kickWorker();
    });
  } finally {
    done();
  }
}

export async function cancelQueuedSession(options = {}) {
  const done = beginCustomerOp();
  try {
    const sessionId = options.sessionId;
    const session = sessions.get(sessionId);
    if (!session) {
      return failResult("permanent", "unknown-session-id", `Unknown session id ${sessionId}.`, {
        sessionId: sessionId || null,
      });
    }
    if (session.state !== "queued") {
      return failResult(
        "permanent",
        "session-already-starting",
        `Session ${sessionId} is already starting or no longer queued.`,
        {
          sessionId,
          packFolder: session.packFolder,
          seed: session.seed,
          worldPath: session.worldPath,
          logPath: session.logPath,
        },
      );
    }
    session.state = "cancelled";
    session.saveResult = "cancelled";
    const queuedIndex = queue.findIndex((job) => job.type === "start" && job.sessionId === sessionId);
    if (queuedIndex >= 0) queue.splice(queuedIndex, 1);
    await emitFor(session, "stopped", {
      sessionId,
      worldPath: session.worldPath,
      saveResult: "cancelled",
    });
    return okResult({ sessionId, state: "cancelled" });
  } finally {
    done();
  }
}

export async function resumeOwnedSessions(cachePath) {
  const root = path.resolve(cachePath);
  hydratedCaches.delete(root);
  await hydrateCache(root);
  await yieldToCustomerOps();
  let swept = 0;
  for (const session of sessions.values()) {
    if (session.cachePath !== root) continue;
    session.workDir = session.workDir || sessionWorkDir(root, session.sessionId);
    session.logPath = session.logPath || sessionLogPath(root, session.sessionId);
    if (session.state === "queued") {
      queue.push({ type: "start", sessionId: session.sessionId });
      continue;
    }
    if (!["starting", "world-ready", "spectator-ready", "stopping"].includes(session.state)) continue;
    if (session.pid && pidAlive(session.pid)) {
      session.process = session.process || adoptPidProcess(session.pid);
      liveSessionId = session.sessionId;
      const onExit = ({ code, signal }) => {
        if (session.ignoreProcessExit) return;
        if (session.state === "stopping" || session.state === "stopped" || session.state === "stopped-without-save") {
          return;
        }
        if (session.state === "starting" || session.state === "world-ready" || session.state === "spectator-ready") {
          session.state = "crashed";
          session.lastError = {
            class: "permanent",
            code: "session-crashed",
            message: `Session ${session.sessionId} crashed. Log: ${session.logPath}`,
            packFolder: session.packFolder,
            seed: session.seed,
            worldPath: session.worldPath,
            sessionId: session.sessionId,
            logPath: session.logPath,
          };
          emitFor(session, "crashed", {
            sessionId: session.sessionId,
            logPath: session.logPath,
            packFolder: session.packFolder,
            seed: session.seed,
            worldPath: session.worldPath,
          }).catch(() => {});
          if (liveSessionId === session.sessionId) liveSessionId = null;
          session.process = null;
          kickWorker();
        }
        session.exitCode = code;
        session.exitSignal = signal;
      };
      if (!session.process.stdin) watchAdoptedPid(session, onExit);
      continue;
    }
    swept += 1;
    session.state = "crashed";
    session.lastError = {
      class: "permanent",
      code: "session-crashed",
      message: `Session ${session.sessionId} crashed. Log: ${session.logPath}`,
      packFolder: session.packFolder,
      seed: session.seed,
      worldPath: session.worldPath,
      sessionId: session.sessionId,
      logPath: session.logPath,
    };
    session.leftoverProcessSweep = { sweptAt: new Date().toISOString(), pid: session.pid || null };
    await emitFor(session, "crashed", {
      sessionId: session.sessionId,
      logPath: session.logPath,
      packFolder: session.packFolder,
      seed: session.seed,
      worldPath: session.worldPath,
    });
    if (liveSessionId === session.sessionId) liveSessionId = null;
  }
  if (swept) {
    for (const session of sessions.values()) {
      if (session.cachePath === root) session.leftoverProcessSweep = session.leftoverProcessSweep || { swept, sweptAt: new Date().toISOString() };
    }
  }
  kickWorker();
  return { ok: true, cachePath: root, swept };
}

export { okResult };
