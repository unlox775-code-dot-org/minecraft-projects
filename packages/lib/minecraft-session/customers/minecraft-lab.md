# Customer: minecraft-lab

`apps/minecraft-lab` consumes `packages/lib/minecraft-session`.

## 1. Producer's initial understanding of the customer

Minecraft Lab is the founder-facing app whose job is to start a client or server with a custom pack and fly in spectator. It owns the screens Start Session, Session Status, and Runtime Setup. It does not author biome ideas. Durable Experiments live in `packages/datastore/experiment-store`.

This producer understands Minecraft Lab as a library caller:

- Runtime Setup calls `prepareRuntime` and `acceptRuntimeEula`, then shows ready, missing JDK, missing game files, or EULA needed.
- Start Session passes a pack folder, seed, client or server, and an optional world save path into `startMinecraftSession`. The pack folder is either a folder the founder chose or the pack snapshot of a saved Experiment that Minecraft Lab already read from the store. This package never looks up an Experiment id.
- Session Status reads `getMinecraftSession`, `getSessionLogs`, and `sessionEvents`; it calls `openSpectator` after a client world is ready, and `stopMinecraftSession` to save and end the session.
- The first useful handoff from Fast Preview Lab is an Experiment id into Minecraft Lab. Minecraft Lab then calls this package with that Experiment’s pack and seed.

What Minecraft Lab should be able to rely on:

- A start is accepted and queued if another session is still shutting down. Minecraft Lab does not serialize launches.
- `world-ready` includes session id, world path, and ports.
- A crash event includes the log path and keeps pack folder and seed so the founder can start again.
- Stop waits for the world save or reports exactly which world path was not saved.
- Client sessions can enter spectator. Server sessions return world path and ports and open no game window.
- Event sequence numbers make a missed update visible; Minecraft Lab can recover with `getMinecraftSession`.

Minecraft Lab may also call `chunk-sampler` to pre-generate a world. That is Minecraft Lab’s composition. This package’s main path is loading the pack and starting Minecraft.

Fast Preview Lab is not a direct customer of this package in the selected slice. It deep-links into Minecraft Lab.

## 2. Customer request

This section is Minecraft Lab’s own request, written after reading the producer
understanding above. Minecraft Lab agrees with that understanding and asks for
the concrete contract below so Start Session, Session Status, Runtime Setup,
and the agent CLI can call this package without reimplementing launch.

### Who this customer is

Minecraft Lab is the founder-facing truth-check app. The founder opens a custom
Biome Pack in a real Minecraft world and flies through it in spectator. An AI
helper is the same customer on a second path: it checks the runtime, starts a
server session, reads world path and logs, and stops, with no browser.

Minecraft Lab owns only screens, navigation, and the current selection
(Experiment id, pack folder, seed, client or server). It reads Experiments from
`packages/datastore/experiment-store` and pack readability from
`packages/lib/worldgen-files`. Live processes, world folders, logs, and the
game-file cache belong to this package.

Minecraft Lab does not author packs, draw Fast Preview, or keep a second
session implementation.

### How Minecraft Lab will consume this package

**Preferred integration: import as a library.** Minecraft Lab will import
`packages/lib/minecraft-session` into the local web app and the agent CLI, then
call the public functions from Start Session, Session Status, Runtime Setup,
and the CLI. The Isolation Demo stays a separate package-local customer. This
app will not embed that demo page.

Minecraft Lab will **not**:

- embed this package as a UI brick (the founder screens belong to the app);
- call it as a remote network service (the first slice is one development
  machine);
- treat world folders or logs as durable Experiment records;
- look up an Experiment id inside this package. Lab loads the Experiment, then
  passes the pack snapshot folder and seed.

**Alternatives considered:**

- Out-of-process CLI wrappers around the same functions. Acceptable as an
  internal implementation of the library, as long as Minecraft Lab still
  imports one module and does not shell out to ad-hoc launch scripts.
- Embedding the Isolation Demo status page inside Minecraft Lab. Rejected: the
  founder screens, REAL/LIVE banners, Experiment picker, and Fast Preview Lab
  handoff are app UI.
- Calling `chunk-sampler` to pre-generate before start. The lab spec does not
  make that required. First version starts a world Minecraft generates on first
  load. If a later lab change pre-generates, that is still lab composition;
  this package should keep accepting a pack folder and optional existing world
  save path.

### Response to the producer understanding

The producer understanding matches Minecraft Lab’s plan. These points need to
be explicit in the contract so Phase 06 lab work does not guess:

1. Start Session also shows Minecraft version and cache path. `startMinecraftSession`
   must use the same runtime `prepareRuntime` just checked, or accept those two
   values on the start call. Lab must not discover that Start launched a
   different version than Runtime Setup reported.
