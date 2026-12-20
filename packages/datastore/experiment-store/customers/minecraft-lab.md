# Customer: minecraft-lab

`apps/minecraft-lab` consumes `packages/datastore/experiment-store`.

## 1. Producer's initial understanding of the customer

Minecraft Lab starts a client or server with a custom pack and helps the founder fly in spectator. It can open a saved Experiment. It does not invent biome ideas.

This producer understands the customer as:

- A reader of the same store Fast Preview Lab writes, so a pack invented in Fast Preview Lab is the pack Minecraft Lab opens.
- A caller of `listExperiments` and `getExperiment`. The first screen, Start Session, selects the latest saved experiment when one exists.
- A reader of pack snapshot files through `getPackSnapshotFile` or through the pack files `getExperiment` names.
- A reporter, not a guesser: if the experiment id is missing, Minecraft Lab says so and does not invent a different pack.
- An optional writer of `saveSessionPointer` and `updateNotes` after a session starts or stops. Those writes record history. They do not start or stop Minecraft.
- A watcher of `watchExperiments` so a newly saved experiment from Fast Preview Lab can appear without a private copy of the list.

Durability this customer relies on:

- `getExperiment` returns the durable pack snapshot, seeds, and notes, or a named not-found error.
- A session pointer save is kept or retried until saved.
- Reads are not rejected because the store is compacting or indexing.

This store does not own live session processes or world-folder caches. Minecraft Lab and `minecraft-session` own those. This store may keep a world path pointer after the session reports it.

## 2. Customer request

This section is Minecraft Lab’s own request, written after reading the producer
understanding in section 1. Minecraft Lab agrees with that picture and asks for
the concrete contract below so Start Session, Session Status, the agent CLI,
and the Fast Preview Lab handoff can reopen the same Experiment Fast Preview
Lab saved.

### Who this customer is

Minecraft Lab is the founder-facing truth-check app. The founder opens a custom
Biome Pack in a real Minecraft world and flies through it in spectator. An AI
helper is the same customer on a second path: it lists Experiments, loads one
by id, starts a **server** session, reads world path and logs, records that the
session happened, and stops, with no browser.

Minecraft Lab owns only screens, navigation, and the current selection
(Experiment id, pack folder, seed, client or server). It owns **no durable
production data**. Saved ideas, pack snapshots, seeds, notes, and session
history pointers live in this store. Live processes, world folders, and the
game-file cache belong to `packages/lib/minecraft-session`. Pack readability
comes from `packages/lib/worldgen-files`.

Minecraft Lab does not invent Biome Ideas, write packs, draw Fast Preview, or
keep a second experiment list.

### How Minecraft Lab will consume this package

**Preferred integration: import this datastore as an in-process library**, used
as the durable data source and event feed for Experiments. Minecraft Lab’s
local web server and agent CLI will import the public store functions and call
them with a shared `storePath`. The Isolation Demo inspector stays a separate
package-local customer. This app will not embed that inspector page.

Minecraft Lab will:

- **read** Experiments, pack snapshot folders, seed tables, notes, and session
  history from the same store Fast Preview Lab writes;
- **watch** `watchExperiments` so a pack just saved in Fast Preview Lab appears
  on Start Session without a private copy of the list;
- **write** a session history pointer through `saveSessionPointer` after a
  session Minecraft Lab started from a loaded Experiment. That write records
  history. It does not start or stop Minecraft;
- optionally call `updateNotes` only if the founder types a session note. The
  first required path records history with `saveSessionPointer` and does not
  overwrite Fast Preview Lab’s preview notes.

Minecraft Lab will **not**:

- embed this package as a UI brick (Start Session, Session Status, and Runtime
  Setup belong to the app);
- call it as a remote network service (the first slice is one development
  machine);
- call `saveExperiment`, `saveBlockVolume`, `declareSeeds`, or `saveSeedFailure`
  on the first required path. Those writes belong to Fast Preview Lab. Minecraft
  Lab still needs to **read** the seed table, volume ids, and missing/failed
  rows those writes produce;
- look up Experiments inside `minecraft-session`. Lab loads the Experiment, then
  passes `packSnapshotPath` and seed to the session package;
- keep session pointers only in memory, and not treat a world folder as an
  Experiment record.

**Alternatives considered:**

| Option | Decision |
| --- | --- |
| Import the store library in the lab process | **Preferred.** Same functions for screens, CLI, and tests. |
| Call the store as a separately launched HTTP or CLI service | Acceptable only as a thin wrapper over the same library operations. Minecraft Lab still wants one module, not a second founder-started process. |
| Embed the Isolation Demo inspector as the Experiment picker | Rejected. The founder screens, REAL/LIVE banners, pack-folder start, and Fast Preview Lab handoff are app UI. |
| Copy the pack snapshot into a lab-owned working folder, then start Minecraft from that copy | Rejected as the contract. Lab may copy later for its own cache, but `getExperiment` must return a real `packSnapshotPath` Minecraft can load. Lab will not reconstruct the pack from `getPackSnapshotFile` calls. |
| Have this store start Minecraft or look up an Experiment id for `minecraft-session` | Rejected. This store keeps records. Session launch stays in `minecraft-session`. |

