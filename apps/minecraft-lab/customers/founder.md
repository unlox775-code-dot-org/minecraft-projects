# Customer: founder

Standing human customer for `apps/minecraft-lab`.

## 1. Producer's initial understanding of the customer

Minecraft Lab exists so the founder can open a custom Minecraft world and fly
through it. The founder is the first user: a person at a development machine
who already invents biomes in Fast Preview Lab, then comes here for the truth
check.

What the founder is trying to do:

- Pick a saved Experiment or a pack folder.
- Pick a seed.
- Start a client (game window) or a server (no window).
- See whether the world is ready.
- Enter spectator and fly through the custom land.
- Stop with the world saved, reopen it, and read logs when something fails.
- Learn what this machine still needs: a matching JDK, local game files, or
  EULA acceptance.

How the founder arrives:

- Opens Minecraft Lab directly. The first screen is Start Session. If any
  Experiment is saved, the latest one is already selected.
- Clicks “Open in Minecraft Lab” in Fast Preview Lab. Minecraft Lab loads that
  Experiment id from experiment-store. If the id is missing, the screen names
  the miss and does not invent another pack.

What the founder needs to see, in ordinary language:

- Which Experiment or pack is about to open, and on which seed.
- Whether the runtime is ready.
- Session state, world path, and log path.
- Spectator available only when a client world is ready.
- A clear mark that the screen is showing real Experiments, real packs, and a
  live session — never a hidden sample pack.

What the founder should not have to do:

- Author biome files inside Minecraft Lab.
- Draw or orbit a 3D Fast Preview here.
- Hunt for jars in git.
- Click Start again because a previous session is still saving. The next start
  waits in a queue.
- Guess which Experiment failed to load.

Durability the founder should be able to trust:

- The pack and seed stay selected after a crash. The log path is named.
- Stop either saves the world or names what was not saved.
- Opening an Experiment reads the store; it does not rewrite the idea.

An AI helper working for the founder is the same customer on a second path:
start a server session, read world path and logs, and stop, without a browser.
Spectator flight remains the founder’s human check.

Assumptions this producer is making until Phase 04 writes the founder’s own
request:

- The founder has a display for the Minecraft window.
- Fast Preview Lab is the place ideas are written and saved.
- Later Minecraft projects in this repository may reuse Minecraft Lab without
  opening the biome tools.
- Phone and iOS launch are out of the first slice.

## 2. Customer request

TODO. Phase 04 fills this section if a relationship agent is assigned. Apps
have no Isolation Demo customer. The founder’s own request belongs here.

## 3. Producer response

Minecraft Lab will serve the founder as the truth-check workplace: pick a saved
Experiment or a pack folder, pick a seed, start a client or a server, watch
until the world is ready, enter spectator, stop with the world saved, reopen
that world, and read logs when something fails. An AI helper uses the same
operations on a server session, with no browser. Spectator flight stays the
founder’s human check.

Phase 04 left section 2 as a placeholder because no founder-request agent was
assigned for this app. This response therefore answers the standing founder
needs already recorded in section 1, `docs/FOUNDER-vision.md`, the selected
slice-up (Alternative B), `apps/minecraft-lab/README.md`, and the Phase 03
spec. It also uses the concrete integration Minecraft Lab requested from
`minecraft-session`, `experiment-store`, and `worldgen-files`, so the founder
screens can call those packages without inventing a second pack, store, or
session implementation.

Spec `01-start-session-server-agent-cli.md` built the server-session screens,
Runtime Setup, history pointers, and the agent CLI. Spec
`02-client-spectator-reopen-handoff.md` built the client window, Spectator,
Reopen, and Fast Preview Lab handoff.

### Accepted founder needs

Minecraft Lab accepts these as the first useful version:

