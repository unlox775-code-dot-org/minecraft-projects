Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/minecraft-session

# minecraft-session: start a Minecraft Session with a Biome Pack and seed

Phase 03 product spec. Implementation stays unresolved until Phase 06 builds and validates the package.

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

## Plain-language job

Start a local Minecraft **Minecraft Session**: a local Minecraft world loaded with a chosen **Biome Pack** and seed, ready for spectator flight.

A **Biome Pack** is the Minecraft data pack that realizes a biome: biome file, placement, noise, density, material rules, features, and the rest of the generated land. This package loads a pack that already exists on disk. Writing the pack is the job of `packages/lib/worldgen-files`.

**Spectator** is Minecraft’s fly-through mode: the player is in the air, can pass through blocks, and can look at the generated land.

**Fast Preview** is looking at generated blocks without opening the Minecraft client. That path lives in `apps/fast-preview-lab` and `packages/lib/chunk-sampler`. This package is the in-game truth check.

Planning operation names from the slice-up plan, not frozen APIs:

- `prepareRuntime`
- `startMinecraftSession`
- `openSpectator`
- `stopMinecraftSession`
- `sessionEvents`

Supporting names this spec adds so callers can inspect without a mouse:

- `acceptRuntimeEula`
- `getMinecraftSession`
- `getSessionLogs`
- `captureSessionView`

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
| Isolation Demo | This package’s separately launchable factory-floor UI; a customer and runnable target, not another product |
| Permanent error | A failure that will not succeed by retrying the same input, such as a missing pack folder or a rejected EULA |
| Transient error | A failure that can succeed later, such as a download interruption or a port still in use while the previous session saves |

## Product goals

1. Prepare the local Minecraft runtime: matching JDK, game files in the cache, and an accepted EULA. Report what is missing and help fix it.
2. Start a client or server with a chosen pack folder, seed, and optional world save path.
3. Return a session id, ports, and world path so a person or an agent can continue without guessing.
4. After a client world is ready, put the player in spectator at a useful viewpoint.
5. Stop cleanly: save the world, or report exactly what was not saved.
6. Emit session events a customer can subscribe to: queued, starting, world-ready, spectator-ready, stopping, crashed, stopped.
7. Keep the pack folder and seed after a crash. Report the log path.
8. Own start/stop concurrency. Queue a new start while the previous session is still shutting down. Never ask callers to serialize.
9. Give Minecraft Lab, later apps, and the Isolation Demo the same public functions.
10. Give an agent a browser-free path: start a server or client, read session state and logs, stop or retry, and optionally capture a still image of the live world.

## Boundaries

**This package does:**

- Find or download the targeted Minecraft Java Edition runtime into the local cache.
- Load a caller-chosen Biome Pack into a world and start Minecraft with that pack and seed.
- Open an existing world save when the caller points at one.
- Enter spectator on a client session.
- Stop a session and keep the world folder.
- Share runtime preparation with `chunk-sampler` so game files are not downloaded a second way.

**Neighboring products do instead:**

- `packages/lib/worldgen-files` reads vanilla biomes and writes or explains a Biome Pack. This package consumes the pack folder that writer produced, or any other pack folder the caller names.
- `packages/lib/chunk-sampler` generates a Block Volume or seed sweep with no client window. This package starts the client or server. Minecraft Lab may ask the sampler to pre-generate; that call is Minecraft Lab’s, not this package’s.
- `packages/datastore/experiment-store` keeps Experiments. This package may return a session-history pointer a caller can save. It does not write Experiments.
- `apps/minecraft-lab` owns founder screens: Start Session, Session Status, Runtime Setup. This package owns launch behavior and the Isolation Demo status page.
- `apps/fast-preview-lab` invents packs and draws Fast Preview. It hands an Experiment id to Minecraft Lab rather than calling this package directly.

**Out of this first slice:**

