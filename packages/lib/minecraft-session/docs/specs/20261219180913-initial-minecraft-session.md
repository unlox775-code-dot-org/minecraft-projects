Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/minecraft-session

# minecraft-session: start a Minecraft Session with a Biome Pack and seed

Phase 03 product spec, updated in Phase 05 to match producer responses in `customers/minecraft-lab.md` and `customers/00-isolation-demo.md`. Implementation stays unresolved until Phase 06 builds and validates the package.

## Product kind and durable data

This product lives at `packages/lib/minecraft-session`.

- **Kind:** `lib` under `packages/`. Lib packages own behavior and the main functions that perform work.
- **Apps** under `apps/` are runnable founder products. This package is not an app.
- **UI packages** under `packages/ui/` own reusable screens. This slice selected zero UI packages. The Isolation Demo is a package-local runner, not a UI package.
- **Datastore packages** under `packages/datastore/` own durable data. This package is not a datastore.

**Durable data owned:** none.

- Saved Experiments (idea, pack snapshot, seeds, notes, session-history pointers) belong to `packages/datastore/experiment-store`.
- Downloaded Minecraft jars, libraries, and assets live in the local **game-file cache**. That cache is a gitignored runtime download store shared with `packages/lib/chunk-sampler`. It is not experiment authority.
- **World folders** are runtime artifacts this package writes while a session runs and after a clean stop. Callers may keep a world path. The experiment store remains the authority for ideas and notes.
- Session process state, ports, and logs live for the life of the session and remain readable after a crash so a caller can recover. They are not a durable experiment list.
- A live session survives the library caller process exiting. On-disk session records under `<cachePath>/sessions/` and a package-owned local supervisor make reattach possible.

## Plain-language job

Start a local Minecraft **Minecraft Session**: a local Minecraft world loaded with a chosen **Biome Pack** and seed, ready for spectator flight.

A **Biome Pack** is the Minecraft data pack that realizes a biome: biome file, placement, noise, density, material rules, features, and the rest of the generated land. This package loads a pack that already exists on disk. Writing the pack is the job of `packages/lib/worldgen-files`.

**Spectator** is Minecraft’s fly-through mode: the player is in the air, can pass through blocks, and can look at the generated land.

**Fast Preview** is looking at generated blocks without opening the Minecraft client. That path lives in `apps/fast-preview-lab` and `packages/lib/chunk-sampler`. This package is the in-game truth check.

## Terms used in this spec

| Term | Meaning |
| --- | --- |
| Minecraft Session | A local Minecraft world loaded with a Biome Pack, started as a visible client or a headless dedicated server |
| Biome Pack | The data pack folder this package loads into the world |
| Game-file cache | Local folder of downloaded Minecraft jars, libraries, assets, and EULA state, kept outside git |
| JDK | The Java runtime that must match the targeted Minecraft release |
| EULA | Mojang’s Minecraft End User License Agreement; a session must not start until the operator has accepted it on this machine |
| Client session | Minecraft starts with a game window the founder can fly in |
| Server session | Minecraft dedicated server starts with no game window; logs, ports, and world path are the outputs |
| World save path | Folder of an existing world to reopen, or the folder name of the new world to create |
| Session id | The handle callers pass to spectator, stop, logs, and inspect calls |
| Sequence number | An increasing number on each external event, so a missed event is visible as a gap |
| Request id | Idempotency key for one Start click or CLI invocation |
| Isolation Demo | This package’s separately launchable factory-floor UI; a customer and runnable target, not another product |
| Permanent error | A failure that will not succeed by retrying the same input, such as a missing pack folder or a rejected EULA |
| Transient error | A failure that can succeed later, such as a download interruption or a port still in use while the previous session saves |

## Product goals

1. Prepare the local Minecraft runtime: matching JDK, game files in the cache, and an accepted EULA. Report what is missing and help fix it.
2. Start a client or server with a chosen pack folder, seed, and optional world save path.
3. Return a session id immediately, then ports and world path, so a person or an agent can continue without guessing.
4. After a client world is ready, put the player in spectator at a useful viewpoint when the caller asks.
5. Stop cleanly: save the world, or report exactly what was not saved.
6. Emit session events a customer can subscribe to: queued, starting, world-ready, spectator-ready, stopping, crashed, stopped.
7. Keep the pack folder and seed after a crash. Report the log path.
8. Own start/stop concurrency. Queue a new start while the previous session is still shutting down. Never ask callers to serialize.
9. Give Minecraft Lab, later apps, and the Isolation Demo the same public functions.
10. Give an agent a browser-free path: start a server or client, read session state and logs, stop or retry, and capture a still PNG of the live client world.

