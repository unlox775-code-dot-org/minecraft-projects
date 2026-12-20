import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inspectPack } from "../../../lib/worldgen-files/index.js";
import {
  fixturePackFolder,
  getExperiment,
  getPackSnapshotFile,
  listExperiments,
  listWriteHistory,
  openTempStore,
  productionStorePath,
  saveExperiment,
  saveSessionPointer,
  updateNotes,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPLETE = fixturePackFolder("complete-hill-pack");
const UNLOADABLE = fixturePackFolder("unloadable-missing-feature");
const INCOMPLETE = fixturePackFolder("write-incomplete");
const IDEA = "hills a bit steeper and closer than vanilla hills, grass on top";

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

async function workingPack(fixture = COMPLETE) {
  const dest = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-pack-"));
  await copyDir(fixture, dest);
  return dest;
}

async function productionSnapshot() {
  const storePath = productionStorePath();
  try {
    const names = await fs.readdir(storePath);
    return { exists: true, names: names.sort() };
  } catch (error) {
    if (error.code === "ENOENT") return { exists: false, names: [] };
    throw error;
  }
}

function runNode(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      cwd: PACKAGE_ROOT,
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
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(stderr || stdout || `exit ${code}`));
      else resolve(stdout);
    });
  });
}

test("save and reload after closing the store returns the same idea, notes, pack files, and snapshot path", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-hill-1",
    minecraftVersion: "26.4.1",
    biomeName: "workshop:steep_hills",
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  assert.ok(saved.experimentId);
  assert.equal(saved.sequenceNumber, 1);
  assert.ok(saved.savedPackFiles.includes("pack.mcmeta"));
  assert.equal(saved.packSnapshotPath, path.join(temp.storePath, "experiments", saved.experimentId, "pack"));

  const script = `
    import { getExperiment } from ${JSON.stringify(path.join(PACKAGE_ROOT, "index.js"))};
    const result = await getExperiment({ storePath: ${JSON.stringify(temp.storePath)}, experimentId: ${JSON.stringify(saved.experimentId)} });
    process.stdout.write(JSON.stringify(result));
  `;
  const reopened = JSON.parse(await runNode(script));
  assert.equal(reopened.ok, true);
  assert.equal(reopened.idea, IDEA);
  assert.equal(reopened.notes, "first try");
  assert.deepEqual(reopened.savedPackFiles, saved.savedPackFiles);
  assert.equal(reopened.packSnapshotPath, saved.packSnapshotPath);
  assert.equal(reopened.seedTable.length, 0);
  assert.equal(reopened.volumeIds.length, 0);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("listExperiments returns newest first, filters by idea substring, and empty store is success", async () => {
  const temp = await openTempStore();
  const empty = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.experiments, []);

  const pack = await workingPack();
  const first = await saveExperiment({
    storePath: temp.storePath,
    idea: "wide valleys under quiet hills",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "save-a",
    minecraftVersion: "26.4.1",
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "save-b",
    minecraftVersion: "26.4.1",
  });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);

  const all = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(all.ok, true);
  assert.equal(all.experiments.length, 2);
  assert.equal(all.experiments[0].experimentId, second.experimentId);
  assert.equal(all.experiments[0].seedStatusSummary, "no seeds declared");

  const filtered = await listExperiments({ storePath: temp.storePath, filter: "hills" });
  assert.equal(filtered.experiments.length, 2);
  const onlySteep = await listExperiments({ storePath: temp.storePath, filter: "steeper" });
  assert.equal(onlySteep.experiments.length, 1);
  assert.equal(onlySteep.experiments[0].experimentId, second.experimentId);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("idempotent retry returns the same experiment id and does not create a second experiment", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const input = {
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-hill-retry",
    minecraftVersion: "26.4.1",
  };
  const first = await saveExperiment(input);
  const second = await saveExperiment(input);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.experimentId, first.experimentId);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.experiments.length, 1);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("same idempotency key with a different idea or pack folder is a conflict and leaves the original unchanged", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const other = await workingPack();
  const first = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-conflict",
    minecraftVersion: "26.4.1",
  });
  const conflictIdea = await saveExperiment({
    storePath: temp.storePath,
    idea: "a different idea",
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-conflict",
    minecraftVersion: "26.4.1",
  });
  assert.equal(conflictIdea.ok, false);
  assert.equal(conflictIdea.failure.class, "permanent");
  assert.equal(conflictIdea.failure.code, "idempotency-conflict");

  const conflictPack = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: other,
    notes: "first try",
    idempotencyKey: "save-conflict",
    minecraftVersion: "26.4.1",
  });
  assert.equal(conflictPack.failure.code, "idempotency-conflict");

  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: first.experimentId });
  assert.equal(loaded.idea, IDEA);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.experiments.length, 1);
  await fs.rm(pack, { recursive: true, force: true });
  await fs.rm(other, { recursive: true, force: true });
  await temp.close();
});