- Fast 3D preview drawing
- Authoring Biome Packs from a Biome Idea
- Generating a Block Volume as a primary interface (that was Alternative C, which was rejected)
- Real block textures, underground fly-through as the main view, Distant Horizons LOD
- Bedrock, Paper plugins, or multi-loader support
- Redistributing Minecraft jars, assets, or extracted vanilla data

## Customer assumptions

### `apps/minecraft-lab`

- Imports this package as a library and calls the public functions from its Start Session, Session Status, and Runtime Setup screens.
- Passes a real pack folder: either a folder the founder chose, or the pack snapshot from a saved Experiment.
- Passes a seed, client or server, and an optional world save path.
- Subscribes to `sessionEvents` and updates Session Status from those events.
- Treats this package as the owner of session concurrency, save-on-stop, and crash reporting.
- Reads Experiments from the store itself. This package never looks up an Experiment id.

### Isolation Demo (`customers/00-isolation-demo.md`)

- A founder or developer operates this package alone, without Minecraft Lab or Fast Preview Lab.
- The demo calls the same public functions production customers call.
- Focus inputs are changeable: Minecraft version, cache path, pack folder, seed, client or server, world save path.
- The vanilla fixture pack is a labeled fallback only.

### Later apps in this repository

- May import this package to start Minecraft with custom content, including later Distant Horizons-style work.
- Use the same functions and events. No extra customer document exists yet; add one when a later app is selected.

### `packages/lib/worldgen-files`

- This package is a customer of `worldgen-files`, not a producer. The request lives in `packages/lib/worldgen-files/customers/minecraft-session.md`.
- Assumption: a pack folder from that writer is a normal folder this package can load. This package does not re-author pack files.

### `packages/lib/chunk-sampler`

- Shares `prepareRuntime` meaning, cache path, and readiness results.
- Does not call this package for generation. This package does not call the sampler to start a session.

## Library surface

Callers import `packages/lib/minecraft-session` and call the functions below. Names are planning contracts.

The package owns:

- one session worker queue (start, spectator, and stop run in order);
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

## Interface inventory

For every callable interface: caller, input, output, store read or changed, failure result.

### `prepareRuntime(minecraftVersion, cachePath)`

- **Action:** Find a matching JDK, download missing game files into the cache, and read EULA state.
- **Input:** Minecraft version (fallback: current targeted release); local cache path (fallback: the harness game-file cache).
- **Output:** readiness record: `ready`, `missing-jdk`, `missing-jars`, or `eula-needed`, plus JDK path, cache path, Minecraft version, and a short help sentence. `missing-jars` means the Minecraft game files are missing from the cache.
- **Caller:** Minecraft Lab Runtime Setup, Isolation Demo, later apps, this package before start.
- **Store read or changed:** reads and may write the local game-file cache (downloaded jars and assets). Does not write Experiments.
- **Failure:** permanent if the version is unknown or the cache path cannot be created; transient if a download is interrupted, retried until the time budget ends, then reported with the file that failed. Missing JDK, missing files, and unaccepted EULA are setup results, not crashes.

### `acceptRuntimeEula(cachePath)`

- **Action:** Record that the operator accepted the Minecraft EULA for this cache after the operator confirmed.
- **Input:** cache path.
- **Output:** EULA accepted, with the time of acceptance.
- **Caller:** Minecraft Lab Runtime Setup, Isolation Demo, an agent only after a human or explicit agent confirmation of the EULA text.
- **Store read or changed:** writes EULA state in the game-file cache.
- **Failure:** permanent if the cache path is missing or not writable.

This package never accepts the EULA silently.

### `startMinecraftSession(packFolder, seed, clientOrServer, optionalWorldSavePath)`

- **Action:** Queue a session, load the pack into the world, start the client or dedicated server, wait until the world is ready.
- **Input:** pack folder; seed; `client` or `server`; optional world save path (fallback: a new world folder named from the pack and seed).
- **Output:** session id immediately. When the start finishes, the session snapshot holds ports, world path, pack folder, seed, mode, and state `world-ready`.
- **Caller:** Minecraft Lab Start Session, Isolation Demo, later apps, agents.
- **Store read or changed:** reads the pack folder and game-file cache; writes the world folder; writes session logs. Does not write Experiments.
- **Failure:**
  - **Transient:** previous session still stopping (already queued); download retry; port busy; process start hiccup. Retried with backoff bounded by time.
  - **Permanent:** runtime not ready; pack folder missing; pack rejected by Minecraft; world save exists and cannot be opened; seed on an existing save does not match the requested seed. The failure names pack folder, seed, world path, and log path.

