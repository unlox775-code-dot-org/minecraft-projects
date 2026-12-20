Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: apps/minecraft-lab

# Minecraft Lab

This is the product spec for `apps/minecraft-lab`. Phase 03 wrote the first
complete plan. Phase 05 updated it to the founder producer response in
`apps/minecraft-lab/customers/founder.md`. It stays `Spec Status: unresolved`
until Phase 06 builds and validates the app.

Read with: `docs/FOUNDER-vision.md`, `docs/SLICE-UP-plan.md` (Alternative B),
`apps/minecraft-lab/README.md`, and `apps/minecraft-lab/customers/founder.md`.

## Kind, path, and durable data

This product lives at **`apps/minecraft-lab`**. It is a runnable **app**.

Apps are the founder-facing workplaces. UI packages own reusable screens. Lib
packages own behavior. Datastore packages own durable data.

**This app owns none of the durable production data.** Saved Biome Ideas, pack
snapshots, seeds, Block Volume records, notes, and session history pointers
live in `packages/datastore/experiment-store`. Biome Pack files are folders
written by `packages/lib/worldgen-files` (or pointed at by the founder). Live
Minecraft processes, world folders, and the local game-file cache are runtime
artifacts of `packages/lib/minecraft-session`. Minecraft Lab keeps only
session screens, navigation, and the current selection (experiment id, pack
folder, seed, client or server).

## Terms used in this spec

Define each term once. Later sections use the short name.

- **Biome:** the whole place a player walks through: hills, colors, textures,
  3D block geometry, surface, vegetation, and the terrain generation that
  produces that land.
- **Biome Idea:** a plain-language description of that whole place, such as
  “hills a bit steeper and closer than vanilla hills, grass on top.”
- **Biome Pack:** the Minecraft data pack that realizes a biome. A **data
  pack** is a folder of Minecraft data files the current Java Edition release
  can load without a custom mod.
- **Block Volume:** a 3D box of generated blocks for one pack, one seed, and
  one region.
- **Fast Preview:** looking at a Block Volume without opening the Minecraft
  client. That work lives in `apps/fast-preview-lab`.
- **Minecraft Session:** a local Minecraft world loaded with a Biome Pack,
  ready for spectator flight. **Spectator** is the Minecraft game mode that
  lets the player fly through the world with no collision.
- **Experiment:** one saved idea, its pack snapshot, seeds, generated samples,
  notes, and session history pointers.
- **Minecraft Runtime Harness:** the local tools that find a matching **JDK**
  (the Java runtime Minecraft needs), download game files into a gitignored
  cache, start a client or dedicated server, or generate chunks with no client
  window. In this slice that behavior lives in `minecraft-session` and is
  shown to the founder by Minecraft Lab.
- **EULA:** Mojang’s Minecraft End User License Agreement. The runtime reports
  that it must be accepted before a session can start. Minecraft Lab never
  stores or redistributes game jars, assets, or extracted vanilla dumps.
- **Seed:** the value Minecraft uses to generate one world. The same pack and
  seed should produce the same land. On this app’s screens, CLI, and store
  calls, a seed is a **decimal string**, so every 64-bit Minecraft seed
  survives a local web app. A JavaScript number is not the contract.
- **Client / Server:** a **client** session opens the Minecraft window. A
  **server** session runs a dedicated server with no game window and reports
  ports and a world path.

## Product goals

Minecraft Lab is the truth-check workplace. The founder sits down here when a
pack is ready to open in the real game.

The first useful version lets the founder:

1. Open Minecraft Lab and land on **Start Session**, with the latest saved
   Experiment already selected when one exists.
2. Pick a saved Experiment or a pack folder, pick a seed, inspect that the
   pack is loadable, and start a client or a server.
3. Watch **Session Status** until the world is ready, then enter spectator and
   fly through that custom world.
4. Stop the session with the world saved, reopen the same world, and read the
   session log.
