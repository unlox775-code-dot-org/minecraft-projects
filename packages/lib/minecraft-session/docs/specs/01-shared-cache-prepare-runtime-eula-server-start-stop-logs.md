Depends On: none
Cross-product Depends On: packages/lib/chunk-sampler `01-runtime-cache-and-volume-format.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:05Z
Product: packages/lib/minecraft-session

# 01 — Shared cache, prepareRuntime, EULA, and server start/stop/logs

This is the first implementation work order for `packages/lib/minecraft-session`. It builds the shared game-file cache, runtime preparation, explicit EULA acceptance, and a dedicated-server Minecraft Session: start, queue, stop-with-save, snapshot, logs, diagnostics, cancel, and session events.

Client window, custom-pack preflight, spectator, Isolation Demo, supervisor reattach, and soak are later numbered specs. Do not implement those in this run.

Source contract: the Phase 05 freeze that lived in `20261219180913-initial-minecraft-session.md`, `customers/minecraft-lab.md`, and `customers/00-isolation-demo.md`. This spec copies the server-session and runtime slice of that contract. Later specs extend the same public names; they do not rename them.

## Product kind and durable data

This product lives at `packages/lib/minecraft-session`.

- **Kind:** `lib` under `packages/`. Lib packages own behavior and the main functions that perform work.
- **Apps** under `apps/` are runnable founder products. This package is not an app.
- **UI packages** under `packages/ui/` own reusable screens. This slice selected zero UI packages.
- **Datastore packages** under `packages/datastore/` own durable data. This package is not a datastore.

**Durable data owned:** none.

- Saved Experiments belong to `packages/datastore/experiment-store`. This package never looks up an Experiment id and never writes Experiments.
- Downloaded Minecraft jars, libraries, and assets live in the local **game-file cache**. That cache is a gitignored runtime download store shared with `packages/lib/chunk-sampler`. It is not experiment authority.
- **World folders** are runtime artifacts this package writes while a session runs and after a clean stop. Callers may keep a world path. The experiment store remains the authority for ideas and notes.
- Session process state, ports, and logs live for the life of the session and remain readable after a crash so a caller can recover. They are not a durable experiment list.
- On-disk session records under `<cachePath>/sessions/` are written in this spec so later reattach has a place to read. Proving that a live session survives the library caller process exiting is `05-supervisor-reattach-fault-injection-isolation-demo-soak.md`.

## Plain-language job of this spec

Prepare the local Minecraft runtime, then start a **server** Minecraft Session: a local dedicated server world with a chosen seed, no game window. Return a session id immediately. Stop cleanly: save the world, or report exactly what was not saved. Emit session events a customer can subscribe to.

A **Biome Pack** is the Minecraft data pack that realizes a biome. Custom-pack preflight, copy, and reopen hash/seed checks are `02-pack-preflight-copy-seed-hash-reopen.md`. This spec must already accept `packFolder` as a required input, refuse an omitted or missing folder, and start a dedicated server when `packFolder` is the `vanilla` token or `vanilla:<minecraftVersion>`.

**Fast Preview** is looking at generated blocks without opening the Minecraft client. That path lives in `apps/fast-preview-lab` and `packages/lib/chunk-sampler`. This package is the in-game truth check. This spec is the headless server half of that check.

## Terms used in this spec

| Term | Meaning |
| --- | --- |
| Minecraft Session | A local Minecraft world loaded with a Biome Pack, started as a visible client or a headless dedicated server. This spec starts the dedicated server. |
| Biome Pack | The data pack folder this package loads into the world |
| Game-file cache | Local folder of downloaded Minecraft jars, libraries, assets, and EULA state, kept outside git |
| JDK | The Java runtime that must match the targeted Minecraft release |
| EULA | Mojang’s Minecraft End User License Agreement; a session must not start until the operator has accepted it on this machine |
| Server session | Minecraft dedicated server starts with no game window; logs, ports, and world path are the outputs |
| World save path | Folder of an existing world to reopen, or the folder name of the new world to create |
| Session id | The handle callers pass to stop, logs, and inspect calls |
| Sequence number | An increasing number on each external event, so a missed event is visible as a gap |
| Request id | Idempotency key for one Start click or CLI invocation |
| Permanent error | A failure that will not succeed by retrying the same input, such as a missing pack folder or a rejected EULA |
| Transient error | A failure that can succeed later, such as a download interruption or a port still in use while the previous session saves |

## Goals of this spec

1. Prepare the local Minecraft runtime: matching JDK, game files in the cache, and an accepted EULA. Report what is missing and help fix it.
2. Start a dedicated server with a required pack folder, seed, and optional world save path. This spec proves the vanilla-token server path end to end.
3. Return a session id immediately, then ports and world path, so a person or an agent can continue without guessing.
4. Stop cleanly: save the world, or report exactly what was not saved.
5. Emit session events a customer can subscribe to: queued, starting, world-ready, stopping, crashed, stopped.
6. Keep the pack folder and seed after a crash. Report the log path.
7. Own start/stop concurrency. Queue a new start while the previous session is still shutting down. Never ask callers to serialize.
8. Give Minecraft Lab, later apps, and the Isolation Demo the same public functions. The Isolation Demo UI itself is spec 05; the functions it will call for runtime and server sessions are built here.
9. Give an agent a browser-free path: start a server, read session state and logs, stop or retry.

## Boundaries

**This spec does:**

- Find or download the targeted Minecraft Java Edition runtime into the local cache.
- Record explicit EULA acceptance. Never start Minecraft before acceptance.
- Start a dedicated server session, return a session id, expose ports, world path, logs, snapshot, diagnostics, events, cancel-while-queued, and stop-with-save.
- Share runtime preparation meaning, default cache path, cache layout, and readiness inspection with `chunk-sampler` so game files are not downloaded a second way.

**Neighboring products do instead:**

- `packages/lib/worldgen-files` reads vanilla biomes and writes or explains a Biome Pack. Custom-pack `inspectPack` preflight is spec 02. Until that producer’s numbered inspect spec exists, a missing pack folder still fails permanently with the path named.
- `packages/lib/chunk-sampler` generates a Block Volume or seed sweep with no client window. This package starts the client or server. Minecraft Lab may ask the sampler to pre-generate; that call is Minecraft Lab’s, not this package’s.
- `packages/datastore/experiment-store` keeps Experiments. This package may return a session-history pointer a caller can save. It does not write Experiments.
- `apps/minecraft-lab` owns founder screens: Start Session, Session Status, Runtime Setup. This package owns launch behavior.
- `apps/fast-preview-lab` invents packs and draws Fast Preview. It hands an Experiment id to Minecraft Lab rather than calling this package directly.

**Out of this spec:**

- Custom-pack `inspectPack` preflight, copy list, `packContentHash` reopen checks, seed-mismatch reopen checks (spec 02)
- Client window (spec 03)
- Spectator and `captureSessionView` (spec 04)
- Isolation Demo status page, `demo` / `demo-agent` launch, supervisor reattach after caller exit, fault-injection hooks, and soak (spec 05)
- Fast 3D preview drawing, authoring Biome Packs, generating a Block Volume as a primary interface
- Real block textures, underground fly-through, Distant Horizons LOD
- Bedrock, Paper plugins, or multi-loader support
- Redistributing Minecraft jars, assets, or extracted vanilla data
- Fabric launch, unless a chosen pack cannot load as a data pack (`requires-loader`, spec 02)

## Customer assumptions this spec must already satisfy

### `apps/minecraft-lab`

- Imports this package as a library and calls the public functions from Runtime Setup, Start Session, Session Status, and the agent CLI.
- Passes a real pack folder or the `vanilla` token. This package never substitutes the Isolation Demo fixture.
- Passes seed as a decimal string, Minecraft version, cache path, optional world save path, and optional `requestId`. This spec implements `mode: "server"`. Client mode is spec 03.
- Subscribes to `sessionEvents` and updates Session Status from those events. Recovers gaps with `getMinecraftSession`.
- Treats this package as the owner of session concurrency, save-on-stop, and crash reporting.
- Reads Experiments from the store itself. This package never looks up an Experiment id.
- Does not embed the Isolation Demo.

### Isolation Demo (`customers/00-isolation-demo.md`)

- A founder or developer will operate this package alone. The demo UI is spec 05. This spec builds the same public runtime and server-session functions the demo will call.
- The library never substitutes a fixture pack when `packFolder` is omitted.

### `packages/lib/chunk-sampler`

- Shares `prepareRuntime` meaning, default cache path, cache layout, and readiness inspection.
- Does not call this package for generation. This package does not call the sampler to start a session.
- `chunk-sampler` currently plans the setup result `missing-game-files`. This package keeps `missing-jars`.

## Library surface built in this spec

Callers import `packages/lib/minecraft-session` and call the functions below. Names below are the Phase 05 frozen contract.

Every public call takes one options object and returns a result object. Failures carry `ok: false`, `error.class` (`permanent` or `transient`), `error.code`, `error.message`, and named fields that exist.

The package owns:

- one session worker queue (start and stop run in order; spectator is added in spec 04 on the same queue);
- download and prepare work that yields to an in-flight start or stop;
- at-least-once event delivery with sequence numbers;
- retries with backoff bounded by time for transient failures;
- explicit permanent versus transient error classes.

The first useful version runs **one live Minecraft Session at a time**. A second `startMinecraftSession` while a session is live or stopping is accepted, queued, and started after the current session stops. The caller receives a session id immediately in `queued` state.

Functions this spec implements:

- `prepareRuntime`
- `acceptRuntimeEula`
- `startMinecraftSession` for `mode: "server"`
- `stopMinecraftSession`
- `getMinecraftSession`
- `getSessionLogs`
- `sessionEvents` for `queued`, `starting`, `world-ready`, `stopping`, `crashed`, `stopped`
- `getSessionDiagnostics`
- `cancelQueuedSession`

`openSpectator` and `captureSessionView` are spec 04. `mode: "client"` is spec 03. Until spec 03, a client start may be accepted into the same queue only if this spec already has a named path; otherwise spec 03 adds client launch on the queue this spec creates. This spec must not reject a queued start because client support is unfinished in a later spec after that later spec has landed. For this run, implement server start fully. If `mode` is `"client"`, fail permanently with a named error that says client launch is not in this work order, and do not launch a window. Spec 03 replaces that with real client start.

### Customer-first rules

- A start request is accepted and queued. It is not rejected because a previous session is saving, because cache cleanup is running, or because logs are rotating.
- Background work (cache cleanup, log rotation, leftover-process sweep) yields to start and stop.
- The package owns concurrency. Callers pass a pack folder and seed; they do not lock, wait, or serialize starts themselves.
- A world save on stop is kept, or stop waits and retries until the save finishes. If the save cannot finish, stop reports exactly which world path was not saved.
- A crash keeps the pack folder, seed, world path, and log path. The caller can start again with those same inputs.
- Transient failures retry with backoff bounded by time. Permanent failures name the pack folder, seed, world path, and session id when those exist.
- Events are delivered at least once. Each event carries a sequence number. A subscriber that sees a gap asks `getMinecraftSession` for the current snapshot.
- Forbidden contracts: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.
- This package never substitutes a fixture pack when `packFolder` is omitted.

## Frozen public functions in this spec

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
- **Timing:** inspect returns within 5 seconds when nothing needs downloading. After 5 seconds with no inspect result, permanent `prepare-timeout` naming cache path and version.

`missing-jars` means Minecraft game files are missing. `chunk-sampler` currently plans the same setup result as `missing-game-files`. This package keeps `missing-jars`.

If `chunk-sampler` implements a compatible cache tree first, match that tree. The default path above is the shared target. If `chunk-sampler` freezes a different default cache path, both packages adopt one path before founder Runtime Setup ships.

### `acceptRuntimeEula({ cachePath?, confirmed })`

- **Action:** Record EULA acceptance after the operator confirmed the text.
- **Output:** `{ ok: true, eulaAccepted: true, acceptedAt, cachePath }`
- **Failure:** permanent `eula-not-confirmed` if `confirmed` is not true; permanent `cache-unwritable` if the cache path is missing or not writable.

This package never accepts the EULA silently. `prepareRuntime` and start never write EULA acceptance.

### `startMinecraftSession({ packFolder, seed, mode, worldSavePath?, minecraftVersion?, cachePath?, requestId? })`

- **Action:** Accept the start, return a session id immediately, start the dedicated server, and wait until the world is ready.
- **Input rules:**
  - `packFolder` is required: absolute datapack path, or token `vanilla` / `vanilla:<minecraftVersion>`. Omitted `packFolder` fails permanently with `pack-folder-required` and does not load a fixture.
  - A missing absolute pack folder fails permanently with `pack-folder-missing` and names the path. Full `inspectPack` completeness, copy list, and hash recording are spec 02. This spec still refuses a missing folder before Minecraft’s datapack log is the only evidence.
  - `seed` is a decimal string of the signed 64-bit world seed. A JavaScript number is rejected with permanent `seed-not-decimal-string`. Seed `"9223372036854775807"` must survive start, snapshot, and events.
  - `mode` is `"client"` or `"server"`. This spec implements `"server"`.
  - Omitted `minecraftVersion` or `cachePath` bind from the last `prepareRuntime` in this process. The snapshot records the values actually used. Start never silently launches a different Minecraft version than the one recorded on the session snapshot.
  - Omitted `worldSavePath` creates a new world under `<cachePath>/worlds/` named from the pack folder and seed, with a suffix if that name already exists.
  - Existing `worldSavePath` reopens that world. Seed-mismatch and pack-hash-mismatch permanent failures are specified in spec 02; this spec still reopens an existing readable world and names `world-unreadable` if the folder cannot be opened.
  - Same `requestId` returns the existing session and does not queue a second world. The same `requestId` while that start is queued, starting, live, or already finished returns the existing session id. A new Start click uses a new `requestId`. After a crash, Start again is a new `startMinecraftSession` with a new `requestId` and the same pack folder and seed.
- **Immediate output:** `{ sessionId, state: "queued" | "starting", packFolder, seed, mode, requestId, minecraftVersion, cachePath }`
- **Later snapshot:** ports, world path, state `world-ready`. Server world-ready requires `ports.game`. RCON passwords are omitted.
- **Caller:** Minecraft Lab Start Session and CLI, Isolation Demo, later apps, agents.
- **Store read or changed:** reads the pack folder and game-file cache; writes the world folder and session logs.
- **Failure:**
  - Transient: port busy; process start hiccup. Retried with backoff bounded by time (2 minutes), then reported with port or log path named.
  - Permanent: runtime not ready; pack folder omitted or missing; world unreadable; seed not a decimal string. Names pack folder, seed, world path, session id, and log path when those exist.
- **Timing:** session id within 1 second. First world-ready may take several minutes and is not treated as failure. After 10 minutes still generating, snapshot stays `starting` with transient `world-still-generating`. The session continues.

If start is invoked while the runtime is not ready, the accepted start fails permanently with `runtime-not-ready` and the setup status named (`missing-jdk`, `missing-jars`, or `eula-needed`). Start does not download game files. Start without EULA acceptance does not launch Minecraft.

A start that fails before the process launches keeps a named `lastError` on the snapshot and emits `stopped` with `saveResult: "not-saved"` only if a world folder was created; otherwise the snapshot stays readable with the permanent error. `crashed` is reserved for unexpected process exit after launch.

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

- **Timing:** retries save for 5 minutes, then `stopped-without-save`. Transient `save-delayed` while retrying. The world folder stays on disk either way. `unsaved` is required when `saveResult` is `"not-saved"`.

### `getMinecraftSession({ sessionId? })`

- **Action:** Read the current session snapshot without changing it.
- **Output:** session id, state (`none`, `queued`, `starting`, `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`, `stopped-without-save`, `cancelled`), pack folder, seed as decimal string, mode, Minecraft version, cache path, ports, world path, log path, last event, last sequence number, last error, request id. Pack content hash, generation source, world datapack name, `sourcePackFolderMissing`, and viewpoint are filled by later specs when those behaviors exist; this spec still returns the snapshot object with those fields absent or null until then.
- **Reattach shape:** omitting `sessionId` returns the live or most recent session, or `state: "none"`. Full proof that a live session survives the caller process exiting is spec 05. This spec still writes the on-disk session record that reattach will read.
- **Failure:** permanent `unknown-session-id`.

Ports: `{ game?, query?, rcon? }`. Server world-ready requires `game`. RCON passwords are omitted.

### `getSessionLogs({ sessionId, maxLines? })`

- **Output:** `{ sessionId, logPath, lines, logFileMissing }` with latest lines newest last.
- **Failure:** permanent unknown session id. Missing log file after crash still returns the expected path and `logFileMissing: true`.

### `sessionEvents({ onEvent, lastSeenSequenceNumber?, sessionId? })`

- **Output:** events with sequence number, session id, event name, ISO-8601 time, and payload. Replay from the session event log when a last-seen sequence number is given. Optional `sessionId` filters the feed. Returns an unsubscribe function.
- **Delivery:** at least once. Sequence numbers are strictly increasing per supervisor or session-owner process.

| Event | Payload |
| --- | --- |
| `queued` | sessionId, packFolder, seed, mode, requestId |
| `starting` | sessionId, mode, packFolder, seed, minecraftVersion |
| `world-ready` | sessionId, worldPath, ports, mode |
| `stopping` | sessionId, worldPath |
| `crashed` | sessionId, logPath, packFolder, seed, worldPath |
| `stopped` | sessionId, worldPath, saveResult (`saved` \| `not-saved` \| `cancelled`) |

`spectator-ready` and `packContentHash` on `world-ready` are added by specs 04 and 02.

### `getSessionDiagnostics({ sessionId? })`

Read-only secondary record: JDK path, cache path, pack folder, seed, world save path, launch command, ports, log path, prepare and start timings, pid, retry counts, last error. Pack inspection duration and pack hash are added in spec 02. Not a substitute for session state.

### `cancelQueuedSession({ sessionId })`

Cancels a start that is still `queued`. After `starting`, permanent `session-already-starting`. Cancelled sessions snapshot as `cancelled` and emit `stopped` with `saveResult: "cancelled"`.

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

`chunk-sampler` must use this same cache. Phase 06 of this package aligns the tree if the sampler implements a compatible layout first. Game jars, assets, and vanilla dumps stay in the local gitignored cache. This package never asks a caller to commit them. Do not commit Minecraft jars, assets, or vanilla data dumps.

## Error codes this spec must emit

| Code | Class |
| --- | --- |
| `runtime-not-ready` | permanent until setup is fixed |
| `unknown-minecraft-version` | permanent |
| `cache-unwritable` | permanent |
| `eula-not-confirmed` | permanent |
| `pack-folder-required` | permanent |
| `pack-folder-missing` | permanent |
| `world-unreadable` | permanent |
| `unknown-session-id` | permanent |
| `session-already-starting` | permanent |
| `seed-not-decimal-string` | permanent |
| `prepare-timeout` | permanent |
| `download-interrupted` | transient |
| `port-busy` | transient |
| `process-start-hiccup` | transient |
| `save-delayed` | transient |
| `world-still-generating` | transient |
| `io-busy` | transient |

Pack, spectator, and capture codes are listed on the specs that add those behaviors. Every failure carries `ok: false`, `error.class`, `error.code`, `error.message`, and the named fields that exist.

## Main operations as input, action, output

| Input | Action | Output |
| --- | --- | --- |
| Minecraft version + cache path | `prepareRuntime` finds JDK and game files | `ready` / `missing-jdk` / `missing-jars` / `eula-needed` |
| cache path + confirmed EULA | `acceptRuntimeEula` records acceptance | EULA accepted |
| pack folder + seed `"42"` + `server` | `startMinecraftSession` launches the dedicated server | session id, world path, ports, no window |
| existing world save path + pack folder | `startMinecraftSession` reopens that world | same world path, world-ready |
| session id | `stopMinecraftSession` saves and ends the process | stopped + world path |
| session id omitted | `getMinecraftSession` reads live or most recent snapshot | snapshot |
| session id | `getSessionLogs` reads the log | log path + latest lines |

Example: `startMinecraftSession({ packFolder: "vanilla", seed: "42", mode: "server" })` returns a session id; when ready, the snapshot names the world path and game port, and no Minecraft window opens.

## Screens

This lib package owns **no production screens**. Minecraft Lab owns Start Session, Session Status, and Runtime Setup. Those screens are specified in `apps/minecraft-lab`. The Isolation Demo is spec 05.

## Event and telemetry expectations

Customers subscribe to `sessionEvents` and call `getMinecraftSession` after a gap or reconnect. Telemetry stays in `getSessionDiagnostics`. Minecraft Lab may show a subset on Runtime Setup.

## Implementation checklist

Leave this spec `Spec Status: unresolved` until the items below are built and validated.

1. Create the package library with the frozen public functions this spec owns.
2. Implement `prepareRuntime` against a real matching JDK and the shared gitignored game-file cache.
3. Implement explicit EULA acceptance. Never start Minecraft before acceptance.
4. Implement the single-session worker queue for start and stop, including queued second start and `requestId` idempotency.
5. Implement dedicated-server `startMinecraftSession`, stop-with-save, `stopped-without-save`, crash reporting, `cancelQueuedSession`, snapshot reads, logs, diagnostics, and `sessionEvents`.
6. Write world folders under `<cachePath>/worlds/` and session records under `<cachePath>/sessions/`.
7. Add `make -C packages/lib/minecraft-session test` covering this spec’s acceptance criteria. `test-integration`, `demo`, and `demo-agent` may be stubs until later specs fill them; `test` for this spec must run.
8. Do not commit Minecraft jars, assets, or vanilla data dumps.
9. Update this package README interface section only if a frozen name in this spec’s functions changes during implementation. This resplit job does not edit the README.
10. Only after validation, mark this spec resolved and add a Resolution section.

## Acceptance criteria

Prove these across the real package boundary. Isolated unit tests against fakes are not enough for the durability claims.

1. `prepareRuntime` on a machine missing JDK returns `missing-jdk` and a help sentence.
2. `prepareRuntime` with `downloadMissingGameFiles: false` inspects and does not download. Inspect returns within 5 seconds when nothing needs downloading.
3. `prepareRuntime` with `downloadMissingGameFiles: true` downloads into the cache, retries an interrupted download with time-bounded backoff, and then returns `ready` or a named failure that names the file that failed.
4. `acceptRuntimeEula` without `confirmed: true` fails permanently with `eula-not-confirmed`. `prepareRuntime` never writes EULA acceptance.
5. Start without EULA acceptance fails permanently with `runtime-not-ready` / `eula-needed` named and does not launch Minecraft.
6. Omitting `packFolder` fails with `pack-folder-required` and does not load a fixture.
7. A missing absolute pack folder fails with `pack-folder-missing` and names the path.
8. Seed that is not a decimal string fails with `seed-not-decimal-string`. Seed `"9223372036854775807"` survives start, snapshot, and events.
9. Server mode with `packFolder: "vanilla"` (or `vanilla:<minecraftVersion>`), seed `"42"`: session id within 1 second, then world-ready, ports include `game`, world path exists, no game window.
10. `stopMinecraftSession` saves the world; reopening the same world save path loads that world.
11. Crash a server session after launch: `crashed` event includes log path; pack folder and seed remain on the snapshot. Missing log file still returns the expected path and `logFileMissing: true`.
12. Start while Stop is saving: the new start is queued, then runs. The caller is not asked to serialize.
13. Two overlapping starts: both accepted; the second stays queued until the first stops.
14. Same `requestId` does not queue a second world.
15. `cancelQueuedSession` cancels a still-queued start. Cancel after `starting` fails with `session-already-starting`.
16. Event sequence numbers increase. Replay from `lastSeenSequenceNumber` works. Delivery is at least once.
17. Cache cleanup or log rotation during a start does not reject or drop the start.
18. After stop, world path and log path remain readable.
19. `getMinecraftSession` with an unknown id fails permanently with `unknown-session-id`.
20. `mode: "server"` runs with no display.

Planning test command: `make -C packages/lib/minecraft-session test`.

## Open questions carried forward

- Exact Minecraft release id for “current targeted release” is chosen at implementation from the then-current Java Edition release line. worldgen-files currently names **26.4.1**.
- If `chunk-sampler` freezes a different default cache path, both packages adopt one path before founder Runtime Setup ships. This spec’s target is `~/.cache/minecraft-projects/game-files`.
- Whether Minecraft Lab pre-generates with `chunk-sampler` before start remains Minecraft Lab’s choice.

## Resolution

Resolved on 2026-12-20 after implementing the spec 01 shared-cache, runtime, EULA, and dedicated-server session surface in `packages/lib/minecraft-session`.

The package entry `index.js` exports async `prepareRuntime`, `acceptRuntimeEula`, `startMinecraftSession`, `stopMinecraftSession`, `getMinecraftSession`, `getSessionLogs`, `sessionEvents`, `getSessionDiagnostics`, and `cancelQueuedSession`. `openSpectator` and `captureSessionView` are not exported. `mode: "client"` fails permanently with `client-not-in-this-work-order`. Every public call returns a result object. Failures carry `ok: false`, `error.class`, `error.code`, `error.message`, and named fields that exist.

Targeted release: Minecraft Java Edition **26.4.1**, JDK **25**. Default cache path `~/.cache/minecraft-projects/game-files`, override `cachePath` or `MINECRAFT_GAME_CACHE`. Shared layout matches `chunk-sampler` spec 01. This package keeps the public missing-files status `missing-jars`. `prepareRuntime` never writes EULA acceptance. Start never downloads game files and never launches Minecraft before EULA acceptance.

Dedicated-server sessions launch with `--nogui`, write worlds under `<cachePath>/worlds/`, and write session records, event logs, and process logs under `<cachePath>/sessions/`. One live session runs at a time. A second start is accepted and queued. The same `requestId` returns the existing session. Stop saves the world or reports `stopped-without-save`. Events are at-least-once with strictly increasing sequence numbers.

Validation: `make -C packages/lib/minecraft-session test` — 20 tests, 20 passed, 0 skipped.

1. `prepareRuntime` with a missing JDK path returned `missing-jdk` and a help sentence.
2. Inspect with `downloadMissingGameFiles: false` did not download and returned within 5 seconds.
3. Download wrote only into the cache, retried an interrupted download with time-bounded backoff, and named the file that failed after the budget ended.
4. `acceptRuntimeEula` without `confirmed: true` failed with `eula-not-confirmed`. `prepareRuntime` did not write EULA acceptance.
5. Start without EULA acceptance failed with `runtime-not-ready` / `eula-needed` and did not launch Minecraft.
6. Omitting `packFolder` failed with `pack-folder-required`.
7. A missing absolute pack folder failed with `pack-folder-missing` and named the path.
8. A non-string seed failed with `seed-not-decimal-string`. Seed `"9223372036854775807"` survived start, snapshot, and events.
9. Server mode with `packFolder: "vanilla"` returned a session id within 1 second, reached world-ready, exposed `ports.game`, wrote the world path, and opened no game window.
10. `stopMinecraftSession` saved the world; reopening the same world save path loaded that world.
11. A killed server emitted crash state with pack folder, seed, and log path kept. A missing log file still returned the expected path and `logFileMissing: true`.
12. Start while stop was saving was queued, then ran.
13. Two overlapping starts were both accepted; the second stayed queued until the first stopped.
14. The same `requestId` did not queue a second world.
15. `cancelQueuedSession` cancelled a still-queued start. Cancel after starting failed with `session-already-starting`.
16. Event sequence numbers increased. Replay from `lastSeenSequenceNumber` worked.
17. Cache cleanup during a start did not reject or drop the start.
18. After stop, world path and log path remained readable.
19. `getMinecraftSession` with an unknown id failed with `unknown-session-id`.
20. `mode: "server"` ran with `DISPLAY` unset.

Left for later numbered specs: pack preflight/copy/reopen (`02-`), client window (`03-`), spectator and capture (`04-`), supervisor reattach, Isolation Demo, fault injection, and soak (`05-`).
