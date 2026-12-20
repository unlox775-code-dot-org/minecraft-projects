import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REGION,
  QUEUE_CAPACITY,
  TARGET_MINECRAFT_VERSION,
  cancelGeneration,
  cancelSweep,
  defaultCachePath,
  detectGenerationEventGap,
  fixturePackPath,
  fixtureVolumePath,
  generateBlockVolume,
  generationEvents,
  getGenerationEvents,
  getGenerationRequest,
  getGenerationSnapshot,
  getGenerationTelemetry,
  getGenerationWorkerBound,
  getRuntimeStatus,
  getSweepStatus,
  readVolumeFile,
  releaseVolume,
  runCacheCleanup,
  sweepSeeds,
  waitForGenerationRequest,
} from "../index.js";
import { simulateMissingSweepSequence } from "../src/generate.js";
import { armGeneratorFailSeed, clearGeneratorFailSeeds } from "../src/minecraft-generator.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UNLOADABLE_PACK = path.join(PACKAGE_ROOT, "../worldgen-files/fixtures/unloadable-missing-feature");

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
  const cachePath = await tempDir("chunk-sampler-sweep-cache-");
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

function generateOptions(cachePath, extras = {}) {
  return {
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "42",
    region: DEFAULT_REGION,
    generationDepth: "blocks",
    ...extras,
  };
}

async function collectUntil(stream, predicate, timeoutMs = 180_000) {
  const collected = [];
  const started = Date.now();
  const iterator = stream[Symbol.asyncIterator]();
  let pending = iterator.next();
  while (Date.now() - started < timeoutMs) {
    const next = await Promise.race([
      pending.then((value) => ({ value })),
      new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 250)),
    ]);
    if (next?.timeout) continue;
    if (next.value.done) break;
    collected.push(next.value.value);
    if (predicate(next.value.value, collected)) {
      await stream.close?.();
      await iterator.return?.();
      return collected;
    }
    pending = iterator.next();
  }
  await stream.close?.();
  await iterator.return?.();
  throw new Error(`Timed out collecting generation events after ${timeoutMs} ms; saw ${collected.length} events.`);
}

async function waitForIdle(timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const snapshot = await getGenerationSnapshot();
    if (snapshot.queueDepth === 0 && snapshot.runningWorkers === 0) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return getGenerationSnapshot();
}

async function waitForSweep(sweepId, timeoutMs = 240_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const status = await getSweepStatus(sweepId);
    if (status.complete) return status;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return getSweepStatus(sweepId);
}

test("spec 01 and 02 surfaces still export generate and inspect helpers", async () => {
  const api = await import("../index.js");
  for (const name of [
    "generateBlockVolume",
    "waitForGenerationRequest",
    "sweepSeeds",
    "generationEvents",
    "getGenerationRequest",
    "getGenerationSnapshot",
    "cancelGeneration",
    "releaseVolume",
    "readVolumeFile",
  ]) {
    assert.equal(typeof api[name], "function", name);
  }
  const loaded = await readVolumeFile(fixtureVolumePath());
  assert.equal(loaded.ok, true);
});

test("two generate calls in a row are both accepted and a generate during sweep is queued", { timeout: 240_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const first = generateBlockVolume(generateOptions(cachePath, { seed: "42" }));
  const second = generateBlockVolume(generateOptions(cachePath, { seed: "43" }));
  const [acceptedFirst, acceptedSecond] = await Promise.all([first, second]);
  assert.equal(acceptedFirst.ok, true, acceptedFirst.reason);
  assert.equal(acceptedSecond.ok, true, acceptedSecond.reason);
  assert.notEqual(acceptedFirst.requestId, acceptedSecond.requestId);
  const finishedFirst = await waitForGenerationRequest(acceptedFirst.requestId, { timeoutMs: 180_000 });
  const finishedSecond = await waitForGenerationRequest(acceptedSecond.requestId, { timeoutMs: 180_000 });
  assert.equal(finishedFirst.ok, true, finishedFirst.reason);
  assert.equal(finishedSecond.ok, true, finishedSecond.reason);

  const sweep = await sweepSeeds({
    ...generateOptions(cachePath),
    seedList: ["50", "51"],
  });
  assert.equal(sweep.ok, true, sweep.reason);
  const during = await generateBlockVolume(generateOptions(cachePath, { seed: "52" }));
  assert.equal(during.ok, true, during.reason);
  assert.equal(during.status, "queued");
  const snapshot = await getGenerationSnapshot();
  assert.ok(snapshot.queueDepth >= 1);
  const finishedDuring = await waitForGenerationRequest(during.requestId, { timeoutMs: 180_000 });
  assert.equal(finishedDuring.ok, true, finishedDuring.reason);
  const sweepDone = await waitForSweep(sweep.sweepId);
  assert.equal(sweepDone.complete, true);
});

