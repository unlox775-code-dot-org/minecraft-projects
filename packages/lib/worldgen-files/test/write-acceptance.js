import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  explainBiomePack,
  expectedVanillaCachePath,
  getWorldgenFilesEvents,
  inspectPack,
  sandboxPackFolder,
  writeBiomePack,
} from "../index.js";
import { vanillaCacheLooksPresent } from "../src/runtime.js";

const VERSION = "26.4.1";
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UNLOADABLE = path.join(PACKAGE_ROOT, "fixtures", "unloadable-missing-feature");
const HILL_IDEA = "hills a bit steeper and closer than vanilla hills, grass on top.";

function cachePath() {
  return expectedVanillaCachePath(VERSION);
}

function cachePresent() {
  return vanillaCacheLooksPresent(cachePath());
}

async function tempDest(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test("package entry exports writeBiomePack", async () => {
  const api = await import("../index.js");
  assert.equal(typeof api.writeBiomePack, "function");
});

test("writeBiomePack returns a result object and does not throw for bad input", async () => {
  const result = await writeBiomePack(null);
  assert.equal(typeof result, "object");
  assert.equal(result.ok, false);
  assert.equal(result.failure.kind, "permanent");
});

test("hill idea write lands a real 26.4.1 pack with guess notes and hash", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-write-hill-");
  const result = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(result.ok, true, result.failure?.message);
  assert.equal(result.namespace, "workshop");
  assert.equal(typeof result.biomeName, "string");
  assert.match(result.biomeName, /^workshop:/);
  assert.equal(typeof result.packContentHash, "string");
  assert.ok(result.guessNotes.length > 0);
  assert.ok(result.files.some((file) => file.path === "pack.mcmeta"));
  assert.ok(result.files.some((file) => file.path.includes("/worldgen/biome/")));
  const mcmeta = JSON.parse(await fs.readFile(path.join(dest, "pack.mcmeta"), "utf8"));
  assert.deepEqual(mcmeta.pack.min_format, [129, 0]);
  assert.deepEqual(mcmeta.pack.max_format, [129, 0]);
  const biomeFile = path.join(dest, "data/workshop/worldgen/biome", `${result.biomeName.split(":")[1]}.json`);
  await fs.access(biomeFile);

  const explained = await explainBiomePack(VERSION, dest);
  const roles = new Set((explained.files || []).map((file) => file.role));
  assert.ok(roles.has("hills") || roles.has("geometry"));
  assert.ok(roles.has("surface"));
  assert.ok(roles.has("features"));
  assert.equal(explained.loadable, true);

  const inspected = await inspectPack(VERSION, dest);
  assert.equal(inspected.completeForGenerator, true);
  assert.ok(inspected.files.some((file) => file.path === "pack.mcmeta"));
  assert.equal(inspected.packContentHash, result.packContentHash);

  const rewritten = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: `${HILL_IDEA} Keep the stone underneath.`,
    biomeName: result.biomeName,
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(rewritten.ok, true, rewritten.failure?.message);
  assert.notEqual(rewritten.packContentHash, result.packContentHash);
  const first = await inspectPack(VERSION, dest);
  const second = await inspectPack(VERSION, dest);
  assert.equal(first.packContentHash, rewritten.packContentHash);
  assert.equal(second.packContentHash, rewritten.packContentHash);
  await fs.rm(dest, { recursive: true, force: true });
});

test("empty idea fails with idea-empty and writes no pack", async () => {
  const dest = path.join(os.tmpdir(), `worldgen-files-empty-idea-${Date.now()}`);
  const result = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: "   ",
  });
  assert.equal(result.ok, false);
  assert.equal(result.failure.code, "idea-empty");
  assert.equal(result.failure.kind, "permanent");
  await assert.rejects(() => fs.access(path.join(dest, "pack.mcmeta")));
});

test("vanilla cache is rejected as a write destination and stays unchanged", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const folder = cachePath();
  const before = await fs.stat(path.join(folder, "data/minecraft/worldgen/biome/windswept_hills.json"));
  const result = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: folder,
    biomeIdea: HILL_IDEA,
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(result.ok, false);
  assert.equal(result.failure.code, "destination-read-only");
  const after = await fs.stat(path.join(folder, "data/minecraft/worldgen/biome/windswept_hills.json"));
  assert.equal(after.mtimeMs, before.mtimeMs);
  await assert.rejects(() => fs.access(path.join(folder, "pack.mcmeta")));
});