### Response to the producer understanding

The producer understanding matches Minecraft Lab’s plan. These points need to
be explicit in the contract so Phase 06 lab work does not guess:

1. **Same store path as Fast Preview Lab.** Please publish the default local
   store path both apps use, gitignored, on the development machine. Lab will
   pass that path (or a founder-chosen override) on every store call. Lab will
   not keep a second experiment directory.
2. **`getExperiment` must return a launchable pack snapshot folder.** Lab then
   calls worldgen-files `explainBiomePack` on that folder and passes the same
   folder to `startMinecraftSession`. A file list alone is not enough.
3. **Latest saved Experiment on first open.** When the store is non-empty and
   the founder did not hand off an id, Start Session selects the latest saved
   Experiment. Please define “latest” as newest durable `savedAt` / `updatedAt`,
   with `listExperiments` returning newest first when `filter` is empty.
4. **Missing id is a named permanent miss.** Handoff, CLI `EXPERIMENT=<id>`,
   and a typed Experiment id all use `getExperiment`. Lab shows that id and
   does **not** substitute another Experiment, a fixture pack, or vanilla.
5. **Empty store is a valid result**, not a failure. Start Session then asks
   for a pack folder. Lab will not load a fixture as if it were saved work.
6. **Session pointer write is required** after Minecraft Lab starts a session
   from a loaded Experiment, not merely optional. Pack-folder-only starts have
   no Experiment id; lab will skip the store write in that case and will not
   invent an Experiment.
7. **`updateNotes` is optional** on this customer’s first path. If it is
   offered, it must not be the only way to record a session.
8. **README currently lists** `listExperiments`, `getExperiment`,
   `watchExperiments`, and a planning “session history pointer write”. Lab also
   needs `getPackSnapshotFile` for inspecting a named snapshot file, and
   `saveSessionPointer` as the history write. `listWriteHistory` is requested
   for Runtime Setup diagnostics, not for the first glance of Start Session.
9. **`getBlockVolume` is not required** to start Minecraft. Lab’s first path
   lets Minecraft generate the world. Seed rows and volume ids on
   `getExperiment` are still required so Start Session can offer the seeds
   Fast Preview Lab already tried.
10. **Corrupt Experiment** is a named failure. Lab will not start Minecraft
    from a half-copied snapshot.

### Screens and when each operation runs

#### Start Session

Question: which pack and seed should open, and can this machine start that
session? Runtime readiness comes from `minecraft-session`. This store supplies
the Experiment subject.

On first open, with no handoff id:

1. `listExperiments(storePath, "")` — newest first.
2. If the list is non-empty, select the first row and
   `loadExperimentForSession` → `getExperiment(storePath, experimentId)`.
3. If the list is empty, show no saved Experiment and leave pack folder empty.

On handoff or CLI `EXPERIMENT=<id>`:

1. `getExperiment(storePath, experimentId)` immediately. Do not wait for the
   list.
2. If missing, name the id. Start stays off. Do not pick the latest Experiment
   as a silent substitute.

On picker, filter, or founder-typed id:

- `listExperiments(storePath, filter)` — idea-text substring; empty lists all.
- Choosing a row or typing an id calls `getExperiment`.
- `watchExperiments(storePath, lastSeenSequence)` while the screen is open, so
  Fast Preview Lab saves appear.

After a successful load, Start Session shows idea text, Experiment id,
`packSnapshotPath`, known seeds from the seed table, notes, and prior session
history. Lab then checks pack readability through worldgen-files on
`packSnapshotPath`. Seed picker defaults: a finished seed the founder already
saw, else a declared seed, else the last session pointer’s seed, else `42` as
a typed default the founder can change. Seeds stay decimal strings.

`getPackSnapshotFile(storePath, experimentId, relativePath)` runs only if the
founder opens one snapshot file from the readout. Launch still uses the folder
path.

If the store is unreadable, the screen names `storePath` and the reason. Pack
folder start stays available. Lab does not invent Experiments.

#### Session Status

This store is not the live session authority. After `minecraft-session`
reports `world-ready`, crash, or stop, and the session was started from a
loaded Experiment, lab calls `recordSessionHistory` → `saveSessionPointer`.

Lab will write a pointer:

- when the world is ready, with outcome `world-ready`;
- again when the session stops, with outcome `stopped` or
  `stopped-without-save`;
- when the session crashes, with outcome `crashed` and the log path.

Each write is a new pointer for that outcome, not an in-place rewrite of an
earlier pointer. `getExperiment` later lists the history newest last or newest
first; please pick one and document it. Reopen uses the same Experiment id,
seed, and world path; after that reopen’s ready/stop/crash, lab writes more
pointers with the new session id.

