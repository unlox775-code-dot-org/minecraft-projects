import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { shouldInterruptDownload } from "./faults.js";
import { DOWNLOAD_BUDGET_MS, ensureCacheLayout, withTimeBackoff } from "./runtime.js";

const DEFAULT_MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

function manifestUrl() {
  return process.env.MINECRAFT_SESSION_VERSION_MANIFEST_URL || DEFAULT_MANIFEST;
}

function osName() {
  if (process.platform === "darwin") return "osx";
  if (process.platform === "win32") return "windows";
  return "linux";
}

function ruleAllows(rules) {
  if (!rules || !rules.length) return true;
  let allowed = false;
  for (const rule of rules) {
    const osRule = rule.os;
    const matchesOs = !osRule || !osRule.name || osRule.name === osName();
    if (!matchesOs) continue;
    allowed = rule.action === "allow";
  }
  return allowed;
}

async function fetchBytes(url) {
  if (shouldInterruptDownload()) {
    const error = new Error(`Download interrupted for ${url}`);
    error.code = "download-interrupted";
    error.file = url;
    throw error;
  }
  const response = await fetch(url);
  if (!response.ok) {
    const error = new Error(`Download failed for ${url}: HTTP ${response.status}`);
    error.code = "download-interrupted";
    throw error;
  }
  return Buffer.from(await response.arrayBuffer());
}

async function fetchJson(url) {
  const bytes = await fetchBytes(url);
  return JSON.parse(bytes.toString("utf8"));
}

function sha1Hex(buffer) {
  return crypto.createHash("sha1").update(buffer).digest("hex");
}

async function writeAtomic(dest, bytes) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const temp = `${dest}.partial-${process.pid}-${Date.now()}`;
  await fs.writeFile(temp, bytes);
  await fs.rename(temp, dest);
}

async function downloadFile(url, dest, expectedSha1, expectedSize, budgetMs, progress) {
  if (fsSync.existsSync(dest)) {
    const existing = await fs.readFile(dest);
    if ((!expectedSha1 || sha1Hex(existing) === expectedSha1) && (!expectedSize || existing.length === expectedSize)) {
      progress.filesCompleted += 1;
      progress.bytesCompleted += existing.length;
      return { skipped: true, bytes: existing.length };
    }
  }
  const result = await withTimeBackoff(async () => {
    progress.currentFile = dest;
    const bytes = await fetchBytes(url);
    if (expectedSize && bytes.length !== expectedSize) {
      const error = new Error(`Downloaded ${url} with size ${bytes.length}, expected ${expectedSize}.`);
      error.code = "download-interrupted";
      error.file = dest;
      throw error;
    }
    if (expectedSha1 && sha1Hex(bytes) !== expectedSha1) {
      const error = new Error(`Downloaded ${url} with a SHA-1 mismatch.`);
      error.code = "download-interrupted";
      error.file = dest;
      throw error;
    }
    await writeAtomic(dest, bytes);
    return bytes.length;
  }, budgetMs);
  if (!result.ok) {
    const error = result.error || new Error(`Download interrupted for ${dest}`);
    error.code = error.code || "download-interrupted";
    error.file = error.file || dest;
    throw error;
  }
  progress.filesCompleted += 1;
  progress.bytesCompleted += result.value;
  return { skipped: false, bytes: result.value };
}

function libraryArtifacts(library) {
  const artifacts = [];
  const downloads = library.downloads || {};
  if (downloads.artifact?.url && downloads.artifact?.path) {
    artifacts.push(downloads.artifact);
  }
  if (downloads.classifiers) {
    const nativeKey = library.natives?.[osName()];
    if (nativeKey && downloads.classifiers[nativeKey]) {
      artifacts.push(downloads.classifiers[nativeKey]);
    }
  }
  return artifacts;
}

