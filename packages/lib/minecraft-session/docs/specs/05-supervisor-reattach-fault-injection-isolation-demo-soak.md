Depends On: 01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md, 02-pack-preflight-copy-seed-hash-reopen.md, 03-client-window.md, 04-spectator-and-capture-session-view.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:05Z
Product: packages/lib/minecraft-session

# 05 — Supervisor reattach, fault injection, Isolation Demo, and soak

This work order finishes the first implementation of `packages/lib/minecraft-session`. Specs 01–04 built runtime, server sessions, pack preflight, client window, spectator, and capture. This spec adds a package-owned local supervisor so a live session survives the library caller process exiting, test-only fault injection, the package-local Isolation Demo, `demo` / `demo-agent`, and concurrency plus soak proofs across the real package boundary.

Do not implement Minecraft Lab screens. Do not edit customer documents in this run; the frozen customer contract is already in `customers/minecraft-lab.md` and `customers/00-isolation-demo.md`.

## Job

A live session survives the library caller process exiting. On-disk session records under `<cachePath>/sessions/` and a package-owned local supervisor make reattach possible. After the caller restarts, `getMinecraftSession({})` or `getMinecraftSession({ sessionId })` describes the live session so Session Status can reattach, resubscribe to `sessionEvents`, and call stop or spectator. The Minecraft client window, if it was a client session, stays owned by that supervisor.

The Isolation Demo is this package’s factory floor. It calls the same public functions production customers call. It does not reimplement launch, spectator, or stop.

## Supervisor and reattach

- This package owns a local session supervisor that can outlive a single library caller process.
- Session snapshots, event logs, and process logs live under `<cachePath>/sessions/`.
- A live Minecraft session **survives** the Minecraft Lab process exiting, and survives the Isolation Demo or test process exiting.
- Omitting `sessionId` on `getMinecraftSession` returns the live session, or the most recent session if none is live, or `state: "none"`.
- Sequence numbers remain strictly increasing per supervisor process. Replay from `lastSeenSequenceNumber` still works after reattach.
- After reattach, stop still saves the world or reports `stopped-without-save`. Spectator still works on a reattached client session.
- Session process state, ports, and logs remain readable after a crash so a caller can recover.

## Test-only fault injection

`enableSessionFaultInjection({ delayStopSaveMs, crashAfterReady, interruptDownload, dropEventSubscriber, failWorldSave })` and env `MINECRAFT_SESSION_FAULTS`. Off by default. Used by Isolation Demo labeled simulations and by Lab integration tests.

Hooks:

- delay stop-save so a second start queues
- crash the session process
- interrupt a download
- drop an event subscriber
- fail a world save

A simulation does not corrupt the real cache or a real world unless the operator opts into a labeled destructive check. After a simulation, Reset or a new Start still works.

Lab integration tests call the public library, not a private Minecraft spawn path.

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

The demo calls the package public functions. It does not reimplement launch, pack loading, spectator, save-on-stop, crash reporting, event sequencing, or runtime preparation. It does not import, launch, or depend on `apps/minecraft-lab` or `apps/fast-preview-lab`.

### Public functions the demo calls

- `prepareRuntime`
- `acceptRuntimeEula`
- `startMinecraftSession`
- `openSpectator`
- `stopMinecraftSession`
- `getMinecraftSession`
- `getSessionLogs`
- `captureSessionView`
- `sessionEvents`
- `getSessionDiagnostics`
- `cancelQueuedSession`

If a production customer would receive a queue, a snapshot, a permanent failure, or a sequence gap, the demo shows that same result.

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

The library never substitutes the fixture when a caller omits `packFolder`. Only the demo UI fills that fallback before calling `startMinecraftSession`.

### Data mode and visual labels

Safe default: **fixture pack + real local runtime**.

- **SAMPLE DATA** when Pack folder is the vanilla fixture pack.
- **REAL PACK** when Pack folder is an operator-chosen folder.
- **REAL WORLD SAVE** when World save points at an existing folder on disk.
- **REAL RUNTIME** for cache path and Minecraft process state.
- **GENERATED WORLD** when Minecraft actually generated or reopened the world.

A fixture pack can still produce a real generated world; the banner still says SAMPLE DATA for the pack and REAL RUNTIME for the process.

The demo does not write Experiments and does not author a Biome Pack. A pack folder from `worldgen-files` is a folder the operator points at.

### Isolation Demo screens

#### Screen: Status page (main)

