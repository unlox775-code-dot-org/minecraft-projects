import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { expectedVanillaCachePath } from "../../../packages/lib/worldgen-files/index.js";
import { defaultCachePath } from "../../../packages/lib/chunk-sampler/index.js";
import { productionStorePath } from "../../../packages/datastore/experiment-store/index.js";
import { launchDefaults } from "../src/defaults.js";
import {
  listVanillaBiomes,
  listWriteHistory,
  readPackFile,
  readVanillaBiome,
} from "../src/operations.js";
import { filterBiomes } from "../src/search.js";
import { startServer } from "../src/server.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");
const VERSION = "26.4.1";

async function json(url, options) {
  const response = await fetch(url, options);
  return { status: response.status, body: await response.json(), text: null, response };
}

async function withServer(run) {
  const started = await startServer({ port: 0 });
  try {
    await run(started);
  } finally {
    await new Promise((resolve) => started.server.close(resolve));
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

test("make run launches a desktop web app whose first screen is Vanilla Biomes", async () => {
  const child = spawn("make", ["-C", APP_ROOT, "run"], {
    env: {
      ...process.env,
      PORT: "0",
      FAST_PREVIEW_LAB_NO_OPEN: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const output = await waitForLine(child, /Open http:\/\/127\.0\.0\.1:\d+/);
    assert.match(output, /First screen: Vanilla Biomes/);
    const url = output.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
    const page = await fetch(url);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /data-first-screen="vanilla-biomes"/);
    assert.match(html, /<h1>Vanilla Biomes<\/h1>/);
    assert.match(html, /data-screen-panel="vanilla-biomes"/);
    assert.doesNotMatch(html, /id="screen-vanilla-biomes"[^>]*hidden/);
  } finally {
    child.kill("SIGTERM");
  }
});

test("first screen lists real biome names from the local vanilla cache", async () => {
  const cache = expectedVanillaCachePath(VERSION);
  const listed = await listVanillaBiomes(VERSION, cache);
  assert.equal(listed.ok, true, listed.failure?.message);
  const names = listed.biomes.map((biome) => biome.name);
  assert.ok(names.includes("minecraft:plains"));
  assert.ok(names.includes("minecraft:windswept_hills"));
  assert.equal(
    names.some((name) => name.startsWith("workshop:")),
    false,
  );

  await withServer(async ({ url }) => {
    const defaults = await json(`${url}/api/defaults`);
    assert.equal(defaults.body.packFolder, cache);
    const result = await json(`${url}/api/list-vanilla-biomes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ minecraftVersion: VERSION, packFolder: cache }),
    });
    const apiNames = result.body.biomes.map((biome) => biome.name);
    assert.ok(apiNames.includes("minecraft:plains"));
    assert.ok(apiNames.includes("minecraft:windswept_hills"));
  });
});

test("opening windswept hills fills the whole-place card and a file chip read", async () => {
  const cache = expectedVanillaCachePath(VERSION);
  const card = await readVanillaBiome(VERSION, "minecraft:windswept_hills", cache);
  assert.equal(card.ok, true, card.failure?.message);
  assert.equal(card.minecraftVersion, VERSION);
  assert.equal(card.packFolder, cache);
  assert.equal(card.biomeName || card.name, "minecraft:windswept_hills");
  const text = JSON.stringify(card.wholePlace).toLowerCase();
  for (const word of ["hill", "color", "geometry", "generation"]) {
    assert.match(text, new RegExp(word));
  }
  assert.ok(card.wholePlace.hillsAndValleys);
  assert.ok(card.wholePlace.colors);
  assert.ok(card.wholePlace.geometry);
  assert.ok(card.wholePlace.generation);
  assert.ok(card.files.length > 0);
  const hillsFile = card.files.find((file) => file.role === "hills") || card.files[0];
  const file = await readPackFile(VERSION, cache, hillsFile.path);
  assert.equal(file.ok, true, file.failure?.message);
  assert.equal(file.role, hillsFile.role);
  assert.ok(file.excerpt);
  assert.ok(file.contents);

  const appJs = await fs.readFile(path.join(APP_ROOT, "public", "app.js"), "utf8");
  assert.match(appJs, /ROLE_TO_SECTION/);
  assert.match(appJs, /is-highlight/);
  const html = await fs.readFile(path.join(APP_ROOT, "public", "index.html"), "utf8");
  assert.match(html, /file-chips/);
  assert.match(html, /biome-card/);
});

test("search filters names and labels in this app", () => {
  const biomes = [
    { name: "minecraft:plains", label: "plains" },
    { name: "minecraft:windswept_hills", label: "windswept hills" },
    { name: "minecraft:desert", label: "desert" },
  ];
  assert.deepEqual(
    filterBiomes(biomes, "hills").map((biome) => biome.name),
    ["minecraft:windswept_hills"],
  );
  assert.deepEqual(
    filterBiomes(biomes, "minecraft:plains").map((biome) => biome.name),
    ["minecraft:plains"],
  );
  assert.equal(filterBiomes(biomes, "").length, 3);
});

test("missing vanilla cache is named against the real worldgen-files package", async () => {
  const missingRoot = await fs.mkdtemp(path.join(os.tmpdir(), "fast-preview-missing-cache-"));
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: "0",
      FAST_PREVIEW_LAB_NO_OPEN: "1",
      WORLDGEN_FILES_VANILLA_CACHE: missingRoot,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const output = await waitForLine(child, /Open http:\/\/127\.0\.0\.1:\d+/);
    const url = output.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)[1];
    const defaults = await json(`${url}/api/defaults`);
    const expected = path.join(missingRoot, VERSION);
    assert.equal(defaults.body.packFolder, expected);
    const status = await json(`${url}/api/cache-status?minecraftVersion=${VERSION}`);
    assert.equal(status.body.present, false);
    assert.equal(status.body.failure.code, "vanilla-cache-missing");
    const listed = await json(`${url}/api/list-vanilla-biomes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        minecraftVersion: VERSION,
        packFolder: defaults.body.packFolder,
      }),
    });
    assert.equal(listed.body.ok, false);
    assert.equal(listed.body.failure.code, "vanilla-cache-missing");
    assert.match(listed.body.failure.message, /26\.4\.1/);
    assert.match(listed.body.failure.message, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal((listed.body.biomes || []).length, 0);
    assert.equal(
      (listed.body.biomes || []).some((biome) => String(biome.name).includes("steep_hills")),
      false,
    );
    const html = await (await fetch(url)).text();
    assert.match(html, /cache-banner/);
    const appJs = await fs.readFile(path.join(APP_ROOT, "public", "app.js"), "utf8");
    assert.match(appJs, /Open Setup/);
    assert.match(appJs, /vanilla cache is missing/);
  } finally {
    child.kill("SIGTERM");
    await fs.rm(missingRoot, { recursive: true, force: true });
  }
});

test("Setup reports readiness without downloading on getRuntimeStatus", async () => {
  await withServer(async ({ url }) => {
    const defaults = launchDefaults();
    const status = await json(`${url}/api/runtime-status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        minecraftVersion: VERSION,
        cachePath: defaults.cachePath,
      }),
    });
    assert.equal(status.body.downloaded, false);
    assert.ok(["ready", "missing-jdk", "missing-game-files", "eula-needed"].includes(status.body.status));
    if (status.body.status !== "ready") {
      assert.ok(status.body.reason);
      assert.match(
        `${status.body.status} ${status.body.reason} ${status.body.code}`,
        /jdk|game files|EULA|eula/i,
      );
    }

    const missingJdk = await json(`${url}/api/runtime-status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        minecraftVersion: VERSION,
        cachePath: defaults.cachePath,
        jdkPath: path.join(os.tmpdir(), "fast-preview-missing-java"),
      }),
    });
    assert.equal(missingJdk.body.status, "missing-jdk");
    assert.equal(missingJdk.body.downloaded, false);
    assert.match(missingJdk.body.reason, /JDK/);

    const emptyCache = await fs.mkdtemp(path.join(os.tmpdir(), "fast-preview-empty-cache-"));
    try {
      const missingFiles = await json(`${url}/api/prepare-runtime`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minecraftVersion: VERSION,
          cachePath: emptyCache,
          downloadMissingGameFiles: false,
        }),
      });
      assert.equal(missingFiles.body.downloaded, false);
      assert.ok(["missing-jdk", "missing-game-files"].includes(missingFiles.body.status));
      if (missingFiles.body.status === "missing-game-files") {
        assert.match(missingFiles.body.reason, /game files/);
        assert.ok((missingFiles.body.missingPaths || []).length > 0);
      }
    } finally {
      await fs.rm(emptyCache, { recursive: true, force: true });
    }
  });
});

