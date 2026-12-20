#!/usr/bin/env node
import path from "node:path";
import {
  declareSeeds,
  getBlockVolume,
  getExperiment,
  getPackSnapshotFile,
  getStoreDiagnostics,
  listExperiments,
  listWriteHistory,
  productionStorePath,
  sandboxStorePath,
  saveBlockVolume,
  saveExperiment,
  saveSeedFailure,
  saveSessionPointer,
  updateNotes,
  watchExperiments,
} from "../index.js";

const PRODUCTION = productionStorePath();
const SANDBOX = sandboxStorePath();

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

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function help() {
  process.stdout.write(`demo-agent commands:
  list [--store <path>] [--filter <idea>]
  get --id <experimentId> [--store <path>]
  pack-file --id <experimentId> --file <relative> [--store <path>]
  volume --volume-id <id> [--store <path>]
  history [--id <experimentId>] [--store <path>]
  watch [--store <path>] [--last-seen <n>] [--seconds <n>]
  diagnostics [--store <path>]
  save --sandbox --idea <text> --pack <folder> [--notes <text>] [--key <id>]
  declare-seeds --sandbox --id <experimentId> --seeds <list> [--key <id>]
  save-volume --sandbox --id <experimentId> --seed <n> --volume-file <path> [--key <id>]
  fail-seed --sandbox --id <experimentId> --seed <n> --reason <text> [--key <id>]
  update-notes --sandbox --id <experimentId> --notes <text> [--key <id>]
  save-pointer --sandbox --id <experimentId> --seed <n> --world <path> --session-mode <client|server> --outcome <outcome> [--key <id>]

Safe default: production store path, read-only, empty filter.
Sandbox writes stay on the marked sandbox path.
`);
}

function storePathFor(parsed, { write = false } = {}) {
  if (write) {
    if (!parsed.sandbox) {
      return {
        error: {
          ok: false,
          failure: {
            class: "permanent",
            code: "demo-read-only",
            message: "demo-agent writes require --sandbox. The production store stays read-only.",
            storePath: PRODUCTION,
          },
        },
      };
    }
    if (parsed.store && path.resolve(parsed.store) === PRODUCTION) {
      return {
        error: {
          ok: false,
          failure: {
            class: "permanent",
            code: "demo-read-only",
            message: `demo-agent does not write the production store path ${PRODUCTION}.`,
            storePath: PRODUCTION,
          },
        },
      };
    }
    return { storePath: SANDBOX };
  }
  if (parsed.sandbox) return { storePath: parsed.store ? path.resolve(parsed.store) : SANDBOX };
  return { storePath: parsed.store ? path.resolve(parsed.store) : PRODUCTION };
}

function newKey(prefix) {
  return `${prefix}-${Date.now()}`;
}

