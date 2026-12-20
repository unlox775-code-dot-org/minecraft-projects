import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  detectEventGap,
  explainBiomePack,
  expectedVanillaCachePath,
  getVanillaCacheStatus,
  getVanillaGenerationSource,
  getWorldgenFilesEvents,
  inspectPack,
  listVanillaBiomes,
  readPackFile,
  readVanillaBiome,
} from "../index.js";
import { vanillaCacheLooksPresent } from "../src/runtime.js";

const VERSION = "26.4.1";
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = path.join(PACKAGE_ROOT, "fixtures");
const COMPLETE = path.join(FIXTURES, "complete-hill-pack");
const UNLOADABLE = path.join(FIXTURES, "unloadable-missing-feature");
const INCOMPLETE = path.join(FIXTURES, "write-incomplete");
const MISMATCH = path.join(FIXTURES, "version-mismatch");

function cachePath() {
  return expectedVanillaCachePath(VERSION);
}

function cachePresent() {
  return vanillaCacheLooksPresent(cachePath());
}

test("package entry exports the spec 01 read functions", async () => {
  const api = await import("../index.js");
  for (const name of [
    "listVanillaBiomes",
    "readVanillaBiome",
    "explainBiomePack",
    "readPackFile",
    "inspectPack",
    "getVanillaCacheStatus",
    "getVanillaGenerationSource",
  ]) {
    assert.equal(typeof api[name], "function", name);
  }
  assert.equal(typeof api.writeBiomePack, "function");
});

test("getVanillaCacheStatus reports present or missing with the expected path", async () => {
  const status = await getVanillaCacheStatus(VERSION);
  assert.equal(status.minecraftVersion, VERSION);
  assert.equal(status.cachePath, cachePath());
  if (cachePresent()) {
    assert.equal(status.present, true);
    assert.equal(status.failure, null);
  } else {
    assert.equal(status.present, false);
    assert.equal(status.failure.code, "vanilla-cache-missing");
    assert.match(status.failure.message, /26\.4\.1/);
    assert.match(status.failure.message, new RegExp(cachePath().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("listVanillaBiomes uses the real cache or names a missing cache", async () => {
  const folder = cachePath();
  const result = await listVanillaBiomes(VERSION, folder);
  if (!cachePresent()) {
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "vanilla-cache-missing");
    assert.equal(result.failure.kind, "permanent");
    assert.match(result.failure.message, /26\.4\.1/);
    assert.equal((result.biomes || []).length, 0);
    return;
  }
  assert.equal(result.ok, true);
  const names = result.biomes.map((biome) => biome.name);
  assert.ok(names.includes("minecraft:plains"));
  assert.ok(names.includes("minecraft:windswept_hills"));
  const hills = result.biomes.find((biome) => biome.name === "minecraft:windswept_hills");
  assert.equal(hills.label, "windswept hills");
  assert.equal(hills.source, "vanilla");
});

test("missing cache never returns a fixture biome list as success", async () => {
  const missing = path.join(os.tmpdir(), `worldgen-files-missing-cache-${Date.now()}`);
  const previous = process.env.WORLDGEN_FILES_VANILLA_CACHE;
  process.env.WORLDGEN_FILES_VANILLA_CACHE = missing;
  try {
    const status = await getVanillaCacheStatus(VERSION);
    assert.equal(status.present, false);
    assert.equal(status.failure.code, "vanilla-cache-missing");
    const listed = await listVanillaBiomes(VERSION, expectedVanillaCachePath(VERSION));
    assert.equal(listed.ok, false);
    assert.equal(listed.failure.code, "vanilla-cache-missing");
    assert.equal((listed.biomes || []).some((biome) => biome.name === "workshop:steep_hills"), false);
  } finally {
    if (previous == null) delete process.env.WORLDGEN_FILES_VANILLA_CACHE;
    else process.env.WORLDGEN_FILES_VANILLA_CACHE = previous;
  }
});

test("readVanillaBiome returns a whole-place windswept hills card from real cache", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const card = await readVanillaBiome(VERSION, "minecraft:windswept_hills", cachePath());
  assert.equal(card.ok, true);
  assert.equal(card.name, "minecraft:windswept_hills");
  const text = JSON.stringify(card.wholePlace).toLowerCase();
  for (const word of ["hill", "color", "surface", "feature", "geometry"]) {
    assert.match(text, new RegExp(word));
  }
  const paths = card.files.map((file) => file.path);
  assert.ok(paths.some((file) => file.includes("worldgen/biome/windswept_hills.json")));
  assert.ok(paths.some((file) => file.includes("density_function") || file.includes("noise")));
});

test("readVanillaBiome works on the custom complete-hill-pack fixture", async () => {
  const card = await readVanillaBiome(VERSION, "workshop:steep_hills", COMPLETE);
  assert.equal(card.ok, true);
  assert.equal(card.minecraftVersion, VERSION);
  assert.equal(card.packFolder, COMPLETE);
  assert.ok(card.files.some((file) => file.path.endsWith("biome/steep_hills.json")));
  assert.ok(card.files.some((file) => file.kind === "density_function" || file.kind === "noise_settings"));
});

test("explainBiomePack labels hills or geometry, surface, and features", async () => {
  const explained = await explainBiomePack(VERSION, COMPLETE, "workshop:steep_hills");
  assert.equal(explained.loadable, true);
  const roles = new Set(explained.files.map((file) => file.role));
  assert.ok(roles.has("hills") || roles.has("geometry"));
  assert.ok(roles.has("surface"));
  assert.ok(roles.has("features"));
  assert.ok(explained.files.every((file) => typeof file.explanation === "string" && file.explanation.length > 0));
  assert.equal(typeof explained.packContentHash, "string");
});

test("explainBiomePack with no biome name still explains a one-biome pack", async () => {
  const explained = await explainBiomePack(VERSION, COMPLETE);
  assert.equal(explained.biomeName, "workshop:steep_hills");
  assert.ok(explained.files.length > 0);
});

test("explainBiomePack on a multi-biome pack with no name returns the biome list", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "worldgen-files-multi-"));
  await fs.cp(COMPLETE, temp, { recursive: true });
  const second = path.join(temp, "data/workshop/worldgen/biome/low_hills.json");
  await fs.copyFile(path.join(temp, "data/workshop/worldgen/biome/steep_hills.json"), second);
  const explained = await explainBiomePack(VERSION, temp);
  const names = (explained.biomes || []).map((biome) => biome.name);
  assert.ok(names.includes("workshop:steep_hills"));
  assert.ok(names.includes("workshop:low_hills"));
  if (explained.ok === false) {
    assert.equal(explained.failure.code, "biome-name-required");
  } else {
    assert.ok(explained.files.length > 0);
  }
  await fs.rm(temp, { recursive: true, force: true });
});

