import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const TARGET_MINECRAFT_VERSION = "26.4.1";
export const TARGET_JDK_MAJOR = 25;
export const INSPECT_BUDGET_MS = 5_000;
export const DOWNLOAD_BUDGET_MS = 15 * 60_000;
export const START_RETRY_BUDGET_MS = 2 * 60_000;
export const SAVE_RETRY_BUDGET_MS = 5 * 60_000;
export const WORLD_GENERATING_NOTICE_MS = 10 * 60_000;
export const SPECTATOR_WAIT_BUDGET_MS = 10 * 60_000;
export const CAPTURE_BUSY_BUDGET_MS = 30_000;
export const IO_RETRY_BUDGET_MS = 15_000;
export const PACK_PREFLIGHT_BUDGET_MS = 30_000;

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const VERSION_JDK = {
  "26.4.1": 25,
  "26.4": 25,
};

let customerOps = 0;
let cleanupWaiters = [];
let lastPrepare = null;

export function packageRoot() {
  return PACKAGE_ROOT;
}

export function defaultCachePath() {
  const override = process.env.MINECRAFT_GAME_CACHE;
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".cache", "minecraft-projects", "game-files");
}

export function requiredJdkMajor(minecraftVersion) {
  return VERSION_JDK[minecraftVersion] || TARGET_JDK_MAJOR;
}

