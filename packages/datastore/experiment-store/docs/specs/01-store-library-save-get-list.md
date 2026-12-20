Depends On: none
Cross-Product Depends On: packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:42Z
Product: packages/datastore/experiment-store

# 01 — Store library: save, get, list, immutable snapshots, decimal seeds, and the write log

This is the first implementation work order for `packages/datastore/experiment-store`. It builds the Node store library that can save an experiment with an immutable pack snapshot, reopen it, list experiments, read one snapshot file, update notes, append a session history pointer, and show the durable write log.

Volume and seed-sweep writes belong to `02-volume-and-seed-sweep-records.md`. Crash recovery, the overlapping-write queue proofs, `watchExperiments`, and compaction yield belong to `03-crash-recovery-queue-watch-compaction.md`. The Isolation Demo belongs to `04-isolation-demo-inspector-and-demo-agent.md`.

This spec is resolved after the store library was built and the acceptance criteria passed.

## Goal

Keep every saved Experiment — one saved Biome Idea, its Biome Pack snapshot, notes, Minecraft version, and session history pointers — so Fast Preview Lab and Minecraft Lab reopen the same idea and pack after a crash, a second try, or a later session.

This package is the durable list. Other packages write packs, generate blocks, draw previews, or start Minecraft. This work order keeps the experiment record, the copied pack snapshot, notes, session pointers, and the write log.

## Product kind and path

- Path: `packages/datastore/experiment-store`
- Kind: datastore package
- Runnable production app: none. Fast Preview Lab and Minecraft Lab are the production apps.
- First implementation language: Node library. Local web apps import it in-process.
- This work order does not build the Isolation Demo page.

## Terms

| Name | Meaning |
| --- | --- |
| Biome Idea | A plain-language description of a whole place: hills, colors, textures, 3D geometry, surface, and generation |
| Biome Pack | The Minecraft data pack that realizes a biome |
| Experiment | One saved idea, its pack snapshot, seeds, generated samples, notes, and session history pointers |
| Store path | The folder this package treats as one experiment store |
| Pack snapshot | A copy of a Biome Pack taken at save time, kept inside the store so later edits to the original pack folder cannot silently change a saved experiment |
| Session history pointer | A saved note of a Minecraft session that already ran: pack, seed, world path, and outcome. The live process is not stored here |
| Idempotency key | A caller-chosen name for one save attempt. Retrying the same key returns the same saved record instead of creating a second experiment |
| Sequence number | A number that increases by one for each durable write in a store. The first durable sequence number is `1`. A gap means a write is missing and must stay visible |
| Decimal-string seed | A Minecraft 64-bit seed written as a decimal string so JavaScript callers keep values above `Number.MAX_SAFE_INTEGER` |
| Transient error | A failure that may succeed if the same request is retried later, such as a busy disk |
| Permanent error | A failure that will not succeed by retrying the same request, such as a missing experiment id that never existed |
| Production store path | `<repository-root>/.local/experiment-store`, the default path Fast Preview Lab and Minecraft Lab share |
| Sandbox store path | `<repository-root>/.local/experiment-store-sandbox`, Isolation Demo test writes only |

## Durable data this work order owns

**Owns in this work order:**

- Experiment records: idea, pack snapshot, notes, created and updated times, experiment id, Minecraft version, biome name when stored, `loadable`, and `missingReferences`
- Pack snapshot files copied into the store
- Preview notes and other experiment notes
- Session history pointers
- The write log: every accepted save with its sequence number, idempotency key, and outcome

**Owned later, and left empty or absent until that later spec:**

- Declared seed lists, Block Volume records, volume bytes, and failed-seed records: `02-volume-and-seed-sweep-records.md`
- The durable write queue proofs, watch/replay, and compaction: `03-crash-recovery-queue-watch-compaction.md`

**Does not own:**

- Downloaded Minecraft jars, assets, or extracted vanilla data
- Live Minecraft client or server processes
- The original pack folder a caller still has outside the store
- Fast Preview drawings, PNG exports, or 3D camera state
- Vanilla biome cards or pack-authoring guesses