`updateNotes` runs only if the founder adds a note on this screen. Lab will
not replace existing notes with an empty string unless the founder cleared
them on purpose.

Background `watchExperiments` must not block Spectator, Stop, or a pointer
write.

#### Runtime Setup

This screen does not list Experiments. Secondary diagnostics may call
`listWriteHistory(storePath)` and show the last store sequence number, last
pointer write, and last permanent or transient store error. Telemetry does
not replace the Experiment picker.

#### Agent CLI

Planning command:
`make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server`

The CLI calls the same store functions as the screens:

1. `getExperiment(storePath, experimentId)` — named miss if absent.
2. lab starts a server session with that Experiment’s `packSnapshotPath` and
   seed (session package, not this store).
3. `saveSessionPointer` after world-ready and after stop, held until durable.
4. print Experiment id, session id, world path, log path, and pointer id /
   sequence, or a named store retry still in progress.

Spectator flight stays a human check. The agent path needs JSON-readable
store records with no browser.

### Requested library surface

Planning names, not frozen syntax. Please freeze the language-level shapes in
the producer response. Minecraft Lab is a local web app, so **seeds are
decimal strings**. A JavaScript number cannot hold every 64-bit Minecraft
seed. Please accept and return seeds as decimal strings on list, get, watch,
and pointer writes.

Every call takes `storePath`. Failures need `class: "permanent" | "transient"`,
a stable `code`, and the `storePath`, `experimentId`, record kind, or
`idempotencyKey` when those exist.

#### `listExperiments(storePath, filter)`

- **Input:** store path; filter as idea-text substring. Empty filter lists all.
- **Output:** rows, newest saved/updated first.

```text
{
  experimentId,
  idea,
  savedAt,                 // ISO-8601 of the durable save
  updatedAt,               // ISO-8601 of the last durable change
  seedStatusSummary,       // e.g. "6 of 8 seeds finished"
  lastSequenceNumber
}
```

Empty array is success. Unreadable store is a named failure, not an empty
list pretending the store is empty.

#### `getExperiment(storePath, experimentId)`

- **Input:** store path, experiment id.
- **Output:** the full durable record Minecraft Lab needs to start a session.

```text
{
  experimentId,
  idea,
  notes,
  savedAt,
  updatedAt,
  packSnapshotPath,        // absolute folder Minecraft can load; required
  packSnapshotId,          // stable id of the copied snapshot
  packFiles: [             // relative paths inside packSnapshotPath
    { relativePath, roleHint? }
  ],
  seedTable: [
    {
      seed,                // decimal string
      status,              // "finished" | "failed" | "missing"
      volumeId?,           // present when finished
      failureReason?       // present when failed; names pack, seed, region
    }
  ],
  sessionPointers: [
    {
      pointerId,
      sessionId,
      seed,                // decimal string
      packSnapshotId,
      packSnapshotPath,
      worldPath,
      mode,                // "client" | "server"
      startedAt,
      stoppedAt?,          // absent while still described as world-ready
      outcome,             // "world-ready" | "spectator" | "stopped"
                           // | "stopped-without-save" | "crashed"
      logPath?,
      unsaved?,            // required when outcome is stopped-without-save
      sequenceNumber
    }
  ],
  lastSequenceNumber
}
```

`packSnapshotPath` must remain a stable, readable folder for the life of the
Experiment. Later edits to the original working pack folder must not change
it. Missing id: permanent `experiment-not-found`, naming store path and id.
Corrupt or incomplete snapshot: permanent `experiment-corrupt` or
`pack-snapshot-missing`, naming store path, experiment id, and the missing
path. Transient read errors retry. Lab will not copy files out of the store
to reconstruct a pack.

#### `getPackSnapshotFile(storePath, experimentId, relativePath)`

- **Output:** `{ experimentId, relativePath, roleHint?, contents, encoding }`
  (`encoding` `"utf-8"` for JSON/text pack files; binary files documented if
  any).
- Missing experiment, missing file, or a path that escapes the snapshot:
  permanent, naming experiment id and relative path.
- Lab uses this to show one file. It does not launch Minecraft from file
  contents.

#### `saveSessionPointer(storePath, experimentId, sessionPointer, idempotencyKey)`

- **Action:** append a session history pointer. Do not start, stop, or delete
  the world. Do not require the live process to still exist.
- **Output:** `{ pointerId, sequenceNumber }`.

Preferred `sessionPointer`:

```text
{
  sessionId,               // from minecraft-session
  seed,                    // decimal string
  packSnapshotId,
  packSnapshotPath,        // folder that was launched
  worldPath,
  mode,                    // "client" | "server"
  startedAt,               // ISO-8601
  stoppedAt?,              // ISO-8601 when stopped
  outcome,                 // "world-ready" | "spectator" | "stopped"
                           // | "stopped-without-save" | "crashed"
  logPath?,                // required for crashed when the session named it
  unsaved?                 // required for stopped-without-save
}
```

