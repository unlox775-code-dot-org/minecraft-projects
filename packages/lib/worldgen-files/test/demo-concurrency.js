import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  beginPackWrite,
  explainBiomePack,
  expectedVanillaCachePath,
  inspectPack,
  listVanillaBiomes,
  readPackFile,
  readVanillaBiome,
  writeBiomePack,
} from "../index.js";
import {
  runSandboxCleanup,
  sandboxPackFolder,
  simulateTransientIoBusy,
  clearSimulatedTransientIoBusy,
  vanillaCacheLooksPresent,
} from "../src/runtime.js";

const VERSION = "26.4.1";
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPLETE = path.join(PACKAGE_ROOT, "fixtures", "complete-hill-pack");
const HILL_IDEA = "hills a bit steeper and closer than vanilla hills, grass on top.";
const LATER_IDEA = "hills a bit taller than vanilla hills, grass on top.";

function cachePath() {
  return expectedVanillaCachePath(VERSION);
}

function cachePresent() {
  return vanillaCacheLooksPresent(cachePath());
}

async function tempDest(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function runNode(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: PACKAGE_ROOT,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr, child }));
    if (options.onSpawn) options.onSpawn(child);
  });
}

test("two overlapping writes both complete and the later idea wins", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-overlap-");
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
    biomeIdea: LATER_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.ok, true, one.failure?.message);
  assert.equal(two.ok, true, two.failure?.message);
  assert.equal(two.waitedBecause.length > 0, true);
  const mcmeta = await fs.readFile(path.join(dest, "pack.mcmeta"), "utf8");
  assert.match(mcmeta, /taller/);
  const inspected = await inspectPack(VERSION, dest);
  assert.equal(inspected.packContentHash, two.packContentHash);
  await fs.rm(dest, { recursive: true, force: true });
});

test("concurrent inspections of one completed fixture both succeed", async () => {
  const [first, second] = await Promise.all([inspectPack(VERSION, COMPLETE), inspectPack(VERSION, COMPLETE)]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.packContentHash, second.packContentHash);
});

test("inspection during a write waits and then sees the completed pack", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-read-during-write-");
  const write = writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  const inspected = inspectPack(VERSION, dest);
  const listed = listVanillaBiomes(VERSION, dest);
  const [writeResult, inspectResult, listResult] = await Promise.all([write, inspected, listed]);
  assert.equal(writeResult.ok, true, writeResult.failure?.message);
  assert.equal(inspectResult.ok, true, inspectResult.failure?.message);
  assert.equal(inspectResult.waitedForWrite, true);
  assert.equal(inspectResult.packContentHash, writeResult.packContentHash);
  assert.equal(listResult.ok, true, listResult.failure?.message);
  await fs.rm(dest, { recursive: true, force: true });
});

test("inspection returns write-wait-timeout after 30 seconds if the write has not finished", async () => {
  const dest = await tempDest("worldgen-files-wait-timeout-");
  await fs.writeFile(path.join(dest, "pack.mcmeta"), "{}\n");
  const lock = beginPackWrite(dest);
  const started = Date.now();
  const inspected = await inspectPack(VERSION, dest);
  const elapsed = Date.now() - started;
  lock.finish();
  assert.equal(inspected.ok, false);
  assert.equal(inspected.failure.kind, "transient");
  assert.equal(inspected.failure.code, "write-wait-timeout");
  assert.equal(inspected.failure.packFolder, dest);
  assert.ok(elapsed >= 29_000, `waited ${elapsed}ms`);
  await fs.rm(dest, { recursive: true, force: true });
});