2. Lab README currently lists five operations. The lab spec and screens also
   need `acceptRuntimeEula`, `getMinecraftSession`, and `getSessionLogs`.
   `captureSessionView` is requested as the optional agent companion, not as a
   founder-screen requirement.
3. Session Status shows queued, starting, world-ready, spectator, stopping,
   stopped, and crashed. Lab therefore needs the fuller event set in the
   producer spec (`queued`, `starting`, `world-ready`, `spectator-ready`,
   `stopping`, `crashed`, `stopped`), not only the four names in the lab README
   table.
4. Fast Preview Lab hands an Experiment id to Minecraft Lab. Lab loads that
   Experiment and then calls this package. A missing Experiment never becomes a
   silent vanilla or fixture pack start.
5. Empty store, empty pack folder, and first open: Start stays off. This
   package must not substitute a fixture pack when the caller omitted a pack
   folder. The Isolation Demo fixture is not a Minecraft Lab default.

### Screens and when each operation runs

#### Runtime Setup

Question: can this machine start Minecraft, and what is missing?

- `prepareRuntime(minecraftVersion, cachePath)` on open and on Recheck.
- `acceptRuntimeEula(cachePath)` only after the founder confirms the EULA text.
  Minecraft Lab never writes EULA acceptance itself and never asks this package
  to accept silently.
- Download of missing game files happens through `prepareRuntime`, labeled as a
  real write to the gitignored cache.
- The screen shows JDK path and match, cache path and jar presence, EULA
  status, last `prepareRuntime` result, timings, and session log paths.
- Missing JDK, missing game files, or EULA needed keep Start Session’s Start
  control off.

#### Start Session

Question: which pack and seed should open, and can this machine start that
session?

After lab has a readable pack folder (chosen folder, or pack snapshot from a
loaded Experiment) and a seed:

- `prepareRuntime` so the Runtime badge matches Runtime Setup.
- `startMinecraftSession(...)` on Start. The request is accepted even if a
  previous session is still stopping. Lab then moves to Session Status and
  shows queued or starting.
- If the pack folder is missing or unreadable, lab keeps Start off. If Start
  is still invoked, this package returns a permanent failure that names the
  pack folder. It does not invent another pack.

Preferred `startMinecraftSession` input:

```text
startMinecraftSession({
  packFolder,            // absolute path, required
  seed,                  // decimal string of the 64-bit world seed, required for a new world
  mode,                  // "client" | "server"
  worldSavePath,         // optional absolute path; omit to create a new world
  minecraftVersion,      // same value Runtime Setup checked
  cachePath,             // same cache Runtime Setup checked
  requestId              // optional idempotency key from the lab Start click or CLI invocation
})
```

Preferred immediate output:

```text
{
  sessionId,             // opaque string, returned even while queued
  state,                 // "queued" | "starting"
  packFolder,
  seed,
  mode,
  requestId
}
```

World path and ports may be absent until `world-ready`. Lab will read them
from events or `getMinecraftSession`.

Seed as a decimal string matters because Minecraft Lab is a local web app.
A JavaScript number cannot hold every 64-bit Minecraft seed.

If `worldSavePath` already exists, this is Reopen: load that world. The seed
argument must match the world’s seed. A mismatch is a permanent failure that
names both seeds.

If `worldSavePath` is omitted, this package chooses a new world folder, returns
that path at `world-ready`, and does not require lab to invent the name.

`requestId` is requested so a lab or CLI retry after a timeout does not queue a
second world for the same Start. A new Start click uses a new `requestId`.

#### Session Status

Question: is the world ready, can the founder fly, and where are the saved
world and log?

- Subscribe with `sessionEvents` as soon as a `sessionId` exists.
- `getMinecraftSession(sessionId)` on open, after reconnect, and after any
  sequence gap.
- `getSessionLogs(sessionId)` for the log pane and Open logs.
- `openSpectator(sessionId)` only for a world-ready client session. Spectator
  stays a button. This package should not enter spectator automatically.
- `stopMinecraftSession(sessionId)` on Stop. Lab then keeps the returned world
  path so Reopen can start the same pack, seed, and world path again.
- After `world-ready` or stop, lab writes a session history pointer through
  experiment-store. That write is lab-to-store. This package only needs to
  return session id, seed, and world path.

Spectator is disabled until `world-ready`, and stays disabled for a server
session. `openSpectator` on a server session is a permanent failure
`no-client-window`.

#### Agent CLI

Planning command:
`make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server`

The CLI calls the same functions as the screens:

1. `prepareRuntime`
2. lab loads the Experiment (store), then `startMinecraftSession` in `server`
   mode