## Boundaries

**This package does:**

- Find or download the targeted Minecraft Java Edition runtime into the local cache.
- Preflight a caller-chosen pack folder, copy a complete datapack into the world, and start Minecraft with that pack and seed.
- Open an existing world save when the caller points at one.
- Enter spectator on a client session when asked.
- Stop a session and keep the world folder.
- Share runtime preparation with `chunk-sampler` so game files are not downloaded a second way.

**Neighboring products do instead:**

- `packages/lib/worldgen-files` reads vanilla biomes and writes or explains a Biome Pack. This package consumes the pack folder that writer produced, or any other pack folder the caller names. Start preflights that folder through worldgen-files inspection once that producer’s frozen names exist.
- `packages/lib/chunk-sampler` generates a Block Volume or seed sweep with no client window. This package starts the client or server. Minecraft Lab may ask the sampler to pre-generate; that call is Minecraft Lab’s, not this package’s.
- `packages/datastore/experiment-store` keeps Experiments. This package may return a session-history pointer a caller can save. It does not write Experiments and never looks up an Experiment id.
- `apps/minecraft-lab` owns founder screens: Start Session, Session Status, Runtime Setup. This package owns launch behavior and the Isolation Demo status page.
- `apps/fast-preview-lab` invents packs and draws Fast Preview. It hands an Experiment id to Minecraft Lab rather than calling this package directly.

**Out of this first slice:**

- Fast 3D preview drawing
- Authoring Biome Packs from a Biome Idea
- Generating a Block Volume as a primary interface
- Real block textures, underground fly-through as the main view, Distant Horizons LOD
- Bedrock, Paper plugins, or multi-loader support
- Redistributing Minecraft jars, assets, or extracted vanilla data
- Fabric launch, unless a chosen pack cannot load as a data pack (`requires-loader`)

## Customer assumptions

### `apps/minecraft-lab`

- Imports this package as a library and calls the public functions from its Start Session, Session Status, Runtime Setup screens, and agent CLI.
- Passes a real pack folder: either a folder the founder chose, the pack snapshot from a saved Experiment, or the `vanilla` token. This package never substitutes the Isolation Demo fixture.
- Passes seed as a decimal string, client or server, Minecraft version, cache path, optional world save path, and optional `requestId`.
- Subscribes to `sessionEvents` and updates Session Status from those events. Recovers gaps with `getMinecraftSession`.
- Treats this package as the owner of session concurrency, save-on-stop, crash reporting, and reattach after the Lab process exits.
- Reads Experiments from the store itself. This package never looks up an Experiment id.
- Does not embed the Isolation Demo.

### Isolation Demo (`customers/00-isolation-demo.md`)

- A founder or developer operates this package alone, without Minecraft Lab or Fast Preview Lab.
- The demo calls the same public functions production customers call.
- Focus inputs are changeable: Minecraft version, cache path, pack folder, seed, client or server, world save path.
- The vanilla fixture pack is a labeled SAMPLE DATA fallback filled by the demo UI only.

### Later apps in this repository

- May import this package to start Minecraft with custom content, including later Distant Horizons-style work.
- Use the same functions and events. No extra customer document exists yet; add one when a later app is selected.

### `packages/lib/worldgen-files`

- This package is a customer of `worldgen-files`, not a producer. The request lives in `packages/lib/worldgen-files/customers/minecraft-session.md`.
- Start preflights the pack folder, copies the inspected file list into the world’s datapacks directory, and records `packContentHash`.
- A missing or unloadable pack fails permanently with the pack folder named, before Minecraft’s datapack log is the only evidence.

### `packages/lib/chunk-sampler`

- Shares `prepareRuntime` meaning, default cache path, cache layout, and readiness inspection.
- Does not call this package for generation. This package does not call the sampler to start a session.

## Library surface

Callers import `packages/lib/minecraft-session` and call the functions below. Names below are the Phase 05 frozen contract.

Every public call takes one options object and returns a result object. Failures carry `ok: false`, `error.class` (`permanent` or `transient`), `error.code`, `error.message`, and named fields that exist.

The package owns:

- one session worker queue (start, spectator, and stop run in order);
- a local session supervisor that can outlive a single library caller process;
- download and prepare work that yields to an in-flight start or stop;
- at-least-once event delivery with sequence numbers;
- retries with backoff bounded by time for transient failures;
- explicit permanent versus transient error classes.

The first useful version runs **one live Minecraft Session at a time**. A second `startMinecraftSession` while a session is live or stopping is accepted, queued, and started after the current session stops. The caller receives a session id immediately in `queued` state.

### Customer-first rules

- A start request is accepted and queued. It is not rejected because a previous session is saving, because cache cleanup is running, or because logs are rotating.
- Background work (cache cleanup, log rotation, leftover-process sweep) yields to start, spectator, and stop.
- The package owns concurrency. Callers pass a pack folder and seed; they do not lock, wait, or serialize starts themselves.
- A world save on stop is kept, or stop waits and retries until the save finishes. If the save cannot finish, stop reports exactly which world path was not saved.
- A crash keeps the pack folder, seed, world path, and log path. The caller can start again with those same inputs.
- Transient failures retry with backoff bounded by time. Permanent failures name the pack folder, seed, world path, and session id when those exist.
- Events are delivered at least once. Each event carries a sequence number. A subscriber that sees a gap asks `getMinecraftSession` for the current snapshot.
- Forbidden contracts: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.
- This package never substitutes a fixture pack when `packFolder` is omitted.

## Frozen public functions

### `prepareRuntime({ minecraftVersion?, cachePath?, downloadMissingGameFiles? })`

- **Action:** Find a matching JDK, optionally download missing game files into the cache, and read EULA state.
- **Defaults:** current targeted release; `~/.cache/minecraft-projects/game-files` or `MINECRAFT_GAME_CACHE`; `downloadMissingGameFiles` false so Recheck is inspect-only.
- **Output:**

```text
{
  ok: true,
  status,                 // "ready" | "missing-jdk" | "missing-jars" | "eula-needed"
  minecraftVersion,
  cachePath,
  jdkPath,
  jdkMatchesRelease,
  jarsPresent,
  eulaAccepted,
  help
}
```

- **Caller:** Minecraft Lab Runtime Setup, Isolation Demo, later apps, this package before start.
- **Store read or changed:** reads the cache; writes downloaded jars only when `downloadMissingGameFiles` is true. Does not write Experiments or EULA acceptance.
- **Failure:** permanent if the version is unknown or the cache path cannot be created; transient if a download is interrupted, retried for 15 minutes, then reported with the file that failed. Missing JDK, missing files, and unaccepted EULA are setup results with `ok: true`.
- **Timing:** inspect returns within 5 seconds when nothing needs downloading.

`missing-jars` means Minecraft game files are missing. `chunk-sampler` currently plans the same setup result as `missing-game-files`. This package keeps `missing-jars`.

### `acceptRuntimeEula({ cachePath?, confirmed })`

- **Action:** Record EULA acceptance after the operator confirmed the text.
- **Output:** `{ ok: true, eulaAccepted: true, acceptedAt, cachePath }`
- **Failure:** permanent `eula-not-confirmed` if `confirmed` is not true; permanent `cache-unwritable` if the cache path is missing or not writable.

This package never accepts the EULA silently.

### `startMinecraftSession({ packFolder, seed, mode, worldSavePath?, minecraftVersion?, cachePath?, requestId? })`

- **Action:** Accept the start, return a session id immediately, preflight the pack, copy it into the world, start the client or dedicated server, and wait until the world is ready.
- **Input rules:**
  - `packFolder` is required: absolute datapack path, or token `vanilla` / `vanilla:<minecraftVersion>`.
  - `seed` is a decimal string of the signed 64-bit world seed.
  - `mode` is `"client"` or `"server"`.
  - Omitted `minecraftVersion` or `cachePath` bind from the last `prepareRuntime` in this process. The snapshot records the values actually used.
  - Omitted `worldSavePath` creates a new world under `<cachePath>/worlds/` named from the pack folder and seed.
  - Existing `worldSavePath` reopens that world. Seed mismatch is permanent `world-seed-mismatch`. Copied pack-hash mismatch is permanent `world-pack-mismatch`.
  - Same `requestId` returns the existing session and does not queue a second world.
