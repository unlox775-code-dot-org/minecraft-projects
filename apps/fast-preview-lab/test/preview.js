import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REGION,
  defaultCachePath,
  fixture64BitVolumePath,
  fixturePackPath,
  fixtureVolumePath,
  getRuntimeStatus,
} from "../../../packages/lib/chunk-sampler/index.js";
import { inspectPack } from "../../../packages/lib/worldgen-files/index.js";
import {
  enableStoreFaults,
  getExperiment,
  openTempStore,
} from "../../../packages/datastore/experiment-store/index.js";
import { armGeneratorFailSeed, clearGeneratorFailSeeds } from "../../../packages/lib/chunk-sampler/src/minecraft-generator.js";
import {
  drawPreviewFrame,
  exportPreviewPng,
  generateAndPreview,
  inspectPreviewBlock,
  loadFixturePreview,
  previewBlockVolume,
  previewStatus,
  proposeBiomePack,
  resetIdeaBench,
  resetPreviewState,
  saveBlockVolume,
  saveExperiment,
  writeBiomePack,
} from "../src/operations.js";
import { startServer } from "../src/server.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");
const VERSION = "26.4.1";
const HILL_IDEA = "hills a bit steeper and closer than vanilla hills, grass on top.";
const UNLOADABLE = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures/unloadable-missing-feature");
const BIG_SEED = "9007199254740993";

async function json(url, options) {
  const response = await fetch(url, options);
  return { status: response.status, body: await response.json() };
}

async function withServer(run) {
  const started = await startServer({ port: 0 });
  try {
    await run(started);
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
  }
}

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
    minecraftVersion: VERSION,
    cachePath: source,
  });
  const cachePath = await tempDir("fpl-preview-cache-");
  const versionDir = path.join(cachePath, "versions", VERSION);
  await fs.mkdir(versionDir, { recursive: true });
  await fs.mkdir(path.join(cachePath, "libraries"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "assets"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "worlds"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "sessions"), { recursive: true });
  const client = path.join(source, "versions", VERSION, "client.jar");
  const server = path.join(source, "versions", VERSION, "server.jar");
  await fs.access(client);
  await fs.access(server);
  await linkOrCopy(client, path.join(versionDir, "client.jar"));
  await linkOrCopy(server, path.join(versionDir, "server.jar"));
  await fs.writeFile(path.join(cachePath, "eula-accepted.json"), `${JSON.stringify({ accepted: true })}\n`);
  const ready = await getRuntimeStatus({ minecraftVersion: VERSION, cachePath });
  assert.equal(ready.status, "ready", `generation cache is not ready: ${ready.status}; source cache ${status.status}`);
  return cachePath;
}

async function closeStore(store) {
  let lastError = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      await store.close();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
  await fs.rm(store.storePath, { recursive: true, force: true });
  try {
    await fs.access(store.storePath);
    throw lastError;
  } catch (error) {
    if (error?.code !== "ENOENT") throw lastError || error;
  }
}

function findGrass(grid) {
  const { region, palette, indices } = grid;
  for (let x = region.originX; x < region.originX + region.sizeX; x += 1) {
    for (let z = region.originZ; z < region.originZ + region.sizeZ; z += 1) {
      for (let y = region.originY + region.sizeY - 1; y >= region.originY; y -= 1) {
        const index = ((x - region.originX) * region.sizeZ + (z - region.originZ)) * region.sizeY + (y - region.originY);
        const blockId = palette[indices[index]];
        if (blockId === "minecraft:grass_block") return { x, y, z, blockId };
      }
    }
  }
  return null;
}

test("Preview is reachable from the app shell and the header names pack folder and seed", async () => {
  await withServer(async ({ url }) => {
    const html = await (await fetch(url)).text();
    assert.match(html, /data-screen="preview"/);
    assert.match(html, /<h1>Preview<\/h1>/);
    assert.match(html, /id="preview-generate"/);
    assert.match(html, /id="preview-canvas"/);
    assert.match(html, /id="preview-export-png"/);
    assert.match(html, /id="preview-save-volume"/);
    assert.match(html, /generated from pack/);
    assert.doesNotMatch(html, /data-screen="preview"[^>]*is-later/);
    const defaults = await json(`${url}/api/defaults`);
    assert.equal(defaults.body.previewSeed, "42");
    assert.equal(defaults.body.previewRegion.sizeX, 32);
    const previewJs = await fs.readFile(path.join(APP_ROOT, "public", "preview-ui.js"), "utf8");
    const viewJs = await fs.readFile(path.join(APP_ROOT, "public", "preview-view.js"), "utf8");
    assert.match(previewJs, /generated from pack/);
    assert.match(viewJs, /usedBulkGrid/);
    assert.match(viewJs, /wheel/);
    assert.match(html, /Surface only/);
    assert.match(html, /Full box/);
    assert.match(html, /Slice Y/);
  });
});