- **Question:** Given this pack folder and seed, did Minecraft start, and where is the world?
- **What appears:** Focus Bar; Runtime badge; SAMPLE DATA or REAL PACK banner; Session Card; latest log lines.
- **Main controls:** Recheck runtime, Download missing files, Accept EULA, Start, Spectator, Stop, Inspect, Open logs, Capture view, Cancel queued, Reset.
- **After Start:** queued or starting, then world-ready with world path and ports. A client start also opens the Minecraft window.
- **Data mode:** fixture pack default or real pack folder. Runtime is real.
- Intermediate state is visible: queued, starting, and stopping. The page does not jump from Start to world-ready with no in-between.

Control mapping:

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

#### Screen: Minecraft window (client output)

- **Question:** What does this pack and seed look like inside Minecraft?
- **Data mode:** real live session.

#### Screen: Runtime details

- **Question:** Can a session start on this machine, and what is missing?
- **Controls:** Recheck runtime; Download missing files; Accept EULA with explicit confirmation.
- Missing JDK, missing files, and unaccepted EULA are setup results with a short help sentence, not crashes.

#### Screen: Logs (secondary)

- **Question:** What did the session print, and where is the full log?
- Latest lines, newest last. After a crash, the crash lines stay visible.

#### Screen: Events and telemetry (secondary disclosure)

- **Question:** Which events did customers receive, and what did the package do internally?
- Live events by default. PLAYBACK labeling if a recorded fixture session is loaded.
- Events: `queued`, `starting`, `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`, each with sequence number, session id, time, and payload. Filter by session id.
- Telemetry stays separate from the event feed: JDK lookup, download progress, EULA check, pack copy into the world, process pid, port bind, save duration, retry attempts, leftover-process sweep, pack inspection duration, pack hash, and `waitedForWrite`. `getSessionDiagnostics` supplies the secondary record.
- Hashes, pids, timings, and retry counts stay off the main Session Card.

Tabs are acceptable if they keep the main status page first. Do not turn this into Minecraft Lab’s Start Session / Session Status / Runtime Setup product screens.

### Before, during, and after each action

- **Before any start:** No session. Spectator disabled. Focus inputs at the safe defaults. Banner **SAMPLE DATA**. Runtime badge ready, or naming the missing piece.
- **After Recheck:** badge and Runtime details match `prepareRuntime`.
- **After Start:** Session Card moves through queued or starting, then world-ready. Client: world path, ports, and the Minecraft window. Server: world path and ports, no window.
- **After Spectator:** card shows spectator-ready and the viewpoint. The player can fly.
- **After Open logs:** log path and latest lines, newest last.
- **After Capture view:** image path, or world path plus `no-window`.
- **After Stop:** stopped, world path kept on the card, save result saved or stopped-without-save. The world remains reopenable.
- **After a second Start with World save pointed at that path:** the same world reopens if the seed and pack hash match.

### Agent companion

- `demo-agent` safe default: fixture pack, server mode, seed `"42"`.
- Uses the same focus inputs as flags and the same public functions, with no browser and no status page.
- Prints snapshot, world path, log path, pack hash, and optional PNG path.
- Spectator flight can stay a human check. The agent still receives spectator-ready and the viewpoint if it asks.

### Reset

Reset stops a live session through `stopMinecraftSession` if one is running, and waits for save or the named save failure. It restores focus inputs to the safe defaults and clears the Session Card, log pane, event feed, and telemetry disclosure. It leaves the vanilla fixture pack, the real game-file cache, accepted EULA state, and world folders already written on disk. Default Reset is not a world wipe. A separate labeled delete action may remove a generated world the operator created in this demo; it does not delete an operator-chosen REAL WORLD SAVE unless that delete action names the path and asks for confirmation.

After Reset the operator can run the click-through tour again from SAMPLE DATA, seed `42`, client.

### Failure simulations

Each simulation is labeled SIMULATION, calls the public functions or the test-only fault hooks, and explains the result on the Session Card or Runtime details:

- **Runtime not ready** — missing JDK, missing game files, or EULA needed. Start stays blocked until the setup result is fixed. The page names what is missing.
- **Missing pack folder** — Start with a pack path that does not exist. Permanent failure names the pack folder.
- **Pack rejected by Minecraft / pack incomplete** — Start with a folder that is not a loadable pack. Permanent failure names pack, seed, world path, and log path when those exist. Incomplete packs name missing ids.
- **World save seed mismatch** — reopen an existing world with a different seed. Permanent failure names both seeds.
- **Spectator too early or on a server** — Spectator disabled, and a forced call explains the current state.
- **Start while stopping** — click Start while Stop is still saving. The new start is accepted and queued. It is not rejected.
- **Crash** — the process exits unexpectedly. The `crashed` event and snapshot keep pack folder, seed, world path, and log path. The operator can start again with those same inputs.
- **Stop without save** — save cannot finish. Card shows `stopped-without-save` and names the world path and what was not saved. The world folder stays in place.
- **Event gap** — drop or pause the subscriber, then show the sequence-number gap and recover with Inspect / `getMinecraftSession`.
- **Download interrupt** — a transient download failure retries with backoff bounded by time, then reports the file that failed if the time budget ends.