- **Immediate output:** `{ sessionId, state: "queued" | "starting", packFolder, seed, mode, requestId, minecraftVersion, cachePath }`
- **Later snapshot:** ports, world path, pack hash, state `world-ready`.
- **Caller:** Minecraft Lab Start Session and CLI, Isolation Demo, later apps, agents.
- **Store read or changed:** reads the pack folder and game-file cache; writes the world folder and session logs.
- **Failure:**
  - Transient: download retry is a prepare concern; port busy; process start hiccup; pack inspect timeout. Retried with backoff bounded by time.
  - Permanent: runtime not ready; pack folder omitted or missing; pack incomplete or rejected; world unreadable; seed mismatch; pack-hash mismatch; `requires-loader`. Names pack folder, seed, world path, session id, and log path when those exist.
- **Timing:** session id within 1 second. First world-ready may take several minutes and is not treated as failure. After 10 minutes still generating, snapshot stays `starting` with transient `world-still-generating`.

If start is invoked while the runtime is not ready, the accepted start fails permanently with `runtime-not-ready`. Start does not download game files.

### `openSpectator({ sessionId })`

- **Action:** After a client world is ready, put the player in spectator above the generated land near spawn.
- **Output:** snapshot in `spectator-ready` with `viewpoint { x, y, z }`.
- **Failure:** permanent `no-client-window` on a server session; permanent `session-not-ready-for-spectator` if stopped, crashed, or cancelled; transient `world-not-ready` if generation is unfinished after a 10-minute wait. Spectator is never automatic.

### `stopMinecraftSession({ sessionId })`

- **Action:** Ask Minecraft to save the world, wait for the save, then end the process.
- **Output:**

```text
{
  ok: true,
  sessionId,
  state,                  // "stopped" | "stopped-without-save"
  worldPath,
  saveResult,             // "saved" | "not-saved"
  unsaved,
  logPath
}
```

- **Timing:** retries save for 5 minutes, then `stopped-without-save`. The world folder stays on disk either way.

### `getMinecraftSession({ sessionId? })`

- **Action:** Read the current session snapshot without changing it.
- **Output:** session id, state (`none`, `queued`, `starting`, `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`, `stopped-without-save`, `cancelled`), pack folder, seed as decimal string, mode, Minecraft version, cache path, ports, world path, log path, last event, last sequence number, last error, request id, pack content hash, generation source, world datapack name, `sourcePackFolderMissing`, viewpoint.
- **Reattach:** omitting `sessionId` returns the live or most recent session so Minecraft Lab can recover after its process restarts.
- **Failure:** permanent `unknown-session-id`.

### `getSessionLogs({ sessionId, maxLines? })`

- **Output:** `{ sessionId, logPath, lines, logFileMissing }` with latest lines newest last.
- **Failure:** permanent unknown session id. Missing log file after crash still returns the expected path and `logFileMissing: true`.

### `captureSessionView({ sessionId, outputImagePath })`

- **Action:** Write a PNG still of the live client world.
- **Output:** `{ imagePath }` or `{ worldPath, reason: "no-window" }` for a server session.
- **Included in the first implementation.**
- **Failure:** permanent if the session is not world-ready after wait; transient `window-busy` retried for 30 seconds.

### `sessionEvents({ onEvent, lastSeenSequenceNumber?, sessionId? })`

- **Output:** events with sequence number, session id, event name, ISO-8601 time, and payload. Replay from the session event log when a last-seen sequence number is given. Optional `sessionId` filters the feed.
- **Delivery:** at least once.

| Event | Payload |
| --- | --- |
| `queued` | sessionId, packFolder, seed, mode, requestId |
| `starting` | sessionId, mode, packFolder, seed, minecraftVersion |
| `world-ready` | sessionId, worldPath, ports, mode, packContentHash |
| `spectator-ready` | sessionId, viewpoint `{ x, y, z }` |
| `stopping` | sessionId, worldPath |
| `crashed` | sessionId, logPath, packFolder, seed, worldPath |
| `stopped` | sessionId, worldPath, saveResult (`saved` \| `not-saved` \| `cancelled`) |

Ports: `{ game?, query?, rcon? }`. Server world-ready requires `game`. RCON passwords are omitted.

### `getSessionDiagnostics({ sessionId? })`

Read-only secondary record: JDK path, cache path, pack folder, seed, world save path, launch command, ports, log path, prepare and start timings, pid, retry counts, pack inspection duration, pack hash, last error. Not a substitute for session state.

