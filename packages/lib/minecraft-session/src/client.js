import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { worldHasLevelDat } from "./nbt.js";
import {
  START_RETRY_BUDGET_MS,
  SAVE_RETRY_BUDGET_MS,
  WORLD_GENERATING_NOTICE_MS,
  CAPTURE_BUSY_BUDGET_MS,
  inspectJdk,
  packageRoot,
  sleep,
} from "./runtime.js";
import {
  launchDedicatedServer,
  stopDedicatedServer,
  worldLooksSaved,
} from "./server.js";

function osName() {
  if (process.platform === "darwin") return "osx";
  if (process.platform === "win32") return "windows";
  return "linux";
}

function osArch() {
  const arch = os.arch();
  if (arch === "x64") return "x86_64";
  if (arch === "ia32") return "x86";
  return arch;
}

function ruleAllows(rules, features = {}) {
  if (!rules || !rules.length) return true;
  let allowed = false;
  for (const rule of rules) {
    let matches = true;
    if (rule.os) {
      if (rule.os.name && rule.os.name !== osName()) matches = false;
      if (rule.os.arch) {
        const wanted = rule.os.arch;
        const actual = osArch();
        if (wanted === "x86") {
          if (actual !== "x86") matches = false;
        } else if (wanted !== actual) {
          matches = false;
        }
      }
      if (rule.os.version) {
        // Version regexes are launcher-only; a mismatch here would skip needed jars.
      }
    }
    if (rule.features) {
      for (const [key, value] of Object.entries(rule.features)) {
        if (Boolean(features[key]) !== Boolean(value)) matches = false;
      }
    }
    if (!matches) continue;
    allowed = rule.action === "allow";
  }
  return allowed;
}

async function realPathOr(target) {
  try {
    return await fs.realpath(target);
  } catch {
    return target;
  }
}

async function appendLog(logPath, chunk) {
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  await fs.appendFile(logPath, chunk);
}

function readLogText(logPath, minecraftLogPath) {
  let text = "";
  if (logPath && fsSync.existsSync(logPath)) text += fsSync.readFileSync(logPath, "utf8");
  if (minecraftLogPath && fsSync.existsSync(minecraftLogPath)) {
    text += `\n${fsSync.readFileSync(minecraftLogPath, "utf8")}`;
  }
  return text;
}

function versionJsonPath(session) {
  return path.join(session.cachePath, "versions", session.minecraftVersion, "version.json");
}

function clientJarPath(session) {
  return path.join(session.cachePath, "versions", session.minecraftVersion, "client.jar");
}

export function clientGameDir(session) {
  return path.join(session.workDir, "client");
}

export function clientAgentDir(session) {
  return path.join(session.workDir, "client-agent");
}