test("a full queue waits then returns transient busy and leaves accepted work running", { timeout: 90_000 }, async () => {
  const cachePath = await tempDir("chunk-sampler-busy-");
  const fillers = [];
  for (let index = 0; index < QUEUE_CAPACITY; index += 1) {
    fillers.push(
      generateBlockVolume({
        minecraftVersion: TARGET_MINECRAFT_VERSION,
        cachePath,
        packFolder: fixturePackPath(),
        seed: String(index + 1),
        region: DEFAULT_REGION,
        waitTimeoutMs: 2_500,
        jdkPath: path.join(cachePath, "no-jdk", "bin", "java"),
      }),
    );
  }
  const accepted = await Promise.all(fillers);
  assert.equal(accepted.every((row) => row.ok && row.requestId), true);
  const snapshot = await getGenerationSnapshot();
  assert.equal(snapshot.queueDepth, QUEUE_CAPACITY);

  const started = Date.now();
  const busy = await generateBlockVolume({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: fixturePackPath(),
    seed: "99",
    region: DEFAULT_REGION,
    waitTimeoutMs: 250,
    jdkPath: path.join(cachePath, "no-jdk", "bin", "java"),
  });
  assert.equal(busy.ok, false);
  assert.equal(busy.class, "transient");
  assert.equal(busy.code, "busy");
  assert.ok(Date.now() - started >= 250);
  const still = await getGenerationSnapshot();
  assert.ok(still.queueDepth >= 1);
  const firstRecord = await getGenerationRequest(accepted[0].requestId);
  assert.equal(firstRecord.ok, true);
  assert.ok(["queued", "running", "failed"].includes(firstRecord.status));

  await Promise.all(accepted.map((row) => waitForGenerationRequest(row.requestId, { timeoutMs: 20_000 })));
});

test("eight-seed sweep returns sequences 1..8 and one killed seed does not cancel the others", { timeout: 300_000 }, async () => {
  const cachePath = await readyGenerationCache();
  clearGeneratorFailSeeds();
  armGeneratorFailSeed("43");
  const seeds = ["42", "43", "44", "45", "46", "47", "48", "49"];
  const sweep = await sweepSeeds({
    ...generateOptions(cachePath),
    seedList: seeds,
  });
  assert.equal(sweep.ok, true, sweep.reason);
  assert.deepEqual(
    sweep.seeds.map((row) => row.sequenceNumber),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.deepEqual(
    sweep.seeds.map((row) => row.seed),
    seeds,
  );
  const done = await waitForSweep(sweep.sweepId);
  clearGeneratorFailSeeds();
  assert.equal(done.complete, true, JSON.stringify(done.missingSequenceNumbers));
  const failed = done.seeds.find((row) => row.seed === "43");
  const failedRecord = await getGenerationRequest(failed.requestId);
  assert.equal(failedRecord.status, "failed");
  assert.equal(failedRecord.failure.packFolder, fixturePackPath());
  assert.equal(failedRecord.failure.seed, "43");
  assert.deepEqual(failedRecord.failure.region, DEFAULT_REGION);
  for (const row of done.seeds.filter((item) => item.seed !== "43")) {
    const record = await getGenerationRequest(row.requestId);
    assert.equal(record.status, "finished", `${row.seed} ${record.failure?.reason || record.status}`);
    assert.equal(record.volume.seed, row.seed);
    assert.equal(record.volume.sequenceNumber, row.sequenceNumber);
    assert.equal(record.volume.sweepId, sweep.sweepId);
  }
});

test("a sweep is not complete while a sequence number is absent", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const sweep = await sweepSeeds({
    ...generateOptions(cachePath),
    seedList: ["42", "43"],
  });
  assert.equal(sweep.ok, true, sweep.reason);
  const early = await getSweepStatus(sweep.sweepId);
  assert.equal(early.complete, false);
  const done = await waitForSweep(sweep.sweepId);
  assert.equal(done.complete, true);
  const dropped = simulateMissingSweepSequence(sweep.sweepId, 2);
  assert.equal(dropped, true);
  const missing = await getSweepStatus(sweep.sweepId);
  assert.equal(missing.complete, false);
  assert.deepEqual(missing.missingSequenceNumbers, [2]);
});