3. `getMinecraftSession` / `sessionEvents` until `world-ready` or a named
   failure
4. print session id, world path, ports, log path
5. `stopMinecraftSession`

Spectator flight stays a human check. `captureSessionView(sessionId, outputImagePath)`
is requested so a later helper can see a client world without watching the
window. Server sessions return world path and `no-window`.

### Requested data models

Please freeze field names in the producer response. Minecraft Lab needs at
least these records.

**Runtime readiness**

```text
{
  status,                // "ready" | "missing-jdk" | "missing-jars" | "eula-needed"
  minecraftVersion,
  cachePath,
  jdkPath,               // present when a JDK was found
  jdkMatchesRelease,     // boolean
  jarsPresent,           // boolean
  eulaAccepted,          // boolean
  help                   // one sentence the founder can act on
}
```

`missing-jdk`, `missing-jars`, and `eula-needed` are setup results, not crashes.

**Session snapshot** (`getMinecraftSession`)

```text
{
  sessionId,
  state,                 // none | queued | starting | world-ready | spectator-ready
                         // | stopping | crashed | stopped | stopped-without-save
  packFolder,
  seed,                  // decimal string
  mode,                  // client | server
  minecraftVersion,
  cachePath,
  worldPath,
  ports,                 // named ports; server needs at least game port
  logPath,
  lastEvent,
  lastSequenceNumber,
  lastError,             // { class: "permanent"|"transient", code, message, ...named fields }
  requestId
}
```

Omitting `sessionId` may return the live or most recent session. An unknown id
is a permanent failure that names the id.

**Ports**

```text
{
  game,                  // required for a ready server; optional for client if unused
  query,                 // optional
  rcon                   // optional; omit secrets from the lab UI
}
```

**Start / stop / spectator results** should reuse the snapshot fields the
screens display: session id, state, world path, ports, log path, pack folder,
seed, mode.

**Stop result**

```text
{
  sessionId,
  state,                 // "stopped" | "stopped-without-save"
  worldPath,
  saveResult,            // "saved" | "not-saved"
  unsaved                // required when saveResult is "not-saved": what was not saved
}
```

The world folder stays on disk in both cases.

**Log read**

```text
{
  sessionId,
  logPath,
  lines,                 // latest lines, newest last
  logFileMissing         // true after a crash if the expected file is absent
}
```

**Event envelope**

```text
{
  sequenceNumber,        // strictly increasing per package process
  sessionId,
  event,                 // queued | starting | world-ready | spectator-ready
                         // | stopping | crashed | stopped
  time,                  // ISO-8601
  payload                // event-specific fields below
}
```

| Event | Payload Minecraft Lab will display |
| --- | --- |
| `queued` | session id, pack folder, seed, mode, requestId |
| `starting` | session id, mode, pack folder, seed |
| `world-ready` | session id, world path, ports, mode |
| `spectator-ready` | session id, viewpoint `{ x, y, z }` |
| `stopping` | session id, world path |
| `crashed` | session id, log path, pack folder, seed, world path |
| `stopped` | session id, world path, save result |

`sessionEvents` should accept an optional last-seen sequence number and replay
from there. Delivery is at least once. Duplicate sequence numbers are ignored
by lab; a gap triggers `getMinecraftSession`.

### Timing Minecraft Lab will assume

Please name the actual budgets in the producer response. Until then, lab will
treat these as the expected shape:

- `prepareRuntime` returns a readiness record promptly when nothing needs
  downloading. A download may take minutes. The call stays in progress; lab
  shows Recheck busy. An interrupted download retries with backoff bounded by
  time, then names the file that failed.
- `startMinecraftSession` returns `sessionId` immediately, including when the
  session is queued behind a stop. `world-ready` for a first client or server
  load may take several minutes while Minecraft generates the world. Lab will
  not treat that wait as failure.
- `openSpectator` waits until `world-ready` or until the named time budget
  ends, then reports the current state. It does not fail permanently just
  because the world is still generating.
- `stopMinecraftSession` waits for the world save. Lab keeps Stop busy until
  `stopped` or `stopped-without-save`.
- A start clicked while stop is saving shows queued on Session Status, then
  starting, with no “click Start again” instruction.

Lab will not poll as a substitute for events. Events are the live feed.
Snapshots recover from gaps, process restarts of the lab UI, and CLI waits.

### Error behavior, retry, and reopen

Every failure Minecraft Lab shows must be classed **permanent** or
**transient**, with a stable `code` and a message that names the relevant
pack folder, seed, world path, session id, cache path, or log path.

Permanent examples lab must be able to show without retrying the same input:

- runtime not ready (`missing-jdk`, `missing-jars`, `eula-needed`)
- pack folder missing or rejected by Minecraft
- unknown session id
- spectator on a server session, stopped session, or crashed session
- existing world whose seed does not match the requested seed
- world save exists and cannot be opened
- EULA acceptance against a missing or unwritable cache path

Transient examples this package retries itself, with backoff bounded by time,
while lab keeps the request accepted:

- previous session still stopping (already queued)
- download interruption
- port busy
- process start hiccup
- save or shutdown delay
- spectator called before world-ready
- `captureSessionView` while the window is busy

Forbidden producer contracts, including in UI copy lab would otherwise inherit:

- reject the start and tell the founder to click Start again
- retry once then move on
- require Minecraft Lab to serialize starts
- drop a queued start because cache cleanup, log rotation, or a leftover-process
  sweep is running
- emit an error and discard pack folder or seed

After a crash, Session Status keeps pack folder and seed selected and shows
the log path. Start again is a new `startMinecraftSession` with those same
inputs. There is no separate undo stack. Reopen is `startMinecraftSession`
with the same pack folder, seed, mode, and saved `worldPath`.

Stop save failure returns `stopped-without-save` and names what was not saved.
Lab leaves the world path visible and does not claim the world was saved.

If lab’s process restarts while Minecraft is still running, `getMinecraftSession`
with no id, or with the last session id, must still describe the live session
so Session Status can reattach. Please state whether a live session survives
the library caller exiting, and how lab reattaches.

### Concurrency and durability Minecraft Lab requires

- First version: one live Minecraft Session at a time. A second start while a
  session is live or stopping is accepted, queued, and given a session id
  immediately.
- This package owns the start / spectator / stop queue. Lab will not lock,
  wait for idle, or serialize clicks.
- Background cache cleanup, log work, and leftover-process sweep yield to
  start, spectator, and stop. Those customer calls are not rejected.
- World save on stop is kept, or stop waits and retries until the save
  finishes or the time budget ends with a named unsaved path.
- Crash keeps pack folder, seed, world path, and log path.
- Game jars, assets, and vanilla dumps stay in the local gitignored cache.
  This package never asks lab to commit them.

Optional, requested if cheap: `cancelQueuedSession(sessionId)` for a start
that is still queued and has not begun `starting`. If that call is not
offered, lab will leave the queued session in place and let it run; it will
not invent a cancel by killing processes.

### Telemetry versus events

Lab will subscribe to `sessionEvents` for founder-visible state.

Runtime Setup and the Session Status log pane may show a secondary diagnostics
record. Please expose a read-only snapshot, for example
`getSessionDiagnostics(sessionId?)` or fields on the readiness and session
snapshots:

- JDK path, cache path, pack folder, seed, world save path
- launch command and ports
- session log path
- `prepareRuntime` and start timings
- last permanent or transient error

Hashes, pids, download byte counts, and retry counts may exist for the
Isolation Demo details disclosure. Minecraft Lab will keep those secondary.
Telemetry does not replace world path, session state, or the Minecraft window.

### Testing hooks Minecraft Lab needs for Phase 06

Minecraft Lab’s validation has to cross the real package boundary. Isolated
fakes are not enough for the durability claims, but lab still needs these
hooks so its screens and CLI can be tested:

1. The same public functions the Isolation Demo uses. Lab will not import
   demo internals.
2. A documented way to run against the real local runtime and a real pack
   folder, plus a clearly labeled fixture pack **inside this package** for
   package tests. Minecraft Lab production screens will not load that fixture
   unless the founder points at a folder.
3. Fault injection the lab integration tests can turn on: delay stop-save so
   a second start queues; crash the session process; interrupt a download;
   drop an event subscriber; fail a world save.
4. Stable error `code` values listed above.
5. Ability to start `server` mode with no display, so the agent CLI validation
   can run headless.
6. After stop or crash, world path and log path remain readable.
7. Concurrency proof: overlapping start during stop; two overlapping starts;
   cache cleanup during start. No queued start lost.
8. Seed round-trip: a seed larger than `Number.MAX_SAFE_INTEGER` survives
   start, snapshot, events, crash, and reopen.

Please name the test entry points in the producer response (commands or
exported test helpers). Lab integration tests will call the public library,
not spawn Minecraft by a private path.

### What the producer response should settle

So Minecraft Lab Phase 06 can implement against a frozen contract, please
answer:

1. Final function names and whether start takes `minecraftVersion`,
   `cachePath`, and `requestId`, or binds them from the last `prepareRuntime`.
2. Exact TypeScript or language-level shapes for readiness, snapshot, ports,
   stop result, logs, and each event payload.
