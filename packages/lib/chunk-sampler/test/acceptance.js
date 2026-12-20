import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  TARGET_JDK_MAJOR,
  TARGET_MINECRAFT_VERSION,
  exampleFailurePath,
  fixture64BitVolumePath,
  fixturePackPath,
  fixtureVolumePath,
  getBlockGrid,
  getRuntimeStatus,
  prepareRuntime,
  readBlock,
  readVolumeBytes,
  readVolumeFile,
  runCacheCleanup,
  scratchWorldFixturePath,
  summarizeBlockVolume,
  surfaceHeight,
  truncatedVolumePath,
  writeSurfacePng,
  writeVolumeFile,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_HASH = "sha256:a37423884f2153fd88973d8d42829a0cd8c8a4ec89c2a7b48644f68338c6deba";
const PACK_HASH = "sha256:b87bf0dc7be8be91e61d91ad8b688f3e751311373e036cdaf0f5d8f00b35a771";

async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function writeDummyGameFiles(cachePath, { eula = false } = {}) {
  const versionDir = path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION);
  await fs.mkdir(versionDir, { recursive: true });
  await fs.mkdir(path.join(cachePath, "libraries"), { recursive: true });
  await fs.mkdir(path.join(cachePath, "assets"), { recursive: true });
  await fs.writeFile(path.join(versionDir, "client.jar"), "dummy-client");
  await fs.writeFile(path.join(versionDir, "server.jar"), "dummy-server");
  if (eula) {
    await fs.writeFile(path.join(cachePath, "eula-accepted.json"), `${JSON.stringify({ accepted: true })}\n`);
  }
}

function sha1(buffer) {
  return crypto.createHash("sha1").update(buffer).digest("hex");
}

async function withDownloadServer({ failFirst = 0, alwaysFail = false } = {}, worker) {
  const client = Buffer.from("client-bytes");
  const serverJar = Buffer.from("server-bytes");
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    if (alwaysFail || hits <= failFirst) {
      res.writeHead(503);
      res.end("interrupted");
      return;
    }
    const host = `http://127.0.0.1:${server.address().port}`;
    if (req.url === "/manifest.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        versions: [{ id: TARGET_MINECRAFT_VERSION, url: `${host}/version.json` }],
      }));
      return;
    }
    if (req.url === "/version.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: TARGET_MINECRAFT_VERSION,
        downloads: {
          client: { url: `${host}/client.jar`, sha1: sha1(client), size: client.length },
          server: { url: `${host}/server.jar`, sha1: sha1(serverJar), size: serverJar.length },
        },
        libraries: [],
      }));
      return;
    }
    if (req.url === "/client.jar") {
      res.writeHead(200);
      res.end(client);
      return;
    }
    if (req.url === "/server.jar") {
      res.writeHead(200);
      res.end(serverJar);
      return;
    }
    res.writeHead(404);
    res.end("missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const previous = process.env.CHUNK_SAMPLER_VERSION_MANIFEST_URL;
  process.env.CHUNK_SAMPLER_VERSION_MANIFEST_URL = `http://127.0.0.1:${server.address().port}/manifest.json`;
  try {
    return await worker({ hits: () => hits });
  } finally {
    if (previous == null) delete process.env.CHUNK_SAMPLER_VERSION_MANIFEST_URL;
    else process.env.CHUNK_SAMPLER_VERSION_MANIFEST_URL = previous;
    await new Promise((resolve) => server.close(resolve));
  }
}

test("package entry exports the spec 01 surface", async () => {
  const api = await import("../index.js");
  for (const name of [
    "getRuntimeStatus",
    "prepareRuntime",
    "readBlock",
    "getBlockGrid",
    "surfaceHeight",
    "summarizeBlockVolume",
    "writeVolumeFile",
    "readVolumeFile",
    "readVolumeBytes",
    "writeSurfacePng",
  ]) {
    assert.equal(typeof api[name], "function", name);
  }
  assert.equal(typeof api.generateBlockVolume, "function");
  assert.equal(typeof api.sweepSeeds, "function");
});