1. **First screen is Start Session.** When the store has a saved Experiment and
   the founder did not hand off an id, the latest Experiment is already
   selected. “Latest” is the newest durable save. The app takes newest-first
   `listExperiments` row 0, then `getExperiment`. An empty store is a valid
   result: Start Session asks for a pack folder and shows no fixture pack as
   saved work.
2. **Pick a saved Experiment or a pack folder, then pick a seed.** Seeds are
   shown and stored as decimal strings, including seeds larger than
   JavaScript’s safe integer range. Seed picker default: a finished seed the
   founder already saw, else a declared seed, else the last session pointer’s
   seed, else the typed default `42`, which the founder can change.
3. **Start a client or a server.** A client session opens the Minecraft window
   on that world. A server session opens no window and shows ports and world
   path.
4. **See whether the world is ready.** Session Status shows queued, starting,
   world-ready, spectator, stopping, stopped, `stopped-without-save`, or
   crashed, plus world path, ports, pack folder, seed, mode, log path, and
   latest log lines.
5. **Enter spectator and fly.** Spectator is a button. It stays off until a
   client world is `world-ready`. A server session has no spectator window.
   The app does not enter spectator automatically.
6. **Stop, reopen, and read logs.** Stop waits for the world save, or names
   exactly what was not saved. Reopen starts the same pack folder, seed, mode,
   and saved world path. Open logs shows the session log path and latest lines.
7. **Learn what this machine still needs.** Runtime Setup names missing JDK,
   missing game files, or EULA needed. Start stays off until the runtime is
   ready and the pack is loadable. EULA is accepted only after the founder
   confirms the text, through `minecraft-session`. Game files download only
   into the local gitignored cache.
8. **Arrive from Fast Preview Lab.** Handoff is `experimentId=<id>`, with an
   optional seed. Minecraft Lab loads that id from `experiment-store`. A
   missing id is named on Start Session. Start stays off. The app does not
   substitute another Experiment, a vanilla fixture, or a silent sample pack.
9. **Trust the selected subject after failure.** After a crash, pack folder
   and seed stay selected and the log path is named. Start again is a new
   session with those same inputs.
10. **Queue a later start.** A Start clicked while another session is stopping
    is accepted, given a session id, and shown as queued. The founder is never
    told to click Start again.
11. **Mark real data.** Every screen carries REAL EXPERIMENTS / REAL PACK /
    LIVE SESSION / REAL MACHINE banners. Production Start Session has no
    hidden sample-pack default.
12. **Agent path.** The helper can check runtime, list and load an Experiment,
    inspect a pack folder, start a server session, read world path and logs,
    record session history, and stop, with no browser. Planning command:
    `make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server`
    or `MODE=client`. Spectator flight stays the founder’s human check.
13. **Reuse without biome tools.** Later Minecraft projects can open Minecraft
    Lab, point at a pack folder, and start a session without Fast Preview Lab.

### How each screen meets the founder

**Start Session** answers: which pack and seed will open, and can this machine
start that session?

- Lists Experiments from the shared store. Filter is idea-text substring.
- Loads the selected or handed-off Experiment. Idea text, Experiment id,
  pack snapshot path, known seeds, notes, and prior session history appear.
- Accepts a typed or pasted pack folder when the founder is not using an
  Experiment.
- Inspects the pack folder before Start is enabled, through `worldgen-files`.
  The readout shows biome names, readable / loadable, missing references, and
  the named failure if inspection failed. Changing Experiment, pack folder, or
  Minecraft version re-runs inspection.
- Shows the Runtime badge from `prepareRuntime`. Recheck and Runtime Setup use
  the same result.
- On Start, passes the same inspected pack folder, decimal-string seed, client
  or server, optional world save path, Minecraft version, and cache path to
  `minecraft-session`. The app does not rewrite the pack.
- Moves to Session Status after Start is accepted.

**Session Status** answers: is the world ready, can the founder fly, and where
are the saved world and log?

- Subscribes to `sessionEvents` and recovers from a sequence gap with
  `getMinecraftSession`.
