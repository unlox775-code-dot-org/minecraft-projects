# Minecraft Lab

Runnable app at `apps/minecraft-lab`.

**Goal:** Start a Minecraft client or server with a custom Biome Pack, watch until the world is ready, enter spectator on a client session, stop with the world saved, reopen that world, and record session history for a loaded Experiment. Fast Preview Lab can hand an Experiment id to this app.

**Kind:** app under `apps/`. Apps are runnable workplaces. This app owns session screens and navigation. It owns **no durable production data**.

Durable Experiments live in `packages/datastore/experiment-store`. Pack folders are read through `packages/lib/worldgen-files`. Live sessions, world folders, and the local game-file cache are runtime artifacts of `packages/lib/minecraft-session`.

Minecraft Lab does not invent Biome Ideas and does not draw Fast Preview. `apps/fast-preview-lab` is the invention workbench.

This is Alternative B. Apps do not get an Isolation Demo. To launch Minecraft without this UI, use the `packages/lib/minecraft-session` Isolation Demo.

## First screen

**Start Session.** When a saved Experiment exists and no handoff id was requested, the latest one is already selected. Latest is newest-first `listExperiments` row 0, then `getExperiment`. The founder picks a seed as a decimal string, inspects the pack, and starts a **client** or **server** session after the pack folder inspects as loadable. A client session opens the Minecraft window.

Handoff from Fast Preview Lab is `experimentId=<id>` with optional `seed=<decimal string>` as a query string or CLI argument. A missing id is named. Start stays off. The app does not substitute the latest Experiment or a fixture pack.

Other screens:

1. **Start Session** — pick a saved Experiment or a pack folder, pick a seed as a decimal string, inspect the pack, start a client or a server. Data: real Experiments, real packs, real sessions.
2. **Session Status** — world path, ports, logs, Spectator, Stop, Reopen. Spectator stays a button and stays off until a client world is world-ready. Data: live session.
3. **Runtime Setup** — JDK, game files, EULA. Recheck inspects without downloading. Download writes only the gitignored cache. EULA is accepted only after confirmation. Secondary diagnostics.

## Launch

```sh
make -C apps/minecraft-lab run
make -C apps/minecraft-lab test
make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server
make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=client
make -C apps/minecraft-lab agent ARGS="inspect --pack <folder>"
make -C apps/minecraft-lab agent ARGS="handoff --id <experimentId> --seed <n>"
```

`make -C apps/minecraft-lab run` serves a desktop web app on `http://127.0.0.1:4174`. The first screen is Start Session. Desktop browser, landscape, about 1280×800.

Handoff URL shape: `http://127.0.0.1:4174/?experimentId=<id>&seed=<decimal string>`. The Experiment id is the contract.

Default store path: `<repository-root>/.local/experiment-store`, the same gitignored store Fast Preview Lab writes. Default game-file cache: `~/.cache/minecraft-projects/game-files` or `MINECRAFT_GAME_CACHE`. Override with `MINECRAFT_LAB_STORE` and `MINECRAFT_LAB_CACHE`.

An AI helper uses the same operations as the screens: check runtime, load an Experiment, inspect the pack, start a client or server session, read world path and logs, record session history, stop, and reopen. Spectator flight stays a human check.

## Interface

Minecraft Lab calls, and does not reimplement:

| Producer | Operations |
| --- | --- |
| `minecraft-session` | `prepareRuntime`, `acceptRuntimeEula`, `startMinecraftSession`, `openSpectator`, `stopMinecraftSession`, `getMinecraftSession`, `getSessionLogs`, `sessionEvents`, `cancelQueuedSession`, `getSessionDiagnostics` |
| `experiment-store` | `listExperiments`, `getExperiment`, `getPackSnapshotFile`, `watchExperiments`, `saveSessionPointer`, `listWriteHistory`, `getStoreDiagnostics`; optional `updateNotes` |
| `worldgen-files` | `inspectPack` (planning alias `inspectPackForLaunch`), `listVanillaBiomes`, `readPackFile`, `explainBiomePack`, `getVanillaGenerationSource` |

App-level operations: `checkRuntime`, `acceptLabEula`, `listSavedExperiments`, `loadExperimentForSession`, `receiveHandoff`, `readPackForSession`, `readPackFileForSession`, `startLabSession`, `enterSpectator`, `reopenLabSession`, `readLabSession`, `readLabSessionLogs`, `stopLabSession`, `recordSessionHistory`, `watchSavedExperiments`, `watchSessionEvents`.

If a requested Experiment id is missing, Minecraft Lab says so and does not open a different pack. Start stays off until pack inspection says the folder is loadable and complete for launch. Seeds are decimal strings, including values larger than `Number.MAX_SAFE_INTEGER`. Inspection runs with biome name omitted. Changing Experiment, pack folder, or Minecraft version re-runs inspection. Start re-inspects immediately before launch. Reopen re-inspects the same pack folder first.

Vanilla is never a silent default. The founder can ask for token `vanilla:<minecraftVersion>` from `getVanillaGenerationSource`. The vanilla card cache is not a legal launch pack folder.

Client start asks `startMinecraftSession` with `mode: "client"` and opens the Minecraft window. Spectator asks `openSpectator` only after a world-ready client session. A server session returns `no-client-window`. Reopen starts the same pack, seed, mode, and world path. Seed mismatch is permanent `world-seed-mismatch` and names both seeds. Copied pack-hash mismatch is permanent `world-pack-mismatch` and names both hashes, the pack folder, the world path, and the seed.

## Durability the founder can rely on

- Start is accepted and queued if another session is still stopping. The founder is never told to click Start again.
- A crash names the log path. The pack and seed stay selected.
- Stop waits for the world save, or names exactly what was not saved.
- A session history pointer for a loaded Experiment is kept or retried until kept, including outcome `spectator`. The stable key is `minecraft-lab:<experimentId>:<sessionId>:<outcome>`. Pack-folder-only starts invent no Experiment.
- A live session survives the Minecraft Lab process exiting. Session Status reattaches with `getMinecraftSession` and can offer Spectator or Stop.
- Reopen does not rewrite the Experiment. A missing or unloadable pack folder is named and Reopen stays off.
- Game jars stay in a local gitignored cache.

## Specs

- Spec `01-start-session-server-agent-cli.md` built Start Session, server sessions, Runtime Setup, history, and the agent CLI.
- Spec `02-client-spectator-reopen-handoff.md` built the client window, Spectator, Reopen, and Fast Preview Lab handoff.

Complete product spec: `docs/specs/20261219180913-initial-minecraft-lab.md`

## Customer

The founder is the standing human customer. See `customers/founder.md`.
