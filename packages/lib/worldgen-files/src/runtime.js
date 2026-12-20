import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TARGET_MINECRAFT_VERSION = "26.4.1";
export const TARGET_PACK_FORMAT = { major: 129, minor: 0 };
export const READ_BUDGET_MS = 15_000;
export const WRITE_WAIT_MS = 30_000;
export const WRITE_BUDGET_MS = 30_000;
export const INCOMPLETE_MARKER = ".worldgen-files-write-incomplete";
export const WRITE_JOURNAL = ".worldgen-files-write-journal.json";
export const WRITE_STAGING_DIR = ".worldgen-files-staging";
export const PACK_MANIFEST = ".worldgen-files-pack.json";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");

const VERSION_FORMATS = {
  "26.4.1": { major: 129, minor: 0 },
  "26.4": { major: 129, minor: 0 },
};

let eventSequence = 0;
const eventLog = [];
const telemetryLog = [];
const listeners = new Set();
const writeLocks = new Map();
let customerOps = 0;
let cleanupRunning = false;
let simulatedBusyUntil = 0;
let simulatedBusyCode = "EBUSY";

export function packageRoot() {
  return PACKAGE_ROOT;
}

export function repoRoot() {
  return REPO_ROOT;
}

export function expectedPackFormat(minecraftVersion) {
  return VERSION_FORMATS[minecraftVersion] || null;
}

export function expectedVanillaCachePath(minecraftVersion) {
  const override = process.env.WORLDGEN_FILES_VANILLA_CACHE;
  if (override) {
    const resolved = path.resolve(override);
    if (path.basename(resolved) === minecraftVersion) return resolved;
    return path.join(resolved, minecraftVersion);
  }
  return path.join(os.homedir(), ".cache", "minecraft-projects", "vanilla-cache", minecraftVersion);
}

export function expectedGameFilesPath(minecraftVersion) {
  const override = process.env.MINECRAFT_GAME_CACHE;
  const root = override
    ? path.resolve(override)
    : path.join(os.homedir(), ".cache", "minecraft-projects", "game-files");
  return path.join(root, "versions", minecraftVersion);
}

export function failure(kind, code, message, extras = {}) {
  return {
    kind,
    code,
    message,
    minecraftVersion: extras.minecraftVersion ?? null,
    packFolder: extras.packFolder ?? null,
    biomeName: extras.biomeName ?? null,
    path: extras.path ?? null,
    missingReferences: extras.missingReferences ?? [],
  };
}

export function failResult(kind, code, message, extras = {}) {
  const fail = failure(kind, code, message, extras);
  return {
    ok: false,
    minecraftVersion: extras.minecraftVersion ?? null,
    packFolder: extras.packFolder ?? null,
    biomeName: extras.biomeName ?? null,
    failure: fail,
  };
}

export function emitEvent(type, payload) {
  eventSequence += 1;
  const event = {
    sequence: eventSequence,
    type,
    at: new Date().toISOString(),
    ...payload,
  };
  eventLog.push(event);
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Event delivery must not hide the function result.
    }
  }
  return event;
}

