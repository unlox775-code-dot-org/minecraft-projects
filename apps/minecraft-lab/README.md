# Minecraft Lab

Runnable app at `apps/minecraft-lab`.

**Goal:** Start a Minecraft client or server with a custom Biome Pack and fly
through that world in spectator.

**Kind:** app under `apps/`. Apps are runnable workplaces. This app owns
session screens and navigation. It owns **no durable production data**.

Durable Experiments live in `packages/datastore/experiment-store`. Pack folders
are read through `packages/lib/worldgen-files`. Live sessions, world folders,
and the local game-file cache are runtime artifacts of
`packages/lib/minecraft-session`.

Minecraft Lab does not invent Biome Ideas and does not draw Fast Preview.
`apps/fast-preview-lab` is the invention workbench and can hand an Experiment
id here.

This is Alternative B. Apps do not get an Isolation Demo. To launch Minecraft
without this UI, use the `packages/lib/minecraft-session` Isolation Demo.

## First screen

**Start Session.** When a saved Experiment exists, the latest one is already
selected. The founder picks a seed, chooses client or server, and starts.

Other screens:

1. **Start Session** — pick a saved Experiment or a pack folder, pick a seed,
   start client or server. Data: real Experiments, real packs, real sessions.
2. **Session Status** — world path, logs, spectator, stop, reopen. Data: live
   session.
3. **Runtime Setup** — JDK, game files, EULA. Secondary diagnostics.

## Planning launch

These commands are planning shapes until Phase 06 builds the app.

```sh
make -C apps/minecraft-lab run
make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server
```

The UI is a local desktop web app. A client session also opens the Minecraft
window. This project is development-machine first, not iOS.

An AI helper uses the same operations as the screens: check runtime, load an
Experiment, start a server session, read world path and logs, stop. Spectator
flight stays a human check.

## Interface

Minecraft Lab calls, and does not reimplement:

| Producer | Operations |
| --- | --- |
| `minecraft-session` | `prepareRuntime`, `startMinecraftSession`, `openSpectator`, `stopMinecraftSession`, `sessionEvents` |
| `experiment-store` | `listExperiments`, `getExperiment`, `watchExperiments`, and a session history pointer write |
| `worldgen-files` | pack-folder read / `explainBiomePack` |

App-level operations: `checkRuntime`, `listSavedExperiments`,
`loadExperimentForSession`, `readPackForSession`, `startLabSession`,
`readLabSession`, `enterSpectator`, `stopLabSession`, `recordSessionHistory`.

If a requested Experiment id is missing, Minecraft Lab says so and does not
open a different pack.

## Durability the founder can rely on

- Start is accepted and queued if another session is still stopping.
- A crash names the log path. The pack and seed stay selected.
- Stop waits for the world save, or names exactly what was not saved.
- A session history pointer is kept or retried until kept.
- Game jars stay in a local gitignored cache.

## Spec

Complete product spec:
`docs/specs/20261219180913-initial-minecraft-lab.md`

`Spec Status: unresolved` until Phase 06 implements and validates the app.

## Customer

The founder is the standing human customer. See `customers/founder.md`.