A cache of world folders belongs to `packages/lib/minecraft-session`. This store may keep a pointer to a world path. It does not start, stop, or delete that world.

## Boundaries

**This work order does:** accept a save, keep it until it is durable, list and load experiments, copy an inventoried pack snapshot, append session pointers, and return write-log entries with sequence numbers.

**Neighboring pieces do instead:**

- `packages/lib/worldgen-files` reads vanilla biomes and writes or explains a Biome Pack. This store inventories a completed pack through that package, then copies the snapshot. It does not author or explain pack files for founder screens.
- `packages/lib/chunk-sampler` generates a Block Volume. Volume copy belongs to spec 02.
- `packages/lib/minecraft-session` starts and stops a live session. This store keeps a session history pointer; it does not launch Minecraft.
- `apps/fast-preview-lab` invents ideas, previews blocks, and decides when to save. It calls this store.
- `apps/minecraft-lab` opens a saved experiment and starts Minecraft. It reads this store. It does not invent a replacement pack when an experiment id is missing.

**Consume relationship:** callers hand this store files they already have. This package does not call `writeBiomePack`, `generateBlockVolume`, `sweepSeeds`, or `generationEvents`. On save it imports `worldgen-files` to inventory a pack folder, then copies the verified bytes. Blind recursive copy is out of contract.

Phase 05 of `worldgen-files` froze the shared inspection as `inspectPack`. If that package later publishes another inventory name, this store uses the published name. Required outputs remain the copy list, roles, `loadable`, `missingReferences`, and `write-incomplete`.

**Production writers in this work order:** `apps/fast-preview-lab` writes experiments, pack snapshots, and notes. `apps/minecraft-lab` writes session history pointers and may write notes when the founder asks.
**Production readers:** the same two apps, plus later apps in this repository.

## Product goals this work order must meet

1. A saved idea, pack snapshot, and notes survive process death and a second launch.
2. Fast Preview Lab and Minecraft Lab load the same experiment id and see the same pack snapshot.
3. An accepted save is kept until it is on disk. Permanent failure names the experiment id, the record, and the time range.
4. Callers do not serialize their own writes. This package owns that concurrency.
5. An AI helper can save, list, and load experiments through the same callable interface, with no browser.
6. Minecraft Lab can launch Minecraft from `packSnapshotPath` without reconstructing the pack from individual file reads.

## Customer-first durability invariants for this work order

These invariants are part of the public contract for every write this spec implements. Spec 03 adds the crash, overlap, watch, and compaction proofs. This spec must still keep the contract honest.

1. **Accept then keep.** Once `saveExperiment`, `updateNotes`, or `saveSessionPointer` accepts a request, the store holds that record until it is durable, or returns a permanent error that names what failed.
2. **Single-writer ownership per store path.** The store serializes durable writes for one store path. Callers may submit overlapping saves. Coordination stays inside this package.
3. **Idempotent retries.** A retry with the same idempotency key returns the original experiment id or pointer id. It does not create a duplicate experiment.
4. **Sequence numbers.** Every durable write gets the next sequence number for that store, starting at `1`. An empty store has `lastSequenceNumber` `0`. `listWriteHistory` shows those numbers.
5. **Time-bounded retry.** Transient failures retry with backoff. The caller-visible wait budget is 30 seconds. After that the call may return the last transient reason with `stillHeld: true`. The accepted write stays held until it is durable or a permanent error names what failed.
6. **Backpressure, not drop.** If a write is busy, the caller waits. The store does not drop the record and emit an error as a substitute for saving.
7. **Permanent loss is loud.** Permanent failure names the store path, experiment id, record kind (experiment, pack snapshot, note, or session pointer), and the time range of the failed write.
8. **Real store and sandbox store stay separate.** Writes to one `storePath` never change another `storePath`.
9. **Immutable pack snapshots.** After `saveExperiment` is durable, later edits to the caller's working pack folder do not change the saved snapshot. A changed idea is a new experiment.
10. **Decimal-string seeds.** Seeds on session pointers, and later on seed tables, are stored and returned as decimal strings.

## Library surface

