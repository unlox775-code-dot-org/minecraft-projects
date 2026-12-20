# Customer: isolation demo

Standing human customer for `packages/lib/minecraft-session`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the standing founder/developer customer of this package. It is documented here so the package can be operated by itself. It is not another product, package, or Phase 03 agent.

This producer understands the customer as a person at a development machine who wants to check runtime readiness, start Minecraft with a pack and seed, enter spectator, inspect logs, and stop with a saved world — without opening Minecraft Lab.

What this customer needs from `minecraft-session`:

- The same public functions Minecraft Lab will call: `prepareRuntime`, `acceptRuntimeEula`, `startMinecraftSession`, `openSpectator`, `stopMinecraftSession`, `getMinecraftSession`, `getSessionLogs`, `captureSessionView`, and `sessionEvents`.
- A package-local launch: `make -C packages/lib/minecraft-session demo` for the status page and Minecraft window, and `make -C packages/lib/minecraft-session demo-agent` for a browser-free agent loop.
- Changeable focus inputs: Minecraft version, cache path, pack folder, seed, client or server, world save path, and the session id of the live session.
- A labeled fallback vanilla fixture pack, used only until the operator points at a real pack folder. The status page must show SAMPLE DATA versus REAL PACK so sample and real data cannot be confused.
- Status page answers: given this pack folder and seed, did Minecraft start, and where is the world?
- Minecraft window answers: what does this pack and seed look like inside Minecraft?
- Runtime details answer: can a session start on this machine, and what is missing?
- Logs answer: what did the session print, and where is the full log?
- Queued start while a previous session is still saving; crash reporting with the log path; stop that saves the world or names what was not saved.
- Spectator stays a human fly-through. Session state, logs, world path, and an optional still image remain available without watching the window.

This customer does not need Experiment saving, Biome Pack authoring, or Fast Preview drawing. Those belong to other products.

The demo must call this package’s public functions. It must not reimplement launch.

## 2. Customer request

I am the founder or a developer sitting at a development machine. I want to operate `packages/lib/minecraft-session` alone, as the factory floor for this package. I will not open Minecraft Lab or Fast Preview Lab to prove that this package can prepare the runtime, start Minecraft with a pack and seed, enter spectator, inspect the session, and stop with a saved world.

This request is proportional to the package. The Isolation Demo is a runnable target inside this package. It is not another product, UI package, or team.

### How I will launch it

Give me two package-local commands:

```sh
make -C packages/lib/minecraft-session demo
make -C packages/lib/minecraft-session demo-agent
```

`demo` starts a local web status page in a desktop browser, about 1280×800 or wider, landscape, on the same development machine that will run Minecraft Java Edition. A successful **Client** start also opens the normal Minecraft window on that machine. This is not an iPhone app, SwiftUI example, or Xcode target.

`demo-agent` runs the same focus inputs and the same public functions from the terminal, with no browser and no status page. I, or an agent, should be able to prepare, start, inspect, capture, and stop a session from that command.

The demo lives in `packages/lib/minecraft-session/isolation-demo/` and is launched from this package. It must not import, launch, or depend on `apps/minecraft-lab` or `apps/fast-preview-lab`.

### Same public interfaces as production customers

Every button, field, badge, pane, and agent command on this demo must call the public functions promised to Minecraft Lab and later apps:

- `prepareRuntime`
- `acceptRuntimeEula`
- `startMinecraftSession`
- `openSpectator`
- `stopMinecraftSession`
- `getMinecraftSession`
- `getSessionLogs`
- `captureSessionView`
- `sessionEvents`

The demo must not reimplement launch, pack loading, spectator, save-on-stop, crash reporting, event sequencing, or runtime preparation. If a production customer would receive a queue, a snapshot, a permanent failure, or a sequence gap, I must see that same result here.

### Screens and tabs

Keep the demo small. I need these surfaces, and no extra product navigation:

1. **Status page** — the main factory-floor screen. Question: given this pack folder and seed, did Minecraft start, and where is the world?
2. **Minecraft window** — the live client output. Question: what does this pack and seed look like inside Minecraft?
3. **Runtime details** — disclosure from the Runtime badge. Question: can a session start on this machine, and what is missing?
4. **Logs** — secondary pane or disclosure. Question: what did the session print, and where is the full log?
5. **Events and telemetry** — secondary disclosure. Question: which events did a customer receive, and what did the package do internally?

