import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { launchDefaults, repoRoot } from "./defaults.js";
import { getExperiment } from "./experiments.js";
import { recordLog } from "./logs.js";

const DECIMAL_SEED = /^-?\d+$/;
const START_WAIT_MS = 15_000;
const PROBE_TIMEOUT_MS = 1500;
const HANDOFF_RETRY_START_MS = 40;
const HANDOFF_RETRY_CAP_MS = 1000;
const HANDOFF_RETRY_BUDGET_MS = 15_000;

const handoff = {
  queueDepth: 0,
  running: false,
  state: "idle",
  founderWork: 0,
  lastResult: null,
  lastFailure: null,
  events: [],
  sequenceNumber: 0,
  keptPackFolder: null,
  keptSeed: null,
  startedLab: null,
};

let handoffTail = Promise.resolve();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function namedFailure({
  kind = "permanent",
  code,
  message,
  storePath = null,
  experimentId = null,
  seed = null,
  packFolder = null,
  minecraftLabUrl = null,
} = {}) {
  return {
    ok: false,
    class: kind,
    kind,
    code,
    reason: message,
    storePath,
    experimentId,
    seed,
    packFolder,
    minecraftLabUrl,
    packKept: true,
    seedKept: true,
    failure: {
      kind,
      class: kind,
      code,
      message,
      storePath,
      experimentId,
      seed,
      packFolder,
      minecraftLabUrl,
    },
  };
}

function failureKind(result) {
  return result?.failure?.kind || result?.failure?.class || result?.kind || result?.class || null;
}

function isTransient(result) {
  return result && result.ok === false && failureKind(result) === "transient";
}

function asDecimalSeed(value) {
  if (value == null || value === "") return null;
  const seed = String(value).trim();
  if (!DECIMAL_SEED.test(seed)) return false;
  return seed;
}

function resolvedStorePath(input = {}) {
  return input.storePath || launchDefaults().storePath;
}

function defaultMinecraftLabUrl() {
  if (process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL) {
    return String(process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL).replace(/\/$/, "");
  }
  if (process.env.MINECRAFT_LAB_URL) {
    return String(process.env.MINECRAFT_LAB_URL).replace(/\/$/, "");
  }
  const port = Number(process.env.MINECRAFT_LAB_PORT || 4174);
  return `http://127.0.0.1:${port}`;
}

function minecraftLabRoot() {
  return path.join(repoRoot(), "apps", "minecraft-lab");
}

function shouldOpenBrowser(input = {}) {
  if (input.openBrowser === false) return false;
  if (process.env.FAST_PREVIEW_LAB_NO_OPEN === "1") return false;
  if (process.env.FAST_PREVIEW_LAB_HANDOFF_NO_OPEN === "1") return false;
  return true;
}

function shouldStartMinecraftLab() {
  return process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_NO_START !== "1";
}

function emitHandoffRequested({ experimentId, seed, storePath }) {
  handoff.sequenceNumber += 1;
  const event = {
    event: "handoff-requested",
    experimentId,
    seed: seed || null,
    storePath,
    sequenceNumber: handoff.sequenceNumber,
    at: new Date().toISOString(),
  };
  handoff.events.push(event);
  if (handoff.events.length > 80) handoff.events.splice(0, handoff.events.length - 80);
  recordLog({
    operation: "handoff-requested",
    experimentId,
    seed: seed || null,
    storePath,
    sequenceNumber: event.sequenceNumber,
  });
  return event;
}

function enqueueHandoff(worker) {
  handoff.queueDepth += 1;
  if (handoff.running) handoff.state = "queued";
  else handoff.state = handoff.queueDepth > 1 ? "queued" : "running";
  const run = handoffTail.then(async () => {
    handoff.running = true;
    handoff.state = "running";
    handoff.founderWork += 1;
    try {
      return await worker();
    } finally {
      handoff.founderWork -= 1;
      handoff.running = false;
      handoff.queueDepth = Math.max(0, handoff.queueDepth - 1);
      if (handoff.running) handoff.state = "running";
      else if (handoff.queueDepth > 0) handoff.state = "queued";
      else handoff.state = "idle";
    }
  });
  handoffTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { ok: false, raw: text };
    }
    return { ok: response.ok, status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function probeMinecraftLab(baseUrl) {
  try {
    const probed = await fetchJson(`${baseUrl}/api/defaults`, { timeoutMs: PROBE_TIMEOUT_MS });
    return probed.body?.ok === true && probed.body?.firstScreen === "start-session" ? probed.body : null;
  } catch {
    return null;
  }
}

function parseLabUrl(baseUrl) {
  const parsed = new URL(baseUrl);
  return {
    host: parsed.hostname || "127.0.0.1",
    port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
  };
}

async function waitForMinecraftLab(baseUrl, timeoutMs = START_WAIT_MS) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const probed = await probeMinecraftLab(baseUrl);
    if (probed) return probed;
    await sleep(80);
  }
  return null;
}

