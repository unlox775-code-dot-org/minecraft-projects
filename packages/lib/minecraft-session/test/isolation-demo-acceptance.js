import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { minecraftWindowOpenForPid } from "../src/client.js";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  defaultCachePath,
  fixturePackPath,
  getSessionDiagnostics,
  getSessionLogs,
  prepareRuntime,
  stopMinecraftSession,
} from "../index.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_PACK = fixturePackPath();
const REAL_PACK = path.resolve(PACKAGE_ROOT, "../worldgen-files/fixtures/complete-hill-pack");

async function tempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function linkSharedGameFiles(cachePath) {
  const shared = defaultCachePath();
  await fs.mkdir(cachePath, { recursive: true });
  for (const name of ["versions", "libraries", "assets"]) {
    const source = path.join(shared, name);
    const dest = path.join(cachePath, name);
    if (!fsSync.existsSync(source)) {
      throw new Error(`Shared game-file cache is missing ${source}`);
    }
    if (!fsSync.existsSync(dest)) await fs.symlink(source, dest);
  }
}

async function readyCache() {
  const cachePath = await tempDir("minecraft-session-demo-");
  await linkSharedGameFiles(cachePath);
  await acceptRuntimeEula({ cachePath, confirmed: true });
  const prepared = await prepareRuntime({
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    downloadMissingGameFiles: false,
  });
  assert.equal(prepared.status, "ready", prepared.help);
  return cachePath;
}

function request(port, method, pathname, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: pathname,
      method,
      headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : undefined,
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if ((res.headers["content-type"] || "").includes("json")) resolve(JSON.parse(text));
        else resolve(text);
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForDemo(child) {
  const started = Date.now();
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  while (Date.now() - started < 10_000) {
    const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
    if (match) return Number(match[1]);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Demo did not start: ${output}`);
}

async function waitForDemoState(port, focus, wanted, budgetMs = 180_000) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : [wanted]);
  const started = Date.now();
  let last = null;
  while (Date.now() - started < budgetMs) {
    last = await request(port, "POST", "/api/inspect", focus);
    if (last.session?.ok && wantedSet.has(last.session.state)) return last;
    if (last.session?.ok && ["stopped", "crashed", "stopped-without-save"].includes(last.session.state) && !wantedSet.has(last.session.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Demo timed out waiting for ${[...wantedSet].join("|")}: ${JSON.stringify(last?.session)}`);
}

test("Isolation Demo status page shows SAMPLE DATA and REAL PACK banners", { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, ["isolation-demo/server.js"], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, MINECRAFT_SESSION_DEMO_NO_OPEN: "1", MINECRAFT_SESSION_DEMO_PORT: "18770" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const port = await waitForDemo(child);
    const html = await request(port, "GET", "/");
    assert.match(html, /minecraft-session Isolation Demo/);
    assert.match(html, /SAMPLE DATA/);
    const defaults = await request(port, "GET", "/api/defaults");
    assert.equal(defaults.defaults.packFolder, FIXTURE_PACK);
    assert.equal(defaults.defaults.seed, "42");
    const sample = await request(port, "POST", "/api/inspect", {
      packFolder: FIXTURE_PACK,
      cachePath: defaults.defaults.cachePath,
    });
    assert.ok(sample.banners.includes("SAMPLE DATA"));
    const real = await request(port, "POST", "/api/inspect", {
      packFolder: REAL_PACK,
      cachePath: defaults.defaults.cachePath,
    });
    assert.ok(real.banners.includes("REAL PACK"));
  } finally {
    child.kill("SIGTERM");
  }
});