`idempotencyKey` is required. Lab will use a stable key per
`(experimentId, sessionId, outcome)`, for example
`minecraft-lab:<experimentId>:<sessionId>:<outcome>`. Retrying that key returns
the original `pointerId`. A new outcome for the same session uses a new key.

Unknown experiment id is permanent and named. Accepted writes are kept or
retried until durable.

#### `updateNotes(storePath, experimentId, notes, idempotencyKey)`

Optional for this customer. If offered:

- replace notes only when the founder asked;
- return `{ sequenceNumber, notes }`;
- unknown id is permanent;
- retrying the same key returns the original saved notes.

#### `watchExperiments(storePath, subscription, lastSeenSequence?)`

Lab subscribes while Start Session is open and while the agent CLI waits.

Events this customer will handle:

| Event | Lab action |
| --- | --- |
| `experiment-saved` | Insert or refresh the Experiment list; if Start Session had no selection, select this latest save |
| `experiment-updated` | Reload the open Experiment if ids match; refresh the list row |
| `seeds-declared` | Refresh the open seed table |
| `volume-saved` | Refresh the open seed table and list summary |
| `seed-failed` | Refresh the open seed table; keep the failed seed visible |
| `notes-updated` | Refresh notes on the open Experiment |
| `session-pointer-saved` | Refresh session history on the open Experiment |

Each event carries at least `storePath`, `experimentId`, `sequenceNumber`,
`time` (ISO-8601), and the ids named in the producer spec (`seed`, `volumeId`,
`pointerId`, `reason`, seed list). Delivery is at least once. Lab treats
`sequenceNumber` plus `experimentId` as the idempotent key and ignores
duplicates. A gap triggers `listExperiments` plus `getExperiment` for the open
id. Reconnect passes `lastSeenSequence`. Do not skip a sequence number
silently.

Lab does not poll as a substitute for events. List and get remain the
recovery path after a gap, a lab UI restart, or a CLI wait.

#### `listWriteHistory(storePath, experimentId?)`

Requested for Runtime Setup diagnostics. Entries: sequence number, time,
operation, experiment id, outcome. A gap is returned as a gap.

#### Operations this customer will not call on the first path

`saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`,
`getBlockVolume`. Lab still needs those writes, once durable, to appear on
`getExperiment` and `watchExperiments` so the seed picker and list summary
match Fast Preview Lab.

### Shared store path and “latest”

Please document in the producer response:

- the default `storePath` on a development machine;
- that Fast Preview Lab and Minecraft Lab both open that path;
- that sandbox paths used by the Isolation Demo never appear as the production
  default;
- that `listExperiments` with an empty filter returns newest first, so “latest
  saved Experiment” is row 0, or provide `getLatestExperiment(storePath)`.
  Lab prefers newest-first list plus `getExperiment`. A dedicated latest call
  is optional.

Minecraft Lab will show a **REAL EXPERIMENTS** banner. Fixture or sandbox rows
must never mix into a production `storePath` unlabeled.

### Timing Minecraft Lab will assume

Please name the actual budgets in the producer response. Until then, lab will
treat these as the expected shape:

- `listExperiments` and `getExperiment` return promptly on a local disk store.
  Lab will not treat a compaction-period wait as a rejected read.
- `watchExperiments` delivers an event after the write is durable, not when
  the write is only queued.
- `saveSessionPointer` returns `pointerId` and `sequenceNumber` only after the
  pointer is durable, **or** returns an accepted-and-held handle lab can wait
  on. Lab will show the pointer as saved only after it is kept. A held write
  stays visible as “retry still in progress”, never as a silent drop.
- Lab will not serialize Start behind a store list refresh.

### Error behavior, retry, and reopen

Every failure Minecraft Lab shows must be classed **permanent** or
**transient**, with a stable `code` and a message that names `storePath`,
`experimentId`, snapshot path, or pointer when those exist.

Permanent examples lab must be able to show without retrying the same input:

- `store-unreadable` — names `storePath` and why
- `experiment-not-found` — names store path and id; lab does not substitute
- `experiment-corrupt` / `pack-snapshot-missing` — names experiment id and path
- `pack-file-not-found` — names experiment id and relative path
- `invalid-session-pointer` — missing seed, world path, session id, or outcome
- write against an unknown experiment id

Transient examples this store retries itself, with backoff bounded by time,
while lab keeps the request accepted:

- disk busy, lock wait, index rebuild, compaction
- temporary unreadable read
- pointer save accepted but not yet on disk

Forbidden producer contracts, including copy lab would otherwise inherit:

- reject a read because compaction is running
- retry once then move on
- require Minecraft Lab to serialize store calls
- drop a session pointer and emit an error as a substitute for saving
- return a different Experiment when the requested id is missing
- silently skip a declared seed that has no volume and no failure

