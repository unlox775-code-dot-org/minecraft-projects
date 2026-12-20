import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const TARGET_MINECRAFT_VERSION = "26.4.1";
export const TARGET_JDK_MAJOR = 25;
export const TARGET_PACK_FORMAT = { major: 129, minor: 0 };
export const READ_BUDGET_MS = 15_000;
export const DOWNLOAD_BUDGET_MS = 15 * 60_000;
export const AXIS_ORDER = "x-then-z-then-y";
export const FORMAT_VERSION = 1;
export const AIR = "minecraft:air";
export const DEFAULT_REGION = {
  originX: -16,
  originY: -32,
  originZ: -16,
  sizeX: 32,
  sizeY: 64,
  sizeZ: 32,
};
export const MAX_REGION = { sizeX: 64, sizeY: 128, sizeZ: 64 };
export const GENERATE_SETUP_BUDGET_MS = 30_000;
export const GENERATE_BUDGET_MS = 120_000;
export const QUEUE_CAPACITY = 32;
export const QUEUE_WAIT_MS = 30_000;
export const DEFAULT_WORKER_BOUND = 2;

export function generationWorkerBound() {
  const cpuCount = Math.max(1, os.cpus()?.length || 1);
  const raw = process.env.CHUNK_SAMPLER_WORKER_BOUND;
  const requested = raw == null || raw === "" ? DEFAULT_WORKER_BOUND : Number(raw);
  const bound = Number.isInteger(requested) && requested > 0 ? requested : DEFAULT_WORKER_BOUND;
  return Math.min(bound, cpuCount);
}

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const VERSION_JDK = {
  "26.4.1": 25,
  "26.4": 25,
};

let customerOps = 0;
let cleanupWaiters = [];

export function packageRoot() {
  return PACKAGE_ROOT;
}

export function fixturePackPath() {
  return path.join(PACKAGE_ROOT, "fixtures", "packs", "sample-hills");
}

export function fixtureVolumePath() {
  return path.join(PACKAGE_ROOT, "fixtures", "volumes", "fixture-default.chunkvol");
}

export function fixture64BitVolumePath() {
  return path.join(PACKAGE_ROOT, "fixtures", "volumes", "fixture-64bit-seed.chunkvol");
}

export function truncatedVolumePath() {
  return path.join(PACKAGE_ROOT, "fixtures", "volumes", "truncated.chunkvol");
}

export function scratchWorldFixturePath() {
  return path.join(PACKAGE_ROOT, "fixtures", "scratch-world");
}

export function exampleFailurePath() {
  return path.join(PACKAGE_ROOT, "fixtures", "failures", "example-seed-failure.json");
}

export function defaultCachePath() {
  const override = process.env.MINECRAFT_GAME_CACHE;
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".cache", "minecraft-projects", "game-files");
}

export function requiredJdkMajor(minecraftVersion) {
  return VERSION_JDK[minecraftVersion] || TARGET_JDK_MAJOR;
}

export function sha256Prefixed(buffer) {
  return `sha256:${crypto.createHash("sha256").update(buffer).digest("hex")}`;
}

export function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function hashPackLikeWorldgenFiles(minecraftVersion, files) {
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
  return `sha256:${hash.digest("hex")}`;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    await new Promise((resolve) => {
      if (customerOps === 0) {
        resolve();
        return;
      }
      cleanupWaiters.push(resolve);
    });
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
  if (jdkPath) {
    const resolved = path.resolve(jdkPath);
    return [resolved, path.join(resolved, "bin", "java"), path.join(resolved, "Contents", "Home", "bin", "java")];
  }
  const candidates = [];
  if (process.env.CHUNK_SAMPLER_JAVA) candidates.push(process.env.CHUNK_SAMPLER_JAVA);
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

export function eulaStep(cachePath) {
  return `Accept the Minecraft EULA, then write ${eulaAcceptedPath(cachePath)} with {"accepted":true}. This package does not write EULA acceptance.`;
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

export function volumeIndex(region, x, y, z) {
  return ((x - region.originX) * region.sizeZ + (z - region.originZ)) * region.sizeY + (y - region.originY);
}

export function inRegion(region, x, y, z) {
  return (
    x >= region.originX &&
    x < region.originX + region.sizeX &&
    y >= region.originY &&
    y < region.originY + region.sizeY &&
    z >= region.originZ &&
    z < region.originZ + region.sizeZ
  );
}

export function inColumn(region, x, z) {
  return (
    x >= region.originX &&
    x < region.originX + region.sizeX &&
    z >= region.originZ &&
    z < region.originZ + region.sizeZ
  );
}

export { fs, fsSync, path };