test("readiness names missing JDK, missing game files, EULA, and ready", async () => {
  const cachePath = await tempDir("chunk-sampler-ready-");
  const missingJdk = await getRuntimeStatus({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    jdkPath: path.join(cachePath, "no-jdk", "bin", "java"),
  });
  assert.equal(missingJdk.status, "missing-jdk");
  assert.equal(missingJdk.requiredJdk, TARGET_JDK_MAJOR);
  assert.equal(missingJdk.class, "setup");
  assert.equal(missingJdk.code, "missing-jdk");

  const missingFiles = await getRuntimeStatus({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(missingFiles.status, "missing-game-files");
  assert.equal(missingFiles.code, "missing-game-files");
  assert.ok(missingFiles.missingPaths.length >= 1);
  assert.equal(missingFiles.cachePath, cachePath);

  await writeDummyGameFiles(cachePath, { eula: false });
  const eulaNeeded = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(eulaNeeded.status, "eula-needed");
  assert.equal(eulaNeeded.code, "eula-needed");
  assert.match(eulaNeeded.eulaStep, /EULA/);
  assert.equal(eulaNeeded.downloaded, false);

  await fs.writeFile(path.join(cachePath, "eula-accepted.json"), `${JSON.stringify({ accepted: true })}\n`);
  const ready = await getRuntimeStatus({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
  });
  assert.equal(ready.status, "ready");
  assert.equal(ready.failure, null);
});

test("getRuntimeStatus and prepareRuntime without download do not download", async () => {
  const cachePath = await tempDir("chunk-sampler-nodl-");
  const status = await getRuntimeStatus({ minecraftVersion: TARGET_MINECRAFT_VERSION, cachePath });
  const prepared = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(status.status, "missing-game-files");
  assert.equal(prepared.status, "missing-game-files");
  assert.equal(status.downloaded, false);
  assert.equal(prepared.downloaded, false);
  await assert.rejects(() => fs.stat(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "client.jar")));
});

test("download writes only into the cache and retries interruption with time-bounded backoff", async () => {
  const cachePath = await tempDir("chunk-sampler-dl-");
  await withDownloadServer({ failFirst: 2 }, async ({ hits }) => {
    const prepared = await prepareRuntime({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath,
      downloadMissingGameFiles: true,
      downloadTimeoutMs: 5_000,
    });
    assert.equal(prepared.downloaded, true);
    assert.ok(hits() > 2);
    assert.equal(
      await fs.readFile(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "client.jar"), "utf8"),
      "client-bytes",
    );
    assert.equal(
      await fs.readFile(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "server.jar"), "utf8"),
      "server-bytes",
    );
    const gitJars = [];
    async function walk(current) {
      const entries = await fs.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.name.endsWith(".jar")) gitJars.push(full);
      }
    }
    await walk(PACKAGE_ROOT);
    assert.deepEqual(gitJars, []);
  });

  const failCache = await tempDir("chunk-sampler-dl-fail-");
  await withDownloadServer({ alwaysFail: true }, async () => {
    const started = Date.now();
    const failed = await prepareRuntime({
      minecraftVersion: TARGET_MINECRAFT_VERSION,
      cachePath: failCache,
      downloadMissingGameFiles: true,
      downloadTimeoutMs: 400,
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.class, "transient");
    assert.equal(failed.code, "download-interrupted");
    assert.ok(Date.now() - started >= 400);
  });
});

test("shared cache layout directories can be created under the cache path", async () => {
  const cachePath = await tempDir("chunk-sampler-layout-");
  await writeDummyGameFiles(cachePath, { eula: true });
  for (const relative of [
    `versions/${TARGET_MINECRAFT_VERSION}/client.jar`,
    `versions/${TARGET_MINECRAFT_VERSION}/server.jar`,
    "libraries",
    "assets",
    "eula-accepted.json",
  ]) {
    await fs.stat(path.join(cachePath, relative));
  }
});