Reopen does not rewrite the Experiment. Lab starts Minecraft again with the
same `packSnapshotPath`, seed, and world path, then appends new session
pointers. There is no undo stack for pointer writes. A mistaken extra pointer
is history; lab will not ask the store to delete production history in the
first slice.

If lab’s process restarts, `listExperiments` / `getExperiment` must still
return durable records and pointers. Unsaved in-memory lab state is not this
store’s job. Held pointer writes that were accepted before the crash must
finish on store restart or fail with a named permanent error.

### Concurrency and durability Minecraft Lab requires

- Fast Preview Lab may save an Experiment, volumes, and notes while Minecraft
  Lab lists, loads, watches, and writes session pointers. This store serializes
  durable writes for one `storePath`. Lab will not lock or serialize with Fast
  Preview Lab.
- Two lab pointer writes may overlap (world-ready and a later stop, or CLI plus
  UI). Both are kept. Idempotency keys prevent duplicates for the same outcome.
- Background compaction, retention, indexing, and logging yield to lab reads
  and pointer saves. Those customer calls are not rejected, and no saved
  Experiment disappears.
- A declared seed with no volume and no failure stays `missing` on the seed
  table lab displays.
- Sequence numbers increase by one per durable write. A gap stays visible.
- Retrying the same `idempotencyKey` returns the original pointer.
- Permanent loss names store path, experiment id, record kind
  (`session-pointer` or `notes`), and the time range of the failed write.

### Telemetry versus events

Lab will subscribe to `watchExperiments` for founder-visible Experiment list
updates.

Runtime Setup may show a secondary diagnostics record. Please expose a
read-only snapshot, for example `getStoreDiagnostics(storePath)` or fields
lab can read without mutating the store:

- store path, last sequence number, write-queue depth
- last pointer save accepted / durable / retrying / permanently failed
- last compaction or index pass, including whether it waited for customer work
- last permanent or transient error class

Hashes and internal file offsets may exist for the Isolation Demo details
disclosure. Minecraft Lab will keep those secondary. Telemetry does not
replace Experiment id, pack snapshot path, seed table, or session history.

### Testing hooks Minecraft Lab needs for Phase 06

Minecraft Lab’s validation has to cross the real package boundary. Isolated
fakes are not enough for the durability claims, but lab still needs these
hooks so Start Session, handoff, CLI, and pointer writes can be tested:

1. The same public functions the Isolation Demo uses. Lab will not import
   demo internals.
2. A documented default production `storePath`, plus a clearly labeled sandbox
   store path for lab integration tests. Production Start Session will not
   open the sandbox unless a test or founder points at it.
3. A way to seed a real Experiment (idea, pack snapshot folder, declared
   seeds, one finished seed, one failed seed, one missing seed) so lab can
   prove list, load, seed table, and “latest selected”.
4. Fault injection lab tests can turn on: delay a pointer save so “retry still
   in progress” is visible; crash the store after accept and before durable
   write; drop a watch subscriber; return a sequence gap; make the store path
   unreadable; compact or index while lab reads and writes pointers.
5. Stable error `code` values listed above.
6. Headless list / get / watch / saveSessionPointer with no browser, matching
   the agent CLI.
7. Missing-id fixture: `getExperiment` for an id that was never saved, so lab
   can prove it names the miss and does not substitute another pack.
8. Concurrency proof: Fast-Preview-style save overlapping a lab list and a
   pointer write; overlapping pointer writes; compaction during `getExperiment`.
   No accepted pointer lost.
9. Seed round-trip: a seed larger than `Number.MAX_SAFE_INTEGER` survives
   `getExperiment`, seed table, watch events, and `saveSessionPointer`.
10. After store reopen, `packSnapshotPath` is still a folder Minecraft or
    worldgen-files can read.

Please name the test entry points in the producer response (commands or
exported test helpers). Lab integration tests will call the public library,
not read store files by a private path.

### What the producer response should settle

So Minecraft Lab Phase 06 can implement against a frozen contract, please
answer:

1. Final function names and TypeScript or language-level shapes for list rows,
   the full Experiment record, pack snapshot file, session pointer, watch
   events, and write-history entries.
2. Default production `storePath`, and how Fast Preview Lab and Minecraft Lab
   share it.
3. Whether “latest” is newest-first `listExperiments` or a dedicated call.
4. Exact `packSnapshotPath` layout and lifetime.
5. Seed type. Lab requests a decimal string.
6. Whether `saveSessionPointer` waits until durable or returns an
   accepted-and-held handle, and the time budget before a named permanent
   failure.
7. Pointer append versus update, and history sort order on `getExperiment`.
8. Whether `updateNotes` is required for this customer. Lab can ship with
   pointer-only history.
9. Error `code` list with permanent versus transient class.
10. `watchExperiments` reconnect, gap report, and event payload fields.
11. Test commands or helpers for sandbox seed data, fault injection, and
    crash recovery.
12. Confirmation that Minecraft Lab is not required to call `getBlockVolume`
    in order to start a session from an Experiment.

