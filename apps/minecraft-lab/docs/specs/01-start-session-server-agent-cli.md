Depends On: none
Cross-Product Depends On:
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
- packages/datastore/experiment-store `01-store-library-save-get-list.md`
- packages/datastore/experiment-store `02-volume-and-seed-sweep-records.md`
- packages/datastore/experiment-store `03-crash-recovery-queue-watch-compaction.md`
- packages/lib/minecraft-session `01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md`
- packages/lib/minecraft-session `02-pack-preflight-copy-seed-hash-reopen.md`
- packages/lib/minecraft-session `05-supervisor-reattach-fault-injection-isolation-demo-soak.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:20Z
Product: apps/minecraft-lab

# 01 — Start Session, pack inspect, server session, stop, history, and the agent CLI

This is the first Minecraft Lab implementation run. It scaffolds the runnable app, opens on Start Session, inspects a pack before Start, starts a **server** session, shows Session Status, stops with the world saved, records session history for a loaded Experiment, and exposes the same operations on the agent CLI.

Later numbered spec `02-client-spectator-reopen-handoff.md` adds the client window, Spectator, Reopen, and Fast Preview Lab handoff.

Planning names below are planning contracts, not frozen implementation APIs. Call the public library functions the producers publish. Seeds are decimal strings.

## Goal

A founder, or an AI helper with no browser, can open Minecraft Lab, pick a saved Experiment or a pack folder, pick a seed, inspect that the pack is loadable, start a server session, read world path and logs, stop with the world saved, and record that the session happened.

## Product kind and durable data

This product lives at `apps/minecraft-lab`. It is a runnable **app**.

Apps are the founder-facing workplaces. UI packages own reusable screens. Lib packages own behavior. Datastore packages own durable data.

**This app owns none of the durable production data.** Saved Biome Ideas, pack snapshots, seeds, Block Volume records, notes, and session history pointers live in `packages/datastore/experiment-store`. Biome Pack files are folders written by `packages/lib/worldgen-files` (or pointed at by the founder). Live Minecraft processes, world folders, and the local game-file cache are runtime artifacts of `packages/lib/minecraft-session`. Minecraft Lab keeps only session screens, navigation, and the current selection (experiment id, pack folder, seed, client or server).

This spec owns:

- the app workspace and `make -C apps/minecraft-lab run`
- Start Session for Experiment or pack-folder selection, seed, pack inspection, and **server** start
- Runtime Setup
- Session Status for a server session: queue, world path, ports, logs, Stop, crash
- session history pointers for Experiment sessions
- the agent CLI for check / inspect / start server / status / history / stop

This spec does not implement the Minecraft client window, Spectator, Reopen, or Fast Preview Lab handoff. Those belong to `02-client-spectator-reopen-handoff.md`. Navigation may name those later controls; they must not pretend to be finished.

## Terms used in this spec

- **Biome:** the whole place a player walks through: hills, colors, textures, 3D block geometry, surface, vegetation, and the terrain generation that produces that land.
- **Biome Idea:** a plain-language description of that whole place, such as “hills a bit steeper and closer than vanilla hills, grass on top.”
- **Biome Pack:** the Minecraft data pack that realizes a biome. A **data pack** is a folder of Minecraft data files the current Java Edition release can load without a custom mod.
- **Minecraft Session:** a local Minecraft world loaded with a Biome Pack. This spec starts a **server** session: a dedicated server with no game window that reports ports and a world path.
- **Experiment:** one saved idea, its pack snapshot, seeds, generated samples, notes, and session history pointers.
- **Minecraft Runtime Harness:** the local tools that find a matching **JDK**, download game files into a gitignored cache, start a client or dedicated server, or generate chunks with no client window. In this slice that behavior lives in `minecraft-session` and is shown to the founder by Minecraft Lab.
- **EULA:** Mojang’s Minecraft End User License Agreement. The runtime reports that it must be accepted before a session can start. Minecraft Lab never stores or redistributes game jars, assets, or extracted vanilla dumps.
- **Seed:** the value Minecraft uses to generate one world. The same pack and seed should produce the same land. On this app’s screens, CLI, and store calls, a seed is a **decimal string**, so every 64-bit Minecraft seed survives a local web app. A JavaScript number is not the contract.
- **Client / Server:** a **client** session opens the Minecraft window (spec `02-`). A **server** session runs a dedicated server with no game window and reports ports and a world path (this spec).

## Boundaries

Minecraft Lab prepares the local runtime, starts a server with a custom pack, and shows logs. It can open a saved Experiment. Neighboring products keep the jobs this app does not take:

- `apps/fast-preview-lab` invents Biome Ideas, writes packs, generates Block Volumes, draws Fast Preview, and sweeps seeds. Handoff of an Experiment id is spec `02-`. This app does not open Fast Preview.
- `packages/lib/worldgen-files` reads vanilla biomes as whole places and writes or explains a Biome Pack. Minecraft Lab reads a pack folder; it does not author biome files.
- `packages/lib/minecraft-session` starts and stops the Minecraft process, queues a new start while another session is shutting down, and owns world save. Minecraft Lab calls those operations and shows the result.
- `packages/datastore/experiment-store` keeps Experiments. Minecraft Lab lists and reads them, and records a session history pointer after a session. It does not keep a second experiment list.
- `packages/lib/chunk-sampler` generates Block Volumes with no client window. This spec does not make chunk-sampler a required consume.

**Selected product list stays Alternative B:** two apps, three lib packages, zero UI packages, one datastore package. This spec does not add another app, UI package, or Isolation Demo product.

**Isolation Demo:** apps do not get one. The package-local Isolation Demo for `packages/lib/minecraft-session` remains the factory floor for launching Minecraft alone. Do not add a second playground app or a `packages/ui/` viewer.

**This first slice leaves out:** Distant Horizons / LOD, underground fly-through as the main view, real block textures, a general modding SDK, Bedrock, Paper plugins, multi-loader support, and 3D Fast Preview inside Minecraft Lab.

## Launch and viewport

| Surface | What it is |
| --- | --- |
| App UI | Desktop browser pages: Start Session, Session Status, Runtime Setup |
| Agent CLI | Same operations as the screens, callable without a browser |
| Launch | Planning command `make -C apps/minecraft-lab run` |
| Agent start | Planning command `make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server` |

**Runtime:** local web server plus the dedicated server started by `minecraft-session`.

**Device / viewport:** desktop browser, minimum about 1280×800.

**Orientation:** landscape desktop. Phone layout is out of the first slice.

**Project shape:** app workspace at `apps/minecraft-lab`. Development-machine first. Not iOS-first.

Import `worldgen-files`, `minecraft-session`, and `experiment-store`. Do not copy their logic into this app. Do not keep a second session implementation for the CLI.

Default store path: the same gitignored local experiment store Fast Preview Lab writes (`<repository-root>/.local/experiment-store` unless the founder overrides it). Default game-file cache: `~/.cache/minecraft-projects/game-files` or `MINECRAFT_GAME_CACHE`. Keep Minecraft jars, vanilla dumps, and local caches out of git.

## Jobs this spec implements

1. **Check the runtime.**  
   Input: Minecraft version, cache path.  
   Output: ready, or a named missing JDK / missing game files / EULA needed.

2. **Load a subject to open.**  
   Input: Experiment id, or a pack folder.  
   Output: pack folder, idea text if an Experiment was loaded, and the seeds that Experiment already knows. If the Experiment id is missing, the app says so and does not invent a different pack.

3. **Inspect the pack before launch.**  
   Input: Minecraft version, pack folder, optional biome name.  
   Output: readable, loadable, complete-for-launch, biome names, missing references, and a named failure if inspection failed. Start stays off until inspection returns a completed loadable pack. Changing Experiment, pack folder, or Minecraft version re-runs inspection.

4. **Start a server Minecraft Session.**  
   Input: inspected pack folder, seed as a decimal string, server mode, optional world save path, Minecraft version, cache path, request id.  
   Output: session id, ports, world path. No game window.

5. **Stop.**  
   Input: session id.  
   Output: stopped session, saved world path, or a named report of what was not saved.

6. **Record that the session happened.**  
   Input: Experiment id, seed, session id, world path, outcome.  
   Output: a session history pointer kept by experiment-store. Pack-folder-only starts skip this write and do not invent an Experiment.

## Main operations

- `checkRuntime(minecraftVersion, cachePath)` asks `prepareRuntime` and returns ready, missing JDK, missing game files, or EULA needed. Producer readiness codes include `ready`, `missing-jdk`, `missing-jars` (game files missing), and `eula-needed`. Recheck inspects without downloading. Download is a labeled Runtime Setup write with `downloadMissingGameFiles: true`.
- `acceptLabEula(cachePath)` asks `acceptRuntimeEula` only after the founder confirms the EULA text, with `confirmed: true`. The app never accepts silently and never writes EULA acceptance itself.
- `listSavedExperiments(storePath, filter)` asks experiment-store `listExperiments` and returns Experiment rows newest first: id, idea text, saved time, seed-status summary. Latest saved Experiment is row 0. Empty list is success.
- `loadExperimentForSession(storePath, experimentId)` asks `getExperiment` and returns the idea, `packSnapshotPath`, known seeds as decimal strings, notes, and session history. A missing id returns a named failure (`experiment-not-found` or corrupt) and does not substitute another Experiment. `packSnapshotPath` is a launchable data-pack directory. Do not reconstruct a pack from file reads.
- `readPackForSession(minecraftVersion, packFolder, optionalBiomeName)` asks worldgen-files launch inspection. Phase 05 froze shared `inspectPack`; `inspectPackForLaunch` is a planning alias. `explainBiomePack` with an optional biome name remains a supporting explain path. `biomeName` may be omitted. Start keys on `completeForLaunch` / `loadable`. Return readable, loadable, complete-for-launch, biome names, missing references, `packContentHash` when present, and whether the pack can be started. Re-inspect the snapshot folder immediately before Start, even when the store recorded `loadable` at snapshot time.
- `readPackFileForSession(minecraftVersion, packFolder, relativePath)` asks `readPackFile` only after a named inspection or session load failure, so Session Status can show a short excerpt. Launch still uses the folder path. For a loaded Experiment, `getPackSnapshotFile` may read one snapshot file; launch still uses `packSnapshotPath`.
- `startLabSession(packFolder, seed, "server", worldSavePath, minecraftVersion, cachePath, requestId)` asks `startMinecraftSession` with the same inspected pack folder and the same version and cache Runtime Setup checked. Seed is a decimal string. The request is accepted even if a previous session is still stopping; the status shows queued. `requestId` keeps a retry of the same Start from queueing a second world. A new Start click uses a new `requestId`. After a crash, Start again is a new start with a new `requestId` and the same pack folder and seed.
- `readLabSession(sessionId)` asks `getMinecraftSession` and returns the current session state, world path, ports, last event, and log path. Omitting the id asks for the live or most recent session so Session Status can reattach after a lab UI restart. A live session survives the Minecraft Lab process exiting.
- `readLabSessionLogs(sessionId)` asks `getSessionLogs` and returns the log path and latest lines.
- `stopLabSession(sessionId)` asks `stopMinecraftSession` and returns stopped plus world path, or `stopped-without-save` and exactly what was not saved. Pack and seed stay selected.
- `recordSessionHistory(storePath, experimentId, sessionPointer, idempotencyKey)` asks `saveSessionPointer`. The app writes a pointer after world-ready, stop, `stopped-without-save`, and crash, when the session started from a loaded Experiment. Stable key shape: `minecraft-lab:<experimentId>:<sessionId>:<outcome>`. The pointer is kept or held and retried until kept. Show saved only after the store keeps it, or “retry still in progress.” The app does not keep the pointer only in memory. Pointer fields: `sessionId`, decimal-string `seed`, `packSnapshotId`, `packSnapshotPath`, `worldPath`, `mode`, `startedAt`, optional `stoppedAt`, `outcome`, optional `logPath`, optional `unsaved`. `logPath` is required on crash when the session named it. `unsaved` is required on `stopped-without-save`.
- `watchSavedExperiments(storePath)` subscribes to experiment-store saved / updated events so a pack just saved in Fast Preview Lab appears on Start Session. Events carry sequence numbers. A gap stays visible; recover with `listExperiments` plus `getExperiment` for the open id.
- `watchSessionEvents(sessionId)` subscribes to queued, starting, world-ready, stopping, crashed, and stopped. Recover a sequence gap with `getMinecraftSession`. Do not poll as a substitute for events.

`listVanillaBiomes` is a supporting biome-name read when inspection omitted names. `getVanillaGenerationSource` names vanilla launch token `vanilla:<minecraftVersion>` when the founder asks for a vanilla world with no overlay. The vanilla card cache is not a legal launch pack folder. Vanilla is never a silent default.

`updateNotes` is optional and only if the founder types a session note. `getStoreDiagnostics` and `listWriteHistory` belong on Runtime Setup secondary diagnostics. `getSessionDiagnostics` stays secondary.

This spec does not call `enterSpectator`, `openSpectator`, `writeBiomePack`, `readVanillaBiome`, `generateBlockVolume`, `previewBlockVolume`, `sweepSeeds`, `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, or `getBlockVolume`.