If `optionalWorldSavePath` points at an existing world, this call reopens that world. The seed argument must match the world’s seed, or the call fails permanently and names both seeds.

### `openSpectator(sessionId)`

- **Action:** After a client world is ready, put the player in spectator at a useful viewpoint above the generated land near spawn.
- **Input:** session id (fallback for the demo: the session just started).
- **Output:** spectator-ready, with the viewpoint coordinates.
- **Caller:** Minecraft Lab Session Status, Isolation Demo. Agents may call it; spectator flight itself can stay a human check.
- **Store read or changed:** changes live session player state. Does not write Experiments.
- **Failure:** permanent if the session is a server session, already stopped, or crashed; transient if the world is not ready yet — the call waits until world-ready or until the time budget ends, then reports the current state.

### `stopMinecraftSession(sessionId)`

- **Action:** Ask Minecraft to save the world, wait for the save, then end the process.
- **Input:** session id.
- **Output:** `stopped`, world path, and save result `saved`.
- **Caller:** Minecraft Lab, Isolation Demo, later apps, agents.
- **Store read or changed:** writes the world folder; updates session state. Does not write Experiments.
- **Failure:** transient save or shutdown delays retry until the time budget ends. Permanent save failure returns `stopped-without-save` and names the world path and what was not saved. The world folder is left in place either way.

### `getMinecraftSession(sessionId)`

- **Action:** Read the current session snapshot without changing it.
- **Input:** session id, or omit it to read the live or most recent session.
- **Output:** session id, state (`none`, `queued`, `starting`, `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`, `stopped-without-save`), pack folder, seed, mode, ports, world path, log path, last event, last sequence number, last error.
- **Caller:** Minecraft Lab, Isolation Demo, agents, any subscriber that detected an event gap.
- **Store read or changed:** reads in-memory and on-disk session records. No write.
- **Failure:** permanent if the session id is unknown.

### `getSessionLogs(sessionId)`

- **Action:** Return the log path and the latest log lines.
- **Input:** session id.
- **Output:** log path and latest lines, newest last.
- **Caller:** Minecraft Lab Session Status, Isolation Demo Open logs, agents.
- **Store read or changed:** reads the session log file. No write.
- **Failure:** permanent if the session id is unknown; if the log file is missing after a crash, return the expected path and that the file is missing.

### `captureSessionView(sessionId, outputImagePath)`

- **Action:** Write a still image of the live client world so an agent can see the land without watching the window. Server sessions skip the image and return the world path plus a short reason.
- **Input:** session id; output image path.
- **Output:** image path when a client window exists; otherwise world path and `no-window`.
- **Caller:** agents, Isolation Demo details, later apps.
- **Store read or changed:** writes an image file at the caller-chosen path. Does not write Experiments.
- **Failure:** permanent if the session is not world-ready; transient if the window is busy, retried until the time budget ends.

This still image is the agent companion. Session state, logs, and world path remain the machine-readable outputs. The Minecraft window stays the human output.

### `sessionEvents(subscription)`

- **Action:** Subscribe to external session events.
- **Input:** subscription callback or queue; optional last-seen sequence number to replay from.
- **Output:** events, each with sequence number, session id, event name, time, and payload.
- **Caller:** Minecraft Lab, Isolation Demo, later apps, agents.
- **Store read or changed:** none owned. Delivery is at least once.
- **Failure:** a dropped subscriber is reported; events stay in the session log so a later `getMinecraftSession` can recover current state. A missed sequence number is a gap the subscriber can detect.

**External events customers rely on:**

