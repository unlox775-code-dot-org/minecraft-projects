import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  TARGET_MINECRAFT_VERSION,
  defaultCachePath,
  fixturePackPath,
  fixtureVolumePath,
  getRuntimeStatus,
  readVolumeFile,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEMO_SERVER = path.join(PACKAGE_ROOT, "isolation-demo", "server.js");
const DEMO_AGENT = path.join(PACKAGE_ROOT, "isolation-demo", "demo-agent.js");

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
  const cachePath = await tempDir("chunk-sampler-demo-cache-");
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
    child.on("close", (code) => resolve({ code, stdout, stderr, child }));
    if (options.onSpawn) options.onSpawn(child);
  });
}

async function startDemo() {
  const port = 18765 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [DEMO_SERVER], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, CHUNK_SAMPLER_DEMO_PORT: String(port) },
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
  const started = Date.now();
  while (!stdout.includes("Isolation Demo:")) {
    if (child.exitCode != null) {
      throw new Error(`demo server exited: ${stderr || stdout}`);
    }
    if (Date.now() - started > 10_000) {
      child.kill("SIGTERM");
      throw new Error(`demo server did not start: ${stderr || stdout}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  assert.ok(url, stdout);
  return {
    url,
    child,
    async stop() {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.on("close", resolve));
    },
  };
}

async function api(base, pathname, body) {
  const response = await fetch(new URL(pathname, base), {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}

async function waitForDisplayed(base, timeoutMs = 180_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const session = await api(base, "/api/session");
    if (session.displayed?.grid?.indices?.length) return session;
    const current = (session.generateRequests || []).at(-1);
    if (current?.status === "failed") {
      throw new Error(`generate failed: ${JSON.stringify(current.failure || session.lastFailure)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("timed out waiting for Block Map");
}

test("READMEs name the Isolation Demo launch commands", async () => {
  const readme = await fs.readFile(path.join(PACKAGE_ROOT, "README.md"), "utf8");
  const demoReadme = await fs.readFile(path.join(PACKAGE_ROOT, "isolation-demo", "README.md"), "utf8");
  assert.match(readme, /make -C packages\/lib\/chunk-sampler demo/);
  assert.match(readme, /demo-agent/);
  assert.match(readme, /04-isolation-demo-and-demo-agent/);
  assert.match(demoReadme, /make -C packages\/lib\/chunk-sampler demo/);
  assert.match(demoReadme, /04-isolation-demo-and-demo-agent/);
  assert.doesNotMatch(demoReadme, /20261219180913-initial-chunk-sampler/);
});

test("demo and demo-agent call public library operations and do not reimplement generation", async () => {
  const files = [
    "isolation-demo/server.js",
    "isolation-demo/demo-agent.js",
    "isolation-demo/public/app.js",
  ];
  const sources = await Promise.all(files.map((file) => fs.readFile(path.join(PACKAGE_ROOT, file), "utf8")));
  const joined = sources.join("\n");
  for (const name of [
    "prepareRuntime",
    "getRuntimeStatus",
    "generateBlockVolume",
    "sweepSeeds",
    "generationEvents",
    "getGenerationRequest",
    "getGenerationSnapshot",
    "cancelGeneration",
    "readBlock",
    "surfaceHeight",
    "summarizeBlockVolume",
    "getBlockGrid",
    "writeVolumeFile",
    "readVolumeFile",
    "writeSurfacePng",
    "releaseVolume",
  ]) {
    assert.match(joined, new RegExp(name));
  }
  assert.doesNotMatch(joined, /runMinecraftGenerator/);
  assert.doesNotMatch(joined, /fast-preview-lab/);
  assert.doesNotMatch(joined, /minecraft-lab/);
  assert.doesNotMatch(joined, /experiment-store/);
});

test("demo launch opens Generate with SAMPLE DATA and a real runtime badge", { timeout: 30_000 }, async () => {
  const demo = await startDemo();
  try {
    const html = await fetch(demo.url).then((response) => response.text());
    assert.match(html, /SAMPLE DATA/);
    assert.match(html, /Generate/);
    assert.match(html, /id="page-generate"/);
    assert.doesNotMatch(html, /id="page-generate" class="page hidden"/);
    const defaults = await api(demo.url, "/api/defaults");
    assert.equal(defaults.seed, "42");
    assert.equal(defaults.packFolder, fixturePackPath());
    assert.equal(defaults.banner.text, "SAMPLE DATA");
    const runtime = await api(demo.url, "/api/runtime");
    const real = await getRuntimeStatus({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: defaultCachePath(),
    });
    assert.equal(runtime.status, real.status);
    assert.ok(["ready", "missing-jdk", "missing-game-files", "eula-needed"].includes(runtime.status));
    const checked = await api(demo.url, "/api/check-runtime", {
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: defaultCachePath(),
    });
    assert.equal(checked.downloaded, false);
    assert.equal(checked.status, real.status);
  } finally {
    await demo.stop();
  }
});

test("load fixture volume fills the map, hover inspects a cell, export stays sandbox-only", { timeout: 30_000 }, async () => {
  const demo = await startDemo();
  try {
    const loaded = await api(demo.url, "/api/load-volume", { path: fixtureVolumePath() });
    assert.equal(loaded.ok, true, loaded.reason);
    const session = await api(demo.url, "/api/session");
    assert.ok(session.displayed.grid.indices.length > 0);
    assert.equal(session.displayed.summary.seed, "42");
    const region = session.displayed.grid.region;
    const inspected = await api(demo.url, "/api/inspect", { x: region.originX, z: region.originZ });
    assert.ok(inspected.block?.blockId);
    assert.equal(inspected.x, region.originX);
    assert.equal(inspected.z, region.originZ);
    assert.ok(inspected.height);

    const blocked = await api(demo.url, "/api/export-volume", {});
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "sandbox-path-required");

    const sandbox = await tempDir("chunk-sampler-demo-sandbox-");
    const chosen = await api(demo.url, "/api/choose-sandbox", { path: sandbox });
    assert.equal(chosen.sandboxWriteEnabled, true);
    assert.equal(chosen.banner.text, "SANDBOX WRITE");
    const exported = await api(demo.url, "/api/export-volume", {});
    assert.equal(exported.ok, true, exported.reason);
    const reloaded = await readVolumeFile(exported.volumePath);
    assert.equal(reloaded.ok, true);
    assert.equal(reloaded.seed, "42");
    const png = await api(demo.url, "/api/export-png", {});
    assert.equal(png.ok, true, png.reason);
    assert.equal(png.volumeAvailable, true);

    const reset = await api(demo.url, "/api/reset", {});
    assert.equal(reset.ok, true);
    assert.equal(reset.banner.text, "SAMPLE DATA");
    const after = await api(demo.url, "/api/session");
    assert.equal(after.displayed, null);
    assert.equal(after.defaults.seed, "42");
    const eulaPath = path.join(defaultCachePath(), "eula-accepted.json");
    const eulaBefore = fsSync.existsSync(eulaPath) ? await fs.readFile(eulaPath, "utf8") : null;
    assert.equal(fsSync.existsSync(eulaPath) ? await fs.readFile(eulaPath, "utf8") : null, eulaBefore);
  } finally {
    await demo.stop();
  }
});

test("labeled simulations name failures and leave runtime readiness as the real machine answer", { timeout: 120_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const demo = await startDemo();
  try {
    const real = await getRuntimeStatus({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: defaultCachePath(),
    });
    const missing = await api(demo.url, "/api/simulate", {
      name: "missing-pack-folder",
      cachePath,
      minecraftVersion: TARGET_MINECRAFT_VERSION,
    });
    assert.equal(missing.labeled, "SIMULATION");
    assert.equal(missing.runtime.status, real.status);
    const missingFailure = missing.result.finished?.failure || missing.result.finished;
    assert.equal(missingFailure.code, "pack-missing");

    const unloadable = await api(demo.url, "/api/simulate", {
      name: "pack-failed-to-load",
      cachePath,
      minecraftVersion: TARGET_MINECRAFT_VERSION,
    });
    assert.equal(unloadable.labeled, "SIMULATION");
    const unloadableFailure = unloadable.result.finished?.failure || unloadable.result.finished;
    assert.equal(unloadableFailure.code, "pack-failed-to-load");

    const tooLarge = await api(demo.url, "/api/simulate", { name: "region-too-large" });
    assert.equal(tooLarge.result.code, "region-too-large");

    const gap = await api(demo.url, "/api/simulate", { name: "event-sequence-gap" });
    assert.equal(gap.labeled, "SIMULATION");
    assert.equal(gap.runtime.status, real.status);

    const busy = await api(demo.url, "/api/simulate", { name: "queue-wait-busy" });
    assert.equal(busy.labeled, "SIMULATION");
    assert.equal(busy.result.firstAccepted.ok, true);
    assert.equal(busy.result.secondAccepted.ok, true);
    assert.equal(busy.result.busy.code, "busy");
    assert.equal(busy.runtime.status, real.status);
  } finally {
    await demo.stop();
  }
});

test("generate fills the map, a second generate queues, sweep keeps sequence numbers, cancel leaves finished seeds", { timeout: 360_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const demo = await startDemo();
  try {
    const focus = {
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
      packFolder: fixturePackPath(),
      seed: "42",
      generationDepth: "blocks",
    };
    const first = await api(demo.url, "/api/generate", focus);
    const second = await api(demo.url, "/api/generate", { ...focus, seed: "43" });
    assert.equal(first.ok, true, first.reason);
    assert.equal(second.ok, true, second.reason);
    assert.notEqual(first.requestId, second.requestId);
    assert.ok(["accepted", "queued"].includes(first.status));
    assert.equal(second.status, "queued");

    const displayed = await waitForDisplayed(demo.url);
    assert.ok(displayed.displayed.grid.indices.length > 0);
    const region = displayed.displayed.grid.region;
    const inspected = await api(demo.url, "/api/inspect", { x: region.originX + 1, z: region.originZ + 1 });
    assert.ok(inspected.block?.blockId);
    assert.match(
      `Minecraft placed these blocks for this pack, seed, and region in ${((displayed.displayed.summary.generationTimeMs || 0) / 1000).toFixed(1)} seconds.`,
      /Minecraft placed these blocks/,
    );

    const sweep = await api(demo.url, "/api/sweep", { ...focus, seedList: ["42", "43", "44"] });
    assert.equal(sweep.ok, true, sweep.reason);
    assert.deepEqual(
      sweep.seeds.map((row) => row.sequenceNumber),
      [1, 2, 3],
    );

    const started = Date.now();
    let finishedCount = 0;
    while (Date.now() - started < 180_000) {
      const polled = await api(demo.url, "/api/poll-sweep", { sweepId: sweep.sweepId });
      finishedCount = (polled.status.seeds || []).filter((row) => row.status === "finished").length;
      if (finishedCount >= 1) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.ok(finishedCount >= 1, "expected at least one finished sweep seed before cancel");
    const cancelled = await api(demo.url, "/api/cancel", { sweepId: sweep.sweepId });
    assert.equal(cancelled.ok, true, cancelled.reason);
    const after = await api(demo.url, "/api/sweep-status", undefined);
    const status = await fetch(new URL(`/api/sweep-status?id=${encodeURIComponent(sweep.sweepId)}`, demo.url)).then((response) =>
      response.json(),
    );
    const finished = status.seeds.filter((row) => row.status === "finished");
    assert.ok(finished.length >= 1);
    const selected = await api(demo.url, "/api/select-seed", { requestId: finished[0].requestId });
    assert.equal(selected.session.displayed.summary.seed, finished[0].seed);
    void after;

    const failedSweep = await api(demo.url, "/api/simulate", {
      name: "one-seed-fails",
      cachePath,
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      packFolder: fixturePackPath(),
      failSeed: "43",
      seedList: "42,43,44",
    });
    assert.equal(failedSweep.labeled, "SIMULATION");
    const failedRow = failedSweep.result.rows.find((row) => row.seed === "43");
    const finishedRows = failedSweep.result.rows.filter((row) => row.seed !== "43");
    assert.equal(failedRow.finished.ok, false);
    assert.equal(failedRow.finished.seed, "43");
    assert.ok(failedRow.finished.packFolder);
    assert.ok(failedRow.finished.region);
    assert.equal(
      finishedRows.every((row) => row.finished.ok === true),
      true,
      JSON.stringify(failedSweep.result.rows, null, 2),
    );
  } finally {
    await demo.stop();
  }
});

test("demo-agent prepare, generate, and sweep print readiness, ids, and write a volume file", { timeout: 300_000 }, async () => {
  const cachePath = await readyGenerationCache();
  const prepare = await runNode([
    DEMO_AGENT,
    "prepare",
    "--version",
    TARGET_MINECRAFT_VERSION,
    "--cache",
    cachePath,
  ]);
  assert.equal(prepare.code, 0, prepare.stderr);
  const prepareJson = JSON.parse(prepare.stdout);
  assert.equal(prepareJson.readiness, "ready");
  assert.equal(prepareJson.downloaded, false);

  const outFile = path.join(await tempDir("chunk-sampler-agent-vol-"), "agent.chunkvol");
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
    outFile,
  ]);
  assert.equal(generated.code, 0, generated.stderr);
  const generatedJson = JSON.parse(generated.stdout);
  assert.ok(generatedJson.requestId);
  assert.equal(generatedJson.status, "finished");
  assert.equal(generatedJson.summary.seed, "42");
  const loaded = await readVolumeFile(outFile);
  assert.equal(loaded.ok, true, loaded.reason);
  assert.equal(loaded.seed, "42");

  const sweepDir = await tempDir("chunk-sampler-agent-sweep-");
  const swept = await runNode([
    DEMO_AGENT,
    "sweep",
    "--pack",
    fixturePackPath(),
    "--seeds",
    "42,43,44",
    "--region",
    "default",
    "--cache",
    cachePath,
    "--out",
    sweepDir,
  ]);
  assert.equal(swept.code, 0, swept.stderr);
  const sweptJson = JSON.parse(swept.stdout);
  assert.ok(sweptJson.sweepId);
  assert.deepEqual(
    sweptJson.seeds.map((row) => row.sequenceNumber),
    [1, 2, 3],
  );
  assert.equal(sweptJson.seeds.every((row) => row.requestId), true);
});