## Interface inventory

| Interface | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `checkRuntime` | Start Session, Runtime Setup, agent CLI | Minecraft version, cache path | ready / missing JDK / missing game files / EULA needed | reads local game-file cache through minecraft-session | names the missing piece; does not start a session |
| `acceptLabEula` | Runtime Setup | cache path, after founder confirmation | EULA accepted | writes EULA state through minecraft-session | missing or unwritable cache path is named |
| `listSavedExperiments` | Start Session, agent CLI | store path, filter | Experiment list, newest first | reads experiment-store | store unreadable: named path and reason; screen stays usable with pack-folder start |
| `loadExperimentForSession` | Start Session, agent CLI | store path, Experiment id | idea, pack snapshot path, seeds, notes, session history | reads experiment-store | missing or corrupt Experiment: named id; **does not invent a pack** |
| `readPackForSession` | Start Session, agent CLI | Minecraft version, pack folder, optional biome name | readable, loadable, complete-for-launch, biomes, missing references | reads the pack folder through worldgen-files | missing folder or unloadable pack: named path; Start stays disabled |
| `readPackFileForSession` | Session Status after a named load failure | Minecraft version, pack folder, relative path | file contents and role | reads one pack file through worldgen-files | missing file or path escape: named path |
| `startLabSession` | Start Session, agent CLI | inspected pack folder, decimal-string seed, server, world save path, version, cache path, request id | session id, ports, world path | minecraft-session world cache; no experiment rewrite | queued while another session stops; permanent failure names pack, seed, and log path |
| `readLabSession` | Session Status, agent CLI | session id, or omit to reattach | state, world path, ports, last event, log path | reads live session | unknown session id: named id |
| `readLabSessionLogs` | Session Status, agent CLI | session id | log path and latest lines | reads session log | unknown session id or missing log file: named path |
| `stopLabSession` | Session Status, agent CLI | session id | stopped, world path | world save through minecraft-session | save failure names what was not saved; pack and seed stay selected |
| `recordSessionHistory` | after world-ready, stop, or crash, for a loaded Experiment | store path, Experiment id, session pointer, idempotency key | stored pointer | writes experiment-store | save is held and retried until kept; permanent failure names Experiment id and pointer |
| `watchSavedExperiments` | Start Session | store path, subscription | saved / updated events with sequence numbers | reads experiment-store events | gap in sequence stays visible; list reloads |
| `watchSessionEvents` | Session Status, agent CLI | session id, subscription | queued, starting, world-ready, stopping, crashed, stopped | reads minecraft-session events | crash event includes log path; pack and seed are kept |