### `cancelQueuedSession({ sessionId })`

Cancels a start that is still `queued`. After `starting`, permanent `session-already-starting`. Cancelled sessions snapshot as `cancelled` and emit `stopped` with `saveResult: "cancelled"`.

### Test-only fault injection

`enableSessionFaultInjection({ delayStopSaveMs, crashAfterReady, interruptDownload, dropEventSubscriber, failWorldSave })` and env `MINECRAFT_SESSION_FAULTS`. Off by default. Used by Isolation Demo labeled simulations and by Lab integration tests.

## Shared cache layout

```text
~/.cache/minecraft-projects/game-files/     # default; override with cachePath or MINECRAFT_GAME_CACHE
  versions/<minecraftVersion>/client.jar
  versions/<minecraftVersion>/server.jar
  libraries/
  assets/
  eula-accepted.json
  worlds/
  sessions/
```

`chunk-sampler` must use this same cache. Phase 06 aligns the tree if the sampler implements a compatible layout first.

## Error codes

| Code | Class |
| --- | --- |
| `runtime-not-ready` | permanent until setup is fixed |
| `unknown-minecraft-version` | permanent |
| `cache-unwritable` | permanent |
| `eula-not-confirmed` | permanent |
| `pack-folder-required` | permanent |
| `pack-folder-missing` | permanent |
| `pack-rejected-by-minecraft` | permanent |
| `pack-incomplete` | permanent |
| `version-mismatch` | permanent |
| `requires-loader` | permanent |
| `world-seed-mismatch` | permanent |
| `world-pack-mismatch` | permanent |
| `world-unreadable` | permanent |
| `unknown-session-id` | permanent |
| `no-client-window` | permanent |
| `session-not-ready-for-spectator` | permanent |
| `session-already-starting` | permanent |
| `seed-not-decimal-string` | permanent |
| `prepare-timeout` | permanent |
| `download-interrupted` | transient |
| `port-busy` | transient |
| `process-start-hiccup` | transient |
| `save-delayed` | transient |
| `world-not-ready` | transient |
| `world-still-generating` | transient |
| `window-busy` | transient |
| `pack-inspect-timeout` | transient |
| `io-busy` | transient |

## Main operations as input, action, output

| Input | Action | Output |
| --- | --- | --- |
| Minecraft version + cache path | `prepareRuntime` finds JDK and game files | `ready` / `missing-jdk` / `missing-jars` / `eula-needed` |
| cache path + confirmed EULA | `acceptRuntimeEula` records acceptance | EULA accepted |
| pack folder + seed `"42"` + `client` | `startMinecraftSession` launches the game with that pack | session id, then world path and ports |
| pack folder + seed `"42"` + `server` | `startMinecraftSession` launches the dedicated server | session id, world path, ports, no window |
| existing world save path + pack folder | `startMinecraftSession` reopens that world | same world path, world-ready |
| session id of a ready client | `openSpectator` puts the player in the air | spectator viewpoint |
| session id | `stopMinecraftSession` saves and ends the process | stopped + world path |
| session id omitted | `getMinecraftSession` reattaches | live or most recent snapshot |
| session id | `getSessionLogs` reads the log | log path + latest lines |
| session id + image path | `captureSessionView` writes a PNG | image path or `no-window` |

Example: `startMinecraftSession({ packFolder: "/packs/steeper-hills", seed: "42", mode: "client" })` returns a session id; when ready, the Minecraft window shows the land that pack generates on seed 42.

## Normal product screens

This lib package owns **no production screens**. Minecraft Lab owns the founder screens:

1. Start Session
2. Session Status
3. Runtime Setup

Those screens call this package. They are specified in `apps/minecraft-lab`, not here.

## Isolation Demo

The Isolation Demo is this package’s factory floor. It is the standing human customer in `customers/00-isolation-demo.md`.

### Concrete runtime

This project is desktop Minecraft Java Edition, not iOS-first.

| Item | Choice |
| --- | --- |
| Runtime | Local web status page in a desktop browser, plus the Minecraft Java client window when Client start succeeds |
| Project or target shape | Package-local demo inside `packages/lib/minecraft-session/isolation-demo/` |
| Device or viewport | Development machine. Status page about 1280×800 or wider. Minecraft window on that same machine. |
| Orientation | Desktop landscape |
| Launch command | `make -C packages/lib/minecraft-session demo` |
| Agent companion command | `make -C packages/lib/minecraft-session demo-agent` |