Every public function takes one options object that includes `storePath`. Every function returns a Promise of a result object. Success is `{ ok: true, ... }`. Failure is `{ ok: false, failure }` with `class: "permanent" | "transient"`, a stable `code`, `message`, and the named ids that exist. Thrown exceptions are not the contract.

Mutating calls wait until the write is durable, then return ids and `sequenceNumber`. Callers show saving while the Promise is pending. A later HTTP facade, if any, must wrap these same operations.

Default paths:

- Production: `<repository-root>/.local/experiment-store`
- Isolation Demo sandbox: `<repository-root>/.local/experiment-store-sandbox`
- Tests and founder overrides: any caller-chosen `storePath`

On a development-machine local disk, a typical small pack snapshot is expected to become durable in under two seconds after accept. This spec does not publish a hard millisecond SLA.

### Result and error codes used by this work order

Permanent codes:

- `store-path-missing`, `store-path-unreadable` (`store-unreadable` is the same failure)
- `experiment-not-found`, `experiment-corrupt`
- `pack-snapshot-missing`, `pack-snapshot-unreadable`, `pack-snapshot-incomplete`
- `pack-file-not-found`, `path-outside-snapshot`
- `idempotency-conflict`
- `invalid-session-pointer`, `invalid-input`

Transient codes:

- `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, `store-restarting`

Volume and seed codes belong to spec 02.

### Operations this work order implements

#### `saveExperiment`

- **Input:** `storePath`, `idea`, `packSnapshotFolder`, `notes`, `idempotencyKey`, `minecraftVersion`, optional `biomeName`
- **Action:** inventory the completed pack through `worldgen-files` `inspectPack` with no required biome name, copy the listed files into `{storePath}/experiments/{experimentId}/pack/`, create an experiment record, assign an experiment id, append a write-log entry
- **Output:** `experimentId`, `sequenceNumber`, `savedPackFiles`, `packSnapshotPath`, `packSnapshotId`, `createdAt`, `updatedAt`, `loadable`, `missingReferences`
- **Rules:**
  - Empty idea is `invalid-input`.
  - Missing or unreadable pack folder is permanent and names store path, idea, and pack folder.
  - Missing `pack.mcmeta`, no biome files, or a path that escapes the pack are permanent and named. No experiment row appears.
  - `write-incomplete` is transient and held. The store retries inventory until the folder is complete, or reports a named failure if it never completes. A silent partial experiment is never marked saved.
  - A complete unloadable pack is saved with `loadable: false` and named `missingReferences`.
  - If loadability cannot be checked because the vanilla cache is missing, the complete files are still copied and `loadable` is `"unchecked"` with a named reason.
  - Same idempotency key and same payload returns the original experiment.
  - Same key with a different idea or pack folder is `idempotency-conflict`.
  - Snapshots stay immutable. A changed idea or rewritten working pack is a new `saveExperiment` with a new idempotency key.
  - If `minecraftVersion` is omitted, record the vanilla-cache version when present, otherwise `current-targeted-release`.
- **Concrete example:** `saveExperiment({ storePath, idea: "hills a bit steeper and closer than vanilla hills, grass on top", packSnapshotFolder: "/tmp/hill-pack", notes: "first try", idempotencyKey: "save-hill-1", minecraftVersion: "current-targeted-release" })` returns experiment id `exp_7f3a` and `packSnapshotPath` inside the store

`inspectPack` copy-list fields this store uses: `files` with `path`, `kind`, `role`, `byteLength`, `sha256`; `loadable`; `missingReferences`; `writeState`; `incompleteWrite`; `packContentHash` when present. Snapshot inventory does not require a biome name.

#### `updateNotes`

- **Input:** `storePath`, `experimentId`, `notes`, `idempotencyKey`
- **Action:** replace the experiment notes, including preview notes. Does not change the Biome Idea or pack snapshot
- **Output:** `sequenceNumber` and the saved notes
- **Rules:** unknown experiment id is `experiment-not-found`. Retrying the same key returns the original saved notes.
- **Concrete example:** `updateNotes({ storePath, experimentId: "exp_7f3a", notes: "seed 42 looks closest; valleys still too wide", idempotencyKey: "notes-1" })` returns those notes

#### `saveSessionPointer`

- **Input:** `storePath`, `experimentId`, `sessionPointer` (`sessionId`, decimal-string `seed`, `packSnapshotId`, `packSnapshotPath`, `worldPath`, `mode` `client` or `server`, `startedAt`, optional `stoppedAt`, `outcome`, optional `logPath`, optional `unsaved`), `idempotencyKey`
- **Action:** append a session history pointer. Does not start or stop Minecraft. Does not rewrite an earlier pointer
- **Output:** `pointerId`, `sequenceNumber`
- **Outcomes:** `world-ready`, `spectator`, `stopped`, `stopped-without-save`, `crashed`
- **Rules:**
  - Missing seed, world path, session id, or outcome is `invalid-session-pointer`.
  - `logPath` is required when outcome is `crashed` and the session named it.
  - `unsaved` is required when outcome is `stopped-without-save`.
  - Retrying the same key returns the original `pointerId`.
  - A new outcome for the same session uses a new key.
  - Minecraft Lab’s stable key per `(experimentId, sessionId, outcome)`, for example `minecraft-lab:<experimentId>:<sessionId>:<outcome>`, is accepted.
  - Unknown experiment id is `experiment-not-found`.
  - `getExperiment` lists pointers oldest first, in durable write order.
- **Concrete example:** `saveSessionPointer({ storePath, experimentId: "exp_7f3a", sessionPointer: { sessionId: "sess_live_1", seed: "42", worldPath: "/worlds/hills-42", mode: "client", outcome: "stopped" }, idempotencyKey: "minecraft-lab:exp_7f3a:sess_live_1:stopped" })` returns pointer id `sess_1`

#### `getExperiment`

- **Input:** `storePath`, `experimentId`
- **Action:** load the full record
- **Output:** `experimentId`, `idea`, `notes`, `savedAt`, `updatedAt`, `minecraftVersion`, optional `biomeName`, `packSnapshotPath`, `packSnapshotId`, `savedPackFiles`, `packFiles`, `loadable`, `missingReferences`, seed table, volume ids, session history pointers oldest first, `lastSequenceNumber`
- **Rules:**
  - Unknown id is `experiment-not-found`.
  - Corrupt snapshot is `experiment-corrupt` or `pack-snapshot-missing`.
  - `packSnapshotPath` is a launchable Minecraft data-pack directory.
  - Until spec 02 lands, the seed table is empty and volume ids are empty. The field names stay on the record so later specs fill them without renaming the contract.
  - A missing id does not return a different Experiment.
- **Concrete example:** `getExperiment({ storePath, experimentId: "exp_7f3a" })` returns the hill idea, pack files, and snapshot path

`packFiles` rows may include `relativePath`, `roleHint`, `kind`, `byteLength`, and `sha256`.

#### `listExperiments`

- **Input:** `storePath`, `filter` (idea-text substring; empty lists all)
- **Action:** list saved experiments newest `updatedAt` first, then `savedAt`
- **Output:** rows of `experimentId`, `idea`, `savedAt`, `updatedAt`, `seedStatusSummary`, `lastSequenceNumber`
- **Rules:** empty list is success. Unreadable store is a named failure, not a fake empty list. Latest saved Experiment is row 0. Until spec 02, `seedStatusSummary` may be `"no seeds declared"`.
- **Concrete example:** `listExperiments({ storePath, filter: "hills" })` returns the matching experiments, newest first

#### `getPackSnapshotFile`

- **Input:** `storePath`, `experimentId`, relative pack file name
- **Action:** read one copied snapshot file
- **Output:** `fileName`, `relativePath`, `roleHint` if stored, `contents`, `encoding` (`utf-8` for JSON and text; `base64` if a later pack has binary files)
- **Rules:** missing file is `pack-file-not-found`. A path that escapes the snapshot is `path-outside-snapshot`. Relative path uses `/` and stays inside the snapshot.
- **Concrete example:** `getPackSnapshotFile({ storePath, experimentId: "exp_7f3a", fileName: "data/example/worldgen/biome/steep_hills.json" })` returns that JSON

#### `listWriteHistory`

- **Input:** `storePath`, optional `experimentId`
- **Action:** read the durable write log
- **Output:** entries with sequence number, time, operation, experiment id, and outcome. A gap is returned as a gap
- **Concrete example:** `listWriteHistory({ storePath })` returns sequence 1 `saveExperiment`, then later notes or pointer writes

### Operations deferred to later specs

| Operation | Spec |
| --- | --- |
| `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, `getBlockVolume` | `02-volume-and-seed-sweep-records.md` |
| `watchExperiments`, `getStoreDiagnostics` | `03-crash-recovery-queue-watch-compaction.md` |