Producer operations this spec calls:

| Producer | Operation | How Minecraft Lab uses it |
| --- | --- | --- |
| minecraft-session | `prepareRuntime` | Runtime Setup and Start Session readiness |
| minecraft-session | `acceptRuntimeEula` | Runtime Setup, only after founder confirmation |
| minecraft-session | `startMinecraftSession` | Server Start, with version, cache path, decimal-string seed, and request id |
| minecraft-session | `stopMinecraftSession` | Stop |
| minecraft-session | `getMinecraftSession` | Session Status snapshot, reattach, and gap recovery |
| minecraft-session | `getSessionLogs` | Session Status log pane and Open logs |
| minecraft-session | `sessionEvents` | Session Status live state |
| experiment-store | `listExperiments` | Experiment picker, newest first |
| experiment-store | `getExperiment` | Load selected Experiment, including `packSnapshotPath` and seed table |
| experiment-store | `getPackSnapshotFile` | Inspect one snapshot file; launch still uses the folder |
| experiment-store | `watchExperiments` | New saves from Fast Preview Lab |
| experiment-store | `saveSessionPointer` | Required history write after an Experiment session |
| experiment-store | `listWriteHistory` | Runtime Setup secondary diagnostics |
| experiment-store | `updateNotes` | Optional, only if the founder types a session note |
| worldgen-files | `inspectPack` (planning alias `inspectPackForLaunch`) | Required pack readout before Start |
| worldgen-files | `listVanillaBiomes` | Supporting biome names on the pack readout when inspection omitted them |
| worldgen-files | `readPackFile` | Short excerpt after a named inspection or session load failure |
| worldgen-files | `getVanillaGenerationSource` | Vanilla launch token when the founder asks for vanilla with no overlay |

