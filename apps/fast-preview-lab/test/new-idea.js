import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { expectedVanillaCachePath } from "../../../packages/lib/worldgen-files/index.js";
import { openTempStore } from "../../../packages/datastore/experiment-store/index.js";
import {
  clearIdeaBench,
  explainBiomePack,
  getExperiment,
  getPackSnapshotFile,
  ideaBenchStatus,
  listExperiments,
  proposeBiomePack,
  resetIdeaBench,
  saveExperiment,
  writeBiomePack,
} from "../src/operations.js";
import { startServer } from "../src/server.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");
const VERSION = "26.4.1";
const HILL_IDEA = "hills a bit steeper and closer than vanilla hills, grass on top.";
const UNINTERPRETED_IDEA = `${HILL_IDEA} Paint the sky purple.`;
const UNLOADABLE = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures/unloadable-missing-feature");
const WRITE_INCOMPLETE = path.join(REPO_ROOT, "packages/lib/worldgen-files/fixtures/write-incomplete");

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

test("New Idea is reachable from the app shell", async () => {
  await withServer(async ({ url }) => {
    const html = await (await fetch(url)).text();
    assert.match(html, /data-screen="new-idea"/);
    assert.match(html, /<h1>New Idea<\/h1>/);
    assert.match(html, /Describe the biome/);
    assert.match(html, /id="write-pack"/);
    assert.match(html, /id="explain-pack"/);
    assert.match(html, /id="propose-pack"/);
    assert.match(html, /id="save-experiment"/);
    assert.match(html, /id="clear-idea"/);
    assert.match(html, /not yet saved/);
    assert.doesNotMatch(html, /data-screen="new-idea"[^>]*is-later/);
    const appJs = await fs.readFile(path.join(APP_ROOT, "public", "app.js"), "utf8");
    assert.match(appJs, /showScreen\(button\.dataset\.screen\)/);
    assert.match(appJs, /\/api\/write-biome-pack/);
  });
});

test("hill idea Write pack fills files, guess notes, biome id, and Explain labels roles", async () => {
  const packFolder = await tempDir("fpl-idea-write-");
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(written.ok, true, written.failure?.message);
    assert.ok((written.files || []).length > 0);
    assert.ok((written.guessNotes || []).length > 0);
    assert.match(written.biomeName, /^workshop:/);
    assert.equal(written.unsaved, true);
    assert.ok(written.packContentHash);

    const explained = await explainBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeName: written.biomeName,
    });
    const roles = new Set((explained.files || []).map((file) => file.role));
    assert.ok(roles.has("hills") || roles.has("geometry"));
    assert.ok(roles.has("surface"));
    assert.ok(roles.has("features"));
    assert.equal(explained.loadable, true);

    await withServer(async ({ url }) => {
      const apiWrite = await json(`${url}/api/write-biome-pack`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minecraftVersion: VERSION,
          packFolder,
          biomeIdea: HILL_IDEA,
          baseBiome: "minecraft:windswept_hills",
        }),
      });
      assert.equal(apiWrite.body.ok, true, apiWrite.body.failure?.message);
      assert.ok(apiWrite.body.guessNotes.length > 0);
      const apiExplain = await json(`${url}/api/explain-biome-pack`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minecraftVersion: VERSION,
          packFolder,
          biomeName: apiWrite.body.biomeName,
        }),
      });
      const apiRoles = new Set((apiExplain.body.files || []).map((file) => file.role));
      assert.ok(apiRoles.has("hills") || apiRoles.has("geometry"));
      assert.ok(apiRoles.has("surface"));
      assert.ok(apiRoles.has("features"));
    });
  } finally {
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("missing feature id is named, saved Experiment stays, uninterpreted phrases stay visible", async () => {
  const packFolder = await tempDir("fpl-idea-saved-");
  const brokenFolder = await tempDir("fpl-idea-missing-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: UNINTERPRETED_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(written.ok, true, written.failure?.message);
    assert.ok((written.uninterpretedPhrases || []).some((phrase) => /sky purple/i.test(phrase)));

    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: UNINTERPRETED_IDEA,
      packSnapshotFolder: packFolder,
      notes: written.guessNotes.join(" "),
      idempotencyKey: "save-before-missing-feature",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);
    assert.equal(saved.saved, true);
    assert.ok(saved.experimentId);

    await copyDir(UNLOADABLE, brokenFolder);
    const explained = await explainBiomePack({
      minecraftVersion: VERSION,
      packFolder: brokenFolder,
    });
    const missing = explained.missingReferences || explained.failure?.missingReferences || [];
    assert.ok(missing.some((id) => String(id).includes("missing_hill_feature")), JSON.stringify(explained));
    assert.equal(explained.loadable, false);

    const reopened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(reopened.ok, true, reopened.failure?.message);
    assert.equal(reopened.idea, UNINTERPRETED_IDEA);
    assert.equal(reopened.packSnapshotPath, saved.packSnapshotPath);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
    await fs.rm(brokenFolder, { recursive: true, force: true });
  }
});

