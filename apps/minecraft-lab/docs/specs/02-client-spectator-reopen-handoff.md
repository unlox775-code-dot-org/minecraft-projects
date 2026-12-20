Depends On: 01-start-session-server-agent-cli.md
Cross-Product Depends On:
- packages/lib/minecraft-session `02-pack-preflight-copy-seed-hash-reopen.md`
- packages/lib/minecraft-session `03-client-window.md`
- packages/lib/minecraft-session `04-spectator-and-capture-session-view.md`
- packages/lib/minecraft-session `05-supervisor-reattach-fault-injection-isolation-demo-soak.md`
- packages/datastore/experiment-store `01-store-library-save-get-list.md`
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
Related later consumer, not a build prerequisite:
- apps/fast-preview-lab `06-minecraft-lab-handoff.md`. This spec implements the receiving side: open with `experimentId=<id>` and optional `seed=<decimal string>`.

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:20Z
Product: apps/minecraft-lab

# 02 — Client window, spectator, reopen, and Fast Preview handoff

This is the second Minecraft Lab implementation run. It depends on `01-start-session-server-agent-cli.md`. Spec 01 already opens Start Session, inspects a pack, starts a server, stops, records history, and exposes the agent CLI.

This spec adds the Minecraft **client** window, the Spectator button, Reopen of the same world, and Fast Preview Lab handoff by Experiment id.

Planning names below are planning contracts, not frozen implementation APIs. Call the public library functions the producers publish. Seeds are decimal strings.

## Goal

The founder can start a client session, see that custom world in the Minecraft window, enter spectator and fly, stop with the world saved, reopen the same world path, and arrive from Fast Preview Lab with an Experiment id. A missing handoff id is a named miss.

## Product kind and durable data

This product lives at `apps/minecraft-lab`. It is a runnable **app**. It owns none of the durable production data. Experiments stay in `packages/datastore/experiment-store`. Pack folders are read through `packages/lib/worldgen-files`. Live client processes, world folders, and the game-file cache belong to `packages/lib/minecraft-session`.

This spec owns:

- Client / Server start, with a client session opening the Minecraft window
- Session Status Spectator button and spectator-ready state
- Reopen of the same pack, seed, mode, and world path, after re-inspection
- Fast Preview Lab handoff: `experimentId=<id>` and optional `seed=<decimal string>`
- Session history pointer outcome `spectator` for an Experiment client session

This spec reuses Start Session, Runtime Setup, Session Status, stop, history, and the agent CLI from spec `01-`. It does not invent a second session implementation.

## Terms used in this spec

- **Minecraft Session:** a local Minecraft world loaded with a Biome Pack, ready for spectator flight.
- **Spectator:** the Minecraft game mode that lets the player fly through the world with no collision.
- **Client / Server:** a **client** session opens the Minecraft window. A **server** session runs a dedicated server with no game window. Spec `01-` implemented server. This spec implements client.
- **Seed:** a **decimal string** on screens, CLI, store calls, handoff, snapshot, and reopen. A JavaScript number is not the contract.
- **Experiment:** one saved idea, its pack snapshot, seeds, generated samples, notes, and session history pointers.

## Boundaries

Minecraft Lab helps enter spectator and reopen a saved world. Neighboring products keep the jobs this app does not take:

- `apps/fast-preview-lab` can hand an Experiment id to Minecraft Lab. It does not open the Minecraft client. This spec receives that id and reads the same store.
- `packages/lib/minecraft-session` opens the client window, enters spectator when asked, and reopens an existing world save. Minecraft Lab calls those operations and shows the result.
- `packages/lib/worldgen-files` inspects the pack folder before Start and before Reopen.
- `packages/datastore/experiment-store` is the shared store both apps read. Handoff is the Experiment id, not a working-folder pack.

**Isolation Demo:** still none for this app. Do not add a playground or `packages/ui/` viewer.

**This first slice still leaves out:** Distant Horizons / LOD, underground fly-through as the main view, real block textures, automatic spectator, Bedrock, Paper, and 3D Fast Preview inside Minecraft Lab.

## Launch and viewport