test("cancel during a sweep leaves finished seeds and labels remaining seeds cancelled", { timeout: 240_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const stream = await generationEvents();
  const sweep = await sweepSeeds({
    ...generateOptions(cachePath),
    seedList: ["42", "43", "44", "45", "46", "47", "48", "49"],
  });
  assert.equal(sweep.ok, true, sweep.reason);
  await collectUntil(stream, (event) => event.type === "volume-ready" && event.sweepId === sweep.sweepId, 180_000);
  const cancelled = await cancelSweep(sweep.sweepId);
  assert.equal(cancelled.ok, true, cancelled.reason);
  assert.ok(cancelled.finishedSeeds.length >= 1);
  const status = await getSweepStatus(sweep.sweepId);
  const finished = status.seeds.filter((row) => row.status === "finished");
  const cancelledRows = status.seeds.filter((row) => row.status === "cancelled");
  assert.ok(finished.length >= 1);
  assert.ok(cancelledRows.length >= 1);
  for (const row of finished) {
    const record = await getGenerationRequest(row.requestId);
    assert.equal(record.status, "finished");
    assert.ok(record.volume);
  }
  for (const row of cancelledRows) {
    const record = await getGenerationRequest(row.requestId);
    assert.equal(record.status, "cancelled");
    assert.equal(record.volume, undefined);
  }
  const unknown = await cancelGeneration("no-such-request");
  assert.equal(unknown.code, "unknown-request");
  assert.equal(unknown.class, "permanent");
  await stream.close?.();
  const idle = await waitForIdle();
  assert.equal(idle.runningWorkers, 0);
});

test("hold keeps the previous volume until release; release before delivery is refused", { timeout: 240_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const stream = await generationEvents();
  const first = await generateBlockVolume(generateOptions(cachePath, { seed: "42" }));
  assert.equal(first.ok, true, first.reason);
  await collectUntil(stream, (event) => event.type === "volume-ready" && event.requestId === first.requestId, 180_000);
  const earlyRelease = await releaseVolume(first.requestId);
  assert.equal(earlyRelease.ok, false);
  assert.equal(earlyRelease.code, "volume-not-delivered");
  const delivered = await getGenerationRequest(first.requestId);
  assert.equal(delivered.status, "finished");
  assert.ok(delivered.volume);
  const firstHash = delivered.volume.packContentHash;
  const second = await generateBlockVolume(generateOptions(cachePath, { seed: "43" }));
  const secondDone = await waitForGenerationRequest(second.requestId, { timeoutMs: 180_000 });
  assert.equal(secondDone.ok, true, secondDone.reason);
  const stillHeld = await getGenerationRequest(first.requestId);
  assert.equal(stillHeld.status, "finished");
  assert.ok(stillHeld.volume);
  assert.equal(stillHeld.volume.packContentHash, firstHash);
  const released = await releaseVolume(first.requestId);
  assert.equal(released.ok, true, released.reason);
  const after = await getGenerationRequest(first.requestId);
  assert.equal(after.status, "finished");
  assert.equal(after.volume, undefined);
  const unknown = await releaseVolume("missing-request");
  assert.equal(unknown.code, "unknown-request");
});

test("background cleanup during generate or sweep does not reject or discard held volumes", { timeout: 240_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const volumeCopy = path.join(await tempDir("chunk-sampler-sweep-vol-"), "caller.chunkvol");
  await fs.copyFile(fixtureVolumePath(), volumeCopy);
  const before = await fs.readFile(volumeCopy);
  const sweep = await sweepSeeds({
    ...generateOptions(cachePath),
    seedList: ["42", "43"],
  });
  assert.equal(sweep.ok, true, sweep.reason);
  const cleanup = runCacheCleanup({ cachePath });
  const read = readVolumeFile(volumeCopy);
  const done = await waitForSweep(sweep.sweepId);
  const cleaned = await cleanup;
  const loaded = await read;
  const after = await fs.readFile(volumeCopy);
  assert.equal(cleaned.ok, true);
  assert.equal(loaded.ok, true);
  assert.deepEqual(after, before);
  assert.equal(done.complete, true);
  const held = await getGenerationRequest(done.seeds[0].requestId);
  assert.equal(held.status, "finished");
  assert.ok(held.volume);
});

