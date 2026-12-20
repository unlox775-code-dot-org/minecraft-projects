import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { withIoRetry } from "./runtime.js";

export function sessionsDir(cachePath) {
  return path.join(path.resolve(cachePath), "sessions");
}

export function sessionRecordPath(cachePath, sessionId) {
  return path.join(sessionsDir(cachePath), `${sessionId}.json`);
}

export function sessionEventsPath(cachePath, sessionId) {
  return path.join(sessionsDir(cachePath), `${sessionId}.events.jsonl`);
}

export function sessionIndexPath(cachePath) {
  return path.join(sessionsDir(cachePath), "index.json");
}

export function sessionWorkDir(cachePath, sessionId) {
  return path.join(sessionsDir(cachePath), sessionId);
}

export function sessionLogPath(cachePath, sessionId) {
  return path.join(sessionWorkDir(cachePath, sessionId), "session.log");
}

async function writeJsonAtomic(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.partial-${process.pid}-${Date.now()}`;
  await fs.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
  await fs.rename(temp, filePath);
}

export async function writeSessionRecord(cachePath, snapshot) {
  const result = await withIoRetry(() => writeJsonAtomic(sessionRecordPath(cachePath, snapshot.sessionId), snapshot));
  if (!result.ok) throw result.error;
  const index = {
    liveSessionId: ["queued", "starting", "world-ready", "spectator-ready", "stopping"].includes(snapshot.state)
      ? snapshot.sessionId
      : null,
    mostRecentSessionId: snapshot.sessionId,
    updatedAt: new Date().toISOString(),
  };
  const previous = await readSessionIndex(cachePath);
  if (!index.liveSessionId && previous?.liveSessionId && previous.liveSessionId !== snapshot.sessionId) {
    index.liveSessionId = previous.liveSessionId;
  }
  await withIoRetry(() => writeJsonAtomic(sessionIndexPath(cachePath), index));
}

export async function readSessionRecord(cachePath, sessionId) {
  const filePath = sessionRecordPath(cachePath, sessionId);
  if (!fsSync.existsSync(filePath)) return null;
  const result = await withIoRetry(() => fs.readFile(filePath, "utf8"));
  if (!result.ok) throw result.error;
  return JSON.parse(result.value);
}

export async function readSessionIndex(cachePath) {
  const filePath = sessionIndexPath(cachePath);
  if (!fsSync.existsSync(filePath)) return null;
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

export async function appendSessionEvent(cachePath, sessionId, record) {
  const filePath = sessionEventsPath(cachePath, sessionId);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const result = await withIoRetry(() => fs.appendFile(filePath, `${JSON.stringify(record)}\n`));
  if (!result.ok) throw result.error;
}

export async function readSessionEvents(cachePath, sessionId) {
  const filePath = sessionEventsPath(cachePath, sessionId);
  if (!fsSync.existsSync(filePath)) return [];
  const text = await fs.readFile(filePath, "utf8");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export async function listSessionRecords(cachePath) {
  const dir = sessionsDir(cachePath);
  if (!fsSync.existsSync(dir)) return [];
  const names = await fs.readdir(dir);
  const records = [];
  for (const name of names) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    try {
      records.push(JSON.parse(await fs.readFile(path.join(dir, name), "utf8")));
    } catch {
      // A partial record is skipped; later writes replace it.
    }
  }
  return records;
}