test("interrupted write reports write-incomplete and the next call recovers", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-interrupt-");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { writeBiomePack } from ${JSON.stringify(path.join(PACKAGE_ROOT, "index.js"))};
       await writeBiomePack({
         minecraftVersion: "26.4.1",
         packFolder: ${JSON.stringify(dest)},
         biomeIdea: ${JSON.stringify(HILL_IDEA)},
         biomeName: "steep_hills",
         baseBiome: "minecraft:windswept_hills",
       });`,
    ],
    {
      cwd: PACKAGE_ROOT,
      env: { ...process.env, WORLDGEN_FILES_WRITE_PAUSE_MS: "8000" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const marker = path.join(dest, ".worldgen-files-write-incomplete");
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    try {
      await fs.access(marker);
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  await fs.access(marker);
  child.kill("SIGKILL");
  await new Promise((resolve) => child.on("close", resolve));
  const incomplete = await inspectPack(VERSION, dest);
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.failure.code, "write-incomplete");
  assert.ok(Array.isArray(incomplete.filesLanded));
  assert.ok(Array.isArray(incomplete.filesMissing));
  assert.match(incomplete.failure.message, /Files that landed/);
  const recovered = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(recovered.ok, true, recovered.failure?.message);
  const after = await inspectPack(VERSION, dest);
  assert.equal(after.ok, true, after.failure?.message);
  await fs.rm(dest, { recursive: true, force: true });
});

test("sandbox cleanup during a write yields and does not delete a caller-chosen destination", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-caller-dest-");
  await fs.writeFile(path.join(dest, "keep-me.txt"), "caller destination stays\n");
  const sandbox = sandboxPackFolder();
  await fs.mkdir(sandbox, { recursive: true });
  const write = writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: sandbox,
    biomeIdea: HILL_IDEA,
    biomeName: "sandbox_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  const cleanup = runSandboxCleanup({ destinationFolder: dest });
  const listed = listVanillaBiomes(VERSION, cachePath());
  const [writeResult, cleanupResult, listResult] = await Promise.all([write, cleanup, listed]);
  assert.equal(writeResult.ok, true, writeResult.failure?.message);
  assert.equal(cleanupResult.ok, true);
  assert.equal(cleanupResult.deletedCallerDestination, false);
  assert.equal(listResult.ok, true, listResult.failure?.message);
  await fs.access(path.join(dest, "keep-me.txt"));
  await fs.access(path.join(sandbox, "pack.mcmeta"));
  await fs.rm(dest, { recursive: true, force: true });
});

test("two inspections of complete-hill-pack share a hash and a rewrite returns a new hash", async (t) => {
  const first = await inspectPack(VERSION, COMPLETE);
  const second = await inspectPack(VERSION, COMPLETE);
  assert.equal(first.packContentHash, second.packContentHash);
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const dest = await tempDest("worldgen-files-rewrite-hash-");
  const written = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: HILL_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(written.ok, true, written.failure?.message);
  const rewritten = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder: dest,
    biomeIdea: LATER_IDEA,
    biomeName: "steep_hills",
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(rewritten.ok, true, rewritten.failure?.message);
  assert.notEqual(rewritten.packContentHash, written.packContentHash);
  const again = await inspectPack(VERSION, dest);
  const twice = await inspectPack(VERSION, dest);
  assert.equal(again.packContentHash, rewritten.packContentHash);
  assert.equal(twice.packContentHash, rewritten.packContentHash);
  await fs.rm(dest, { recursive: true, force: true });
});

test("write into the vanilla cache fails with destination-read-only", async (t) => {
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
});

test("transient io-busy retries with backoff and then succeeds", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  simulateTransientIoBusy(60);
  try {
    const listed = await listVanillaBiomes(VERSION, cachePath());
    assert.equal(listed.ok, true, listed.failure?.message);
  } finally {
    clearSimulatedTransientIoBusy();
  }
});

test("demo-agent prints list, read, write, explain, inspect, and read-file without a browser", async (t) => {
  if (!cachePresent()) {
    t.skip(`setup skip: vanilla cache missing at ${cachePath()}`);
    return;
  }
  const listed = await runNode([
    "isolation-demo/demo-agent.js",
    "list",
    "--version",
    VERSION,
    "--pack",
    cachePath(),
  ]);
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /minecraft:windswept_hills/);

  const read = await runNode([
    "isolation-demo/demo-agent.js",
    "read",
    "--version",
    VERSION,
    "--pack",
    cachePath(),
    "--biome",
    "minecraft:windswept_hills",
  ]);
  assert.equal(read.code, 0, read.stderr);
  assert.match(read.stdout, /wholePlace/);
  assert.match(read.stdout, /geometry/);

  const dest = await tempDest("worldgen-files-agent-");
  const written = await runNode([
    "isolation-demo/demo-agent.js",
    "write",
    "--version",
    VERSION,
    "--pack",
    dest,
    "--idea",
    HILL_IDEA,
    "--base",
    "minecraft:windswept_hills",
  ]);
  assert.equal(written.code, 0, written.stderr);
  assert.match(written.stdout, /guessNotes/);
  const writeJson = JSON.parse(written.stdout);
  const biome = writeJson.result.biomeName;

  const explained = await runNode([
    "isolation-demo/demo-agent.js",
    "explain",
    "--version",
    VERSION,
    "--pack",
    dest,
    "--biome",
    biome,
  ]);
  assert.equal(explained.code, 0, explained.stderr);
  assert.match(explained.stdout, /loadable/);

  const inspected = await runNode([
    "isolation-demo/demo-agent.js",
    "inspect",
    "--version",
    VERSION,
    "--pack",
    COMPLETE,
  ]);
  assert.equal(inspected.code, 0, inspected.stderr);
  assert.match(inspected.stdout, /packContentHash/);

  const file = await runNode([
    "isolation-demo/demo-agent.js",
    "read-file",
    "--version",
    VERSION,
    "--pack",
    COMPLETE,
    "--path",
    "data/workshop/worldgen/density_function/steep_hills.json",
  ]);
  assert.equal(file.code, 0, file.stderr);
  assert.match(file.stdout, /geometry/);

  const cache = await runNode(["isolation-demo/demo-agent.js", "cache-status", "--version", VERSION]);
  assert.equal(cache.code, 0, cache.stderr);
  assert.match(cache.stdout, /cachePath/);

  const source = await runNode(["isolation-demo/demo-agent.js", "vanilla-source", "--version", VERSION]);
  assert.equal(source.code, 0, source.stderr);
  await fs.rm(dest, { recursive: true, force: true });
});

test("demo server serves Workbench, Diagnostics, and the REAL banner", async (t) => {
  const port = 18766;
  const child = spawn(process.execPath, ["isolation-demo/server.js"], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, WORLDGEN_FILES_DEMO_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  const started = Date.now();
  while (!stdout.includes("http://127.0.0.1:") && Date.now() - started < 10_000) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  t.after(() => child.kill("SIGTERM"));
  assert.match(stdout, /http:\/\/127\.0\.0\.1:/);
  const page = await fetch(`http://127.0.0.1:${port}/`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /Workbench/);
  assert.match(html, /Diagnostics/);
  assert.match(html, /REAL READ-ONLY/);
  assert.match(html, /Inspect pack/);
  assert.match(html, /Clear sandbox/);
  const defaults = await fetch(`http://127.0.0.1:${port}/api/defaults`).then((res) => res.json());
  assert.equal(defaults.minecraftVersion, VERSION);
  if (cachePresent()) {
    assert.equal(defaults.cache.present, true);
    const listed = await fetch(`http://127.0.0.1:${port}/api/list`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ minecraftVersion: VERSION, packFolder: defaults.packFolder }),
    }).then((res) => res.json());
    assert.equal(listed.ok, true);
    assert.ok(listed.biomes.some((biome) => biome.name === "minecraft:windswept_hills"));
    const card = await fetch(`http://127.0.0.1:${port}/api/read`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        minecraftVersion: VERSION,
        packFolder: defaults.packFolder,
        biomeName: "minecraft:windswept_hills",
      }),
    }).then((res) => res.json());
    assert.equal(card.ok, true);
    assert.ok(card.files.some((file) => file.kind === "density_function" || file.path.includes("density_function")));
  } else {
    assert.equal(defaults.cache.failure.code, "vanilla-cache-missing");
  }
});

test("headless library calls still succeed with no demo", async () => {
  const listed = await listVanillaBiomes(VERSION, COMPLETE);
  const card = await readVanillaBiome(VERSION, "workshop:steep_hills", COMPLETE);
  const explained = await explainBiomePack(VERSION, COMPLETE);
  const inspected = await inspectPack(VERSION, COMPLETE);
  const file = await readPackFile(VERSION, COMPLETE, "data/workshop/worldgen/density_function/steep_hills.json");
  assert.equal(listed.ok, true);
  assert.equal(card.ok, true);
  assert.equal(explained.loadable, true);
  assert.equal(inspected.ok, true);
  assert.equal(file.ok, true);
});