test("prepare runtime download writes only the chosen cache, never git", async () => {
  const downloadCache = await fs.mkdtemp(path.join(os.tmpdir(), "fast-preview-download-cache-"));
  try {
    await withServer(async ({ url }) => {
      const result = await json(`${url}/api/prepare-runtime`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minecraftVersion: VERSION,
          cachePath: downloadCache,
          downloadMissingGameFiles: true,
          downloadTimeoutMs: 4000,
        }),
      });
      assert.equal(result.body.cachePath, downloadCache);
      const repoEntries = await fs.readdir(REPO_ROOT);
      assert.equal(repoEntries.includes("client.jar"), false);
      const appEntries = await fs.readdir(APP_ROOT);
      assert.equal(appEntries.some((name) => name.endsWith(".jar")), false);
    });
    const gitignore = await fs.readFile(path.join(APP_ROOT, ".gitignore"), "utf8");
    assert.match(gitignore, /\.local/);
  } finally {
    await fs.rm(downloadCache, { recursive: true, force: true });
  }
});

test("Setup shows cache path, store path, write-history gaps, and unreadable stores", async () => {
  const store = await fs.mkdtemp(path.join(os.tmpdir(), "fast-preview-store-"));
  const unreadable = path.join(store, "not-a-directory");
  await fs.writeFile(unreadable, "nope");
  await fs.writeFile(
    path.join(store, "write-log.jsonl"),
    `${JSON.stringify({
      sequenceNumber: 1,
      time: "2026-12-20T00:00:00.000Z",
      operation: "saveExperiment",
      experimentId: "exp-a",
      outcome: "saved",
    })}\n${JSON.stringify({
      sequenceNumber: 3,
      time: "2026-12-20T00:00:01.000Z",
      operation: "updateNotes",
      experimentId: "exp-a",
      outcome: "saved",
    })}\n`,
  );
  try {
    const history = await listWriteHistory({ storePath: store });
    assert.equal(history.ok, true, history.failure?.message);
    assert.ok(history.entries.some((entry) => entry.gap && entry.fromSequenceNumber === 2 && entry.toSequenceNumber === 2));

    const unread = await listWriteHistory({ storePath: unreadable });
    assert.equal(unread.ok, false);
    assert.equal(unread.failure.code, "store-path-unreadable");
    assert.match(unread.failure.message, /unreadable|not a readable directory/i);

    await withServer(async ({ url }) => {
      const setup = await json(
        `${url}/api/setup?minecraftVersion=${VERSION}&cachePath=${encodeURIComponent(defaultCachePath())}&storePath=${encodeURIComponent(store)}`,
      );
      assert.equal(setup.body.cachePath, defaultCachePath());
      assert.equal(setup.body.storePath, store);
      assert.ok(setup.body.writeHistory.entries.some((entry) => entry.gap));
      const html = await (await fetch(url)).text();
      assert.match(html, /Cache path/);
      assert.match(html, /Store path/);
      assert.match(html, /write-history-body/);
    });
  } finally {
    await fs.rm(store, { recursive: true, force: true });
  }
});