| Surface | What it is |
| --- | --- |
| App UI | Desktop browser pages from spec `01-`, plus client start, Spectator, Reopen, and handoff |
| Minecraft window | Client-session output. Human fly-through lives here |
| Agent CLI | Same operations as the screens. Spectator flight stays a human check |
| Launch | Planning command `make -C apps/minecraft-lab run` |
| Handoff | Planning shape: open Minecraft Lab with `experimentId=<id>` and optional `seed=<decimal string>` (query or CLI argument). Exact URL is an implementation detail; the id is the contract |

**Runtime:** local web server plus the Minecraft client started by `minecraft-session`.

**Device / viewport:** desktop browser, minimum about 1280×800. The Minecraft window uses the machine’s normal game window.

**Orientation:** landscape desktop.

The founder sits at a development machine with a display for the Minecraft window.

## Jobs this spec implements

1. **Start a client Minecraft Session.**  
   Input: inspected pack folder, seed as a decimal string, client mode, optional world save path, Minecraft version, cache path, request id.  
   Output: session id, ports, world path, and the Minecraft window on that world.

2. **Enter spectator.**  
   Input: session id of a ready client session.  
   Output: the player in spectator at a useful viewpoint above the generated land. Spectator is a button. The app does not enter spectator automatically.

3. **Reopen.**  
   Input: stopped session’s pack folder, seed, mode, and world path.  
   Output: re-inspected pack, then the same pack, seed, mode, and world path started again. If the folder is gone or no longer loadable, Reopen stays off and names the folder.

4. **Receive Fast Preview Lab handoff.**  
   Input: `experimentId=<id>`, optional `seed=<decimal string>`.  
   Output: Start Session loaded with that Experiment’s pack snapshot path and seed, after inspection. A missing id is named. The app does not substitute another Experiment, the latest Experiment, or a fixture pack.

5. **Record spectator in session history.**  
   Input: Experiment id, seed, session id, world path, outcome `spectator`.  
   Output: a session history pointer kept by experiment-store, held and retried until kept.

## Main operations

Reuse spec `01-` operations. This spec adds or completes:

- `startLabSession(packFolder, seed, "client", worldSavePath, minecraftVersion, cachePath, requestId)` asks `startMinecraftSession` with mode `client`. A client session also opens the Minecraft window on that world. The request is accepted even if a previous session is still stopping; the status shows queued. `requestId` keeps a retry of the same Start from queueing a second world.
- `enterSpectator(sessionId)` asks `openSpectator` and returns spectator-ready, or a named reason it cannot (server session, world not ready, crash). Spectator stays disabled until world-ready. A server session returns “no client window” (`no-client-window`). Spectator is never automatic.
- Reopen re-runs `readPackForSession` on the same pack folder, then `startLabSession` with the same pack, seed, mode, and world path. Existing `worldSavePath` is reopen. Seed mismatch is permanent `world-seed-mismatch` and names both seeds. Copied pack-hash mismatch is permanent `world-pack-mismatch` and names both hashes, the pack folder, the world path, and the seed. Silent replacement of a saved world’s datapack is refused.
- Handoff calls `loadExperimentForSession(storePath, experimentId)` immediately. The pack snapshot path fills the pack picker. If Fast Preview Lab also handed a seed, that seed fills the picker; otherwise use the spec `01-` seed default from that Experiment. Inspect `packSnapshotPath` before Start is enabled.
- `recordSessionHistory` also writes outcome `spectator` after a successful Spectator on an Experiment session.
- `watchSessionEvents` also delivers `spectator-ready`.
- Minecraft Lab emits `spectator-ready`, `handoff-loaded`, and `handoff-missing` to a watching helper. A missing Experiment handoff names the id.

`captureSessionView` is optional later agent work if an agent must see the land without the window. The first agent companion remains session state, logs, and world path. This spec does not require Capture for founder screens.

Start Session Client / Server: choosing Client enables Start when the runtime is ready and inspection returned a completed loadable pack. Spec `01-` left Client Start off; this spec turns it on.

## Interface inventory additions

