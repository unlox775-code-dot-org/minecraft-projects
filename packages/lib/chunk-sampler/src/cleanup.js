import { customerOpsInFlight, defaultCachePath, fs, fsSync, path, yieldToCustomerOps } from "./runtime.js";
import { cleanupScratchWorld, isActiveScratchWorld } from "./minecraft-generator.js";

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
    const isRotatedLog = base.endsWith(".log.1") || base.endsWith(".log.old");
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
  const worldsDir = path.join(root, "worlds");
  if (fsSync.existsSync(worldsDir)) {
    await yieldToCustomerOps();
    const entries = await fs.readdir(worldsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith("generate-")) continue;
      await yieldToCustomerOps();
      const scratch = path.join(worldsDir, entry.name);
      if (isActiveScratchWorld(scratch)) continue;
      if (entry.name.startsWith("generate-gen-") && customerOpsInFlight() > 0) continue;
      if (isActiveScratchWorld(scratch)) continue;
      const cleaned = await cleanupScratchWorld(scratch);
      if (cleaned.cleaned) removed.push(scratch);
    }
  }
  const logsDir = path.join(root, "logs");
  if (fsSync.existsSync(logsDir)) {
    await yieldToCustomerOps();
  }
  return { ok: true, cachePath: root, removed, failure: null };
}