function seedList(value) {
  return String(value || "")
    .split(/[,\s]+/)
    .map((seed) => seed.trim())
    .filter(Boolean);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed._[0] || "list";
  if (parsed.help) {
    help();
    process.exit(0);
  }

  if (command === "list") {
    const store = storePathFor(parsed);
    const result = await listExperiments({ storePath: store.storePath, filter: parsed.filter || "" });
    print({ command, storePath: store.storePath, filter: parsed.filter || "", ...result });
    return;
  }
  if (command === "get" || command === "open") {
    const store = storePathFor(parsed);
    const result = await getExperiment({ storePath: store.storePath, experimentId: parsed.id });
    print({ command: "get", storePath: store.storePath, ...result });
    return;
  }
  if (command === "pack-file") {
    const store = storePathFor(parsed);
    const result = await getPackSnapshotFile({
      storePath: store.storePath,
      experimentId: parsed.id,
      fileName: parsed.file,
    });
    print({ command, storePath: store.storePath, ...result });
    return;
  }
  if (command === "volume") {
    const store = storePathFor(parsed);
    const result = await getBlockVolume({ storePath: store.storePath, volumeId: parsed["volume-id"] });
    print({ command, storePath: store.storePath, ...result });
    return;
  }
  if (command === "history") {
    const store = storePathFor(parsed);
    const result = await listWriteHistory({
      storePath: store.storePath,
      experimentId: parsed.id || undefined,
    });
    print({ command, storePath: store.storePath, ...result });
    return;
  }
  if (command === "diagnostics") {
    const store = storePathFor(parsed);
    const result = await getStoreDiagnostics({ storePath: store.storePath });
    print({ command, storePath: store.storePath, ...result });
    return;
  }
  if (command === "watch") {
    const store = storePathFor(parsed);
    const events = [];
    const watched = await watchExperiments({
      storePath: store.storePath,
      lastSeenSequenceNumber: parsed["last-seen"] == null ? undefined : Number(parsed["last-seen"]),
      subscription: (event) => events.push(event),
    });
    const seconds = Number(parsed.seconds || 1);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, seconds) * 1000));
    watched.unsubscribe?.();
    print({
      command,
      storePath: store.storePath,
      lastSequenceNumber: watched.lastSequenceNumber,
      events,
    });
    return;
  }

  const writeCommands = new Set([
    "save",
    "declare-seeds",
    "save-volume",
    "fail-seed",
    "update-notes",
    "save-pointer",
  ]);
  if (writeCommands.has(command)) {
    const store = storePathFor(parsed, { write: true });
    if (store.error) {
      print(store.error);
      process.exitCode = 1;
      return;
    }
    let result;
    if (command === "save") {
      result = await saveExperiment({
        storePath: store.storePath,
        idea: parsed.idea,
        packSnapshotFolder: parsed.pack,
        notes: parsed.notes || "",
        idempotencyKey: parsed.key || newKey("agent-save"),
        minecraftVersion: parsed.version || "26.4.1",
      });
    } else if (command === "declare-seeds") {
      result = await declareSeeds({
        storePath: store.storePath,
        experimentId: parsed.id,
        seedList: seedList(parsed.seeds),
        idempotencyKey: parsed.key || newKey("agent-declare"),
      });
    } else if (command === "save-volume") {
      result = await saveBlockVolume({
        storePath: store.storePath,
        experimentId: parsed.id,
        seed: String(parsed.seed || ""),
        volumeRecord: {
          region: { originX: 0, originY: 0, originZ: 0, sizeX: 4, sizeY: 6, sizeZ: 4 },
          generationDepth: "blocks",
          volumeFilePath: parsed["volume-file"],
          generationTimeMs: 12,
          minecraftVersion: parsed.version || "26.4.1",
        },
        idempotencyKey: parsed.key || newKey("agent-volume"),
      });
    } else if (command === "fail-seed") {
      result = await saveSeedFailure({
        storePath: store.storePath,
        experimentId: parsed.id,
        seed: String(parsed.seed || ""),
        reason: parsed.reason,
        idempotencyKey: parsed.key || newKey("agent-fail"),
      });
    } else if (command === "update-notes") {
      result = await updateNotes({
        storePath: store.storePath,
        experimentId: parsed.id,
        notes: parsed.notes || "",
        idempotencyKey: parsed.key || newKey("agent-notes"),
      });
    } else if (command === "save-pointer") {
      const now = new Date().toISOString();
      result = await saveSessionPointer({
        storePath: store.storePath,
        experimentId: parsed.id,
        sessionPointer: {
          sessionId: parsed["session-id"] || `demo-agent-${Date.now()}`,
          seed: String(parsed.seed || ""),
          worldPath: parsed.world,
          mode: parsed["session-mode"] || "server",
          startedAt: parsed["started-at"] || now,
          stoppedAt: parsed["stopped-at"] || now,
          outcome: parsed.outcome || "stopped",
        },
        idempotencyKey: parsed.key || newKey("agent-pointer"),
      });
    }
    print({ command, storePath: store.storePath, sandbox: true, ...result });
    return;
  }

  help();
  process.exit(1);
}

main().catch((error) => {
  process.stderr.write(`${error?.stack || error}\n`);
  process.exit(1);
});
