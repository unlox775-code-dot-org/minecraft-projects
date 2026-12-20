import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  crashStoreAfterAccept,
  declareSeeds,
  enableStoreFaults,
  fixturePackFolder,
  fixtureVolumePath,
  getExperiment,
  getStoreDiagnostics,
  listExperiments,
  listWriteHistory,
  openTempStore,
  productionStorePath,
  sandboxStorePath,
  saveBlockVolume,
  saveExperiment,
  saveSeedFailure,
  saveSessionPointer,
  updateNotes,
  watchExperiments,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INDEX = path.join(PACKAGE_ROOT, "index.js");
const COMPLETE = fixturePackFolder("complete-hill-pack");
const IDEA = "hills a bit steeper and closer than vanilla hills, grass on top";
const FIXTURE_VOLUME = fixtureVolumePath();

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

function volumeRecord(volumeFilePath) {
  return {
    region: { originX: 0, originY: 0, originZ: 0, sizeX: 4, sizeY: 6, sizeZ: 4 },
    generationDepth: "blocks",
    volumeFilePath,
    generationTimeMs: 12,
    minecraftVersion: "26.4.1",
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 5_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await sleep(25);
  }
  throw new Error("timed out waiting for condition");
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

function runNode(script, { expectFail = false } = {}) {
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
      if (!expectFail && code !== 0) reject(new Error(stderr || stdout || `exit ${code}`));
      else resolve({ code, stdout, stderr });
    });
  });
}

async function subscribe(storePath, lastSeenSequenceNumber) {
  const events = [];
  const watched = await watchExperiments({
    storePath,
    lastSeenSequenceNumber,
    subscription: (event) => events.push(event),
  });
  assert.equal(watched.ok, true, watched.failure?.message);
  return { watched, events };
}

test("two callers save different experiments at the same time and both records appear", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const [first, second] = await Promise.all([
    saveExperiment({
      storePath: temp.storePath,
      idea: "concurrent hills one",
      packSnapshotFolder: pack,
      notes: "",
      idempotencyKey: "concurrent-1",
      minecraftVersion: "26.4.1",
    }),
    saveExperiment({
      storePath: temp.storePath,
      idea: "concurrent hills two",
      packSnapshotFolder: pack,
      notes: "",
      idempotencyKey: "concurrent-2",
      minecraftVersion: "26.4.1",
    }),
  ]);
  assert.equal(first.ok, true, first.failure?.message);
  assert.equal(second.ok, true, second.failure?.message);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.experiments.length, 2);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("overlapping saveExperiment, saveSessionPointer, and listExperiments keep every accepted write", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "mixed-base");
  const packTwo = await workingPack();
  const [experiment, pointer, listed] = await Promise.all([
    saveExperiment({
      storePath: temp.storePath,
      idea: "fast preview overlap",
      packSnapshotFolder: packTwo,
      notes: "",
      idempotencyKey: "mixed-save",
      minecraftVersion: "26.4.1",
    }),
    saveSessionPointer({
      storePath: temp.storePath,
      experimentId: saved.experimentId,
      sessionPointer: {
        sessionId: "sess_mixed",
        seed: "42",
        worldPath: "/worlds/mixed",
        mode: "server",
        outcome: "stopped",
      },
      idempotencyKey: "mixed-pointer",
    }),
    listExperiments({ storePath: temp.storePath, filter: "" }),
  ]);
  assert.equal(experiment.ok, true, experiment.failure?.message);
  assert.equal(pointer.ok, true, pointer.failure?.message);
  assert.equal(listed.ok, true, listed.failure?.message);
  const after = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(after.experiments.length, 2);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.sessionPointers.length, 1);
  assert.equal(loaded.sessionPointers[0].pointerId, pointer.pointerId);
  await fs.rm(pack, { recursive: true, force: true });
  await fs.rm(packTwo, { recursive: true, force: true });
  await temp.close();
});

