import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REGION,
  TARGET_MINECRAFT_VERSION,
  cancelSweep,
  defaultCachePath,
  detectGenerationEventGap,
  fixturePackPath,
  fixtureVolumePath,
  generateBlockVolume,
  generationEvents,
  getBlockGrid,
  getGenerationEvents,
  getGenerationRequest,
  getGenerationSnapshot,
  getGenerationTelemetry,
  getRuntimeStatus,
  getSweepStatus,
  readBlock,
  readVolumeFile,
  releaseVolume,
  runCacheCleanup,
  scratchWorldFixturePath,
  summarizeBlockVolume,
  sweepSeeds,
  truncatedVolumePath,
  waitForGenerationRequest,
  writeVolumeFile,
} from "../index.js";
import {
  armCacheBusyOnce,
  clearCacheBusy,
  setCacheBusyAlways,
} from "../src/generate.js";
import {
  armGeneratorCrashOnce,
  armGeneratorFailSeed,
  clearGeneratorFailSeeds,
  setGeneratorCrashAlways,
} from "../src/minecraft-generator.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");
const VANILLA_PACK = `vanilla:${TARGET_MINECRAFT_VERSION}`;
const DEMO_AGENT = path.join(PACKAGE_ROOT, "isolation-demo", "demo-agent.js");
const FIXTURE_HASH = "sha256:a37423884f2153fd88973d8d42829a0cd8c8a4ec89c2a7b48644f68338c6deba";
const EIGHT_SEEDS = ["42", "43", "44", "45", "46", "47", "48", "49"];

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
  const cachePath = await tempDir("chunk-sampler-soak-cache-");
  const versionDir = path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION);
  await fs.mkdir(versionDir, { recursive: true });
  await fs.mkdir(path.join(cachePath, "libraries"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "assets"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "worlds"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "sessions"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "logs"), { recursive: true });
  const client = path.join(source, "versions", TARGET_MINECRAFT_VERSION, "client.jar");
  const server = path.join(source, "versions", TARGET_MINECRAFT_VERSION, "server.jar");
  await fs.access(client);
  await fs.access(server);
  await linkOrCopy(client, path.join(versionDir, "client.jar"));
  await linkOrCopy(server, path.join(versionDir, "server.jar"));
  const versionJson = path.join(source, "versions", TARGET_MINECRAFT_VERSION, "version.json");
  try {
    await fs.access(versionJson);
    await linkOrCopy(versionJson, path.join(versionDir, "version.json"));
  } catch {
    // version.json is optional for dedicated-server generate.
  }
  for (const folder of ["libraries", "assets"]) {
    const from = path.join(source, folder);
    const to = path.join(cachePath, folder);
    try {
      await fs.rm(to, { recursive: true, force: true });
      await fs.symlink(from, to);
    } catch {
      await fs.mkdir(to, { recursive: true });
    }
  }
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

function clientWindowPids(cachePath) {
  const probed = spawnSync("ps", ["-ax", "-o", "pid=,command="], { encoding: "utf8" });
  return (probed.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /net\.minecraft\.client\.main\.Main/.test(line))
    .filter((line) => !cachePath || line.includes(cachePath) || line.includes("chunk-sampler-generate"))
    .map((line) => line.split(/\s+/, 1)[0]);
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
      return collected;
    }
    pending = iterator.next();
  }
  throw new Error(`Timed out collecting generation events after ${timeoutMs} ms; saw ${collected.length} events.`);
}

async function waitForIdle(timeoutMs = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const snapshot = await getGenerationSnapshot();
    if (snapshot.queueDepth === 0 && snapshot.runningWorkers === 0) return snapshot;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return getGenerationSnapshot();
}

async function waitForSweepTerminal(sweepId, timeoutMs = 360_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const status = await getSweepStatus(sweepId);
    const terminal = (status.seeds || []).every((row) =>
      ["finished", "failed", "cancelled", "missing"].includes(row.status),
    );
    if (terminal && (status.missingSequenceNumbers || []).length === 0) return status;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return getSweepStatus(sweepId);
}