| Interface | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `startLabSession` | Start Session, agent CLI | inspected pack folder, decimal-string seed, client, world save path, version, cache path, request id | session id, ports, world path; client window | minecraft-session world cache; no experiment rewrite | queued while another session stops; permanent failure names pack, seed, and log path |
| `enterSpectator` | Session Status | session id | player in spectator | changes live client session | disabled until world-ready; server session returns “no client window” |
| Reopen | Session Status | same pack folder, seed, mode, world path | re-inspected pack, then a new session on that world path | minecraft-session world reopen; no experiment rewrite | folder gone or unloadable: named folder; Reopen stays off |
| handoff load | Start Session | `experimentId`, optional decimal-string seed | idea, pack snapshot path, seeds | reads experiment-store | missing id named; **does not invent a pack** |
| `recordSessionHistory` | after spectator, for a loaded Experiment | store path, Experiment id, session pointer with outcome `spectator`, idempotency key | stored pointer | writes experiment-store | save is held and retried until kept; permanent failure names Experiment id and pointer |

Producer operations this spec adds:

| Producer | Operation | How Minecraft Lab uses it |
| --- | --- | --- |
| minecraft-session | `startMinecraftSession` with `mode: "client"` | Client Start; opens the Minecraft window |
| minecraft-session | `openSpectator` | Spectator button after a world-ready client session |
| minecraft-session | `startMinecraftSession` with existing `worldSavePath` | Reopen |
| worldgen-files | `inspectPack` | Required pack readout before Reopen |
| experiment-store | `getExperiment` | Load handed-off Experiment, including `packSnapshotPath` |
| experiment-store | `saveSessionPointer` | Spectator outcome pointer |

## Screens

### 1. Start Session

Spec `01-` already shows Experiment list, pack folder, seed, Client / Server, inspection, and Runtime badge.

This spec adds:

- Client start opens the Minecraft window on that world after Start is accepted.
- Handoff with `experimentId=<id>` loads that id immediately. A missing id is named. Start stays off. The app does not fall back to the latest Experiment or to a fixture pack.
- If Fast Preview Lab handed a seed, that decimal-string seed fills the picker.
- Both windows match because both read experiment-store.

**After Start (client):** the app queues the session, moves to Session Status, and shows queued or starting. The Minecraft window opens on that world when the client session starts.

**Data mode:** real read-only for Experiments and pack folders; real client session start when Start is pressed. Banner **REAL EXPERIMENTS** / **REAL PACK** / **REAL SESSION**.

### 2. Session Status

Spec `01-` already shows state, world path, ports, logs, Stop, and crash.

This spec adds:

- Session state may be `spectator`.
- Mode may be client. The Minecraft window is the live client output.
- **Spectator** enabled only for a world-ready client session.
- **Reopen** after stop, using the same pack, seed, and world path.

**After Spectator:** the Minecraft window puts the player in spectator above the generated land. After Stop: the window or server ends, the world path remains, and Reopen is available. Reopen re-inspects the same pack folder first. If that folder is gone or no longer loadable, Reopen stays off and names the folder. If the session started from a loaded Experiment, Session Status records a session history pointer for spectator, stop, `stopped-without-save`, or crash.

**Data mode:** live session state; stop is a real world save. Banner **LIVE SESSION**.

A live client session survives the Minecraft Lab process exiting. After Lab restarts, Session Status reattaches with `getMinecraftSession`, resubscribes to `sessionEvents`, and can call Spectator or Stop. The Minecraft client window stays owned by the session supervisor.

## Handoff from Fast Preview Lab

When Fast Preview Lab’s “Open in Minecraft Lab” action runs, Minecraft Lab opens Start Session with that Experiment id.

1. `loadExperimentForSession` reads the same store Fast Preview Lab wrote.
2. The pack snapshot path and a seed from that Experiment fill the pickers. If Fast Preview Lab also handed a seed, that seed fills the picker.
3. The app inspects `packSnapshotPath` before Start is enabled.
4. If the id is missing, Start Session says the Experiment was not found and does not substitute another pack, the latest Experiment, or a fixture.
5. Both windows match because both read experiment-store.

This spec implements the receiving side. Fast Preview Lab’s later handoff spec is the sending side and is built after Minecraft Lab exists.

## Events

- From minecraft-session: `spectator-ready` with viewpoint `{ x, y, z }`, in addition to the spec `01-` events.
- From Minecraft Lab to a watching helper: `spectator-ready`, `handoff-loaded`, `handoff-missing`.

A missing Experiment handoff names the id. Sequence gaps stay visible.

## Failure and durability

Keep every spec `01-` durability rule. This spec adds:

- Spectator stays a button and stays off until a client world is world-ready. A server session has no spectator window.
- Reopen re-inspects. A missing or unloadable folder is named. Reopen does not rewrite the Experiment.
- Reopen seed or pack-hash mismatch is a named permanent failure. The saved world is not silently replaced.
- A spectator pointer for a loaded Experiment is saved or held and retried until saved.
- After a crash, pack folder and seed stay selected. Start again is a new session with those same inputs.
- Background list refresh never blocks Spectator or Reopen.

Forbidden UI contracts remain: “click Start again”, “only one start at a time, caller must wait”, “drop the session and show an error”, “no queue”. Automatic spectator is also forbidden.

## AI-assisted judgment

The founder, or a later screenshot check, decides whether the land matches the idea. Spectator flight stays the human check. The app never silently swaps in a different pack when load fails.

## Out of scope for this spec

- Rebuilding Start Session, Runtime Setup, server start, stop, history, or the agent CLI from scratch; those already exist from spec `01-`
- Isolation Demo
- `captureSessionView` as a required founder control
- Biome authoring, Fast Preview drawing, redistributing game files

## Acceptance criteria

1. Spec `01-` acceptance still holds: Start Session, pack inspection, server session, stop, history, agent CLI, REAL / LIVE banners, no Isolation Demo.
2. Start with a real custom pack and decimal-string seed in **client** mode opens a client session; the Minecraft window shows that world. A seed larger than `Number.MAX_SAFE_INTEGER` survives the screen, CLI, snapshot, and reopen.
3. Spectator puts the player in the air; the founder can fly. Spectator stays a button and stays off for a server session. The app does not enter spectator automatically.
4. Stop saves the world; Reopen re-inspects and opens the same world path. If the pack folder is gone or no longer loadable, Reopen stays off and names the folder.
5. Reopen with a seed or pack-hash mismatch names both values and does not silently replace the saved world’s datapack.
6. A handoff Experiment id that exists loads that Experiment’s pack snapshot path and seed, then inspects before Start is enabled.
7. A handoff Experiment id that does not exist shows a named miss. Start stays off. The app does not substitute the latest Experiment or a fixture pack.
8. After a successful Experiment client session that entered spectator, experiment-store shows a spectator session history pointer, or a named retry still in progress.
9. A start clicked while Stop is saving still shows queued, then starts, including when the new start is a client session.
10. After a lab UI restart, Session Status can reattach to a live client session and offer Spectator or Stop.
11. No game jar or vanilla dump is written into git.
12. REAL / LIVE banners remain on every screen.
13. `apps/minecraft-lab/README.md` launch commands and interface section match the built app, including client start, Spectator, Reopen, and handoff.

## Validation

Validate with a real custom pack, a real client window, and the real producer packages. Isolated fakes are not enough to prove spectator, reopen hash checks, or handoff miss behavior.

Human check: founder flies in spectator above the generated land. Agent check: session state, world path, and logs remain readable without the window.

## Resolution

Built and validated on 2026-12-20.

Minecraft Lab now starts a client session with a real custom pack and a decimal-string seed, including `9223372036854775807`. The Minecraft window opens on that world. Spectator stays a button, stays off for a server session, and is never automatic. After a world-ready client session, Spectator puts the player in spectator and records viewpoint. Stop saves the world. Reopen re-inspects the same pack folder and opens the same world path. A missing or unloadable pack folder keeps Reopen off and names the folder. Seed mismatch is permanent `world-seed-mismatch` and names both seeds. Pack-hash mismatch is permanent `world-pack-mismatch` and names both hashes, the pack folder, the world path, and the seed. Fast Preview Lab handoff is `experimentId=<id>` with optional `seed=<decimal string>`. A missing id is named, Start stays off, and the app does not substitute the latest Experiment or a fixture pack. An Experiment client session that entered spectator writes a spectator session history pointer, held and retried until kept. A client Start clicked while Stop is saving is queued. Session Status reattaches to a live client session after a lab UI restart and offers Spectator or Stop. REAL / LIVE banners remain. The agent CLI uses the same operations, including client start.

Validation: `make -C apps/minecraft-lab test` passed 23 tests against the real producer packages, a real custom pack, and a real Minecraft client window, including spectator, reopen hash checks, handoff miss, queue-during-stop for a client start, spectator history, CLI client start, and client reattach. Human spectator flight remains the founder check; the agent path still reads session state, world path, and logs without the window.