function startMinecraftLabProcess({ storePath, baseUrl }) {
  const labRoot = minecraftLabRoot();
  const serverPath = path.join(labRoot, "src", "server.js");
  if (!fs.existsSync(serverPath)) {
    return {
      ok: false,
      failure: namedFailure({
        code: "minecraft-lab-unavailable",
        message: `Minecraft Lab could not be started because ${serverPath} is missing.`,
        storePath,
        minecraftLabUrl: baseUrl,
      }).failure,
    };
  }
  const { port } = parseLabUrl(baseUrl);
  const child = spawn(process.execPath, [serverPath], {
    cwd: labRoot,
    env: {
      ...process.env,
      PORT: String(port),
      MINECRAFT_LAB_PORT: String(port),
      MINECRAFT_LAB_NO_OPEN: "1",
      MINECRAFT_LAB_STORE: storePath,
    },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  handoff.startedLab = { pid: child.pid, url: baseUrl, storePath };
  recordLog({
    operation: "startMinecraftLab",
    pid: child.pid,
    url: baseUrl,
    storePath,
  });
  return { ok: true, pid: child.pid };
}

async function ensureMinecraftLab({ storePath, minecraftLabUrl }) {
  const baseUrl = (minecraftLabUrl || defaultMinecraftLabUrl()).replace(/\/$/, "");
  const existing = await probeMinecraftLab(baseUrl);
  if (existing) {
    return { ok: true, url: baseUrl, defaults: existing, started: false };
  }
  if (!shouldStartMinecraftLab()) {
    return namedFailure({
      code: "minecraft-lab-unavailable",
      message: `Minecraft Lab could not be started at ${baseUrl}. The pack and seed stay on this screen.`,
      storePath,
      minecraftLabUrl: baseUrl,
    });
  }
  const launched = startMinecraftLabProcess({ storePath, baseUrl });
  if (launched.ok === false) {
    return namedFailure({
      code: launched.failure.code,
      message: launched.failure.message,
      storePath,
      minecraftLabUrl: baseUrl,
    });
  }
  const ready = await waitForMinecraftLab(baseUrl);
  if (!ready) {
    return namedFailure({
      kind: "transient",
      code: "minecraft-lab-unavailable",
      message: `Minecraft Lab could not be started at ${baseUrl}. The pack and seed stay on this screen.`,
      storePath,
      minecraftLabUrl: baseUrl,
    });
  }
  return { ok: true, url: baseUrl, defaults: ready, started: true };
}

async function instructMinecraftLab({ labUrl, storePath, experimentId, seed }) {
  const started = Date.now();
  let delay = HANDOFF_RETRY_START_MS;
  let last = null;
  while (true) {
    try {
      const posted = await fetchJson(`${labUrl}/api/handoff`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          storePath,
          experimentId,
          seed: seed || undefined,
        }),
        timeoutMs: 8000,
      });
      last = posted.body;
      if (posted.ok && last) {
        return last;
      }
      last = namedFailure({
        kind: "transient",
        code: "minecraft-lab-handoff-failed",
        message: `Minecraft Lab did not accept the handoff for Experiment ${experimentId} at ${labUrl}.`,
        storePath,
        experimentId,
        seed,
        minecraftLabUrl: labUrl,
      });
    } catch (error) {
      last = namedFailure({
        kind: "transient",
        code: "minecraft-lab-handoff-failed",
        message: `Minecraft Lab could not be instructed at ${labUrl}. ${error.message}`,
        storePath,
        experimentId,
        seed,
        minecraftLabUrl: labUrl,
      });
    }
    if (!isTransient(last)) return last;
    const elapsed = Date.now() - started;
    if (elapsed + delay >= HANDOFF_RETRY_BUDGET_MS) return last;
    recordLog({
      operation: "instructMinecraftLab",
      retryBackoffMs: delay,
      experimentId,
      outcome: "retry-transient",
    });
    await sleep(delay);
    delay = Math.min(delay * 2, HANDOFF_RETRY_CAP_MS);
  }
}