test("empty idea fails with idea-empty and vanilla cache write is destination-read-only", async () => {
  const packFolder = await tempDir("fpl-idea-empty-");
  try {
    const empty = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: "   ",
    });
    assert.equal(empty.ok, false);
    assert.equal(empty.failure.code, "idea-empty");
    await assert.rejects(() => fs.stat(path.join(packFolder, "pack.mcmeta")));

    const cache = expectedVanillaCachePath(VERSION);
    const before = await fs.readdir(cache);
    const readOnly = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder: cache,
      biomeIdea: HILL_IDEA,
    });
    assert.equal(readOnly.ok, false);
    assert.equal(readOnly.failure.code, "destination-read-only");
    const after = await fs.readdir(cache);
    assert.deepEqual(after.sort(), before.sort());
  } finally {
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("Propose pack rewords, writes, explains, and stops without replacing a saved pack", async () => {
  const packFolder = await tempDir("fpl-idea-propose-");
  const store = await openTempStore();
  try {
    const first = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(first.ok, true, first.failure?.message);
    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "propose-saved-first",
      minecraftVersion: VERSION,
      biomeName: first.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);
    const snapshotBiome = path.join(saved.packSnapshotPath, "data/workshop/worldgen/biome/steep_hills.json");
    const snapshotBefore = await fs.readFile(snapshotBiome, "utf8");

    const proposed = await proposeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: UNINTERPRETED_IDEA,
      helperRewording: `  ${UNINTERPRETED_IDEA}  `,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(proposed.proposed, true);
    assert.equal(proposed.helperRewordingApplied, true);
    assert.ok(proposed.write);
    assert.ok(proposed.explain);
    assert.ok(proposed.stopReason);
    assert.equal(proposed.stopReason.code, "uninterpreted-phrases");
    assert.equal(proposed.replacedSavedPack, false);
    assert.ok((proposed.uninterpretedPhrases || []).length > 0);

    const brokenFolder = await tempDir("fpl-idea-propose-broken-");
    await copyDir(UNLOADABLE, brokenFolder);
    const unloadableExplain = await explainBiomePack({
      minecraftVersion: VERSION,
      packFolder: brokenFolder,
    });
    assert.equal(unloadableExplain.loadable, false);
    assert.ok((unloadableExplain.missingReferences || []).some((id) => String(id).includes("missing_hill_feature")));
    await fs.rm(brokenFolder, { recursive: true, force: true });

    const snapshotAfter = await fs.readFile(snapshotBiome, "utf8");
    assert.equal(snapshotAfter, snapshotBefore);
    const reopened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(reopened.idea, HILL_IDEA);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("Save shows the Experiment id only after the store keeps the record", async () => {
  const packFolder = await tempDir("fpl-idea-save-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(written.ok, true, written.failure?.message);
    const before = await listExperiments({ storePath: store.storePath });
    assert.equal((before.experiments || []).some((row) => row.idea === HILL_IDEA), false);

    resetIdeaBench();
    const pending = saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "save-after-keep",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    const mid = ideaBenchStatus();
    assert.equal(mid.savedExperimentId, null);
    assert.notEqual(mid.saveState, "saved");
    const listedMid = await listExperiments({ storePath: store.storePath });
    assert.equal((listedMid.experiments || []).some((row) => row.idea === HILL_IDEA), false);

    const saved = await pending;
    assert.equal(saved.ok, true, saved.failure?.message);
    assert.equal(saved.saved, true);
    assert.ok(saved.experimentId);
    assert.ok(saved.packSnapshotPath);
    const after = await listExperiments({ storePath: store.storePath });
    assert.equal(after.experiments.some((row) => row.idea === HILL_IDEA && row.experimentId === saved.experimentId), true);
    const bench = ideaBenchStatus();
    assert.equal(bench.savedExperimentId, saved.experimentId);
    assert.equal(bench.unsaved, false);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("kill and reopen keeps the saved idea and snapshot; working-folder edits do not change it", async () => {
  const packFolder = await tempDir("fpl-idea-reopen-");
  const store = await openTempStore();
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: APP_ROOT,
    env: { ...process.env, PORT: "0", FAST_PREVIEW_LAB_NO_OPEN: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const output = await waitForLine(child, /Open http:\/\/127\.0\.0\.1:\d+/);
    const url = output.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
    const written = await json(`${url}/api/write-biome-pack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        minecraftVersion: VERSION,
        packFolder,
        biomeIdea: HILL_IDEA,
        baseBiome: "minecraft:windswept_hills",
      }),
    });
    assert.equal(written.body.ok, true, written.body.failure?.message);
    const saved = await json(`${url}/api/save-experiment`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        storePath: store.storePath,
        idea: HILL_IDEA,
        packSnapshotFolder: packFolder,
        idempotencyKey: "kill-reopen",
        minecraftVersion: VERSION,
        biomeName: written.body.biomeName,
      }),
    });
    assert.equal(saved.body.ok, true, saved.body.failure?.message);
    const biomeRelative = "data/workshop/worldgen/biome/steep_hills.json";
    const snapshotFile = await json(`${url}/api/get-pack-snapshot-file`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        storePath: store.storePath,
        experimentId: saved.body.experimentId,
        fileName: biomeRelative,
      }),
    });
    assert.equal(snapshotFile.body.ok, true, snapshotFile.body.failure?.message);
    const original = snapshotFile.body.contents;

    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));

    await fs.writeFile(path.join(packFolder, biomeRelative), `${original}\n/* edited after save */\n`);

    const restarted = spawn(process.execPath, ["src/server.js"], {
      cwd: APP_ROOT,
      env: { ...process.env, PORT: "0", FAST_PREVIEW_LAB_NO_OPEN: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      const again = await waitForLine(restarted, /Open http:\/\/127\.0\.0\.1:\d+/);
      const url2 = again.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
      const reopened = await json(`${url2}/api/get-experiment`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ storePath: store.storePath, experimentId: saved.body.experimentId }),
      });
      assert.equal(reopened.body.ok, true, reopened.body.failure?.message);
      assert.equal(reopened.body.idea, HILL_IDEA);
      assert.equal(reopened.body.packSnapshotPath, saved.body.packSnapshotPath);
      const snapshotAgain = await json(`${url2}/api/get-pack-snapshot-file`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          storePath: store.storePath,
          experimentId: saved.body.experimentId,
          fileName: biomeRelative,
        }),
      });
      assert.equal(snapshotAgain.body.contents, original);
      assert.doesNotMatch(snapshotAgain.body.contents, /edited after save/);
    } finally {
      restarted.kill("SIGTERM");
    }
  } finally {
    if (!child.killed) child.kill("SIGTERM");
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("changing the idea after save creates a second Experiment and keeps the first snapshot", async () => {
  const packFolder = await tempDir("fpl-idea-second-");
  const store = await openTempStore();
  try {
    const firstWrite = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    const first = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "first-idea",
      minecraftVersion: VERSION,
      biomeName: firstWrite.biomeName,
    });
    assert.equal(first.ok, true, first.failure?.message);
    const firstSnapshot = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: first.experimentId,
      fileName: "pack.mcmeta",
    });
    assert.equal(firstSnapshot.ok, true, firstSnapshot.failure?.message);

    const secondIdea = "hills a bit steeper than vanilla hills, grass on top.";
    const secondWrite = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: secondIdea,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(secondWrite.ok, true, secondWrite.failure?.message);
    const second = await saveExperiment({
      storePath: store.storePath,
      idea: secondIdea,
      packSnapshotFolder: packFolder,
      idempotencyKey: "second-idea",
      minecraftVersion: VERSION,
      biomeName: secondWrite.biomeName,
    });
    assert.equal(second.ok, true, second.failure?.message);
    assert.notEqual(second.experimentId, first.experimentId);

    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.experiments.length, 2);
    const firstAgain = await getExperiment({ storePath: store.storePath, experimentId: first.experimentId });
    assert.equal(firstAgain.idea, HILL_IDEA);
    const firstFileAgain = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: first.experimentId,
      fileName: "pack.mcmeta",
    });
    assert.equal(firstFileAgain.contents, firstSnapshot.contents);

    const sameKey = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "first-idea",
      minecraftVersion: VERSION,
      biomeName: firstWrite.biomeName,
    });
    assert.equal(sameKey.ok, true, sameKey.failure?.message);
    assert.equal(sameKey.experimentId, first.experimentId);

    const conflict = await saveExperiment({
      storePath: store.storePath,
      idea: "a different idea with the same key",
      packSnapshotFolder: packFolder,
      idempotencyKey: "first-idea",
      minecraftVersion: VERSION,
      biomeName: firstWrite.biomeName,
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.failure.code, "idempotency-conflict");
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("a second Write pack while the first is running is queued, not rejected", async () => {
  const packFolder = await tempDir("fpl-idea-queue-");
  try {
    resetIdeaBench();
    const first = writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    const second = writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: "hills a bit closer than vanilla hills, grass on top.",
      baseBiome: "minecraft:windswept_hills",
    });
    const status = ideaBenchStatus();
    assert.ok(status.writeQueueDepth >= 1);
    assert.ok(["queued", "writing"].includes(status.writeState));
    const [one, two] = await Promise.all([first, second]);
    assert.equal(one.ok, true, one.failure?.message);
    assert.equal(two.ok, true, two.failure?.message);
    assert.equal(two.queued, true);
  } finally {
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("Clear empties the on-screen bench and leaves the working folder and saved Experiment", async () => {
  const packFolder = await tempDir("fpl-idea-clear-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "clear-keeps-save",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    });
    assert.equal(saved.ok, true, saved.failure?.message);
    const cleared = clearIdeaBench();
    assert.equal(cleared.ok, true);
    assert.equal(cleared.savedExperimentId, saved.experimentId);
    await fs.access(path.join(packFolder, "pack.mcmeta"));
    const reopened = await getExperiment({ storePath: store.storePath, experimentId: saved.experimentId });
    assert.equal(reopened.idea, HILL_IDEA);

    const appJs = await fs.readFile(path.join(APP_ROOT, "public", "app.js"), "utf8");
    assert.match(appJs, /working folder and any saved Experiment stay in place/);
    const html = await fs.readFile(path.join(APP_ROOT, "public", "index.html"), "utf8");
    assert.match(html, /id="biome-idea"/);
    assert.match(html, /id="guess-notes"/);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("transient save failure holds and retries until the store keeps the record", async () => {
  const packFolder = await tempDir("fpl-idea-retry-");
  const store = await openTempStore();
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
      baseBiome: "minecraft:windswept_hills",
    });
    assert.equal(written.ok, true, written.failure?.message);

    resetIdeaBench();
    await fs.mkdir(store.storePath, { recursive: true });
    const lockFile = path.join(store.storePath, ".write.lock");
    await fs.writeFile(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));

    let settled = false;
    const pending = saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "transient-lock",
      minecraftVersion: VERSION,
      biomeName: written.biomeName,
    }).then((result) => {
      settled = true;
      return result;
    });

    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(settled, false);
    const mid = ideaBenchStatus();
    assert.equal(mid.savedExperimentId, null);
    assert.ok(["saving", "queued"].includes(mid.saveState));
    const listedMid = await listExperiments({ storePath: store.storePath });
    assert.equal(listedMid.ok, true, listedMid.failure?.message);
    assert.equal((listedMid.experiments || []).length, 0);

    await fs.unlink(lockFile);
    const saved = await pending;
    assert.equal(saved.ok, true, saved.failure?.message);
    assert.equal(saved.saved, true);
    assert.ok(saved.experimentId);
    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal(listed.experiments.some((row) => row.experimentId === saved.experimentId), true);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("write-incomplete names landed files and Save stays disabled", async () => {
  const packFolder = await tempDir("fpl-idea-incomplete-");
  const store = await openTempStore();
  try {
    await copyDir(WRITE_INCOMPLETE, packFolder);
    const saved = await saveExperiment({
      storePath: store.storePath,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "incomplete-save",
      minecraftVersion: VERSION,
    });
    assert.equal(saved.ok, false);
    assert.equal(saved.saved, false);
    assert.equal(saved.failure.code, "write-incomplete");
    assert.match(saved.failure.message, /landed|did not|incomplete/i);
    const listed = await listExperiments({ storePath: store.storePath });
    assert.equal((listed.experiments || []).length, 0);
  } finally {
    await closeStore(store);
    await fs.rm(packFolder, { recursive: true, force: true });
  }
});

test("unreadable store path is named and does not report saved", async () => {
  const packFolder = await tempDir("fpl-idea-bad-store-");
  const storeFile = path.join(await tempDir("fpl-idea-store-file-"), "not-a-directory");
  try {
    const written = await writeBiomePack({
      minecraftVersion: VERSION,
      packFolder,
      biomeIdea: HILL_IDEA,
    });
    assert.equal(written.ok, true, written.failure?.message);
    await fs.writeFile(storeFile, "nope");
    const saved = await saveExperiment({
      storePath: storeFile,
      idea: HILL_IDEA,
      packSnapshotFolder: packFolder,
      idempotencyKey: "bad-store",
      minecraftVersion: VERSION,
    });
    assert.equal(saved.ok, false);
    assert.equal(saved.saved, false);
    assert.equal(saved.experimentId, null);
    assert.match(`${saved.failure.code} ${saved.failure.message}`, /unreadable|store/i);
  } finally {
    await fs.rm(packFolder, { recursive: true, force: true });
    await fs.rm(path.dirname(storeFile), { recursive: true, force: true });
  }
});