function parseAgentMap(text) {
  const result = {};
  for (const line of String(text || "").split("\n")) {
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    result[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return result;
}

export async function readClientAgentStatus(session) {
  const statusPath = path.join(clientAgentDir(session), "status.txt");
  if (!fsSync.existsSync(statusPath)) return null;
  try {
    return parseAgentMap(await fs.readFile(statusPath, "utf8"));
  } catch {
    return null;
  }
}

async function sendClientAgentCommand(session, action, extras = {}, budgetMs = 15_000) {
  const agentDir = clientAgentDir(session);
  await fs.mkdir(agentDir, { recursive: true });
  const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const resultPath = path.join(agentDir, `result-${id}.txt`);
  const lines = [`id=${id}`, `action=${action}`];
  for (const [key, value] of Object.entries(extras)) {
    if (value == null) continue;
    lines.push(`${key}=${value}`);
  }
  await fs.writeFile(path.join(agentDir, "command.txt"), `${lines.join("\n")}\n`);
  const started = Date.now();
  while (Date.now() - started < budgetMs) {
    if (fsSync.existsSync(resultPath)) {
      const parsed = parseAgentMap(await fs.readFile(resultPath, "utf8"));
      try {
        await fs.unlink(resultPath);
      } catch {
        // The next command writes a new result file.
      }
      return parsed;
    }
    if (session.process && (session.process.exitCode != null || session.process.signalCode)) {
      const error = new Error(`Minecraft client exited during ${action}. Log: ${session.logPath}`);
      error.code = "session-crashed";
      error.permanent = true;
      throw error;
    }
    await sleep(100);
  }
  return { ok: "false", busy: "true", error: "window-busy" };
}

export async function putClientInSpectator(session) {
  const started = Date.now();
  let delay = 150;
  let last = null;
  while (Date.now() - started <= 20_000) {
    last = await sendClientAgentCommand(session, "spectator", {}, 8_000);
    if (last.ok === "true" && last.x != null && last.y != null && last.z != null) {
      return {
        x: Number(last.x),
        y: Number(last.y),
        z: Number(last.z),
      };
    }
    const remaining = 20_000 - (Date.now() - started);
    if (remaining <= 0) break;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, 1_000);
  }
  const error = new Error(
    `Could not put session ${session.sessionId} in spectator. ${last?.error || "client agent did not confirm spectator."}`,
  );
  error.code = "world-not-ready";
  throw error;
}

export async function captureClientWindow(session, outputImagePath) {
  const started = Date.now();
  let delay = 200;
  let last = null;
  const resolved = path.resolve(outputImagePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  while (Date.now() - started <= CAPTURE_BUSY_BUDGET_MS) {
    last = await sendClientAgentCommand(session, "capture", { path: resolved }, 8_000);
    if (last.ok === "true" && fsSync.existsSync(resolved)) {
      return { imagePath: resolved };
    }
    const remaining = CAPTURE_BUSY_BUDGET_MS - (Date.now() - started);
    if (remaining <= 0) break;
    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, 1_000);
  }
  const error = new Error(
    `Client window stayed busy for session ${session.sessionId}. ${last?.error || "window-busy"}`,
  );
  error.code = "window-busy";
  error.transient = true;
  throw error;
}

function clientOptionsText() {
  return [
    "onboardAccessibility:false",
    "skipMultiplayerWarning:true",
    "pauseOnLostFocus:false",
    "tutorialStep:none",
    "joinedFirstServer:true",
    "narrator:0",
    "startedCleanly:true",
    "fullscreen:false",
    "renderDistance:8",
    "simulationDistance:6",
    "enableVsync:true",
    "maxFps:120",
    "",
  ].join("\n");
}

async function loadVersionJson(session) {
  const filePath = versionJsonPath(session);
  if (!fsSync.existsSync(filePath)) {
    const error = new Error(
      `Cache path ${session.cachePath} is missing version.json for Minecraft ${session.minecraftVersion}.`,
    );
    error.permanent = true;
    error.code = "runtime-not-ready";
    throw error;
  }
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function buildClasspath(session, versionJson) {
  const librariesRoot = await realPathOr(path.join(session.cachePath, "libraries"));
  const jars = [];
  for (const library of versionJson.libraries || []) {
    if (!ruleAllows(library.rules)) continue;
    const artifact = library.downloads?.artifact;
    if (!artifact?.path) continue;
    const full = path.join(librariesRoot, artifact.path);
    if (!fsSync.existsSync(full)) {
      const error = new Error(`Minecraft client library is missing: ${full}`);
      error.permanent = true;
      error.code = "runtime-not-ready";
      throw error;
    }
    jars.push(full);
  }
  const clientJar = await realPathOr(clientJarPath(session));
  if (!fsSync.existsSync(clientJar)) {
    const error = new Error(`Cache path ${session.cachePath} is missing client.jar for Minecraft ${session.minecraftVersion}.`);
    error.permanent = true;
    error.code = "runtime-not-ready";
    throw error;
  }
  jars.push(clientJar);
  return jars;
}

function toolBesideJava(javaBin, tool) {
  if (!javaBin || javaBin === "java") return tool;
  return path.join(path.dirname(javaBin), tool);
}

async function compileAutoJoinAgent(session, javaBin) {
  const agentDir = path.join(session.workDir, "client-agent");
  const jarPath = path.join(agentDir, "client-auto-join-agent.jar");
  const source = path.join(packageRoot(), "src", "client-auto-join", "ClientAutoJoinAgent.java");
  const sourceStat = await fs.stat(source);
  if (fsSync.existsSync(jarPath)) {
    const jarStat = await fs.stat(jarPath);
    if (jarStat.mtimeMs >= sourceStat.mtimeMs) return jarPath;
  }
  const classes = path.join(agentDir, "classes");
  await fs.mkdir(classes, { recursive: true });
  const javac = toolBesideJava(javaBin, "javac");
  const jarBin = toolBesideJava(javaBin, "jar");
  const compiled = spawnSync(javac, ["-d", classes, source], { encoding: "utf8" });
  if (compiled.status !== 0) {
    const error = new Error(
      `Could not compile the client auto-join agent with ${javac}: ${compiled.stderr || compiled.stdout || "javac failed"}`,
    );
    error.permanent = true;
    error.code = "runtime-not-ready";
    throw error;
  }
  const manifest = path.join(agentDir, "MANIFEST.MF");
  await fs.writeFile(manifest, "Premain-Class: minecraftsession.ClientAutoJoinAgent\nCan-Redefine-Classes: false\n");
  const packed = spawnSync(jarBin, ["cfm", jarPath, manifest, "-C", classes, "."], { encoding: "utf8" });
  if (packed.status !== 0 || !fsSync.existsSync(jarPath)) {
    const error = new Error(
      `Could not package the client auto-join agent with ${jarBin}: ${packed.stderr || packed.stdout || "jar failed"}`,
    );
    error.permanent = true;
    error.code = "runtime-not-ready";
    throw error;
  }
  return jarPath;
}

async function clearStaleWorldLock(worldPath) {
  try {
    await fs.unlink(path.join(worldPath, "session.lock"));
  } catch {
    // A missing lock is the normal case.
  }
}

async function ensureSaveLink(gameDir, worldPath) {
  const saves = path.join(gameDir, "saves");
  await fs.mkdir(saves, { recursive: true });
  const linkName = path.basename(worldPath);
  const linkPath = path.join(saves, linkName);
  try {
    const stat = await fs.lstat(linkPath);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      const current = stat.isSymbolicLink() ? await fs.readlink(linkPath) : linkPath;
      if (path.resolve(path.dirname(linkPath), current) === path.resolve(worldPath) || path.resolve(linkPath) === path.resolve(worldPath)) {
        return linkName;
      }
      await fs.rm(linkPath, { recursive: true, force: true });
    }
  } catch {
    // Create the save link below.
  }
  await fs.symlink(worldPath, linkPath);
  return linkName;
}

export function minecraftWindowsForPid(pid) {
  if (!pid) return [];
  if (process.platform === "darwin") {
    const script = `
import ctypes, ctypes.util, json, sys
from ctypes import c_void_p, c_uint32, c_int32, byref
pid_wanted = int(sys.argv[1])
cf = ctypes.cdll.LoadLibrary(ctypes.util.find_library("CoreFoundation"))
cg = ctypes.cdll.LoadLibrary(ctypes.util.find_library("CoreGraphics"))
cg.CGWindowListCopyWindowInfo.restype = c_void_p
cg.CGWindowListCopyWindowInfo.argtypes = [c_uint32, c_uint32]
cf.CFArrayGetCount.restype = c_int32
cf.CFArrayGetCount.argtypes = [c_void_p]
cf.CFArrayGetValueAtIndex.restype = c_void_p
cf.CFArrayGetValueAtIndex.argtypes = [c_void_p, c_int32]
cf.CFDictionaryGetValue.restype = c_void_p
cf.CFDictionaryGetValue.argtypes = [c_void_p, c_void_p]
cf.CFStringCreateWithCString.restype = c_void_p
cf.CFStringCreateWithCString.argtypes = [c_void_p, ctypes.c_char_p, c_uint32]
cf.CFStringGetCString.restype = ctypes.c_bool
cf.CFStringGetCString.argtypes = [c_void_p, ctypes.c_char_p, c_int32, c_uint32]
cf.CFNumberGetValue.restype = ctypes.c_bool
cf.CFNumberGetValue.argtypes = [c_void_p, c_int32, c_void_p]
cf.CFRelease.argtypes = [c_void_p]
ENC = 0x08000100
def cfstr(s):
    return cf.CFStringCreateWithCString(None, s.encode(), ENC)
def pystr(v):
    if not v: return None
    buf = ctypes.create_string_buffer(1024)
    if cf.CFStringGetCString(v, buf, 1024, ENC):
        return buf.value.decode()
    return None
def pynum(v):
    if not v: return None
    n = c_int32()
    if cf.CFNumberGetValue(v, 3, byref(n)):
        return n.value
    return None
owner_key = cfstr("kCGWindowOwnerName")
name_key = cfstr("kCGWindowName")
pid_key = cfstr("kCGWindowOwnerPID")
layer_key = cfstr("kCGWindowLayer")
info = cg.CGWindowListCopyWindowInfo(0, 0)
windows = []
if info:
    for i in range(cf.CFArrayGetCount(info)):
        d = cf.CFArrayGetValueAtIndex(info, i)
        pid = pynum(cf.CFDictionaryGetValue(d, pid_key))
        if pid != pid_wanted:
            continue
        windows.append({
            "pid": pid,
            "owner": pystr(cf.CFDictionaryGetValue(d, owner_key)),
            "name": pystr(cf.CFDictionaryGetValue(d, name_key)),
            "layer": pynum(cf.CFDictionaryGetValue(d, layer_key)),
        })
    cf.CFRelease(info)
print(json.dumps(windows))
`;
    const probed = spawnSync("python3", ["-c", script, String(pid)], { encoding: "utf8" });
    if (probed.status === 0) {
      try {
        return JSON.parse(probed.stdout || "[]");
      } catch {
        return [];
      }
    }
  }
  return [];
}

export function minecraftWindowOpenForPid(pid) {
  const windows = minecraftWindowsForPid(pid);
  if (windows.length) return true;
  return false;
}

export function processHasGameWindow(pid, logText = "") {
  if (minecraftWindowOpenForPid(pid)) return true;
  return /Created window/i.test(logText);
}

async function prepareClientGameDir(session) {
  const gameDir = clientGameDir(session);
  const natives = path.join(gameDir, "natives");
  await fs.mkdir(path.join(natives, "java"), { recursive: true });
  await fs.mkdir(path.join(natives, "jna"), { recursive: true });
  await fs.mkdir(path.join(natives, "lwjgl"), { recursive: true });
  await fs.mkdir(path.join(natives, "netty"), { recursive: true });
  await fs.writeFile(path.join(gameDir, "options.txt"), clientOptionsText());
  const saveName = await ensureSaveLink(gameDir, session.worldPath);
  session.clientGameDir = gameDir;
  session.clientSaveName = saveName;
  session.minecraftLogPath = path.join(gameDir, "logs", "latest.log");
  return { gameDir, natives, saveName };
}

async function ensureWorldGeneratedForClient(session, hooks = {}) {
  if (worldHasLevelDat(session.worldPath)) return;
  session.preparingWorldWithServer = true;
  try {
    await launchDedicatedServer(session, hooks);
    session.ignoreProcessExit = true;
    const stopped = await stopDedicatedServer(session);
    session.process = null;
    session.pid = null;
    if (!stopped.saved && !worldHasLevelDat(session.worldPath)) {
      const error = new Error(`Client world ${session.worldPath} was not generated. Log: ${session.logPath}`);
      error.code = "process-start-hiccup";
      error.logPath = session.logPath;
      throw error;
    }
  } finally {
    session.ignoreProcessExit = false;
    session.preparingWorldWithServer = false;
    session.ports = { game: null, query: null, rcon: null };
  }
}

async function waitForClientWorldReady(session, child) {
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
      const error = new Error(`Minecraft client exited before world-ready. Log: ${session.logPath}`);
      error.code = /Failed to load datapacks|Failed to load registries|Errors in registry/i.test(text)
        ? "pack-rejected-by-minecraft"
        : "process-start-hiccup";
      error.permanent = error.code === "pack-rejected-by-minecraft";
      error.logPath = session.logPath;
      return { ok: false, error };
    }
    const joined = /Player joined the game|logged in with entity id/i.test(text);
    const windowOpen = processHasGameWindow(child.pid, text);
    if (joined && windowOpen) {
      session.clientWindowOpen = true;
      return { ok: true };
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

export async function launchMinecraftClient(session, hooks = {}) {
  const jdk = inspectJdk({ minecraftVersion: session.minecraftVersion, jdkPath: session.jdkPath });
  if (!jdk.found || !jdk.matches) {
    const error = new Error(`Minecraft ${session.minecraftVersion} needs a matching JDK.`);
    error.permanent = true;
    error.code = "runtime-not-ready";
    throw error;
  }
  const javaBin = jdk.jdkPath === "java" ? "java" : jdk.jdkPath;
  const versionJson = await loadVersionJson(session);
  const classpath = await buildClasspath(session, versionJson);
  const agentJar = await compileAutoJoinAgent(session, javaBin);
  await clearStaleWorldLock(session.worldPath);
  const { gameDir, natives, saveName } = await prepareClientGameDir(session);
  const assetsDir = await realPathOr(path.join(session.cachePath, "assets"));
  const assetIndex = versionJson.assetIndex?.id || session.minecraftVersion;
  const mainClass = versionJson.mainClass || "net.minecraft.client.main.Main";

  const started = Date.now();
  let lastError = null;
  let delay = 100;
  while (Date.now() - started <= START_RETRY_BUDGET_MS) {
    session.retryCounts.start = (session.retryCounts.start || 0) + 1;
    try {
      const args = [];
      if (process.platform === "darwin") args.push("-XstartOnFirstThread");
      args.push(
        `-javaagent:${agentJar}=${path.join(session.workDir, "client-agent", "agent.log")}`,
        "-Xms512M",
        "-Xmx2G",
        "--enable-native-access=ALL-UNNAMED",
        "--add-exports",
        "java.base/jdk.internal.misc=ALL-UNNAMED",
        `-Djava.library.path=${path.join(natives, "java")}`,
        `-Djna.tmpdir=${path.join(natives, "jna")}`,
        `-Dorg.lwjgl.system.SharedLibraryExtractPath=${path.join(natives, "lwjgl")}`,
        `-Dio.netty.native.workdir=${path.join(natives, "netty")}`,
        "-Dminecraft.launcher.brand=minecraft-session",
        "-Dminecraft.launcher.version=0.1.0",
        "-cp",
        classpath.join(path.delimiter),
        mainClass,
        "--username",
        "Player",
        "--version",
        session.minecraftVersion,
        "--gameDir",
        gameDir,
        "--assetsDir",
        assetsDir,
        "--assetIndex",
        String(assetIndex),
        "--uuid",
        "00000000-0000-0000-0000-000000000001",
        "--accessToken",
        "0",
        "--versionType",
        "release",
        "--quickPlaySingleplayer",
        saveName,
        "--width",
        "854",
        "--height",
        "480",
      );
      session.launchCommand = [javaBin, ...args].join(" ");
      const child = spawn(javaBin, args, {
        cwd: gameDir,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env },
      });
      session.pid = child.pid;
      session.process = child;
      session.ports = { game: null, query: null, rcon: null };
      if (hooks.onLaunch) await hooks.onLaunch();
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
      const ready = await waitForClientWorldReady(session, child);
      if (!ready.ok) throw ready.error;
      return { child, launchCommand: session.launchCommand, pid: child.pid };
    } catch (error) {
      lastError = error;
      if (session.process && session.process.exitCode == null && !session.process.signalCode) {
        try {
          session.process.kill("SIGKILL");
        } catch {
          // The next retry starts a fresh process.
        }
      }
      session.process = null;
      session.pid = null;
      session.clientWindowOpen = false;
      if (error?.permanent) throw error;
      const remaining = START_RETRY_BUDGET_MS - (Date.now() - started);
      if (remaining <= 0) break;
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 2_000);
    }
  }
  const exhausted = lastError || new Error("Minecraft client start retries ended.");
  exhausted.code = exhausted.code || "process-start-hiccup";
  throw exhausted;
}

