import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  readVolumeFile,
  writeVolumeFile,
} from "../../../lib/chunk-sampler/index.js";
import {
  declareSeeds,
  fixture64BitVolumePath,
  fixturePackFolder,
  fixtureVolumePath,
  getBlockVolume,
  getExperiment,
  listExperiments,
  listWriteHistory,
  openTempStore,
  saveBlockVolume,
  saveExperiment,
  saveSeedFailure,
  scratchWorldFixturePath,
  truncatedVolumePath,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPLETE = fixturePackFolder("complete-hill-pack");
const IDEA = "hills a bit steeper and closer than vanilla hills, grass on top";
const FIXTURE_VOLUME = fixtureVolumePath();
const LOCAL_FIXTURE_VOLUME = path.join(PACKAGE_ROOT, "fixtures/volumes/fixture-default.chunkvol");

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

async function workingPack() {
  const dest = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-pack-"));
  await copyDir(COMPLETE, dest);
  return dest;
}

async function savedExperiment(storePath, key = "save-hill-1") {
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: key,
    minecraftVersion: "26.4.1",
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  return { saved, pack };
}

async function volumeFileForSeed(seed, destDir) {
  const read = await readVolumeFile(FIXTURE_VOLUME);
  assert.equal(read.ok, true, read.failure?.reason || read.reason);
  const volume = {
    ...read.volume,
    seed: String(seed),
    indices: Array.from(read.volume.indices),
  };
  const dest = path.join(destDir, `seed-${seed}.chunkvol`);
  const written = await writeVolumeFile(volume, dest);
  assert.equal(written.ok, true, written.failure?.reason || written.reason);
  return dest;
}

function volumeRecord(volumeFilePath, extras = {}) {
  return {
    region: { originX: 0, originY: 0, originZ: 0, sizeX: 4, sizeY: 6, sizeZ: 4 },
    generationDepth: "blocks",
    volumeFilePath,
    generationTimeMs: 12,
    minecraftVersion: "26.4.1",
    ...extras,
  };
}

test("saveBlockVolume then getBlockVolume returns the same seed, region, and copied bytes", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-roundtrip");
  const working = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-volume-"));
  const source = path.join(working, "working.chunkvol");
  await fs.copyFile(FIXTURE_VOLUME, source);
  const original = await readVolumeFile(source);
  assert.equal(original.ok, true);

  const savedVolume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(source, { packSnapshotPath: saved.packSnapshotPath }),
    idempotencyKey: "vol-42",
  });
  assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  assert.ok(savedVolume.volumeId);
  assert.equal(savedVolume.sequenceNumber, 2);

  await fs.rm(source, { force: true });
  const loaded = await getBlockVolume({ storePath: temp.storePath, volumeId: savedVolume.volumeId });
  assert.equal(loaded.ok, true, loaded.failure?.message);
  assert.equal(loaded.seed, "42");
  assert.deepEqual(loaded.region, original.region);
  assert.equal(loaded.volumeLocation, path.join(temp.storePath, "experiments", saved.experimentId, "volumes", savedVolume.volumeId));
  assert.equal(loaded.contentHash, original.contentHash);
  assert.equal(loaded.formatVersion, 1);

  const reopened = await readVolumeFile(loaded.volumeLocation);
  assert.equal(reopened.ok, true, reopened.failure?.reason || reopened.reason);
  assert.equal(reopened.contentHash, original.contentHash);
  assert.equal(reopened.seed, "42");
  const copiedBytes = await fs.readFile(loaded.volumeLocation);
  const originalBytes = await fs.readFile(FIXTURE_VOLUME);
  assert.equal(copiedBytes.equals(originalBytes), true);

  await fs.rm(working, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("declare eight seeds, save six volumes and one failure, and keep one seed missing", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-missing");
  const declared = await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["1", "2", "3", "4", "5", "6", "7", "8"],
    idempotencyKey: "sweep-8",
  });
  assert.equal(declared.ok, true, declared.failure?.message);
  assert.equal(declared.seedTable.length, 8);
  assert.ok(declared.seedTable.every((row) => row.status === "missing"));

  const working = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-sweep-"));
  for (const seed of ["1", "2", "3", "4", "5", "6"]) {
    const file = await volumeFileForSeed(seed, working);
    const savedVolume = await saveBlockVolume({
      storePath: temp.storePath,
      experimentId: saved.experimentId,
      seed,
      volumeRecord: volumeRecord(file),
      idempotencyKey: `vol-${seed}`,
    });
    assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  }
  const failed = await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "7",
    reason: `pack snapshot ${saved.experimentId}, seed 7, region spawn, generator exited`,
    idempotencyKey: "fail-7",
  });
  assert.equal(failed.ok, true, failed.failure?.message);
  assert.equal(failed.seedRow.status, "failed");
  assert.equal(failed.seedRow.seed, "7");

  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  const finished = loaded.seedTable.filter((row) => row.status === "finished");
  const failedRows = loaded.seedTable.filter((row) => row.status === "failed");
  const missing = loaded.seedTable.filter((row) => row.status === "missing");
  assert.equal(finished.length, 6);
  assert.equal(failedRows.length, 1);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].seed, "8");
  assert.equal(failedRows[0].seed, "7");
  assert.match(failedRows[0].failureReason, /seed 7/);

  await fs.rm(working, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a later declareSeeds keeps saved volumes and failures and leaves leftover seeds visible", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-redeclare");
  await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["1", "2", "3"],
    idempotencyKey: "sweep-first",
  });
  const working = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-redeclare-"));
  const file = await volumeFileForSeed("1", working);
  const volume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "1",
    volumeRecord: volumeRecord(file),
    idempotencyKey: "vol-1",
  });
  assert.equal(volume.ok, true, volume.failure?.message);
  const failed = await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "2",
    reason: `pack snapshot ${saved.experimentId}, seed 2, region spawn, generator exited`,
    idempotencyKey: "fail-2",
  });
  assert.equal(failed.ok, true, failed.failure?.message);

  const later = await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["2", "4", "5"],
    idempotencyKey: "sweep-second",
  });
  assert.equal(later.ok, true, later.failure?.message);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  const bySeed = Object.fromEntries(loaded.seedTable.map((row) => [row.seed, row]));
  assert.equal(bySeed["1"].status, "finished");
  assert.equal(bySeed["1"].volumeId, volume.volumeId);
  assert.equal(bySeed["2"].status, "failed");
  assert.equal(bySeed["3"].status, "missing");
  assert.equal(bySeed["4"].status, "missing");
  assert.equal(bySeed["5"].status, "missing");
  assert.equal(loaded.seedTable.length, 5);

  await fs.rm(working, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("saveBlockVolume for an undeclared preview seed succeeds and adds that seed as finished", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-preview");
  const savedVolume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-preview-42",
  });
  assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable.length, 1);
  assert.equal(loaded.seedTable[0].seed, "42");
  assert.equal(loaded.seedTable[0].status, "finished");
  assert.equal(loaded.seedTable[0].volumeId, savedVolume.volumeId);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a volume file whose seed differs from the seed argument returns seed-mismatch", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-mismatch");
  await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["43"],
    idempotencyKey: "declare-43",
  });
  const mismatch = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "43",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-mismatch",
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.failure.class, "permanent");
  assert.equal(mismatch.failure.code, "seed-mismatch");
  assert.match(mismatch.failure.message, /42/);
  assert.match(mismatch.failure.message, /43/);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable[0].status, "missing");
  assert.equal(loaded.volumeIds.length, 0);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("unreadable, truncated, unknown-format, and scratch-world volumes return named permanent codes", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-invalid");
  await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["42"],
    idempotencyKey: "declare-invalid",
  });

  const missing = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(path.join(os.tmpdir(), `missing-volume-${Date.now()}.chunkvol`)),
    idempotencyKey: "vol-missing-file",
  });
  assert.equal(missing.failure.code, "volume-file-unreadable");

  const truncated = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(truncatedVolumePath()),
    idempotencyKey: "vol-truncated",
  });
  assert.equal(truncated.failure.code, "invalid-volume");

  const unknownDir = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-unknown-"));
  const unknownPath = path.join(unknownDir, "unknown.chunkvol");
  await fs.writeFile(unknownPath, `${JSON.stringify({ formatVersion: 99, seed: "42" })}\n`);
  const unknown = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(unknownPath),
    idempotencyKey: "vol-unknown",
  });
  assert.equal(unknown.failure.code, "invalid-volume");

  const scratch = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(scratchWorldFixturePath()),
    idempotencyKey: "vol-scratch",
  });
  assert.equal(scratch.failure.code, "invalid-volume");

  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable[0].status, "missing");
  assert.equal(loaded.volumeIds.length, 0);

  await fs.rm(unknownDir, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("saving the same finished seed again with a new key keeps the previous volume", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-conflict-volume");
  const first = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-first",
  });
  assert.equal(first.ok, true, first.failure?.message);
  const conflict = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(LOCAL_FIXTURE_VOLUME),
    idempotencyKey: "vol-second",
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.failure.code, "seed-volume-conflict");
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.deepEqual(loaded.volumeIds, [first.volumeId]);
  const volume = await getBlockVolume({ storePath: temp.storePath, volumeId: first.volumeId });
  assert.equal(volume.ok, true);
  assert.equal(volume.seed, "42");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("saving a volume for a previously failed seed returns seed-failure-conflict", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-conflict-failure");
  const failed = await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    reason: `pack snapshot ${saved.experimentId}, seed 42, region spawn, generator exited`,
    idempotencyKey: "fail-42",
  });
  assert.equal(failed.ok, true, failed.failure?.message);
  const conflict = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-after-fail",
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.failure.code, "seed-failure-conflict");
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable[0].status, "failed");
  const history = await listWriteHistory({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.ok(history.entries.some((entry) => entry.operation === "saveSeedFailure"));
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("repeat saveBlockVolume with the same key returns the original volumeId", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-idempotent-volume");
  const working = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-retry-"));
  const source = path.join(working, "working.chunkvol");
  await fs.copyFile(FIXTURE_VOLUME, source);
  const input = {
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(source),
    idempotencyKey: "vol-retry",
  };
  const first = await saveBlockVolume(input);
  await fs.rm(source, { force: true });
  const second = await saveBlockVolume(input);
  assert.equal(first.ok, true, first.failure?.message);
  assert.equal(second.ok, true, second.failure?.message);
  assert.equal(second.volumeId, first.volumeId);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.volumeIds.length, 1);
  await fs.rm(working, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a malformed seed string returns invalid-input", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-bad-seed");
  const declared = await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["42", "not-a-seed"],
    idempotencyKey: "declare-bad",
  });
  const volume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42.5",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-bad-seed",
  });
  const failed = await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: 42,
    reason: "pack snapshot, seed, region",
    idempotencyKey: "fail-bad-seed",
  });
  for (const result of [declared, volume, failed]) {
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "invalid-input");
  }
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a seed larger than Number.MAX_SAFE_INTEGER survives declare, save, fail, get, and getBlockVolume", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-big-seed");
  const big = "9007199254740993";
  const failedSeed = "9223372036854775807";
  assert.ok(BigInt(big) > BigInt(Number.MAX_SAFE_INTEGER));
  const declared = await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: [big, failedSeed],
    idempotencyKey: "sweep-big",
  });
  assert.equal(declared.ok, true, declared.failure?.message);
  assert.equal(declared.seedTable[0].seed, big);
  assert.equal(typeof declared.seedTable[0].seed, "string");

  const savedVolume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: big,
    volumeRecord: volumeRecord(fixture64BitVolumePath()),
    idempotencyKey: "vol-big",
  });
  assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  const failed = await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: failedSeed,
    reason: `pack snapshot ${saved.experimentId}, seed ${failedSeed}, region spawn, generator exited`,
    idempotencyKey: "fail-big",
  });
  assert.equal(failed.ok, true, failed.failure?.message);
  assert.equal(failed.seedRow.seed, failedSeed);

  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable[0].seed, big);
  assert.equal(loaded.seedTable[1].seed, failedSeed);
  const volume = await getBlockVolume({ storePath: temp.storePath, volumeId: savedVolume.volumeId });
  assert.equal(volume.seed, big);
  assert.equal(typeof volume.seed, "string");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a real fixture volume file saves and reloads through this store", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-cross-package");
  const source = await readVolumeFile(FIXTURE_VOLUME);
  assert.equal(source.ok, true, source.failure?.reason || source.reason);
  const savedVolume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: source.seed,
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-cross",
  });
  assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  const loaded = await getBlockVolume({ storePath: temp.storePath, volumeId: savedVolume.volumeId });
  assert.equal(loaded.ok, true, loaded.failure?.message);
  const reopened = await readVolumeFile(loaded.volumeLocation);
  assert.equal(reopened.ok, true);
  assert.equal(reopened.contentHash, source.contentHash);
  assert.equal(reopened.seed, source.seed);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("listExperiments shows six of eight seeds finished", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-summary");
  await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["1", "2", "3", "4", "5", "6", "7", "8"],
    idempotencyKey: "sweep-summary",
  });
  const working = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-summary-"));
  for (const seed of ["1", "2", "3", "4", "5", "6"]) {
    const file = await volumeFileForSeed(seed, working);
    const savedVolume = await saveBlockVolume({
      storePath: temp.storePath,
      experimentId: saved.experimentId,
      seed,
      volumeRecord: volumeRecord(file),
      idempotencyKey: `summary-vol-${seed}`,
    });
    assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  }
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.ok, true);
  assert.equal(listed.experiments[0].seedStatusSummary, "6 of 8 seeds finished");
  await fs.rm(working, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("volume and seed writes against an unknown experiment id return experiment-not-found", async () => {
  const temp = await openTempStore();
  const { pack } = await savedExperiment(temp.storePath, "save-known");
  const unknown = "exp_never_saved";
  const declared = await declareSeeds({
    storePath: temp.storePath,
    experimentId: unknown,
    seedList: ["1"],
    idempotencyKey: "declare-unknown",
  });
  const volume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: unknown,
    seed: "42",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "vol-unknown-exp",
  });
  const failed = await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: unknown,
    seed: "5",
    reason: "pack snapshot missing, seed 5, region spawn, generator exited",
    idempotencyKey: "fail-unknown",
  });
  for (const result of [declared, volume, failed]) {
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "experiment-not-found");
    assert.equal(result.failure.experimentId, unknown);
    assert.match(result.failure.message, new RegExp(unknown));
  }
  const missingVolume = await getBlockVolume({ storePath: temp.storePath, volumeId: "vol_missing" });
  assert.equal(missingVolume.failure.code, "volume-not-found");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("overlapping volume saves during a sweep are both kept", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-overlap-volumes");
  await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["1", "2"],
    idempotencyKey: "sweep-overlap",
  });
  const working = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-overlap-"));
  const firstFile = await volumeFileForSeed("1", working);
  const secondFile = await volumeFileForSeed("2", working);
  const [first, second] = await Promise.all([
    saveBlockVolume({
      storePath: temp.storePath,
      experimentId: saved.experimentId,
      seed: "1",
      volumeRecord: volumeRecord(firstFile),
      idempotencyKey: "overlap-vol-1",
    }),
    saveBlockVolume({
      storePath: temp.storePath,
      experimentId: saved.experimentId,
      seed: "2",
      volumeRecord: volumeRecord(secondFile),
      idempotencyKey: "overlap-vol-2",
    }),
  ]);
  assert.equal(first.ok, true, first.failure?.message);
  assert.equal(second.ok, true, second.failure?.message);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable.filter((row) => row.status === "finished").length, 2);
  await fs.rm(working, { recursive: true, force: true });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("saveBlockVolume accepts volumeBytes and README names the spec 02 operations", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "save-bytes");
  const bytes = await fs.readFile(FIXTURE_VOLUME);
  const savedVolume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: {
      region: { originX: 0, originY: 0, originZ: 0, sizeX: 4, sizeY: 6, sizeZ: 4 },
      generationDepth: "blocks",
      volumeBytes: bytes,
      generationTimeMs: 12,
      minecraftVersion: "26.4.1",
    },
    idempotencyKey: "vol-bytes",
  });
  assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  const loaded = await getBlockVolume({ storePath: temp.storePath, volumeId: savedVolume.volumeId });
  assert.equal(loaded.seed, "42");

  const readme = await fs.readFile(path.join(PACKAGE_ROOT, "README.md"), "utf8");
  for (const name of ["saveBlockVolume", "declareSeeds", "saveSeedFailure", "getBlockVolume"]) {
    assert.match(readme, new RegExp(name));
  }
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});