## Store layout for this work order

```text
{storePath}/
  experiments/{experimentId}/
    experiment record
    pack/                 # pack.mcmeta + data/<namespace>/...
  write log
```

`packSnapshotPath` is `{storePath}/experiments/{experimentId}/pack/`. It is a Minecraft data-pack directory and stays a stable, readable folder for the life of the Experiment. Later edits to the caller's working folders do not change these copies.

Volume files under `volumes/{volumeId}` are added by spec 02.

## Pack format this store copies

Pack snapshots are Minecraft data-pack directories. The copy list comes from `worldgen-files` `inspectPack` of a completed pack. This store copies the listed files. It does not invent extra files and does not blind-copy temp files.

## Customer assumptions this work order must honor

### Fast Preview Lab

- Imports this store as an in-process library.
- Saves an experiment after a Biome Pack exists, with idea, pack snapshot, notes, Minecraft version, and optional biome name.
- Lists experiments newest first and reopens one by id.
- Expects an accepted save to finish or fail with a named permanent error.
- Hands an experiment id to Minecraft Lab. Minecraft Lab reads this store for `packSnapshotPath`.
- Treats pack snapshots as immutable. A changed idea is a new experiment.

### Minecraft Lab

- Imports this store as an in-process library and opens the same production store path.
- Lists experiments newest first and selects row 0 when no handoff id exists.
- Loads `getExperiment` and starts Minecraft from `packSnapshotPath`.
- If the experiment id is missing, reports `experiment-not-found` and does not invent a different pack.
- After a session started from a loaded Experiment, appends `saveSessionPointer`. `updateNotes` is optional.
- Does not need `getBlockVolume` to start a session.

### Shared assumptions

- Store path is chosen by the caller. The first local default is the gitignored production path named above.
- Pack snapshot folders are readable by this process.
- Callers may overlap writes. This package serializes them.
- Game jars and vanilla data dumps are never stored here.
- Seeds travel as decimal strings.

## Phase 05 decisions this work order keeps

Accepted:

- In-process Node library for Fast Preview Lab, Minecraft Lab, Isolation Demo, and agents.
- Shared production store path and separate sandbox path.
- Immutable pack snapshots and launchable `packSnapshotPath`.
- Decimal-string seeds, sequence numbers starting at `1`, newest-first lists.
- Session pointer append, oldest-first history, optional `updateNotes`.
- Complete unloadable packs saved with `loadable: false`.

Rejected:

- HTTP store service as the first-slice contract.
- Blind folder copy, store-owned generation, or store-owned pack authoring.
- In-place snapshot rewrite.
- Returning a different Experiment when an id is missing.
- Undo or delete of production history in the first slice.

## Test helpers this work order exports

Planning names, not frozen syntax:

- `openTempStore()` opens a caller-owned temporary store path
- Fixture pack folder under this package, with no Minecraft jars or vanilla dumps
- `make -C packages/datastore/experiment-store test`

Crash, fault-injection, and compaction helpers belong to spec 03. The fixture volume file belongs to spec 02.

## Acceptance criteria

Phase 06 must prove these for this work order. Unit tests against fakes are not enough for the durability claims.

