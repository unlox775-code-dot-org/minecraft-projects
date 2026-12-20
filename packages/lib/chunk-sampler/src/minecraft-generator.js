import { spawn } from "node:child_process";
import net from "node:net";
import { cutRegionFromWorld } from "./anvil.js";
import { recordGenerationTelemetry } from "./telemetry.js";
import {
  fs,
  fsSync,
  inspectJdk,
  path,
  sleep,
} from "./runtime.js";

let crashOnceArmed = process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH_ONCE === "1";
let crashAlways = process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH === "1";
const activeScratchWorlds = new Set();
const ACTIVE_MARKER = ".chunk-sampler-generating";

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function markerPath(scratchWorldPath) {
  return path.join(path.resolve(scratchWorldPath), ACTIVE_MARKER);
}

export function isActiveScratchWorld(scratchWorldPath) {
  if (!scratchWorldPath) return false;
  const resolved = path.resolve(scratchWorldPath);
  if (activeScratchWorlds.has(resolved)) return true;
  const marker = markerPath(resolved);
  if (!fsSync.existsSync(marker)) return false;
  try {
    const parsed = JSON.parse(fsSync.readFileSync(marker, "utf8"));
    return pidAlive(Number(parsed.pid));
  } catch {
    return true;
  }
}

function registerScratchWorld(scratchWorldPath) {
  if (!scratchWorldPath) return;
  const resolved = path.resolve(scratchWorldPath);
  activeScratchWorlds.add(resolved);
  fsSync.mkdirSync(resolved, { recursive: true });
  fsSync.writeFileSync(markerPath(resolved), `${JSON.stringify({ pid: process.pid, at: Date.now() })}\n`);
}

function unregisterScratchWorld(scratchWorldPath) {
  if (!scratchWorldPath) return;
  const resolved = path.resolve(scratchWorldPath);
  activeScratchWorlds.delete(resolved);
  try {
    fsSync.unlinkSync(markerPath(resolved));
  } catch {
    // Marker can already be gone with the scratch world.
  }
}
const failSeeds = new Set(
  String(process.env.CHUNK_SAMPLER_FAIL_SEED || "")
    .split(",")
    .map((seed) => seed.trim())
    .filter(Boolean),
);

export function armGeneratorCrashOnce() {
  crashOnceArmed = true;
}

export function setGeneratorCrashAlways(value) {
  crashAlways = Boolean(value);
}

export function armGeneratorFailSeed(seed) {
  if (seed != null) failSeeds.add(String(seed));
}

export function clearGeneratorFailSeeds() {
  failSeeds.clear();
}

export function isGeneratorFailSeed(seed) {
  return failSeeds.has(String(seed));
}

function shouldForceCrash(seed) {
  if (isGeneratorFailSeed(seed)) return true;
  if (crashAlways || process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH === "1") return true;
  if (crashOnceArmed || process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH_ONCE === "1") {
    crashOnceArmed = false;
    delete process.env.CHUNK_SAMPLER_FORCE_GENERATOR_CRASH_ONCE;
    return true;
  }
  return false;
}

function cancelledError() {
  const error = new Error("Generation was cancelled.");
  error.code = "cancelled";
  error.cancelled = true;
  return error;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function copyPackFiles({ packFolder, files, destination }) {
  await fs.mkdir(destination, { recursive: true });
  for (const file of files) {
    const from = path.join(packFolder, file.path);
    const to = path.join(destination, file.path);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
  }
}

function neededChunkBox(region) {
  return {
    minX: region.originX,
    minZ: region.originZ,
    maxX: region.originX + region.sizeX - 1,
    maxZ: region.originZ + region.sizeZ - 1,
  };
}

function waitForLog(child, pattern, timeoutMs, abortSignal) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      cleanup();
      const error = new Error(`Minecraft generator timed out waiting for ${pattern}.`);
      error.code = "generator-crash";
      error.transient = true;
      reject(error);
    }, timeoutMs);

    function onData(chunk) {
      buffer += chunk.toString("utf8");
      if (pattern.test(buffer)) {
        cleanup();
        resolve(buffer);
      }
    }

    function onExit(code) {
      cleanup();
      if (abortSignal?.aborted) {
        reject(cancelledError());
        return;
      }
      const error = new Error(`Minecraft generator exited with code ${code} before becoming ready.`);
      error.code = /Failed to load datapacks|Failed to load registries|Errors in registry/.test(buffer)
        ? "pack-failed-to-load"
        : "generator-crash";
      error.permanent = error.code === "pack-failed-to-load";
      error.transient = error.code !== "pack-failed-to-load";
      error.log = buffer;
      reject(error);
    }

    function onAbort() {
      cleanup();
      reject(cancelledError());
    }

    function cleanup() {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);
      abortSignal?.removeEventListener("abort", onAbort);
    }

    if (abortSignal?.aborted) {
      cleanup();
      reject(cancelledError());
      return;
    }
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", onExit);
    abortSignal?.addEventListener("abort", onAbort, { once: true });
  });
}