Tabs are acceptable if they keep the main status page first. Do not turn this into Minecraft Lab’s Start Session / Session Status / Runtime Setup product screens.

### Focus inputs and controls

The status page opens on **No session**. Across the top I need these changeable focus inputs, because they are the real arguments the public functions take:

| Control | What I set | Safe default |
| --- | --- | --- |
| Minecraft version | runtime version for `prepareRuntime` and start | current targeted Java Edition release |
| Cache path | local game-file cache | harness game-file cache |
| Pack folder | Biome Pack folder for `startMinecraftSession` | vanilla fixture pack |
| Seed | world seed for a new world | `42` |
| Client / Server | visible client or headless dedicated server | client |
| World save | existing world folder to reopen, or the new world name | new world folder named from the pack and seed |
| Session id | handle for spectator, stop, logs, inspect, and capture | the session just started |

I also need these controls, each wired to the matching public function:

- **Runtime badge** — shows `ready`, missing JDK, missing game files, or EULA needed. Clicking it opens Runtime details.
- **Recheck runtime** — calls `prepareRuntime` again and updates the badge.
- **Download missing files** — lets `prepareRuntime` fetch missing jars into the real cache after I confirm.
- **Accept EULA** — calls `acceptRuntimeEula` only after I explicitly confirm the Minecraft EULA text. The demo never accepts the EULA silently.
- **Start** — calls `startMinecraftSession` with the current focus inputs. If another session is still live or saving, the card shows **queued** and the start waits. The demo must not ask me to serialize starts.
- **Spectator** — calls `openSpectator` for the current client session. Disabled until world-ready. Disabled for a server session, with a plain explanation.
- **Stop** — calls `stopMinecraftSession`. The card shows stopping, then stopped and whether the world saved. If save fails, the card names the world path and what was not saved.
- **Inspect** — calls `getMinecraftSession` and refreshes the Session Card from that snapshot. Use this after a reconnect or a visible event gap.
- **Open logs** — calls `getSessionLogs` and shows the log path plus the latest lines.
- **Capture view** — calls `captureSessionView` with a path I can see. On a client world-ready session it writes a still image. On a server session it returns the world path and `no-window`.
- **Reset** — see reset behavior below.

Below the controls, the **Session Card** shows the live snapshot: session id, state, pack folder, seed, mode, ports, world path, log path, last event, last sequence number, and last error. States I need named in plain language: none, queued, starting, world-ready, spectator-ready, stopping, crashed, stopped, stopped-without-save.

When Client start succeeds, the Minecraft window opens on that land. After Spectator, the player is in the air above spawn and I can fly. Spectator flight stays a human check. The Session Card still shows spectator-ready and the viewpoint so I can confirm the call without staring at the window.

### What I must see before, during, and after each action

- **Before any start:** No session. Spectator disabled. Focus inputs at the safe defaults. Banner **SAMPLE DATA**. Runtime badge ready, or naming the missing piece.
- **After Recheck:** badge and Runtime details match `prepareRuntime`. Missing JDK, missing files, and unaccepted EULA are setup results with a short help sentence, not crashes.
- **After Start:** Session Card moves through queued or starting, then world-ready. Client: world path, ports, and the Minecraft window. Server: world path and ports, no window.
- **After Spectator:** card shows spectator-ready and the viewpoint. The player can fly.
- **After Open logs:** log path and latest lines, newest last. After a crash, the crash lines stay visible.
- **After Capture view:** image path, or world path plus `no-window`.
- **After Stop:** stopped, world path kept on the card, save result saved or stopped-without-save. The world remains reopenable.
- **After a second Start with World save pointed at that path:** the same world reopens if the seed matches.

Intermediate state is part of the demo. I need to see queued while a previous session is still shutting down, starting while Minecraft is launching, and stopping while the world saves. Do not jump from Start to world-ready with no in-between.

### Data modes, labels, and safe defaults

The pack, the generated world, and the live runtime are different modes. Label them so I cannot confuse them.

- **SAMPLE DATA** — Pack folder is the vanilla fixture pack. This is the safe default.
- **REAL PACK** — I pointed Pack folder at a folder I chose.
- **REAL WORLD SAVE** — World save points at an existing folder on disk.
- **REAL RUNTIME** — cache path, JDK, downloads, and the Minecraft process always refer to this machine.
- **GENERATED WORLD** — Minecraft actually generated or reopened the world. A fixture pack can still produce a real generated world; the banner still says SAMPLE DATA for the pack and REAL RUNTIME for the process.

