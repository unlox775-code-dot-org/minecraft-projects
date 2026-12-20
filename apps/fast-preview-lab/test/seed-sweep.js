import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REGION,
  defaultCachePath,
  fixturePackPath,
  getRuntimeStatus,
} from "../../../packages/lib/chunk-sampler/index.js";
import { simulateMissingSweepSequence } from "../../../packages/lib/chunk-sampler/src/generate.js";
import { inspectPack } from "../../../packages/lib/worldgen-files/index.js";
import {
  enableStoreFaults,
  getExperiment,
  openTempStore,
} from "../../../packages/datastore/experiment-store/index.js";
import { armGeneratorFailSeed, clearGeneratorFailSeeds } from "../../../packages/lib/chunk-sampler/src/minecraft-generator.js";
import {
  cancelSweep,
  defaultSeedList,
  exportPreviewPng,
  generateAndPreview,
  previewStatus,
  refreshSweep,
  resetIdeaBench,
  resetPreviewState,
  resetSweepState,
  saveBlockVolume,
  saveExperiment,
  selectSweepSeed,
  sweepSeeds,
  sweepStatus,
  waitForSweep,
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
  const cachePath = await tempDir("fpl-sweep-cache-");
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

function resetAll() {
  resetSweepState();
  resetPreviewState();
  resetIdeaBench();
  clearGeneratorFailSeeds();
}

test("Seed Sweep is reachable from the app shell and defaults to eight sequential seeds", async () => {
  await withServer(async ({ url }) => {
    const html = await (await fetch(url)).text();
    assert.match(html, /data-screen="seed-sweep"/);
    assert.match(html, /<h1>Seed Sweep<\/h1>/);
    assert.match(html, /id="sweep-start"/);
    assert.match(html, /id="sweep-cancel"/);
    assert.match(html, /id="sweep-previous"/);
    assert.match(html, /id="sweep-next"/);
    assert.match(html, /id="sweep-filmstrip"/);
    assert.match(html, /id="sweep-table-body"/);
    assert.match(html, /id="sweep-canvas"/);
    assert.match(html, /id="sweep-export-png"/);
    assert.match(html, /generated from pack/);
    assert.doesNotMatch(html, /data-screen="seed-sweep"[^>]*is-later/);
    assert.match(html, /Open in Minecraft Lab/);
    const defaults = await json(`${url}/api/defaults`);
    assert.equal(defaults.body.previewSeed, "42");
    assert.equal(defaults.body.sweepSeedCount, 8);
    assert.deepEqual(defaultSeedList("42"), ["42", "43", "44", "45", "46", "47", "48", "49"]);
    assert.deepEqual(defaultSeedList(BIG_SEED).slice(0, 2), [BIG_SEED, "9007199254740994"]);
    const sweepJs = await fs.readFile(path.join(APP_ROOT, "src", "sweep.js"), "utf8");
    assert.match(sweepJs, /packageSweepSeeds/);
    assert.match(sweepJs, /yieldToFounderWork/);
    assert.doesNotMatch(sweepJs, /generateBlockVolume/);
  });
});

test("unloadable pack is refused before sweep and names the pack folder", async () => {
  resetAll();
  const inspected = await inspectPack(VERSION, UNLOADABLE);
  assert.equal(inspected.loadable, false);
  const refused = await sweepSeeds({
    minecraftVersion: VERSION,
    packFolder: UNLOADABLE,
    seedList: defaultSeedList("42"),
    region: DEFAULT_REGION,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.seedsGenerated, false);
  assert.equal(refused.packFolder || refused.failure?.packFolder, UNLOADABLE);
  assert.match(`${refused.failure?.message || refused.reason}`, /unloadable|missing/i);
  assert.equal(sweepStatus().sweepId, null);
});

test("sweeping eight seeds shows every row with sequence 1..8 and finished or failed status", { timeout: 420_000 }, async () => {
  resetAll();
  const cachePath = await readyGenerationCache();
  const packFolder = fixturePackPath();
  try {
    const accepted = await sweepSeeds({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      startSeed: "42",
      region: DEFAULT_REGION,
    });
    assert.equal(accepted.ok, true, accepted.failure?.message || accepted.reason);
    assert.ok(accepted.sweepId);
    assert.deepEqual(
      accepted.seeds.map((row) => row.sequenceNumber),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    assert.deepEqual(
      accepted.seeds.map((row) => row.seed),
      ["42", "43", "44", "45", "46", "47", "48", "49"],
    );
    assert.equal(accepted.seeds.every((row) => typeof row.seed === "string"), true);

    const mid = sweepStatus();
    assert.equal(mid.seeds.length, 8);
    assert.ok(mid.seeds.every((row) => ["queued", "running", "finished", "failed"].includes(row.status)));

    const done = await waitForSweep({ timeoutMs: 360_000 });
    assert.equal(done.complete, true, JSON.stringify(done.missingSequenceNumbers || done.failure));
    assert.equal(done.seeds.length, 8);
    for (const row of done.seeds) {
      assert.equal(typeof row.seed, "string");
      assert.ok(row.sequenceNumber >= 1 && row.sequenceNumber <= 8);
      assert.equal(row.status, "finished", `${row.seed} ${row.status}`);
    }
    const finished = done.seeds.find((row) => row.status === "finished");
    assert.ok(finished, "at least one seed should finish");
    const selected = await selectSweepSeed({ seed: finished.seed });
    assert.equal(selected.ok, true, selected.failure?.message);
    assert.equal(selected.seed, finished.seed);
    assert.equal(previewStatus().volume.seed, finished.seed);
    assert.equal(selected.usedBulkGrid, true);

    const pngDir = await tempDir("fpl-sweep-png-");
    const pngPath = path.join(pngDir, "sweep.png");
    const exported = await exportPreviewPng({ pngPath, seedSweep: true });
    assert.equal(exported.ok, true, exported.failure?.message);
    const bytes = await fs.readFile(pngPath);
    assert.equal(bytes[0], 137);
    assert.equal(bytes[1], 80);
    assert.equal(bytes[2], 78);
    assert.equal(bytes[3], 71);
    await fs.rm(pngDir, { recursive: true, force: true });
  } finally {
    await fs.rm(cachePath, { recursive: true, force: true });
  }
});

test("a forced seed failure names pack seed and region, other seeds keep going, withheld result stays a gap", { timeout: 420_000 }, async () => {
  resetAll();
  const cachePath = await readyGenerationCache();
  const packFolder = fixturePackPath();
  try {
    armGeneratorFailSeed("43");
    const accepted = await sweepSeeds({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seedList: ["42", "43", "44", "45", "46", "47", "48", "49"],
      region: DEFAULT_REGION,
    });
    assert.equal(accepted.ok, true, accepted.failure?.message || accepted.reason);
    const done = await waitForSweep({ timeoutMs: 360_000 });
    clearGeneratorFailSeeds();
    const failed = done.seeds.find((row) => row.seed === "43");
    assert.equal(failed.status, "failed");
    assert.match(failed.failure.failure.message, /43/);
    assert.match(failed.failure.failure.message, new RegExp(packFolder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(failed.failure.seed || failed.failure.failure.seed, "43");
    assert.ok(done.seeds.filter((row) => row.seed !== "43").every((row) => row.status === "finished"));

    const dropped = simulateMissingSweepSequence(accepted.sweepId, 2);
    assert.equal(dropped, true);
    const gapped = await refreshSweep();
    assert.equal(gapped.complete, false);
    assert.ok(gapped.missingSequenceNumbers.includes(2));
    const missingRow = gapped.seeds.find((row) => row.sequenceNumber === 2);
    assert.equal(missingRow.status, "missing");
    assert.equal(gapped.seeds.length, 8);
  } finally {
    clearGeneratorFailSeeds();
    await fs.rm(cachePath, { recursive: true, force: true });
  }
});

test("cancel stops remaining queued seeds, keeps finished seeds, and names an unknown cancel id", { timeout: 420_000 }, async () => {
  resetAll();
  const cachePath = await readyGenerationCache();
  const packFolder = fixturePackPath();
  try {
    const accepted = await sweepSeeds({
      minecraftVersion: VERSION,
      cachePath,
      packFolder,
      seedList: ["42", "43", "44", "45", "46", "47", "48", "49"],
      region: DEFAULT_REGION,
    });
    assert.equal(accepted.ok, true, accepted.failure?.message || accepted.reason);
    const started = Date.now();
    let sawFinished = false;
    while (Date.now() - started < 180_000) {
      const status = await refreshSweep();
      if (status.seeds.some((row) => row.status === "finished")) {
        sawFinished = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.equal(sawFinished, true, "expected at least one finished seed before cancel");
    const cancelled = await cancelSweep({ sweepId: accepted.sweepId });
    assert.equal(cancelled.ok, true, cancelled.failure?.message || cancelled.reason);
    const after = await refreshSweep();
    assert.ok(after.seeds.some((row) => row.status === "finished"));
    assert.ok(after.seeds.some((row) => row.status === "cancelled"));
    assert.equal(after.seeds.length, 8);
    const finishedSeed = after.seeds.find((row) => row.status === "finished");
    const selected = await selectSweepSeed({ seed: finishedSeed.seed });
    assert.equal(selected.ok, true, selected.failure?.message);

    const unknown = await cancelSweep({ sweepId: "no-such-sweep" });
    assert.equal(unknown.ok, false);
    assert.match(`${unknown.failure.code} ${unknown.failure.message}`, /unknown/i);
    assert.match(unknown.failure.message, /no-such-sweep/);
  } finally {
    await fs.rm(cachePath, { recursive: true, force: true });
  }
});

test("saved Experiment sweep declares seeds, saves finished and failed records, missing stays missing", { timeout: 420_000 }, async () => {
  resetAll();
  const cachePath = await readyGenerationCache();
  const packFolder = await tempDir("fpl-sweep-save-pack-");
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
      idempotencyKey: "sweep-save-exp",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);

    armGeneratorFailSeed("43");
    const accepted = await sweepSeeds({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: fixturePackPath(),
      seedList: ["42", "43", "44"],
      region: DEFAULT_REGION,
      experimentId: saved.experimentId,
      storePath: store.storePath,
    });
    assert.equal(accepted.ok, true, accepted.failure?.message || accepted.reason);
    const declared = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(declared.ok, true, declared.failure?.message);
    assert.ok((declared.seedTable || []).some((row) => String(row.seed) === "42"));
    const done = await waitForSweep({ timeoutMs: 360_000 });
    clearGeneratorFailSeeds();
    assert.equal(done.seeds.find((row) => row.seed === "43").status, "failed");

    const record = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    const table = record.seedTable || [];
    const finished = table.find((row) => String(row.seed) === "42");
    const failed = table.find((row) => String(row.seed) === "43");
    const other = table.find((row) => String(row.seed) === "44");
    assert.equal(finished?.status, "finished");
    assert.ok(finished.volumeId);
    assert.equal(failed?.status, "failed");
    assert.match(String(failed.failureReason || ""), /43/);
    assert.equal(other?.status, "finished");

    const dropped = simulateMissingSweepSequence(accepted.sweepId, 1);
    assert.equal(dropped, true);
    const gapped = await refreshSweep();
    assert.ok(gapped.missingSequenceNumbers.includes(1));
    const afterGap = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    const kept = (afterGap.seedTable || []).find((row) => String(row.seed) === "42");
    assert.equal(kept.status, "finished");
  } finally {
    clearGeneratorFailSeeds();
    await closeStore(store);
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("unsaved pack keeps every seed row visible, then Save declares and stores finished or failed seeds", { timeout: 420_000 }, async () => {
  resetAll();
  const cachePath = await readyGenerationCache();
  const packFolder = await tempDir("fpl-sweep-unsaved-pack-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
    });
    assert.equal(written.ok, true, written.failure?.message);
    const accepted = await sweepSeeds({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: fixturePackPath(),
      seedList: ["42", "43"],
      region: DEFAULT_REGION,
      storePath: store.storePath,
    });
    assert.equal(accepted.ok, true, accepted.failure?.message || accepted.reason);
    const done = await waitForSweep({ timeoutMs: 360_000 });
    assert.equal(done.seeds.length, 2);
    assert.ok(done.seeds.every((row) => row.status === "finished"), JSON.stringify(done.seeds));
    assert.equal(sweepStatus().experimentId, null);

    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "sweep-unsaved-then-save",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);
    assert.equal(saved.sweepPersisted, true);
    const record = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    const table = record.seedTable || [];
    assert.equal(table.length >= 2, true);
    for (const seed of ["42", "43"]) {
      const row = table.find((item) => String(item.seed) === seed);
      assert.ok(row, JSON.stringify(table));
      assert.ok(["finished", "failed", "missing"].includes(row.status));
      assert.equal(row.status, "finished");
      assert.ok(row.volumeId);
    }
  } finally {
    await closeStore(store);
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("Generate during a sweep is queued, and a save during a sweep stays queued until kept", { timeout: 420_000 }, async () => {
  resetAll();
  const cachePath = await readyGenerationCache();
  const packFolder = await tempDir("fpl-sweep-queue-pack-");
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
      idempotencyKey: "sweep-queue-exp",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);

    const accepted = await sweepSeeds({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: fixturePackPath(),
      seedList: ["42", "43", "44", "45"],
      region: DEFAULT_REGION,
      experimentId: saved.experimentId,
      storePath: store.storePath,
    });
    assert.equal(accepted.ok, true, accepted.failure?.message || accepted.reason);

    const generated = generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: fixturePackPath(),
      seed: "50",
      region: DEFAULT_REGION,
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    const previewMid = previewStatus();
    assert.ok(
      previewMid.generateQueueDepth >= 1 ||
        previewMid.generateState === "running" ||
        previewMid.generateState === "queued" ||
        previewMid.lastGenerate?.queued === true,
    );

    const started = Date.now();
    let finishedSeed = null;
    while (Date.now() - started < 180_000) {
      const status = await refreshSweep();
      finishedSeed = status.seeds.find((row) => row.status === "finished");
      if (finishedSeed) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.ok(finishedSeed, "expected a finished seed before save-during-sweep");

    await enableStoreFaults(store.storePath, { transientDisk: true, transientCode: "disk-busy" });
    const pending = saveBlockVolume({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seed: finishedSeed.seed,
      fromSweep: true,
      idempotencyKey: `save-during-sweep-${finishedSeed.seed}`,
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const midSave = sweepStatus();
    assert.equal(midSave.lastSave?.saved, false);
    await enableStoreFaults(store.storePath, {});
    const kept = await pending;
    if (kept.ok === false && /conflict|already has a saved volume/i.test(`${kept.failure?.code} ${kept.failure?.message}`)) {
      const record = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
      const row = (record.seedTable || []).find((item) => String(item.seed) === finishedSeed.seed);
      assert.equal(row.status, "finished");
    } else {
      assert.equal(kept.ok, true, kept.failure?.message);
      assert.equal(kept.saved, true);
      assert.ok(kept.volumeId);
    }

    const generatedResult = await generated;
    assert.equal(generatedResult.ok, true, generatedResult.failure?.message || generatedResult.reason);
    assert.equal(generatedResult.queued, true);
    await waitForSweep({ timeoutMs: 360_000 });
  } finally {
    await enableStoreFaults(store.storePath, {}).catch(() => {});
    await closeStore(store);
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});
