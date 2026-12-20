import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REGION,
  TARGET_MINECRAFT_VERSION,
  defaultCachePath,
  fixturePackPath,
  generateBlockVolume,
  getBlockGrid,
  getGenerationTelemetry,
  getRuntimeStatus,
  readBlock,
  readVolumeFile,
  runCacheCleanup,
  summarizeBlockVolume,
  waitForGenerationRequest,
  writeVolumeFile,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");
const UNLOADABLE_PACK = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures/unloadable-missing-feature");

async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function linkOrCopy(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  try {
    await fs.symlink(from, to);
  } catch {
    await fs.copyFile(from, to);
  }
}

async function readyGenerationCache() {
  const source = defaultCachePath();
  const status = await getRuntimeStatus({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: source,
  });
  const cachePath = await tempDir("chunk-sampler-gen-cache-");
  const versionDir = path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION);
  await fs.mkdir(versionDir, { recursive: true });
  await fs.mkdir(path.join(cachePath, "libraries"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "assets"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "worlds"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "sessions"), { recursive: true });
  const client = path.join(source, "versions", TARGET_MINECRAFT_VERSION, "client.jar");
  const server = path.join(source, "versions", TARGET_MINECRAFT_VERSION, "server.jar");
  await fs.access(client);
  await fs.access(server);
  await linkOrCopy(client, path.join(versionDir, "client.jar"));
  await linkOrCopy(server, path.join(versionDir, "server.jar"));
  await fs.writeFile(path.join(cachePath, "eula-accepted.json"), `${JSON.stringify({ accepted: true })}\n`);
  const ready = await getRuntimeStatus({ minecraftVersion: TARGET_MINECRAFT_VERSION, cachePath });
  assert.equal(ready.status, "ready", `generation cache is not ready: ${ready.status}; source cache ${status.status}`);
  return cachePath;
}

async function generateAndWait(options) {
  const accepted = await generateBlockVolume(options);
  assert.equal(accepted.ok, true, accepted.reason);
  assert.ok(accepted.requestId);
  const finished = await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 });
  return { accepted, finished };
}

function clientWindowPids() {
  const probed = spawnSync("ps", ["-ax", "-o", "pid=,command="], { encoding: "utf8" });
  return (probed.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /net\.minecraft\.client\.main\.Main/.test(line))
    .map((line) => line.split(/\s+/, 1)[0]);
}

test("spec 01 surface still exports inspect helpers and generateBlockVolume", async () => {
  const api = await import("../index.js");
  assert.equal(typeof api.generateBlockVolume, "function");
  assert.equal(typeof api.waitForGenerationRequest, "function");
  const loaded = await readVolumeFile(path.join(PACKAGE_ROOT, "fixtures/volumes/fixture-default.chunkvol"));
  assert.equal(loaded.ok, true);
});