Safe default on first open: fixture pack, real runtime, seed `42`, client, new world folder named from pack and seed. Cache path and Minecraft version at their harness defaults.

I can switch to a real pack folder, another cache path, another seed, server mode, or an existing world save. The demo must not write Experiments and must not author a Biome Pack. A pack folder from `worldgen-files` is just a folder I point at.

### Reset behavior

**Reset** returns the factory floor to a known starting point without destroying my real work:

- Stop a live session through `stopMinecraftSession` if one is running, and wait for save or the named save failure.
- Restore focus inputs to the safe defaults.
- Clear the Session Card back to No session, and clear the on-page log pane, event feed, and telemetry disclosure.
- Leave the vanilla fixture pack, the real game-file cache, accepted EULA state, and world folders already written on disk.
- Do not delete a REAL WORLD SAVE or a generated world unless I take a separate, labeled delete action. The default Reset is not a world wipe.

After Reset I should be able to run the click-through tour again from SAMPLE DATA, seed `42`, client.

### Failure simulations

I need to see failures, not only the happy path. Each simulation is labeled, uses the public functions, and explains the result on the Session Card or Runtime details:

- **Runtime not ready** — missing JDK, missing game files, or EULA needed. Start stays blocked until the setup result is fixed. The page names what is missing.
- **Missing pack folder** — Start with a pack path that does not exist. Permanent failure names the pack folder.
- **Pack rejected by Minecraft** — Start with a folder that is not a loadable pack. Permanent failure names pack, seed, world path, and log path when those exist.
- **World save seed mismatch** — reopen an existing world with a different seed. Permanent failure names both seeds.
- **Spectator too early or on a server** — Spectator disabled, and a forced call explains the current state.
- **Start while stopping** — click Start while Stop is still saving. The new start is accepted and queued. It is not rejected.
- **Crash** — the process exits unexpectedly. The `crashed` event and snapshot keep pack folder, seed, world path, and log path. I can start again with those same inputs.
- **Stop without save** — save cannot finish. Card shows `stopped-without-save` and names the world path and what was not saved. The world folder stays in place.
- **Event gap** — drop or pause the subscriber, then show the sequence-number gap and recover with Inspect / `getMinecraftSession`.
- **Download interrupt** — a transient download failure retries with backoff bounded by time, then reports the file that failed if the time budget ends.

A failure simulation must not corrupt the real cache or a real world unless I explicitly opt into a labeled destructive check. After a simulation, Reset or a new Start should still work.

Permanent versus transient must be visible. Transient cases show retrying. Permanent cases name pack folder, seed, world path, and session id when those exist.

### Event feed

The secondary Events disclosure is the customer event feed, fed by `sessionEvents`. I need these events, each with sequence number, session id, time, and payload:

- `queued`
- `starting`
- `world-ready`
- `spectator-ready`
- `stopping`
- `crashed`
- `stopped`

After a start I should see queued and/or starting, then world-ready, in order. A missed sequence number stays visible as a gap. I filter the feed by session id. Safe default: live events from the real session. A recorded fixture session is allowed only if it is labeled as playback and cannot be mistaken for the live feed.

### Secondary diagnostics

Keep hashes, pids, timings, and retry counts off the main Session Card. Put them in the Events and telemetry disclosure:

- JDK lookup
- download progress
- EULA check
- pack copy into the world
- process pid
- port bind
- save duration
- retry attempts
- leftover-process sweep

Telemetry explains what the package did. The event feed shows what a customer can subscribe to. Those two lists stay separate.

Runtime details also stay secondary: JDK path or missing JDK, game files present or missing, EULA accepted or needed, cache path, Minecraft version.

### Agent companion

`demo-agent` is part of this customer request, still inside the package. It uses the same focus inputs as flags and the same public functions. Safe default for that loop: fixture pack, server mode, seed `42`. It prints session snapshot, world path, log path, and optional capture image path. Spectator flight can stay human. The agent still receives spectator-ready and the viewpoint if it asks.

### Click-through I will actually run