test("inspectPack on complete-hill-pack is complete, fixture-sourced, and hash-stable", async () => {
  const first = await inspectPack(VERSION, COMPLETE);
  const second = await inspectPack(VERSION, COMPLETE);
  assert.equal(first.ok, true);
  assert.equal(first.loadable, true);
  assert.equal(first.completeForGenerator, true);
  assert.equal(first.completeForSession, true);
  assert.equal(first.completeForLaunch, true);
  assert.equal(first.generationSource, "fixture-pack");
  assert.equal(first.biomeName, "workshop:steep_hills");
  assert.ok(first.files.some((file) => file.path === "pack.mcmeta"));
  assert.equal(typeof first.packContentHash, "string");
  assert.equal(first.packContentHash, second.packContentHash);
  assert.equal(first.hillsChangeGeneration, true);
  assert.equal(first.suggestedWorldDatapackName, "workshop-steep_hills");
});

test("inspectPack reports unloadable, write-incomplete, and version-mismatch fixtures", async () => {
  const unloadable = await inspectPack(VERSION, UNLOADABLE);
  assert.equal(unloadable.loadable, false);
  assert.ok((unloadable.missingReferences || []).includes("workshop:missing_hill_feature"));
  assert.ok((unloadable.files || []).length > 0);

  const incomplete = await inspectPack(VERSION, INCOMPLETE);
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.failure.code, "write-incomplete");
  assert.match(incomplete.failure.message, /write-incomplete/);
  assert.equal(incomplete.packFolder, INCOMPLETE);

  const mismatch = await inspectPack(VERSION, MISMATCH);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.failure.code, "version-mismatch");
});