test("one volume from the fixture pack round-trips through write and read", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const clientPidsBefore = new Set(clientWindowPids());
  const { finished } = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    generationDepth: "blocks",
  });
  assert.equal(finished.ok, true, finished.reason);
  const volume = finished.volume;
  assert.equal(volume.seed, "42");
  assert.equal(volume.generationDepth, "blocks");
  assert.equal(volume.minecraftVersion, TARGET_MINECRAFT_VERSION);
  assert.deepEqual(volume.region, DEFAULT_REGION);
  assert.ok(volume.packContentHash);
  assert.equal(volume.generationSource, "fixture-pack");
  assert.ok(volume.generationTimeMs >= 0);
  const newClientPids = clientWindowPids().filter((pid) => !clientPidsBefore.has(pid));
  assert.deepEqual(newClientPids, []);

  const grid = await getBlockGrid(volume);
  assert.equal(grid.ok, true);
  assert.equal(grid.indices.length, DEFAULT_REGION.sizeX * DEFAULT_REGION.sizeY * DEFAULT_REGION.sizeZ);
  for (let x = DEFAULT_REGION.originX; x < DEFAULT_REGION.originX + DEFAULT_REGION.sizeX; x += 4) {
    for (let z = DEFAULT_REGION.originZ; z < DEFAULT_REGION.originZ + DEFAULT_REGION.sizeZ; z += 4) {
      for (let y = DEFAULT_REGION.originY; y < DEFAULT_REGION.originY + DEFAULT_REGION.sizeY; y += 8) {
        const block = await readBlock(volume, x, y, z);
        const index = ((x - DEFAULT_REGION.originX) * DEFAULT_REGION.sizeZ + (z - DEFAULT_REGION.originZ))
          * DEFAULT_REGION.sizeY + (y - DEFAULT_REGION.originY);
        assert.equal(block.ok, true);
        assert.equal(block.blockId, grid.palette[grid.indices[index]]);
      }
    }
  }
  const sample = await readBlock(volume, DEFAULT_REGION.originX, DEFAULT_REGION.originY, DEFAULT_REGION.originZ);
  assert.equal(sample.ok, true);
  assert.match(sample.blockId, /^minecraft:/);
  assert.ok(volume.palette.some((blockId) => blockId !== "minecraft:air"));
  const generatorStarts = getGenerationTelemetry().filter(
    (line) => line.event === "generator-process-start" && line.requestId === volume.requestId,
  );
  assert.ok(generatorStarts.length >= 1);
  assert.equal(generatorStarts[0].nogui, true);
  assert.match(String(generatorStarts[0].serverJar), /server\.jar$/);
  assert.equal(generatorStarts[0].datapackCopied, true);

  const dir = await tempDir("chunk-sampler-gen-roundtrip-");
  const written = await writeVolumeFile(volume, path.join(dir, "generated.chunkvol"));
  assert.equal(written.ok, true);
  const reread = await readVolumeFile(written.volumePath);
  assert.equal(reread.ok, true);
  assert.equal(reread.contentHash, written.contentHash);
  assert.deepEqual(Array.from(reread.volume.indices), Array.from(volume.indices));
  assert.deepEqual(reread.volume.palette, volume.palette);
});

test("missing and unloadable packs fail permanently without an empty success volume", { timeout: 60_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const missingFolder = path.join(cachePath, "no-such-pack");
  const missing = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: missingFolder,
    seed: "42",
    region: DEFAULT_REGION,
  });
  assert.equal(missing.finished.ok, false);
  assert.equal(missing.finished.class, "permanent");
  assert.equal(missing.finished.code, "pack-missing");
  assert.equal(missing.finished.packFolder, missingFolder);
  assert.equal(missing.finished.seed, "42");
  assert.deepEqual(missing.finished.region, DEFAULT_REGION);
  assert.equal(missing.finished.volume, undefined);

  const unloadable = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: UNLOADABLE_PACK,
    seed: "42",
    region: DEFAULT_REGION,
  });
  assert.equal(unloadable.finished.ok, false);
  assert.equal(unloadable.finished.class, "permanent");
  assert.equal(unloadable.finished.code, "pack-failed-to-load");
  assert.equal(unloadable.finished.packFolder, UNLOADABLE_PACK);
  assert.equal(unloadable.finished.seed, "42");
  assert.match(unloadable.finished.reason, /workshop:missing_hill_feature/);
});

test("region cap and omitted region fail permanently", async () => {
  const omitted = await generateBlockVolume({
    packFolder: fixturePackPath(),
    seed: "42",
  });
  assert.equal(omitted.ok, false);
  assert.equal(omitted.code, "region-invalid");
  assert.equal(omitted.class, "permanent");

  const tooLarge = await generateBlockVolume({
    packFolder: fixturePackPath(),
    seed: "42",
    region: { originX: 0, originY: 0, originZ: 0, sizeX: 65, sizeY: 128, sizeZ: 64 },
  });
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.code, "region-too-large");
  assert.equal(tooLarge.class, "permanent");
});

test("generate issued while setup is incomplete is accepted then fails with the setup name", { timeout: 30_000 }, async () => {
  const cachePath = await tempDir("chunk-sampler-gen-setup-");
  const accepted = await generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    waitTimeoutMs: 600,
    jdkPath: path.join(cachePath, "no-jdk", "bin", "java"),
  });
  assert.equal(accepted.ok, true);
  assert.ok(accepted.requestId);
  const finished = await waitForGenerationRequest(accepted.requestId, { timeoutMs: 10_000 });
  assert.equal(finished.ok, false);
  assert.equal(finished.class, "setup");
  assert.equal(finished.code, "missing-jdk");
  assert.equal(finished.seed, "42");
  assert.equal(finished.packFolder, fixturePackPath());

  const filesCache = await tempDir("chunk-sampler-gen-files-");
  const missingFiles = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: filesCache,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    waitTimeoutMs: 600,
  });
  assert.equal(missingFiles.accepted.ok, true);
  assert.equal(missingFiles.finished.class, "setup");
  assert.equal(missingFiles.finished.code, "missing-game-files");

  const eulaCache = await readyGenerationCache();
  await fs.unlink(path.join(eulaCache, "eula-accepted.json"));
  const eula = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: eulaCache,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    waitTimeoutMs: 600,
  });
  assert.equal(eula.accepted.ok, true);
  assert.equal(eula.finished.class, "setup");
  assert.equal(eula.finished.code, "eula-needed");
});