| Event | When | Payload |
| --- | --- | --- |
| `queued` | start accepted while another session is live or stopping | session id, pack folder, seed |
| `starting` | process launch began | session id, mode, pack folder, seed |
| `world-ready` | world loaded and ports known | session id, world path, ports, mode |
| `spectator-ready` | client player is in spectator | session id, viewpoint |
| `stopping` | save and shutdown began | session id, world path |
| `crashed` | process exited unexpectedly | session id, log path, pack folder, seed, world path |
| `stopped` | process ended after save | session id, world path, save result |

**Internal telemetry** (Isolation Demo details disclosure, not the production event feed): JDK lookup, download progress, EULA check, pack copy into the world, process pid, port bind, save duration, retry attempts, leftover-process sweep. Telemetry explains what the package did. It is not a customer contract.

## Main operations as input, action, output

| Input | Action | Output |
| --- | --- | --- |
| Minecraft version + cache path | `prepareRuntime` finds JDK and game files | `ready` / `missing-jdk` / `missing-jars` / `eula-needed` |
| cache path + operator confirmation | `acceptRuntimeEula` records acceptance | EULA accepted |
| pack folder + seed `42` + `client` | `startMinecraftSession` launches the game with that pack | session id, then world path and ports |
| pack folder + seed `42` + `server` | `startMinecraftSession` launches the dedicated server | session id, world path, ports, no window |
| existing world save path + pack folder | `startMinecraftSession` reopens that world | same world path, world-ready |
| session id of a ready client | `openSpectator` puts the player in the air | spectator viewpoint |
| session id | `stopMinecraftSession` saves and ends the process | stopped + world path |
| session id | `getMinecraftSession` reads state | session snapshot |
| session id | `getSessionLogs` reads the log | log path + latest lines |
| session id + image path | `captureSessionView` writes a still of the client world | image path or `no-window` |

Example: `startMinecraftSession("/packs/steeper-hills", 42, "client")` returns a session id; when ready, the Minecraft window shows the land that pack generates on seed 42.

## Normal product screens

This lib package owns **no production screens**. Minecraft Lab owns the founder screens:

1. Start Session
2. Session Status
3. Runtime Setup

Those screens call this package. They are specified in `apps/minecraft-lab`, not here.

## Isolation Demo

The Isolation Demo is this package’s factory floor: a separately launchable, package-local UI for exercising every primary interface without Minecraft Lab or Fast Preview Lab. It is the standing human customer in `customers/00-isolation-demo.md`. It is not another product, UI package, or Phase 03 agent.

### Concrete runtime

This project is desktop Minecraft Java Edition, not iOS-first. The Isolation Demo is **not** an iPhone app, SwiftUI example, or Xcode target.

| Item | Choice |
| --- | --- |
| Runtime | Local web status page in a desktop browser, plus the Minecraft Java client window when Client start succeeds |
| Project or target shape | Package-local demo inside `packages/lib/minecraft-session/isolation-demo/`, launched from the package Makefile. Phase 06 adds the package Makefile; the planning command is already named. |
| Device or viewport | Development machine. Status page: desktop browser, about 1280×800 or wider. Minecraft window: the normal game window on that same machine. |
| Orientation | Desktop landscape. Status page is responsive down to a laptop width. Minecraft uses the game’s own window. |
| Launch command | `make -C packages/lib/minecraft-session demo` |
| Agent companion command | `make -C packages/lib/minecraft-session demo-agent` runs the same public functions from the terminal with the same focus inputs and prints session snapshots and log paths |

