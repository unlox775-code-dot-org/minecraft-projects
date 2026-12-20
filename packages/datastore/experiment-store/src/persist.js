import fs from "node:fs/promises";
import path from "node:path";
import { permanent } from "./errors.js";
import {
  appendJsonl,
  pathExists,
  readFileSafe,
  readJsonSafe,
  writeJsonAtomic,
} from "./fsutil.js";
import {
  eventsPath,
  experimentDir,
  experimentRecordPath,
  experimentsDir,
  idempotencyPath,
  metaPath,
  packSnapshotPath,
  writeLogPath,
} from "./paths.js";

export async function ensureStoreLayout(storePath) {
  await fs.mkdir(experimentsDir(storePath), { recursive: true });
  if (!(await pathExists(metaPath(storePath)))) {
    await writeJsonAtomic(metaPath(storePath), {
      lastSequenceNumber: 0,
      createdAt: new Date().toISOString(),
    });
  }
  if (!(await pathExists(idempotencyPath(storePath)))) {
    await writeJsonAtomic(idempotencyPath(storePath), {});
  }
  if (!(await pathExists(writeLogPath(storePath)))) {
    await fs.writeFile(writeLogPath(storePath), "");
  }
  if (!(await pathExists(eventsPath(storePath)))) {
    await fs.writeFile(eventsPath(storePath), "");
  }
}

export async function readMeta(storePath) {
  const meta = await readJsonSafe(metaPath(storePath));
  if (!meta.ok) {
    return { lastSequenceNumber: 0, createdAt: null };
  }
  return meta.value;
}

export async function writeMeta(storePath, meta) {
  await writeJsonAtomic(metaPath(storePath), meta);
}

export async function readIdempotency(storePath) {
  const file = await readJsonSafe(idempotencyPath(storePath));
  if (!file.ok) return {};
  return file.value && typeof file.value === "object" ? file.value : {};
}

export async function writeIdempotency(storePath, table) {
  await writeJsonAtomic(idempotencyPath(storePath), table);
}

export async function readWriteLog(storePath) {
  const file = writeLogPath(storePath);
  if (!(await pathExists(file))) return [];
  const read = await readFileSafe(file);
  if (!read.ok) {
    const error = read.error || new Error("unreadable write log");
    throw error;
  }
  const text = read.bytes.toString("utf8");
  const entries = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    entries.push(JSON.parse(line));
  }
  return entries;
}

export async function appendWriteLog(storePath, entry) {
  await appendJsonl(writeLogPath(storePath), entry);
}

export async function readExperimentRecord(storePath, experimentId) {
  const recordPath = experimentRecordPath(storePath, experimentId);
  if (!(await pathExists(experimentDir(storePath, experimentId)))) {
    return { ok: false, missing: true };
  }
  const record = await readJsonSafe(recordPath);
  if (!record.ok) {
    return { ok: false, corrupt: true, error: record.error };
  }
  return { ok: true, record: record.value };
}

export async function writeExperimentRecord(storePath, record) {
  await writeJsonAtomic(experimentRecordPath(storePath, record.experimentId), record);
}

export async function listExperimentRecords(storePath) {
  const dir = experimentsDir(storePath);
  if (!(await pathExists(dir))) return [];
  const names = await fs.readdir(dir);
  const records = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const loaded = await readExperimentRecord(storePath, name);
    if (loaded.ok) records.push(loaded.record);
  }
  return records;
}

export async function snapshotFolderStatus(storePath, experimentId) {
  const folder = packSnapshotPath(storePath, experimentId);
  if (!(await pathExists(folder))) {
    return { ok: false, code: "pack-snapshot-missing", folder };
  }
  const mcmeta = path.join(folder, "pack.mcmeta");
  if (!(await pathExists(mcmeta))) {
    return { ok: false, code: "pack-snapshot-incomplete", folder };
  }
  try {
    await fs.access(folder, fs.constants.R_OK);
  } catch {
    return { ok: false, code: "pack-snapshot-unreadable", folder };
  }
  return { ok: true, folder };
}

export function missingStoreFailure(storePath, extras = {}) {
  return permanent("store-path-missing", `Store path is missing: ${storePath || "(none)"}.`, {
    storePath: storePath || null,
    ...extras,
  });
}