test("forced generator crash retries with time-bounded backoff", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH_ONCE = "1";
  const started = Date.now();
  const { accepted, finished } = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    generateTimeoutMs: 120_000,
  });
  assert.equal(accepted.ok, true);
  assert.equal(finished.ok, true, finished.reason);
  assert.ok(Date.now() - started >= 100);
  const record = await waitForGenerationRequest(accepted.requestId);
  assert.equal(record.ok, true);

  process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH = "1";
  const exhausted = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "43",
    region: DEFAULT_REGION,
    generateTimeoutMs: 800,
  });
  delete process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH;
  assert.equal(exhausted.accepted.ok, true);
  assert.equal(exhausted.finished.ok, false);
  assert.equal(exhausted.finished.class, "transient");
  const still = await waitForGenerationRequest(exhausted.accepted.requestId);
  assert.equal(still.ok, false);
  assert.equal(still.requestId, exhausted.accepted.requestId);
});

test("background cleanup during generate does not reject or discard the volume", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const accepted = await generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
  });
  assert.equal(accepted.ok, true);
  const cleanup = runCacheCleanup({ cachePath });
  const finished = await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 });
  const cleaned = await cleanup;
  assert.equal(cleaned.ok, true);
  assert.equal(finished.ok, true, finished.reason);
  const block = await readBlock(finished.volume, DEFAULT_REGION.originX, DEFAULT_REGION.originY, DEFAULT_REGION.originZ);
  assert.equal(block.ok, true);
});

test("64-bit seed survives generate, write, read, and summarize", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const { finished } = await generateAndWait({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "9007199254740993",
    region: DEFAULT_REGION,
  });
  assert.equal(finished.ok, true, finished.reason);
  assert.equal(finished.volume.seed, "9007199254740993");
  const dir = await tempDir("chunk-sampler-gen-seed-");
  const written = await writeVolumeFile(finished.volume, path.join(dir, "seed.chunkvol"));
  const reread = await readVolumeFile(written.volumePath);
  const summary = await summarizeBlockVolume(reread.volume);
  assert.equal(reread.seed, "9007199254740993");
  assert.equal(summary.seed, "9007199254740993");
});

test("idempotency key reuse returns the original request id", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const first = await generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    idempotencyKey: "same-generate",
  });
  const retry = await generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    idempotencyKey: "same-generate",
  });
  const other = await generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
  });
  assert.equal(first.ok, true);
  assert.equal(retry.requestId, first.requestId);
  assert.notEqual(other.requestId, first.requestId);
  const finishedFirst = await waitForGenerationRequest(first.requestId, { timeoutMs: 180_000 });
  const finishedOther = await waitForGenerationRequest(other.requestId, { timeoutMs: 180_000 });
  assert.equal(finishedFirst.ok, true, finishedFirst.reason);
  assert.equal(finishedOther.ok, true, finishedOther.reason);
});

test("a second generate issued while the first is running is accepted", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const first = generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
  });
  const second = generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "43",
    region: DEFAULT_REGION,
  });
  const [acceptedFirst, acceptedSecond] = await Promise.all([first, second]);
  assert.equal(acceptedFirst.ok, true);
  assert.equal(acceptedSecond.ok, true);
  assert.notEqual(acceptedFirst.requestId, acceptedSecond.requestId);
  const finishedFirst = await waitForGenerationRequest(acceptedFirst.requestId, { timeoutMs: 180_000 });
  const finishedSecond = await waitForGenerationRequest(acceptedSecond.requestId, { timeoutMs: 180_000 });
  assert.equal(finishedFirst.ok, true, finishedFirst.reason);
  assert.equal(finishedSecond.ok, true, finishedSecond.reason);
});