function collectOutput(child) {
  let buffer = "";
  const onData = (chunk) => {
    buffer += chunk.toString("utf8");
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  return () => buffer;
}

function writeServerCommand(child, command) {
  try {
    if (!child?.stdin || child.stdin.destroyed || child.exitCode != null) return false;
    child.stdin.write(command.endsWith("\n") ? command : `${command}\n`);
    return true;
  } catch {
    return false;
  }
}

async function stopServer(child, timeoutMs) {
  if (!child || child.exitCode != null) return;
  writeServerCommand(child, "stop");
  const stopped = await Promise.race([
    new Promise((resolve) => child.once("exit", () => resolve(true))),
    sleep(timeoutMs).then(() => false),
  ]);
  if (!stopped && child.exitCode == null) {
    child.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => child.once("exit", resolve)),
      sleep(5_000),
    ]);
  }
  if (child.exitCode == null) child.kill("SIGKILL");
}

export async function runMinecraftGenerator({
  requestId,
  minecraftVersion,
  cachePath,
  packFolder,
  seed,
  region,
  files,
  suggestedWorldDatapackName,
  generationSource,
  jdkPath,
  timeoutMs,
  abortSignal,
}) {
  const started = Date.now();
  const scratch = path.join(path.resolve(cachePath), "worlds", `generate-${requestId}`);
  const worldPath = path.join(scratch, "world");
  if (abortSignal?.aborted) throw cancelledError();
  if (fsSync.existsSync(scratch) && !isActiveScratchWorld(scratch)) {
    await fs.rm(scratch, { recursive: true, force: true });
  }
  registerScratchWorld(scratch);
  await fs.mkdir(worldPath, { recursive: true });

  const jdk = inspectJdk({ minecraftVersion, jdkPath });
  const javaBin = jdk.jdkPath === "java" || !jdk.jdkPath ? "java" : jdk.jdkPath;
  const serverJar = path.join(path.resolve(cachePath), "versions", minecraftVersion, "server.jar");
  if (!fsSync.existsSync(serverJar)) {
    const error = new Error(`Cache path ${cachePath} is missing server.jar for Minecraft ${minecraftVersion}.`);
    error.code = "missing-game-files";
    error.setup = true;
    throw error;
  }

  const vanilla = String(packFolder).startsWith("vanilla:") || generationSource === "vanilla-datapack";
  if (!vanilla) {
    const datapackDir = path.join(worldPath, "datapacks", suggestedWorldDatapackName || "workshop-pack");
    await copyPackFiles({
      packFolder,
      files: files || [],
      destination: datapackDir,
    });
  }

  const port = await freePort();
  await fs.writeFile(path.join(scratch, "eula.txt"), "eula=true\n");
  await fs.writeFile(
    path.join(scratch, "server.properties"),
    [
      "online-mode=false",
      `level-seed=${seed}`,
      "level-name=world",
      "max-tick-time=-1",
      "spawn-protection=0",
      "view-distance=4",
      "simulation-distance=4",
      "sync-chunk-writes=true",
      "pause-when-empty-seconds=-1",
      `server-port=${port}`,
      "motd=chunk-sampler-generate",
      "",
    ].join("\n"),
  );

  recordGenerationTelemetry({
    event: "scratch-world-created",
    requestId,
    scratchWorldPath: scratch,
    packFolder,
    seed,
    region,
  });

  if (shouldForceCrash(seed)) {
    recordGenerationTelemetry({
      event: "generator-forced-crash",
      requestId,
      seed,
      scratchWorldPath: scratch,
    });
    const error = new Error(
      isGeneratorFailSeed(seed)
        ? `Forced generator kill for seed ${seed}.`
        : "Forced generator crash for retry testing.",
    );
    error.code = "generator-crash";
    error.transient = true;
    throw error;
  }
  if (abortSignal?.aborted) throw cancelledError();

  const child = spawn(javaBin, ["-Xmx1G", "-jar", serverJar, "nogui"], {
    cwd: scratch,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, JAVA_TOOL_OPTIONS: process.env.JAVA_TOOL_OPTIONS || "" },
  });
  child.stdin?.on("error", () => {
    // Cancel can close the generator stdin before stop/save commands flush.
  });
  child.stdout?.on("error", () => {});
  child.stderr?.on("error", () => {});
  const output = collectOutput(child);
  recordGenerationTelemetry({
    event: "generator-process-start",
    requestId,
    pid: child.pid,
    scratchWorldPath: scratch,
    javaBin,
    serverJar,
    nogui: true,
    datapackCopied: !vanilla,
  });

  const remaining = () => Math.max(1_000, timeoutMs - (Date.now() - started));
  const onAbort = () => {
    stopServer(child, 2_000);
  };
  abortSignal?.addEventListener("abort", onAbort, { once: true });
  try {
    await waitForLog(child, /Done \(/, remaining(), abortSignal);
    if (abortSignal?.aborted) throw cancelledError();
    const box = neededChunkBox(region);
    writeServerCommand(child, `forceload add ${box.minX} ${box.minZ} ${box.maxX} ${box.maxZ}`);
    const fullDeadline = Date.now() + Math.min(remaining(), 30_000);
    let lastCutError = null;
    while (Date.now() < fullDeadline) {
      if (abortSignal?.aborted) throw cancelledError();
      writeServerCommand(child, "save-all flush");
      await sleep(750);
      try {
        await cutRegionFromWorld(worldPath, region);
        lastCutError = null;
        break;
      } catch (error) {
        lastCutError = error;
      }
    }
    if (lastCutError) throw lastCutError;
    await stopServer(child, 15_000);
    recordGenerationTelemetry({
      event: "generator-process-exit",
      requestId,
      pid: child.pid,
      exitCode: child.exitCode,
      scratchWorldPath: scratch,
    });

    const log = output();
    if (/Failed to load datapacks|Failed to load registries/.test(log)) {
      const error = new Error(`Minecraft rejected pack folder ${packFolder}.`);
      error.code = "pack-failed-to-load";
      error.permanent = true;
      throw error;
    }

    const cut = await cutRegionFromWorld(worldPath, region);
    return {
      ...cut,
      scratchWorldPath: scratch,
      generationTimeMs: Date.now() - started,
      log,
    };
  } catch (error) {
    await stopServer(child, 5_000);
    recordGenerationTelemetry({
      event: "generator-process-exit",
      requestId,
      pid: child.pid,
      exitCode: child.exitCode,
      scratchWorldPath: scratch,
      error: error.message,
    });
    throw error;
  } finally {
    abortSignal?.removeEventListener("abort", onAbort);
  }
}

export async function cleanupScratchWorld(scratchWorldPath) {
  if (!scratchWorldPath) return { cleaned: false };
  try {
    unregisterScratchWorld(scratchWorldPath);
    await fs.rm(scratchWorldPath, { recursive: true, force: true });
    recordGenerationTelemetry({
      event: "scratch-world-cleaned",
      scratchWorldPath,
      cleaned: true,
    });
    return { cleaned: true };
  } catch (error) {
    recordGenerationTelemetry({
      event: "scratch-world-cleaned",
      scratchWorldPath,
      cleaned: false,
      error: error.message,
    });
    return { cleaned: false };
  }
}