## Screens

First screen: **Start Session**.

### 1. Start Session

**Question this screen answers:** Which pack and seed should I open in Minecraft, and can this machine start that session?

**What appears:**

- The latest saved Experiment, already selected when one exists: idea text, Experiment id, pack snapshot path, known seeds as decimal strings.
- An Experiment list from the real store, newest first. Filter is idea-text substring.
- A pack-folder path the founder can type or paste when opening a pack that is not in an Experiment.
- Seed as a decimal string. Default: a finished seed the founder already saw, else a declared seed, else the last session pointer’s seed, else the typed default `42`, which the founder can change.
- Client / Server. This spec implements **server** start. Choosing Client keeps Start off and names that the client window is the next numbered spec, until `02-client-spectator-reopen-handoff.md` is built.
- World save, Minecraft version, and cache path.
- A Runtime badge: ready, missing JDK, missing game files, or EULA needed.
- A pack readout after inspection: idea or biome names, pack folder, readable / loadable / complete-for-launch, missing references, `packContentHash` when present, and the named failure if inspection failed.
- Data-mode label: **REAL EXPERIMENTS** / **REAL PACK** / **REAL SESSION**. This screen has no sample-pack default.

**Main controls:**

- Experiment picker and filter
- Pack folder
- Seed
- Client / Server
- World save
- Minecraft version and cache path
- Start
- Open Runtime Setup when the badge is not ready