The demo calls the package public functions. It does not reimplement launch, spectator, or stop.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime`, start | current targeted release |
| Local cache path | `prepareRuntime` | the harness game-file cache |
| Pack folder | `startMinecraftSession` | vanilla fixture pack, only until the operator points at a real pack |
| Seed | `startMinecraftSession` | `42` |
| Client or server | `startMinecraftSession` | client |
| World save path | `startMinecraftSession` | a new world folder named from the pack and seed |
| Session id | spectator, stop, logs, inspect | the session just started |

The vanilla fixture pack is a fallback. The operator can point Pack folder at a real pack, change version, cache path, seed, client/server, and reopen a real world save.

**Focus-data check:** this demo can point at a real Minecraft version, pack folder, seed, and world save. The cut stands.

### Data mode and visual labels

Safe default: **fixture pack + real local runtime**. The Runtime badge and cache path always refer to the real machine. The pack is sample data until the operator chooses a real pack folder.

A banner across the top of the status page is unmistakable:

- **SAMPLE DATA** in a distinct sample color when Pack folder is the vanilla fixture pack.
- **REAL PACK** in a distinct real-data color when Pack folder is an operator-chosen folder.
- **REAL WORLD SAVE** when World save points at an existing folder on disk.
- Cache path and Minecraft process state are always labeled **REAL RUNTIME**.

The demo never mixes those labels. A fixture world that Minecraft actually generated is still SAMPLE DATA for the pack, and REAL RUNTIME for the process.

### Isolation Demo screens

There is no separate production UI. The demo surfaces are:

#### Screen: Status page (main)

- **Question this screen answers:** Given this pack folder and seed, did Minecraft start, and where is the world?
- **What appears:** Focus Bar (Minecraft version, Cache path, Pack folder, Seed, World save, Client / Server); Runtime badge; SAMPLE DATA or REAL PACK banner; Session Card (state, world path, ports, last event); latest log lines.
- **Main controls:** Start, Spectator, Stop, Open logs, Runtime badge.
- **After Start:** Session Card shows queued or starting, then world-ready with world path and ports. A client start also opens the Minecraft window on that land.
- **Data mode:** deliberate switch between fixture pack (default) and real pack folder. Runtime is real read-only for inspection and real write when prepare downloads game files or start writes a world. Safe default: fixture pack, real runtime, seed `42`, client.

#### Screen: Minecraft window (client output)

- **Question this screen answers:** What does this pack and seed look like inside Minecraft?
- **What appears:** the real Minecraft client on the generated or reopened world.
- **Main controls:** Minecraft’s own movement; the status page’s Spectator and Stop.
- **After Spectator:** the player is in spectator above the land and can fly.
- **Data mode:** real write / live session. The pack banner on the status page still says SAMPLE DATA or REAL PACK.

#### Screen: Runtime details (disclosure from the Runtime badge)

- **Question this screen answers:** Can a session start on this machine, and what is missing?
- **What appears:** JDK path or missing JDK; game files present or missing; EULA accepted or needed; cache path; Minecraft version.
- **Main controls:** Recheck runtime; Download missing files; Accept EULA (explicit confirmation).
- **After Recheck:** the badge updates to ready or names the missing piece.
- **Data mode:** real read-only for inspection; real write when downloading files or recording EULA. Safe default: inspect current machine state.

#### Screen: Logs (secondary)

- **Question this screen answers:** What did the session print, and where is the full log?
- **What appears:** log path and latest lines; crash lines stay visible after a crash.
- **Main controls:** Open logs; refresh.
- **After Open logs:** the pane shows the full path and the ready or crash line.
- **Data mode:** real read-only.

#### Screen: Events and telemetry (secondary disclosure)

- **Question this screen answers:** Which events did customers receive, and what did the package do internally?
- **What appears:** event feed with sequence numbers; a separate telemetry log for download, pack load, pid, retries.
- **Main controls:** open details; filter by session id.
- **After a start:** queued / starting / world-ready appear in order. A gap in sequence numbers stays visible.
- **Data mode:** generated from the live session. Real session events, not fixture playback, unless the operator loaded a recorded fixture session for offline inspection. Safe default: live real events.

#### Agent companion (no extra screen)

- **Question this path answers:** Can an agent start, inspect, and stop a session without the status page or a browser?
- **Input:** the same focus inputs as flags.
- **Output:** printed session snapshot, log path, world path, and optional `captureSessionView` image path.
- **Data mode:** same as the status page. Safe default: fixture pack, server mode so the loop stays window-light.

### What the status page looks like

The demo has two surfaces. The first is the status page. The second is the Minecraft window, the real output of a client session.

The status page opens on **No session**. Across the top are Minecraft version, Cache path, Pack folder, Seed, World save, Client / Server, Start, Spectator, Stop, and Open logs. The Runtime badge reads ready, missing JDK, missing game files, or EULA needed. The SAMPLE DATA or REAL PACK banner sits under that bar.

Below the controls is the Session Card: session state, world path, ports, and the last event. A log pane under the card shows the latest session lines.

When Client is chosen and Start succeeds, the Minecraft window opens on the generated world. Spectator then puts the player in the air above that land.

### Controls and what they do

- **Runtime badge** reports whether a session can start. Clicking it opens JDK, game files, and EULA details.
- **Minecraft version** chooses the game runtime.
- **Cache path** points at the local game-file cache.
- **Pack folder** points at the real pack used for the world. The vanilla fixture is used only if no folder is chosen, and the banner says SAMPLE DATA.
- **Seed** is the world seed for a new world.
- **World save** points at an existing world folder, or names the new world to create.
- **Client / Server** chooses a visible game window or a headless server.
- **Start** queues a session. If another session is still shutting down, the new start waits and the card says queued.
- **Spectator** puts the player in spectator after the world is ready. It stays disabled until world-ready, and stays disabled for a server session.
- **Stop** saves the world and ends the session. If save fails, the card names what was not saved.
- **Open logs** shows the session log path and the latest lines.
- **Session Card** is the live state of the current session.

### Click-through tour

1. The status page opens on No session. Spectator is disabled. Focus inputs show the fallback version, cache path, vanilla fixture pack, and seed `42`. The banner says SAMPLE DATA. The Runtime badge says ready, or names what is missing.
2. Point Pack folder at a real pack, or leave the vanilla fixture fallback. Confirm Minecraft version, Seed, and World save. Choose Client. Click Start.
3. The Session Card changes to starting. The log pane fills with launch lines. When the world is ready, the card shows world-ready and the world path, and the Minecraft window opens on that land.
4. Click Spectator. The player rises into spectator and can fly over the generated biome.
5. Click Open logs. The log pane shows the full session log path and the ready line.
6. Click Stop. The card shows stopping, then stopped. The Minecraft window closes. The world path remains on the card so the same world can be started again.
7. Choose Server, keep the same pack and seed, and click Start. No game window opens. The Session Card shows the server world path and ports. The log pane shows the headless server ready.
8. Click Stop again. The server session ends and the card returns to stopped.
9. Point Pack folder at a different real pack, choose Client, and click Start. The banner says REAL PACK. The Minecraft window opens on that custom biome. Spectator again lets the player fly.
10. If Start is clicked while Stop is still saving, the card shows the new session as queued, then starts it after the previous session finishes.
11. Point World save at the world path from step 6, keep the same pack, and click Start. The existing world reopens.
12. Run `make -C packages/lib/minecraft-session demo-agent` with the same pack folder and seed in server mode. The terminal prints session state, world path, and log path without opening the status page.

This tour is the package’s capability demo: check runtime readiness, start a client world, enter spectator, start a headless server, stop with a saved world, reopen a world save, queue a start during shutdown, and repeat with a custom pack.

### Agent use

The slice-up plan marked this demo UI-only today. This spec closes that gap:

- An agent can call `prepareRuntime`, `startMinecraftSession`, `getMinecraftSession`, `getSessionLogs`, `openSpectator`, `stopMinecraftSession`, `captureSessionView`, and `sessionEvents` with the same focus inputs.
- Spectator flight can stay a human check. The agent still receives spectator-ready and the viewpoint.
- `demo-agent` is the terminal path for that loop.

### Static output

Session state, logs, and world path are already headless. The Minecraft window is human-only. `captureSessionView` writes an optional still image when an agent must see the live client world without watching the window.

## Event and telemetry expectations

**Customers subscribe to `sessionEvents`.** They treat those events as the live feed. They call `getMinecraftSession` after a gap or a reconnect.

**Telemetry stays inside the package and the Isolation Demo details disclosure.** Minecraft Lab may show a subset on Runtime Setup (JDK, game files, EULA, log path). Hashes, pids, and retry counts stay secondary.

## Validation steps

Phase 06 proves these across the real package boundary, including the Isolation Demo calling the public functions:

1. `prepareRuntime` on a machine missing JDK returns `missing-jdk` and a help sentence. It does not crash.
2. `prepareRuntime` with files missing downloads into the cache, retries a interrupted download with time-bounded backoff, and then returns `ready` or a named permanent failure.
3. Start without EULA acceptance fails permanently with `eula-needed` named and does not launch Minecraft.
4. `startMinecraftSession` with the fixture pack, seed `42`, client: world-ready, world path exists, Minecraft window opens.
5. `openSpectator` after world-ready puts the client player in spectator.
6. `stopMinecraftSession` saves the world; reopening the same world save path loads that world.
7. Server mode: world-ready, ports and world path present, no game window.
8. Crash a session: `crashed` event includes log path; pack folder and seed remain on the snapshot; a new start with those inputs is accepted.
9. Click Start while Stop is saving: the new start is queued, then runs. No start is rejected.
10. Two overlapping starts: both accepted; the second stays queued until the first stops.
11. Custom pack folder labeled REAL PACK generates that pack’s land.
12. Existing world save with a mismatched seed fails permanently and names both seeds.
13. Stop save failure reports `stopped-without-save` and the world path.
14. Event sequence numbers increase; a forced subscriber drop can recover via `getMinecraftSession`.
15. Cache cleanup during a start does not reject or drop the start.
16. Agent path: `demo-agent` starts a server session, prints snapshot and logs, stops, without a browser.
17. Isolation Demo banner: fixture pack shows SAMPLE DATA; a chosen folder shows REAL PACK.
18. Concurrency and fault-injection: overlapping start/stop, download interrupt, crash during save. Soak: repeated start/stop of client and server sessions without losing a world save or dropping a queued start.

Isolated unit tests against fakes are not enough for the durability claims above.

## First implementation checklist

Leave this spec `Spec Status: unresolved` until the items below are built and validated.

1. Create the package library with the public functions in the interface inventory.
2. Implement `prepareRuntime` against a real matching JDK and the gitignored game-file cache. Share cache layout with the chunk-sampler plan; do not invent a second download path.
3. Implement explicit EULA acceptance. Never start Minecraft before acceptance.
4. Implement the single-session worker queue: start, spectator, stop, and queued follow-on starts.
5. Load a Biome Pack into a new or existing world. Support client and dedicated server.
6. Implement `openSpectator` for client sessions.
7. Implement stop-with-save, `stopped-without-save` reporting, crash reporting with log path, and snapshot reads after process exit.
8. Implement `sessionEvents` with sequence numbers and at-least-once delivery.
9. Implement `getMinecraftSession`, `getSessionLogs`, and `captureSessionView`.
10. Add the Isolation Demo status page, Minecraft-window client path, SAMPLE DATA / REAL PACK banners, and the secondary logs and telemetry disclosures.
11. Add `make -C packages/lib/minecraft-session demo` and `demo-agent`.
12. Keep fixtures inside the package. Do not commit Minecraft jars, assets, or vanilla data dumps.
13. Run the validation steps, including concurrency, fault-injection, and a short soak of start/stop.
14. Update this package README interface section if any planning name changes during implementation.
15. Only after validation, mark this spec resolved and add a Resolution section.

## Open questions for later phases

- Exact Minecraft release id for “current targeted release” is chosen at implementation from the then-current Java Edition release line.
- Whether Minecraft Lab pre-generates with `chunk-sampler` before start is Minecraft Lab’s choice. This package can start a world Minecraft generates on first load.
- Fabric is the first loader candidate when a data pack is not enough. The first session path loads a data pack into the world. A Fabric launch path is added only if a chosen pack cannot load as a data pack.