5. See on **Runtime Setup** whether this machine can start Minecraft, and what
   is missing: JDK, game files, or EULA.
6. Do the same start / inspect / stop loop as an AI helper, without a browser,
   using the same operations the screens call.

Speed of invention stays in Fast Preview Lab. Minecraft Lab is how the founder
confirms a custom world by flying through it.

## Boundaries

Minecraft Lab prepares the local runtime, starts a client or server with a
custom pack, shows logs, and helps enter spectator. It can open a saved
Experiment. Neighboring products keep the jobs this app does not take:

- `apps/fast-preview-lab` invents Biome Ideas, writes packs, generates Block
  Volumes, draws Fast Preview, and sweeps seeds. It can hand an Experiment id
  to Minecraft Lab. It does not open the Minecraft client.
- `packages/lib/worldgen-files` reads vanilla biomes as whole places and writes
  or explains a Biome Pack. Minecraft Lab reads a pack folder; it does not
  author biome files.
- `packages/lib/minecraft-session` starts and stops the Minecraft process,
  queues a new start while another session is shutting down, and owns world
  save. Minecraft Lab calls those operations and shows the result.
- `packages/datastore/experiment-store` keeps Experiments. Minecraft Lab lists
  and reads them, and records a session history pointer after a session. It
  does not keep a second experiment list.
- `packages/lib/chunk-sampler` generates Block Volumes with no client window.
  Minecraft Lab’s main path opens the game and lets Minecraft generate. This
  spec does not make chunk-sampler a required consume.

**Selected product list stays Alternative B:** two apps, three lib packages,
zero UI packages, one datastore package. This spec does not add another app,
UI package, or Isolation Demo product.

**Isolation Demo:** apps do not get one. The package-local Isolation Demo for
`packages/lib/minecraft-session` remains the factory floor for launching
Minecraft alone, without Minecraft Lab. Minecraft Lab is already the runnable
product for the founder.

**This first slice leaves out:** Distant Horizons / LOD, underground
fly-through as the main view, real block textures, a general modding SDK,
Bedrock, Paper plugins, multi-loader support, and 3D Fast Preview inside
Minecraft Lab.

## Library or UI surface

Minecraft Lab is a **local web app** on the development machine, plus the
Minecraft window that a client session opens.

| Surface | What it is |
| --- | --- |
| App UI | Desktop browser pages: Start Session, Session Status, Runtime Setup |
| Minecraft window | Client-session output. Human fly-through lives here |
| Agent CLI | Same operations as the screens, callable without a browser |
| Launch | Planning command `make -C apps/minecraft-lab run` |
| Agent start | Planning command `make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server` |

**Runtime:** local web server plus the Minecraft client or dedicated server
started by `minecraft-session`.

**Device / viewport:** desktop browser, minimum about 1280×800. The Minecraft
window uses the machine’s normal game window.

**Orientation:** landscape desktop. Phone layout is out of the first slice.

**Project shape:** app workspace at `apps/minecraft-lab`. This project is
development-machine first. It is not iOS-first; there is no iPhone app, SwiftUI
example, or Xcode target.

**iOS note:** not applicable. The first runner is the local web app and
Minecraft window above.

## Jobs, in order

1. **Check the runtime.**  
   Input: Minecraft version, cache path.  
   Output: ready, or a named missing JDK / missing game files / EULA needed.

2. **Load a subject to open.**  
   Input: Experiment id, or a pack folder.  
   Output: pack folder, idea text if an Experiment was loaded, and the seeds
   that Experiment already knows. If the Experiment id is missing, the app
   says so and does not invent a different pack.

3. **Inspect the pack before launch.**  
   Input: Minecraft version, pack folder, optional biome name.  
   Output: readable, loadable, complete-for-launch, biome names, missing
   references, and a named failure if inspection failed. Start stays off
   until inspection returns a completed loadable pack. Changing Experiment,
   pack folder, or Minecraft version re-runs inspection.