**After the main action (Start):** the app queues the session, moves to Session Status, and shows queued or starting. If an Experiment id was requested and cannot be loaded, Start stays off and the screen names that id. Start also stays off until pack inspection returns a completed loadable pack and the runtime is ready. The founder never starts yesterday’s pack under today’s folder path: changing Experiment, pack folder, or Minecraft version re-runs inspection. On Start, pass the same inspected pack folder, decimal-string seed, server mode, optional world save path, Minecraft version, and cache path. The app does not rewrite the pack. The session package never looks up an Experiment id.

**Data mode:** real read-only for Experiments and pack folders; real session start when Start is pressed.

If the Experiment store is empty, Start Session says there is no saved Experiment and asks for a pack folder. It does not load a vanilla fixture behind the founder’s back.

### 2. Session Status

**Question this screen answers:** Is the world ready, and where is the saved world and log?

**What appears:**

- Session state: queued, starting, world-ready, stopping, stopped, `stopped-without-save`, or crashed. Spectator state belongs to spec `02-`.
- World path, ports, pack folder, seed as a decimal string, server mode.
- Latest log lines and the log path.
- If crashed: the log path, with pack and seed still shown.
- If stop could not save: exactly what was not saved.
- Session history pointer status for an Experiment session: saved, or retry still in progress.
- Data-mode label: **LIVE SESSION**.

**Main controls:**

- Stop
- Open logs
- Back to Start Session

Spectator and Reopen belong to spec `02-`. Until that spec is built, those controls stay off and name the later spec.

**After Stop:** the server ends, the world path remains. If the session started from a loaded Experiment, Session Status records a session history pointer for the outcome.

**Data mode:** live session state; stop is a real world save.