test("editing the original working pack after save does not change the snapshot", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-immutable",
    minecraftVersion: "26.4.1",
  });
  const before = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "data/workshop/worldgen/biome/steep_hills.json",
  });
  const biomePath = path.join(pack, "data/workshop/worldgen/biome/steep_hills.json");
  await fs.writeFile(biomePath, `${JSON.stringify({ edited: true })}\n`);
  const after = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "data/workshop/worldgen/biome/steep_hills.json",
  });
  assert.equal(after.contents, before.contents);
  const snapshotBiome = await fs.readFile(
    path.join(saved.packSnapshotPath, "data/workshop/worldgen/biome/steep_hills.json"),
    "utf8",
  );
  assert.equal(snapshotBiome, before.contents);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("after reopen packSnapshotPath is a readable data pack and a missing id is experiment-not-found", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-launch",
    minecraftVersion: "26.4.1",
  });
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  const inspected = await inspectPack("26.4.1", loaded.packSnapshotPath, { sourceHint: "experiment-snapshot" });
  assert.equal(inspected.ok, true, inspected.failure?.message);
  assert.equal(inspected.writeState, "complete");
  await fs.access(path.join(loaded.packSnapshotPath, "pack.mcmeta"));

  const missing = await getExperiment({ storePath: temp.storePath, experimentId: "exp_missing" });
  assert.equal(missing.ok, false);
  assert.equal(missing.failure.code, "experiment-not-found");
  assert.equal(missing.failure.experimentId, "exp_missing");
  assert.equal(missing.experimentId, undefined);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a complete unloadable pack is saved with loadable false and named missing references", async () => {
  const temp = await openTempStore();
  const pack = await workingPack(UNLOADABLE);
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: "unloadable hills",
    packSnapshotFolder: pack,
    notes: "missing feature",
    idempotencyKey: "save-unloadable",
    minecraftVersion: "26.4.1",
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  assert.equal(saved.loadable, false);
  assert.ok(saved.missingReferences.includes("workshop:missing_hill_feature"));
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.loadable, false);
  assert.ok(loaded.missingReferences.includes("workshop:missing_hill_feature"));
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a write-incomplete pack is held and retried and is never marked as a finished snapshot", async () => {
  const temp = await openTempStore();
  const pack = await workingPack(INCOMPLETE);
  let settled = false;
  const pending = saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "still writing",
    idempotencyKey: "save-incomplete",
    minecraftVersion: "26.4.1",
  }).then((result) => {
    settled = true;
    return result;
  });

  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(settled, false);
  const during = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(during.ok, true);
  assert.equal(during.experiments.length, 0);

  await copyDir(COMPLETE, pack);
  await fs.rm(path.join(pack, ".worldgen-files-write-incomplete"), { force: true });
  const saved = await pending;
  assert.equal(saved.ok, true, saved.failure?.message);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.experiments.length, 1);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("two session pointer outcomes for one session both remain oldest first", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "save-pointers",
    minecraftVersion: "26.4.1",
  });
  const ready = await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_live_1",
      seed: "42",
      worldPath: "/worlds/hills-42",
      mode: "client",
      outcome: "world-ready",
    },
    idempotencyKey: `minecraft-lab:${saved.experimentId}:sess_live_1:world-ready`,
  });
  const stopped = await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_live_1",
      seed: "42",
      worldPath: "/worlds/hills-42",
      mode: "client",
      outcome: "stopped",
    },
    idempotencyKey: `minecraft-lab:${saved.experimentId}:sess_live_1:stopped`,
  });
  assert.equal(ready.ok, true, ready.failure?.message);
  assert.equal(stopped.ok, true, stopped.failure?.message);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.sessionPointers.length, 2);
  assert.equal(loaded.sessionPointers[0].outcome, "world-ready");
  assert.equal(loaded.sessionPointers[1].outcome, "stopped");
  assert.equal(loaded.sessionPointers[0].pointerId, ready.pointerId);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("updateNotes replaces notes and leaves the idea and pack snapshot unchanged", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-notes",
    minecraftVersion: "26.4.1",
  });
  const before = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "pack.mcmeta",
  });
  const updated = await updateNotes({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    notes: "seed 42 looks closest; valleys still too wide",
    idempotencyKey: "notes-1",
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.notes, "seed 42 looks closest; valleys still too wide");
  const retry = await updateNotes({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    notes: "seed 42 looks closest; valleys still too wide",
    idempotencyKey: "notes-1",
  });
  assert.equal(retry.sequenceNumber, updated.sequenceNumber);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.notes, "seed 42 looks closest; valleys still too wide");
  assert.equal(loaded.idea, IDEA);
  const after = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "pack.mcmeta",
  });
  assert.equal(after.contents, before.contents);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("write history shows sequence numbers starting at 1 and increasing by one", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "save-history",
    minecraftVersion: "26.4.1",
  });
  await updateNotes({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    notes: "later notes",
    idempotencyKey: "notes-history",
  });
  await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_live_1",
      seed: "42",
      worldPath: "/worlds/hills-42",
      mode: "server",
      outcome: "stopped",
    },
    idempotencyKey: "pointer-history",
  });
  const history = await listWriteHistory({ storePath: temp.storePath });
  assert.equal(history.ok, true);
  const writes = history.entries.filter((entry) => !entry.gap);
  assert.deepEqual(
    writes.map((entry) => entry.sequenceNumber),
    [1, 2, 3],
  );
  assert.deepEqual(
    writes.map((entry) => entry.operation),
    ["saveExperiment", "updateNotes", "saveSessionPointer"],
  );
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a seed larger than Number.MAX_SAFE_INTEGER survives as a decimal string", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "save-seed",
    minecraftVersion: "26.4.1",
  });
  const seed = "9223372036854775807";
  assert.ok(BigInt(seed) > BigInt(Number.MAX_SAFE_INTEGER));
  const pointer = await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_big",
      seed,
      worldPath: "/worlds/hills-big",
      mode: "client",
      outcome: "stopped",
    },
    idempotencyKey: "pointer-big-seed",
  });
  assert.equal(pointer.ok, true, pointer.failure?.message);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.sessionPointers[0].seed, seed);
  assert.equal(typeof loaded.sessionPointers[0].seed, "string");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("writes to a temporary store path do not change the production store", async () => {
  const before = await productionSnapshot();
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "save-isolation",
    minecraftVersion: "26.4.1",
  });
  assert.equal(saved.ok, true);
  const after = await productionSnapshot();
  assert.deepEqual(after, before);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("named permanent failures cover missing pack, missing experiment, missing pack file, and path escape", async () => {
  const temp = await openTempStore();
  const missingPack = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: path.join(os.tmpdir(), `missing-pack-${Date.now()}`),
    notes: "",
    idempotencyKey: "save-missing-pack",
    minecraftVersion: "26.4.1",
  });
  assert.equal(missingPack.ok, false);
  assert.equal(missingPack.failure.class, "permanent");
  assert.equal(missingPack.failure.code, "pack-snapshot-missing");
  assert.match(missingPack.failure.message, /Idea:/);

  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "save-for-failures",
    minecraftVersion: "26.4.1",
  });
  const missingExperiment = await getExperiment({ storePath: temp.storePath, experimentId: "exp_never" });
  assert.equal(missingExperiment.failure.code, "experiment-not-found");
  assert.equal(missingExperiment.failure.experimentId, "exp_never");

  const missingFile = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "data/workshop/worldgen/biome/nope.json",
  });
  assert.equal(missingFile.failure.code, "pack-file-not-found");
  assert.equal(missingFile.failure.experimentId, saved.experimentId);

  const escaped = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "../experiment.json",
  });
  assert.equal(escaped.failure.code, "path-outside-snapshot");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("overlapping saves of different experiments are both kept", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const [first, second] = await Promise.all([
    saveExperiment({
      storePath: temp.storePath,
      idea: "overlap one hills",
      packSnapshotFolder: pack,
      notes: "",
      idempotencyKey: "overlap-1",
      minecraftVersion: "26.4.1",
    }),
    saveExperiment({
      storePath: temp.storePath,
      idea: "overlap two hills",
      packSnapshotFolder: pack,
      notes: "",
      idempotencyKey: "overlap-2",
      minecraftVersion: "26.4.1",
    }),
  ]);
  assert.equal(first.ok, true, first.failure?.message);
  assert.equal(second.ok, true, second.failure?.message);
  assert.notEqual(first.experimentId, second.experimentId);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.experiments.length, 2);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("README names the operations this work order implements", async () => {
  const readme = await fs.readFile(path.join(PACKAGE_ROOT, "README.md"), "utf8");
  for (const name of [
    "saveExperiment",
    "updateNotes",
    "saveSessionPointer",
    "getExperiment",
    "listExperiments",
    "getPackSnapshotFile",
    "listWriteHistory",
    "openTempStore",
  ]) {
    assert.match(readme, new RegExp(name));
  }
});

test("headless library operations work with no browser", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "headless",
    idempotencyKey: "save-headless",
    minecraftVersion: "26.4.1",
  });
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  const file = await getPackSnapshotFile({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    fileName: "pack.mcmeta",
  });
  const notes = await updateNotes({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    notes: "headless notes",
    idempotencyKey: "notes-headless",
  });
  const pointer = await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_headless",
      seed: "7",
      worldPath: "/worlds/headless",
      mode: "server",
      outcome: "stopped",
    },
    idempotencyKey: "pointer-headless",
  });
  const history = await listWriteHistory({ storePath: temp.storePath });
  assert.equal(saved.ok, true);
  assert.equal(listed.experiments.length, 1);
  assert.equal(loaded.idea, IDEA);
  assert.equal(file.encoding, "utf-8");
  assert.equal(notes.ok, true);
  assert.equal(pointer.ok, true);
  assert.equal(history.entries.filter((entry) => !entry.gap).length, 3);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});