Permanent versus transient must be visible. Transient cases show retrying. Permanent cases name pack folder, seed, world path, and session id when those exist.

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

An agent can call every public function with the same focus inputs. Spectator flight can stay a human check. Session state, logs, and world path are headless. `captureSessionView` writes a PNG of a client world.

## Customer-first rules this spec must prove

- A start request is accepted and queued. It is not rejected because a previous session is saving, because cache cleanup is running, or because logs are rotating.
- Background work (cache cleanup, log rotation, leftover-process sweep) yields to start, spectator, and stop.
- The package owns concurrency. Callers do not lock, wait, or serialize starts themselves.
- A world save on stop is kept, or stop waits and retries until the save finishes. If the save cannot finish, stop reports exactly which world path was not saved.
- A crash keeps the pack folder, seed, world path, and log path.
- Transient failures retry with backoff bounded by time. Permanent failures name the pack folder, seed, world path, and session id when those exist.
- Events are delivered at least once. A subscriber that sees a gap asks `getMinecraftSession` for the current snapshot.
- Forbidden contracts: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.
- This package never substitutes a fixture pack when `packFolder` is omitted.

## Make targets

Add or complete:

```sh
make -C packages/lib/minecraft-session demo
make -C packages/lib/minecraft-session demo-agent
make -C packages/lib/minecraft-session test
make -C packages/lib/minecraft-session test-integration
```

Keep the fixture pack inside the package. Do not commit Minecraft jars, assets, or vanilla data dumps.

## Implementation checklist

1. Implement the local session supervisor and on-disk session records so a live session survives caller process exit.
2. Prove reattach with `getMinecraftSession({})` and `sessionEvents` replay.
3. Add `enableSessionFaultInjection` and `MINECRAFT_SESSION_FAULTS`, off by default.
4. Build the Isolation Demo status page, Minecraft-window client path, SAMPLE DATA / REAL PACK banners, Reset, failure simulations, logs, and telemetry disclosures.
5. Add `demo`, `demo-agent`, `test`, and `test-integration`.
6. Run the validation steps below, including concurrency, fault-injection, and a short soak of start/stop.
7. Update this package README interface section if any frozen name changes during implementation. This resplit job does not edit the README.
8. Only after validation, mark this spec resolved and add a Resolution section.

## Acceptance criteria

Phase 06 proves these across the real package boundary, including the Isolation Demo calling the public functions. Isolated unit tests against fakes are not enough for the durability claims.

1. Lab-process or caller-process restart: Minecraft keeps running; `getMinecraftSession({})` reattaches; events can be resubscribed; stop still saves.
2. Crash a session: `crashed` event includes log path; pack folder and seed remain on the snapshot.
3. Stop save failure reports `stopped-without-save` and the world path. The world folder stays on disk.
4. Event sequence numbers increase; a forced subscriber drop can recover via `getMinecraftSession`.
5. Cache cleanup during a start does not reject or drop the start.
6. Start while Stop is saving: the new start is queued, then runs.
7. Two overlapping starts: both accepted; the second stays queued until the first stops.
8. Agent path: `demo-agent` starts a server session, prints snapshot and logs, stops, without a browser.
9. Isolation Demo banner: fixture pack shows SAMPLE DATA; a chosen folder shows REAL PACK.
10. Isolation Demo click-through tour steps 1–12 succeed on a development machine.
11. Isolation Demo Reset restores safe defaults and leaves the saved world on disk.
12. Labeled failure simulations run without corrupting the real cache or a real world, unless a labeled destructive check is opted into.
13. Seed `"9223372036854775807"` survives start, snapshot, events, crash, and reopen.
14. Same `requestId` does not queue a second world.
15. Omitting `packFolder` on the library call fails with `pack-folder-required` and does not load the fixture. The demo UI may fill the fixture path before calling start.
16. Concurrency, fault-injection, and a short soak of start/stop without losing a world save or dropping a queued start.
17. `make -C packages/lib/minecraft-session demo` opens the status page. A successful client start also opens the Minecraft window.
18. After stop or crash, world path and log path remain readable.
19. `mode: "server"` runs with no display for the agent path.

Planning test commands: `make -C packages/lib/minecraft-session test` and `make -C packages/lib/minecraft-session test-integration`.

## Combined validation map

These Phase 05 validation steps are covered by the numbered specs as follows:

| Combined validation | Spec |
| --- | --- |
| 1 prepareRuntime missing JDK | 01 |
| 2 download with time-bounded retry | 01, 05 interrupt simulation |
| 3 start without EULA | 01 |
| 4 client fixture start, window opens | 03, 05 demo |
| 5 openSpectator after world-ready | 04 |
| 6 stop saves; reopen loads | 01, 03, 05 |
| 7 server mode ports, no window | 01, 05 |
| 8 crash keeps pack, seed, log path | 01, 05 |
| 9 start while stop saving queues | 01, 05 |
| 10 two overlapping starts | 01, 05 |
| 11 custom pack REAL PACK | 02, 05 |
| 12 seed mismatch names both seeds | 02 |
| 13 stopped-without-save | 01, 05 |
| 14 event gap recover | 01, 05 |
| 15 cache cleanup during start | 01, 05 |
| 16 demo-agent server path | 05 |
| 17 SAMPLE DATA / REAL PACK banners | 05 |
| 18 omit packFolder | 01, 05 |
| 19 large seed round-trip | 01, 02, 05 |
| 20 reattach after process restart | 05 |
| 21 same requestId | 01 |
| 22 world-pack-mismatch | 02 |
| 23 concurrency, fault-injection, soak | 05 |

## Open questions carried forward

- Exact Minecraft release id for “current targeted release” is chosen at implementation from the then-current Java Edition release line.
- Whether worldgen-files names a session-ready vanilla datapack folder that this demo should offer beside the fixture. Until then, SAMPLE DATA is the package fixture datapack, and a vanilla fly-through can pass the `vanilla` token.
- If `chunk-sampler` freezes a different default cache path, both packages adopt one path before founder Runtime Setup ships. Target: `~/.cache/minecraft-projects/game-files`.

## Resolution

Resolved on 2026-12-20 after implementing the package-owned session supervisor, reattach, test-only fault injection, Isolation Demo, and soak proofs in `packages/lib/minecraft-session`.

A detached supervisor owns each cache. Session snapshots, event logs, and process logs live under `<cachePath>/sessions/`. A live Minecraft session survives the library caller exiting. After restart, `getMinecraftSession({})` or `getMinecraftSession({ sessionId })` reattaches, `sessionEvents` can replay from `lastSeenSequenceNumber`, and stop still saves or reports `stopped-without-save`. Spectator still works on a reattached client session. `getMinecraftSession({ cachePath })` stays on that cache.

`enableSessionFaultInjection` and `MINECRAFT_SESSION_FAULTS` are off by default. The Isolation Demo status page and `demo-agent` call the public functions. Fixture pack shows SAMPLE DATA; a chosen folder shows REAL PACK. Reset restores safe defaults and leaves saved worlds on disk.

Validation: `make -C packages/lib/minecraft-session test` — 78 tests, 78 passed, 0 skipped. `make -C packages/lib/minecraft-session test-integration` — 21 tests, 21 passed. Isolation Demo click-through tour steps 1–12 succeeded on this development machine, including a client window, spectator-ready, PNG capture, REAL PACK start, queued start while stopping, labeled simulations, Reset, and `demo-agent`. `make -C packages/lib/minecraft-session demo` served the status page.

1. Caller-process restart kept Minecraft running; `getMinecraftSession` reattached; events replayed; stop saved the world.
2. A crashed session kept pack folder, seed, world path, and log path; the `crashed` event included the log path.
3. Stop save failure reported `stopped-without-save` and kept the world folder.
4. Event sequence numbers increased; a forced subscriber drop recovered via `getMinecraftSession`.
5. Cache cleanup during a start did not reject or drop the start.
6. Start while stop was saving was queued, then ran.
7. Two overlapping starts were both accepted; the second stayed queued until the first stopped.
8. `demo-agent` started a server session, printed snapshot and logs, and stopped without a browser.
9. Isolation Demo banners showed SAMPLE DATA for the fixture pack and REAL PACK for a chosen folder.
10. Isolation Demo click-through tour steps 1–12 succeeded.
11. Reset restored safe defaults and left the saved world on disk.
12. Labeled failure simulations ran without wiping the real cache.
13. Seed `"9223372036854775807"` survived start, snapshot, events, crash, and reopen.
14. Same `requestId` did not queue a second world.
15. Omitting `packFolder` failed with `pack-folder-required` and did not load the fixture.
16. Concurrency, fault-injection, and a short soak of start/stop kept every world save and queued start.
17. `make demo` opened the status page; a successful client start opened the Minecraft window.
18. After stop or crash, world path and log path remained readable.
19. `mode: "server"` ran with no display for the agent path.