test("fixture volume loads with no JDK and inspect helpers agree", async () => {
  const loaded = await readVolumeFile(fixtureVolumePath());
  assert.equal(loaded.ok, true);
  assert.equal(loaded.seed, "42");
  assert.equal(loaded.packContentHash, PACK_HASH);
  assert.equal(loaded.contentHash, FIXTURE_HASH);
  assert.equal(loaded.generationDepth, "blocks");
  assert.equal(loaded.minecraftVersion, TARGET_MINECRAFT_VERSION);
  assert.equal(loaded.generationSource, "fixture-pack");

  const summary = await summarizeBlockVolume(loaded.volume);
  assert.equal(summary.ok, true);
  assert.equal(summary.seed, "42");
  assert.deepEqual(summary.region, loaded.region);
  assert.ok(summary.blockCounts["minecraft:air"] > 0);
  assert.equal(typeof summary.minSurfaceHeight, "number");
  assert.equal(typeof summary.maxSurfaceHeight, "number");
  assert.ok(summary.maxSurfaceHeight >= summary.minSurfaceHeight);

  const grid = await getBlockGrid(loaded.volume);
  assert.equal(grid.ok, true);
  assert.equal(grid.axisOrder, "x-then-z-then-y");
  assert.equal(grid.indices.length, loaded.region.sizeX * loaded.region.sizeY * loaded.region.sizeZ);

  for (let x = loaded.region.originX; x < loaded.region.originX + loaded.region.sizeX; x += 1) {
    for (let z = loaded.region.originZ; z < loaded.region.originZ + loaded.region.sizeZ; z += 1) {
      for (let y = loaded.region.originY; y < loaded.region.originY + loaded.region.sizeY; y += 1) {
        const block = await readBlock(loaded.volume, x, y, z);
        const index = ((x - loaded.region.originX) * loaded.region.sizeZ + (z - loaded.region.originZ))
          * loaded.region.sizeY + (y - loaded.region.originY);
        assert.equal(block.ok, true);
        assert.equal(block.blockId, grid.palette[grid.indices[index]]);
        assert.equal(block.blockId, loaded.volume.palette[loaded.volume.indices[index]]);
      }
      const height = await surfaceHeight(loaded.volume, x, z);
      assert.equal(height.ok, true);
    }
  }

  const outside = await readBlock(loaded.volume, 99, 0, 0);
  assert.equal(outside.ok, false);
  assert.equal(outside.code, "out-of-region");
  assert.equal(outside.class, "permanent");
});

test("write then read round-trips blocks and contentHash; a copy keeps the same summary", async () => {
  const loaded = await readVolumeFile(fixtureVolumePath());
  const dir = await tempDir("chunk-sampler-roundtrip-");
  const writtenPath = path.join(dir, "roundtrip.chunkvol");
  const written = await writeVolumeFile(loaded.volume, writtenPath);
  assert.equal(written.ok, true);
  const reread = await readVolumeFile(writtenPath);
  assert.equal(reread.ok, true);
  assert.equal(reread.contentHash, written.contentHash);
  assert.deepEqual(Array.from(reread.volume.indices), Array.from(loaded.volume.indices));
  assert.deepEqual(reread.volume.palette, loaded.volume.palette);

  const copyPath = path.join(dir, "copy.chunkvol");
  await fs.copyFile(fixtureVolumePath(), copyPath);
  const copied = await readVolumeFile(copyPath);
  const originalSummary = await summarizeBlockVolume(loaded.volume);
  const copiedSummary = await summarizeBlockVolume(copied.volume);
  assert.equal(copied.contentHash, loaded.contentHash);
  assert.deepEqual(copiedSummary.blockCounts, originalSummary.blockCounts);
  assert.equal(copiedSummary.seed, originalSummary.seed);

  const bytes = await fs.readFile(copyPath);
  const fromBytes = await readVolumeBytes(bytes, copyPath);
  assert.equal(fromBytes.ok, true);
  assert.equal(fromBytes.contentHash, loaded.contentHash);
});

test("refusal codes name the path", async () => {
  const missing = path.join(PACKAGE_ROOT, "fixtures", "volumes", "does-not-exist.chunkvol");
  const missingResult = await readVolumeFile(missing);
  assert.equal(missingResult.code, "cannot-read-volume");
  assert.equal(missingResult.class, "permanent");
  assert.match(missingResult.reason, /does-not-exist/);
  assert.equal(missingResult.volumePath, path.resolve(missing));

  const truncated = await readVolumeFile(truncatedVolumePath());
  assert.equal(truncated.code, "invalid-volume");
  assert.equal(truncated.volumePath, path.resolve(truncatedVolumePath()));

  const scratch = await readVolumeFile(scratchWorldFixturePath());
  assert.equal(scratch.code, "not-a-volume-file");
  assert.equal(scratch.volumePath, path.resolve(scratchWorldFixturePath()));

  const dir = await tempDir("chunk-sampler-unknown-");
  const unknownPath = path.join(dir, "unknown.chunkvol");
  const loaded = await readVolumeFile(fixtureVolumePath());
  const document = JSON.parse(await fs.readFile(fixtureVolumePath(), "utf8"));
  document.formatVersion = 99;
  await fs.writeFile(unknownPath, `${JSON.stringify(document, null, 2)}\n`);
  const unknown = await readVolumeFile(unknownPath);
  assert.equal(unknown.code, "unknown-format-version");
  assert.equal(unknown.formatVersion, 99);
  assert.equal(unknown.volumePath, unknownPath);
  assert.match(unknown.reason, /99/);

  const changed = await readVolumeFile(fixtureVolumePath(), { contentHash: "sha256:deadbeef" });
  assert.equal(changed.code, "volume-changed");
  assert.equal(changed.volumePath, path.resolve(fixtureVolumePath()));

  await fs.writeFile(path.join(dir, "not-a-dir"), "x");
  const writeFail = await writeVolumeFile(loaded.volume, path.join(dir, "not-a-dir", "out.chunkvol"));
  assert.equal(writeFail.ok, false);
  assert.equal(writeFail.code, "cannot-write-volume");
  assert.equal(writeFail.class, "permanent");
});