3. Seed type. Lab requests a decimal string.
4. Time budgets for prepare/download, world-ready, spectator wait, and stop
   save.
5. Whether a live session survives the Minecraft Lab process exiting, and how
   to reattach.
6. Whether `cancelQueuedSession` exists.
7. Error `code` list with permanent versus transient class.
8. `captureSessionView` image format and whether it is in the first
   implementation or deferred. Lab can ship without it; the agent path still
   needs world path and logs.
9. Data-pack load versus Fabric. Lab’s first path is a data pack folder. Add
   Fabric only if a chosen pack cannot load as a data pack, and name that
   failure if it happens.
10. Shared cache layout with `chunk-sampler`, so Runtime Setup does not
    download jars a second way.

Minecraft Lab will keep `Spec Status: unresolved` until the app is built. This
request is the contract lab intends to call.

## 3. Producer response

This package accepts Minecraft Lab as an in-process library customer. Lab imports `packages/lib/minecraft-session`, calls the public functions below from Start Session, Session Status, Runtime Setup, and the agent CLI, and does not embed the Isolation Demo. This response freezes the Phase 06 contract. Implementation stays unresolved until those functions, events, and durability rules are built and validated.

### Accepted integration

- Library import on one development machine. Not a remote service. Not a UI brick.
- Lab owns screens, Experiment lookup, and session-history writes to experiment-store.
- This package owns runtime prep, the session queue, pack preflight and copy into the world, the Minecraft process, spectator, save-on-stop, logs, and session snapshots.
- This package never looks up an Experiment id. A missing Experiment is Lab’s failure. This package never substitutes a fixture pack, vanilla folder, or “latest pack” when `packFolder` is omitted.
- First path loads a **data pack**. Fabric is added only if a chosen pack cannot load as a data pack; that case is the permanent failure `requires-loader`.
- Spectator is never automatic. Lab’s Spectator button calls `openSpectator`.
- Pre-generate with `chunk-sampler` stays Lab composition. This package starts a world Minecraft generates on first load, or reopens an existing world save.

### Frozen function names and inputs

All public calls take one options object and return a result object. Failures carry `ok: false`, `error.class` (`permanent` or `transient`), `error.code`, `error.message`, and the named fields that exist (`packFolder`, `seed`, `worldPath`, `sessionId`, `cachePath`, `logPath`). Setup answers from `prepareRuntime` are readiness records, not thrown crashes.

| Function | Frozen input | Frozen immediate output |
| --- | --- | --- |
| `prepareRuntime` | `{ minecraftVersion?, cachePath?, downloadMissingGameFiles? }` | readiness record |
| `acceptRuntimeEula` | `{ cachePath?, confirmed: true }` | `{ ok: true, eulaAccepted: true, acceptedAt, cachePath }` |
| `startMinecraftSession` | `{ packFolder, seed, mode, worldSavePath?, minecraftVersion?, cachePath?, requestId? }` | `{ sessionId, state, packFolder, seed, mode, requestId, minecraftVersion, cachePath }` with `state` `queued` or `starting` |
| `openSpectator` | `{ sessionId }` | session snapshot in `spectator-ready`, or a named failure |
| `stopMinecraftSession` | `{ sessionId }` | stop result |
| `getMinecraftSession` | `{ sessionId? }` | session snapshot |
| `getSessionLogs` | `{ sessionId, maxLines? }` | log read |
| `captureSessionView` | `{ sessionId, outputImagePath }` | `{ imagePath }` or `{ worldPath, reason: "no-window" }` |
| `sessionEvents` | `{ onEvent, lastSeenSequenceNumber?, sessionId? }` | unsubscribe function |
| `getSessionDiagnostics` | `{ sessionId? }` | read-only diagnostics record |
| `cancelQueuedSession` | `{ sessionId }` | `{ sessionId, state: "cancelled" }` or a named failure |

`startMinecraftSession` **does** take `minecraftVersion`, `cachePath`, and `requestId`. If Lab omits version or cache path, start uses the values from the last successful `prepareRuntime` in this process. If those last values disagree with the version or cache Lab thinks Runtime Setup checked, Lab should pass the same two values on start. Start never silently launches a different Minecraft version than the one recorded on the session snapshot.

`packFolder` is required and must be an absolute path to a datapack folder, or the token `vanilla` (or `vanilla:<minecraftVersion>`) for a vanilla world with no overlay pack. The Isolation Demo fixture is an absolute folder path inside this package. Lab must not pass that fixture unless the founder pointed at a folder.

`seed` is a **decimal string** of the signed 64-bit world seed, including values outside `Number.MAX_SAFE_INTEGER`. A JavaScript number is rejected with permanent `seed-not-decimal-string`.