- Spectator calls `openSpectator` only for a world-ready client session.
- Stop calls `stopMinecraftSession` and keeps the returned world path.
- After world-ready, spectator, stop, or crash, and only when the session was
  started from a loaded Experiment, the app writes a session history pointer
  through `saveSessionPointer`. Pack-folder-only starts skip that write and do
  not invent an Experiment. The pointer is shown as saved only after the store
  keeps it, or as “retry still in progress.”
- Reopen re-inspects the same pack folder. If the folder is gone or no longer
  loadable, Reopen stays off and names the folder.

**Runtime Setup** answers: can this machine start Minecraft, and if not, what
is missing?

- Shows JDK path and match, cache path and jar presence, EULA status, last
  `prepareRuntime` result, timings, and session log paths.
- Recheck, download, and Accept EULA go through `minecraft-session`. The app
  never writes EULA acceptance itself and never accepts silently.
- Secondary diagnostics may show store write history and last store or
  inspection errors. Those diagnostics do not replace Experiment id, world
  path, or the Minecraft window.

### Accepted composition of neighboring products

Minecraft Lab imports the three producers as in-process libraries on the
development machine:

| Producer | Founder-facing use |
| --- | --- |
| `experiment-store` | list, load, watch Experiments; read a snapshot file; write session pointers; optional notes only if the founder types a session note |
| `worldgen-files` | inspect the pack folder before Start and before Reopen; list biome names; read one pack file after a named load failure |
| `minecraft-session` | prepare runtime, accept EULA, start, spectator, stop, snapshot, logs, session events |

The app reads Experiments itself, then passes `packSnapshotPath` or the
founder folder to inspection and to `startMinecraftSession`. The session
package never looks up an Experiment id.

Minecraft Lab’s first launch path is a data pack folder. Minecraft generates
the world on first load. `chunk-sampler` pre-generation is later optional
composition, not a founder requirement for this slice.

### Rejected requests and non-goals

These stay out of Minecraft Lab, even if they would make the app a larger
workshop:

- Authoring Biome Ideas or writing Biome Packs. Fast Preview Lab and
  `worldgen-files` own that loop.
- Drawing Fast Preview, orbiting colored blocks, sweeping seeds as the main
  loop, or exporting a preview PNG. Fast Preview Lab owns that speed path.
- Keeping a second experiment list, pack snapshot store, or session log
  authority.
- Substituting another pack when an Experiment id is missing, a folder is
  unreadable, or Minecraft rejects the pack.
- Loading an Isolation Demo fixture, vanilla dump, or sample pack unless the
  founder points at that folder.
- Asking the founder to serialize Starts, wait for list refresh, or retry a
  save “once and move on.”
- Committing or redistributing Minecraft jars, assets, or extracted vanilla
  data.
- Inventing an Isolation Demo for this app. A developer who wants to start
  Minecraft with no Minecraft Lab UI uses
  `packages/lib/minecraft-session` Isolation Demo.
- Phone or iOS launch, Distant Horizons / LOD, underground fly-through as the
  main view, real block textures, Bedrock, Paper, or multi-loader support.
- Automatic spectator, silent EULA acceptance, and treating a world folder as
  an Experiment record.

`updateNotes` is optional. The first required history path is
`saveSessionPointer`. Notes change only if the founder asks.

`captureSessionView` is optional later work if an agent must see a client
world without the window. The first agent companion is session state, logs,
and world path.

`getBlockVolume` is not required to start Minecraft from an Experiment. The
seed table is still shown so the founder can pick a seed Fast Preview Lab
already tried.

### Tradeoffs

- **Two workplaces.** Invention stays in Fast Preview Lab. Confirmation stays
  here. The founder may switch windows. The shared store is what keeps the
  two windows on the same pack.
- **One live Minecraft Session at a time.** A second Start is queued rather
  than opening a second game. That keeps world save and ports understandable
  on one machine.