test("crash after accept finishes the held experiment save on restart", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const child = await runNode(
    `
    import { crashStoreAfterAccept, saveExperiment } from ${JSON.stringify(INDEX)};
    await crashStoreAfterAccept(${JSON.stringify(temp.storePath)});
    await saveExperiment({
      storePath: ${JSON.stringify(temp.storePath)},
      idea: ${JSON.stringify(IDEA)},
      packSnapshotFolder: ${JSON.stringify(pack)},
      notes: "crash save",
      idempotencyKey: "crash-save-1",
      minecraftVersion: "26.4.1",
    });
    `,
    { expectFail: true },
  );
  assert.notEqual(child.code, 0);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.ok, true, listed.failure?.message);
  assert.equal(listed.experiments.length, 1);
  assert.equal(listed.experiments[0].idea, IDEA);
  const loaded = await getExperiment({
    storePath: temp.storePath,
    experimentId: listed.experiments[0].experimentId,
  });
  assert.equal(loaded.ok, true, loaded.failure?.message);
  assert.equal(loaded.notes, "crash save");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("crash after accept finishes the held session pointer save on restart", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "crash-pointer-base");
  const child = await runNode(
    `
    import { crashStoreAfterAccept, saveSessionPointer } from ${JSON.stringify(INDEX)};
    await crashStoreAfterAccept(${JSON.stringify(temp.storePath)});
    await saveSessionPointer({
      storePath: ${JSON.stringify(temp.storePath)},
      experimentId: ${JSON.stringify(saved.experimentId)},
      sessionPointer: {
        sessionId: "sess_crash",
        seed: "42",
        worldPath: "/worlds/crash",
        mode: "client",
        outcome: "stopped",
      },
      idempotencyKey: "crash-pointer-1",
    });
    `,
    { expectFail: true },
  );
  assert.notEqual(child.code, 0);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.ok, true, loaded.failure?.message);
  assert.equal(loaded.sessionPointers.length, 1);
  assert.equal(loaded.sessionPointers[0].sessionId, "sess_crash");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a transient disk failure retries, may return stillHeld after 30 seconds, and stays held", { timeout: 90_000 }, async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  await enableStoreFaults(temp.storePath, { transientDisk: true, transientCode: "disk-busy" });
  const started = Date.now();
  const pending = saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "held write",
    idempotencyKey: "held-budget-1",
    minecraftVersion: "26.4.1",
  });
  const result = await pending;
  const elapsed = Date.now() - started;
  assert.equal(result.ok, false);
  assert.equal(result.stillHeld, true);
  assert.equal(result.failure.class, "transient");
  assert.ok(elapsed >= 29_000, `caller-visible wait was ${elapsed}ms`);
  const during = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(during.experiments.length, 0);
  const diagnostics = await getStoreDiagnostics({ storePath: temp.storePath });
  assert.equal(diagnostics.ok, true);
  assert.ok(diagnostics.heldWriteCount >= 1);
  await enableStoreFaults(temp.storePath, {});
  await waitFor(async () => {
    const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
    return listed.experiments.length === 1;
  }, 10_000);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a busy queue makes the caller wait and keeps the record", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  await enableStoreFaults(temp.storePath, { delayMs: 400 });
  const started = Date.now();
  const first = saveExperiment({
    storePath: temp.storePath,
    idea: "busy queue one",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "busy-1",
    minecraftVersion: "26.4.1",
  });
  await sleep(30);
  const secondStarted = Date.now();
  const second = saveExperiment({
    storePath: temp.storePath,
    idea: "busy queue two",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "busy-2",
    minecraftVersion: "26.4.1",
  });
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.ok, true, one.failure?.message);
  assert.equal(two.ok, true, two.failure?.message);
  assert.ok(Date.now() - secondStarted >= 300);
  assert.ok(Date.now() - started >= 700);
  const listed = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(listed.experiments.length, 2);
  await enableStoreFaults(temp.storePath, {});
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("compaction during saves and reads keeps every record and finishes the reads", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "compact-base");
  await enableStoreFaults(temp.storePath, { compactDuringSave: true, compactDuringRead: true });
  const packTwo = await workingPack();
  const [next, listed, loaded] = await Promise.all([
    saveExperiment({
      storePath: temp.storePath,
      idea: "saved during compaction",
      packSnapshotFolder: packTwo,
      notes: "",
      idempotencyKey: "compact-save",
      minecraftVersion: "26.4.1",
    }),
    listExperiments({ storePath: temp.storePath, filter: "" }),
    getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId }),
  ]);
  assert.equal(next.ok, true, next.failure?.message);
  assert.equal(listed.ok, true, listed.failure?.message);
  assert.equal(loaded.ok, true, loaded.failure?.message);
  const after = await listExperiments({ storePath: temp.storePath, filter: "" });
  assert.equal(after.experiments.length, 2);
  const stillThere = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(stillThere.idea, IDEA);
  const diagnostics = await getStoreDiagnostics({ storePath: temp.storePath });
  assert.equal(diagnostics.ok, true);
  assert.equal(typeof diagnostics.backgroundWaitedForCustomer, "boolean");
  await enableStoreFaults(temp.storePath, {});
  await fs.rm(pack, { recursive: true, force: true });
  await fs.rm(packTwo, { recursive: true, force: true });
  await temp.close();
});