4. **Start a Minecraft Session.**  
   Input: inspected pack folder, seed as a decimal string, client or server,
   optional world save path, Minecraft version, cache path.  
   Output: session id, ports, world path. A client session also opens the
   Minecraft window on that world.

5. **Enter spectator.**  
   Input: session id of a ready client session.  
   Output: the player in spectator at a useful viewpoint above the generated
   land. Spectator is a button. The app does not enter spectator
   automatically.

6. **Stop and reopen.**  
   Input: session id.  
   Output: stopped session, saved world path, or a named report of what was
   not saved. Reopen re-inspects the same pack folder, then starts the same
   pack, seed, mode, and world path again.

7. **Record that the session happened.**  
   Input: Experiment id, seed, session id, world path, outcome.  
   Output: a session history pointer kept by experiment-store. Pack-folder-only
   starts skip this write and do not invent an Experiment.

## Main operations

Planning names, not frozen APIs. Each line is input → action → output.

- `checkRuntime(minecraftVersion, cachePath)` asks `prepareRuntime` and returns
  ready, missing JDK, missing game files, or EULA needed.
- `acceptLabEula(cachePath)` asks `acceptRuntimeEula` only after the founder
  confirms the EULA text. The app never accepts silently.
- `listSavedExperiments(storePath, filter)` asks experiment-store
  `listExperiments` and returns Experiment rows newest first: id, idea text,
  saved time, seed-status summary.
- `loadExperimentForSession(storePath, experimentId)` asks `getExperiment` and
  returns the idea, `packSnapshotPath`, known seeds as decimal strings, notes,
  and session history. A missing id returns a named failure and does not
  substitute another Experiment.
- `readPackForSession(minecraftVersion, packFolder, optionalBiomeName)` asks
  worldgen-files launch inspection (`inspectPackForLaunch`, or
  `explainBiomePack` with an optional biome name) and returns readable,
  loadable, complete-for-launch, biome names, missing references, and whether
  the pack can be started. `biomeName` may be omitted.
- `readPackFileForSession(minecraftVersion, packFolder, relativePath)` asks
  `readPackFile` only after a named inspection or session load failure, so
  Session Status can show a short excerpt. Launch still uses the folder path.
- `startLabSession(packFolder, seed, clientOrServer, worldSavePath,
  minecraftVersion, cachePath, requestId)` asks `startMinecraftSession` with
  the same inspected pack folder and the same version and cache Runtime Setup
  checked. Seed is a decimal string. The request is accepted even if a
  previous session is still stopping; the status shows queued. `requestId`
  keeps a retry of the same Start from queueing a second world.
- `readLabSession(sessionId)` asks `getMinecraftSession` and returns the
  current session state, world path, ports, last event, and log path. Omitting
  the id asks for the live or most recent session so Session Status can
  reattach after a lab UI restart, if the producer keeps that session alive.
- `readLabSessionLogs(sessionId)` asks `getSessionLogs` and returns the log
  path and latest lines.
- `enterSpectator(sessionId)` asks `openSpectator` and returns spectator-ready,
  or a named reason it cannot (server session, world not ready, crash).
- `stopLabSession(sessionId)` asks `stopMinecraftSession` and returns stopped
  plus world path, or `stopped-without-save` and exactly what was not saved.
- `recordSessionHistory(storePath, experimentId, sessionPointer,
  idempotencyKey)` asks `saveSessionPointer`. The app writes a pointer after
  world-ready, spectator, stop, `stopped-without-save`, and crash, when the
  session started from a loaded Experiment. The pointer is kept or held and
  retried until kept. The app does not keep the pointer only in memory.
- `watchSavedExperiments(storePath)` subscribes to experiment-store saved /
  updated events so a pack just saved in Fast Preview Lab appears on Start
  Session.
- `watchSessionEvents(sessionId)` subscribes to queued, starting, world-ready,
  spectator-ready, stopping, crashed, and stopped.

## Interface inventory

Callable interfaces the founder UI and an AI helper both use.