1. **Save and reload.** `saveExperiment` with a real pack folder, then `getExperiment` after closing and reopening the store, returns the same idea, notes, pack files, and `packSnapshotPath`.
2. **List and filter.** `listExperiments` with an empty filter returns every saved experiment newest first. A substring filter returns only matching ideas. Empty store returns an empty list.
3. **Idempotent retry.** Repeat `saveExperiment` with the same idempotency key. The experiment count stays the same and the same experiment id is returned.
4. **Idempotency conflict.** The same key with a different idea or pack folder returns `idempotency-conflict` and leaves the original experiment unchanged.
5. **Immutable snapshot.** Editing the original working pack folder after save does not change `getPackSnapshotFile` or `packSnapshotPath`.
6. **Minecraft Lab launch path.** After reopen, `packSnapshotPath` is still a folder `worldgen-files` or Minecraft can read. A missing id returns `experiment-not-found`.
7. **Unloadable pack.** A complete pack with `loadable: false` is saved and keeps the named missing references.
8. **Incomplete pack write.** A pack folder still `write-incomplete` is held and retried, and is never marked as a finished saved snapshot.
9. **Session pointer append.** Two pointer outcomes for one session both remain on `getExperiment`, oldest first.
10. **Notes replace.** `updateNotes` replaces notes and leaves the idea and pack snapshot unchanged.
11. **Write log.** After `saveExperiment`, `updateNotes`, and `saveSessionPointer`, `listWriteHistory` shows sequence numbers starting at `1`, increasing by one, with operation names.
12. **Seed string on pointers.** A seed larger than `Number.MAX_SAFE_INTEGER`, stored as a decimal string, survives `saveSessionPointer` and `getExperiment`.
13. **Store-path isolation.** Writes to a caller-chosen temporary store path do not change `<repository-root>/.local/experiment-store`.
14. **Named permanent failures.** Missing pack folder, missing experiment id, missing pack file, and a path that escapes the snapshot each return the named permanent code and the ids that exist.
15. **Headless library.** Save, list, get, get pack file, update notes, save session pointer, and list write history work from a Node process with no browser and no Isolation Demo.
16. **README.** This package README interface section matches the operations this work order implements.

## Implementation checklist

The work is built and validated.

- [x] Create the Node store library with the callable interfaces named in this spec.
- [x] Persist experiments, pack snapshots, notes, session pointers, and the write log under a store path.
- [x] Inventory packs through `worldgen-files` `inspectPack` and copy snapshots so later source-folder edits cannot change a saved experiment.
- [x] Store and return session-pointer seeds as decimal strings.
- [x] Assign sequence numbers starting at 1 and keep idempotency keys.
- [x] Keep accepted saves until they are durable, with time-bounded retry and `stillHeld: true` after the 30-second caller-visible budget.
- [x] Export `openTempStore()` and a fixture pack folder.
- [x] Run the acceptance criteria in this spec.
- [x] Update this package README interface section for the operations this spec implements.
- [x] Mark this spec resolved only after implementation and validation succeed.

## Non-goals for this work order

- Volume records, seed tables, and seed failures
- `watchExperiments` and `getStoreDiagnostics`
- Crash-recovery, overlap, and compaction proofs
- Isolation Demo inspector and `demo-agent`
- Drawing Block Volumes
- Generating chunks
- Starting Minecraft
- Authoring or explaining Biome Packs for founder screens
- Multi-user sync or a network database
- Deleting production experiment or session-pointer history

## Resolution

Implemented the Node store library in `packages/datastore/experiment-store`: `saveExperiment`, `updateNotes`, `saveSessionPointer`, `getExperiment`, `listExperiments`, `getPackSnapshotFile`, and `listWriteHistory`. Saves inventory a completed pack through `worldgen-files` `inspectPack`, copy the listed files into an immutable snapshot, and keep the write until it is durable. Session-pointer seeds stay decimal strings. Sequence numbers start at `1`. Idempotent retries return the original record.

Validation: `make -C packages/datastore/experiment-store test` — 17 passed, 0 failed. The tests cover save-and-reload across a second Node process, list/filter, idempotent retry and conflict, immutable snapshots, launchable `packSnapshotPath`, unloadable packs, held `write-incomplete` saves, session-pointer append, notes replace, write-log sequence numbers, large decimal seeds, store-path isolation, named permanent failures, overlapping saves, README operations, and the headless library path.

Left for later specs: volume and seed-sweep records (02), crash-recovery / watch / compaction proofs (03), and the Isolation Demo (04).