export function subscribeWorldgenFiles(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getWorldgenFilesEvents() {
  return eventLog.slice();
}

export function getWorldgenFilesTelemetry() {
  return telemetryLog.slice();
}

export function detectEventGap(events = eventLog) {
  if (!events.length) return { gap: false, missing: null };
  const sequences = events.map((event) => event.sequence).sort((a, b) => a - b);
  const missing = [];
  let expected = sequences[0] === 1 ? 1 : sequences[0];
  if (sequences[0] !== 1) {
    missing.push({ from: 1, to: sequences[0] - 1 });
  }
  for (const sequence of sequences) {
    if (sequence > expected) missing.push({ from: expected, to: sequence - 1 });
    expected = Math.max(expected, sequence + 1);
  }
  if (!missing.length) return { gap: false, missing: null };
  const first = missing[0];
  const last = missing[missing.length - 1];
  return {
    gap: true,
    missing: missing.length === 1 && first.from === first.to
      ? String(first.from)
      : `${first.from}-${last.to}`,
    ranges: missing,
  };
}

export function recordTelemetry(entry) {
  telemetryLog.push(entry);
}

export function beginPackWrite(packFolder) {
  const key = path.resolve(packFolder);
  const hadPrevious = writeLocks.has(key);
  let release;
  const done = new Promise((resolve) => {
    release = resolve;
  });
  const current = writeLocks.get(key) || Promise.resolve();
  const next = current.then(() => done, () => done);
  writeLocks.set(key, next);
  return {
    waitedBecause: hadPrevious
      ? "This write was queued behind an earlier write to the same folder."
      : "",
    wait: current,
    finish() {
      release();
      if (writeLocks.get(key) === next) writeLocks.delete(key);
    },
  };
}

export async function acquirePackWrite(packFolder) {
  const lock = beginPackWrite(packFolder);
  await lock.wait;
  return lock;
}

export function finishPackWrite(packFolder) {
  const key = path.resolve(packFolder);
  writeLocks.delete(key);
}

export function packWriteInFlight(packFolder) {
  return writeLocks.has(path.resolve(packFolder));
}

export function beginCustomerWork() {
  customerOps += 1;
}

export function endCustomerWork() {
  customerOps = Math.max(0, customerOps - 1);
}

export function customerWorkActive(packFolder = null) {
  if (customerOps > 0) return true;
  if (packFolder) return packWriteInFlight(packFolder);
  return writeLocks.size > 0;
}

export function sandboxCleanupRunning() {
  return cleanupRunning;
}

export function simulateTransientIoBusy(durationMs = 120, code = "EBUSY") {
  simulatedBusyUntil = Date.now() + Math.max(0, durationMs);
  simulatedBusyCode = code;
}

export function clearSimulatedTransientIoBusy() {
  simulatedBusyUntil = 0;
}

function throwIfSimulatedBusy() {
  if (Date.now() < simulatedBusyUntil) {
    const error = new Error("simulated filesystem busy");
    error.code = simulatedBusyCode;
    throw error;
  }
}

export async function waitForPackWrite(packFolder, budgetMs = WRITE_WAIT_MS) {
  const key = path.resolve(packFolder);
  const pending = writeLocks.get(key);
  if (!pending) return { waited: false, timedOut: false };
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("timeout"), budgetMs);
  });
  const result = await Promise.race([pending.then(() => "done"), timeout]);
  clearTimeout(timer);
  if (result === "timeout") return { waited: true, timedOut: true };
  return { waited: true, timedOut: false };
}

function isTransientIo(error) {
  return ["EBUSY", "EAGAIN", "EMFILE", "ENFILE", "EINTR", "ETIMEDOUT"].includes(error?.code);
}

export async function withIoRetry(operation, budgetMs = READ_BUDGET_MS) {
  const started = Date.now();
  let delay = 25;
  let attempts = 0;
  let lastError = null;
  while (Date.now() - started <= budgetMs) {
    attempts += 1;
    try {
      throwIfSimulatedBusy();
      const value = await operation();
      return { ok: true, value, attempts };
    } catch (error) {
      lastError = error;
      if (!isTransientIo(error)) {
        return { ok: false, error, attempts, transient: false };
      }
      const remaining = budgetMs - (Date.now() - started);
      if (remaining <= 0) break;
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 500);
    }
  }
  return { ok: false, error: lastError, attempts, transient: true };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pathExists(target) {
  const result = await withIoRetry(() => fs.access(target).then(() => true));
  if (result.ok) return { exists: true, attempts: result.attempts };
  if (result.error?.code === "ENOENT") return { exists: false, attempts: result.attempts };
  return { exists: false, error: result.error, attempts: result.attempts, transient: result.transient };
}

export async function readText(filePath, budgetMs = READ_BUDGET_MS) {
  return withIoRetry(() => fs.readFile(filePath, "utf8"), budgetMs);
}

export async function readBytes(filePath, budgetMs = READ_BUDGET_MS) {
  return withIoRetry(() => fs.readFile(filePath), budgetMs);
}

export async function statPath(target) {
  return withIoRetry(() => fs.stat(target));
}

export async function readDir(target) {
  return withIoRetry(() => fs.readdir(target, { withFileTypes: true }));
}

export async function mkdirp(target, budgetMs = WRITE_BUDGET_MS) {
  return withIoRetry(() => fs.mkdir(target, { recursive: true }), budgetMs);
}

export async function writeBytes(filePath, bytes, budgetMs = WRITE_BUDGET_MS) {
  return withIoRetry(() => fs.writeFile(filePath, bytes), budgetMs);
}