Minecraft Lab will keep `Spec Status: unresolved` until the app is built. This
request is the contract lab intends to call.

## 3. Producer response

This store accepts Minecraft Lab as an in-process library customer. Minecraft Lab’s local web server and agent CLI import the public store functions and call them with a shared `storePath`. This store keeps Experiments, pack snapshots, seed tables, notes, and session history pointers. Minecraft Lab starts Minecraft from the snapshot path this store returns. This store does not start, stop, or look up live sessions.

Phase 06 implements this response. The shapes below are the contract Minecraft Lab Phase 06 can call. This store’s implementation spec stays `Spec Status: unresolved` until the library is built and validated.

### How this customer will consume the store

**Accepted:** import the Node library in-process; read the same store Fast Preview Lab writes; watch `watchExperiments`; write `saveSessionPointer` after a session started from a loaded Experiment; optionally call `updateNotes` when the founder types a session note; inspect one snapshot file with `getPackSnapshotFile`; use `listWriteHistory` and `getStoreDiagnostics` on Runtime Setup.

**Rejected:**

- Embedding the Isolation Demo inspector as the Experiment picker.
- A separately launched HTTP or CLI store service as the first-slice contract.
- Reconstructing a pack from `getPackSnapshotFile` calls. `getExperiment` returns a launchable `packSnapshotPath`.
- Asking this store to start Minecraft or look up an Experiment id for `minecraft-session`.
- Substituting another Experiment, a fixture pack, or vanilla when an id is missing.
- Treating a world folder as an Experiment record.