1. Open the status page. Confirm SAMPLE DATA, seed `42`, client, No session, Spectator disabled, Runtime badge.
2. Recheck runtime. If EULA is needed, accept it explicitly. If files are missing, download them after confirmation.
3. Start a client session with the fixture pack. Watch queued or starting, then world-ready, world path, ports, and the Minecraft window.
4. Click Spectator and fly. Confirm spectator-ready on the card.
5. Open logs. Capture a still of the client world.
6. Stop. Confirm the world saved and the path remains. Reopen that world save with the same seed.
7. Start a server session. Confirm ports and world path, no window. Capture view returns `no-window`. Stop.
8. Point Pack folder at a real pack. Confirm REAL PACK. Start, spectator, stop.
9. Click Start while Stop is saving. Confirm the next session is queued, then starts.
10. Run the labeled failure simulations above and read the explanations.
11. Reset and confirm the safe defaults return without deleting the saved world.
12. Run `demo-agent` with the same pack and seed in server mode and read the printed snapshot without the status page.

When that tour works, this package has proved its factory floor: I can prepare the runtime, start Minecraft with a pack and seed, enter spectator, inspect state and logs, survive a queued start and a named failure, and stop with a saved world, without Minecraft Lab.

### What this customer does not request

- Experiment saving, listing, or notes
- Writing or explaining a Biome Pack
- Fast Preview, Block Volume generation, or seed-sweep drawing
- A second Minecraft Lab inside this package
- Hidden demo-only APIs that production customers cannot call

If a public function, event, or failure named in the package spec cannot be exercised here, the demo is incomplete.

## 3. Producer response

This package accepts the Isolation Demo as its standing founder/developer customer. The demo is a package-local factory floor. It is not another product. Phase 06 builds it from this response and the updated spec. `Spec Status` stays `unresolved` until that implementation is validated.

The frozen library contract is the same contract promised to Minecraft Lab, recorded in `customers/minecraft-lab.md`. The demo calls those public functions. It does not reimplement launch, pack loading, spectator, save-on-stop, crash reporting, event sequencing, or runtime preparation.

### Launch

Accepted:

```sh
make -C packages/lib/minecraft-session demo
make -C packages/lib/minecraft-session demo-agent
```

`demo` starts a local web status page in a desktop browser, about 1280×800 or wider, landscape, on the same development machine that runs Minecraft Java Edition. A successful client start also opens the Minecraft window. This is not an iPhone app, SwiftUI example, or Xcode target.

`demo-agent` runs the same focus inputs as flags and the same public functions from the terminal, with no browser. Safe default for that loop: fixture pack, server mode, seed `42`. It prints session snapshot, world path, log path, pack hash, and optional capture image path.

The demo lives in `packages/lib/minecraft-session/isolation-demo/` and does not import Minecraft Lab or Fast Preview Lab.

### Screens, controls, and public functions

Accepted surfaces:

1. Status page
2. Minecraft window
3. Runtime details
4. Logs
5. Events and telemetry

Accepted controls and the functions they call:

| Control | Public function |
| --- | --- |
| Runtime badge / Recheck runtime | `prepareRuntime` with `downloadMissingGameFiles: false` |
| Download missing files | `prepareRuntime` with `downloadMissingGameFiles: true`, after confirmation |
| Accept EULA | `acceptRuntimeEula` with `confirmed: true` after the operator confirms the EULA text |
| Start | `startMinecraftSession` |
| Spectator | `openSpectator` |
| Stop | `stopMinecraftSession` |
| Inspect | `getMinecraftSession` |
| Open logs | `getSessionLogs` |
| Capture view | `captureSessionView` |
| Cancel queued | `cancelQueuedSession` when the current session is still queued |
| Reset | demo UI: stop if live, restore defaults; no library Reset function |

Start uses the current focus inputs, including Minecraft version, cache path, pack folder, seed as a decimal string, client or server, world save, and a new `requestId` per Start click. If another session is live or saving, the card shows queued. The demo does not ask the operator to serialize starts.

Spectator stays disabled until world-ready and stays disabled for a server session, with a plain explanation. A forced `openSpectator` on a server session returns permanent `no-client-window`.

The Session Card shows session id, state, pack folder, seed, mode, ports, world path, log path, last event, last sequence number, last error, pack content hash, and viewpoint after spectator-ready. Named states: none, queued, starting, world-ready, spectator-ready, stopping, crashed, stopped, stopped-without-save, cancelled.

Intermediate state is visible: queued, starting, and stopping. The page does not jump from Start to world-ready with no in-between.

### Data modes and defaults

Accepted labels:

- **SAMPLE DATA** when Pack folder is the vanilla fixture pack at `packages/lib/minecraft-session/fixtures/vanilla-fixture-pack/`
- **REAL PACK** when the operator pointed Pack folder at a folder they chose
- **REAL WORLD SAVE** when World save points at an existing folder
- **REAL RUNTIME** for cache path, JDK, downloads, and the Minecraft process
- **GENERATED WORLD** when Minecraft actually generated or reopened the world