test("fixture volumes carry a SAMPLE banner and generated screens do not mix unlabeled sample land", async () => {
  resetPreviewState();
  const drawn = await loadFixturePreview();
  assert.equal(drawn.ok, true, drawn.failure?.message);
  assert.equal(drawn.sampleBanner, "SAMPLE");
  assert.equal(drawn.seed, "42");
  assert.match(drawn.header, /seed 42/);
  const status = previewStatus();
  assert.equal(status.sampleBanner, "SAMPLE");
  const sixtyFour = await previewBlockVolume({ volumePath: fixture64BitVolumePath(), sample: true });
  assert.equal(sixtyFour.ok, true, sixtyFour.failure?.message);
  assert.equal(sixtyFour.seed, BIG_SEED);
  assert.equal(sixtyFour.sampleBanner, "SAMPLE");
  assert.equal(typeof sixtyFour.seed, "string");
});

test("drawing uses a bulk grid and orbit frames do not call readBlock once per cell", async () => {
  resetPreviewState();
  const drawn = await previewBlockVolume({ volumePath: fixtureVolumePath(), sample: true });
  assert.equal(drawn.ok, true, drawn.failure?.message);
  assert.equal(drawn.usedBulkGrid, true);
  assert.equal(drawn.grid.axisOrder, "x-then-z-then-y");
  assert.equal(drawn.grid.indices.length, drawn.region.sizeX * drawn.region.sizeY * drawn.region.sizeZ);
  const frame = drawPreviewFrame({ surfaceOnly: true });
  assert.equal(frame.ok, true);
  assert.equal(frame.usedBulkGrid, true);
  assert.equal(frame.readBlockCalls, 0);
  const previewSrc = await fs.readFile(path.join(APP_ROOT, "src", "preview.js"), "utf8");
  const viewSrc = await fs.readFile(path.join(APP_ROOT, "public", "preview-view.js"), "utf8");
  assert.match(previewSrc, /packageGetBlockGrid/);
  assert.doesNotMatch(previewSrc, /for \(let x[\s\S]*packageReadBlock/);
  assert.match(viewSrc, /blockAt\(grid/);
  assert.doesNotMatch(viewSrc, /inspect-preview-block/);
  assert.match(viewSrc, /readBlockCalls: 0/);
});

test("unloadable pack is refused before generate with every missing id named", async () => {
  resetPreviewState();
  const inspected = await inspectPack(VERSION, UNLOADABLE);
  assert.equal(inspected.loadable, false);
  const missing = inspected.missingReferences || [];
  assert.ok(missing.some((id) => String(id).includes("missing_hill_feature")));
  const refused = await generateAndPreview({
    minecraftVersion: VERSION,
    packFolder: UNLOADABLE,
    seed: "42",
    region: DEFAULT_REGION,
  });
  assert.equal(refused.ok, false);
  assert.ok((refused.missingReferences || refused.failure?.missingReferences || []).some((id) => String(id).includes("missing_hill_feature")));
  assert.match(`${refused.failure?.message || refused.reason} ${(refused.missingReferences || []).join(" ")}`, /missing_hill_feature/);
  assert.equal(refused.packFolder || refused.failure?.packFolder, UNLOADABLE);
});

test("Generate seed 42 draws a Block Volume, inspects grass, exports PNG, and keeps 64-bit seeds as strings", { timeout: 240_000 }, async () => {
  resetPreviewState();
  resetIdeaBench();
  const cachePath = await readyGenerationCache();
  const packFolder = "vanilla:26.4.1";
  try {
    const generated = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: "42",
      region: DEFAULT_REGION,
      generationDepth: "blocks",
    });
    assert.equal(generated.ok, true, generated.failure?.message || generated.reason);
    assert.equal(generated.seed, "42");
    assert.equal(typeof generated.seed, "string");
    assert.deepEqual(generated.region, DEFAULT_REGION);
    assert.equal(generated.generationDepth, "blocks");
    assert.ok(generated.generationTimeMs >= 0);
    assert.equal(generated.usedBulkGrid, true);
    assert.equal(generated.grid.indices.length, 32 * 64 * 32);
    assert.match(generated.header, /generated from pack/);
    assert.match(generated.header, /seed 42/);
    assert.equal(generated.sampleBanner, null);

    const fixture = await loadFixturePreview();
    const fixtureGrass = findGrass(fixture.grid);
    assert.ok(fixtureGrass, "fixture volume should contain a grass block");
    const fixtureInspect = await inspectPreviewBlock(fixtureGrass);
    assert.equal(fixtureInspect.ok, true, fixtureInspect.failure?.message);
    assert.equal(fixtureInspect.blockId, "minecraft:grass_block");
    assert.match(fixtureInspect.displayColor, /^#[0-9a-f]{6}$/);

    const surfaceRegion = { originX: -16, originY: 48, originZ: -16, sizeX: 32, sizeY: 64, sizeZ: 32 };
    const surface = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: "42",
      region: surfaceRegion,
    });
    assert.equal(surface.ok, true, surface.failure?.message || surface.reason);
    const grass = findGrass(surface.grid);
    assert.ok(grass, "surface volume should contain a grass block");
    const inspected = await inspectPreviewBlock(grass);
    assert.equal(inspected.ok, true, inspected.failure?.message);
    assert.equal(inspected.blockId, "minecraft:grass_block");
    assert.equal(inspected.x, grass.x);
    assert.equal(inspected.y, grass.y);
    assert.equal(inspected.z, grass.z);
    assert.match(inspected.displayColor, /^#[0-9a-f]{6}$/);

    const pngDir = await tempDir("fpl-preview-png-");
    const pngPath = path.join(pngDir, "preview.png");
    const exported = await exportPreviewPng({ pngPath });
    assert.equal(exported.ok, true, exported.failure?.message);
    const bytes = await fs.readFile(pngPath);
    assert.equal(bytes[0], 137);
    assert.equal(bytes[1], 80);
    assert.equal(bytes[2], 78);
    assert.equal(bytes[3], 71);
    const stillThere = previewStatus();
    assert.equal(stillThere.volume.seed, "42");

    const blockedParent = path.join(pngDir, "not-a-dir");
    await fs.writeFile(blockedParent, "nope");
    const failedPng = await exportPreviewPng({ pngPath: path.join(blockedParent, "out.png") });
    assert.equal(failedPng.ok, false);
    assert.match(failedPng.failure.message, /not-a-dir|out\.png|PNG write failed/);
    assert.equal(failedPng.volumeAvailable, true);
    assert.equal(previewStatus().volume.seed, "42");

    const restored = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: "42",
      region: DEFAULT_REGION,
    });
    assert.equal(restored.ok, true, restored.failure?.message || restored.reason);

    const big = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: BIG_SEED,
      region: DEFAULT_REGION,
    });
    assert.equal(big.ok, true, big.failure?.message || big.reason);
    assert.equal(big.seed, BIG_SEED);
    assert.equal(typeof big.seed, "string");
    assert.match(big.header, new RegExp(`seed ${BIG_SEED}`));
    await fs.rm(pngDir, { recursive: true, force: true });
  } finally {
    await fs.rm(cachePath, { recursive: true, force: true });
  }
});

