#!/usr/bin/env node
import path from "node:path";
import {
  TARGET_MINECRAFT_VERSION,
  acceptRuntimeEula,
  captureSessionView,
  defaultCachePath,
  fixturePackPath,
  getMinecraftSession,
  getSessionLogs,
  openSpectator,
  prepareRuntime,
  sessionEvents,
  startMinecraftSession,
  stopMinecraftSession,
} from "../index.js";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) args[key] = true;
      else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function print(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

async function waitForReady(sessionId, cachePath, budgetMs = 180_000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < budgetMs) {
    last = await getMinecraftSession({ sessionId, cachePath });
    if (last.ok && ["world-ready", "spectator-ready", "stopped", "crashed", "stopped-without-save"].includes(last.state)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return last;
}

const parsed = parseArgs(process.argv.slice(2));
const minecraftVersion = parsed.version || TARGET_MINECRAFT_VERSION;
const cachePath = path.resolve(parsed.cache || defaultCachePath());
const packFolder = parsed.pack ? path.resolve(parsed.pack) : fixturePackPath();
const seed = parsed.seed == null ? "42" : String(parsed.seed);
const mode = parsed.mode === "client" ? "client" : "server";
const worldSavePath = parsed["world-save"] ? path.resolve(parsed["world-save"]) : undefined;
const capturePath = parsed.capture ? path.resolve(parsed.capture) : path.join(cachePath, "sessions", "demo-agent-capture.png");

const events = [];
const unsubscribe = sessionEvents({ onEvent: (event) => events.push(event) });

const prepared = await prepareRuntime({
  minecraftVersion,
  cachePath,
  downloadMissingGameFiles: parsed.download === true,
});
if (prepared.status === "eula-needed" && parsed["accept-eula"] === true) {
  await acceptRuntimeEula({ cachePath, confirmed: true });
}

const started = await startMinecraftSession({
  packFolder,
  seed,
  mode,
  worldSavePath,
  minecraftVersion,
  cachePath,
  requestId: parsed["request-id"] || `demo-agent-${Date.now()}`,
});

const ready = started.sessionId ? await waitForReady(started.sessionId, cachePath) : started;
let spectator = null;
if (parsed.spectator === true && ready?.sessionId) {
  spectator = await openSpectator({ sessionId: ready.sessionId, cachePath });
}
let capture = null;
if (ready?.sessionId && (parsed.capture || mode === "server" || parsed["capture-server"] === true)) {
  capture = await captureSessionView({
    sessionId: ready.sessionId,
    outputImagePath: capturePath,
    cachePath,
  });
}
const logs = ready?.sessionId ? await getSessionLogs({ sessionId: ready.sessionId, cachePath }) : null;
const snapshot = ready?.sessionId ? await getMinecraftSession({ sessionId: ready.sessionId, cachePath }) : ready;
let stopped = null;
if (ready?.sessionId && parsed["keep-running"] !== true) {
  stopped = await stopMinecraftSession({ sessionId: ready.sessionId, cachePath });
}
unsubscribe();

print({
  ok: started.ok !== false && snapshot?.ok !== false,
  snapshot,
  worldPath: snapshot?.worldPath || stopped?.worldPath || null,
  logPath: snapshot?.logPath || logs?.logPath || null,
  packContentHash: snapshot?.packContentHash || null,
  imagePath: capture?.imagePath || null,
  capture,
  spectator,
  logs: logs ? { logPath: logs.logPath, lines: logs.lines } : null,
  start: started,
  stop: stopped,
  events: events.filter((event) => !ready?.sessionId || event.sessionId === ready.sessionId),
});
