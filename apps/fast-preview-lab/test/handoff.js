import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openTempStore } from "../../../packages/datastore/experiment-store/index.js";
import { startServer as startMinecraftLab } from "../../../apps/minecraft-lab/src/server.js";
import {
  getExperiment,
  handOffToMinecraftLab,
  handoffEvents,
  handoffStatus,
  listExperiments,
  resetHandoffState,
  resetIdeaBench,
  saveExperiment,
  stopStartedMinecraftLab,
  writeBiomePack,
} from "../src/operations.js";
import { startServer } from "../src/server.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "26.4.1";
const HILL_IDEA = "hills a bit steeper and closer than vanilla hills, grass on top.";
const BIG_SEED = "9223372036854775807";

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

function parseAgentJson(output) {
  const start = output.indexOf("{");
  if (start < 0) throw new Error(`Agent output did not contain JSON:\n${output}`);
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

function runAgent(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(`make -s -C ${APP_ROOT} agent ARGS=${JSON.stringify(args)}`, {
      shell: true,
      env: { ...process.env, ...env },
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
    notes: "handoff notes",
    idempotencyKey: key,
    minecraftVersion: VERSION,
    biomeName: written.biomeName,
  });
  assert.equal(saved.ok, true, saved.failure?.message);
  return { written, saved };
}

async function withMinecraftLab(storePath, run) {
  const previousStore = process.env.MINECRAFT_LAB_STORE;
  const previousOpen = process.env.MINECRAFT_LAB_NO_OPEN;
  const previousLabUrl = process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL;
  const previousNoOpen = process.env.FAST_PREVIEW_LAB_NO_OPEN;
  process.env.MINECRAFT_LAB_STORE = storePath;
  process.env.MINECRAFT_LAB_NO_OPEN = "1";
  process.env.FAST_PREVIEW_LAB_NO_OPEN = "1";
  const lab = await startMinecraftLab({ port: 0 });
  process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL = lab.url;
  try {
    await run(lab);
  } finally {
    await new Promise((resolve) => lab.server.close(resolve));
    if (previousStore == null) delete process.env.MINECRAFT_LAB_STORE;
    else process.env.MINECRAFT_LAB_STORE = previousStore;
    if (previousOpen == null) delete process.env.MINECRAFT_LAB_NO_OPEN;
    else process.env.MINECRAFT_LAB_NO_OPEN = previousOpen;
    if (previousLabUrl == null) delete process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL;
    else process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL = previousLabUrl;
    if (previousNoOpen == null) delete process.env.FAST_PREVIEW_LAB_NO_OPEN;
    else process.env.FAST_PREVIEW_LAB_NO_OPEN = previousNoOpen;
  }
}

test("Open in Minecraft Lab appears on Preview, Seed Sweep, and Experiments", async () => {
  await withServer(async ({ url }) => {
    const html = await (await fetch(url)).text();
    assert.match(html, /id="preview-open-minecraft-lab"/);
    assert.match(html, /id="sweep-open-minecraft-lab"/);
    assert.match(html, /id="experiments-open-minecraft-lab"/);
    assert.equal((html.match(/Open in Minecraft Lab/g) || []).length >= 3, true);
    const previewJs = await fs.readFile(path.join(APP_ROOT, "public", "preview-ui.js"), "utf8");
    const sweepJs = await fs.readFile(path.join(APP_ROOT, "public", "sweep-ui.js"), "utf8");
    const experimentsJs = await fs.readFile(path.join(APP_ROOT, "public", "experiments-ui.js"), "utf8");
    assert.match(previewJs, /hand-off-to-minecraft-lab/);
    assert.match(sweepJs, /hand-off-to-minecraft-lab/);
    assert.match(experimentsJs, /hand-off-to-minecraft-lab/);
  });
});

test("handoff without a saved Experiment id is refused and the working pack stays", async () => {
  resetHandoffState();
  resetIdeaBench();
  const packFolder = await tempDir("fpl-handoff-working-");
  const refused = await handOffToMinecraftLab({
    packFolder,
    seed: "42",
    openBrowser: false,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.failure.code, "no-saved-experiment");
  assert.match(refused.failure.message, /no saved Experiment yet/);
  assert.equal(refused.packFolder, packFolder);
  assert.equal(refused.seed, "42");
  assert.equal(refused.packKept, true);
  assert.equal(handoffEvents().some((event) => event.event === "handoff-requested"), false);
});

test("saved Experiment id is confirmed with getExperiment, then Minecraft Lab opens that pack and seed", async () => {
  resetHandoffState();
  resetIdeaBench();
  const store = await openTempStore();
  const packFolder = await tempDir("fpl-handoff-pack-");
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "handoff-saved");
    await withMinecraftLab(store.storePath, async (lab) => {
      const handed = await handOffToMinecraftLab({
        storePath: store.storePath,
        experimentId: saved.experimentId,
        seed: BIG_SEED,
        packFolder,
        openBrowser: false,
      });
      assert.equal(handed.ok, true, handed.failure?.message);
      assert.equal(handed.experimentId, saved.experimentId);
      assert.equal(handed.seed, BIG_SEED);
      assert.equal(handed.packSnapshotPath, saved.packSnapshotPath);
      assert.equal(handed.copiedPackFiles, false);
      assert.equal(handed.startedMinecraftSession, false);
      assert.match(handed.minecraftLabUrl, new RegExp(`experimentId=${saved.experimentId}`));
      assert.match(handed.minecraftLabUrl, new RegExp(`seed=${BIG_SEED}`));

      const confirmed = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
      assert.equal(confirmed.ok, true, confirmed.failure?.message);
      assert.equal(confirmed.packSnapshotPath, saved.packSnapshotPath);

      const labScreen = await json(
        `${lab.url}/api/start-session?storePath=${encodeURIComponent(store.storePath)}&experimentId=${encodeURIComponent(saved.experimentId)}&seed=${encodeURIComponent(BIG_SEED)}`,
      );
      assert.equal(labScreen.body.handoff.loaded, true);
      assert.equal(labScreen.body.selectedExperiment.experimentId, saved.experimentId);
      assert.equal(labScreen.body.packFolder, saved.packSnapshotPath);
      assert.equal(labScreen.body.seed, BIG_SEED);
      assert.equal(handed.minecraftLab.packFolder, saved.packSnapshotPath);

      const html = await (await fetch(handed.minecraftLabUrl)).text();
      assert.match(html, /Start Session/);

      const events = handoffEvents();
      assert.equal(events.some((event) => event.event === "handoff-requested" && event.experimentId === saved.experimentId), true);
    });
  } finally {
    await closeStore(store);
  }
});

