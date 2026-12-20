import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  defaultCachePath,
  fixturePackPath,
  fixtureVolumePath,
  getRuntimeStatus,
} from "../../../packages/lib/chunk-sampler/index.js";
import {
  enableStoreFaults,
  openTempStore,
  saveSessionPointer,
} from "../../../packages/datastore/experiment-store/index.js";
import { launchDefaults } from "../src/defaults.js";
import {
  declareSeeds,
  experimentsStatus,
  generateAndPreview,
  getBlockVolume,
  getExperiment,
  getPackSnapshotFile,
  listExperiments,
  listVanillaBiomes,
  loadFixturePreview,
  previewStatus,
  readVanillaBiome,
  recoverExperiments,
  reopenExperiment,
  resetExperimentsState,
  resetIdeaBench,
  resetPreviewState,
  resetSweepState,
  saveBlockVolume,
  saveExperiment,
  startWatchExperiments,
  sweepStatus,
  updateNotes,
  watchExperiments,
  writeBiomePack,
} from "../src/operations.js";
import { startServer } from "../src/server.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "26.4.1";
const HILL_IDEA = "hills a bit steeper and closer than vanilla hills, grass on top.";
const SECOND_IDEA = "hills a bit closer than vanilla hills, grass on top.";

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

async function copyDir(source, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else await fs.copyFile(from, to);
  }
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
  const cachePath = await tempDir("fpl-exp-cache-");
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
  assert.equal(ready.status, "ready", `generation cache is not ready: ${ready.status}`);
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
  resetExperimentsState();
  resetSweepState();
  resetPreviewState();
  resetIdeaBench();
}

function parseAgentJson(output) {
  const start = output.indexOf("{");
  if (start === -1) {
    throw new Error(`Agent output did not contain JSON:\n${output}`);
  }
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < output.length; i += 1) {
    const ch = output[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(output.slice(start, i + 1));
    }
  }
  throw new Error(`Agent output did not contain a complete JSON object:\n${output}`);
}

function runAgent(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(`make -s -C ${APP_ROOT} agent ARGS=${JSON.stringify(args)}`, {
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("exit", (code) => resolve({ code, stdout, stderr, output: `${stdout}\n${stderr}` }));
    child.on("error", reject);
  });
}

function waitForLine(child, pattern, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${pattern}. Output:\n${output}`));
    }, timeoutMs);
    const onData = (chunk) => {
      output += chunk.toString("utf8");
      if (pattern.test(output)) {
        clearTimeout(timer);
        child.stdout.off("data", onData);
        child.stderr.off("data", onData);
        resolve(output);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Process exited ${code} before matching ${pattern}. Output:\n${output}`));
    });
  });
}

