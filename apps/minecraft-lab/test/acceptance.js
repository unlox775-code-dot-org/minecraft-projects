import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import test from "node:test";
import { openTempStore } from "../../../packages/datastore/experiment-store/index.js";
import { startServer } from "../src/server.js";
import {
  acceptLabEula,
  checkRuntime,
  downloadMissingGameFiles,
  listSavedExperiments,
  loadExperimentForSession,
  readPackForSession,
  startSessionScreen,
} from "../src/operations.js";
import {
  APP_ROOT,
  COMPLETE_PACK,
  REPO_ROOT,
  UNLOADABLE_PACK,
  VERSION,
  saveFixtureExperiment,
  tempDir,
  waitForLine,
  writeDummyGameFiles,
} from "./helpers.mjs";

async function json(url, options) {
  const response = await fetch(url, options);
  return { status: response.status, body: await response.json() };
}

async function withServer(run, env = {}) {
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  const started = await startServer({ port: 0 });
  try {
    await run(started);
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("make run opens Start Session on a desktop browser", async () => {
  const child = spawn("make", ["-C", APP_ROOT, "run"], {
    env: {
      ...process.env,
      PORT: "0",
      MINECRAFT_LAB_NO_OPEN: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const output = await waitForLine(child, /Open http:\/\/127\.0\.0\.1:\d+/);
    assert.match(output, /First screen: Start Session/);
    const url = output.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
    const page = await fetch(url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /data-first-screen="start-session"/);
    assert.match(html, /<h1>Start Session<\/h1>/);
    assert.match(html, /REAL EXPERIMENTS/);
    assert.match(html, /LIVE SESSION/);
    assert.match(html, /REAL MACHINE/);
    const css = await fs.readFile(path.join(APP_ROOT, "public", "styles.css"), "utf8");
    assert.match(css, /min-width:\s*1280px/);
    assert.match(css, /min-height:\s*800px/);
  } finally {
    child.kill("SIGTERM");
  }
});

test("empty store asks for a pack folder and shows no fixture pack", async () => {
  const store = await openTempStore();
  try {
    const screen = await startSessionScreen({ storePath: store.storePath });
    assert.equal(screen.emptyStore, true);
    assert.equal(screen.packFolder, "");
    assert.equal(screen.fixturePack, null);
    assert.match(screen.emptyStoreMessage, /pack folder/i);
    assert.equal(screen.selectedExperiment, null);
    assert.equal(screen.startEnabled, false);
    const listed = await listSavedExperiments(store.storePath, "");
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.experiments, []);
  } finally {
    await store.close();
  }
});

test("latest saved Experiment is already selected", async () => {
  const store = await openTempStore();
  try {
    await saveFixtureExperiment(store.storePath, { idea: "older hills", key: "older" });
    const latest = await saveFixtureExperiment(store.storePath, { idea: "newest steep hills", key: "newest" });
    const screen = await startSessionScreen({ storePath: store.storePath });
    assert.equal(screen.selectedExperiment.experimentId, latest.experimentId);
    assert.equal(screen.selectedExperiment.idea, "newest steep hills");
    assert.equal(screen.packFolder, latest.packSnapshotPath);
    assert.equal(screen.experiments[0].experimentId, latest.experimentId);
    const loaded = await loadExperimentForSession(store.storePath, latest.experimentId);
    assert.equal(loaded.ok, true);
    assert.equal(loaded.packSnapshotPath, latest.packSnapshotPath);
  } finally {
    await store.close();
  }
});

test("missing Experiment id is named and does not invent a pack", async () => {
  const store = await openTempStore();
  try {
    await saveFixtureExperiment(store.storePath, { idea: "saved hills", key: "saved" });
    const screen = await startSessionScreen({
      storePath: store.storePath,
      experimentId: "exp-missing",
    });
    assert.equal(screen.startEnabled, false);
    assert.equal(screen.experimentFailure.code, "experiment-not-found");
    assert.equal(screen.packFolder, "");
    assert.equal(screen.selectedExperiment, null);
  } finally {
    await store.close();
  }
});

test("Runtime Setup names missing JDK, missing game files, or EULA, and recheck does not download", async () => {
  const missingJdk = await checkRuntime(VERSION, await tempDir("minecraft-lab-jdk-"), {
    jdkPath: path.join(await tempDir("no-jdk-"), "missing-java"),
  });
  assert.equal(missingJdk.ready, false);
  assert.equal(missingJdk.status, "missing-jdk");
  assert.equal(missingJdk.missing, "missing JDK");

  const emptyCache = await tempDir("minecraft-lab-empty-cache-");
  const missingJars = await checkRuntime(VERSION, emptyCache);
  assert.equal(missingJars.ready, false);
  assert.equal(missingJars.status, "missing-jars");
  assert.equal(missingJars.missing, "missing game files");
  const rechecked = await checkRuntime(VERSION, emptyCache);
  assert.equal(rechecked.status, "missing-jars");
  assert.equal(fsSync.existsSync(path.join(emptyCache, "versions", VERSION, "server.jar")), false);

  const eulaCache = await tempDir("minecraft-lab-eula-");
  await writeDummyGameFiles(eulaCache, { eula: false });
  const eulaNeeded = await checkRuntime(VERSION, eulaCache);
  assert.equal(eulaNeeded.status, "eula-needed");
  assert.equal(eulaNeeded.missing, "EULA needed");

  const refused = await acceptLabEula(eulaCache, false);
  assert.equal(refused.ok, false);
  assert.equal(refused.failure.code, "eula-not-confirmed");
  assert.equal(fsSync.existsSync(path.join(eulaCache, "eula-accepted.json")), false);

  const accepted = await acceptLabEula(eulaCache, true);
  assert.equal(accepted.ok, true);
  assert.equal(fsSync.existsSync(path.join(eulaCache, "eula-accepted.json")), true);
});

test("download writes only the named gitignored cache", { timeout: 180_000 }, async () => {
  const cachePath = await tempDir("minecraft-lab-download-");
  const before = await checkRuntime(VERSION, cachePath);
  assert.equal(before.status, "missing-jars");
  const downloaded = await downloadMissingGameFiles(VERSION, cachePath);
  assert.equal(downloaded.jarsPresent, true, downloaded.help);
  assert.equal(fsSync.existsSync(path.join(cachePath, "versions", VERSION, "server.jar")), true);
  const git = spawn("git", ["-C", REPO_ROOT, "status", "--porcelain", "--", cachePath, "apps/minecraft-lab"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = await new Promise((resolve) => {
    let text = "";
    git.stdout.on("data", (chunk) => {
      text += chunk.toString("utf8");
    });
    git.on("close", () => resolve(text));
  });
  assert.equal(output.includes(".jar"), false);
});

test("Start stays off until inspection returns a completed loadable pack, with biome name omitted", async () => {
  const unloadable = await readPackForSession(VERSION, UNLOADABLE_PACK);
  assert.equal(unloadable.biomeName, null);
  assert.equal(unloadable.completeForLaunch, true);
  assert.equal(unloadable.loadable, false);
  assert.equal(unloadable.canStart, false);
  assert.ok(unloadable.missingReferences.includes("workshop:missing_hill_feature"));
  assert.match(unloadable.failure.message, /unloadable-missing-feature|missing/i);

  const loadable = await readPackForSession(VERSION, COMPLETE_PACK);
  assert.equal(loadable.canStart, true);
  assert.equal(loadable.loadable, true);
  assert.equal(loadable.completeForLaunch, true);
  assert.ok(loadable.packContentHash);

  const store = await openTempStore();
  const cachePath = await tempDir("minecraft-lab-inspect-runtime-");
  await writeDummyGameFiles(cachePath, { eula: true });
  try {
    const blocked = await startSessionScreen({
      storePath: store.storePath,
      cachePath,
      packFolder: UNLOADABLE_PACK,
    });
    assert.equal(blocked.startEnabled, false);
    const ready = await startSessionScreen({
      storePath: store.storePath,
      cachePath,
      packFolder: COMPLETE_PACK,
    });
    assert.equal(ready.inspection.canStart, true);
    assert.equal(ready.runtime.ready, true);
    assert.equal(ready.startEnabled, true);
  } finally {
    await store.close();
  }
});

test("changing pack folder or Minecraft version re-runs inspection", async () => {
  const first = await readPackForSession(VERSION, COMPLETE_PACK);
  const second = await readPackForSession(VERSION, UNLOADABLE_PACK);
  assert.notEqual(first.packFolder, second.packFolder);
  assert.equal(first.canStart, true);
  assert.equal(second.canStart, false);
  const store = await openTempStore();
  try {
    const screen = await startSessionScreen({
      storePath: store.storePath,
      packFolder: COMPLETE_PACK,
    });
    assert.equal(screen.inspection.packFolder, COMPLETE_PACK);
    const changed = await startSessionScreen({
      storePath: store.storePath,
      packFolder: UNLOADABLE_PACK,
      clearExperiment: true,
    });
    assert.equal(changed.inspection.packFolder, UNLOADABLE_PACK);
    assert.equal(changed.startEnabled, false);
    const versionChanged = await startSessionScreen({
      storePath: store.storePath,
      packFolder: COMPLETE_PACK,
      minecraftVersion: "26.4",
      clearExperiment: true,
    });
    assert.equal(versionChanged.inspection.minecraftVersion, "26.4");
    assert.notEqual(versionChanged.inspection.inspectedAt, changed.inspection.inspectedAt);
  } finally {
    await store.close();
  }
});

test("REAL and LIVE banners, later-spec controls, no Isolation Demo, producer imports, README", async () => {
  const html = await fs.readFile(path.join(APP_ROOT, "public", "index.html"), "utf8");
  assert.match(html, /REAL EXPERIMENTS/);
  assert.match(html, /REAL PACK/);
  assert.match(html, /REAL SESSION/);
  assert.match(html, /LIVE SESSION/);
  assert.match(html, /REAL MACHINE/);
  assert.match(html, /id="spectator"/);
  assert.match(html, /id="reopen"/);
  assert.equal(fsSync.existsSync(path.join(APP_ROOT, "isolation-demo")), false);

  const operations = await fs.readFile(path.join(APP_ROOT, "src", "operations.js"), "utf8");
  assert.match(operations, /packages\/lib\/worldgen-files/);
  assert.match(operations, /packages\/lib\/minecraft-session/);
  assert.match(operations, /packages\/datastore\/experiment-store/);
  assert.match(operations, /inspectPack/);
  assert.match(operations, /startMinecraftSession/);
  assert.match(operations, /saveSessionPointer|keepSessionPointer/);

  const readme = await fs.readFile(path.join(APP_ROOT, "README.md"), "utf8");
  assert.match(readme, /make -C apps\/minecraft-lab run/);
  assert.match(readme, /make -C apps\/minecraft-lab session/);
  assert.match(readme, /checkRuntime/);
  assert.match(readme, /startLabSession/);
  assert.match(readme, /enterSpectator/);
  assert.match(readme, /reopenLabSession/);
  assert.match(readme, /receiveHandoff/);
  assert.match(readme, /recordSessionHistory/);
  assert.match(readme, /experimentId=/);

  const jars = [];
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".jar")) jars.push(full);
    }
  }
  await walk(APP_ROOT);
  assert.deepEqual(jars, []);
});

test("HTTP Start Session screen uses the same operations", async () => {
  const store = await openTempStore();
  try {
    await withServer(
      async ({ url }) => {
        const page = await fetch(url);
        const html = await page.text();
        assert.match(html, /Start Session/);
        const screen = await json(`${url}/api/start-session?storePath=${encodeURIComponent(store.storePath)}`);
        assert.equal(screen.body.ok, true);
        assert.equal(screen.body.firstScreen, "start-session");
        assert.equal(screen.body.emptyStore, true);
      },
      { MINECRAFT_LAB_STORE: store.storePath, MINECRAFT_LAB_NO_OPEN: "1" },
    );
  } finally {
    await store.close();
  }
});