function runNode(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: options.cwd || PACKAGE_ROOT,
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
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function remember(acceptedIds, accepted) {
  assert.equal(accepted.ok, true, accepted.reason);
  if (accepted.requestId) acceptedIds.add(accepted.requestId);
  for (const row of accepted.seeds || []) acceptedIds.add(row.requestId);
  return accepted;
}

async function plantCleanupLeftovers(cachePath, label) {
  await fs.writeFile(path.join(cachePath, `soak-${label}.partial`), "tmp");
  await fs.writeFile(path.join(cachePath, "logs", `soak-${label}.log.1`), "rotated");
  const scratch = path.join(cachePath, "worlds", `generate-soak-${label}`);
  await fs.mkdir(scratch, { recursive: true });
  await fs.writeFile(path.join(scratch, "level.dat"), "scratch");
}

async function storeReadPathWhileBusy(copyPath) {
  const fixture = await readVolumeFile(fixtureVolumePath());
  assert.equal(fixture.ok, true, fixture.reason);
  assert.equal(fixture.seed, "42");
  assert.equal(fixture.contentHash, FIXTURE_HASH);

  const truncated = await readVolumeFile(truncatedVolumePath());
  assert.equal(truncated.ok, false);
  assert.equal(truncated.code, "invalid-volume");

  const scratch = await readVolumeFile(scratchWorldFixturePath());
  assert.equal(scratch.ok, false);
  assert.equal(scratch.code, "not-a-volume-file");

  const [first, second] = await Promise.all([
    readVolumeFile(fixtureVolumePath()),
    readVolumeFile(copyPath),
  ]);
  assert.equal(first.ok, true, first.reason);
  assert.equal(second.ok, true, second.reason);
  assert.equal(first.contentHash, second.contentHash);
  const firstSummary = await summarizeBlockVolume(first.volume);
  const secondSummary = await summarizeBlockVolume(second.volume);
  assert.equal(firstSummary.ok, true);
  assert.equal(secondSummary.ok, true);
  assert.deepEqual(firstSummary.blockCounts, secondSummary.blockCounts);
  assert.equal(firstSummary.seed, secondSummary.seed);
}

function assertVolumeIdentity(volume, expected) {
  assert.equal(volume.packFolder, expected.packFolder);
  assert.ok(volume.packContentHash);
  assert.match(volume.packContentHash, /^sha256:/);
  assert.equal(volume.seed, expected.seed);
  assert.equal(typeof volume.seed, "string");
  assert.deepEqual(volume.region, expected.region || DEFAULT_REGION);
  assert.equal(volume.generationDepth, "blocks");
  assert.ok(Array.isArray(volume.palette) && volume.palette.length > 0);
  assert.ok(volume.palette.some((blockId) => String(blockId).startsWith("minecraft:")));
}

test("specs 01-04 surfaces still export generate, sweep, inspect, and demo-agent", async () => {
  const api = await import("../index.js");
  for (const name of [
    "getRuntimeStatus",
    "prepareRuntime",
    "generateBlockVolume",
    "sweepSeeds",
    "waitForGenerationRequest",
    "getGenerationRequest",
    "generationEvents",
    "readVolumeFile",
    "summarizeBlockVolume",
    "runCacheCleanup",
  ]) {
    assert.equal(typeof api[name], "function", name);
  }
  assert.equal(api.startMinecraftClient, undefined);
  assert.equal(api.openSpectator, undefined);
  assert.equal(api.captureSessionView, undefined);
  assert.equal(api.startClient, undefined);
  const loaded = await readVolumeFile(fixtureVolumePath());
  assert.equal(loaded.ok, true);
  await fs.access(DEMO_AGENT);
});

test("customer-first soak delivers every accepted request under cleanup, hold, cancel, retry, and store reads", { timeout: 900_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const workDir = await tempDir("chunk-sampler-soak-work-");
  const callerVolume = path.join(workDir, "caller.chunkvol");
  const copyPath = path.join(workDir, "fixture-copy.chunkvol");
  const realPackFolder = path.join(workDir, "real-pack");
  await fs.copyFile(fixtureVolumePath(), callerVolume);
  await fs.copyFile(fixtureVolumePath(), copyPath);
  await fs.cp(fixturePackPath(), realPackFolder, { recursive: true });
  const callerBytesBefore = await fs.readFile(callerVolume);
  const clientPidsBefore = new Set(clientWindowPids(cachePath));

  const acceptedIds = new Set();
  const deliveredVolumes = [];
  const namedFailures = [];
  const writtenVolumes = [callerVolume, copyPath];
  let cleanupCycles = 0;
  let cleanupRunning = true;

  const stream = await generationEvents({ lastSequenceNumber: 0 });

  const cleanupLoop = (async () => {
    while (cleanupRunning) {
      await plantCleanupLeftovers(cachePath, String(cleanupCycles));
      const cleaned = await runCacheCleanup({ cachePath });
      assert.equal(cleaned.ok, true, cleaned.reason);
      cleanupCycles += 1;
      const stillThere = await fs.readFile(callerVolume);
      assert.deepEqual(stillThere, callerBytesBefore);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  })();

  try {
    const overlapping = await Promise.all([
      generateBlockVolume(generateOptions(cachePath, { seed: "42" })),
      generateBlockVolume(generateOptions(cachePath, { seed: "43" })),
      generateBlockVolume(generateOptions(cachePath, { seed: "44" })),
    ]);
    overlapping.forEach((row) => remember(acceptedIds, row));

    const heldReady = await collectUntil(
      stream,
      (event) => event.type === "volume-ready" && event.requestId === overlapping[0].requestId,
      180_000,
    );
    assert.ok(heldReady.length >= 1);
    const earlyRelease = await releaseVolume(overlapping[0].requestId);
    assert.equal(earlyRelease.ok, false);
    assert.equal(earlyRelease.code, "volume-not-delivered");

    const heldDelivered = await getGenerationRequest(overlapping[0].requestId);
    assert.equal(heldDelivered.status, "finished");
    assert.ok(heldDelivered.volume);
    assertVolumeIdentity(heldDelivered.volume, { packFolder: fixturePackPath(), seed: "42" });
    deliveredVolumes.push(heldDelivered.volume);

    await storeReadPathWhileBusy(copyPath);
    const concurrentCallerRead = await Promise.all([
      readVolumeFile(callerVolume),
      readVolumeFile(copyPath),
      generateBlockVolume(generateOptions(cachePath, { seed: "45" })),
    ]);
    assert.equal(concurrentCallerRead[0].ok, true, concurrentCallerRead[0].reason);
    assert.equal(concurrentCallerRead[1].ok, true, concurrentCallerRead[1].reason);
    remember(acceptedIds, concurrentCallerRead[2]);

    const firstSweep = remember(
      acceptedIds,
      await sweepSeeds({
        ...generateOptions(cachePath),
        seedList: EIGHT_SEEDS,
      }),
    );
    assert.deepEqual(
      firstSweep.seeds.map((row) => row.sequenceNumber),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    const duringSweep = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { seed: "60" })),
    );
    assert.equal(duringSweep.status, "queued");

    const firstSweepDone = await waitForSweepTerminal(firstSweep.sweepId);
    assert.equal(firstSweepDone.complete, true, JSON.stringify(firstSweepDone.missingSequenceNumbers));
    for (const row of firstSweepDone.seeds) {
      const record = await getGenerationRequest(row.requestId);
      assert.equal(record.status, "finished", `${row.seed} ${record.failure?.reason || record.status}`);
      assert.equal(record.volume.seed, row.seed);
      assert.equal(record.volume.sequenceNumber, row.sequenceNumber);
      deliveredVolumes.push(record.volume);
    }

    const stillHeld = await getGenerationRequest(overlapping[0].requestId);
    assert.equal(stillHeld.status, "finished");
    assert.ok(stillHeld.volume);
    assert.equal(stillHeld.volume.seed, "42");

    clearGeneratorFailSeeds();
    armGeneratorFailSeed("43");
    const failedSweep = remember(
      acceptedIds,
      await sweepSeeds({
        ...generateOptions(cachePath),
        seedList: EIGHT_SEEDS,
      }),
    );
    const failedSweepDone = await waitForSweepTerminal(failedSweep.sweepId);
    clearGeneratorFailSeeds();
    assert.equal(failedSweepDone.complete, true, JSON.stringify(failedSweepDone.missingSequenceNumbers));
    const failedRow = failedSweepDone.seeds.find((row) => row.seed === "43");
    const failedRecord = await getGenerationRequest(failedRow.requestId);
    assert.equal(failedRecord.status, "failed");
    assert.equal(failedRecord.failure.packFolder, fixturePackPath());
    assert.equal(failedRecord.failure.seed, "43");
    assert.deepEqual(failedRecord.failure.region, DEFAULT_REGION);
    namedFailures.push(failedRecord.failure);
    for (const row of failedSweepDone.seeds.filter((item) => item.seed !== "43")) {
      const record = await getGenerationRequest(row.requestId);
      assert.equal(record.status, "finished", `${row.seed} ${record.failure?.reason || record.status}`);
      deliveredVolumes.push(record.volume);
    }

    const cancelSweepAccepted = remember(
      acceptedIds,
      await sweepSeeds({
        ...generateOptions(cachePath),
        seedList: ["70", "71", "72", "73", "74", "75", "76", "77"],
      }),
    );
    await collectUntil(
      stream,
      (event) => event.type === "volume-ready" && event.sweepId === cancelSweepAccepted.sweepId,
      180_000,
    );
    const cancelled = await cancelSweep(cancelSweepAccepted.sweepId);
    assert.equal(cancelled.ok, true, cancelled.reason);
    assert.ok(cancelled.finishedSeeds.length >= 1);
    const cancelStatus = await waitForSweepTerminal(cancelSweepAccepted.sweepId);
    const finishedCancelledSweep = cancelStatus.seeds.filter((row) => row.status === "finished");
    const cancelledRows = cancelStatus.seeds.filter((row) => row.status === "cancelled");
    assert.ok(finishedCancelledSweep.length >= 1);
    assert.ok(cancelledRows.length >= 1);
    for (const row of finishedCancelledSweep) {
      const record = await getGenerationRequest(row.requestId);
      assert.equal(record.status, "finished");
      assert.ok(record.volume);
      deliveredVolumes.push(record.volume);
    }
    for (const row of cancelledRows) {
      const record = await getGenerationRequest(row.requestId);
      assert.equal(record.status, "cancelled");
      assert.equal(record.volume, undefined);
    }

    armGeneratorCrashOnce();
    const crashRetry = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { seed: "80", generateTimeoutMs: 120_000 })),
    );
    const crashFinished = await waitForGenerationRequest(crashRetry.requestId, { timeoutMs: 180_000 });
    assert.equal(crashFinished.ok, true, crashFinished.reason);
    deliveredVolumes.push(crashFinished.volume);
    const crashRetries = getGenerationTelemetry().filter(
      (line) => line.event === "retry" && line.requestId === crashRetry.requestId,
    );
    assert.ok(crashRetries.length >= 1, "forced generator crash should retry with backoff");

    setGeneratorCrashAlways(true);
    const crashExhausted = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { seed: "81", generateTimeoutMs: 800 })),
    );
    const crashFailed = await waitForGenerationRequest(crashExhausted.requestId, { timeoutMs: 20_000 });
    setGeneratorCrashAlways(false);
    assert.equal(crashFailed.ok, false);
    assert.equal(crashFailed.class, "transient");
    const crashRecord = await getGenerationRequest(crashExhausted.requestId);
    assert.equal(crashRecord.ok, true);
    assert.equal(crashRecord.status, "failed");
    assert.equal(crashRecord.requestId, crashExhausted.requestId);
    namedFailures.push(crashRecord.failure);

    armCacheBusyOnce();
    const busyRetry = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { seed: "82", generateTimeoutMs: 120_000 })),
    );
    const busyFinished = await waitForGenerationRequest(busyRetry.requestId, { timeoutMs: 180_000 });
    assert.equal(busyFinished.ok, true, busyFinished.reason);
    deliveredVolumes.push(busyFinished.volume);
    const busyRetries = getGenerationTelemetry().filter(
      (line) => line.event === "retry" && line.requestId === busyRetry.requestId && line.code === "io-busy",
    );
    assert.ok(busyRetries.length >= 1, "forced cache-busy should retry with backoff");

    setCacheBusyAlways(true);
    const busyExhausted = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { seed: "83", generateTimeoutMs: 800 })),
    );
    const busyFailed = await waitForGenerationRequest(busyExhausted.requestId, { timeoutMs: 20_000 });
    clearCacheBusy();
    assert.equal(busyFailed.ok, false);
    assert.equal(busyFailed.class, "transient");
    assert.equal(busyFailed.code, "io-busy");
    const busyRecord = await getGenerationRequest(busyExhausted.requestId);
    assert.equal(busyRecord.ok, true);
    assert.equal(busyRecord.status, "failed");
    namedFailures.push(busyRecord.failure);

    const sixtyFour = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { seed: "9007199254740993" })),
    );
    const sixtyFourDone = await waitForGenerationRequest(sixtyFour.requestId, { timeoutMs: 180_000 });
    assert.equal(sixtyFourDone.ok, true, sixtyFourDone.reason);
    assert.equal(sixtyFourDone.volume.seed, "9007199254740993");
    const sixtyFourPath = path.join(workDir, "seed-64.chunkvol");
    const sixtyFourWritten = await writeVolumeFile(sixtyFourDone.volume, sixtyFourPath);
    assert.equal(sixtyFourWritten.ok, true, sixtyFourWritten.reason);
    writtenVolumes.push(sixtyFourPath);
    const sixtyFourRead = await readVolumeFile(sixtyFourPath);
    const sixtyFourSummary = await summarizeBlockVolume(sixtyFourRead.volume);
    assert.equal(sixtyFourRead.seed, "9007199254740993");
    assert.equal(sixtyFourSummary.seed, "9007199254740993");
    deliveredVolumes.push(sixtyFourDone.volume);

    const realGenerate = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { packFolder: realPackFolder, seed: "42" })),
    );
    const realDone = await waitForGenerationRequest(realGenerate.requestId, { timeoutMs: 180_000 });
    assert.equal(realDone.ok, true, realDone.reason);
    assertVolumeIdentity(realDone.volume, { packFolder: realPackFolder, seed: "42" });
    deliveredVolumes.push(realDone.volume);

    const vanillaGenerate = remember(
      acceptedIds,
      await generateBlockVolume(generateOptions(cachePath, { packFolder: VANILLA_PACK, seed: "42" })),
    );
    const vanillaDone = await waitForGenerationRequest(vanillaGenerate.requestId, { timeoutMs: 180_000 });
    assert.equal(vanillaDone.ok, true, vanillaDone.reason);
    assert.equal(vanillaDone.volume.generationSource, "vanilla-datapack");
    assertVolumeIdentity(vanillaDone.volume, { packFolder: VANILLA_PACK, seed: "42" });
    deliveredVolumes.push(vanillaDone.volume);

    for (const accepted of overlapping.slice(1)) {
      const finished = await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 });
      assert.equal(finished.ok, true, finished.reason);
      deliveredVolumes.push(finished.volume);
    }
    const extraFinished = await waitForGenerationRequest(concurrentCallerRead[2].requestId, { timeoutMs: 180_000 });
    assert.equal(extraFinished.ok, true, extraFinished.reason);
    const duringFinished = await waitForGenerationRequest(duringSweep.requestId, { timeoutMs: 180_000 });
    assert.equal(duringFinished.ok, true, duringFinished.reason);

    await storeReadPathWhileBusy(copyPath);
    const cleanupDuringRead = runCacheCleanup({ cachePath });
    const readDuringCleanup = await readVolumeFile(callerVolume);
    const cleanedDuringRead = await cleanupDuringRead;
    assert.equal(cleanedDuringRead.ok, true);
    assert.equal(readDuringCleanup.ok, true, readDuringCleanup.reason);
    assert.deepEqual(await fs.readFile(callerVolume), callerBytesBefore);

    const log = getGenerationEvents();
    assert.ok(log.length >= 2);
    assert.equal(log[0].eventSequenceNumber, 1);
    for (let index = 1; index < log.length; index += 1) {
      assert.equal(log[index].eventSequenceNumber, log[index - 1].eventSequenceNumber + 1);
    }
    const skipped = log.filter((event) => event.eventSequenceNumber !== 2);
    const gap = detectGenerationEventGap(skipped);
    assert.equal(gap.gap, true);
    assert.match(String(gap.missing), /2/);
    const liveGap = detectGenerationEventGap([log[0], log[2]].filter(Boolean));
    if (log[2]) {
      assert.equal(liveGap.gap, true);
      assert.equal(liveGap.missing, "2");
    }

    const idle = await waitForIdle(120_000);
    assert.equal(idle.runningWorkers, 0);

    for (const requestId of acceptedIds) {
      const record = await getGenerationRequest(requestId);
      assert.equal(record.ok, true, `accepted request ${requestId} disappeared`);
      assert.ok(
        ["finished", "failed", "cancelled"].includes(record.status),
        `accepted request ${requestId} stayed ${record.status}`,
      );
      if (record.status === "finished") {
        assert.ok(record.volume || record.held === false);
        if (record.volume) {
          const grid = await getBlockGrid(record.volume);
          assert.equal(grid.ok, true);
          const sample = await readBlock(
            record.volume,
            DEFAULT_REGION.originX,
            DEFAULT_REGION.originY,
            DEFAULT_REGION.originZ,
          );
          assert.equal(sample.ok, true);
          assert.match(sample.blockId, /^minecraft:/);
        }
      }
      if (record.status === "failed") {
        assert.ok(record.failure);
        assert.ok(record.failure.code);
        namedFailures.push(record.failure);
      }
    }

    const generatorStarts = getGenerationTelemetry().filter((line) => line.event === "generator-process-start");
    assert.ok(generatorStarts.length >= 1, "soak volumes must come from Minecraft's generator");
    assert.equal(generatorStarts.every((line) => line.nogui === true), true);
    assert.equal(generatorStarts.every((line) => /server\.jar$/.test(String(line.serverJar))), true);
    const newClientPids = clientWindowPids(cachePath).filter((pid) => !clientPidsBefore.has(pid));
    assert.deepEqual(newClientPids, []);
    assert.equal(
      generatorStarts.every((line) => !/client\.jar$/.test(String(line.serverJar))),
      true,
    );

    const heldAfter = await getGenerationRequest(overlapping[0].requestId);
    assert.equal(heldAfter.status, "finished");
    assert.ok(heldAfter.volume);
    const released = await releaseVolume(overlapping[0].requestId);
    assert.equal(released.ok, true, released.reason);

    const report = {
      acceptedRequests: acceptedIds.size,
      deliveredVolumes: deliveredVolumes.length,
      namedFailures: namedFailures.length,
      cleanupCycles,
      eventCount: log.length,
      gap: gap.missing,
      realPackFolder,
      vanillaPack: VANILLA_PACK,
    };
    process.stderr.write(`[chunk-sampler soak] ${JSON.stringify(report)}\n`);
    assert.ok(report.acceptedRequests >= 20);
    assert.ok(report.deliveredVolumes >= 16);
    assert.ok(report.cleanupCycles >= 1);
    assert.ok(report.namedFailures >= 2);

    cleanupRunning = false;
    await cleanupLoop;

    const agentOut = path.join(workDir, "after-soak.chunkvol");
    const generated = await runNode([
      DEMO_AGENT,
      "generate",
      "--pack",
      fixturePackPath(),
      "--seed",
      "42",
      "--region",
      "default",
      "--cache",
      cachePath,
      "--out",
      agentOut,
    ]);
    assert.equal(generated.code, 0, generated.stderr || generated.stdout);
    const generatedJson = JSON.parse(generated.stdout);
    assert.equal(generatedJson.status, "finished", generated.stdout);
    assert.equal(generatedJson.summary.seed, "42");
    const agentLoaded = await readVolumeFile(agentOut);
    assert.equal(agentLoaded.ok, true, agentLoaded.reason);
    assert.equal(agentLoaded.seed, "42");
  } finally {
    cleanupRunning = false;
    clearGeneratorFailSeeds();
    setGeneratorCrashAlways(false);
    clearCacheBusy();
    await stream.close?.();
    await cleanupLoop.catch(() => {});
  }
});
