import fs from "node:fs/promises";
import path from "node:path";
import { pathExists, writeJsonAtomic } from "./fsutil.js";
import { listExperimentRecords, readMeta, readWriteLog } from "./persist.js";
import { experimentsDir, indexPath, resolveStorePath } from "./paths.js";
import { faultsFor } from "./faults.js";
import { queueDepth, withStoreLock } from "./queue.js";
import {
  customerOpsInFlight,
  recordTelemetry,
  stateFor,
  yieldToCustomerOps,
} from "./runtime-state.js";
import { heldWriteCount } from "./held.js";

const scheduled = new Map();
const running = new Map();
const stopped = new Set();

async function rebuildIndex(storePath) {
  const records = await listExperimentRecords(storePath);
  const meta = await readMeta(storePath);
  const index = {
    rebuiltAt: new Date().toISOString(),
    lastSequenceNumber: meta.lastSequenceNumber || 0,
    experiments: records.map((record) => ({
      experimentId: record.experimentId,
      idea: record.idea,
      updatedAt: record.updatedAt,
      savedAt: record.savedAt || record.createdAt,
    })),
  };
  await writeJsonAtomic(indexPath(storePath), index);
  return index;
}

async function compactWriteLog(storePath) {
  const entries = await readWriteLog(storePath);
  const compacted = `${entries.map((entry) => JSON.stringify(entry)).join("\n")}${entries.length ? "\n" : ""}`;
  const file = path.join(storePath, "write-log.jsonl");
  const tmp = `${file}.compact.tmp`;
  await fs.writeFile(tmp, compacted);
  await fs.rename(tmp, file);
}

async function sweepAbandonedStaging(storePath) {
  const dir = experimentsDir(storePath);
  if (!(await pathExists(dir))) return;
  const names = await fs.readdir(dir);
  const held = await heldWriteCount(storePath);
  if (held > 0) return;
  for (const name of names) {
    if (!name.startsWith(".tmp-")) continue;
    await yieldToCustomerOps(storePath);
    await fs.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
  }
}

export async function runStoreCompaction(storePath) {
  const key = resolveStorePath(storePath);
  if (stopped.has(key)) return { ok: true, stopped: true };
  if (running.get(key)) return running.get(key);
  const work = (async () => {
    const state = stateFor(storePath);
    const waited = customerOpsInFlight(storePath) > 0;
    if (waited) state.backgroundWaitedForCustomer = true;
    state.compactionState = waited ? "waiting-for-customer" : "running";
    state.indexState = waited ? "waiting-for-customer" : "running";
    recordTelemetry(storePath, {
      event: "compaction-started",
      waitedForCustomer: waited,
    });
    await yieldToCustomerOps(storePath);
    while (queueDepth(storePath) > 0) {
      if (stopped.has(key)) return { ok: true, stopped: true };
      state.backgroundWaitedForCustomer = true;
      await yieldToCustomerOps(storePath);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    state.compactionState = "running";
    state.indexState = "running";
    try {
      if (stopped.has(key)) return { ok: true, stopped: true };
      await withStoreLock(storePath, async () => {
        if (stopped.has(key)) return;
        await compactWriteLog(storePath);
        await rebuildIndex(storePath);
        await sweepAbandonedStaging(storePath);
      });
      state.compactionState = "idle";
      state.indexState = "idle";
      recordTelemetry(storePath, {
        event: "compaction-finished",
        waitedForCustomer: state.backgroundWaitedForCustomer,
      });
      return { ok: true, waitedForCustomer: state.backgroundWaitedForCustomer };
    } catch (error) {
      state.compactionState = "idle";
      state.indexState = "idle";
      recordTelemetry(storePath, {
        event: "compaction-failed",
        message: error.message,
      });
      return { ok: false, message: error.message };
    }
  })().finally(() => {
    running.delete(key);
  });
  running.set(key, work);
  return work;
}

export function scheduleCompaction(storePath) {
  const key = resolveStorePath(storePath);
  if (stopped.has(key) || scheduled.has(key)) return;
  const timer = setTimeout(() => {
    scheduled.delete(key);
    runStoreCompaction(storePath).catch(() => {});
  }, 25);
  scheduled.set(key, timer);
}

export async function stopBackgroundWork(storePath) {
  const key = resolveStorePath(storePath);
  stopped.add(key);
  const timer = scheduled.get(key);
  if (timer) {
    clearTimeout(timer);
    scheduled.delete(key);
  }
  const current = running.get(key);
  if (current) await current.catch(() => {});
}

export function resumeBackgroundWork(storePath) {
  stopped.delete(resolveStorePath(storePath));
}

export async function maybeCompactDuringCustomerWork(storePath) {
  if (!faultsFor(storePath).compactDuringSave && !faultsFor(storePath).compactDuringRead) {
    return;
  }
  if (stopped.has(resolveStorePath(storePath))) return;
  runStoreCompaction(storePath).catch(() => {});
}