test("unknown Experiment id is named and Minecraft Lab does not invent a pack", async () => {
  resetHandoffState();
  const store = await openTempStore();
  const packFolder = await tempDir("fpl-handoff-missing-");
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "handoff-present");
    await withMinecraftLab(store.storePath, async (lab) => {
      const missing = await handOffToMinecraftLab({
        storePath: store.storePath,
        experimentId: "exp-handoff-missing",
        seed: "42",
        packFolder,
        openBrowser: false,
      });
      assert.equal(missing.ok, false);
      assert.equal(missing.failure.code, "experiment-not-found");
      assert.match(missing.failure.message, /exp-handoff-missing/);
      assert.equal(missing.packKept, true);
      assert.equal(missing.seed, "42");

      const labMiss = await json(`${lab.url}/api/handoff`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          storePath: store.storePath,
          experimentId: "exp-handoff-missing",
          seed: "42",
        }),
      });
      assert.equal(labMiss.body.handoff.missing, true);
      assert.equal(labMiss.body.selectedExperiment, null);
      assert.equal(labMiss.body.packFolder, "");
      assert.notEqual(labMiss.body.selectedExperiment?.experimentId, saved.experimentId);
      assert.match(labMiss.body.experimentFailure.message, /exp-handoff-missing|not found/i);
    });
  } finally {
    await closeStore(store);
  }
});

test("if Minecraft Lab cannot be started, the failure is named and pack and seed stay", async () => {
  resetHandoffState();
  const store = await openTempStore();
  const packFolder = await tempDir("fpl-handoff-nostart-");
  const previousUrl = process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL;
  const previousNoStart = process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_NO_START;
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "handoff-nostart");
    process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL = "http://127.0.0.1:1";
    process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_NO_START = "1";
    const failed = await handOffToMinecraftLab({
      storePath: store.storePath,
      experimentId: saved.experimentId,
      seed: "43",
      packFolder: saved.packSnapshotPath,
      openBrowser: false,
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.failure.code, "minecraft-lab-unavailable");
    assert.match(failed.failure.message, /could not be started|stay on this screen/i);
    assert.equal(failed.experimentId, saved.experimentId);
    assert.equal(failed.seed, "43");
    assert.equal(failed.packSnapshotPath, saved.packSnapshotPath);
    assert.equal(failed.packKept, true);
    assert.equal(failed.seedKept, true);
  } finally {
    if (previousUrl == null) delete process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL;
    else process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL = previousUrl;
    if (previousNoStart == null) delete process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_NO_START;
    else process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_NO_START = previousNoStart;
    await closeStore(store);
  }
});

