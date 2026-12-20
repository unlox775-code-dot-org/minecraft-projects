import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readVolumeFile, writeVolumeFile } from "../../../lib/chunk-sampler/index.js";
import {
  fixturePackFolder,
  fixtureVolumePath,
  listExperiments,
  productionStorePath,
  sandboxStorePath,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAKEFILE = path.join(PACKAGE_ROOT, "Makefile");
const SERVER = path.join(PACKAGE_ROOT, "isolation-demo", "server.js");
const AGENT = path.join(PACKAGE_ROOT, "isolation-demo", "demo-agent.js");
const INDEX_HTML = path.join(PACKAGE_ROOT, "isolation-demo", "public", "index.html");
const APP_JS = path.join(PACKAGE_ROOT, "isolation-demo", "public", "app.js");
const COMPLETE = fixturePackFolder("complete-hill-pack");
const FIXTURE_VOLUME = fixtureVolumePath();
const PRODUCTION = productionStorePath();
const SANDBOX = sandboxStorePath();
const IDEA = "isolation demo hills a bit steeper";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function backupDir(dir) {
  try {
    const stat = await fs.stat(dir);
    if (!stat.isDirectory()) return null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const backup = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-store-backup-"));
  await copyDir(dir, backup);
  return backup;
}

async function restoreDir(dir, backup) {
  await fs.rm(dir, { recursive: true, force: true });
  if (backup) {
    await copyDir(backup, dir);
    await fs.rm(backup, { recursive: true, force: true });
  }
}

async function productionSnapshot() {
  try {
    const names = await fs.readdir(PRODUCTION);
    return { exists: true, names: names.sort() };
  } catch (error) {
    if (error.code === "ENOENT") return { exists: false, names: [] };
    throw error;
  }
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

function startDemo(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      cwd: PACKAGE_ROOT,
      env: { ...process.env, EXPERIMENT_STORE_DEMO_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`demo server did not print a URL. stdout=${stdout} stderr=${stderr}`));
    }, 10_000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      const match = stdout.match(/Isolation Demo: (http:\/\/127\.0\.0\.1:\d+\/)/);
      if (match) {
        clearTimeout(timer);
        resolve({ child, url: match[1], stdout });
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      if (!stdout.includes("Isolation Demo:")) {
        clearTimeout(timer);
        reject(new Error(`demo server exited ${code}: ${stderr || stdout}`));
      }
    });
  });
}

async function stopDemo(child) {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.on("exit", resolve)),
    sleep(2000).then(() => child.kill("SIGKILL")),
  ]);
}

