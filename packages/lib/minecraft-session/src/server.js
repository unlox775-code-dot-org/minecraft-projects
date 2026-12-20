import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  SAVE_RETRY_BUDGET_MS,
  START_RETRY_BUDGET_MS,
  WORLD_GENERATING_NOTICE_MS,
  inspectJdk,
  sleep,
  withTimeBackoff,
} from "./runtime.js";

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : null;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

export function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

function sanitizeWorldName(packFolder, seed) {
  const raw = packFolder === "vanilla" || String(packFolder).startsWith("vanilla:")
    ? "vanilla"
    : path.basename(String(packFolder));
  const safePack = raw.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "world";
  const safeSeed = String(seed).replace(/[^0-9-]+/g, "") || "0";
  return `${safePack}-${safeSeed}`;
}

export async function chooseWorldPath({ cachePath, packFolder, seed, worldSavePath }) {
  if (worldSavePath) return path.resolve(worldSavePath);
  const worlds = path.join(path.resolve(cachePath), "worlds");
  await fs.mkdir(worlds, { recursive: true });
  const base = sanitizeWorldName(packFolder, seed);
  let candidate = path.join(worlds, base);
  let suffix = 2;
  while (fsSync.existsSync(candidate)) {
    candidate = path.join(worlds, `${base}-${suffix}`);
    suffix += 1;
  }
  return candidate;
}

