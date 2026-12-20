import assert from "node:assert/strict";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { beginPackWrite, inspectPack } from "../../worldgen-files/index.js";
import { readEnabledDatapacks } from "../src/nbt.js";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  cancelQueuedSession,
  defaultCachePath,
  getMinecraftSession,
  getSessionDiagnostics,
  getSessionLogs,
  prepareRuntime,
  sessionEvents,
  startMinecraftSession,
  stopMinecraftSession,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");
const WORLDGEN_FIXTURES = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures");
const FIXTURE_PACK = path.join(PACKAGE_ROOT, "fixtures/vanilla-fixture-pack");
const UNLOADABLE_PACK = path.join(WORLDGEN_FIXTURES, "unloadable-missing-feature");
const VERSION_MISMATCH_PACK = path.join(WORLDGEN_FIXTURES, "version-mismatch");
const startedSessions = new Set();

async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function linkSharedGameFiles(cachePath) {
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

async function readyServerCache() {
  const cachePath = await tempDir("minecraft-session-pack-ready-");
  const sharedJar = path.join(defaultCachePath(), "versions", TARGET_MINECRAFT_VERSION, "server.jar");
  if (!fsSync.existsSync(sharedJar)) {
    const downloaded = await prepareRuntime({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: defaultCachePath(),
      downloadMissingGameFiles: true,
    });
    assert.equal(downloaded.ok, true, downloaded.error?.message);
  }
  await linkSharedGameFiles(cachePath);
  const accepted = await acceptRuntimeEula({ cachePath, confirmed: true });
  assert.equal(accepted.ok, true);
  const prepared = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(prepared.status, "ready", prepared.help);
  return cachePath;
}

async function waitForState(sessionId, wanted, budgetMs = 120_000) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : [wanted]);
  const started = Date.now();
  let last = null;
  while (Date.now() - started < budgetMs) {
    last = await getMinecraftSession({ sessionId });
    if (last.ok && wantedSet.has(last.state)) return last;
    if (last.ok && ["stopped", "stopped-without-save", "cancelled", "crashed"].includes(last.state) && !wantedSet.has(last.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${sessionId} to reach ${[...wantedSet].join("|")}; last=${JSON.stringify(last)}`);
}

async function stopIfLive(sessionId) {
  if (!sessionId) return;
  const snap = await getMinecraftSession({ sessionId });
  if (!snap.ok) return;
  if (["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snap.state)) {
    if (snap.state === "queued") await cancelQueuedSession({ sessionId });
    else await stopMinecraftSession({ sessionId });
  }
}

test.afterEach(async () => {
  for (const sessionId of [...startedSessions]) {
    try {
      await stopIfLive(sessionId);
    } catch {
      // Later tests still need a clean live-session slot.
    }
    startedSessions.delete(sessionId);
  }
  const live = await getMinecraftSession({});
  if (live.ok && live.sessionId) await stopIfLive(live.sessionId);
});

async function copyPack(source, { keepFixtureMarker = false } = {}) {
  const dest = await tempDir("minecraft-session-pack-");
  await fs.cp(source, dest, { recursive: true });
  if (!keepFixtureMarker) {
    await fs.rm(path.join(dest, ".worldgen-files-fixture"), { force: true });
  }
  return dest;
}

async function startAndReady(options) {
  const started = await startMinecraftSession(options);
  assert.equal(started.ok, true, started.error?.message);
  startedSessions.add(started.sessionId);
  const ready = await waitForState(started.sessionId, ["world-ready", "stopped", "crashed"]);
  return { started, ready };
}

async function assertFailedBeforeLaunch(sessionId, code) {
  const snap = await waitForState(sessionId, ["stopped", "crashed"]);
  assert.equal(snap.lastError?.code, code, snap.lastError?.message);
  assert.equal(snap.lastError?.class, "permanent");
  const diagnostics = await getSessionDiagnostics({ sessionId });
  assert.equal(diagnostics.pid, null);
  return snap;
}

test("fixture pack inspects as fixture-pack and completeForSession", async () => {
  const inspected = await inspectPack(TARGET_MINECRAFT_VERSION, FIXTURE_PACK);
  assert.equal(inspected.ok, true, inspected.failure?.message);
  assert.equal(inspected.generationSource, "fixture-pack");
  assert.equal(inspected.completeForSession, true);
  assert.equal(inspected.loadable, true);
  assert.ok(inspected.packContentHash);
  assert.ok((inspected.files || []).some((file) => file.path === "pack.mcmeta"));
});

test("omitting packFolder still fails with pack-folder-required and does not load the fixture", async () => {
  const result = await startMinecraftSession({
    seed: "42",
    mode: "server",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "pack-folder-required");
  assert.equal(result.packFolder == null || result.packFolder === "", true);
});

test("custom pack start copies files, records hash, and generates the world", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const inspected = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  assert.equal(inspected.ok, true, inspected.failure?.message);
  assert.equal(inspected.generationSource, "custom-pack");
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const { started, ready } = await startAndReady({
    packFolder,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  unsubscribe();
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(ready.seed, "42");
  assert.equal(ready.packContentHash, inspected.packContentHash);
  assert.equal(ready.generationSource, "custom-pack");
  assert.equal(ready.worldDatapackName, inspected.suggestedWorldDatapackName);
  assert.equal(fsSync.existsSync(ready.worldPath), true);
  assert.equal(fsSync.existsSync(path.join(ready.worldPath, "level.dat")), true);
  const datapackDir = path.join(ready.worldPath, "datapacks", ready.worldDatapackName);
  assert.equal(fsSync.existsSync(path.join(datapackDir, "pack.mcmeta")), true);
  for (const file of inspected.files) {
    assert.equal(fsSync.existsSync(path.join(datapackDir, file.path)), true, file.path);
  }
  const readyEvent = events.find((event) => event.event === "world-ready" && event.sessionId === started.sessionId);
  assert.ok(readyEvent);
  assert.equal(readyEvent.payload.packContentHash, inspected.packContentHash);
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
  assert.equal(diagnostics.packContentHash, inspected.packContentHash);
  assert.ok(diagnostics.packInspectDurationMs >= 0);
  assert.equal(diagnostics.copyFileCount, inspected.files.length);
  const enabled = await readEnabledDatapacks(ready.worldPath);
  assert.ok(
    enabled.some((name) => name === ready.worldDatapackName || name === `file/${ready.worldDatapackName}`),
    `copied datapack ${ready.worldDatapackName} was not enabled: ${enabled.join(", ")}`,
  );
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("incomplete pack fails permanently with pack-incomplete and names missing ids", { timeout: 60_000 }, async () => {
  const cachePath = await readyServerCache();
  const started = await startMinecraftSession({
    packFolder: UNLOADABLE_PACK,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(started.ok, true);
  startedSessions.add(started.sessionId);
  const snap = await assertFailedBeforeLaunch(started.sessionId, "pack-incomplete");
  const missing = snap.lastError.missingIds || snap.lastError.missingReferences || [];
  assert.ok(missing.includes("workshop:missing_hill_feature"), snap.lastError.message);
  assert.match(snap.lastError.message, /workshop:missing_hill_feature|missing/i);
  assert.equal(snap.lastError.packFolder, UNLOADABLE_PACK);
});

test("pack format mismatch fails permanently with version-mismatch", { timeout: 60_000 }, async () => {
  const cachePath = await readyServerCache();
  const started = await startMinecraftSession({
    packFolder: VERSION_MISMATCH_PACK,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(started.ok, true);
  startedSessions.add(started.sessionId);
  const snap = await assertFailedBeforeLaunch(started.sessionId, "version-mismatch");
  assert.equal(snap.lastError.packFolder, VERSION_MISMATCH_PACK);
});

test("a pack that cannot load as a data pack fails permanently with requires-loader", { timeout: 60_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await tempDir("minecraft-session-loader-");
  await fs.writeFile(path.join(packFolder, "fabric.mod.json"), `${JSON.stringify({ id: "needsfabric" })}\n`);
  const started = await startMinecraftSession({
    packFolder,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(started.ok, true);
  startedSessions.add(started.sessionId);
  const snap = await assertFailedBeforeLaunch(started.sessionId, "requires-loader");
  assert.match(snap.lastError.message, /fabric|loader/i);
});

test("reopen seed mismatch, pack mismatch, same pack, missing source, and source edit isolation", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const inspected = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  const first = await startAndReady({
    packFolder,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(first.ready.state, "world-ready", first.ready.lastError?.message);
  const worldPath = first.ready.worldPath;
  const originalHash = first.ready.packContentHash;
  const datapackFile = path.join(worldPath, "datapacks", first.ready.worldDatapackName, "pack.mcmeta");
  const copiedBefore = await fs.readFile(datapackFile, "utf8");
  await fs.writeFile(
    path.join(packFolder, "pack.mcmeta"),
    `${JSON.stringify({ pack: { description: "edited after copy", min_format: [129, 0], max_format: [129, 0] } }, null, 2)}\n`,
  );
  assert.equal(await fs.readFile(datapackFile, "utf8"), copiedBefore);
  await stopMinecraftSession({ sessionId: first.started.sessionId });
  assert.equal(await fs.readFile(datapackFile, "utf8"), copiedBefore);

  const rewritten = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  assert.notEqual(rewritten.packContentHash, originalHash);

  const mismatchPack = await startMinecraftSession({
    packFolder,
    seed: "42",
    mode: "server",
    worldSavePath: worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(mismatchPack.ok, true);
  startedSessions.add(mismatchPack.sessionId);
  const packMismatch = await assertFailedBeforeLaunch(mismatchPack.sessionId, "world-pack-mismatch");
  assert.equal(packMismatch.lastError.worldPackHash, originalHash);
  assert.equal(packMismatch.lastError.requestedPackHash, rewritten.packContentHash);
  assert.match(packMismatch.lastError.message, new RegExp(originalHash));
  assert.match(packMismatch.lastError.message, new RegExp(rewritten.packContentHash));

  await fs.writeFile(path.join(packFolder, "pack.mcmeta"), copiedBefore);
  const restored = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  assert.equal(restored.packContentHash, originalHash);

  const seedMismatch = await startMinecraftSession({
    packFolder,
    seed: "99",
    mode: "server",
    worldSavePath: worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(seedMismatch.ok, true);
  startedSessions.add(seedMismatch.sessionId);
  const seedSnap = await assertFailedBeforeLaunch(seedMismatch.sessionId, "world-seed-mismatch");
  assert.equal(String(seedSnap.lastError.worldSeed), "42");
  assert.equal(String(seedSnap.lastError.requestedSeed), "99");
  assert.match(seedSnap.lastError.message, /42/);
  assert.match(seedSnap.lastError.message, /99/);

  const reopen = await startAndReady({
    packFolder,
    seed: "42",
    mode: "server",
    worldSavePath: worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(reopen.ready.state, "world-ready", reopen.ready.lastError?.message);
  assert.equal(reopen.ready.worldPath, worldPath);
  assert.equal(reopen.ready.packContentHash, originalHash);
  await stopMinecraftSession({ sessionId: reopen.started.sessionId });

  await fs.rm(packFolder, { recursive: true, force: true });
  const missingSource = await startAndReady({
    packFolder,
    seed: "42",
    mode: "server",
    worldSavePath: worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(missingSource.ready.state, "world-ready", missingSource.ready.lastError?.message);
  assert.equal(missingSource.ready.sourcePackFolderMissing, true);
  assert.equal(missingSource.ready.packContentHash, originalHash);
  await stopMinecraftSession({ sessionId: missingSource.started.sessionId });
});

test("vanilla token start records generationSource vanilla-datapack or vanilla-token", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const { started, ready } = await startAndReady({
    packFolder: "vanilla",
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.ok(["vanilla-datapack", "vanilla-token"].includes(ready.generationSource), ready.generationSource);
  assert.ok(ready.packContentHash);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("fixture pack absolute path starts as fixture-pack", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const { started, ready } = await startAndReady({
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  assert.equal(ready.generationSource, "fixture-pack");
  assert.ok(ready.packContentHash);
  const datapackDir = path.join(ready.worldPath, "datapacks", ready.worldDatapackName);
  assert.equal(fsSync.existsSync(path.join(datapackDir, "pack.mcmeta")), true);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("an in-flight pack write does not reject an already accepted start", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const lock = beginPackWrite(packFolder);
  const started = await startMinecraftSession({
    packFolder,
    seed: "42",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(started.ok, true, started.error?.message);
  startedSessions.add(started.sessionId);
  await new Promise((resolve) => setTimeout(resolve, 400));
  const during = await getMinecraftSession({ sessionId: started.sessionId });
  assert.ok(["queued", "starting"].includes(during.state), during.state);
  lock.finish();
  const ready = await waitForState(started.sessionId, ["world-ready", "stopped", "crashed"]);
  assert.equal(ready.state, "world-ready", ready.lastError?.message);
  const diagnostics = await getSessionDiagnostics({ sessionId: started.sessionId });
  assert.equal(diagnostics.waitedForWrite, true);
  await stopMinecraftSession({ sessionId: started.sessionId });
});

test("seed 9223372036854775807 survives start, snapshot, events, and reopen with the same pack hash", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const events = [];
  const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });
  const first = await startAndReady({
    packFolder,
    seed: "9223372036854775807",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(first.ready.state, "world-ready", first.ready.lastError?.message);
  assert.equal(first.ready.seed, "9223372036854775807");
  const hash = first.ready.packContentHash;
  const readyEvent = events.find((event) => event.event === "world-ready" && event.sessionId === first.started.sessionId);
  assert.equal(readyEvent.payload.packContentHash, hash);
  await stopMinecraftSession({ sessionId: first.started.sessionId });
  const reopen = await startAndReady({
    packFolder,
    seed: "9223372036854775807",
    mode: "server",
    worldSavePath: first.ready.worldPath,
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  unsubscribe();
  assert.equal(reopen.ready.state, "world-ready", reopen.ready.lastError?.message);
  assert.equal(reopen.ready.seed, "9223372036854775807");
  assert.equal(reopen.ready.packContentHash, hash);
  await stopMinecraftSession({ sessionId: reopen.started.sessionId });
});

test("start while stop is saving still queues and pack preflight does not drop the queued start", { timeout: 180_000 }, async () => {
  const cachePath = await readyServerCache();
  const packFolder = await copyPack(FIXTURE_PACK);
  const first = await startAndReady({
    packFolder,
    seed: "7",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(first.ready.state, "world-ready", first.ready.lastError?.message);
  const stopPromise = stopMinecraftSession({ sessionId: first.started.sessionId });
  const second = await startMinecraftSession({
    packFolder,
    seed: "8",
    mode: "server",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  startedSessions.add(second.sessionId);
  assert.equal(second.ok, true);
  assert.equal(second.state, "queued");
  const stopped = await stopPromise;
  assert.equal(stopped.ok, true);
  const ready = await waitForState(second.sessionId, "world-ready");
  assert.equal(ready.seed, "8");
  assert.ok(ready.packContentHash);
  await stopMinecraftSession({ sessionId: second.sessionId });
});