test("viewport CSS is usable at 1280 and down to 1024 landscape", async () => {
  const css = await fs.readFile(path.join(APP_ROOT, "public", "styles.css"), "utf8");
  assert.match(css, /min-width:\s*1024px/);
  assert.match(css, /grid-template-columns:\s*minmax\(220px,\s*260px\)/);
  const html = await fs.readFile(path.join(APP_ROOT, "public", "index.html"), "utf8");
  assert.match(html, /width=device-width/);
});

test("Minecraft jars, vanilla dumps, and local caches stay out of git", async () => {
  const ignored = [
    "client.jar",
    ".local/experiment-store/meta.json",
    "apps/fast-preview-lab/.local/cache.txt",
  ];
  for (const relative of ignored) {
    const check = spawn("git", ["check-ignore", "-q", relative], { cwd: REPO_ROOT });
    const code = await new Promise((resolve) => check.on("exit", resolve));
    assert.equal(code, 0, `${relative} should be ignored`);
  }
  const rootIgnore = await fs.readFile(path.join(REPO_ROOT, ".gitignore"), "utf8");
  const appIgnore = await fs.readFile(path.join(APP_ROOT, ".gitignore"), "utf8");
  assert.match(rootIgnore, /\.jar/);
  assert.match(`${rootIgnore}\n${appIgnore}`, /\.local/);
});