async function saveHillExperiment(storePath, packFolder, idea = HILL_IDEA, key = "save-hill") {
  const written = await writeBiomePack({
    minecraftVersion: VERSION,
    packFolder,
    biomeIdea: idea,
    baseBiome: "minecraft:windswept_hills",
  });
  assert.equal(written.ok, true, written.failure?.message);
  const saved = await saveExperiment({
    storePath,
    idea,
    packSnapshotFolder: packFolder,
    notes: "first notes",
    idempotencyKey: key,
    minecraftVersion: VERSION,
    biomeName: written.biomeName,
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  return { written, saved };
}

async function saveFixtureVolume(storePath, experimentId) {
  resetPreviewState();
  const drawn = await loadFixturePreview({ volumePath: fixtureVolumePath() });
  assert.equal(drawn.ok, true, drawn.failure?.message);
  const saved = await saveBlockVolume({
    storePath,
    experimentId,
    seed: "42",
    idempotencyKey: `vol-${experimentId}-42`,
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  assert.ok(saved.volumeId);
  return saved;
}

test("Experiments is reachable from the app shell and lists from the real store", async () => {
  await withServer(async ({ url }) => {
    const html = await (await fetch(url)).text();
    assert.match(html, /data-screen="experiments"/);
    assert.match(html, /<h1>Experiments<\/h1>/);
    assert.match(html, /Which ideas have I actually saved/);
    assert.match(html, /id="experiments-refresh"/);
    assert.match(html, /id="experiments-reopen"/);
    assert.match(html, /id="experiments-update-notes"/);
    assert.match(html, /id="experiments-filter"/);
    assert.doesNotMatch(html, /data-screen="experiments"[^>]*is-later/);
    assert.match(html, /Open in Minecraft Lab/);
    const defaults = await json(`${url}/api/defaults`);
    assert.ok(defaults.body.sampleStorePath);
    assert.notEqual(defaults.body.sampleStorePath, defaults.body.storePath);
  });
});

test("empty store lists no Experiments and does not invent fixtures", async () => {
  resetAll();
  const store = await openTempStore();
  try {
    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.ok, true, listed.failure?.message);
    assert.deepEqual(listed.experiments, []);
    assert.equal(listed.sample, false);
    const missing = await getExperiment({ storePath: store.storePath, experimentId: "exp_missing" });
    assert.equal(missing.ok, false);
    assert.equal(missing.failure.code, "experiment-not-found");
    assert.match(missing.failure.message, /exp_missing/);
    assert.match(missing.failure.message, new RegExp(store.storePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    await closeStore(store);
  }
});

test("unreadable store path is a named failure, not a fake empty list", async () => {
  resetAll();
  const storeFile = path.join(await tempDir("fpl-exp-bad-store-"), "not-a-directory");
  await fs.writeFile(storeFile, "nope");
  try {
    const listed = await listExperiments({ storePath: storeFile });
    assert.equal(listed.ok, false);
    assert.equal(Array.isArray(listed.experiments), false);
    assert.match(`${listed.failure.code} ${listed.failure.message}`, /unreadable|store/i);
  } finally {
    await fs.rm(path.dirname(storeFile), { recursive: true, force: true });
  }
});

test("saved ideas list with idea text, save time, seed summary, and filter", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-list-");
  const store = await openTempStore();
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "list-hill");
    await declareSeeds({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seedList: ["42", "43", "44", "45", "46", "47", "48", "49"],
      idempotencyKey: "declare-eight",
    });
    await saveFixtureVolume(store.storePath, saved.experimentId);
    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.ok, true, listed.failure?.message);
    assert.equal(listed.experiments.length, 1);
    assert.equal(listed.experiments[0].idea, HILL_IDEA);
    assert.ok(listed.experiments[0].savedAt);
    assert.match(listed.experiments[0].seedStatusSummary, /1 of 8 seeds finished/);
    const filtered = await listExperiments({ storePath: store.storePath, filter: "steeper" });
    assert.equal(filtered.experiments.length, 1);
    const missed = await listExperiments({ storePath: store.storePath, filter: "desert temple" });
    assert.equal(missed.experiments.length, 0);
    const opened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(opened.ok, true, opened.failure?.message);
    assert.equal(opened.idea, HILL_IDEA);
    assert.ok((opened.packFiles || opened.savedPackFiles || []).length > 0);
    assert.equal(opened.notes, "first notes");
    assert.equal((opened.seedTable || []).length, 8);
    assert.equal(opened.seedTable.find((row) => row.seed === "42").status, "finished");
    assert.equal(opened.seedTable.find((row) => row.seed === "43").status, "missing");
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("opening a record shows session-history pointers already on the store", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-pointer-");
  const store = await openTempStore();
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "pointer-hill");
    const pointer = await saveSessionPointer({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      idempotencyKey: "pointer-1",
      sessionPointer: {
        sessionId: "session-1",
        seed: "42",
        worldPath: "/tmp/session-world",
        mode: "client",
        outcome: "spectator",
      },
    });
    assert.equal(pointer.ok, true, pointer.failure?.message);
    const opened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal((opened.sessionPointers || []).length, 1);
    assert.equal(opened.sessionPointers[0].seed, "42");
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("getPackSnapshotFile returns copied snapshot contents after the working folder changes", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-snap-");
  const store = await openTempStore();
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "snap-hill");
    const before = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      fileName: "pack.mcmeta",
    });
    assert.equal(before.ok, true, before.failure?.message);
    await fs.writeFile(path.join(packFolder, "pack.mcmeta"), '{"pack":{"description":"edited working folder"}}\n');
    const after = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      fileName: "pack.mcmeta",
    });
    assert.equal(after.contents, before.contents);
    const escaped = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      fileName: "../secret.txt",
    });
    assert.equal(escaped.ok, false);
    assert.equal(escaped.failure.code, "path-outside-snapshot");
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("update notes replaces notes and leaves the idea and pack snapshot unchanged", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-notes-");
  const store = await openTempStore();
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "notes-hill");
    const snapshot = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      fileName: "pack.mcmeta",
    });
    const updated = await updateNotes({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      notes: "seed 42 looks closest",
      idempotencyKey: "notes-1",
    });
    assert.equal(updated.ok, true, updated.failure?.message);
    assert.equal(updated.notes, "seed 42 looks closest");
    const opened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(opened.notes, "seed 42 looks closest");
    assert.equal(opened.idea, HILL_IDEA);
    const snapshotAgain = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      fileName: "pack.mcmeta",
    });
    assert.equal(snapshotAgain.contents, snapshot.contents);
    const missing = await updateNotes({
      storePath: store.storePath,
      experimentId: "exp_missing_notes",
      notes: "nope",
      idempotencyKey: "notes-missing",
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.failure.code, "experiment-not-found");
    assert.match(missing.failure.message, /exp_missing_notes/);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("reopen draws the stored volume without regenerating, then Generate still regenerates", { timeout: 240_000 }, async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-reopen-");
  const store = await openTempStore();
  const cachePath = await readyGenerationCache();
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "reopen-hill");
    await declareSeeds({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seedList: ["42", "43"],
      idempotencyKey: "reopen-declare",
    });
    const volume = await saveFixtureVolume(store.storePath, saved.experimentId);
    resetPreviewState();
    resetSweepState();
    resetIdeaBench();
    const reopened = await reopenExperiment({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      minecraftVersion: VERSION,
      seed: "42",
    });
    assert.equal(reopened.ok, true, reopened.failure?.message);
    assert.equal(reopened.reopened, true);
    assert.equal(reopened.regenerated, false);
    assert.equal(reopened.packSnapshotPath, saved.packSnapshotPath);
    assert.equal(reopened.preview?.ok, true, reopened.preview?.failure?.message);
    assert.equal(reopened.preview.reopened, true);
    assert.equal(previewStatus().reopened, true);
    assert.equal(previewStatus().regenerated, false);
    assert.equal(previewStatus().lastGenerate, null);
    assert.match(previewStatus().header, /reopened from store/);
    assert.equal(sweepStatus().reopened, true);
    assert.equal(sweepStatus().seeds.find((row) => row.seed === "43").status, "missing");
    const located = await getBlockVolume({ storePath: store.storePath, volumeId: volume.volumeId });
    assert.equal(located.ok, true, located.failure?.message);
    assert.equal(located.regenerated, false);
    assert.equal(located.jdkRequired, false);
    assert.ok(located.volumeLocation);
    const missingVolume = await getBlockVolume({ storePath: store.storePath, volumeId: "vol_missing" });
    assert.equal(missingVolume.ok, false);
    assert.equal(missingVolume.failure.code, "volume-not-found");

    const generated = await generateAndPreview({
      minecraftVersion: VERSION,
      cachePath,
      packFolder: fixturePackPath(),
      seed: "42",
    });
    assert.equal(generated.ok, true, generated.failure?.message);
    assert.equal(generated.regenerated, true);
    assert.equal(previewStatus().regenerated, true);
    assert.equal(previewStatus().reopened, false);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
    await fs.rm(cachePath, { recursive: true, force: true });
  }
});