test("a second Generate is queued, generation failure names pack seed and region, previous volume stays", { timeout: 240_000 }, async () => {
  resetPreviewState();
  const cachePath = await readyGenerationCache();
  const packFolder = "vanilla:26.4.1";
  try {
    const first = generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: "42",
      region: DEFAULT_REGION,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: "43",
      region: DEFAULT_REGION,
    });
    const mid = previewStatus();
    assert.ok(mid.generateQueueDepth >= 1 || mid.generateState === "running" || mid.generateState === "queued");
    const firstResult = await first;
    assert.equal(firstResult.ok, true, firstResult.failure?.message || firstResult.reason);
    const secondResult = await second;
    assert.equal(secondResult.ok, true, secondResult.failure?.message || secondResult.reason);
    assert.equal(secondResult.queued, true);
    assert.equal(secondResult.seed, "43");
    assert.equal(previewStatus().volume.seed, "43");

    armGeneratorFailSeed("44");
    const failed = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seed: "44",
      region: DEFAULT_REGION,
    });
    clearGeneratorFailSeeds();
    assert.equal(failed.ok, false);
    assert.equal(failed.previousVolumeKept, true);
    assert.match(failed.failure.message, /44/);
    assert.match(failed.failure.message, new RegExp(packFolder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(failed.seed || failed.failure.seed, "44");
    assert.equal(previewStatus().volume.seed, "43");
  } finally {
    clearGeneratorFailSeeds();
    await fs.rm(cachePath, { recursive: true, force: true });
  }
});

