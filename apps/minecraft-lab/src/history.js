import fs from "node:fs/promises";
import path from "node:path";
import { saveSessionPointer } from "../../../packages/datastore/experiment-store/index.js";
import { currentSessionPath, labStateDir, pointerOutboxDir } from "./defaults.js";

const retrying = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

function outboxFile(idempotencyKey) {
  const safe = String(idempotencyKey).replace(/[^a-zA-Z0-9._:-]/g, "_");
  return path.join(pointerOutboxDir(), `${safe}.json`);
}

export function pointerKey(experimentId, sessionId, outcome) {
  return `minecraft-lab:${experimentId}:${sessionId}:${outcome}`;
}

export async function writeCurrentSession(record) {
  await ensureDir(labStateDir());
  const file = currentSessionPath();
  const temp = `${file}.partial-${process.pid}`;
  await fs.writeFile(temp, `${JSON.stringify(record, null, 2)}\n`);
  await fs.rename(temp, file);
}

export async function readCurrentSession() {
  try {
    return JSON.parse(await fs.readFile(currentSessionPath(), "utf8"));
  } catch {
    return null;
  }
}

async function writeOutbox(entry) {
  await ensureDir(pointerOutboxDir());
  const file = outboxFile(entry.idempotencyKey);
  const temp = `${file}.partial-${process.pid}`;
  await fs.writeFile(temp, `${JSON.stringify(entry, null, 2)}\n`);
  await fs.rename(temp, file);
}

async function removeOutbox(idempotencyKey) {
  await fs.rm(outboxFile(idempotencyKey), { force: true });
}

export async function listOutbox() {
  try {
    const names = await fs.readdir(pointerOutboxDir());
    const entries = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        entries.push(JSON.parse(await fs.readFile(path.join(pointerOutboxDir(), name), "utf8")));
      } catch {
        // A partial file is retried on the next drain.
      }
    }
    return entries;
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

function isTransientStoreFailure(result) {
  return Boolean(
    result?.stillHeld ||
      result?.failure?.class === "transient" ||
      ["disk-busy", "lock-wait", "interrupted-copy", "write-incomplete", "store-restarting"].includes(
        result?.failure?.code,
      ),
  );
}

async function persistPointer(entry) {
  const result = await saveSessionPointer({
    storePath: entry.storePath,
    experimentId: entry.experimentId,
    sessionPointer: entry.sessionPointer,
    idempotencyKey: entry.idempotencyKey,
  });
  if (result?.ok) {
    await removeOutbox(entry.idempotencyKey);
    return {
      ok: true,
      status: "saved",
      pointerId: result.pointerId,
      sequenceNumber: result.sequenceNumber,
      idempotencyKey: entry.idempotencyKey,
      experimentId: entry.experimentId,
    };
  }
  if (isTransientStoreFailure(result)) {
    return {
      ok: false,
      status: "retry-in-progress",
      stillHeld: true,
      failure: result.failure || {
        class: "transient",
        code: "pointer-held",
        message: `Session history pointer for Experiment ${entry.experimentId} is held and will be retried until kept.`,
      },
      experimentId: entry.experimentId,
      sessionPointer: entry.sessionPointer,
      idempotencyKey: entry.idempotencyKey,
    };
  }
  return {
    ok: false,
    status: "permanent-failure",
    failure: result?.failure || {
      class: "permanent",
      code: "pointer-save-failed",
      message: `Session history pointer for Experiment ${entry.experimentId} failed permanently.`,
    },
    experimentId: entry.experimentId,
    sessionPointer: entry.sessionPointer,
    idempotencyKey: entry.idempotencyKey,
  };
}

function startRetry(entry) {
  if (retrying.has(entry.idempotencyKey)) return retrying.get(entry.idempotencyKey);
  const work = (async () => {
    let delay = 50;
    while (true) {
      const result = await persistPointer(entry);
      if (result.ok || result.status === "permanent-failure") return result;
      await sleep(delay);
      delay = Math.min(delay * 2, 2_000);
    }
  })().finally(() => {
    retrying.delete(entry.idempotencyKey);
  });
  retrying.set(entry.idempotencyKey, work);
  return work;
}

export async function keepSessionPointer(entry) {
  await writeOutbox({
    ...entry,
    heldAt: new Date().toISOString(),
  });
  const first = await persistPointer(entry);
  if (first.ok || first.status === "permanent-failure") return first;
  startRetry(entry);
  return first;
}

export async function drainPointerOutbox() {
  const entries = await listOutbox();
  const results = [];
  for (const entry of entries) {
    results.push(await keepSessionPointer(entry));
  }
  return results;
}

export function pointerRetryInFlight(idempotencyKey) {
  return retrying.has(idempotencyKey);
}
