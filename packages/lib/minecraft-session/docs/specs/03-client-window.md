Depends On: 01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md, 02-pack-preflight-copy-seed-hash-reopen.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:05Z
Product: packages/lib/minecraft-session

# 03 — Client window

This work order adds `mode: "client"` to `startMinecraftSession`. A client session starts Minecraft with a game window the founder can fly in. Pack preflight, copy, seed/hash reopen, runtime, EULA, queue, stop-with-save, logs, and events already exist from specs 01 and 02.

Do not implement spectator, `captureSessionView`, the Isolation Demo, or soak in this run. Spectator stays a later explicit call. A client world-ready session leaves the player in the default join state until spec 04.

## Job

Start a **client** Minecraft Session: a local Minecraft world loaded with a chosen pack and seed, with a visible game window. Return a session id immediately, then ports and world path. Stop still saves the world or reports exactly what was not saved.

**Client session** means Minecraft starts with a game window the founder can fly in. The Minecraft window is the live client output. Question that window answers: what does this pack and seed look like inside Minecraft?

This package is the in-game truth check. Fast Preview without a client window stays in `apps/fast-preview-lab` and `packages/lib/chunk-sampler`.

## Boundaries

**This spec does:**

- Implement `startMinecraftSession` with `mode: "client"`.
- Open the Minecraft Java client window on the same development machine when client start succeeds.
- Apply the same pack preflight, copy, seed, `requestId`, queue, stop, crash, snapshot, logs, and event rules as the server path.
- Keep one live session at a time across client and server. A client start while a server session is live or stopping is accepted and queued, and the reverse is also true.

**This spec does not:**

- Enter spectator automatically or implement `openSpectator` (spec 04)
- Write a PNG with `captureSessionView` (spec 04)
- Build the Isolation Demo status page (spec 05)
- Own Minecraft Lab founder screens

## Frozen client start contract

`startMinecraftSession({ packFolder, seed, mode, worldSavePath?, minecraftVersion?, cachePath?, requestId? })`

- `mode: "client"` launches the Minecraft Java client with the prepared runtime, accepted EULA, chosen pack, and seed.
- Immediate output is unchanged: `{ sessionId, state: "queued" | "starting", packFolder, seed, mode, requestId, minecraftVersion, cachePath }`.
- Later snapshot: ports, world path, pack hash, state `world-ready`. Client `ports.game` is optional if unused. RCON passwords are omitted.
- A successful client start opens the Minecraft window on that same machine. Data mode of that window is a real live session.
- Session id within 1 second. First world-ready may take several minutes and is not treated as failure. After 10 minutes still generating, snapshot stays `starting` with transient `world-still-generating`. The session continues.
- Start does not download game files. Runtime not ready fails permanently with `runtime-not-ready`.
- Pack rules from spec 02 apply unchanged: required `packFolder`, inspect, copy, hash, seed/hash reopen checks, no fixture substitution.
- Same `requestId` returns the existing session and does not queue a second world.
- Client and server share the single-session worker queue from spec 01. Callers do not serialize starts.
- Stop, crash, cancel, logs, diagnostics, and `sessionEvents` work for client sessions the same way they work for server sessions. Crash keeps pack folder, seed, world path, and log path.
- `getMinecraftSession` snapshot `mode` is `client` for these sessions.

### Events

Client sessions emit the same events as server sessions:

| Event | Payload |
| --- | --- |
| `queued` | sessionId, packFolder, seed, mode, requestId |
| `starting` | sessionId, mode, packFolder, seed, minecraftVersion |
| `world-ready` | sessionId, worldPath, ports, mode, packContentHash |
| `stopping` | sessionId, worldPath |
| `crashed` | sessionId, logPath, packFolder, seed, worldPath |
| `stopped` | sessionId, worldPath, saveResult (`saved` \| `not-saved` \| `cancelled`) |

`spectator-ready` is spec 04.

### Customer-first rules

- A client start is accepted and queued. It is not rejected because a previous session is saving, because cache cleanup is running, or because logs are rotating.
- Background work yields to start and stop.
- The package owns concurrency. Callers do not lock, wait, or serialize starts.
- World save on stop is kept, or stop waits and retries until the save finishes or reports the unsaved world path.
- Forbidden contracts: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.

### Cache

Client start uses `versions/<minecraftVersion>/client.jar` from the shared cache layout in spec 01. Do not download jars a second way. Do not commit Minecraft jars, assets, or vanilla data dumps.

## Main operations

| Input | Action | Output |
| --- | --- | --- |
| pack folder + seed `"42"` + `client` | `startMinecraftSession` launches the game with that pack | session id, then world path and ports, Minecraft window opens |
| existing world save path + pack folder + `client` | reopen that world in the client | same world path, world-ready, window opens |
| session id of a live client | `stopMinecraftSession` saves and ends the process | stopped + world path |