test("Save volume shows the volume id only after experiment-store keeps it", { timeout: 240_000 }, async () => {
  resetPreviewState();
  resetIdeaBench();
  const cachePath = await readyGenerationCache();
  const packFolder = await tempDir("fpl-preview-save-pack-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(written.ok, true, written.failure?.message);
    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "preview-save-volume-exp",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);

    const generated = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: "vanilla:26.4.1",
      seed: "42",
      region: DEFAULT_REGION,
    });
    assert.equal(generated.ok, true, generated.failure?.message || generated.reason);
    assert.equal(generated.sampleBanner, null);

    await enableStoreFaults(store.storePath, { transientDisk: true, transientCode: "disk-busy" });
    const pending = saveBlockVolume({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seed: "42",
      idempotencyKey: "preview-save-volume",
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const mid = previewStatus();
    assert.equal(mid.lastSave?.saved, false);
    assert.equal(mid.lastSave?.volumeId, null);
    await enableStoreFaults(store.storePath, {});
    const kept = await pending;
    assert.equal(kept.ok, true, kept.failure?.message);
    assert.equal(kept.saved, true);
    assert.ok(kept.volumeId);
    const record = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(record.ok, true, record.failure?.message);
    const seedRow = (record.seedTable || record.seeds || []).find((row) => String(row.seed) === "42");
    assert.ok(seedRow, JSON.stringify(record.seedTable || record.seeds));
    assert.equal(seedRow.volumeId, kept.volumeId);

    const conflict = await saveBlockVolume({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seed: "42",
      idempotencyKey: "preview-save-volume-again",
    });
    assert.equal(conflict.ok, false);
    assert.match(`${conflict.failure.code} ${conflict.failure.message}`, /conflict|already has a saved volume/i);
  } finally {
    await enableStoreFaults(store.storePath, {}).catch(() => {});
    await closeStore(store);
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("proposeBiomePack includes generate-and-preview and a generate failure stays on New Idea", { timeout: 240_000 }, async () => {
  resetPreviewState();
  resetIdeaBench();
  const cachePath = await readyGenerationCache();
  const packFolder = await tempDir("fpl-preview-propose-");
  const store = await openTempStore();
  try {
    const first = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "propose-preview-saved",
      minecraftVersion: VERSION,
      biomeName: first.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);
    const snapshotBiome = path.join(saved.packSnapshotPath, "data/workshop/worldgen/biome/steep_hills.json");
    const snapshotBefore = await fs.readFile(snapshotBiome, "utf8");

    const proposed = await proposeBiomePack({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
      seed: "42",
    });
    assert.equal(proposed.proposed, true);
    assert.ok(proposed.preview, "proposeBiomePack should run generate-and-preview");
    assert.equal(proposed.replacedSavedPack, false);
    if (proposed.preview.ok === true) {
      assert.equal(proposed.ok, true, proposed.stopReason?.message);
    } else {
      assert.equal(proposed.ok, false);
      assert.ok(proposed.stopReason);
      assert.match(
        `${proposed.stopReason.code} ${proposed.stopReason.message}`,
        /pack-failed-to-load|generation-failed|eula-needed|missing-/,
      );
    }

    armGeneratorFailSeed("42");
    const failed = await proposeBiomePack({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
      seed: "42",
    });
    clearGeneratorFailSeeds();
    assert.equal(failed.ok, false);
    assert.ok(failed.stopReason);
    assert.ok(failed.preview);
    assert.equal(failed.replacedSavedPack, false);
    const snapshotAfter = await fs.readFile(snapshotBiome, "utf8");
    assert.equal(snapshotAfter, snapshotBefore);
    const reopened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(reopened.idea, HILL_IDEA);
  } finally {
    clearGeneratorFailSeeds();
    await closeStore(store);
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("generation failure after a saved Experiment leaves the Experiment saved", { timeout: 240_000 }, async () => {
  resetPreviewState();
  resetIdeaBench();
  const cachePath = await readyGenerationCache();
  const packFolder = await tempDir("fpl-preview-fail-pack-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
    });
    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "preview-fail-keeps-exp",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    const generated = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: "vanilla:26.4.1",
      seed: "42",
      region: DEFAULT_REGION,
    });
    assert.equal(generated.ok, true, generated.failure?.message || generated.reason);
    armGeneratorFailSeed("45");
    const failed = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: "vanilla:26.4.1",
      seed: "45",
      region: DEFAULT_REGION,
    });
    clearGeneratorFailSeeds();
    assert.equal(failed.ok, false);
    assert.match(failed.failure.message, /45/);
    const reopened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(reopened.ok, true);
    assert.equal(reopened.experimentId, saved.experimentId);
    assert.equal(previewStatus().volume.seed, "42");
  } finally {
    clearGeneratorFailSeeds();
    await closeStore(store);
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});