- **Data pack first.** Fabric is added only if a chosen pack cannot load as a
  data pack. That failure is named if it happens.
- **Inspection before launch.** Start waits for a completed loadable pack so
  the founder sees a named folder failure on Start Session, with the Minecraft
  log as the later diagnosis.
- **Pointer history is append-only.** Reopen writes more pointers. The first
  slice does not delete production session history.
- **Spectator is a button.** The world can be ready before the founder is
  ready to fly.
- **Local web app plus the Minecraft window.** The first slice is
  development-machine first. Viewport target is a desktop browser around
  1280×800.

### Durability the founder can rely on

- A Start is accepted and queued if another session is shutting down.
  `minecraft-session` owns that process queue. The app shows the queue.
- A crash names the log path. Pack folder and seed stay selected.
- Stop waits for the world save, or names exactly what was not saved. The
  world folder stays on disk either way.
- A session history pointer for a loaded Experiment is kept, or held and
  retried until kept. Permanent failure names the Experiment id and the
  pointer.
- Background Experiment list refresh never blocks Start, Stop, or Spectator.
- Transient failures retry with backoff bounded by time. Permanent failures
  name Experiment id, pack folder, seed, world path, session id, store path,
  or log path.
- If the Experiment cannot be found, the app says so.

Forbidden UI contracts: “click Start again,” “only one start at a time, the
founder must wait,” “drop the session and show an error,” “no queue.”

### Open questions

These do not block the founder contract above. Phase 06 uses the planned
names until a producer Phase 05 response freezes a different spelling, then
calls the producer’s public names without changing founder behavior.

1. Exact default `storePath` shared by Fast Preview Lab and Minecraft Lab.
   The app will use that gitignored local folder, or a founder override, and
   will not keep a second experiment directory.
2. Whether launch inspection is exported as `inspectPackForLaunch` or as
   `explainBiomePack` with an optional biome name. Start Session requires a
   folder-only inspection with `completeForLaunch` / `loadable`.
3. How vanilla launch is represented: a materialized datapack folder, the
   game jar with no overlay, or a documented token. The app will not convert
   a vanilla dump into a datapack on its own.
4. Whether a live Minecraft Session survives the Minecraft Lab process
   exiting, and how Session Status reattaches with `getMinecraftSession`.
5. Exact Minecraft release id for “current targeted release,” chosen at
   implementation from the then-current Java Edition line.
6. Producer time budgets for download, world-ready, spectator wait, stop
   save, pack inspection, and pointer durability. Until those numbers exist,
   world generation may take minutes and is not treated as failure.
7. Whether `cancelQueuedSession` exists. If it does not, a queued Start stays
   queued and runs; the app will not kill processes to invent cancel.
8. Exact handoff URL. The contract is the Experiment id, with an optional
   seed. Query string or CLI argument is an implementation detail.
9. Whether `packContentHash` is available on the pre-start inspection. If it
   is, Session Status and the session pointer record which pack bytes opened.

### Validation the founder can use later

Phase 06 is complete for this customer when the founder can:

1. Open Minecraft Lab on Start Session, with the latest saved Experiment
   already selected when one exists.
2. See an empty-store pack-folder prompt, with no fixture pack shown as saved
   work.
3. Hand off a missing Experiment id and read the named miss.
4. See Runtime Setup name a missing JDK, missing game files, or EULA, with
   Start off.
5. Start a real custom pack and seed, see the Minecraft window, enter
   spectator, and fly.
6. Stop with the world saved, then Reopen the same world path.
7. Start a server and read ports and world path with no game window.
8. Click Start while Stop is saving, see queued, then see the new session
   start.
9. Run the agent CLI: server session, world path, log path, stop, no browser.
10. After a successful Experiment session, see a session history pointer in
    the store, or a named retry still in progress.
11. Confirm no game jar or vanilla dump was written into git.