test("a missing write-log number is visible as a gap in listWriteHistory and watchExperiments", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const first = await saveExperiment({
    storePath: temp.storePath,
    idea: "gap before",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "gap-1",
    minecraftVersion: "26.4.1",
  });
  assert.equal(first.sequenceNumber, 1);
  const { events } = await subscribe(temp.storePath);
  await enableStoreFaults(temp.storePath, { sequenceGap: true });
  const second = await saveExperiment({
    storePath: temp.storePath,
    idea: "gap after",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "gap-2",
    minecraftVersion: "26.4.1",
  });
  assert.equal(second.ok, true, second.failure?.message);
  assert.equal(second.sequenceNumber, 3);
  await waitFor(() => events.some((event) => event.gap || event.event === "sequence-gap" || event.sequenceNumber === 3));
  const history = await listWriteHistory({ storePath: temp.storePath });
  assert.ok(history.entries.some((entry) => entry.gap && entry.fromSequenceNumber === 2));
  assert.ok(events.some((event) => event.gap || event.event === "sequence-gap"));
  await enableStoreFaults(temp.storePath, {});
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("watchExperiments delivers volume-saved after saveBlockVolume is durable", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "watch-volume-base");
  const { events } = await subscribe(temp.storePath);
  const savedVolume = await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "watch-vol-42",
  });
  assert.equal(savedVolume.ok, true, savedVolume.failure?.message);
  await waitFor(() => events.some((event) => event.event === "volume-saved"));
  const event = events.find((entry) => entry.event === "volume-saved");
  assert.equal(event.experimentId, saved.experimentId);
  assert.equal(event.seed, "42");
  assert.equal(event.volumeId, savedVolume.volumeId);
  assert.equal(event.sequenceNumber, savedVolume.sequenceNumber);
  const loaded = await getExperiment({ storePath: temp.storePath, experimentId: saved.experimentId });
  assert.equal(loaded.seedTable[0].status, "finished");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("all seven durable writes emit the matching watchExperiments event", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const { events } = await subscribe(temp.storePath);
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: IDEA,
    packSnapshotFolder: pack,
    notes: "first try",
    idempotencyKey: "events-save",
    minecraftVersion: "26.4.1",
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: ["42", "7"],
    idempotencyKey: "events-declare",
  });
  await saveBlockVolume({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "42",
    volumeRecord: volumeRecord(FIXTURE_VOLUME),
    idempotencyKey: "events-volume",
  });
  await saveSeedFailure({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seed: "7",
    reason: `pack snapshot ${saved.experimentId}, seed 7, region spawn, generator exited`,
    idempotencyKey: "events-fail",
  });
  await updateNotes({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    notes: "seed 42 looks closest",
    idempotencyKey: "events-notes",
  });
  await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_events",
      seed: "42",
      worldPath: "/worlds/events",
      mode: "client",
      outcome: "stopped",
    },
    idempotencyKey: "events-pointer",
  });
  await waitFor(() => {
    const names = new Set(events.map((event) => event.event));
    return (
      names.has("experiment-saved") &&
      names.has("experiment-updated") &&
      names.has("seeds-declared") &&
      names.has("volume-saved") &&
      names.has("seed-failed") &&
      names.has("notes-updated") &&
      names.has("session-pointer-saved")
    );
  });
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("watch reconnect replays missed events or reports a named gap", async () => {
  const temp = await openTempStore();
  const pack = await workingPack();
  const first = await subscribe(temp.storePath);
  const saved = await saveExperiment({
    storePath: temp.storePath,
    idea: "reconnect one",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "reconnect-1",
    minecraftVersion: "26.4.1",
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  await waitFor(() => first.events.some((event) => event.event === "experiment-saved"));
  const lastSeen = first.events.filter((event) => event.sequenceNumber).at(-1).sequenceNumber;
  first.watched.unsubscribe();
  await enableStoreFaults(temp.storePath, { dropWatchSubscriber: true });
  const dropped = await watchExperiments({
    storePath: temp.storePath,
    lastSeenSequenceNumber: lastSeen,
    subscription: () => {},
  });
  assert.equal(dropped.ok, true);
  assert.equal(dropped.dropped, true);
  await enableStoreFaults(temp.storePath, {});
  const second = await saveExperiment({
    storePath: temp.storePath,
    idea: "reconnect two",
    packSnapshotFolder: pack,
    notes: "",
    idempotencyKey: "reconnect-2",
    minecraftVersion: "26.4.1",
  });
  assert.equal(second.ok, true, second.failure?.message);
  const replay = await subscribe(temp.storePath, lastSeen);
  await waitFor(
    () =>
      replay.events.some((event) => event.experimentId === second.experimentId) ||
      replay.events.some((event) => event.gap || event.event === "sequence-gap"),
  );
  assert.ok(
    replay.events.some((event) => event.event === "experiment-saved" && event.experimentId === second.experimentId) ||
      replay.events.some((event) => event.gap || event.event === "sequence-gap"),
  );
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("first subscribe with no last-seen sequence delivers later events and the current last sequence number", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "first-sub-base");
  const { watched, events } = await subscribe(temp.storePath);
  assert.equal(watched.lastSequenceNumber, saved.sequenceNumber);
  assert.equal(events.length, 0);
  const notes = await updateNotes({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    notes: "later notes",
    idempotencyKey: "first-sub-notes",
  });
  assert.equal(notes.ok, true, notes.failure?.message);
  await waitFor(() => events.some((event) => event.event === "notes-updated"));
  assert.equal(events.find((event) => event.event === "notes-updated").sequenceNumber, notes.sequenceNumber);
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("sandbox-path saves do not change the production store path", async () => {
  const before = await productionSnapshot();
  const sandbox = sandboxStorePath();
  await fs.mkdir(sandbox, { recursive: true });
  const pack = await workingPack();
  const saved = await saveExperiment({
    storePath: sandbox,
    idea: "sandbox isolation hills",
    packSnapshotFolder: pack,
    notes: "sandbox",
    idempotencyKey: `sandbox-${Date.now()}`,
    minecraftVersion: "26.4.1",
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  const after = await productionSnapshot();
  assert.deepEqual(after, before);
  const listed = await listExperiments({ storePath: sandbox, filter: "sandbox isolation" });
  assert.ok(listed.experiments.some((row) => row.experimentId === saved.experimentId));
  await fs.rm(pack, { recursive: true, force: true });
});

test("getStoreDiagnostics returns queue, retry, compaction, and sequence without mutating the store", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "diag-base");
  const before = await listWriteHistory({ storePath: temp.storePath });
  const diagnostics = await getStoreDiagnostics({ storePath: temp.storePath });
  assert.equal(diagnostics.ok, true, diagnostics.failure?.message);
  assert.equal(diagnostics.storePath, temp.storePath);
  assert.equal(diagnostics.lastSequenceNumber, saved.sequenceNumber);
  assert.equal(typeof diagnostics.writeQueueDepth, "number");
  assert.ok("lastBackoffMs" in diagnostics);
  assert.ok("compactionState" in diagnostics);
  assert.equal(typeof diagnostics.backgroundWaitedForCustomer, "boolean");
  const after = await listWriteHistory({ storePath: temp.storePath });
  assert.deepEqual(
    after.entries.map((entry) => entry.sequenceNumber),
    before.entries.map((entry) => entry.sequenceNumber),
  );
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("a seed larger than Number.MAX_SAFE_INTEGER survives watchExperiments as a decimal string", async () => {
  const temp = await openTempStore();
  const { saved, pack } = await savedExperiment(temp.storePath, "watch-big-seed");
  const seed = "9007199254740993";
  assert.ok(BigInt(seed) > BigInt(Number.MAX_SAFE_INTEGER));
  const { events } = await subscribe(temp.storePath);
  const declared = await declareSeeds({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    seedList: [seed],
    idempotencyKey: "watch-big-declare",
  });
  assert.equal(declared.ok, true, declared.failure?.message);
  await waitFor(() => events.some((event) => event.event === "seeds-declared"));
  const event = events.find((entry) => entry.event === "seeds-declared");
  assert.deepEqual(event.seedList, [seed]);
  assert.equal(typeof event.seedList[0], "string");
  const pointer = await saveSessionPointer({
    storePath: temp.storePath,
    experimentId: saved.experimentId,
    sessionPointer: {
      sessionId: "sess_big_watch",
      seed,
      worldPath: "/worlds/big",
      mode: "server",
      outcome: "stopped",
    },
    idempotencyKey: "watch-big-pointer",
  });
  assert.equal(pointer.ok, true, pointer.failure?.message);
  await waitFor(() => events.some((entry) => entry.event === "session-pointer-saved"));
  const pointerEvent = events.find((entry) => entry.event === "session-pointer-saved");
  assert.equal(pointerEvent.seed, seed);
  assert.equal(typeof pointerEvent.seed, "string");
  await fs.rm(pack, { recursive: true, force: true });
  await temp.close();
});

test("README names watchExperiments, getStoreDiagnostics, and the durability invariants", async () => {
  const readme = await fs.readFile(path.join(PACKAGE_ROOT, "README.md"), "utf8");
  for (const name of [
    "watchExperiments",
    "getStoreDiagnostics",
    "enableStoreFaults",
    "crashStoreAfterAccept",
    "stillHeld",
    "sequence",
  ]) {
    assert.match(readme, new RegExp(name));
  }
});