export async function downloadGameFiles({ minecraftVersion, cachePath, downloadTimeoutMs, onProgress }) {
  const budgetMs = Number(downloadTimeoutMs) > 0 ? Number(downloadTimeoutMs) : DOWNLOAD_BUDGET_MS;
  const root = await ensureCacheLayout(cachePath);
  const progress = {
    filesCompleted: 0,
    filesTotal: 0,
    bytesCompleted: 0,
    currentFile: null,
    cachePath: root,
  };
  const started = Date.now();

  const manifestResult = await withTimeBackoff(() => fetchJson(manifestUrl()), budgetMs);
  if (!manifestResult.ok) {
    const error = manifestResult.error || new Error("Could not read the Minecraft version manifest.");
    error.code = "download-interrupted";
    error.file = manifestUrl();
    throw error;
  }
  const entry = (manifestResult.value.versions || []).find((item) => item.id === minecraftVersion);
  if (!entry) {
    const error = new Error(`Minecraft version ${minecraftVersion} is not in the version manifest.`);
    error.permanent = true;
    error.code = "unknown-minecraft-version";
    throw error;
  }

  const remaining = () => Math.max(1, budgetMs - (Date.now() - started));
  const versionResult = await withTimeBackoff(() => fetchJson(entry.url), remaining());
  if (!versionResult.ok) {
    const error = versionResult.error || new Error(`Could not read version metadata for ${minecraftVersion}.`);
    error.code = "download-interrupted";
    error.file = entry.url;
    throw error;
  }
  const versionJson = versionResult.value;
  const versionDir = path.join(root, "versions", minecraftVersion);
  await fs.mkdir(versionDir, { recursive: true });
  await writeAtomic(path.join(versionDir, "version.json"), Buffer.from(`${JSON.stringify(versionJson, null, 2)}\n`));

  const jobs = [];
  const client = versionJson.downloads?.client;
  const server = versionJson.downloads?.server;
  if (client?.url) {
    jobs.push({
      url: client.url,
      dest: path.join(versionDir, "client.jar"),
      sha1: client.sha1,
      size: client.size,
    });
  }
  if (server?.url) {
    jobs.push({
      url: server.url,
      dest: path.join(versionDir, "server.jar"),
      sha1: server.sha1,
      size: server.size,
    });
  }

  for (const library of versionJson.libraries || []) {
    if (!ruleAllows(library.rules)) continue;
    for (const artifact of libraryArtifacts(library)) {
      jobs.push({
        url: artifact.url,
        dest: path.join(root, "libraries", artifact.path),
        sha1: artifact.sha1,
        size: artifact.size,
      });
    }
  }

  const assetIndex = versionJson.assetIndex;
  if (assetIndex?.url) {
    jobs.push({
      url: assetIndex.url,
      dest: path.join(root, "assets", "indexes", `${assetIndex.id}.json`),
      sha1: assetIndex.sha1,
      size: assetIndex.size,
    });
  }

  progress.filesTotal = jobs.length;
  if (onProgress) onProgress({ ...progress });

  for (const job of jobs) {
    await downloadFile(job.url, job.dest, job.sha1, job.size, remaining(), progress);
    if (onProgress) onProgress({ ...progress });
  }

  if (assetIndex?.id) {
    const indexPath = path.join(root, "assets", "indexes", `${assetIndex.id}.json`);
    const index = JSON.parse(await fs.readFile(indexPath, "utf8"));
    const objects = Object.values(index.objects || {});
    progress.filesTotal += objects.length;
    const concurrency = 8;
    let cursor = 0;
    async function worker() {
      while (cursor < objects.length) {
        const current = cursor;
        cursor += 1;
        const object = objects[current];
        const hash = object.hash;
        const dest = path.join(root, "assets", "objects", hash.slice(0, 2), hash);
        const url = `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`;
        await downloadFile(url, dest, hash, object.size, remaining(), progress);
        if (onProgress) onProgress({ ...progress });
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  await fs.mkdir(path.join(root, "assets", "objects"), { recursive: true });
  await fs.mkdir(path.join(root, "libraries"), { recursive: true });
  progress.currentFile = null;
  return progress;
}
