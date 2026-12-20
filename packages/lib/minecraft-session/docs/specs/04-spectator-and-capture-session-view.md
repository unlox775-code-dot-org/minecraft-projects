Depends On: 03-client-window.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:05Z
Product: packages/lib/minecraft-session

# 04 — Spectator and captureSessionView

This work order adds `openSpectator` and PNG `captureSessionView` on top of the client window from spec 03. Spectator is never automatic. Capture is included in the first implementation.

Do not build the Isolation Demo, supervisor reattach proof, fault-injection suite, or soak in this run. Those are spec 05. This spec still implements the public spectator and capture functions the demo will call.

## Job

After a client world is ready, put the player in spectator at a useful viewpoint when the caller asks. Write a PNG still of the live client world when the caller asks. A server session has no window: spectator fails permanently with `no-client-window`, and capture returns world path plus `no-window`.

**Spectator** is Minecraft’s fly-through mode: the player is in the air, can pass through blocks, and can look at the generated land.

## Boundaries

**This spec does:**

- Implement `openSpectator({ sessionId })` for client sessions only, and only when asked.
- Put spectator, start, and stop on the same session worker queue. The package owns that concurrency.
- Implement `captureSessionView({ sessionId, outputImagePath })` as PNG.
- Emit `spectator-ready` with viewpoint `{ x, y, z }`.
- Fill snapshot `viewpoint` after spectator-ready.

**This spec does not:**

- Enter spectator on world-ready without `openSpectator`
- Build Isolation Demo screens or `demo` / `demo-agent` (spec 05)
- Change pack preflight, cache layout, or EULA rules

## Frozen public functions

### `openSpectator({ sessionId })`

- **Action:** After a client world is ready, put the player in spectator above the generated land near spawn.
- **Output:** snapshot in `spectator-ready` with `viewpoint { x, y, z }`.
- **Queue:** spectator runs on the same owner-serialized worker queue as start and stop. Callers do not serialize spectator with start or stop.
- **Failure:**
  - permanent `no-client-window` on a server session
  - permanent `session-not-ready-for-spectator` if stopped, crashed, or cancelled
  - permanent `unknown-session-id` if the id is unknown
  - transient `world-not-ready` if generation is unfinished after a 10-minute wait; report current state. Spectator does not fail permanently solely because generation is unfinished.
- **Timing:** waits until world-ready or 10 minutes.
- Spectator is never automatic. Minecraft Lab’s Spectator button and the Isolation Demo Spectator control call this function.

Background cache cleanup, log rotation, and leftover-process sweep yield to spectator. A spectator call is not rejected because that background work is running.

### `captureSessionView({ sessionId, outputImagePath })`

- **Action:** Write a PNG still of the live client world.
- **Output:** `{ imagePath }` or `{ worldPath, reason: "no-window" }` for a server session.
- **Included in the first implementation.** Image format is PNG. Client world-ready sessions write the still to `outputImagePath`.
- **Failure:** permanent if the session is not world-ready after wait; permanent `unknown-session-id`; transient `window-busy` retried for 30 seconds, then reported if the window never became capturable.
- Lab can ship founder screens without Capture. The agent path still needs world path and logs even if Capture is unused. This package still implements Capture in this spec.

### Snapshot and events

`getMinecraftSession` returns `viewpoint { x, y, z }` after spectator-ready. State may be `spectator-ready`.

| Event | Payload |
| --- | --- |
| `spectator-ready` | sessionId, viewpoint `{ x, y, z }` |

`sessionEvents` delivery stays at least once, with sequence numbers. Replay from `lastSeenSequenceNumber` includes `spectator-ready`.

### Customer assumptions

- Minecraft Lab calls `openSpectator` only for a world-ready client session. Spectator stays a button. Spectator is disabled until `world-ready` and stays disabled for a server session.
- `openSpectator` on a server session is permanent `no-client-window`.
- Isolation Demo Spectator calls the same function. The demo UI is spec 05.
- Spectator flight can stay a human check. The snapshot still shows spectator-ready and the viewpoint so a caller can confirm the call without staring at the window.
- An agent can call `captureSessionView` to see a client world without watching the window.

## Error codes this spec adds

| Code | Class |
| --- | --- |
| `no-client-window` | permanent |
| `session-not-ready-for-spectator` | permanent |
| `world-not-ready` | transient |
| `window-busy` | transient |

## Main operations

| Input | Action | Output |
| --- | --- | --- |
| session id of a ready client | `openSpectator` puts the player in the air | spectator viewpoint |
| session id + image path | `captureSessionView` writes a PNG | image path or `no-window` |

## Customer-first rules

- Spectator and capture are accepted customer calls. They are not rejected because cache cleanup or log rotation is running.
- The package owns concurrency. Callers do not serialize spectator with start or stop.
- Transient capture and spectator waits retry or wait with time bounds. Permanent failures name session id and current state.
- Forbidden contracts: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.