export async function launchClientSession(session, hooks = {}) {
  await ensureWorldGeneratedForClient(session, hooks);
  if (session.state === "crashed") {
    const error = new Error(`Session ${session.sessionId} crashed while preparing the client world.`);
    error.code = "session-crashed";
    error.permanent = true;
    throw error;
  }
  return launchMinecraftClient(session, hooks);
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

export async function stopClientSession(session) {
  if (session.preparingWorldWithServer) {
    return stopDedicatedServer(session);
  }
  const started = Date.now();
  let delay = 200;
  session.retryCounts.save = session.retryCounts.save || 0;
  session.ignoreProcessExit = true;
  try {
    while (Date.now() - started <= SAVE_RETRY_BUDGET_MS) {
      session.retryCounts.save += 1;
      const child = session.process;
      if (!child || child.exitCode != null || child.signalCode) {
        const saved = await worldLooksSaved(session.worldPath);
        session.clientWindowOpen = false;
        return {
          saved,
          unsaved: saved ? null : session.worldPath,
        };
      }
      try {
        child.kill("SIGTERM");
      } catch {
        // Retry below if the process is still alive.
      }
      const exited = await waitForExit(child, Math.min(15_000, SAVE_RETRY_BUDGET_MS - (Date.now() - started)));
      if (exited) {
        await sleep(250);
        const saved = await worldLooksSaved(session.worldPath);
        session.clientWindowOpen = false;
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
        session.process.kill("SIGKILL");
      } catch {
        // The world folder stays on disk either way.
      }
      await waitForExit(session.process, 5_000);
    }
    const saved = await worldLooksSaved(session.worldPath);
    session.clientWindowOpen = false;
    return {
      saved,
      unsaved: saved ? null : session.worldPath,
    };
  } finally {
    session.ignoreProcessExit = false;
  }
}

export { readLogText };
