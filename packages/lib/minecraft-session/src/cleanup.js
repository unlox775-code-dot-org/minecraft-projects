import { defaultCachePath, fs, fsSync, path, yieldToCustomerOps } from "./runtime.js";

async function walk(current, files) {
  if (!fsSync.existsSync(current)) return;
  const entries = await fs.readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) await walk(full, files);
    else files.push(full);
  }
}

export async function runCacheCleanup({ cachePath } = {}) {
  const root = path.resolve(cachePath || defaultCachePath());
  await yieldToCustomerOps();
  const removed = [];
  const files = [];
  await walk(root, files);
  for (const filePath of files) {
    const base = path.basename(filePath);
    const isPartial = base.includes(".partial-") || base.endsWith(".partial");
    const isRotatedLog = base.endsWith(".log.1") || base.endsWith(".log.old") || base === "session.log.1";
    if (!isPartial && !isRotatedLog) continue;
    if (!filePath.startsWith(root + path.sep) && filePath !== root) continue;
    await yieldToCustomerOps();
    try {
      await fs.unlink(filePath);
      removed.push(filePath);
    } catch {
      // Cleanup never fails a customer call; leftover files can wait.
    }
  }
  return { ok: true, cachePath: root, removed, failure: null };
}

export async function rotateSessionLog(logPath) {
  await yieldToCustomerOps();
  if (!fsSync.existsSync(logPath)) return { ok: true, rotated: false };
  const rotated = `${logPath}.1`;
  try {
    await fs.rename(logPath, rotated);
    await fs.writeFile(logPath, "");
    return { ok: true, rotated: true, rotatedPath: rotated };
  } catch {
    return { ok: true, rotated: false };
  }
}