export async function renamePath(from, to, budgetMs = WRITE_BUDGET_MS) {
  return withIoRetry(() => fs.rename(from, to), budgetMs);
}

export async function removePath(target, budgetMs = WRITE_BUDGET_MS) {
  return withIoRetry(() => fs.rm(target, { recursive: true, force: true }), budgetMs);
}

export async function writeFileComplete(filePath, contents, budgetMs = WRITE_BUDGET_MS) {
  const directory = path.dirname(filePath);
  const made = await mkdirp(directory, budgetMs);
  if (!made.ok) return made;
  const tmp = `${filePath}.worldgen-files-tmp`;
  const payload = typeof contents === "string" || Buffer.isBuffer(contents) ? contents : String(contents);
  const written = await writeBytes(tmp, payload, budgetMs);
  if (!written.ok) return written;
  const renamed = await renamePath(tmp, filePath, budgetMs);
  if (!renamed.ok) {
    await removePath(tmp, budgetMs);
    return renamed;
  }
  return { ok: true, attempts: (made.attempts || 0) + (written.attempts || 0) + (renamed.attempts || 0) };
}

export function sandboxPackFolder() {
  return path.join(PACKAGE_ROOT, "sandbox");
}

export async function prepareSandboxFolder() {
  const sandbox = sandboxPackFolder();
  await mkdirp(sandbox, WRITE_BUDGET_MS);
  return sandbox;
}

async function leftoverSandboxTemps(sandbox) {
  const leftovers = [];
  const stat = await statPath(sandbox);
  if (!stat.ok) return leftovers;
  const incomplete = await readBytes(path.join(sandbox, INCOMPLETE_MARKER));
  try {
    const files = await walkFiles(sandbox);
    for (const file of files) {
      const relative = toPosix(path.relative(sandbox, file));
      if (relative.endsWith(".worldgen-files-tmp") || relative.endsWith(".partial")) {
        leftovers.push(file);
        continue;
      }
      if (!incomplete.ok && (relative.startsWith(`${WRITE_STAGING_DIR}/`) || relative === WRITE_STAGING_DIR)) {
        leftovers.push(file);
      }
    }
  } catch {
    return leftovers;
  }
  if (!incomplete.ok) {
    const staging = path.join(sandbox, WRITE_STAGING_DIR);
    const stagingStat = await statPath(staging);
    if (stagingStat.ok) leftovers.push(staging);
  }
  return leftovers;
}

export async function runSandboxCleanup({ destinationFolder = null } = {}) {
  const sandbox = sandboxPackFolder();
  const callerDestination = destinationFolder ? path.resolve(destinationFolder) : null;
  let yielded = false;
  const started = Date.now();
  cleanupRunning = true;
  try {
    while (customerWorkActive(sandbox) || (callerDestination && packWriteInFlight(callerDestination))) {
      yielded = true;
      if (Date.now() - started > WRITE_WAIT_MS) break;
      await sleep(25);
    }
    if (callerDestination && callerDestination !== path.resolve(sandbox)) {
      return {
        ok: true,
        yielded,
        deletedCallerDestination: false,
        cleaned: [],
        sandbox,
        skippedCallerDestination: callerDestination,
      };
    }
    if (customerWorkActive(sandbox)) {
      return {
        ok: true,
        yielded: true,
        deletedCallerDestination: false,
        cleaned: [],
        sandbox,
        skippedBecauseBusy: true,
      };
    }
    const leftovers = await leftoverSandboxTemps(sandbox);
    const cleaned = [];
    for (const file of leftovers) {
      if (customerWorkActive(sandbox)) {
        yielded = true;
        break;
      }
      await removePath(file);
      cleaned.push(toPosix(path.relative(sandbox, file)));
    }
    return {
      ok: true,
      yielded,
      deletedCallerDestination: false,
      cleaned,
      sandbox,
    };
  } finally {
    cleanupRunning = false;
  }
}

export async function clearSandboxFolder() {
  const sandbox = sandboxPackFolder();
  const started = Date.now();
  while (customerWorkActive(sandbox)) {
    if (Date.now() - started > WRITE_WAIT_MS) break;
    await sleep(25);
  }
  await removePath(sandbox);
  await mkdirp(sandbox, WRITE_BUDGET_MS);
  return { ok: true, sandbox };
}