test("this app does not call startMinecraftSession and does not copy pack files into Minecraft Lab", async () => {
  const files = [
    "src/handoff.js",
    "src/operations.js",
    "src/server.js",
    "src/agent.js",
    "public/preview-ui.js",
    "public/sweep-ui.js",
    "public/experiments-ui.js",
  ];
  for (const relative of files) {
    const text = await fs.readFile(path.join(APP_ROOT, relative), "utf8");
    assert.doesNotMatch(text, /startMinecraftSession/);
    assert.doesNotMatch(text, /packages\/lib\/minecraft-session/);
  }
  const handoffJs = await fs.readFile(path.join(APP_ROOT, "src", "handoff.js"), "utf8");
  assert.doesNotMatch(handoffJs, /copyFile|cp\(|packSnapshotFolder/);
  assert.match(handoffJs, /getExperiment/);
  assert.match(handoffJs, /searchParams\.set\("experimentId"/);
});

test("the agent path hands a saved id with no browser and prints a named failure", async () => {
  resetHandoffState();
  const store = await openTempStore();
  const packFolder = await tempDir("fpl-handoff-agent-");
  try {
    const { saved } = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "handoff-agent");
    await withMinecraftLab(store.storePath, async (lab) => {
      const handed = await runAgent(
        `handoff --id ${saved.experimentId} --seed 42 --store ${store.storePath}`,
        {
          FAST_PREVIEW_LAB_MINECRAFT_LAB_URL: lab.url,
          FAST_PREVIEW_LAB_NO_OPEN: "1",
          MINECRAFT_LAB_STORE: store.storePath,
        },
      );
      const body = parseAgentJson(handed.stdout);
      assert.equal(handed.code, 0, handed.output);
      assert.equal(body.ok, true, body.failure?.message);
      assert.equal(body.experimentId, saved.experimentId);
      assert.equal(body.seed, "42");

      const refused = await runAgent(`handoff --seed 42 --store ${store.storePath} --pack ${packFolder}`, {
        FAST_PREVIEW_LAB_NO_OPEN: "1",
      });
      const refusedBody = parseAgentJson(refused.stdout);
      assert.equal(refusedBody.ok, false);
      assert.equal(refusedBody.failure.code, "no-saved-experiment");
      assert.match(refusedBody.failure.message, /no saved Experiment yet/);
    });
  } finally {
    await closeStore(store);
  }
});

test("overlapping handoff requests are queued and none are dropped", async () => {
  resetHandoffState();
  const store = await openTempStore();
  const packFolder = await tempDir("fpl-handoff-queue-");
  try {
    const first = await saveHillExperiment(store.storePath, packFolder, HILL_IDEA, "handoff-queue-a");
    const secondPack = await tempDir("fpl-handoff-queue-b-");
    const second = await saveHillExperiment(
      store.storePath,
      secondPack,
      "hills a bit closer than vanilla hills, grass on top.",
      "handoff-queue-b",
    );
    await withMinecraftLab(store.storePath, async () => {
      const background = listExperiments({ storePath: store.storePath, background: true });
      const [one, two] = await Promise.all([
        handOffToMinecraftLab({
          storePath: store.storePath,
          experimentId: first.saved.experimentId,
          seed: "42",
          openBrowser: false,
        }),
        handOffToMinecraftLab({
          storePath: store.storePath,
          experimentId: second.saved.experimentId,
          seed: "43",
          openBrowser: false,
        }),
      ]);
      const listed = await background;
      assert.equal(listed.ok, true, listed.failure?.message);
      assert.equal(one.ok, true, one.failure?.message);
      assert.equal(two.ok, true, two.failure?.message);
      assert.equal(one.experimentId, first.saved.experimentId);
      assert.equal(two.experimentId, second.saved.experimentId);
      const events = handoffEvents().filter((event) => event.event === "handoff-requested");
      assert.equal(events.length, 2);
      const status = handoffStatus();
      assert.equal(status.queueDepth, 0);
    });
  } finally {
    await stopStartedMinecraftLab();
    await closeStore(store);
  }
});