export function isKnownMinecraftVersion(minecraftVersion) {
  return Object.prototype.hasOwnProperty.call(VERSION_JDK, minecraftVersion);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientIo(error) {
  return ["EBUSY", "EAGAIN", "EMFILE", "ENFILE", "EINTR", "ETIMEDOUT"].includes(error?.code);
}

export async function withIoRetry(operation, budgetMs = IO_RETRY_BUDGET_MS) {
  const started = Date.now();
  let delay = 25;
  let attempts = 0;
  let lastError = null;
  while (Date.now() - started <= budgetMs) {
    attempts += 1;
    try {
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

export async function withTimeBackoff(operation, budgetMs, { onRetry } = {}) {
  const started = Date.now();
  let delay = 50;
  let attempts = 0;
  let lastError = null;
  while (Date.now() - started <= budgetMs) {
    attempts += 1;
    try {
      const value = await operation(attempts);
      return { ok: true, value, attempts };
    } catch (error) {
      lastError = error;
      if (error?.permanent) {
        return { ok: false, error, attempts, transient: false };
      }
      const remaining = budgetMs - (Date.now() - started);
      if (remaining <= 0) break;
      if (onRetry) onRetry({ attempts, delay, error });
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 2_000);
    }
  }
  return { ok: false, error: lastError, attempts, transient: true };
}

export function beginCustomerOp() {
  customerOps += 1;
  return () => {
    customerOps = Math.max(0, customerOps - 1);
    if (customerOps === 0) {
      const waiters = cleanupWaiters;
      cleanupWaiters = [];
      for (const resolve of waiters) resolve();
    }
  };
}

export function customerOpsInFlight() {
  return customerOps;
}

export async function yieldToCustomerOps() {
  while (customerOps > 0) {
    await new Promise((resolve) => cleanupWaiters.push(resolve));
  }
}

export function parseJavaMajor(text) {
  const modern = String(text).match(/version "(\d+)(?:\.\d+)?/);
  if (modern) return Number(modern[1]);
  const legacy = String(text).match(/version "1\.(\d+)/);
  if (legacy) return Number(legacy[1]);
  return null;
}

function javaBinaryCandidates(jdkPath) {
  if (jdkPath && jdkPath !== "java") {
    const resolved = path.resolve(jdkPath);
    return [resolved, path.join(resolved, "bin", "java"), path.join(resolved, "Contents", "Home", "bin", "java")];
  }
  const candidates = [];
  if (process.env.MINECRAFT_SESSION_JAVA) candidates.push(process.env.MINECRAFT_SESSION_JAVA);
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, "bin", "java"));
  }
  candidates.push("java");
  if (process.platform === "darwin") {
    const found = spawnSync("/usr/libexec/java_home", [], { encoding: "utf8" });
    if (found.status === 0) {
      candidates.push(path.join(found.stdout.trim(), "bin", "java"));
    }
  }
  return candidates;
}

export function inspectJdk({ minecraftVersion, jdkPath } = {}) {
  const required = requiredJdkMajor(minecraftVersion || TARGET_MINECRAFT_VERSION);
  const tried = [];
  for (const candidate of javaBinaryCandidates(jdkPath)) {
    if (!candidate) continue;
    if (candidate !== "java" && !fsSync.existsSync(candidate)) {
      tried.push(candidate);
      continue;
    }
    const probed = spawnSync(candidate, ["-version"], { encoding: "utf8" });
    const text = `${probed.stderr || ""}${probed.stdout || ""}`;
    if (probed.error || probed.status !== 0) {
      tried.push(candidate);
      continue;
    }
    const major = parseJavaMajor(text);
    if (major == null) {
      tried.push(candidate);
      continue;
    }
    return {
      found: true,
      matches: major >= required,
      major,
      required,
      jdkPath: candidate === "java" ? "java" : candidate,
      versionText: text.trim().split("\n")[0],
    };
  }
  return {
    found: false,
    matches: false,
    major: null,
    required,
    jdkPath: null,
    tried,
  };
}

export function requiredGamePaths(cachePath, minecraftVersion) {
  const root = path.resolve(cachePath);
  return [
    path.join(root, "versions", minecraftVersion, "client.jar"),
    path.join(root, "versions", minecraftVersion, "server.jar"),
  ];
}

export function missingGamePaths(cachePath, minecraftVersion) {
  return requiredGamePaths(cachePath, minecraftVersion).filter((filePath) => !fsSync.existsSync(filePath));
}

export function eulaAcceptedPath(cachePath) {
  return path.join(path.resolve(cachePath), "eula-accepted.json");
}

export function eulaIsAccepted(cachePath) {
  const marker = eulaAcceptedPath(cachePath);
  if (!fsSync.existsSync(marker)) return false;
  try {
    const parsed = JSON.parse(fsSync.readFileSync(marker, "utf8"));
    return parsed === true || parsed?.accepted === true || parsed?.eula === true;
  } catch {
    return false;
  }
}

export async function ensureCacheLayout(cachePath) {
  const root = path.resolve(cachePath);
  await fs.mkdir(path.join(root, "versions"), { recursive: true });
  await fs.mkdir(path.join(root, "libraries"), { recursive: true });
  await fs.mkdir(path.join(root, "assets"), { recursive: true });
  await fs.mkdir(path.join(root, "worlds"), { recursive: true });
  await fs.mkdir(path.join(root, "sessions"), { recursive: true });
  return root;
}

export function isDecimalSeed(seed) {
  return typeof seed === "string" && /^-?\d+$/.test(seed);
}

export function isVanillaPackToken(packFolder) {
  return packFolder === "vanilla" || (typeof packFolder === "string" && packFolder.startsWith("vanilla:"));
}

export function vanillaTokenVersion(packFolder) {
  if (packFolder === "vanilla") return null;
  if (typeof packFolder === "string" && packFolder.startsWith("vanilla:")) {
    return packFolder.slice("vanilla:".length) || null;
  }
  return null;
}

export function rememberPrepare(snapshot) {
  lastPrepare = {
    minecraftVersion: snapshot.minecraftVersion,
    cachePath: snapshot.cachePath,
    status: snapshot.status,
    jdkPath: snapshot.jdkPath,
  };
}

export function lastPrepareRuntime() {
  return lastPrepare;
}

export function helpForStatus(status, { minecraftVersion, cachePath, requiredJdk }) {
  if (status === "missing-jdk") {
    return `Install JDK ${requiredJdk} so Minecraft ${minecraftVersion} can start.`;
  }
  if (status === "missing-jars") {
    return `Download Minecraft ${minecraftVersion} game files into ${cachePath}.`;
  }
  if (status === "eula-needed") {
    return "Read and accept the Minecraft EULA, then call acceptRuntimeEula with confirmed: true.";
  }
  return `Runtime is ready to start a Minecraft ${minecraftVersion} session.`;
}

export { fs, fsSync, path };