Minecraft Lab does not need to call `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, or `getBlockVolume` to start a session. Those Fast Preview Lab writes, once durable, appear on `getExperiment` and `watchExperiments`. Minecraft Lab is not required to call `getBlockVolume` in order to start a session from an Experiment.

### Answers to the twelve points Minecraft Lab asked Phase 05 to settle

1. **Function names and shapes.** Public names stay `listExperiments`, `getExperiment`, `getPackSnapshotFile`, `saveSessionPointer`, `updateNotes`, `watchExperiments`, `listWriteHistory`, and `getStoreDiagnostics`. Language-level surface: Node library, one options object per call, Promise result `{ ok: true, ... }` or `{ ok: false, failure }` with `class`, stable `code`, `message`, and named ids. List rows, the full Experiment record, pack snapshot file, session pointer, watch events, and write-history entries use the shapes in this section.
2. **Default production `storePath`.** `<repository-root>/.local/experiment-store`. Fast Preview Lab and Minecraft Lab both open that path unless the founder overrides it. Sandbox path `<repository-root>/.local/experiment-store-sandbox` is Isolation Demo only and is never the production default. Fixture or sandbox rows never mix unlabeled into a production path.
3. **Latest.** `listExperiments` with an empty filter returns newest durable `updatedAt` first, then `savedAt`. Latest saved Experiment is row 0. `getLatestExperiment` is not added in the first implementation.
4. **`packSnapshotPath` layout and lifetime.** `{storePath}/experiments/{experimentId}/pack/`. It is a Minecraft data-pack directory with `pack.mcmeta` and `data/<namespace>/...`. It remains a stable, readable folder for the life of the Experiment. Later edits to the original working pack folder do not change it. `packSnapshotId` is the stable id of that copied snapshot.
5. **Seed type.** Decimal strings on list, get, watch, seed table, and `saveSessionPointer`.
6. **`saveSessionPointer` wait.** The call waits until the pointer is durable, then returns `{ ok: true, pointerId, sequenceNumber }`. While pending, Minecraft Lab shows retry still in progress. A held handle API is not required. Transient retry visible to the caller is bounded by 30 seconds of backoff; after that the call may return the last transient reason with `stillHeld: true` while the store keeps holding the accepted write. Permanent failure names store path, experiment id, record kind `session-pointer`, and time range.
7. **Pointer append versus update, and history order.** Each `saveSessionPointer` appends a new pointer. It does not rewrite an earlier pointer. `getExperiment` lists `sessionPointers` oldest first, in durable write order. Minecraft Lab may reverse that list for display.
8. **`updateNotes`.** Offered, and not required for Minecraft Lab’s first path. Pointer-only history is enough to record that a session happened. If Minecraft Lab calls `updateNotes`, it replaces notes only when the founder asked, and it does not become the only way to record a session.
9. **Error codes.** Listed below, with permanent versus transient class.
10. **`watchExperiments` reconnect, gap, and payload.** Same contract Fast Preview Lab receives. First subscribe with no last-seen sequence delivers later durable events and the current last sequence number. Reconnect with `lastSeenSequence` replays missed durable events or reports a named gap. Events fire after durable write. A gap triggers Minecraft Lab’s recovery of `listExperiments` plus `getExperiment` for the open id. Sequence numbers are never skipped silently.
11. **Test commands and helpers.** Planning names: `make -C packages/datastore/experiment-store test`; `openTempStore()`; `enableStoreFaults(storePath, faults)`; `crashStoreAfterAccept(storePath)`; fixture pack folder and fixture volume file inside this package; a documented way to seed a real Experiment with idea, pack snapshot, declared seeds, one finished seed, one failed seed, and one missing seed. Missing-id proof: `getExperiment` for an id that was never saved returns `experiment-not-found`. Lab integration tests call the public library.
12. **`getBlockVolume` is not required to start a session.** Confirmed.

### Points Minecraft Lab asked to make explicit

- Same store path as Fast Preview Lab: published above.
- `getExperiment` returns a launchable pack snapshot folder: accepted. A file list alone is not the launch contract.
- Latest saved Experiment on first open: newest-first list, row 0.
- Missing id is permanent `experiment-not-found`. This store does not return a different Experiment.
- Empty store is success with an empty list.
- Session pointer write is the history contract Minecraft Lab will call. Pack-folder-only starts have no Experiment id; this store is not asked to invent one.
- README and spec now name `getPackSnapshotFile`, `saveSessionPointer`, and `listWriteHistory`.
- Seed rows and volume ids on `getExperiment` remain required so Start Session can offer seeds Fast Preview Lab already tried.
- Corrupt Experiment is permanent `experiment-corrupt` or `pack-snapshot-missing`. A half-copied snapshot is never returned as launchable.

### `listExperiments`

Input: `storePath`, `filter` as idea-text substring. Empty filter lists all.

Output rows, newest first:

```text
{
  experimentId,
  idea,
  savedAt,
  updatedAt,
  seedStatusSummary,
  lastSequenceNumber
}
```

Empty array is success. Unreadable store is permanent `store-path-unreadable` or `store-path-missing`, not an empty list pretending the store is empty.

### `getExperiment`

Returns:

```text
{
  experimentId,
  idea,
  notes,
  savedAt,
  updatedAt,
  minecraftVersion,
  biomeName?,
  packSnapshotPath,
  packSnapshotId,
  savedPackFiles,
  packFiles: [{ relativePath, roleHint?, kind?, byteLength?, sha256? }],
  loadable,                 // true | false | "unchecked"
  missingReferences,
  seedTable: [
    {
      seed,                 // decimal string
      sequenceNumber?,
      status,               // "finished" | "failed" | "missing"
      volumeId?,
      failureReason?
    }
  ],
  sessionPointers: [
    {
      pointerId,
      sessionId,
      seed,
      packSnapshotId,
      packSnapshotPath,
      worldPath,
      mode,                 // "client" | "server"
      startedAt,
      stoppedAt?,
      outcome,              // "world-ready" | "spectator" | "stopped"
                            // | "stopped-without-save" | "crashed"
      logPath?,
      unsaved?,
      sequenceNumber
    }
  ],
  lastSequenceNumber
}
```

A declared seed with no volume and no failure stays `missing`. Transient read errors retry. Minecraft Lab does not copy files out of the store to reconstruct a pack.

### `getPackSnapshotFile`

Returns `{ experimentId, relativePath, fileName, roleHint?, contents, encoding }` with `encoding` `"utf-8"` for JSON and text pack files. Binary files, if a later pack contains them, are documented with encoding `"base64"`. Missing experiment, missing file, or a path that escapes the snapshot is permanent and names experiment id and relative path. Launch still uses the folder path.

### `saveSessionPointer`

Accepted input: `storePath`, `experimentId`, `sessionPointer`, `idempotencyKey`.

Accepted `sessionPointer` fields: `sessionId`, decimal-string `seed`, `packSnapshotId`, `packSnapshotPath`, `worldPath`, `mode` (`client` or `server`), `startedAt`, optional `stoppedAt`, `outcome`, optional `logPath`, optional `unsaved`. Required outcomes: `world-ready`, `spectator`, `stopped`, `stopped-without-save`, `crashed`. `logPath` is required when outcome is `crashed` and the session named it. `unsaved` is required when outcome is `stopped-without-save`.

The write appends history. It does not start, stop, or delete the world, and it does not require the live process to still exist.

Minecraft Lab’s stable key per `(experimentId, sessionId, outcome)`, for example `minecraft-lab:<experimentId>:<sessionId>:<outcome>`, is accepted. Retrying that key returns the original `pointerId`. A new outcome for the same session uses a new key.

Unknown experiment id is permanent `experiment-not-found`. Missing seed, world path, session id, or outcome is permanent `invalid-session-pointer`. Two overlapping pointer writes are both kept.

### `updateNotes`

Offered. Returns `{ ok: true, sequenceNumber, notes }` after durable. Unknown id is permanent. Retrying the same key returns the original saved notes. Minecraft Lab’s first required path can ship with pointer-only history.

### `watchExperiments` events Minecraft Lab will handle

All seven store events are emitted: `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, `session-pointer-saved`. Each carries at least `storePath`, `experimentId`, `sequenceNumber`, `time`, and the ids named for that event (`seed`, `volumeId`, `pointerId`, `reason`, `seedList`). Delivery is at least once. Minecraft Lab may treat `sequenceNumber` plus `experimentId` as its idempotent key. This store also includes seed, volume id, or pointer id on the matching events so a subscriber can ignore duplicates more tightly.