`mode` is `"client"` or `"server"`.

If `worldSavePath` is omitted, this package chooses a new world folder under `<cachePath>/worlds/` named from the pack folder name and seed, with a suffix if that name already exists, and returns the absolute `worldPath` at `world-ready`.

If `worldSavePath` already exists, this is reopen. The requested seed must match the world’s seed. A mismatch is permanent `world-seed-mismatch` and names both seeds. The world’s copied datapack hash must match the requested pack’s hash after preflight. A hash mismatch is permanent `world-pack-mismatch` and names both hashes, the pack folder, the world path, and the seed. Silent replacement of a saved world’s datapack is refused.

`requestId` is the idempotency key. The same `requestId` while that start is queued, starting, live, or already finished returns the existing session id and does not queue a second world. A new Start click uses a new `requestId`. After a crash, Start again is a new `startMinecraftSession` with a new `requestId` and the same pack folder and seed.

`acceptRuntimeEula` requires `confirmed: true` after the founder confirmed the EULA text. This package never writes EULA acceptance from `prepareRuntime` or start.

### Readiness, snapshot, ports, stop, logs, diagnostics

**`prepareRuntime` result**

```text
{
  ok: true,
  status,                 // "ready" | "missing-jdk" | "missing-jars" | "eula-needed"
  minecraftVersion,
  cachePath,
  jdkPath,                // present when a JDK was found
  jdkMatchesRelease,      // boolean
  jarsPresent,            // boolean
  eulaAccepted,           // boolean
  help                    // one sentence the founder can act on
}
```

`missing-jars` means the Minecraft game files for that version are missing from the cache. `chunk-sampler` currently plans the same setup result as `missing-game-files`. This package keeps `missing-jars` as its public code and maps the same cache inspection. `missing-jdk`, `missing-jars`, and `eula-needed` are setup results with `ok: true` and a help sentence.

Default `downloadMissingGameFiles` is `false`, so Recheck inspects without a side-effect download. Runtime Setup Download passes `true` after confirmation. Start does not download. If start is invoked while the runtime is not ready, the accepted start fails permanently with `runtime-not-ready` and the setup status named.

**Session snapshot (`getMinecraftSession`)**

```text
{
  ok: true,
  sessionId,
  state,                  // none | queued | starting | world-ready | spectator-ready
                          // | stopping | crashed | stopped | stopped-without-save | cancelled
  packFolder,
  seed,                   // decimal string
  mode,                   // client | server
  minecraftVersion,
  cachePath,
  worldPath,
  ports,                  // { game?, query?, rcon? }  rcon password omitted
  logPath,
  lastEvent,
  lastSequenceNumber,
  lastError,              // { class, code, message, ...named fields } or null
  requestId,
  packContentHash,
  generationSource,       // custom-pack | vanilla-datapack | experiment-snapshot | fixture-pack | vanilla-token
  worldDatapackName,
  sourcePackFolderMissing,
  viewpoint               // { x, y, z } after spectator-ready
}
```

Omitting `sessionId` returns the live session, or the most recent session if none is live, or `state: "none"`. An unknown id is permanent `unknown-session-id`.

**Stop result**

```text
{
  ok: true,
  sessionId,
  state,                  // "stopped" | "stopped-without-save"
  worldPath,
  saveResult,             // "saved" | "not-saved"
  unsaved,                // required when saveResult is "not-saved"
  logPath
}
```

The world folder stays on disk in both cases.

**Log read**

```text
{
  ok: true,
  sessionId,
  logPath,
  lines,                  // latest lines, newest last
  logFileMissing          // true after a crash if the expected file is absent
}
```

**Diagnostics (`getSessionDiagnostics`)** stay secondary: JDK path, cache path, pack folder, seed, world save path, launch command, ports, log path, prepare and start timings, pid, retry counts, last permanent or transient error. Telemetry does not replace world path, session state, or the Minecraft window.

### Events

```text
{
  sequenceNumber,         // strictly increasing per supervisor process
  sessionId,
  event,                  // queued | starting | world-ready | spectator-ready
                          // | stopping | crashed | stopped
  time,                   // ISO-8601
  payload
}
```

| Event | Payload |
| --- | --- |
| `queued` | sessionId, packFolder, seed, mode, requestId |
| `starting` | sessionId, mode, packFolder, seed, minecraftVersion |
| `world-ready` | sessionId, worldPath, ports, mode, packContentHash |
| `spectator-ready` | sessionId, viewpoint `{ x, y, z }` |
| `stopping` | sessionId, worldPath |
| `crashed` | sessionId, logPath, packFolder, seed, worldPath |
| `stopped` | sessionId, worldPath, saveResult (`saved` \| `not-saved` \| `cancelled`) |