test("generation events start at 1, increase by one, and carry documented payloads", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const stream = await generationEvents({ lastSequenceNumber: 0 });
  const accepted = await generateBlockVolume(generateOptions(cachePath, { seed: "42" }));
  const events = await collectUntil(
    stream,
    (event) => event.type === "volume-ready" && event.requestId === accepted.requestId,
    180_000,
  );
  const replay = await generationEvents({ lastSequenceNumber: 0 });
  const fromStart = [];
  for await (const event of replay) {
    fromStart.push(event);
    if (event.eventSequenceNumber >= events.at(-1).eventSequenceNumber) break;
  }
  await replay.close?.();
  await replay.events.return?.();
  assert.equal(fromStart[0].eventSequenceNumber, 1);
  for (let index = 1; index < fromStart.length; index += 1) {
    assert.equal(fromStart[index].eventSequenceNumber, fromStart[index - 1].eventSequenceNumber + 1);
  }
  const progress = fromStart.find((event) => event.type === "sweep-progress" && event.requestId === accepted.requestId);
  const ready = fromStart.find((event) => event.type === "volume-ready" && event.requestId === accepted.requestId);
  assert.ok(progress);
  assert.equal(progress.requestId, accepted.requestId);
  assert.equal(progress.seed, "42");
  assert.ok(progress.status);
  assert.equal(progress.packFolder, fixturePackPath());
  assert.deepEqual(progress.region, DEFAULT_REGION);
  assert.ok(ready);
  assert.equal(ready.seed, "42");
  assert.deepEqual(ready.region, DEFAULT_REGION);
  assert.ok(ready.summary);

  const missing = await generateBlockVolume({
    ...generateOptions(cachePath),
    packFolder: path.join(cachePath, "no-such-pack"),
    seed: "77",
  });
  const failedStream = await generationEvents({ lastSequenceNumber: ready.eventSequenceNumber });
  const failedEvents = await collectUntil(
    failedStream,
    (event) => event.type === "volume-failed" && event.requestId === missing.requestId,
    60_000,
  );
  const failed = failedEvents.find((event) => event.type === "volume-failed");
  assert.equal(failed.packFolder, path.join(cachePath, "no-such-pack"));
  assert.equal(failed.seed, "77");
  assert.deepEqual(failed.region, DEFAULT_REGION);
  assert.equal(failed.failure.class, "permanent");
  assert.equal(failed.code, "pack-missing");
  assert.ok(failed.reason);
});

test("a skipped event sequence is a named gap and reconnect replays the in-process log", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const accepted = await generateBlockVolume(generateOptions(cachePath, { seed: "42" }));
  await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 });
  const log = getGenerationEvents();
  assert.ok(log.length >= 2);
  const skipped = log.filter((event) => event.eventSequenceNumber !== 2);
  const gap = detectGenerationEventGap(skipped);
  assert.equal(gap.gap, true);
  assert.match(String(gap.missing), /2/);

  const live = await generationEvents({ lastSequenceNumber: 1 });
  const replayed = [];
  for await (const event of live) {
    replayed.push(event);
    if (event.eventSequenceNumber >= 3) break;
  }
  await live.close?.();
  await live.events.return?.();
  assert.equal(replayed[0].eventSequenceNumber, 2);
  assert.equal(replayed[0].gap, null);

  const jumped = log.filter((event) => event.eventSequenceNumber !== 2);
  const nextAfterSkip = jumped.find((event) => event.eventSequenceNumber === 3);
  assert.ok(nextAfterSkip);
  const detected = detectGenerationEventGap([log[0], nextAfterSkip]);
  assert.equal(detected.gap, true);
  assert.equal(detected.missing, "2");
});