test("Isolation Demo server path starts, inspects, captures no-window, stops, and Reset keeps the world", { timeout: 240_000 }, async () => {
  const cachePath = await readyCache();
  const child = spawn(process.execPath, ["isolation-demo/server.js"], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, MINECRAFT_SESSION_DEMO_NO_OPEN: "1", MINECRAFT_SESSION_DEMO_PORT: "18771" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const focus = {
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "server",
  };
  try {
    const port = await waitForDemo(child);
    const recheck = await request(port, "POST", "/api/recheck", focus);
    assert.equal(recheck.runtime.status, "ready");
    const started = await request(port, "POST", "/api/start", { ...focus, requestId: `demo-test-${Date.now()}` });
    assert.equal(started.start.ok, true, started.start.error?.message);
    const ready = await waitForDemoState(port, { ...focus, sessionId: started.start.sessionId }, "world-ready");
    assert.ok(ready.session.worldPath);
    const captured = await request(port, "POST", "/api/capture", { ...focus, sessionId: started.start.sessionId });
    assert.equal(captured.capture.reason, "no-window");
    const logs = await request(port, "POST", "/api/logs", { ...focus, sessionId: started.start.sessionId });
    assert.ok(logs.logs.logPath);
    const stopped = await request(port, "POST", "/api/stop", { ...focus, sessionId: started.start.sessionId });
    assert.equal(stopped.stop.saveResult, "saved");
    const worldPath = stopped.stop.worldPath;
    const reset = await request(port, "POST", "/api/reset", focus);
    assert.equal(reset.ok, true);
    assert.equal(reset.defaults.seed, "42");
    assert.equal(reset.defaults.packFolder, FIXTURE_PACK);
    assert.equal(fsSync.existsSync(worldPath), true);
  } finally {
    child.kill("SIGTERM");
  }
});

test("Isolation Demo labeled simulations do not replace the fixture or wipe the cache", { timeout: 60_000 }, async () => {
  const cachePath = await readyCache();
  const child = spawn(process.execPath, ["isolation-demo/server.js"], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, MINECRAFT_SESSION_DEMO_NO_OPEN: "1", MINECRAFT_SESSION_DEMO_PORT: "18772" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const port = await waitForDemo(child);
    const missing = await request(port, "POST", "/api/simulate", {
      simulation: "missing-pack",
      cachePath,
      packFolder: FIXTURE_PACK,
      seed: "42",
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
    });
    assert.equal(missing.label, "SIMULATION");
    assert.equal(missing.start.error.code, "pack-folder-missing");
    const omitted = await request(port, "POST", "/api/start", {
      cachePath,
      packFolder: "",
      seed: "42",
      mode: "server",
      minecraftVersion: TARGET_MINECRAFT_VERSION,
    });
    assert.equal(omitted.start.packFolder, FIXTURE_PACK);
    const libraryOmit = await request(port, "POST", "/api/simulate", {
      simulation: "missing-pack",
      cachePath,
      seed: "42",
    });
    assert.equal(libraryOmit.start.ok, false);
    assert.equal(fsSync.existsSync(path.join(cachePath, "versions", TARGET_MINECRAFT_VERSION, "server.jar")), true);
  } finally {
    child.kill("SIGTERM");
  }
});

test("Isolation Demo client start opens the Minecraft window", { timeout: 420_000 }, async () => {
  const cachePath = await readyCache();
  const child = spawn(process.execPath, ["isolation-demo/server.js"], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, MINECRAFT_SESSION_DEMO_NO_OPEN: "1", MINECRAFT_SESSION_DEMO_PORT: "18773" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const focus = {
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath,
    packFolder: FIXTURE_PACK,
    seed: "42",
    mode: "client",
  };
  try {
    const port = await waitForDemo(child);
    const html = await request(port, "GET", "/");
    assert.match(html, /SAMPLE DATA/);
    const started = await request(port, "POST", "/api/start", { ...focus, requestId: `demo-client-${Date.now()}` });
    assert.equal(started.start.ok, true, started.start.error?.message);
    const ready = await waitForDemoState(port, { ...focus, sessionId: started.start.sessionId }, ["world-ready", "stopped", "crashed"], 360_000);
    assert.equal(ready.session.state, "world-ready", ready.session.lastError?.message);
    const diagnostics = await getSessionDiagnostics({ sessionId: started.start.sessionId, cachePath });
    const logs = await getSessionLogs({ sessionId: started.start.sessionId, cachePath, maxLines: 400 });
    const windowOpen = minecraftWindowOpenForPid(diagnostics.pid) || /Created window/i.test((logs.lines || []).join("\n"));
    assert.equal(windowOpen, true);
    await stopMinecraftSession({ sessionId: started.start.sessionId, cachePath });
  } finally {
    child.kill("SIGTERM");
  }
});

test("demo-agent starts a server session, prints snapshot and logs, and stops without a browser", { timeout: 180_000 }, async () => {
  const cachePath = await readyCache();
  const child = spawn(process.execPath, [
    "isolation-demo/demo-agent.js",
    "--cache", cachePath,
    "--pack", FIXTURE_PACK,
    "--seed", "42",
    "--mode", "server",
  ], {
    cwd: PACKAGE_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  child.stderr.on("data", (chunk) => {
    err += chunk;
  });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0, err || out);
  const printed = JSON.parse(out);
  assert.equal(printed.ok, true);
  assert.ok(printed.snapshot.sessionId);
  assert.ok(printed.worldPath);
  assert.ok(printed.logPath);
  assert.equal(printed.snapshot.mode, "server");
  assert.equal(printed.capture.reason, "no-window");
  assert.equal(printed.stop.saveResult, "saved");
});