test("concurrent reads of the same fixture succeed", async () => {
  const [first, second] = await Promise.all([
    readVolumeFile(fixtureVolumePath()),
    readVolumeFile(fixtureVolumePath()),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.contentHash, second.contentHash);
  assert.equal(first.seed, "42");
});

test("cache cleanup during readVolumeFile does not reject or rewrite the caller file", async () => {
  const cachePath = await tempDir("chunk-sampler-cleanup-");
  await fs.mkdir(path.join(cachePath, "logs"), { recursive: true });
  await fs.writeFile(path.join(cachePath, "leftover.partial"), "tmp");
  const before = await fs.readFile(fixtureVolumePath());
  const cleanup = runCacheCleanup({ cachePath });
  const loaded = await readVolumeFile(fixtureVolumePath());
  const cleaned = await cleanup;
  const after = await fs.readFile(fixtureVolumePath());
  assert.equal(loaded.ok, true);
  assert.equal(cleaned.ok, true);
  assert.deepEqual(after, before);
});

test("64-bit seed round-trips as a decimal string", async () => {
  const loaded = await readVolumeFile(fixture64BitVolumePath());
  assert.equal(loaded.ok, true);
  assert.equal(loaded.seed, "9007199254740993");
  assert.equal(typeof loaded.seed, "string");
  const summary = await summarizeBlockVolume(loaded.volume);
  assert.equal(summary.seed, "9007199254740993");

  const dir = await tempDir("chunk-sampler-seed-");
  const written = await writeVolumeFile(loaded.volume, path.join(dir, "seed.chunkvol"));
  const reread = await readVolumeFile(written.volumePath);
  const again = await summarizeBlockVolume(reread.volume);
  assert.equal(reread.seed, "9007199254740993");
  assert.equal(again.seed, "9007199254740993");
});

test("writeSurfacePng writes a PNG and a PNG failure leaves the volume available", async () => {
  const loaded = await readVolumeFile(fixtureVolumePath());
  const dir = await tempDir("chunk-sampler-png-");
  const pngPath = path.join(dir, "surface.png");
  const written = await writeSurfacePng(loaded.volume, pngPath);
  assert.equal(written.ok, true);
  const png = await fs.readFile(pngPath);
  assert.equal(png[0], 137);
  assert.equal(png[1], 80);
  assert.equal(png[2], 78);
  assert.equal(png[3], 71);

  await fs.writeFile(path.join(dir, "not-a-dir"), "x");
  const failed = await writeSurfacePng(loaded.volume, path.join(dir, "not-a-dir", "surface.png"));
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "cannot-write-volume");
  const still = await readBlock(loaded.volume, 0, 0, 0);
  assert.equal(still.ok, true);
  const summary = await summarizeBlockVolume(loaded.volume);
  assert.equal(summary.ok, true);
});

test("failures are structured results; fixture seed 42 is readable; example failure is documented", async () => {
  const missing = await readVolumeFile(path.join(PACKAGE_ROOT, "no-such.chunkvol"));
  assert.equal(missing.ok, false);
  assert.equal(typeof missing.class, "string");
  assert.equal(typeof missing.code, "string");
  assert.equal(typeof missing.reason, "string");
  assert.equal(missing.failure.class, missing.class);

  const loaded = await readVolumeFile(fixtureVolumePath());
  assert.equal(loaded.seed, "42");
  assert.notEqual(loaded.seed, "43");

  const example = JSON.parse(await fs.readFile(exampleFailurePath(), "utf8"));
  assert.equal(example.class, "permanent");
  assert.equal(example.code, "pack-failed-to-load");
  assert.equal(example.seed, "42");
  assert.equal(example.packFolder, "fixtures/packs/sample-hills");
  assert.ok(example.region);

  const packMarker = await fs.readFile(path.join(fixturePackPath(), ".worldgen-files-fixture"), "utf8");
  assert.match(packMarker, /fixture-pack/);
});