export async function worldPathReadable(worldPath) {
  try {
    const stat = await fs.stat(worldPath);
    if (!stat.isDirectory()) return false;
    await fs.access(worldPath, fsSync.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function serverProperties({ seed, gamePort, queryPort }) {
  return [
    "#Minecraft server properties",
    "accepts-transfers=false",
    "allow-flight=true",
    "broadcast-console-to-ops=true",
    "difficulty=easy",
    "enable-query=true",
    "enable-rcon=false",
    "enable-status=true",
    "enforce-secure-profile=false",
    "force-gamemode=false",
    "gamemode=survival",
    "generate-structures=true",
    "level-name=world",
    `level-seed=${seed}`,
    "level-type=minecraft\\:normal",
    "max-players=1",
    "max-tick-time=60000",
    "motd=minecraft-session",
    "online-mode=false",
    "pause-when-empty-seconds=-1",
    `query.port=${queryPort}`,
    "rcon.password=",
    "server-ip=127.0.0.1",
    `server-port=${gamePort}`,
    "simulation-distance=4",
    "spawn-protection=0",
    "sync-chunk-writes=true",
    "view-distance=4",
    "white-list=false",
    "",
  ].join("\n");
}

async function appendLog(logPath, chunk) {
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  await fs.appendFile(logPath, chunk);
}

export function readLogText(logPath, minecraftLogPath) {
  let text = "";
  if (fsSync.existsSync(logPath)) text += fsSync.readFileSync(logPath, "utf8");
  if (minecraftLogPath && fsSync.existsSync(minecraftLogPath)) {
    text += `\n${fsSync.readFileSync(minecraftLogPath, "utf8")}`;
  }
  return text;
}

export async function launchDedicatedServer(session, hooks = {}) {
  const jdk = inspectJdk({ minecraftVersion: session.minecraftVersion, jdkPath: session.jdkPath });
  if (!jdk.found || !jdk.matches) {
    const error = new Error(`Minecraft ${session.minecraftVersion} needs a matching JDK.`);
    error.permanent = true;
    error.code = "runtime-not-ready";
    throw error;
  }
  const javaBin = jdk.jdkPath === "java" ? "java" : jdk.jdkPath;
  const serverJar = path.join(session.cachePath, "versions", session.minecraftVersion, "server.jar");
  const workDir = session.workDir;
  const universe = path.dirname(session.worldPath);
  const worldName = path.basename(session.worldPath);
  await fs.mkdir(workDir, { recursive: true });
  await fs.mkdir(universe, { recursive: true });
  await fs.writeFile(path.join(workDir, "eula.txt"), "eula=true\n");

  const started = Date.now();
  let lastError = null;
  let delay = 100;
  while (Date.now() - started <= START_RETRY_BUDGET_MS) {
    session.retryCounts.start = (session.retryCounts.start || 0) + 1;
    try {
      const gamePort = session.ports?.game && (await portIsFree(session.ports.game))
        ? session.ports.game
        : await getFreePort();
      let queryPort = await getFreePort();
      if (queryPort === gamePort) queryPort = await getFreePort();
      if (!(await portIsFree(gamePort))) {
        const error = new Error(`Game port ${gamePort} is busy.`);
        error.code = "port-busy";
        error.port = gamePort;
        throw error;
      }
      session.ports = { game: gamePort, query: queryPort };
      await fs.writeFile(
        path.join(workDir, "server.properties"),
        serverProperties({ seed: session.seed, gamePort, queryPort }),
      );
      const args = [
        "-Xms512M",
        "-Xmx1024M",
        "--enable-native-access=ALL-UNNAMED",
        "-jar",
        serverJar,
        "--nogui",
        "--universe",
        universe,
        "--world",
        worldName,
        "--port",
        String(gamePort),
      ];
      session.launchCommand = [javaBin, ...args].join(" ");
      const child = spawn(javaBin, args, {
        cwd: workDir,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env },
      });
      session.pid = child.pid;
      session.process = child;
      if (hooks.onLaunch) await hooks.onLaunch();
      const minecraftLogPath = path.join(workDir, "logs", "latest.log");
      session.minecraftLogPath = minecraftLogPath;
      const onChunk = (chunk) => {
        appendLog(session.logPath, chunk).catch(() => {});
      };
      child.stdout.on("data", onChunk);
      child.stderr.on("data", onChunk);
      child.on("exit", (code, signal) => {
        session.exitCode = code;
        session.exitSignal = signal;
        if (hooks.onExit) hooks.onExit({ code, signal });
      });
      const ready = await waitForWorldReady(session, child);
      if (!ready.ok) throw ready.error;
      return { child, ports: session.ports, launchCommand: session.launchCommand, pid: child.pid };
    } catch (error) {
      lastError = error;
      if (session.process && !session.process.killed) {
        try {
          session.process.kill("SIGKILL");
        } catch {
          // The next retry starts a fresh process.
        }
      }
      session.process = null;
      session.pid = null;
      if (error?.permanent) throw error;
      const remaining = START_RETRY_BUDGET_MS - (Date.now() - started);
      if (remaining <= 0) break;
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 2_000);
    }
  }
  const exhausted = lastError || new Error("Dedicated server start retries ended.");
  exhausted.code = exhausted.code || "process-start-hiccup";
  throw exhausted;
}

async function waitForWorldReady(session, child) {
  const started = Date.now();
  let noticedGenerating = false;
  while (true) {
    const text = readLogText(session.logPath, session.minecraftLogPath);
    if (/Failed to load datapacks|Failed to load registries|Errors in registry|Couldn't parse data file|Failed to load datapack/i.test(text)) {
      const error = new Error(`Minecraft rejected the datapack for session ${session.sessionId}. Log: ${session.logPath}`);
      error.code = "pack-rejected-by-minecraft";
      error.permanent = true;
      error.logPath = session.logPath;
      return { ok: false, error };
    }
    if (child.exitCode != null || child.signalCode) {
      const error = new Error(`Dedicated server exited before world-ready. Log: ${session.logPath}`);
      error.code = /Failed to load datapacks|Failed to load registries|Errors in registry/i.test(text)
        ? "pack-rejected-by-minecraft"
        : "process-start-hiccup";
      error.permanent = error.code === "pack-rejected-by-minecraft";
      error.logPath = session.logPath;
      return { ok: false, error };
    }
    if (/Done \(/.test(text) && /Starting Minecraft server on /.test(text)) {
      return { ok: true };
    }
    if (/FAILED TO BIND TO PORT|Perhaps a server is already running on that port/i.test(text)) {
      const error = new Error(`Game port ${session.ports.game} is busy. Log: ${session.logPath}`);
      error.code = "port-busy";
      error.port = session.ports.game;
      return { ok: false, error };
    }
    if (!noticedGenerating && Date.now() - started >= WORLD_GENERATING_NOTICE_MS) {
      noticedGenerating = true;
      session.lastError = {
        class: "transient",
        code: "world-still-generating",
        message: `World is still generating after 10 minutes. Session ${session.sessionId} continues. Log: ${session.logPath}`,
        sessionId: session.sessionId,
        worldPath: session.worldPath,
        logPath: session.logPath,
      };
      if (session.onGeneratingNotice) session.onGeneratingNotice(session.lastError);
    }
    await sleep(150);
  }
}

export async function stopDedicatedServer(session) {
  const started = Date.now();
  let delay = 200;
  session.retryCounts.save = session.retryCounts.save || 0;
  while (Date.now() - started <= SAVE_RETRY_BUDGET_MS) {
    session.retryCounts.save += 1;
    const child = session.process;
    if (!child || child.exitCode != null || child.signalCode) {
      const saved = await worldLooksSaved(session.worldPath);
      return {
        saved,
        unsaved: saved ? null : session.worldPath,
      };
    }
    try {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write("stop\n");
      } else if (typeof child.kill === "function") {
        child.kill("SIGTERM");
      }
    } catch {
      // Retry below if the process is still alive.
    }
    const exited = await waitForExit(child, Math.min(15_000, SAVE_RETRY_BUDGET_MS - (Date.now() - started)));
    if (exited) {
      await sleep(250);
      const saved = await worldLooksSaved(session.worldPath);
      if (saved) return { saved: true, unsaved: null };
    }
    session.lastError = {
      class: "transient",
      code: "save-delayed",
      message: `World save is delayed for ${session.worldPath}. Retrying stop.`,
      sessionId: session.sessionId,
      worldPath: session.worldPath,
      logPath: session.logPath,
    };
    if (session.onSaveDelayed) session.onSaveDelayed(session.lastError);
    const remaining = SAVE_RETRY_BUDGET_MS - (Date.now() - started);
    if (remaining <= 0) break;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, 2_000);
  }
  if (session.process && session.process.exitCode == null && !session.process.signalCode) {
    try {
      session.process.kill("SIGTERM");
    } catch {
      // The world folder stays on disk either way.
    }
    await waitForExit(session.process, 5_000);
  }
  const saved = await worldLooksSaved(session.worldPath);
  return {
    saved,
    unsaved: saved ? null : session.worldPath,
  };
}

async function waitForExit(child, budgetMs) {
  if (!child || child.exitCode != null || child.signalCode) return true;
  const started = Date.now();
  while (Date.now() - started < budgetMs) {
    if (child.exitCode != null || child.signalCode) return true;
    await sleep(100);
  }
  return child.exitCode != null || Boolean(child.signalCode);
}

export async function worldLooksSaved(worldPath) {
  if (!worldPath) return false;
  const levelDat = path.join(worldPath, "level.dat");
  try {
    const stat = await fs.stat(levelDat);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export async function readLogLines(logPath, maxLines = 200) {
  if (!fsSync.existsSync(logPath)) {
    return { lines: [], logFileMissing: true };
  }
  const text = await fs.readFile(logPath, "utf8");
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return { lines: lines.slice(-Math.max(1, maxLines)), logFileMissing: false };
}

export { withTimeBackoff };