function openMinecraftLabBrowser(url) {
  if (process.platform === "darwin") {
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  }
}

function handoffUrl(labUrl, experimentId, seed) {
  const url = new URL("/", labUrl);
  url.searchParams.set("experimentId", experimentId);
  if (seed) url.searchParams.set("seed", seed);
  return url.toString();
}

export function founderHandoffCount() {
  return handoff.founderWork;
}

export function handoffStatus() {
  return {
    ok: true,
    state: handoff.state,
    queueDepth: handoff.queueDepth,
    lastResult: handoff.lastResult,
    lastFailure: handoff.lastFailure,
    events: handoff.events.slice(),
    keptPackFolder: handoff.keptPackFolder,
    keptSeed: handoff.keptSeed,
    minecraftLabUrl: defaultMinecraftLabUrl(),
    startedLab: handoff.startedLab,
  };
}

export function handoffEvents() {
  return handoff.events.slice();
}

export function resetHandoffState() {
  handoff.queueDepth = 0;
  handoff.running = false;
  handoff.state = "idle";
  handoff.founderWork = 0;
  handoff.lastResult = null;
  handoff.lastFailure = null;
  handoff.events = [];
  handoff.sequenceNumber = 0;
  handoff.keptPackFolder = null;
  handoff.keptSeed = null;
}

export async function stopStartedMinecraftLab() {
  const started = handoff.startedLab;
  handoff.startedLab = null;
  if (!started?.pid) return { ok: true, stopped: false };
  try {
    process.kill(started.pid, "SIGTERM");
  } catch {
    // The lab process may already have exited.
  }
  return { ok: true, stopped: true, pid: started.pid };
}