Subscribe to `sessionEvents`. Recover a sequence gap with `getMinecraftSession`. After a lab UI restart, reattach with `getMinecraftSession` omitting the id, then resubscribe.

### 3. Runtime Setup

**Question this screen answers:** Can this machine start Minecraft, and if not, what is missing?

**What appears:**

- JDK path and whether it matches the targeted Minecraft release.
- Game-file cache path and whether the jars for that version are present.
- EULA status.
- Cache location note: files stay local and gitignored.
- Secondary diagnostics: last `prepareRuntime` result, timings, session log paths, store write history, last store or inspection errors.
- Data-mode label: **REAL MACHINE**. Missing items are labeled missing, never shown as a fixture success.

**Main controls:**

- Minecraft version
- Cache path
- Recheck runtime
- Accept EULA after the founder confirms the text, through `acceptRuntimeEula`
- Download missing game files, only through the `minecraft-session` `prepareRuntime` path, labeled as a real write to the gitignored cache
- Back to Start Session

**After the main action (Recheck runtime):** the badge updates to ready or names the remaining missing piece. Start Session uses that same result.

**Data mode:** real read-only inspection of the machine; setup actions that download jars or write EULA acceptance are real writes to the local cache, labeled as such.

## Data modes

| Screen | Mode | Safe default | How real data is marked |
| --- | --- | --- | --- |
| Start Session | real read-only until Start; then real session | latest real Experiment if one exists; otherwise empty pickers, never a silent fixture pack | banner **REAL EXPERIMENTS** / **REAL PACK** |
| Session Status | live real session | no session until Start | banner **LIVE SESSION** |
| Runtime Setup | real read-only machine check; setup writes labeled | recheck the real cache | banner **REAL MACHINE**; missing stays missing |

## Agent-callable path

An AI helper is a user of this app. The helper must be able to:

- check the runtime
- list and load an Experiment
- inspect the pack folder and refuse an unloadable pack
- start a **server** session without a browser
- read session state, world path, and log path
- record session history for a loaded Experiment
- stop and retry

Planning command: `make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server`.

The agent path calls the same operations as the screens. It does not keep a second session implementation. Spectator flight stays a human check in spec `02-`. A screenshot of the live world is optional later work.

## Events and telemetry

**External events** another product or the agent path can rely on:

- From minecraft-session, shown by Minecraft Lab: `queued`, `starting`, `world-ready`, `stopping`, `crashed`, `stopped`.
- From experiment-store: Experiment `saved` / `updated`, plus seed, volume, notes, and `session-pointer-saved` events, with sequence numbers.
- From Minecraft Lab to a watching helper: `session-queued`.

A crashed event includes the log path. Sequence gaps stay visible.

**Internal telemetry**, kept on Runtime Setup and the Session Status log pane, not on the first glance of Start Session:

- JDK path, cache path, pack folder, seed, world save path
- launch command and ports
- session log path
- prepareRuntime and start timings
- last permanent or transient error class

Telemetry explains what the app did. It does not replace world path or session state.

## Failure and durability

Customer-first rules this app must keep, by calling packages that already own them and by never weakening them in the UI:

- A Start request is accepted and queued if another session is shutting down. The app owns showing that queue; minecraft-session owns the process queue.
- A crash is reported with the log path. Pack and seed stay selected.
- Stop waits for world save, or names exactly what was not saved. The world folder stays on disk either way.
- A session history pointer for a loaded Experiment is saved or held and retried until saved. Permanent failure names the Experiment id and the pointer that failed. Pack-folder-only starts skip the store write.
- Background list refresh never blocks Start or Stop.
- Transient failures (cache busy, process still stopping) retry with backoff bounded by time. Permanent failures name pack, seed, Experiment id, or path.
- If Minecraft Lab cannot find the Experiment, it says so.
- First world-ready may take several minutes and is not treated as failure.
- Minecraft Lab does not ask producer packages to drop a request, retry only once, or require the caller to serialize starts.

Forbidden UI contracts: “click Start again”, “only one start at a time, caller must wait”, “drop the session and show an error”, “no queue”.

If `cancelQueuedSession` exists, it may cancel only a start that is still queued. After starting, use Stop. If cancel does not exist, a queued Start stays queued and runs; the app will not kill processes to invent cancel.