| Interface | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `checkRuntime` | Start Session, Runtime Setup, agent CLI | Minecraft version, cache path | ready / missing JDK / missing game files / EULA needed | reads local game-file cache through minecraft-session | names the missing piece; does not start a session |
| `acceptLabEula` | Runtime Setup | cache path, after founder confirmation | EULA accepted | writes EULA state through minecraft-session | missing or unwritable cache path is named |
| `listSavedExperiments` | Start Session, agent CLI | store path, filter | Experiment list, newest first | reads experiment-store | store unreadable: named path and reason; screen stays usable with pack-folder start |
| `loadExperimentForSession` | Start Session, handoff, agent CLI | store path, Experiment id | idea, pack snapshot path, seeds, notes, session history | reads experiment-store | missing or corrupt Experiment: named id; **does not invent a pack** |
| `readPackForSession` | Start Session, Reopen, agent CLI | Minecraft version, pack folder, optional biome name | readable, loadable, complete-for-launch, biomes, missing references | reads the pack folder through worldgen-files | missing folder or unloadable pack: named path; Start stays disabled |
| `readPackFileForSession` | Session Status after a named load failure | Minecraft version, pack folder, relative path | file contents and role | reads one pack file through worldgen-files | missing file or path escape: named path |
| `startLabSession` | Start Session, agent CLI | inspected pack folder, decimal-string seed, client or server, world save path, version, cache path, request id | session id, ports, world path; client window if client | minecraft-session world cache; no experiment rewrite | queued while another session stops; permanent failure names pack, seed, and log path |
| `readLabSession` | Session Status, agent CLI | session id, or omit to reattach | state, world path, ports, last event, log path | reads live session | unknown session id: named id |
| `readLabSessionLogs` | Session Status, agent CLI | session id | log path and latest lines | reads session log | unknown session id or missing log file: named path |
| `enterSpectator` | Session Status | session id | player in spectator | changes live client session | disabled until world-ready; server session returns “no client window” |
| `stopLabSession` | Session Status, agent CLI | session id | stopped, world path | world save through minecraft-session | save failure names what was not saved; pack and seed stay selected |
| `recordSessionHistory` | after world-ready, spectator, stop, or crash, for a loaded Experiment | store path, Experiment id, session pointer, idempotency key | stored pointer | writes experiment-store | save is held and retried until kept; permanent failure names Experiment id and pointer |
| `watchSavedExperiments` | Start Session | store path, subscription | saved / updated events with sequence numbers | reads experiment-store events | gap in sequence stays visible; list reloads |
| `watchSessionEvents` | Session Status, agent CLI | session id, subscription | queued, starting, world-ready, spectator-ready, stopping, crashed, stopped | reads minecraft-session events | crash event includes log path; pack and seed are kept |

Producer operations this app calls, as currently named in the slice-up:

| Producer | Operation | How Minecraft Lab uses it |
| --- | --- | --- |
| minecraft-session | `prepareRuntime` | Runtime Setup and Start Session readiness |
| minecraft-session | `acceptRuntimeEula` | Runtime Setup, only after founder confirmation |
| minecraft-session | `startMinecraftSession` | Start, with version, cache path, decimal-string seed, and request id |
| minecraft-session | `openSpectator` | Spectator button after a world-ready client session |
| minecraft-session | `stopMinecraftSession` | Stop |
| minecraft-session | `getMinecraftSession` | Session Status snapshot and gap recovery |
| minecraft-session | `getSessionLogs` | Session Status log pane and Open logs |
| minecraft-session | `sessionEvents` | Session Status live state |
| experiment-store | `listExperiments` | Experiment picker, newest first |
| experiment-store | `getExperiment` | Load selected or handed-off Experiment, including `packSnapshotPath` |
| experiment-store | `getPackSnapshotFile` | Inspect one snapshot file; launch still uses the folder |
| experiment-store | `watchExperiments` | New saves from Fast Preview Lab |
| experiment-store | `saveSessionPointer` | Required history write after an Experiment session |
| experiment-store | `listWriteHistory` | Runtime Setup secondary diagnostics |
| experiment-store | `updateNotes` | Optional, only if the founder types a session note |
| worldgen-files | launch inspection (`inspectPackForLaunch` or `explainBiomePack` with optional biome name) | Required pack readout before Start and Reopen |
| worldgen-files | `listVanillaBiomes` | Supporting biome names on the pack readout when inspection omitted them |
| worldgen-files | `readPackFile` | Short excerpt after a named inspection or session load failure |

