import fs from "node:fs/promises";
import { CALLER_VISIBLE_WAIT_MS, isTransientIo, timeRangeNow, transient } from "./errors.js";
import { sleep } from "./fsutil.js";
import { waitBudgetMs } from "./faults.js";
import { lockPath, resolveStorePath } from "./paths.js";
import { recordRetry, recordTelemetry } from "./runtime-state.js";

const queues = new Map();

function queueFor(storePath) {
  const key = resolveStorePath(storePath);
  if (!queues.has(key)) {
    queues.set(key, { tail: Promise.resolve(), depth: 0 });
  }
  return queues.get(key);
}

export function queueDepth(storePath) {
  return queueFor(storePath).depth;
}

async function pidAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function acquireLock(storePath) {
  const file = lockPath(storePath);
  let delay = 20;
  while (true) {
    try {
      const handle = await fs.open(file, "wx");
      await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      await handle.sync();
      return handle;
    } catch (error) {
      if (error?.code !== "EEXIST") {
        if (isTransientIo(error)) {
          await sleep(delay);
          delay = Math.min(delay * 2, 250);
          continue;
        }
        throw error;
      }
      try {
        const raw = await fs.readFile(file, "utf8");
        const parsed = JSON.parse(raw);
        if (!(await pidAlive(parsed.pid))) {
          await fs.unlink(file).catch(() => {});
          continue;
        }
      } catch {
        // Lock file may be mid-write; wait and retry.
      }
      await sleep(delay);
      delay = Math.min(delay * 2, 250);
    }
  }
}

async function releaseLock(storePath, handle) {
  try {
    await handle.close();
  } catch {
    // ignore
  }
  await fs.unlink(lockPath(storePath)).catch(() => {});
}

export async function withStoreLock(storePath, worker) {
  await fs.mkdir(storePath, { recursive: true });
  const handle = await acquireLock(storePath);
  try {
    return await worker();
  } finally {
    await releaseLock(storePath, handle);
  }
}

export function enqueueWrite(storePath, worker) {
  const queue = queueFor(storePath);
  queue.depth += 1;
  const startedAt = new Date().toISOString();
  let callerSettled = false;
  let resolveCaller;
  const callerPromise = new Promise((resolve) => {
    resolveCaller = resolve;
  });

  const settleCaller = (result) => {
    if (callerSettled) return;
    callerSettled = true;
    resolveCaller(result);
  };

  const budgetMs = waitBudgetMs(storePath, CALLER_VISIBLE_WAIT_MS);
  recordTelemetry(storePath, {
    event: "save-accepted",
    queueDepth: queue.depth,
    waitStartedAt: startedAt,
  });
  const timer = setTimeout(() => {
    settleCaller(
      transient("disk-busy", `The accepted write at ${storePath} is still held after the 30-second caller-visible wait.`, {
        storePath,
        timeRange: timeRangeNow(startedAt),
        stillHeld: true,
      }),
    );
  }, budgetMs);
  const run = queue.tail.then(async () => {
    try {
      const result = await withStoreLock(storePath, () => worker({ startedAt, settleCaller }));
      settleCaller(result);
      return result;
    } catch (error) {
      const failed = transient("disk-busy", error?.message || String(error), {
        storePath,
        timeRange: timeRangeNow(startedAt),
        stillHeld: true,
      });
      settleCaller(failed);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }).finally(() => {
    clearTimeout(timer);
    queue.depth = Math.max(0, queue.depth - 1);
  });

  queue.tail = run.then(
    () => {},
    () => {},
  );
  return callerPromise;
}

export async function retryUntilDurable(worker, { startedAt, settleCaller, storePath, extras = {} } = {}) {
  const started = startedAt || new Date().toISOString();
  let delay = 40;
  while (true) {
    let result;
    try {
      result = await worker();
    } catch (error) {
      if (!isTransientIo(error) && !error?.transient) {
        throw error;
      }
      result = transient(error.code === "write-incomplete" ? "write-incomplete" : "disk-busy", error.message || String(error), {
        storePath,
        ...extras,
        timeRange: timeRangeNow(started),
      });
    }
    if (!result || result.ok !== false || result.failure?.class !== "transient") {
      return result;
    }
    const elapsed = Date.now() - Date.parse(started);
    recordRetry(storePath, { backoffMs: delay, failure: result.failure });
    recordTelemetry(storePath, {
      event: "save-retrying",
      backoffMs: delay,
      code: result.failure?.code,
    });
    if (elapsed >= waitBudgetMs(storePath, CALLER_VISIBLE_WAIT_MS) && settleCaller) {
      settleCaller({
        ...result,
        stillHeld: true,
        failure: {
          ...result.failure,
          timeRange: result.failure.timeRange || timeRangeNow(started),
        },
      });
    }
    await sleep(delay);
    delay = Math.min(delay * 2, 500);
  }
}