async function runHandoff(input = {}) {
  const defaults = launchDefaults();
  const storePath = resolvedStorePath(input);
  const experimentId = input.experimentId == null ? "" : String(input.experimentId).trim();
  const packFolder = input.packFolder || input.workingPackFolder || null;
  const seedInput = asDecimalSeed(input.seed);
  handoff.keptPackFolder = packFolder;
  handoff.keptSeed = input.seed == null || input.seed === "" ? null : String(input.seed);

  if (seedInput === false) {
    const failed = namedFailure({
      code: "invalid-seed",
      message: `Seed ${input.seed} is not a decimal string. The pack and seed stay on this screen.`,
      storePath,
      experimentId: experimentId || null,
      seed: String(input.seed),
      packFolder,
    });
    handoff.lastFailure = failed;
    return failed;
  }
  const seed = seedInput;

  if (!experimentId) {
    const failed = namedFailure({
      code: "no-saved-experiment",
      message: "no saved Experiment yet. Save the Experiment before opening Minecraft Lab. The working pack stays on this screen.",
      storePath,
      experimentId: null,
      seed,
      packFolder,
    });
    handoff.lastFailure = failed;
    handoff.lastResult = failed;
    recordLog({
      operation: "handOffToMinecraftLab",
      ok: false,
      code: failed.failure.code,
      packFolder,
      seed,
    });
    return failed;
  }

  emitHandoffRequested({ experimentId, seed, storePath });

  const loaded = await getExperiment({ storePath, experimentId });
  if (loaded?.ok === false) {
    const code = loaded.failure?.code || loaded.code || "experiment-not-found";
    const failed = namedFailure({
      kind: loaded.failure?.kind || loaded.kind || "permanent",
      code,
      message:
        loaded.failure?.message ||
        loaded.reason ||
        `Experiment ${experimentId} was not found in store ${storePath}.`,
      storePath,
      experimentId,
      seed,
      packFolder,
    });
    if (code === "experiment-not-found" && !String(failed.failure.message).includes(experimentId)) {
      failed.failure.message = `Experiment ${experimentId} was not found in store ${storePath}.`;
      failed.reason = failed.failure.message;
    }
    handoff.lastFailure = failed;
    handoff.lastResult = failed;
    recordLog({
      operation: "handOffToMinecraftLab",
      ok: false,
      code,
      experimentId,
      storePath,
    });
    return failed;
  }

  const lab = await ensureMinecraftLab({
    storePath,
    minecraftLabUrl: input.minecraftLabUrl,
  });
  if (lab.ok === false) {
    const failed = {
      ...lab,
      experimentId,
      seed,
      packFolder: loaded.packSnapshotPath || packFolder,
      packSnapshotPath: loaded.packSnapshotPath,
      packKept: true,
      seedKept: true,
    };
    handoff.lastFailure = failed;
    handoff.lastResult = failed;
    recordLog({
      operation: "handOffToMinecraftLab",
      ok: false,
      code: failed.failure?.code,
      experimentId,
      minecraftLabUrl: failed.minecraftLabUrl || failed.failure?.minecraftLabUrl,
    });
    return failed;
  }

  const instructed = await instructMinecraftLab({
    labUrl: lab.url,
    storePath,
    experimentId,
    seed,
  });

  if (instructed?.experimentFailure || instructed?.ok === false) {
    const missingId =
      instructed.experimentFailure?.experimentId ||
      instructed.handoff?.experimentId ||
      experimentId;
    const failed = namedFailure({
      code: instructed.experimentFailure?.failure?.code || instructed.failure?.code || "experiment-not-found",
      message:
        instructed.experimentFailure?.failure?.message ||
        instructed.failure?.message ||
        `Experiment ${missingId} was not found. Minecraft Lab did not invent a pack.`,
      storePath,
      experimentId: missingId,
      seed,
      packFolder: loaded.packSnapshotPath || packFolder,
      minecraftLabUrl: lab.url,
    });
    handoff.lastFailure = failed;
    handoff.lastResult = failed;
    return failed;
  }

  const loadedPack = instructed.packFolder || instructed.selectedExperiment?.packSnapshotPath || null;
  if (loadedPack && loaded.packSnapshotPath && loadedPack !== loaded.packSnapshotPath) {
    const failed = namedFailure({
      code: "minecraft-lab-pack-mismatch",
      message: `Minecraft Lab opened pack ${loadedPack} instead of saved snapshot ${loaded.packSnapshotPath}. The pack and seed stay on this screen.`,
      storePath,
      experimentId,
      seed,
      packFolder: loaded.packSnapshotPath,
      minecraftLabUrl: lab.url,
    });
    handoff.lastFailure = failed;
    handoff.lastResult = failed;
    return failed;
  }

  const openedUrl = handoffUrl(lab.url, experimentId, seed);
  if (shouldOpenBrowser(input)) {
    openMinecraftLabBrowser(openedUrl);
  }

  const result = {
    ok: true,
    handed: true,
    experimentId,
    seed: seed || instructed.seed || instructed.selectedExperiment?.defaultSeed || null,
    storePath,
    packSnapshotPath: loaded.packSnapshotPath,
    packFolder: loaded.packSnapshotPath,
    minecraftLabUrl: openedUrl,
    minecraftLabBaseUrl: lab.url,
    minecraftLabStarted: lab.started === true,
    instructed: true,
    copiedPackFiles: false,
    startedMinecraftSession: false,
    event: "handoff-requested",
    minecraftLab: {
      experimentId: instructed.selectedExperiment?.experimentId || instructed.handoff?.experimentId || experimentId,
      packFolder: loadedPack || loaded.packSnapshotPath,
      seed: instructed.seed || seed || null,
      loaded: instructed.handoff?.loaded === true || instructed.selectedExperiment?.experimentId === experimentId,
    },
  };
  handoff.lastResult = result;
  handoff.lastFailure = null;
  recordLog({
    operation: "handOffToMinecraftLab",
    ok: true,
    experimentId,
    seed: result.seed,
    minecraftLabUrl: openedUrl,
  });
  return result;
}

export async function handOffToMinecraftLab(input = {}) {
  return enqueueHandoff(() => runHandoff(input));
}