Example: `startMinecraftSession({ packFolder: "/packs/steeper-hills", seed: "42", mode: "client" })` returns a session id; when ready, the Minecraft window shows the land that pack generates on seed 42.

## Implementation checklist

1. Extend `startMinecraftSession` so `mode: "client"` launches the real Minecraft Java client.
2. Reuse spec 01 queue, events, stop, logs, and spec 02 pack preflight.
3. Replace any spec 01 temporary client-mode refusal with real client launch.
4. Keep server mode working.
5. Extend `make -C packages/lib/minecraft-session test` with this spec’s acceptance criteria.
6. Only after validation, mark this spec resolved and add a Resolution section.

## Acceptance criteria

Prove these on a real local Minecraft Java client. Isolated unit tests against fakes are not enough.

1. Start with the fixture pack path (caller-supplied absolute path), seed `"42"`, `mode: "client"`: world-ready, world path exists, Minecraft window opens.
2. Start with `packFolder: "vanilla"` or `vanilla:<minecraftVersion>`, seed `"42"`, `mode: "client"`: world-ready and Minecraft window opens.
3. Start with a custom pack folder, `mode: "client"`: world-ready, copied datapack enabled, `packContentHash` on the snapshot.
4. `stopMinecraftSession` on a client session saves the world; reopening the same world save path with `mode: "client"` loads that world and opens the window.
5. Reopen seed mismatch and pack-hash mismatch still fail permanently on client reopen, naming both seeds or both hashes.
6. Client start without EULA acceptance fails permanently with `runtime-not-ready` and does not open a window.
7. Start a client session while a server session is stopping: the client start is queued, then runs. Callers are not asked to serialize.
8. Two overlapping client starts: both accepted; the second stays queued until the first stops.
9. Crash a client session after launch: `crashed` event includes log path; pack folder and seed remain on the snapshot.
10. `getSessionLogs` and `getMinecraftSession` work for a live client session. Snapshot `mode` is `client`.
11. Seed `"9223372036854775807"` survives client start, snapshot, events, and reopen.
12. Spectator is not entered automatically at world-ready. The player is not put in spectator by this spec.
13. Cache cleanup during a client start does not reject or drop the start.
14. Server mode from specs 01 and 02 still starts with no game window.

Planning test command: `make -C packages/lib/minecraft-session test`.

## Out of this spec

- `openSpectator` and spectator-ready
- `captureSessionView`
- Isolation Demo, `demo`, `demo-agent`
- Supervisor reattach proof after caller process exit
- Soak

## Resolution

Resolved on 2026-12-20 after implementing `mode: "client"` in `packages/lib/minecraft-session`.

`startMinecraftSession` now launches the real Minecraft Java client from the shared cache `versions/<minecraftVersion>/client.jar`. Client starts reuse the spec 01 queue, events, stop, logs, and crash rules, and the spec 02 pack preflight, copy, seed, and hash reopen checks. Client and server share one live session. A client start while a server session is stopping is accepted and queued, and the reverse is also true. Stop sends SIGTERM so the client saves `level.dat`, or reports the unsaved world path.

A new client world is generated with the dedicated server when `level.dat` is missing, then opened with `--quickPlaySingleplayer`. Custom datapack worlds are experimental, so Minecraft shows `BackupConfirmScreen` before join. The package attaches a small client agent that chooses Skip and Join on that screen, and that accepts the experimental-features confirmation when it appears. Spectator is not entered at world-ready.

Validation: `make -C packages/lib/minecraft-session test` — 44 tests, 44 passed, 0 skipped. Spec 01 and spec 02 tests still pass. Spec 03 proofs used a real local Minecraft 26.4.1 Java client and a visible game window.

1. Fixture pack path, seed `"42"`, `mode: "client"` reached world-ready, wrote the world path, and opened the Minecraft window.
2. `packFolder: "vanilla"` and `vanilla:26.4.1` reached world-ready and opened the window.
3. A custom pack folder reached world-ready with the copied datapack enabled and `packContentHash` on the snapshot.
4. Client stop saved the world; reopening the same world save path loaded that world and opened the window.
5. Client reopen seed mismatch and pack-hash mismatch failed permanently and named both seeds or both hashes.
6. Client start without EULA acceptance failed permanently with `runtime-not-ready` and opened no window.
7. A client start while a server session was stopping was queued, then ran.
8. Two overlapping client starts were both accepted; the second stayed queued until the first stopped.
9. A killed client emitted `crashed` with log path, pack folder, and seed kept on the snapshot.
10. `getSessionLogs` and `getMinecraftSession` worked for a live client session; snapshot `mode` was `client`.
11. Seed `"9223372036854775807"` survived client start, snapshot, events, and reopen.
12. Spectator was not entered automatically at world-ready.
13. Cache cleanup during a client start did not reject or drop the start.
14. Server mode still started with no game window.

Left for later numbered specs: spectator and capture (`04-`), supervisor reattach, Isolation Demo, fault injection, and soak (`05-`).