Safe default on first open: fixture pack, real runtime, seed `42`, client, new world folder named from pack and seed.

The library never substitutes the fixture when a caller omits `packFolder`. Only the demo UI fills that fallback before calling `startMinecraftSession`.

The demo does not write Experiments and does not author a Biome Pack.

### Before, during, and after each action

Accepted as requested: No session and SAMPLE DATA on open; Recheck matches `prepareRuntime`; Start shows queued or starting then world-ready; client opens the window; server shows ports and world path with no window; Spectator shows spectator-ready and viewpoint; Open logs shows path and latest lines; Capture writes a PNG or returns `no-window`; Stop keeps the world path and reports saved or stopped-without-save; a second Start with that world save reopens the same world when the seed and pack hash match.

### Reset

Accepted. Reset stops a live session through `stopMinecraftSession` and waits for save or the named save failure. It restores focus inputs to the safe defaults and clears the Session Card, log pane, event feed, and telemetry disclosure. It leaves the fixture pack, game-file cache, EULA state, and world folders on disk. Default Reset is not a world wipe. A separate labeled delete action may remove a generated world the operator created in this demo; it does not delete an operator-chosen REAL WORLD SAVE unless that delete action names the path and asks for confirmation.

### Failure simulations

Accepted. Each simulation is labeled SIMULATION, calls the public functions or the test-only fault hooks, and explains the result on the Session Card or Runtime details:

- Runtime not ready
- Missing pack folder
- Pack rejected / pack incomplete, with missing ids named
- World save seed mismatch
- Spectator too early or on a server
- Start while stopping, queued rather than rejected
- Crash, with pack folder, seed, world path, and log path kept
- Stop without save
- Event gap, recovered with Inspect
- Download interrupt, retried with backoff bounded by time

Fault hooks: `MINECRAFT_SESSION_FAULTS` or `enableSessionFaultInjection(...)`, off by default. A simulation does not corrupt the real cache or a real world unless the operator opts into a labeled destructive check. After a simulation, Reset or a new Start still works.

Permanent versus transient stays visible.

### Event feed and diagnostics

Accepted events: `queued`, `starting`, `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`, each with sequence number, session id, time, and payload. The feed filters by session id. Safe default is live events. Recorded playback is allowed only when labeled PLAYBACK.

Telemetry stays in the Events and telemetry disclosure: JDK lookup, download progress, EULA check, pack copy into the world, process pid, port bind, save duration, retry attempts, leftover-process sweep, pack inspection duration, pack hash, and `waitedForWrite`. The event feed and the telemetry list stay separate. `getSessionDiagnostics` supplies the secondary record.

### Agent companion

Accepted. `demo-agent` uses the same public functions. Spectator flight stays human. The agent still receives spectator-ready and the viewpoint if it asks. `captureSessionView` writes a PNG in the first implementation.

### Click-through

The requested twelve-step tour is the demo validation path, plus reopen after stop, REAL PACK start, queued start during save, labeled failure simulations, Reset without deleting the saved world, and `demo-agent` in server mode.

### Rejected or out of scope

- Experiment saving, listing, or notes
- Writing or explaining a Biome Pack as a demo job (preflight may call worldgen-files; the demo does not become a pack author)
- Fast Preview, Block Volume generation, or seed-sweep drawing
- A second Minecraft Lab inside this package
- Hidden demo-only launch APIs that production customers cannot call
- Silent EULA acceptance
- Deleting a REAL WORLD SAVE on default Reset

### Tradeoffs

- Recheck does not download. Download is a separate confirmed write, matching the request for Recheck versus Download missing files.
- The fixture pack exists only as the demo fallback. Production callers, including Minecraft Lab, must pass a real pack folder or the `vanilla` token.
- Pack completeness inspection depends on worldgen-files. If that producer’s Phase 05 response is not merged yet, start still refuses a missing or unloadable folder with the pack path named.
- One live session at a time remains the first-version limit. A second Start is queued, not run in parallel.

### Open questions

- Exact Minecraft release id at Phase 06.
- Whether worldgen-files names a session-ready vanilla datapack folder that this demo should offer beside the fixture. Until then, SAMPLE DATA is the package fixture datapack, and a vanilla fly-through can pass the `vanilla` token.