Minecraft Lab does not call `writeBiomePack`, `readVanillaBiome`,
`generateBlockVolume`, `previewBlockVolume`, `sweepSeeds`, `saveExperiment`,
`saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, or `getBlockVolume` on
the first required path. `captureSessionView` is optional later agent work.

## Screens

First screen: **Start Session**.

### 1. Start Session

**Question this screen answers:** Which pack and seed should I open in
Minecraft, and can this machine start that session?

**What appears:**

- The latest saved Experiment, already selected when one exists and no handoff
  id was given: idea text, Experiment id, pack snapshot path, known seeds as
  decimal strings.
- An Experiment list from the real store, newest first.
- A pack-folder path the founder can type or paste when opening a pack that is
  not in an Experiment.
- Seed as a decimal string, Client / Server, World save, Minecraft version,
  and cache path.
- A Runtime badge: ready, missing JDK, missing game files, or EULA needed.
- A pack readout after inspection: idea or biome names, pack folder,
  readable / loadable / complete-for-launch, missing references, and the named
  failure if inspection failed.
- Data-mode label: **REAL EXPERIMENTS** / **REAL PACK** / **REAL SESSION**.
  This screen has no sample-pack default.

**Main controls:**

- Experiment picker and filter
- Pack folder
- Seed
- Client / Server
- World save
- Minecraft version and cache path
- Start
- Open Runtime Setup when the badge is not ready

**After the main action (Start):** the app queues the session, moves to
Session Status, and shows queued or starting. If an Experiment id was
requested and cannot be loaded, Start stays off and the screen names that id.
Start also stays off until pack inspection returns a completed loadable pack
and the runtime is ready. The founder never starts yesterday’s pack under
today’s folder path: changing Experiment, pack folder, or Minecraft version
re-runs inspection.

**Data mode:** real read-only for Experiments and pack folders; real session
start when Start is pressed.

### 2. Session Status

**Question this screen answers:** Is the world ready, can I fly in spectator,
and where is the saved world and log?

**What appears:**

- Session state: queued, starting, world-ready, spectator, stopping, stopped,
  `stopped-without-save`, or crashed.
- World path, ports, pack folder, seed as a decimal string, client or server.
- Latest log lines and the log path.
- If crashed: the log path, with pack and seed still shown.
- If stop could not save: exactly what was not saved.
- Data-mode label: **LIVE SESSION**.

**Main controls:**

- Spectator (enabled only for a world-ready client session)
- Stop
- Reopen (same pack, seed, and world path)
- Open logs
- Back to Start Session

**After the main action (Spectator):** the Minecraft window puts the player in
spectator above the generated land. After Stop: the window or server ends, the
world path remains, and Reopen is available. Reopen re-inspects the same pack
folder first. If that folder is gone or no longer loadable, Reopen stays off
and names the folder. If the session started from a loaded Experiment, Session
Status also records a session history pointer for the outcome.

**Data mode:** live session state; stop is a real world save.

### 3. Runtime Setup

**Question this screen answers:** Can this machine start Minecraft, and if
not, what is missing?

**What appears:**

- JDK path and whether it matches the targeted Minecraft release.
- Game-file cache path and whether the jars for that version are present.
- EULA status.
- Cache location note: files stay local and gitignored.
- Secondary diagnostics: last prepareRuntime result, timings, session log
  paths.
- Data-mode label: **REAL MACHINE**. Missing items are labeled missing, never
  shown as a fixture success.

**Main controls:**

- Minecraft version
- Cache path
- Recheck runtime
- Accept EULA after the founder confirms the text, through
  `acceptRuntimeEula`
- Download missing game files, only through the `minecraft-session`
  `prepareRuntime` path, labeled as a real write to the gitignored cache
- Back to Start Session

**After the main action (Recheck runtime):** the badge updates to ready or
names the remaining missing piece. Start Session uses that same result.

**Data mode:** real read-only inspection of the machine; setup actions that
download jars or write EULA acceptance are real writes to the local cache,
labeled as such.

## Isolation Demo

Minecraft Lab is an app. **It has no Isolation Demo screens or tabs.**

The founder operates Minecraft Lab itself. A developer who wants to start
Minecraft with a pack and no Minecraft Lab UI uses
`packages/lib/minecraft-session` Isolation Demo:

- Runtime: status page plus Minecraft window
- Launch planning command: `make -C packages/lib/minecraft-session demo`
- That demo is owned by the minecraft-session package, not by this app

Do not add a second playground app or a `packages/ui/` viewer for this
product.

## Data modes

| Screen | Mode | Safe default | How real data is marked |
| --- | --- | --- | --- |
| Start Session | real read-only until Start; then real session | latest real Experiment if one exists; otherwise empty pickers, never a silent fixture pack | banner **REAL EXPERIMENTS** / **REAL PACK** |
| Session Status | live real session | no session until Start | banner **LIVE SESSION** |
| Runtime Setup | real read-only machine check; setup writes labeled | recheck the real cache | banner **REAL MACHINE**; missing stays missing |

If the Experiment store is empty, Start Session says there is no saved
Experiment and asks for a pack folder. It does not load a vanilla fixture
behind the founder’s back.

Handoff with `experimentId=<id>` loads that id immediately. A missing id is
named. The app does not fall back to the latest Experiment or to a fixture
pack.

## Agent-callable path

An AI helper is a user of this app. The helper must be able to:

- check the runtime
- list and load an Experiment
- inspect the pack folder and refuse an unloadable pack
- start a **server** session without a browser
- read session state, world path, and log path
- record session history for a loaded Experiment
- stop and retry

The Minecraft window and spectator flight stay a human check. Session state,
logs, and world path are the agent-readable companion. A screenshot of the
live world is optional later work if an agent must see the land without the
window.

The agent path calls the same operations as the screens. It does not keep a
second session implementation.

## Handoff from Fast Preview Lab

When Fast Preview Lab’s “Open in Minecraft Lab” action runs, Minecraft Lab
opens Start Session with that Experiment id.

1. `loadExperimentForSession` reads the same store Fast Preview Lab wrote.
2. The pack snapshot path and a seed from that Experiment fill the pickers.
   If Fast Preview Lab also handed a seed, that seed fills the picker.
3. The app inspects `packSnapshotPath` before Start is enabled.
4. If the id is missing, Start Session says the Experiment was not found and
   does not substitute another pack, the latest Experiment, or a fixture.
5. Both windows match because both read experiment-store.

Handoff planning shape: open Minecraft Lab with `experimentId=<id>` and an
optional `seed=<decimal string>` (query or CLI argument). Exact URL is an
implementation detail; the id is the contract.

## Events and telemetry

**External events** another product or the agent path can rely on:

- From minecraft-session, shown by Minecraft Lab: `queued`, `starting`,
  `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`.
- From experiment-store: Experiment `saved` / `updated`, plus seed, volume,
  notes, and `session-pointer-saved` events, with sequence numbers.
- From Minecraft Lab to a watching helper: `session-queued`, `spectator-ready`,
  `handoff-loaded`, `handoff-missing`.

A crashed event includes the log path. A missing Experiment handoff names the
id. Sequence gaps stay visible.

**Internal telemetry**, kept on Runtime Setup and the Session Status log pane,
not on the first glance of Start Session:

- JDK path, cache path, pack folder, seed, world save path
- launch command and ports
- session log path
- prepareRuntime and start timings
- last permanent or transient error class

Telemetry explains what the app did. It does not replace world path, session
state, or the Minecraft window.

## Customer assumptions

**Founder (primary customer):**

- Sits at a development machine with a display for the Minecraft window.
- Already has, or will install, a matching JDK.
- Accepts that game files are downloaded locally and never committed.
- Uses Fast Preview Lab for invention and Minecraft Lab for the fly-through.
- May hand over from Fast Preview Lab with an Experiment id.
- Wants the latest saved Experiment ready on first open.

**AI helper:**

- Calls the agent CLI or the same functions.
- Needs named failures: missing Experiment, unreadable pack, runtime not
  ready, crash log path, unsaved world.
- Does not need the 3D Fast Preview canvas.

**Packages this app trusts:**

- experiment-store returns the Experiment Fast Preview Lab saved, including a
  launchable `packSnapshotPath`, or a named miss. Newest-first
  `listExperiments` makes “latest” row 0 when the founder did not hand off an
  id. `saveSessionPointer` keeps history durable.
- minecraft-session owns concurrency, world save, and crash logs, and uses the
  same version and cache Runtime Setup checked.
- worldgen-files can say whether a pack folder is readable, loadable, and
  complete for launch, including when biome name is omitted.

Phase 04 wrote Minecraft Lab’s requests to those producers. Producer Phase 05
responses may still freeze exact exported names. This app calls the public
library functions those producers publish, and maps their named failures onto
founder copy. Founder behavior in `customers/founder.md` does not change if a
planning name is renamed.

Minecraft Lab does not ask those packages to drop a request, retry only once,
or require the caller to serialize starts.

## Failure and durability

Customer-first rules this app must keep, by calling packages that already own
them and by never weakening them in the UI:

- A Start request is accepted and queued if another session is shutting down.
  The app owns showing that queue; minecraft-session owns the process queue.
- A crash is reported with the log path. Pack and seed stay selected.
- Stop waits for world save, or names exactly what was not saved.
- A session history pointer for a loaded Experiment is saved or held and
  retried until saved. Permanent failure names the Experiment id and the
  pointer that failed. Pack-folder-only starts skip the store write.
- Background list refresh never blocks Start, Stop, or Spectator.
- Transient failures (cache busy, process still stopping) retry with backoff
  bounded by time. Permanent failures name pack, seed, Experiment id, or path.
- If Minecraft Lab cannot find the Experiment, it says so.

Forbidden UI contracts: “click Start again”, “only one start at a time, caller
must wait”, “drop the session and show an error”, “no queue”.

## AI-assisted judgment

Minecraft Lab does not propose Biome Packs. Fast Preview Lab’s New Idea screen
is where a helper guesses files. On Minecraft Lab, judgment is the real game:

- The pack either loads or Session Status shows the load failure and log path.
- The founder, or a later screenshot check, decides whether the land matches
  the idea.
- The app never silently swaps in a different pack when load fails.

## Validation steps

Phase 06 is complete only when these pass on a development machine:

1. `make -C apps/minecraft-lab run` opens Start Session.
2. With a saved Experiment in the store, that Experiment is already selected.
3. With an empty store, Start Session asks for a pack folder and shows no
   fixture pack as if it were saved work.
4. A handoff Experiment id that does not exist shows a named miss.
5. Runtime Setup names missing JDK, missing game files, or EULA when those are
   actually missing, and Start stays off.
6. Start stays off until pack inspection returns a completed loadable pack.
   An unloadable pack names the folder and missing ids.
7. Start with a real custom pack and decimal-string seed opens a client
   session; the Minecraft window shows that world. A seed larger than
   `Number.MAX_SAFE_INTEGER` survives the screen, CLI, snapshot, and reopen.
8. Spectator puts the player in the air; the founder can fly. Spectator stays
   a button and stays off for a server session.
9. Stop saves the world; Reopen re-inspects and opens the same world path.
10. Server start shows ports and world path and opens no game window.
11. A start clicked while Stop is saving shows queued, then starts.
12. Agent CLI can inspect a pack, start a server session, print world path
    and log path, record session history, and stop, with no browser.
13. After a successful Experiment session, experiment-store shows a session
    history pointer, or a named retry still in progress — never a silent drop.
    A pack-folder-only start writes no invented Experiment.
14. No game jar or vanilla dump is written into git.
15. Runtime Setup EULA acceptance happens only after explicit confirmation.

## First implementation checklist

Leave this spec unresolved until these exist and the validation steps pass:

- [ ] App workspace and `make -C apps/minecraft-lab run`
- [ ] Start Session screen with Experiment list, pack folder, seed, client/server
- [ ] First open selects the latest saved Experiment when one exists
- [ ] Handoff by Experiment id; missing id is a named failure
- [ ] Calls `listExperiments`, `getExperiment`, `watchExperiments`
- [ ] Required pack inspection before Start and Reopen; omitted biome name
      still inspects the folder
- [ ] Calls `prepareRuntime`, `acceptRuntimeEula`, `startMinecraftSession`,
      `openSpectator`, `stopMinecraftSession`, `getMinecraftSession`,
      `getSessionLogs`, `sessionEvents`
- [ ] Seeds shown and passed as decimal strings
- [ ] Calls `getPackSnapshotFile` and `saveSessionPointer`; `listWriteHistory`
      on Runtime Setup diagnostics
- [ ] Session Status with world path, logs, Spectator, Stop, Reopen
- [ ] Runtime Setup with JDK, game files, EULA, recheck
- [ ] Queued start while a previous session stops
- [ ] Crash shows log path and keeps pack and seed
- [ ] Stop reports unsaved data by name
- [ ] Session history pointer written through `saveSessionPointer` for
      Experiment sessions; pack-folder-only starts invent no Experiment
- [ ] Agent CLI for check / inspect pack / start server / status / stop
- [ ] REAL / LIVE banners on every screen
- [ ] README launch and interface section match the built app
- [ ] No Isolation Demo invented for this app
- [ ] Spec marked resolved only after validation

## Out of scope reminders

Minecraft Lab does not draw Fast Preview, invent Biome Ideas, generate seed
sweeps as its main loop, or redistribute Minecraft files. Later products such
as Texture Preview, Underground View, and Far Terrain Lab may attach to this
app; they are not part of this spec.

## Phase 05 founder producer response

Phase 04 assigned no founder-request agent for this app, so
`customers/founder.md` section 2 remained a placeholder. Phase 05 filled
section 3 from the standing founder needs in section 1, the founder vision,
the selected slice-up, and this spec.

Accepted founder contract:

- Start Session first, latest saved Experiment selected when one exists.
- Experiment or pack folder, decimal-string seed, client or server.
- Required pack inspection before Start and Reopen.
- Session Status with queue, world path, logs, Spectator button, Stop, Reopen.
- Runtime Setup with explicit EULA confirmation.
- Fast Preview Lab handoff by Experiment id; missing id is a named miss.
- Agent CLI for the same operations, server mode, no browser.
- Session history pointer through `saveSessionPointer` after an Experiment
  session.

Rejected for this app: biome authoring, Fast Preview drawing, a second
experiment list, silent pack substitution, hidden fixture packs, founder-side
serialization, redistributing game files, an Isolation Demo, and phone/iOS
launch.

Open questions that do not change founder behavior: shared default store
path, exact worldgen-files inspection export name, vanilla launch token,
whether a live session survives a lab process exit, exact Minecraft release
id, producer time budgets, optional `cancelQueuedSession`, exact handoff URL,
and whether pre-start inspection returns `packContentHash`.

This spec remains `Spec Status: unresolved` until Phase 06 implements and
validates the app.
