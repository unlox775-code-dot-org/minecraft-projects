#!/usr/bin/env node
import { launchDefaults } from "./defaults.js";
import {
  acceptLabEula,
  bootLab,
  checkRuntime,
  downloadMissingGameFiles,
  enterSpectator,
  listSavedExperiments,
  loadExperimentForSession,
  readLabSession,
  readLabSessionLogs,
  readPackForSession,
  receiveHandoff,
  recordSessionHistory,
  reopenLabSession,
  startLabSession,
  stopLabSession,
  waitForLabSession,
} from "./operations.js";
import { pointerKey } from "./history.js";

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
  process.stdout.write(`Minecraft Lab agent path. Same operations as the screens. No browser.

Commands:
  check [--version <id>] [--cache <path>]
  list [--store <path>] [--filter <idea>]
  load --id <experimentId> [--store <path>]
  inspect --pack <folder> [--version <id>]
  start --pack <folder> --seed <decimal> --mode client|server [--experiment <id>] [--world <path>] [--request-id <id>]
  session --experiment <id> --seed <decimal> --mode client|server [--store <path>] [--stop]
  handoff --id <experimentId> [--seed <decimal>] [--store <path>]
  spectator [--session <id>]
  reopen [--session <id>] [--world <path>] [--mode client|server]
  status [--session <id>]
  logs [--session <id>]
  history --experiment <id> --session <id> --outcome <outcome> [--store <path>]
  stop [--session <id>]
  download [--cache <path>]
  accept-eula --confirmed [--cache <path>]
`);
}

function fail(result) {
  print(result);
  process.exitCode = 1;
}

const args = parseArgs(process.argv.slice(2));
const command = args._[0];
const defaults = launchDefaults();
const storePath = args.store || defaults.storePath;
const cachePath = args.cache || defaults.cachePath;
const minecraftVersion = args.version || defaults.minecraftVersion;

await bootLab({ storePath, cachePath, minecraftVersion });

if (!command || command === "help" || args.help) {
  help();
} else if (command === "check") {
  print(await checkRuntime(minecraftVersion, cachePath));
} else if (command === "list") {
  print(await listSavedExperiments(storePath, args.filter || ""));
} else if (command === "load") {
  const loaded = await loadExperimentForSession(storePath, args.id);
  if (!loaded.ok) fail(loaded);
  else print(loaded);
} else if (command === "inspect") {
  const inspection = await readPackForSession(minecraftVersion, args.pack, null);
  if (!inspection.canStart) fail(inspection);
  else print(inspection);
} else if (command === "start") {
  const mode = args.mode || "server";
  if (mode !== "server" && mode !== "client") {
    fail({
      ok: false,
      failure: {
        class: "permanent",
        code: "invalid-mode",
        message: `Mode must be client or server. Received ${mode}.`,
      },
    });
  } else {
    const started = await startLabSession(
      args.pack,
      String(args.seed ?? ""),
      mode,
      args.world,
      minecraftVersion,
      cachePath,
      args["request-id"],
      { experimentId: args.experiment, storePath },
    );
    if (!started.ok) fail(started);
    else print(started);
  }
} else if (command === "session") {
  const mode = args.mode || "server";
  if (mode !== "server" && mode !== "client") {
    fail({
      ok: false,
      failure: {
        class: "permanent",
        code: "invalid-mode",
        message: `Mode must be client or server. Received ${mode}.`,
      },
    });
  } else if (!args.experiment) {
    fail({
      ok: false,
      failure: { class: "permanent", code: "experiment-not-found", message: "session requires --experiment." },
    });
  } else {
    const loaded = await loadExperimentForSession(storePath, args.experiment);
    if (!loaded.ok) {
      fail(loaded);
    } else {
      const seed = String(args.seed ?? loaded.defaultSeed);
      const inspection = await readPackForSession(minecraftVersion, loaded.packSnapshotPath, null);
      if (!inspection.canStart) {
        fail(inspection);
      } else {
        const started = await startLabSession(
          loaded.packSnapshotPath,
          seed,
          mode,
          args.world,
          minecraftVersion,
          cachePath,
          args["request-id"],
          {
            experimentId: loaded.experimentId,
            packSnapshotId: loaded.packSnapshotId,
            packSnapshotPath: loaded.packSnapshotPath,
            storePath,
          },
        );
        if (!started.ok) {
          fail(started);
        } else {
          const ready = await waitForLabSession(started.sessionId, ["world-ready", "crashed"], 420_000);
          const logs = await readLabSessionLogs(started.sessionId);
          let history = null;
          if (ready.state === "world-ready") {
            history = await recordSessionHistory(
              storePath,
              loaded.experimentId,
              {
                sessionId: ready.sessionId,
                seed: String(ready.seed),
                packSnapshotId: loaded.packSnapshotId,
                packSnapshotPath: loaded.packSnapshotPath,
                worldPath: ready.worldPath,
                mode,
                startedAt: new Date().toISOString(),
                outcome: "world-ready",
                logPath: ready.logPath,
              },
              pointerKey(loaded.experimentId, ready.sessionId, "world-ready"),
            );
          }
          const summary = {
            ok: ready.state === "world-ready",
            sessionId: ready.sessionId,
            state: ready.state,
            seed: String(ready.seed),
            worldPath: ready.worldPath,
            ports: ready.ports,
            logPath: logs.logPath || ready.logPath,
            packFolder: ready.packFolder,
            mode: ready.mode || mode,
            history,
          };
          if (args.stop) {
            summary.stop = await stopLabSession(ready.sessionId);
          }
          if (!summary.ok) fail(summary);
          else print(summary);
        }
      }
    }
  }
} else if (command === "handoff") {
  const handed = await receiveHandoff(storePath, args.id, args.seed);
  if (handed.experimentFailure) fail(handed);
  else print(handed);
} else if (command === "spectator") {
  const spectator = await enterSpectator(args.session);
  if (!spectator.ok) fail(spectator);
  else print(spectator);
} else if (command === "reopen") {
  const reopened = await reopenLabSession({
    sessionId: args.session,
    worldSavePath: args.world,
    mode: args.mode,
    cachePath,
    minecraftVersion,
    waitForOutcome: true,
  });
  if (!reopened.ok) fail(reopened);
  else print(reopened);
} else if (command === "status") {
  print(await readLabSession(args.session));
} else if (command === "logs") {
  print(await readLabSessionLogs(args.session));
} else if (command === "history") {
  const session = await readLabSession(args.session);
  if (!session.ok) fail(session);
  else {
    print(
      await recordSessionHistory(
        storePath,
        args.experiment,
        {
          sessionId: session.sessionId,
          seed: String(session.seed),
          packSnapshotId: args["pack-snapshot-id"],
          packSnapshotPath: session.packFolder,
          worldPath: session.worldPath,
          mode: session.mode || "server",
          startedAt: args["started-at"] || new Date().toISOString(),
          outcome: args.outcome || session.state,
          logPath: session.logPath,
          unsaved: session.unsaved,
        },
        args.key,
      ),
    );
  }
} else if (command === "stop") {
  const stopped = await stopLabSession(args.session);
  if (!stopped.ok) fail(stopped);
  else print(stopped);
} else if (command === "download") {
  print(await downloadMissingGameFiles(minecraftVersion, cachePath));
} else if (command === "accept-eula") {
  const accepted = await acceptLabEula(cachePath, args.confirmed === true);
  if (!accepted.ok) fail(accepted);
  else print(accepted);
} else {
  help();
  process.exitCode = 1;
}

if (command && command !== "help" && !args.help) {
  process.exit(process.exitCode || 0);
}