test("missing pack folder and path escape return named permanent failures", async () => {
  const missing = path.join(os.tmpdir(), `worldgen-files-missing-pack-${Date.now()}`);
  const listed = await inspectPack(VERSION, missing);
  assert.equal(listed.failure.code, "pack-folder-missing");
  assert.match(listed.failure.message, new RegExp(missing.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  const escaped = await readPackFile(VERSION, COMPLETE, "../secret.json");
  assert.equal(escaped.ok, false);
  assert.equal(escaped.failure.code, "path-outside-pack");
  assert.equal(escaped.failure.path, "../secret.json");
});

test("vanilla generation source and cache inspection follow the token rules", async (t) => {
  const status = await getVanillaCacheStatus(VERSION);
  assert.equal(status.cachePath, cachePath());

  const source = await getVanillaGenerationSource(VERSION);
  if (source.ok) {
    assert.equal(source.packFolder, "vanilla:26.4.1");
    assert.equal(source.generationSource, "vanilla-datapack");
    const inspected = await inspectPack(VERSION, "vanilla:26.4.1");
    assert.equal(inspected.ok, true);
    assert.equal(inspected.generationSource, "vanilla-datapack");
  } else {
    assert.equal(source.failure.code, "vanilla-generation-source-missing");
  }

  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const cacheInspect = await inspectPack(VERSION, cachePath());
  assert.equal(cacheInspect.ok, false);
  assert.equal(cacheInspect.failure.code, "not-a-datapack");
  assert.match(cacheInspect.failure.message, /not a generation/);
});

test("concurrent inspections of one completed fixture both succeed", async () => {
  const [first, second] = await Promise.all([
    inspectPack(VERSION, COMPLETE),
    inspectPack(VERSION, COMPLETE),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.packContentHash, second.packContentHash);
});

test("byte-identical snapshot copy keeps hash, file list, and loadable flag", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "worldgen-files-snapshot-"));
  await fs.cp(COMPLETE, temp, { recursive: true });
  const original = await inspectPack(VERSION, COMPLETE);
  const copy = await inspectPack(VERSION, temp, { sourceHint: "experiment-snapshot" });
  assert.equal(copy.packContentHash, original.packContentHash);
  assert.deepEqual(
    copy.files.map((file) => file.path),
    original.files.map((file) => file.path),
  );
  assert.equal(copy.loadable, original.loadable);
  assert.equal(copy.generationSource, "experiment-snapshot");
  await fs.rm(temp, { recursive: true, force: true });
});

test("headless list, read, explain, inspect, and read-file need no browser", async () => {
  const listed = await listVanillaBiomes(VERSION, COMPLETE);
  assert.equal(listed.ok, true);
  const card = await readVanillaBiome(VERSION, "workshop:steep_hills", COMPLETE);
  assert.equal(card.ok, true);
  const explained = await explainBiomePack(VERSION, COMPLETE);
  assert.equal(explained.loadable, true);
  const inspected = await inspectPack(VERSION, COMPLETE);
  assert.equal(inspected.ok, true);
  const file = await readPackFile(
    VERSION,
    COMPLETE,
    "data/workshop/worldgen/density_function/steep_hills.json",
  );
  assert.equal(file.ok, true);
  assert.equal(file.role, "geometry");
  assert.match(file.contents, /minecraft:add/);
});

test("events carry sequence numbers starting at 1", async () => {
  await listVanillaBiomes(VERSION, COMPLETE);
  const events = getWorldgenFilesEvents();
  assert.ok(events.length >= 1);
  assert.equal(events[0].sequence, 1);
  const gap = detectEventGap(events);
  assert.equal(gap.gap, false);
});

test("self-contained custom pack inspect does not require the vanilla cache", async () => {
  const previous = process.env.WORLDGEN_FILES_VANILLA_CACHE;
  process.env.WORLDGEN_FILES_VANILLA_CACHE = path.join(os.tmpdir(), `no-cache-${Date.now()}`);
  try {
    const inspected = await inspectPack(VERSION, COMPLETE);
    assert.equal(inspected.completeForGenerator, true);
    assert.equal(inspected.loadable, true);
  } finally {
    if (previous == null) delete process.env.WORLDGEN_FILES_VANILLA_CACHE;
    else process.env.WORLDGEN_FILES_VANILLA_CACHE = previous;
  }
});