test("kill the app process and reopen the Experiment from the real store", { timeout: 60_000 }, async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-kill-");
  const store = await openTempStore();
  const childEnv = {
    ...process.env,
    PORT: "0",
    FAST_PREVIEW_LAB_NO_OPEN: "1",
  };
  let child = spawn("node", ["src/server.js"], {
    cwd: APP_ROOT,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "kill-hill");
    await saveFixtureVolume(store.storePath, saved.experimentId);
    const first = await waitForLine(child, /Open http:\/\/127\.0\.0\.1:\d+/);
    const url = first.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
    const listed = await json(`${url}/api/list-experiments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ storePath: store.storePath }),
    });
    assert.equal(listed.body.experiments.some((row) => row.experimentId === saved.experimentId), true);
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));

    child = spawn("node", ["src/server.js"], {
      cwd: APP_ROOT,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const second = await waitForLine(child, /Open http:\/\/127\.0\.0\.1:\d+/);
    const url2 = second.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
    const recovered = await json(`${url2}/api/recover-experiments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ storePath: store.storePath, experimentId: saved.experimentId }),
    });
    assert.equal(recovered.body.listed.experiments.some((row) => row.experimentId === saved.experimentId), true);
    assert.equal(recovered.body.opened.experimentId, saved.experimentId);
    const reopened = await json(`${url2}/api/reopen-experiment`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ storePath: store.storePath, experimentId: saved.experimentId, minecraftVersion: VERSION }),
    });
    assert.equal(reopened.body.ok, true, reopened.body.failure?.message);
    assert.equal(reopened.body.regenerated, false);
    assert.equal(reopened.body.preview?.ok, true, reopened.body.preview?.failure?.message);
  } finally {
    child.kill("SIGTERM");
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("watchExperiments delivers saved, seed, volume, and notes events and shows a sequence gap", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-watch-");
  const store = await openTempStore();
  try {
    await startWatchExperiments({ storePath: store.storePath, lastSeenSequenceNumber: 0 });
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "watch-hill");
    await declareSeeds({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seedList: ["42"],
      idempotencyKey: "watch-declare",
    });
    await saveFixtureVolume(store.storePath, saved.experimentId);
    await updateNotes({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      notes: "watched notes",
      idempotencyKey: "watch-notes",
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const watched = await watchExperiments({ storePath: store.storePath, lastSeenSequenceNumber: 0 });
    const events = watched.events || experimentsStatus().events;
    const kinds = new Set(events.map((event) => event.event));
    assert.equal(kinds.has("experiment-saved"), true, JSON.stringify(events));
    assert.equal(kinds.has("seeds-declared") || kinds.has("volume-saved"), true, JSON.stringify(events));
    assert.equal(kinds.has("volume-saved"), true, JSON.stringify(events));
    assert.equal(kinds.has("notes-updated"), true, JSON.stringify(events));
    assert.ok(events.some((event) => event.sequenceNumber === 1 || event.sequenceNumber > 0));

    await enableStoreFaults(store.storePath, { sequenceGap: true });
    await updateNotes({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      notes: "after gap",
      idempotencyKey: "watch-gap",
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const afterGap = experimentsStatus();
    assert.ok(afterGap.eventGap, JSON.stringify(afterGap.events));
    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.experiments.length, 1);
    assert.equal(listed.experiments[0].experimentId, saved.experimentId);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("listExperiments and getExperiment recover after a missed watch event", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-missed-");
  const store = await openTempStore();
  try {
    await enableStoreFaults(store.storePath, { dropWatchSubscriber: true });
    const watched = await startWatchExperiments({ storePath: store.storePath, lastSeenSequenceNumber: 0 });
    assert.equal(watched.dropped, true);
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "missed-hill");
    const recovered = await recoverExperiments({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      lastSeenSequenceNumber: 0,
    });
    assert.equal(recovered.listed.experiments.some((row) => row.experimentId === saved.experimentId), true);
    assert.equal(recovered.opened.idea, HILL_IDEA);
  } finally {
    await enableStoreFaults(store.storePath, { dropWatchSubscriber: false });
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("changing the idea after save creates a second Experiment and keeps the first snapshot", async () => {
  resetAll();
  const packFolder = await tempDir("fpl-exp-second-");
  const store = await openTempStore();
  try {
    const first = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "first-save");
    const firstFile = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: first.saved.experimentId,
      fileName: "pack.mcmeta",
    });
    const second = await saveHillExperiment(store.storePath, packFolder, SECOND_IDEA, "second-save");
    assert.notEqual(second.saved.experimentId, first.saved.experimentId);
    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.experiments.length, 2);
    const firstAgain = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: first.saved.experimentId,
      fileName: "pack.mcmeta",
    });
    assert.equal(firstAgain.contents, firstFile.contents);
    const firstRecord = await getExperiment({ storePath: store.storePath, experimentId: first.saved.experimentId });
    assert.equal(firstRecord.idea, HILL_IDEA);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("a labeled sample store never mixes into the founder list", async () => {
  resetAll();
  const founder = await openTempStore();
  const samplePath = launchDefaults().sampleStorePath;
  const packFolder = await tempDir("fpl-exp-sample-");
  try {
    await fs.mkdir(samplePath, { recursive: true });
    const founderSaved = await saveHillExperiment(founder.storePath, packFolder, HILL_IDEA, "founder-save");
    const sampleSaved = await saveHillExperiment(samplePath, packFolder, "sample hills only", "sample-save");
    const founderList = await listExperiments({ storePath: founder.storePath });
    assert.equal(founderList.experiments.some((row) => row.experimentId === founderSaved.saved.experimentId), true);
    assert.equal(founderList.experiments.some((row) => row.idea === "sample hills only"), false);
    const sampleList = await listExperiments({ storePath: samplePath, sample: true });
    assert.equal(sampleList.sample, true);
    assert.equal(sampleList.sampleBanner, "SAMPLE");
    assert.equal(sampleList.experiments.some((row) => row.experimentId === sampleSaved.saved.experimentId), true);
    assert.equal(sampleList.experiments.some((row) => row.experimentId === founderSaved.saved.experimentId), false);
  } finally {
    await closeStore(founder);
    await fs.rm(packFolder, { recursive: true, force: true });
    await fs.rm(samplePath, { recursive: true, force: true }).catch(() => {});
    await fs.rm(samplePath, { recursive: true, force: true });
  }
});

test("agent path lists biomes, reads a card, and prints named failures with no browser", async () => {
  const listed = await runAgent("list-biomes");
  assert.equal(listed.code, 0, listed.output);
  const biomes = parseAgentJson(listed.stdout);
  assert.equal(biomes.ok, true, biomes.failure?.message);
  assert.ok(biomes.biomes.some((biome) => biome.name === "minecraft:plains"));

  const card = await runAgent("read-biome --biome minecraft:windswept_hills");
  assert.equal(card.code, 0, card.output);
  const cardResult = parseAgentJson(card.stdout);
  assert.equal(cardResult.ok, true, cardResult.failure?.message);

  const failed = await runAgent("preview --pack /no/such/pack --seed 42 --png /tmp/fpl-missing.png");
  assert.notEqual(failed.code, 0);
  const failure = parseAgentJson(failed.stdout);
  assert.equal(failure.ok, false);
  assert.ok(failure.failure?.code || failure.generated?.failure?.code);
});

test("agent loop proposes, generates, exports a PNG, sweeps, saves, lists, and reads a volume", { timeout: 420_000 }, async () => {
  resetAll();
  const ideaPack = await tempDir("fpl-exp-agent-idea-");
  const packFolder = await tempDir("fpl-exp-agent-pack-");
  await copyDir(fixturePackPath(), packFolder);
  const store = await openTempStore();
  const cachePath = await readyGenerationCache();
  const pngDir = await tempDir("fpl-exp-png-");
  const pngPath = path.join(pngDir, "agent-preview.png");
  try {
    const loop = await runAgent(
      `loop --idea "${HILL_IDEA}" --pack ${ideaPack} --seed 42 --png ${pngPath} --cache ${cachePath} --store ${store.storePath}`,
    );
    const loopResult = parseAgentJson(loop.stdout);
    assert.ok(loopResult.proposed || loopResult.step === "proposeBiomePack" || loopResult.generated, loop.output);
    if (loopResult.ok === true) {
      assert.ok(loopResult.pngPath);
      await fs.access(loopResult.pngPath);
    } else {
      assert.ok(loopResult.failure?.code || loopResult.failure?.message, loop.output);
    }

    const preview = await runAgent(`preview --pack ${packFolder} --seed 42 --png ${pngPath} --cache ${cachePath}`);
    assert.equal(preview.code, 0, preview.output);
    const previewResult = parseAgentJson(preview.stdout);
    assert.equal(previewResult.ok, true, previewResult.failure?.message);
    assert.ok(previewResult.pngPath);
    await fs.access(previewResult.pngPath);

    const saved = await runAgent(`save --idea "${HILL_IDEA}" --pack ${packFolder} --store ${store.storePath} --notes agent`);
    assert.equal(saved.code, 0, saved.output);
    const savedResult = parseAgentJson(saved.stdout);
    assert.equal(savedResult.ok, true, savedResult.failure?.message);

    const sweep = await runAgent(
      `sweep --pack ${packFolder} --seeds 42,43 --cache ${cachePath} --store ${store.storePath} --id ${savedResult.experimentId} --wait`,
    );
    assert.equal(sweep.code, 0, sweep.output);
    const sweepResult = parseAgentJson(sweep.stdout);
    assert.equal(sweepResult.ok, true, sweepResult.failure?.message);

    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.experiments.some((row) => row.experimentId === savedResult.experimentId), true);
    const opened = await getExperiment({ storePath: store.storePath, experimentId: savedResult.experimentId });
    const volumeId = (opened.seedTable || []).find((row) => row.volumeId)?.volumeId;
    assert.ok(volumeId, JSON.stringify(opened.seedTable));
    const volume = await getBlockVolume({ storePath: store.storePath, volumeId });
    assert.equal(volume.ok, true, volume.failure?.message);
    const biomes = await listVanillaBiomes(VERSION, launchDefaults().packFolder);
    assert.equal(biomes.ok, true, biomes.failure?.message);
  } finally {
    await closeStore(store);
    await fs.rm(ideaPack, { recursive: true, force: true });
    await fs.rm(packFolder, { recursive: true, force: true });
    await fs.rm(cachePath, { recursive: true, force: true });
    await fs.rm(pngDir, { recursive: true, force: true });
  }
});