`sessionEvents` accepts an optional last-seen sequence number and replays from the session event log. Delivery is at least once. A gap is visible; Lab recovers with `getMinecraftSession`. Lab should not poll as a substitute for events.

A queued start that is cancelled emits `stopped` with `saveResult: "cancelled"` and snapshot state `cancelled`. A start that fails before the process launches keeps a named `lastError` on the snapshot and emits `stopped` with `saveResult: "not-saved"` only if a world folder was created; otherwise the snapshot stays readable with the permanent error. `crashed` is reserved for unexpected process exit after launch.

### Time budgets

| Call | Budget | After the budget |
| --- | --- | --- |
| `prepareRuntime` inspect, no download | 5 seconds | permanent `prepare-timeout` naming cache path and version |
| `prepareRuntime` download | retries with backoff for 15 minutes | transient-exhausted, names the file that failed |
| `startMinecraftSession` return of `sessionId` | 1 second | the call still must return a session id; queueing is local |
| pack preflight and copy | 30 seconds, including wait for an in-flight pack write | transient `pack-inspect-timeout` or the producer’s permanent pack code |
| world-ready wait | no kill timeout; first generation may take several minutes | after 10 minutes still generating, snapshot stays `starting` with transient `world-still-generating`; the session continues |
| `openSpectator` | waits until world-ready or 10 minutes | transient `world-not-ready` with current state; not a permanent failure solely because generation is unfinished |
| `stopMinecraftSession` save | retries for 5 minutes | `stopped-without-save`, names world path and what was not saved |
| `captureSessionView` | 30 seconds | transient `window-busy` if the window never became capturable |
| port busy / process start hiccup | retry with backoff for 2 minutes | transient-exhausted with port or log path named |

Lab should keep Recheck, Start’s later world-ready wait, Spectator, and Stop busy according to these budgets. A long first world-ready is not a failure.

### Reattach after Lab process exit

A live Minecraft session **survives** the Minecraft Lab process exiting. This package owns a local session supervisor and on-disk session records under `<cachePath>/sessions/`. After Lab restarts, `getMinecraftSession({})` or `getMinecraftSession({ sessionId })` describes the live session so Session Status can reattach, resubscribe to `sessionEvents`, and call stop or spectator. The Minecraft client window, if it was a client session, stays owned by that supervisor.

### Concurrency and durability

- First version: one live session at a time.
- A second start while a session is live or stopping is accepted, queued, and given a `sessionId` immediately. Callers do not serialize starts.
- `cancelQueuedSession` exists. It cancels only a start that is still `queued` and has not begun `starting`. After `starting`, cancel is permanent `session-already-starting`; Lab then uses Stop.
- Background cache cleanup, log rotation, and leftover-process sweep yield to start, spectator, and stop. Those customer calls are not rejected or dropped.
- World save on stop is kept, or stop waits and retries until the save finishes or the time budget ends with a named unsaved path.
- A crash keeps pack folder, seed, world path, and log path.
- Game jars, assets, and vanilla dumps stay in the local gitignored cache. This package never asks Lab to commit them.

### Shared cache layout with `chunk-sampler`

Default cache path: `~/.cache/minecraft-projects/game-files`, overridable by the caller or `MINECRAFT_GAME_CACHE`. Layout:

```text
<cachePath>/
  versions/<minecraftVersion>/client.jar
  versions/<minecraftVersion>/server.jar
  libraries/
  assets/
  eula-accepted.json
  worlds/                 # runtime world artifacts
  sessions/               # session snapshots, event logs, process logs
```

Both packages inspect this cache. They do not download jars a second way. Phase 06 of `minecraft-session` will match the layout `chunk-sampler` implements if that package freezes a compatible tree first; the default path above is the shared target.

### Error codes