test("the app imports producer packages and does not copy their logic", async () => {
  const operations = await fs.readFile(path.join(APP_ROOT, "src", "operations.js"), "utf8");
  const defaults = await fs.readFile(path.join(APP_ROOT, "src", "defaults.js"), "utf8");
  const combined = `${operations}\n${defaults}`;
  assert.match(combined, /packages\/lib\/worldgen-files/);
  assert.match(combined, /packages\/lib\/chunk-sampler/);
  assert.match(combined, /packages\/datastore\/experiment-store/);
  assert.doesNotMatch(combined, /function listBiomeEntries/);
  assert.doesNotMatch(combined, /function inspectJdk/);
  assert.doesNotMatch(combined, /function historyWithGaps/);
  const defaultsNow = launchDefaults();
  assert.equal(defaultsNow.storePath, productionStorePath());
  assert.equal(defaultsNow.cachePath, defaultCachePath());
  assert.equal(defaultsNow.firstScreen, "vanilla-biomes");
  assert.equal(defaultsNow.suggestedFirstBiome, "minecraft:windswept_hills");
});

test("there is no Isolation Demo for this app", async () => {
  const html = await fs.readFile(path.join(APP_ROOT, "public", "index.html"), "utf8");
  const makefile = await fs.readFile(path.join(APP_ROOT, "Makefile"), "utf8");
  assert.doesNotMatch(html, /Isolation Demo/i);
  assert.doesNotMatch(makefile, /^demo:/m);
  await assert.rejects(() => fs.stat(path.join(APP_ROOT, "isolation-demo")));
});

test("overlapping biome reads are accepted and echo identity fields", async () => {
  const cache = expectedVanillaCachePath(VERSION);
  const [plains, hills] = await Promise.all([
    readVanillaBiome(VERSION, "minecraft:plains", cache),
    readVanillaBiome(VERSION, "minecraft:windswept_hills", cache),
  ]);
  assert.equal(plains.ok, true, plains.failure?.message);
  assert.equal(hills.ok, true, hills.failure?.message);
  assert.equal(plains.name, "minecraft:plains");
  assert.equal(hills.name, "minecraft:windswept_hills");
  assert.equal(plains.packFolder, cache);
  assert.equal(hills.minecraftVersion, VERSION);
});