Background `watchExperiments` does not block Spectator, Stop, or a pointer write. Reads are not rejected because compaction is running.

### `listWriteHistory` and diagnostics

`listWriteHistory(storePath, experimentId?)` returns sequence number, time, operation, experiment id, and outcome. A gap is returned as a gap.

`getStoreDiagnostics(storePath)` returns store path, last sequence number, write-queue depth, last pointer save accepted / durable / retrying / permanently failed, last compaction or index pass including whether it waited for customer work, and last permanent or transient error class. Hashes and internal offsets stay secondary.

### Timing Minecraft Lab can assume

- `listExperiments` and `getExperiment` return promptly on a local disk store. A compaction-period wait is wait, not a rejected read.
- `watchExperiments` delivers an event after the write is durable.
- `saveSessionPointer` returns `pointerId` and `sequenceNumber` only after the pointer is kept, or a named still-held transient result. Minecraft Lab shows saved only after the pointer is kept.
- Minecraft Lab does not serialize Start behind a store list refresh, and this store does not ask it to.

### Error codes Minecraft Lab can show

Permanent, with no retry of the same input:

- `store-path-unreadable` / `store-path-missing` (`store-unreadable` is the same failure)
- `experiment-not-found`
- `experiment-corrupt`, `pack-snapshot-missing`
- `pack-file-not-found`, `path-outside-snapshot`
- `invalid-session-pointer`
- write against an unknown experiment id
- `idempotency-conflict`
- `invalid-input`

Transient, retried by this store with backoff bounded by time while the request stays accepted:

- `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, `store-restarting`
- temporary unreadable read
- pointer save accepted but not yet on disk

Forbidden producer contracts this store will not publish: reject a read because compaction is running; retry once then move on; require Minecraft Lab to serialize store calls; drop a session pointer and emit an error as a substitute for saving; return a different Experiment when the requested id is missing; silently skip a declared seed that has no volume and no failure.

Reopen does not rewrite the Experiment. There is no undo stack and no delete of production pointer history in the first slice. A mistaken extra pointer remains history.

If Minecraft Lab’s process restarts, `listExperiments` and `getExperiment` still return durable records and pointers. Held pointer writes accepted before a store crash finish on store restart or fail with a named permanent error.

### Concurrency and durability

Fast Preview Lab may save an Experiment, volumes, and notes while Minecraft Lab lists, loads, watches, and writes session pointers. This store serializes durable writes for one `storePath`. Minecraft Lab does not lock or serialize with Fast Preview Lab. Background work yields to lab reads and pointer saves. Sequence numbers increase by one per durable write. A gap stays visible. Retrying the same `idempotencyKey` returns the original pointer.

### Testing hooks

The same public functions the Isolation Demo uses. Documented production and sandbox paths. A way to seed a real Experiment with finished, failed, and missing seeds. Fault injection for delayed pointer save, crash after accept, dropped watch subscriber, sequence gap, unreadable store path, and compaction during `getExperiment` and pointer writes. Stable error `code` values. Headless list, get, watch, and `saveSessionPointer` with no browser. Seed larger than `Number.MAX_SAFE_INTEGER` round-trips as a decimal string on `getExperiment`, seed table, watch events, and `saveSessionPointer`. After store reopen, `packSnapshotPath` is still a folder Minecraft or `worldgen-files` can read. Overlapping Fast Preview Lab saves and Minecraft Lab pointer writes keep every accepted pointer.

### Tradeoffs

- Waiting until durable on `saveSessionPointer` is simpler for the “show saved only after kept” rule than a held-handle API. Minecraft Lab already plans to show retry still in progress while the call is pending.
- Oldest-first pointer history matches write-log order and sequence numbers. Start Session can reverse the list if it wants newest activity first.
- `updateNotes` stays available and optional, so a founder session note can be kept without making notes the history record.
- This store inventories pack snapshots with `worldgen-files` on save so `packSnapshotPath` stays a folder Minecraft can load. Minecraft Lab still calls `explainBiomePack` itself before Start; that check is Minecraft Lab’s, not a substitute for the store path.

### Open questions

- The exact `worldgen-files` inventory function name waits on that package’s Phase 05 response. The store contract to Minecraft Lab remains: `packSnapshotPath` is a launchable copied folder, and `loadable` plus `missingReferences` are on the Experiment record when inventory recorded them.
- Volume-file format details wait on `chunk-sampler` Phase 05. Minecraft Lab does not need that format to start a session. Seed rows still appear on `getExperiment` after Fast Preview Lab saves volumes.

Minecraft Lab can implement against this contract. A missing Experiment id stays a named miss.