The demo calls the package public functions. It does not reimplement launch, spectator, or stop.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime`, start | current targeted release |
| Local cache path | `prepareRuntime` | `~/.cache/minecraft-projects/game-files` |
| Pack folder | `startMinecraftSession` | fixture pack at `fixtures/vanilla-fixture-pack/`, filled by the demo UI only |
| Seed | `startMinecraftSession` | `"42"` |
| Client or server | `startMinecraftSession` | client |
| World save path | `startMinecraftSession` | a new world folder named from the pack and seed |
| Session id | spectator, stop, logs, inspect, capture | the session just started |

### Data mode and visual labels

Safe default: **fixture pack + real local runtime**.

- **SAMPLE DATA** when Pack folder is the vanilla fixture pack.
- **REAL PACK** when Pack folder is an operator-chosen folder.
- **REAL WORLD SAVE** when World save points at an existing folder on disk.
- **REAL RUNTIME** for cache path and Minecraft process state.
- **GENERATED WORLD** when Minecraft actually generated or reopened the world.

### Isolation Demo screens

#### Screen: Status page (main)

- **Question:** Given this pack folder and seed, did Minecraft start, and where is the world?
- **What appears:** Focus Bar; Runtime badge; SAMPLE DATA or REAL PACK banner; Session Card; latest log lines.
- **Main controls:** Recheck runtime, Download missing files, Accept EULA, Start, Spectator, Stop, Inspect, Open logs, Capture view, Cancel queued, Reset.
- **After Start:** queued or starting, then world-ready with world path and ports. A client start also opens the Minecraft window.
- **Data mode:** fixture pack default or real pack folder. Runtime is real.

#### Screen: Minecraft window (client output)

- **Question:** What does this pack and seed look like inside Minecraft?
- **Data mode:** real live session.

#### Screen: Runtime details

- **Question:** Can a session start on this machine, and what is missing?
- **Controls:** Recheck runtime; Download missing files; Accept EULA with explicit confirmation.

#### Screen: Logs (secondary)

- **Question:** What did the session print, and where is the full log?

#### Screen: Events and telemetry (secondary disclosure)

- **Question:** Which events did customers receive, and what did the package do internally?
- Live events by default. PLAYBACK labeling if a recorded fixture session is loaded.

#### Agent companion

- `demo-agent` safe default: fixture pack, server mode, seed `"42"`.
- Prints snapshot, world path, log path, pack hash, and optional PNG path.

### Reset

Reset stops a live session, restores safe defaults, and clears on-page panes. It leaves fixture pack, cache, EULA state, and world folders. Default Reset is not a world wipe.

### Failure simulations

Labeled SIMULATION controls exercise runtime not ready, missing pack folder, pack incomplete, seed mismatch, spectator too early or on a server, start while stopping, crash, stop without save, event gap, and download interrupt.

### Click-through tour

1. Open on No session, SAMPLE DATA, seed `42`, client, Spectator disabled.
2. Recheck runtime. Accept EULA explicitly if needed. Download missing files after confirmation.
3. Start a client session with the fixture pack. Watch queued or starting, then world-ready and the Minecraft window.
4. Spectator and fly. Confirm spectator-ready.
5. Open logs. Capture a PNG.
6. Stop. Confirm the world saved. Reopen that world save with the same seed.
7. Start a server session. Capture returns `no-window`. Stop.
8. Point Pack folder at a real pack. REAL PACK. Start, spectator, stop.
9. Start while Stop is saving. The next session is queued, then starts.
10. Run the labeled failure simulations.
11. Reset. Safe defaults return. Saved world remains.
12. Run `demo-agent` with the same pack and seed in server mode.

### Agent use

An agent can call every public function with the same focus inputs. Spectator flight can stay a human check.

### Static output

Session state, logs, and world path are headless. `captureSessionView` writes a PNG of a client world.

## Event and telemetry expectations

Customers subscribe to `sessionEvents` and call `getMinecraftSession` after a gap or reconnect.

Telemetry stays in `getSessionDiagnostics` and the Isolation Demo details disclosure. Minecraft Lab may show a subset on Runtime Setup.

## Validation steps

Phase 06 proves these across the real package boundary, including the Isolation Demo calling the public functions:

1. `prepareRuntime` on a machine missing JDK returns `missing-jdk` and a help sentence.
2. `prepareRuntime` with `downloadMissingGameFiles: true` downloads into the cache, retries an interrupted download with time-bounded backoff, and then returns `ready` or a named failure.
3. Start without EULA acceptance fails permanently with `runtime-not-ready` / `eula-needed` named and does not launch Minecraft.
4. Start with the fixture pack path, seed `"42"`, client: world-ready, world path exists, Minecraft window opens.
5. `openSpectator` after world-ready puts the client player in spectator. Spectator is not automatic.
6. `stopMinecraftSession` saves the world; reopening the same world save path loads that world.
7. Server mode: world-ready, ports and world path present, no game window.
8. Crash a session: `crashed` event includes log path; pack folder and seed remain on the snapshot.
9. Start while Stop is saving: the new start is queued, then runs.
10. Two overlapping starts: both accepted; the second stays queued until the first stops.
11. Custom pack folder labeled REAL PACK generates that pack’s land.
12. Existing world save with a mismatched seed fails permanently and names both seeds.
13. Stop save failure reports `stopped-without-save` and the world path.
14. Event sequence numbers increase; a forced subscriber drop can recover via `getMinecraftSession`.
15. Cache cleanup during a start does not reject or drop the start.
16. Agent path: `demo-agent` starts a server session, prints snapshot and logs, stops, without a browser.
17. Isolation Demo banner: fixture pack shows SAMPLE DATA; a chosen folder shows REAL PACK.
18. Omitting `packFolder` on the library call fails with `pack-folder-required` and does not load the fixture.
19. Seed `"9223372036854775807"` survives start, snapshot, events, crash, and reopen.
20. Lab-process restart: Minecraft keeps running; `getMinecraftSession({})` reattaches.
21. Same `requestId` does not queue a second world.
22. Reopen with a rewritten pack against the same world path fails with `world-pack-mismatch` and both hashes named.
23. Concurrency, fault-injection, and a short soak of start/stop without losing a world save or dropping a queued start.

Isolated unit tests against fakes are not enough for the durability claims above.

Planning test commands: `make -C packages/lib/minecraft-session test` and `make -C packages/lib/minecraft-session test-integration`.

## First implementation checklist

Leave this spec `Spec Status: unresolved` until the items below are built and validated.

1. Create the package library with the frozen public functions.
2. Implement `prepareRuntime` against a real matching JDK and the shared gitignored game-file cache.
3. Implement explicit EULA acceptance. Never start Minecraft before acceptance.
4. Implement the session supervisor and single-session worker queue, including reattach after caller exit.
5. Preflight and copy a Biome Pack into a new or existing world. Support client and dedicated server. Honor seed decimal strings, `requestId`, and reopen hash/seed checks.
6. Implement `openSpectator` for client sessions only when asked.
7. Implement stop-with-save, `stopped-without-save`, crash reporting, `cancelQueuedSession`, and snapshot reads after process exit.
8. Implement `sessionEvents` with sequence numbers, replay, and at-least-once delivery.
9. Implement `getMinecraftSession`, `getSessionLogs`, `getSessionDiagnostics`, and PNG `captureSessionView`.
10. Add the Isolation Demo status page, Minecraft-window client path, SAMPLE DATA / REAL PACK banners, Reset, failure simulations, logs, and telemetry disclosures.
11. Add `make -C packages/lib/minecraft-session demo`, `demo-agent`, `test`, and `test-integration`.
12. Keep the fixture pack inside the package. Do not commit Minecraft jars, assets, or vanilla data dumps.
13. Run the validation steps, including concurrency, fault-injection, and a short soak of start/stop.
14. Update this package README interface section if any frozen name changes during implementation.
15. Only after validation, mark this spec resolved and add a Resolution section.

## Open questions for later phases

- Exact Minecraft release id for “current targeted release” is chosen at implementation from the then-current Java Edition release line.
- worldgen-files Phase 05 may freeze inspection names, vanilla session folder, and hash algorithm. This package will call those frozen names. Until that merge, start still refuses a missing or unloadable pack folder with the path named.
- If `chunk-sampler` freezes a different default cache path, both packages adopt one path before founder Runtime Setup ships. This spec’s target is `~/.cache/minecraft-projects/game-files`.
- Whether Minecraft Lab pre-generates with `chunk-sampler` before start remains Minecraft Lab’s choice.