async function api(base, route, body) {
  const response = await fetch(new URL(route, base), {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}

function runAgent(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [AGENT, ...args], {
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
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("isolation demo inspector, sandbox writes, simulations, and demo-agent", { timeout: 180_000 }, async () => {
  const makefile = await fs.readFile(MAKEFILE, "utf8");
  assert.match(makefile, /^demo:/m);
  assert.match(makefile, /^demo-agent:/m);

  const html = await fs.readFile(INDEX_HTML, "utf8");
  const app = await fs.readFile(APP_JS, "utf8");
  assert.match(html, /REAL STORE — READ ONLY/);
  assert.match(html, /id="write-forms"[^>]*hidden/);
  assert.match(html, /Experiments/);
  assert.match(html, /Write History/);
  assert.match(html, /Event Feed/);
  assert.match(html, /Diagnostics/);
  assert.match(app, /SANDBOX — TEST WRITES/);
  assert.match(app, /sandbox/);

  const serverSource = await fs.readFile(SERVER, "utf8");
  const agentSource = await fs.readFile(AGENT, "utf8");
  for (const source of [serverSource, agentSource, app]) {
    assert.equal(source.includes("apps/fast-preview-lab"), false);
    assert.equal(source.includes("apps/minecraft-lab"), false);
  }
  for (const name of [
    "listExperiments",
    "getExperiment",
    "getPackSnapshotFile",
    "getBlockVolume",
    "listWriteHistory",
    "watchExperiments",
    "getStoreDiagnostics",
    "saveExperiment",
    "saveBlockVolume",
    "declareSeeds",
    "saveSeedFailure",
    "updateNotes",
    "saveSessionPointer",
  ]) {
    assert.match(serverSource, new RegExp(name));
  }

  const sandboxBackup = await backupDir(SANDBOX);
  const productionBefore = await productionSnapshot();
  const port = 18766;
  const demo = await startDemo(port);
  const base = demo.url;

  try {
    const page = await fetch(base);
    const pageText = await page.text();
    assert.equal(page.status, 200);
    assert.match(pageText, /REAL STORE — READ ONLY/);
    assert.match(pageText, /Experiment List/);

    const defaults = await api(base, "/api/defaults");
    assert.equal(defaults.storePath, PRODUCTION);
    assert.equal(defaults.mode, "real-read-only");
    assert.equal(defaults.banner, "REAL STORE — READ ONLY");
    assert.equal(defaults.sandboxStorePath, SANDBOX);

    const listed = await api(base, "/api/list", { storePath: PRODUCTION, filter: "" });
    assert.equal(listed.ok, true, listed.failure?.message);
    assert.equal(Array.isArray(listed.experiments), true);
    assert.equal(
      listed.experiments.some((row) => String(row.idea || "").includes("FIXTURE STARTER")),
      false,
    );
    if (!productionBefore.exists || productionBefore.names.length === 0) {
      assert.equal(listed.experiments.length, 0);
    }

    const refused = await api(base, "/api/save-experiment", {
      mode: "real-read-only",
      storePath: PRODUCTION,
      idea: IDEA,
      packSnapshotFolder: COMPLETE,
      notes: "",
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.failure.code, "demo-read-only");

    await api(base, "/api/reset-sandbox", { confirm: true });

    const pack = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-demo-pack-"));
    await copyDir(COMPLETE, pack);
    const volumeDir = await fs.mkdtemp(path.join(os.tmpdir(), "experiment-demo-vol-"));

    const saved = await api(base, "/api/save-experiment", {
      mode: "sandbox",
      storePath: SANDBOX,
      idea: IDEA,
      packSnapshotFolder: pack,
      notes: "sandbox note",
      idempotencyKey: "demo-save-1",
    });
    assert.equal(saved.ok, true, saved.failure?.message);
    assert.ok(saved.writeStates.includes("accepted"));
    assert.ok(saved.writeStates.includes("queued"));
    assert.ok(saved.writeStates.includes("durable"));
    assert.equal(saved.intermediateState, "durable");

    const retry = await api(base, "/api/save-experiment", {
      mode: "sandbox",
      storePath: SANDBOX,
      idea: IDEA,
      packSnapshotFolder: pack,
      notes: "sandbox note",
      idempotencyKey: "demo-save-1",
    });
    assert.equal(retry.ok, true, retry.failure?.message);
    assert.equal(retry.experimentId, saved.experimentId);

    const sandboxList = await api(base, "/api/list", { storePath: SANDBOX, filter: "" });
    assert.equal(sandboxList.experiments.some((row) => row.experimentId === saved.experimentId), true);
    const filtered = await api(base, "/api/list", { storePath: SANDBOX, filter: "isolation demo" });
    assert.equal(filtered.experiments.length >= 1, true);
    const cleared = await api(base, "/api/list", { storePath: SANDBOX, filter: "" });
    assert.equal(cleared.experiments.length >= filtered.experiments.length, true);

    const declared = await api(base, "/api/declare-seeds", {
      mode: "sandbox",
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      seedList: ["1", "2", "3", "4", "5", "6", "7", "8"],
      idempotencyKey: "demo-declare-1",
    });
    assert.equal(declared.ok, true, declared.failure?.message);

    for (const seed of ["1", "2", "3", "4", "5", "6"]) {
      const volumeFile = await volumeFileForSeed(seed, volumeDir);
      const volume = await api(base, "/api/save-volume", {
        mode: "sandbox",
        storePath: SANDBOX,
        experimentId: saved.experimentId,
        seed,
        volumeFilePath: volumeFile,
        idempotencyKey: `demo-vol-${seed}`,
      });
      assert.equal(volume.ok, true, volume.failure?.message);
    }
    const failed = await api(base, "/api/fail-seed", {
      mode: "sandbox",
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      seed: "7",
      reason: `pack snapshot ${saved.packSnapshotPath}, seed 7, region spawn, generator exited`,
      idempotencyKey: "demo-fail-7",
    });
    assert.equal(failed.ok, true, failed.failure?.message);

    const record = await api(base, "/api/get", { storePath: SANDBOX, experimentId: saved.experimentId });
    assert.equal(record.ok, true, record.failure?.message);
    assert.equal(record.idea, IDEA);
    assert.ok(record.packFiles.length > 0);
    const finished = record.seedTable.filter((row) => row.status === "finished");
    const failedRows = record.seedTable.filter((row) => row.status === "failed");
    const missing = record.seedTable.filter((row) => row.status === "missing");
    assert.equal(finished.length, 6);
    assert.equal(failedRows.length, 1);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].seed, "8");
    assert.match(failedRows[0].failureReason, /seed 7/);

    const packFile = await api(base, "/api/pack-file", {
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      fileName: record.packFiles[0].relativePath,
    });
    assert.equal(packFile.ok, true, packFile.failure?.message);
    assert.ok(packFile.contents);

    const volumeRead = await api(base, "/api/volume", {
      storePath: SANDBOX,
      volumeId: finished[0].volumeId,
    });
    assert.equal(volumeRead.ok, true, volumeRead.failure?.message);
    assert.equal(volumeRead.seed, finished[0].seed);

    const notes = await api(base, "/api/update-notes", {
      mode: "sandbox",
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      notes: "seed 1 looks closest",
      idempotencyKey: "demo-notes-1",
    });
    assert.equal(notes.ok, true, notes.failure?.message);

    const pointer = await api(base, "/api/save-pointer", {
      mode: "sandbox",
      storePath: SANDBOX,
      experimentId: saved.experimentId,
      seed: "1",
      worldPath: "/worlds/demo-sandbox",
      clientOrServer: "server",
      sessionMode: "server",
      outcome: "stopped",
      idempotencyKey: "demo-pointer-1",
    });
    assert.equal(pointer.ok, true, pointer.failure?.message);
    const afterPointer = await api(base, "/api/get", {
      storePath: SANDBOX,
      experimentId: saved.experimentId,
    });
    assert.equal(afterPointer.sessionPointers.length, 1);
    assert.equal(afterPointer.sessionPointers[0].worldPath, "/worlds/demo-sandbox");
    assert.equal(afterPointer.sessionPointers[0].mode, "server");
    assert.equal(afterPointer.sessionPointers[0].outcome, "stopped");
    assert.equal(afterPointer.sessionPointers[0].seed, "1");
    assert.ok(afterPointer.sessionPointers[0].startedAt);

    const history = await api(base, "/api/history", { storePath: SANDBOX });
    assert.equal(history.ok, true, history.failure?.message);
    assert.ok(history.entries.some((entry) => entry.sequenceNumber === 1));
    assert.ok(history.entries.some((entry) => entry.experimentId === saved.experimentId));

    const watched = await api(base, "/api/watch", { storePath: SANDBOX });
    assert.equal(watched.ok, true, watched.failure?.message);
    const extra = await api(base, "/api/save-experiment", {
      mode: "sandbox",
      storePath: SANDBOX,
      idea: "second sandbox idea",
      packSnapshotFolder: pack,
      notes: "",
      idempotencyKey: "demo-save-2",
    });
    assert.equal(extra.ok, true, extra.failure?.message);
    await sleep(80);
    const events = await api(base, "/api/events");
    assert.ok(events.events.some((event) => event.event === "experiment-saved"));
    const lastSeen = events.lastReceivedSequence;
    const replay = await api(base, "/api/watch", {
      storePath: SANDBOX,
      lastSeenSequenceNumber: Math.max(0, lastSeen - 1),
    });
    assert.equal(replay.ok, true, replay.failure?.message);
    const replayed = await api(base, "/api/events");
    assert.ok(
      replayed.events.length > 0 ||
        replayed.events.some((event) => event.gap || event.event === "sequence-gap"),
    );

    const productionAfterSandbox = await listExperiments({ storePath: PRODUCTION, filter: "" });
    const productionAfterSnap = await productionSnapshot();
    assert.deepEqual(productionAfterSnap, productionBefore);
    assert.equal(
      (productionAfterSandbox.experiments || []).some((row) => row.experimentId === saved.experimentId),
      false,
    );

    const simulations = [
      "unknown-experiment-id",
      "missing-pack-snapshot-folder",
      "missing-volume-file",
      "unknown-volume-id",
      "missing-pack-file",
      "idempotent-retry",
      "overlapping-writes",
      "transient-disk-failure",
      "permanent-disk-failure",
      "crash-during-save",
      "background-compaction",
      "sequence-gap",
      "watch-reconnect",
      "sandbox-isolation",
    ];
    for (const name of simulations) {
      const simulated = await api(base, "/api/simulate", {
        name,
        storePath: SANDBOX,
        experimentId: saved.experimentId,
      });
      assert.equal(simulated.labeled, "SIMULATION", name);
      assert.equal(simulated.productionUnchanged, true, name);
      assert.ok(simulated.explanation, name);
    }

    const gapSim = await api(base, "/api/simulate", { name: "sequence-gap", storePath: SANDBOX });
    assert.ok(gapSim.result.history.entries.some((entry) => entry.gap));

    const resetSandboxDenied = await api(base, "/api/reset-sandbox", { confirm: false });
    assert.equal(resetSandboxDenied.ok, false);
    const stillThere = await api(base, "/api/get", {
      storePath: SANDBOX,
      experimentId: saved.experimentId,
    });
    assert.equal(stillThere.ok, true);

    const agentList = await runAgent(["list", "--sandbox"]);
    assert.equal(agentList.code, 0, agentList.stderr);
    const agentListed = JSON.parse(agentList.stdout);
    assert.equal(agentListed.ok, true);
    assert.equal(agentListed.storePath, SANDBOX);
    const agentGet = await runAgent(["get", "--sandbox", "--id", saved.experimentId]);
    assert.equal(agentGet.code, 0, agentGet.stderr);
    const agentRecord = JSON.parse(agentGet.stdout);
    assert.equal(agentRecord.experimentId, saved.experimentId);
    assert.equal(agentRecord.idea, IDEA);

    const agentWriteProd = await runAgent([
      "save",
      "--idea",
      "should refuse",
      "--pack",
      pack,
    ]);
    assert.notEqual(agentWriteProd.code, 0);
    const refusedAgent = JSON.parse(agentWriteProd.stdout);
    assert.equal(refusedAgent.failure.code, "demo-read-only");

    const agentSave = await runAgent([
      "save",
      "--sandbox",
      "--idea",
      "agent sandbox hills",
      "--pack",
      pack,
      "--notes",
      "from demo-agent",
      "--key",
      "agent-save-1",
    ]);
    assert.equal(agentSave.code, 0, agentSave.stderr);
    const agentSaved = JSON.parse(agentSave.stdout);
    assert.equal(agentSaved.ok, true, agentSaved.failure?.message);
    assert.equal(agentSaved.storePath, SANDBOX);

    const productionList = await runAgent(["list"]);
    const productionListed = JSON.parse(productionList.stdout);
    assert.equal(productionListed.storePath, PRODUCTION);
    assert.equal(
      (productionListed.experiments || []).some((row) => row.experimentId === agentSaved.experimentId),
      false,
    );

    const resetSandbox = await api(base, "/api/reset-sandbox", { confirm: true });
    assert.equal(resetSandbox.ok, true);
    const afterResetSandbox = await api(base, "/api/list", { storePath: SANDBOX, filter: "" });
    assert.equal(afterResetSandbox.experiments.length, 0);
    const productionAfterReset = await productionSnapshot();
    assert.deepEqual(productionAfterReset, productionBefore);

    await fs.rm(pack, { recursive: true, force: true });
    await fs.rm(volumeDir, { recursive: true, force: true });
  } finally {
    await stopDemo(demo.child);
    await restoreDir(SANDBOX, sandboxBackup);
  }
});

test("make demo prints the inspector URL", { timeout: 20_000 }, async () => {
  const child = spawn("make", ["-C", PACKAGE_ROOT, "demo"], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, EXPERIMENT_STORE_DEMO_PORT: "18767" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`make demo did not print a URL: ${stdout}`)), 10_000);
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
        const match = stdout.match(/Isolation Demo: (http:\/\/127\.0\.0\.1:\d+\/)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.on("error", reject);
    });
    const page = await fetch(url);
    const text = await page.text();
    assert.equal(page.status, 200);
    assert.match(text, /REAL STORE — READ ONLY/);
    assert.match(text, /id="tab-experiments"/);
  } finally {
    child.kill("SIGTERM");
  }
});
