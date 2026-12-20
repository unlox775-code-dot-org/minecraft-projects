import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { packWriteInFlight } from "../../worldgen-files/src/runtime.js";
import { sessionsDir } from "./records.js";
import { isVanillaPackToken, sleep } from "./runtime.js";

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function callerWriteWaitPath(cachePath, packFolder) {
  const hash = crypto.createHash("sha1").update(path.resolve(packFolder)).digest("hex");
  return path.join(sessionsDir(cachePath), `write-wait-${hash}.json`);
}

export function publishCallerPackWrite(cachePath, packFolder) {
  if (!cachePath || !packFolder || isVanillaPackToken(packFolder)) return () => {};
  const resolved = path.resolve(packFolder);
  const lockPath = callerWriteWaitPath(cachePath, resolved);
  const tick = () => {
    try {
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      if (packWriteInFlight(resolved) || packWriteInFlight(packFolder)) {
        fs.writeFileSync(lockPath, `${JSON.stringify({ pid: process.pid, packFolder: resolved, at: Date.now() })}\n`);
      } else if (fs.existsSync(lockPath)) {
        const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        if (!current?.pid || current.pid === process.pid) fs.unlinkSync(lockPath);
      }
    } catch {
      // A missing pack folder is reported by start itself.
    }
  };
  tick();
  const timer = setInterval(tick, 40);
  timer.unref?.();
  const stop = () => {
    clearInterval(timer);
    tick();
  };
  if (!packWriteInFlight(resolved) && !packWriteInFlight(packFolder)) {
    stop();
    return () => {};
  }
  const watcher = setInterval(() => {
    if (!packWriteInFlight(resolved) && !packWriteInFlight(packFolder)) {
      stop();
      clearInterval(watcher);
    }
  }, 40);
  watcher.unref?.();
  return stop;
}

export function callerPackWriteInFlight(cachePath, packFolder) {
  if (!cachePath || !packFolder || isVanillaPackToken(packFolder)) return false;
  const lockPath = callerWriteWaitPath(cachePath, packFolder);
  if (!fs.existsSync(lockPath)) return false;
  try {
    const current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (current?.pid && !pidAlive(current.pid)) {
      fs.unlinkSync(lockPath);
      return false;
    }
    return true;
  } catch {
    return fs.existsSync(lockPath);
  }
}

export async function waitForCallerPackWrite(cachePath, packFolder, budgetMs) {
  const started = Date.now();
  let waited = false;
  while (callerPackWriteInFlight(cachePath, packFolder)) {
    waited = true;
    if (Date.now() - started >= budgetMs) {
      return { waited: true, timedOut: true };
    }
    await sleep(40);
  }
  return { waited, timedOut: false };
}
