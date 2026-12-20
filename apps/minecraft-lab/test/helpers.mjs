import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  defaultCachePath,
  prepareRuntime,
} from "../../../packages/lib/minecraft-session/index.js";
import { saveExperiment } from "../../../packages/datastore/experiment-store/index.js";

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = path.resolve(APP_ROOT, "../..");
export const VERSION = TARGET_MINECRAFT_VERSION;
export const COMPLETE_PACK = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures/complete-hill-pack");
export const UNLOADABLE_PACK = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures/unloadable-missing-feature");
export const SESSION_PACK = path.join(REPO_ROOT, "packages/lib/minecraft-session/fixtures/vanilla-fixture-pack");
export const BIG_SEED = "9223372036854775807";

export async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function writeDummyGameFiles(cachePath, { eula = false } = {}) {
  const versionDir = path.join(cachePath, "versions", VERSION);
  await fs.mkdir(versionDir, { recursive: true });
  await fs.mkdir(path.join(cachePath, "libraries"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "assets"), { recursive: true });
  await fs.writeFile(path.join(versionDir, "client.jar"), "dummy-client");
  await fs.writeFile(path.join(versionDir, "server.jar"), "dummy-server");
  if (eula) {
    await fs.writeFile(path.join(cachePath, "eula-accepted.json"), `${JSON.stringify({ accepted: true })}\n`);
  }
}

export async function linkSharedGameFiles(cachePath) {
  const shared = defaultCachePath();
  await fs.mkdir(cachePath, { recursive: true });
  for (const name of ["versions", "libraries", "assets"]) {
    const source = path.join(shared, name);
    const dest = path.join(cachePath, name);
    if (!fsSync.existsSync(source)) {
      throw new Error(`Shared game-file cache is missing ${source}`);
    }
    if (!fsSync.existsSync(dest)) await fs.symlink(source, dest);
  }
}

export async function readyServerCache() {
  return readyGameCache("minecraft-lab-ready-");
}

export async function readyClientCache() {
  return readyGameCache("minecraft-lab-client-ready-");
}

async function readyGameCache(prefix) {
  const cachePath = await tempDir(prefix);
  const sharedServer = path.join(defaultCachePath(), "versions", VERSION, "server.jar");
  const sharedClient = path.join(defaultCachePath(), "versions", VERSION, "client.jar");
  if (!fsSync.existsSync(sharedServer) || !fsSync.existsSync(sharedClient)) {
    const downloaded = await prepareRuntime({
      minecraftVersion: VERSION,
      cachePath: defaultCachePath(),
      downloadMissingGameFiles: true,
    });
    if (!downloaded.ok) throw new Error(downloaded.error?.message || "Could not download game files");
  }
  await linkSharedGameFiles(cachePath);
  const accepted = await acceptRuntimeEula({ cachePath, confirmed: true });
  if (!accepted.ok) throw new Error(accepted.error?.message || "Could not accept EULA on test cache");
  const prepared = await prepareRuntime({
    minecraftVersion: VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  if (prepared.status !== "ready") throw new Error(prepared.help || prepared.status);
  return cachePath;
}

export async function saveFixtureExperiment(storePath, { idea, packFolder = COMPLETE_PACK, key }) {
  const saved = await saveExperiment({
    storePath,
    idea,
    packSnapshotFolder: packFolder,
    notes: "",
    idempotencyKey: key,
    minecraftVersion: VERSION,
  });
  if (!saved.ok) {
    throw new Error(saved.failure?.message || "saveExperiment failed");
  }
  return saved;
}

export function waitForLine(child, pattern, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${pattern}. Output:\n${output}`));
    }, timeoutMs);
    const onData = (chunk) => {
      output += chunk.toString("utf8");
      if (pattern.test(output)) {
        clearTimeout(timer);
        child.stdout.off("data", onData);
        child.stderr.off("data", onData);
        resolve(output);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Process exited ${code} before matching ${pattern}. Output:\n${output}`));
    });
  });
}