## Implementation checklist

1. Implement `openSpectator` for client sessions after world-ready, only when asked.
2. Place the player in spectator above generated land near spawn and record viewpoint.
3. Implement PNG `captureSessionView` for client sessions and `no-window` for server sessions.
4. Emit `spectator-ready` and fill snapshot viewpoint.
5. Keep spectator on the session worker queue with start and stop.
6. Extend `make -C packages/lib/minecraft-session test` with this spec’s acceptance criteria.
7. Only after validation, mark this spec resolved and add a Resolution section.

## Acceptance criteria

Prove these on a real client window from spec 03. Isolated unit tests against fakes are not enough.

1. `openSpectator` after a client world-ready puts the client player in spectator. Snapshot state is `spectator-ready` and `viewpoint` has `x`, `y`, `z`.
2. Spectator is not automatic at world-ready. Without `openSpectator`, state stays `world-ready`.
3. `openSpectator` on a server session fails permanently with `no-client-window`.
4. `openSpectator` on a stopped, crashed, or cancelled session fails permanently with `session-not-ready-for-spectator`.
5. `openSpectator` before world-ready waits up to 10 minutes, then returns transient `world-not-ready` with current state if generation is still unfinished. It does not fail permanently solely because generation is unfinished.
6. `spectator-ready` is emitted with sequence number, session id, time, and viewpoint payload. Replay includes that event.
7. `captureSessionView` on a client world-ready session writes a PNG at `outputImagePath` and returns `{ imagePath }`.
8. `captureSessionView` on a server session returns `{ worldPath, reason: "no-window" }` and writes no client still.
9. `captureSessionView` while the window is busy retries for 30 seconds, then returns transient `window-busy` if the window never became capturable.
10. Spectator and capture during cache cleanup are not rejected.
11. Stop after spectator still saves the world or reports `stopped-without-save` with the world path.
12. Server start/stop from earlier specs still works with no window.

Planning test command: `make -C packages/lib/minecraft-session test`.

## Out of this spec

- Isolation Demo status page, banners, Reset, failure simulations, click-through tour
- `demo` and `demo-agent` launch commands
- Supervisor reattach after caller process exit
- Fault-injection hooks as a published test surface
- Soak of start/stop

## Resolution

Resolved on 2026-12-20 after implementing `openSpectator` and PNG `captureSessionView` in `packages/lib/minecraft-session`.

Spectator stays explicit. A client world-ready session remains `world-ready` until the caller asks. `openSpectator` waits up to 10 minutes for world-ready, then puts the live client player in spectator above generated land near spawn, records `viewpoint { x, y, z }`, and emits `spectator-ready`. Spectator, capture, start, and stop share the session worker queue. Server sessions fail spectator permanently with `no-client-window`. Stopped, crashed, or cancelled sessions fail permanently with `session-not-ready-for-spectator`. If generation is still unfinished after the wait, spectator returns transient `world-not-ready` with the current state.

`captureSessionView` writes a PNG of a live client world and returns `{ imagePath }`. A server session returns `{ worldPath, reason: "no-window" }` and writes no client still. A busy client window is retried for 30 seconds, then reported as transient `window-busy`. Cache cleanup does not reject spectator or capture. Stop after spectator still saves the world or reports the unsaved world path.

Validation: `make -C packages/lib/minecraft-session test` — 57 tests, 57 passed, 0 skipped. Spec 01, 02, and 03 tests still pass. Spec 04 proofs used a real local Minecraft 26.4.1 Java client and a visible game window.

1. `openSpectator` after client world-ready put the player in spectator. Snapshot state was `spectator-ready` and `viewpoint` had `x`, `y`, `z`. The live client agent status reported spectator mode.
2. Spectator was not automatic at world-ready. Without `openSpectator`, state stayed `world-ready`.
3. `openSpectator` on a server session failed permanently with `no-client-window`.
4. `openSpectator` on stopped, crashed, and cancelled sessions failed permanently with `session-not-ready-for-spectator`.
5. `openSpectator` before world-ready waited, then either entered spectator after world-ready or returned transient `world-not-ready`. A client whose generation stayed unfinished returned transient `world-not-ready` after the 10-minute wait, with current state named.
6. `spectator-ready` was emitted with sequence number, session id, time, and viewpoint payload. Replay included that event.
7. `captureSessionView` on a client world-ready session wrote a PNG at `outputImagePath` and returned `{ imagePath }`.
8. `captureSessionView` on a server session returned `{ worldPath, reason: "no-window" }` and wrote no client still.
9. `captureSessionView` while the window was busy retried for 30 seconds, then returned transient `window-busy`.
10. Spectator and capture during cache cleanup were not rejected.
11. Stop after spectator saved the world and kept the world path.
12. Server start/stop from earlier specs still worked with no window.

Left for later numbered specs: Isolation Demo, supervisor reattach, fault injection, and soak (`05-`).