## AI-assisted judgment

Minecraft Lab does not propose Biome Packs. On Minecraft Lab, judgment is the real game:

- The pack either loads or Session Status shows the load failure and log path.
- The app never silently swaps in a different pack when load fails.

## Out of scope for this spec

- Client window
- Spectator
- Reopen
- Fast Preview Lab handoff by Experiment id
- Isolation Demo
- Biome authoring, Fast Preview drawing, a second experiment list, silent pack substitution, hidden fixture packs, founder-side serialization, redistributing game files, phone/iOS launch

## Acceptance criteria

1. `make -C apps/minecraft-lab run` opens Start Session on a desktop browser at about 1280×800.
2. With a saved Experiment in the store, that Experiment is already selected. Latest is newest-first `listExperiments` row 0, then `getExperiment`.
3. With an empty store, Start Session asks for a pack folder and shows no fixture pack as if it were saved work.
4. Runtime Setup names missing JDK, missing game files, or EULA when those are actually missing, and Start stays off. Recheck does not download. Download writes only the gitignored cache.
5. Start stays off until pack inspection returns a completed loadable pack. An unloadable pack names the folder and missing ids. Inspection runs with biome name omitted.
6. Changing Experiment, pack folder, or Minecraft version re-runs inspection. Start never uses a stale pack readout.
7. Server start with a real custom pack and decimal-string seed shows ports and world path and opens no game window. A seed larger than `Number.MAX_SAFE_INTEGER` survives the screen, CLI, snapshot, and stop.
8. A start clicked while Stop is saving shows queued, then starts. The founder is never told to click Start again.
9. Stop saves the world, or names exactly what was not saved. Pack and seed stay selected after a crash, and the log path is named.
10. Agent CLI can inspect a pack, start a server session, print world path and log path, record session history, and stop, with no browser, using the same operations as the screens.
11. After a successful Experiment session, experiment-store shows a session history pointer, or a named retry still in progress — never a silent drop. A pack-folder-only start writes no invented Experiment.
12. No game jar or vanilla dump is written into git.
13. Runtime Setup EULA acceptance happens only after explicit confirmation.
14. REAL / LIVE banners appear on Start Session, Session Status, and Runtime Setup.
15. Session Status reattaches to a live session after a lab UI restart when the producer keeps that session alive.
16. There is no Isolation Demo for this app.
17. The app imports `worldgen-files`, `minecraft-session`, and `experiment-store` and does not copy their logic.
18. `apps/minecraft-lab/README.md` launch commands and interface section match the built server-session app.

## Validation

Validate against the real producer packages and a real local runtime when game files are present; otherwise Runtime Setup must name what is missing. Isolated fakes are not enough to prove queue-during-stop, pointer durability, or missing-runtime behavior across package boundaries.

Concurrency proof for this spec: overlapping Start while Stop is saving; Experiment list refresh during Start and Stop; pointer write held and retried until kept.

## Resolution

Built and validated on 2026-12-20.

Minecraft Lab now launches with `make -C apps/minecraft-lab run` on Start Session. The app imports `worldgen-files`, `minecraft-session`, and `experiment-store`. Start Session lists real Experiments newest first, selects the latest saved Experiment, inspects the pack with biome name omitted, and keeps Start off until the runtime is ready and the pack is a completed loadable folder. Runtime Setup names missing JDK, missing game files, or EULA; Recheck does not download; EULA acceptance requires confirmation. Server start accepts a decimal-string seed, including `9223372036854775807`, shows ports and world path, and opens no game window. A Start clicked while Stop is saving is queued. Stop saves the world or names what was not saved. Experiment sessions write session history pointers through a durable outbox with key `minecraft-lab:<experimentId>:<sessionId>:<outcome>`; pack-folder-only starts write no Experiment. The agent CLI uses the same operations. Session Status reattaches after a lab UI restart. Client, Spectator, Reopen, and Fast Preview Lab handoff remain spec `02-`.

Validation: `make -C apps/minecraft-lab test` passed 16 tests against the real producer packages and a real local server runtime, including queue-during-stop, pointer retry, crash log path, CLI start/stop, and UI reattach.