test("missing feature stays named, ok false, and files inspectable", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-missing-feature-");
  await fs.cp(UNLOADABLE, dest, { recursive: true });
  const result = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    namespace: "workshop",
    baseBiome: "workshop:steep_hills",
  });
  assert.equal(result.ok, false);
  assert.ok(
    (result.missingReferences || []).includes("workshop:missing_hill_feature") ||
      result.failure?.code === "missing-feature",
  );
  assert.match(JSON.stringify(result), /missing_hill_feature/);
  const explained = await explainBiomePack(VERSION, dest, "workshop:steep_hills");
  assert.equal(explained.loadable, false);
  const biome = await fs.readFile(path.join(dest, "data/workshop/worldgen/biome/steep_hills.json"), "utf8");
  assert.match(biome, /missing_hill_feature|features/);
  await fs.rm(dest, { recursive: true, force: true });
});

test("omitted biome name is derived; optional namespace is honored", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-derived-name-");
  const derived = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(derived.ok, true, derived.failure?.message);
  assert.equal(derived.namespace, "workshop");
  assert.match(derived.biomeName, /^workshop:/);

  const named = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "ridge_meadow",
    namespace: "meadow",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(named.ok, true, named.failure?.message);
  assert.equal(named.namespace, "meadow");
  assert.equal(named.biomeName, "meadow:ridge_meadow");
  await fs.access(path.join(dest, "data/meadow/worldgen/biome/ridge_meadow.json"));
  await fs.rm(dest, { recursive: true, force: true });
});

test("uninterpreted idea wording stays in uninterpretedPhrases and guess notes", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-uninterpreted-");
  const result = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: `${HILL_IDEA} Paint the sky purple.`,
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(result.ok, true, result.failure?.message);
  assert.ok(result.uninterpretedPhrases.some((phrase) => /purple/i.test(phrase)));
  assert.ok(result.guessNotes.some((note) => /purple/i.test(note) || /could not be applied/i.test(note)));
  await fs.rm(dest, { recursive: true, force: true });
});

test("writes to one folder are queued and the second write waits", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-queue-");
  const first = writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  const second = writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: "hills a bit taller than vanilla hills, grass on top.",
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.ok, true, one.failure?.message);
  assert.equal(two.ok, true, two.failure?.message);
  assert.equal(two.waitedBecause.length > 0, true);
  await fs.rm(dest, { recursive: true, force: true });
});

test("sandbox is a legal write destination", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = sandboxPackFolder();
  await fs.mkdir(dest, { recursive: true });
  const result = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "sandbox_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(result.ok, true, result.failure?.message);
  assert.equal(result.biomeName, "workshop:sandbox_hills");
});

test("write events carry sequence numbers", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-events-");
  await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    baseBiome: "minecraft:windswept_hills",
  });
  const events = getWorldgenFilesEvents();
  const written = events.filter((event) => event.type === "pack-written" || event.type === "pack-write-failed");
  assert.ok(written.length >= 1);
  assert.ok(written.every((event) => Number.isInteger(event.sequence) && event.sequence >= 1));
  await fs.rm(dest, { recursive: true, force: true });
});

test("incomplete write recovery finishes or names write-incomplete", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-recover-");
  const first = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(first.ok, true, first.failure?.message);
  const biomeRel = "data/workshop/worldgen/biome/steep_hills.json";
  const biomeBytes = await fs.readFile(path.join(dest, biomeRel));
  await fs.mkdir(path.join(dest, ".worldgen-files-staging/data/workshop/worldgen/biome"), { recursive: true });
  await fs.writeFile(path.join(dest, ".worldgen-files-staging", biomeRel), biomeBytes);
  await fs.writeFile(
    path.join(dest, ".worldgen-files-write-journal.json"),
    JSON.stringify({ files: [biomeRel, "pack.mcmeta"] }),
  );
  await fs.writeFile(
    path.join(dest, ".worldgen-files-write-incomplete"),
    JSON.stringify({ landed: ["pack.mcmeta"], missing: [biomeRel] }),
  );
  await fs.rm(path.join(dest, biomeRel));
  const recovered = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(recovered.ok, true, recovered.failure?.message);
  await fs.access(path.join(dest, biomeRel));
  await fs.rm(dest, { recursive: true, force: true });
});