export async function waitForCustomerWrites(packFolder, budgetMs = WRITE_WAIT_MS) {
  return waitForPackWrite(packFolder, budgetMs);
}

export async function walkFiles(root) {
  const files = [];
  async function walk(current) {
    const listed = await readDir(current);
    if (!listed.ok) {
      const error = listed.error || new Error(`unreadable directory ${current}`);
      error.code = error.code || "UNREADABLE";
      throw error;
    }
    for (const entry of listed.value) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  const rootStat = await statPath(root);
  if (!rootStat.ok) {
    const error = rootStat.error || new Error(`missing ${root}`);
    throw error;
  }
  if (rootStat.value.isFile()) return [root];
  await walk(root);
  return files;
}

export function toPosix(relativePath) {
  return relativePath.split(path.sep).join("/");
}

export function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function hashPack(minecraftVersion, files) {
  const hash = crypto.createHash("sha256");
  hash.update(String(minecraftVersion), "utf8");
  hash.update("\n", "utf8");
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const file of sorted) {
    hash.update(file.path, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(file.sha256, "utf8");
    hash.update("\n", "utf8");
  }
  return hash.digest("hex");
}

export function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function resolvePackRelative(packFolder, relativePath) {
  if (typeof relativePath !== "string" || relativePath.length === 0) {
    return { ok: false, code: "path-outside-pack", resolved: null };
  }
  if (path.isAbsolute(relativePath)) {
    return { ok: false, code: "path-outside-pack", resolved: relativePath };
  }
  const resolved = path.resolve(packFolder, relativePath);
  if (!isInside(packFolder, resolved)) {
    return { ok: false, code: "path-outside-pack", resolved };
  }
  return { ok: true, resolved, relative: toPosix(path.relative(packFolder, resolved)) };
}

export function humanLabel(id) {
  const raw = String(id || "");
  const pathPart = raw.includes(":") ? raw.split(":")[1] : raw;
  return pathPart.replaceAll("_", " ").replaceAll("/", " ");
}

export function namespacedId(namespace, filePath, rootFolder) {
  const relative = toPosix(path.relative(rootFolder, filePath)).replace(/\.json$/i, "");
  return `${namespace}:${relative}`;
}

export function isEditorDropping(relativePath) {
  const base = path.posix.basename(relativePath);
  if (base === ".DS_Store" || base === "Thumbs.db") return true;
  if (base.endsWith("~") || base.endsWith(".swp") || base.endsWith(".tmp") || base.endsWith(".partial")) return true;
  if (base.startsWith(".worldgen-files-")) return true;
  if (base.startsWith(".")) return true;
  return false;
}

export function looksLikeVanillaCache(folder) {
  if (!folder) return false;
  const resolved = path.resolve(folder);
  const biomeDir = path.join(resolved, "data", "minecraft", "worldgen", "biome");
  const mcmeta = path.join(resolved, "pack.mcmeta");
  return fsSync.existsSync(biomeDir) && !fsSync.existsSync(mcmeta);
}

export function vanillaCacheLooksPresent(cachePath) {
  const biomeDir = path.join(cachePath, "data", "minecraft", "worldgen", "biome");
  return fsSync.existsSync(biomeDir);
}

export function findLocalGameJars(minecraftVersion) {
  const candidates = [];
  const gameDir = expectedGameFilesPath(minecraftVersion);
  candidates.push(path.join(gameDir, "client.jar"));
  candidates.push(path.join(gameDir, "server.jar"));
  candidates.push(
    path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "PrismLauncher",
      "libraries",
      "com",
      "mojang",
      "minecraft",
      minecraftVersion,
      `minecraft-${minecraftVersion}-client.jar`,
    ),
  );
  candidates.push(
    path.join(REPO_ROOT, "..", "minecraft-projects", ".cache", "minecraft", minecraftVersion, "server.jar"),
  );
  candidates.push(
    path.join(REPO_ROOT, "..", "minecraft-projects", ".cache", "minecraft", minecraftVersion, "client.jar"),
  );
  return candidates.filter((candidate) => fsSync.existsSync(candidate));
}

export function siblingVanillaExtract(minecraftVersion) {
  return path.join(REPO_ROOT, "..", "minecraft-projects", ".cache", "vanilla", minecraftVersion);
}

export { fs, fsSync, path };