| Code | Class | Meaning |
| --- | --- | --- |
| `runtime-not-ready` | permanent until setup is fixed | Start while `missing-jdk`, `missing-jars`, or `eula-needed` |
| `unknown-minecraft-version` | permanent | Version string is not a supported release id |
| `cache-unwritable` | permanent | Cache path cannot be created or written |
| `eula-not-confirmed` | permanent | `acceptRuntimeEula` without `confirmed: true` |
| `pack-folder-required` | permanent | `packFolder` omitted |
| `pack-folder-missing` | permanent | Path does not exist |
| `pack-rejected-by-minecraft` | permanent | Datapack failed to load after launch; names log path |
| `pack-incomplete` | permanent | Preflight `completeForSession` false; names missing ids |
| `version-mismatch` | permanent | Pack format does not match `minecraftVersion` |
| `requires-loader` | permanent | Pack cannot load as a data pack |
| `world-seed-mismatch` | permanent | Existing world seed differs; names both seeds |
| `world-pack-mismatch` | permanent | Existing world pack hash differs; names both hashes |
| `world-unreadable` | permanent | World save exists and cannot be opened |
| `unknown-session-id` | permanent | Named id |
| `no-client-window` | permanent | Spectator or image capture requested on a server session |
| `session-not-ready-for-spectator` | permanent | Spectator on stopped, crashed, or cancelled session |
| `session-already-starting` | permanent | Cancel after the queued start began |
| `seed-not-decimal-string` | permanent | Seed was not a decimal string |
| `download-interrupted` | transient | Retried until the download budget ends |
| `port-busy` | transient | Retried until the port budget ends |
| `process-start-hiccup` | transient | Retried until the start budget ends |
| `save-delayed` | transient | Stop retries until the save budget ends |
| `world-not-ready` | transient | Spectator or capture before world-ready, after wait budget |
| `world-still-generating` | transient | Snapshot after 10 minutes still `starting`; session continues |
| `window-busy` | transient | Capture while the client window cannot be copied |
| `pack-inspect-timeout` | transient | Preflight wait ended; start record stays readable |
| `io-busy` | transient | Cache or world filesystem busy; retried with time-bounded backoff |

Every failure Lab shows is classed permanent or transient, with a stable `code` and a message that names the relevant pack folder, seed, world path, session id, cache path, or log path.

Forbidden contracts this package will not use: reject the start and tell the founder to click Start again; retry once then move on; require Lab to serialize starts; drop a queued start because cleanup is running; emit an error and discard pack folder or seed.

### `captureSessionView`

Included in the first implementation. Image format is PNG. Client world-ready sessions write the still to `outputImagePath`. Server sessions return `worldPath` and `no-window`. Lab can ship founder screens without Capture. The agent path still needs world path and logs even if Capture is unused.

### Testing hooks for Lab Phase 06

Lab integration tests call the public library, not a private Minecraft spawn path.

1. Import the same public functions the Isolation Demo uses.
2. Fixture pack for package tests lives at `packages/lib/minecraft-session/fixtures/vanilla-fixture-pack/`. Lab production screens load it only if the founder points at a folder.
3. Fault injection, off by default, enabled for tests by `MINECRAFT_SESSION_FAULTS` or `enableSessionFaultInjection({ delayStopSaveMs, crashAfterReady, interruptDownload, dropEventSubscriber, failWorldSave })`:
   - delay stop-save so a second start queues
   - crash the session process
   - interrupt a download
   - drop an event subscriber
   - fail a world save
4. Stable error `code` values in the table above.
5. `mode: "server"` runs with no display.
6. After stop or crash, world path and log path remain readable.
7. Concurrency proof commands, planning names: `make -C packages/lib/minecraft-session test` and `make -C packages/lib/minecraft-session test-integration`. They cover overlapping start during stop, two overlapping starts, and cache cleanup during start.
8. Seed round-trip: `"9223372036854775807"` survives start, snapshot, events, crash, and reopen.

### Answers Lab asked Phase 05 to settle

1. Function names stay as listed. Start takes `minecraftVersion`, `cachePath`, and `requestId`, and can also bind version and cache from the last `prepareRuntime`.
2. Record shapes are frozen above.
3. Seed type is a decimal string.
4. Time budgets are named above.
5. A live session survives Lab process exit. Reattach with `getMinecraftSession` and `sessionEvents`.
6. `cancelQueuedSession` exists for queued starts only.
7. Error codes are listed above.
8. `captureSessionView` writes PNG and is in the first implementation.
9. First path is a data pack. `requires-loader` is the named failure if Fabric would be required.
10. Shared cache path and layout are named above.

### Rejected or deferred

- Embedding the Isolation Demo inside Minecraft Lab.
- Substituting a fixture pack when Lab omits `packFolder`.
- Automatic spectator on world-ready.
- Looking up Experiment ids in this package.
- Requiring Lab to serialize starts.
- Treating a multi-minute first world-ready as a start failure.
- Committing or redistributing Minecraft jars.

### Open questions

- The exact Minecraft release id for “current targeted release” is chosen at Phase 06 from the then-current Java Edition release line.
- worldgen-files Phase 05 may rename pack preflight or the vanilla session folder. This package will call the frozen worldgen-files inspection once that response exists. Until then, start still fails permanently with the pack folder named when the folder is missing or unloadable.
- If `chunk-sampler` freezes a different default cache path, both packages should adopt one path before founder Runtime Setup ships. This response’s target is `~/.cache/minecraft-projects/game-files`.