test("snapshot recovery returns in-flight requests, held volumes, and unknown-request", { timeout: 180_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const accepted = await generateBlockVolume(generateOptions(cachePath, { seed: "42" }));
  const snapshotRunning = await getGenerationSnapshot();
  assert.equal(typeof snapshotRunning.lastEventSequenceNumber, "number");
  assert.ok(Array.isArray(snapshotRunning.inFlight));
  assert.ok(Array.isArray(snapshotRunning.heldVolumes));
  assert.equal(typeof snapshotRunning.queueDepth, "number");
  const finished = await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 });
  assert.equal(finished.ok, true, finished.reason);
  const snapshotHeld = await getGenerationSnapshot();
  assert.ok(snapshotHeld.heldVolumes.some((row) => row.requestId === accepted.requestId && row.seed === "42"));
  const record = await getGenerationRequest(accepted.requestId);
  assert.equal(record.status, "finished");
  assert.ok(record.volume);
  const unknown = await getGenerationRequest("no-such-request");
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "unknown-request");
  assert.equal(unknown.class, "permanent");
});

test("default worker bound is 2, configurable, and never more than CPU count", { timeout: 240_000 }, async () => {
  const cpuCount = os.cpus().length;
  assert.equal(getGenerationWorkerBound(), Math.min(2, cpuCount));
  const previous = process.env.CHUNK_SAMPLER_WORKER_BOUND;
  process.env.CHUNK_SAMPLER_WORKER_BOUND = "99";
  assert.equal(getGenerationWorkerBound(), cpuCount);
  process.env.CHUNK_SAMPLER_WORKER_BOUND = "1";
  assert.equal(getGenerationWorkerBound(), 1);
  if (previous == null) delete process.env.CHUNK_SAMPLER_WORKER_BOUND;
  else process.env.CHUNK_SAMPLER_WORKER_BOUND = previous;
  assert.equal(getGenerationWorkerBound(), Math.min(2, cpuCount));

  const cachePath = await readyGenerationCache();
  const jobs = await Promise.all([
    generateBlockVolume(generateOptions(cachePath, { seed: "42" })),
    generateBlockVolume(generateOptions(cachePath, { seed: "43" })),
    generateBlockVolume(generateOptions(cachePath, { seed: "44" })),
  ]);
  assert.equal(jobs.every((row) => row.ok), true);
  let maxConcurrent = 0;
  const started = Date.now();
  while (Date.now() - started < 60_000) {
    const telemetry = getGenerationTelemetry();
    const starts = telemetry.filter((line) => line.event === "generator-process-start");
    const exits = telemetry.filter((line) => line.event === "generator-process-exit");
    const running = starts.length - exits.length;
    if (running > maxConcurrent) maxConcurrent = running;
    const snapshot = await getGenerationSnapshot();
    if (snapshot.queueDepth === 0 && starts.length >= 2) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(maxConcurrent <= 2, `concurrent generators ${maxConcurrent}`);
  assert.ok(maxConcurrent >= 2, `expected two overlapping generators, saw ${maxConcurrent}`);
  await Promise.all(jobs.map((row) => waitForGenerationRequest(row.requestId, { timeoutMs: 180_000 })));
});

test("missing pack on sweep is a named failure and README lists the spec 03 interface", { timeout: 60_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const missingFolder = path.join(cachePath, "no-such-pack");
  const sweep = await sweepSeeds({
    ...generateOptions(cachePath),
    packFolder: missingFolder,
    seedList: ["42", "43"],
  });
  assert.equal(sweep.ok, true, sweep.reason);
  const done = await waitForSweep(sweep.sweepId, 30_000);
  assert.equal(done.complete, true);
  for (const row of done.seeds) {
    const record = await getGenerationRequest(row.requestId);
    assert.equal(record.status, "failed");
    assert.equal(record.failure.code, "pack-missing");
    assert.equal(record.failure.packFolder, missingFolder);
    assert.equal(record.failure.seed, row.seed);
  }

  const unloadable = await sweepSeeds({
    ...generateOptions(cachePath),
    packFolder: UNLOADABLE_PACK,
    seedList: ["42"],
  });
  const unloadableDone = await waitForSweep(unloadable.sweepId, 30_000);
  const unloadableRecord = await getGenerationRequest(unloadableDone.seeds[0].requestId);
  assert.equal(unloadableRecord.status, "failed");
  assert.equal(unloadableRecord.failure.code, "pack-failed-to-load");

  const readme = await fs.readFile(path.join(PACKAGE_ROOT, "README.md"), "utf8");
  for (const token of [
    "sweepSeeds",
    "generationEvents",
    "getGenerationRequest",
    "getGenerationSnapshot",
    "cancelGeneration",
    "releaseVolume",
    "busy",
    "unknown-request",
    "volume-not-delivered",
    "QUEUE_CAPACITY",
  ]) {
    assert.match(readme, new RegExp(token));
  }
});
