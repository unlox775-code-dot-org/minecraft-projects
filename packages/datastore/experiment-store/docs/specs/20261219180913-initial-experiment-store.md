Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/datastore/experiment-store

# Experiment Store

Phase 05 producer responses are recorded in `customers/00-isolation-demo.md`, `customers/fast-preview-lab.md`, and `customers/minecraft-lab.md`. This spec stays `Spec Status: unresolved` until Phase 06 builds and validates the implementation.

## Goal

Keep every saved **Experiment** — one saved Biome Idea, its Biome Pack snapshot, notes, seeds, Block Volume records, and Minecraft session history pointers — so Fast Preview Lab and Minecraft Lab reopen the same idea, pack, and seeds after a crash, a second try, or a later session.

This is the durable list. Other packages write packs, generate blocks, draw previews, or start Minecraft. This package keeps the records both apps share.

## Product kind and path

This product lives under `packages/datastore/`. Apps are runnable workplaces. UI packages own reusable screens. Lib packages own behavior. Datastore packages own durable data.

- Path: `packages/datastore/experiment-store`
- Kind: datastore package
- Runnable production app: none. Fast Preview Lab and Minecraft Lab are the production apps.
- Package-local Isolation Demo: a store inspector inside this package. It is a customer and a runnable target, not another product or Phase 03 agent.
- First implementation language: Node library. Local web apps and the Isolation Demo import it in-process.

## Terms used in this spec

These names come from `docs/SLICE-UP-plan.md`. Each is defined here so this spec can stand alone.

| Name | Meaning |
| --- | --- |
| Biome Idea | A plain-language description of a whole place: hills, colors, textures, 3D geometry, surface, and generation |
| Biome Pack | The Minecraft data pack that realizes a biome |
| Block Volume | A 3D box of generated blocks for one pack, one seed, and one region |
| Seed Sweep | The same pack generated on many seeds |
| Experiment | One saved idea, its pack snapshot, seeds, generated samples, notes, and session history pointers |
| Store path | The folder this package treats as one experiment store |
| Pack snapshot | A copy of a Biome Pack taken at save time, kept inside the store so later edits to the original pack folder cannot silently change a saved experiment |
| Volume record | The saved identity and bytes of one Block Volume for one experiment and one seed |
| Session history pointer | A saved note of a Minecraft session that already ran: pack, seed, world path, and outcome. The live process is not stored here |
| Idempotency key | A caller-chosen name for one save attempt. Retrying the same key returns the same saved record instead of creating a second experiment |
| Sequence number | A number that increases by one for each durable write in a store. The first durable sequence number is `1`. A gap means a write is missing and must stay visible |
| Decimal-string seed | A Minecraft 64-bit seed written as a decimal string so JavaScript callers keep values above `Number.MAX_SAFE_INTEGER` |
| Transient error | A failure that may succeed if the same request is retried later, such as a busy disk |
| Permanent error | A failure that will not succeed by retrying the same request, such as a missing experiment id that never existed |
| Isolation Demo | The package-local factory floor a founder or developer launches without either production app |
| Sandbox store | A separate store path used only for labeled test writes |
| Production store path | `<repository-root>/.local/experiment-store`, the default path Fast Preview Lab and Minecraft Lab share |
| Sandbox store path | `<repository-root>/.local/experiment-store-sandbox`, Isolation Demo test writes only |

## Durable data this package owns

**Owns:**

- Experiment records: idea, pack snapshot, notes, created and updated times, experiment id, Minecraft version, biome name when stored, `loadable`, and `missingReferences`
- Pack snapshot files copied into the store
- Declared seed lists for a Seed Sweep, including seeds that have not arrived yet
- Block Volume records and the volume bytes for each finished seed
- Failed-seed records that name experiment, seed, pack snapshot, and region
- Preview notes and other experiment notes
- Session history pointers
- The write log: every accepted save with its sequence number, idempotency key, and outcome
- The durable write queue that holds accepted saves until they are on disk

**Does not own:**

- Downloaded Minecraft jars, assets, or extracted vanilla data
- Live Minecraft client or server processes
- The original pack folder a caller still has outside the store
- Generated Block Volumes that were never handed to `saveBlockVolume`
- Fast Preview drawings, PNG exports, or 3D camera state
- Vanilla biome cards or pack-authoring guesses

A cache of world folders belongs to `packages/lib/minecraft-session`. This store may keep a pointer to a world path. It does not start, stop, or delete that world.

## Boundaries

**This package does:** accept a save, keep it or retry until it is durable, list and load experiments, report which seeds finished, failed, or are still missing, emit write events with sequence numbers, and show those records in the Isolation Demo inspector.

**Neighboring pieces do instead:**

- `packages/lib/worldgen-files` reads vanilla biomes and writes or explains a Biome Pack. This store inventories a completed pack through that package, then copies the snapshot. It does not author or explain pack files for founder screens.
- `packages/lib/chunk-sampler` generates a Block Volume. This store reads and summarizes a volume the caller already has through that package, then copies the bytes. It does not generate blocks.
- `packages/lib/minecraft-session` starts and stops a live session. This store keeps a session history pointer; it does not launch Minecraft.
- `apps/fast-preview-lab` invents ideas, previews blocks, and decides when to save. It calls this store. It does not keep its own long-term experiment list.
- `apps/minecraft-lab` opens a saved experiment and starts Minecraft. It reads this store. It does not invent a replacement pack when an experiment id is missing.

**Consume relationships:** Phase 02 listed this package as using `worldgen-files` and `chunk-sampler` because saved experiments contain pack snapshots and volume records that those packages produce. Callers hand this store files they already have. This package does not call `writeBiomePack`, `generateBlockVolume`, `sweepSeeds`, or `generationEvents`. On save it does import `worldgen-files` to inventory a pack folder and `chunk-sampler` to read and summarize a volume file, then copies the verified bytes. Blind recursive copy is out of contract.

**Production writers:** `apps/fast-preview-lab` writes experiments, pack snapshots, seed lists, volumes, seed failures, and notes. `apps/minecraft-lab` writes session history pointers and may write notes when the founder asks.
**Production readers:** the same two apps, plus later apps in this repository.
**Test writer:** the Isolation Demo, and only against the marked sandbox store.

## Product goals

1. A saved idea, pack snapshot, and notes survive process death and a second launch.
2. Fast Preview Lab and Minecraft Lab load the same experiment id and see the same pack snapshot.
3. A Seed Sweep keeps every requested seed visible: finished, failed, or missing.
4. An accepted save is kept or retried until it is on disk. Permanent failure names the experiment id, the record, and the time range.
5. Background compaction, retention, indexing, and logging never reject a save or a read and never discard a customer record.
6. Callers do not serialize their own writes. This package owns that concurrency.
7. An AI helper can save, list, load, and watch experiments through the same callable interface the Isolation Demo uses, with no browser.
8. A person can inspect a real store read-only, and can test writes only in a clearly marked sandbox.
9. Minecraft Lab can launch Minecraft from `packSnapshotPath` without reconstructing the pack from individual file reads.

## Customer-first durability invariants

These invariants are part of the public contract. Implementation must prove them.

1. **Accept then keep.** Once `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, `updateNotes`, or `saveSessionPointer` accepts a request, the store holds that record and retries until it is durable, or returns a permanent error that names what failed.
2. **Single-writer queue per store path.** The store serializes durable writes for one store path. Callers may submit overlapping saves. "Callers must serialize" is a provider bug.
3. **Idempotent retries.** A retry with the same idempotency key returns the original experiment id, volume id, or pointer id. It does not create a duplicate experiment.
4. **Sequence numbers and gaps.** Every durable write gets the next sequence number for that store, starting at `1`. `watchExperiments` and the write history show those numbers. A missing number stays visible as a gap.
5. **Time-bounded retry, not a single retry.** Transient failures retry with backoff. The caller-visible wait budget is 30 seconds. After that the call may return the last transient reason with `stillHeld: true`. The accepted write stays held until it is durable or a permanent error names what failed.
6. **Backpressure, not drop.** If the write queue is busy, the caller waits. The store does not drop the record and emit an error as a substitute for saving.
7. **Background work yields.** Compaction, retention, indexing, and logging wait behind customer saves and reads. They never cause a customer request to be rejected or a record to be discarded.
8. **Permanent loss is loud.** Permanent failure names the store path, experiment id, record kind (experiment, pack snapshot, volume, seed, note, or session pointer), and the time range of the failed write. Nothing is lost silently.
9. **Missing seeds stay missing.** A declared seed with no volume and no failure record remains on the seed table as missing.
10. **Real store and sandbox store stay separate.** Sandbox writes never change the production store path.
11. **Immutable pack snapshots.** After `saveExperiment` is durable, later edits to the caller's working pack folder do not change the saved snapshot. A changed idea is a new experiment.
12. **Decimal-string seeds.** Seeds are stored and returned as decimal strings on every write, read, seed table, and event.

## Library surface

Every public function takes one options object that includes `storePath`. Every function returns a Promise of a result object. Success is `{ ok: true, ... }`. Failure is `{ ok: false, failure }` with `class: "permanent" | "transient"`, a stable `code`, `message`, and the named ids that exist. Thrown exceptions are not the contract.

Mutating calls wait until the write is durable, then return ids and `sequenceNumber`. Callers show saving while the Promise is pending. A later HTTP facade, if any, must wrap these same operations.

Default paths:

- Production: `<repository-root>/.local/experiment-store`
- Isolation Demo sandbox: `<repository-root>/.local/experiment-store-sandbox`
- Tests and founder overrides: any caller-chosen `storePath`

On a development-machine local disk, a typical small pack snapshot and one default-region volume are expected to become durable in under two seconds after accept. This spec does not publish a hard millisecond SLA.

### Result and error codes

Permanent codes:

- `store-path-missing`, `store-path-unreadable` (`store-unreadable` is the same failure)
- `experiment-not-found`, `experiment-corrupt`
- `pack-snapshot-missing`, `pack-snapshot-unreadable`, `pack-snapshot-incomplete`
- `volume-file-unreadable`, `invalid-volume`, `volume-not-found`, `seed-mismatch`
- `pack-file-not-found`, `path-outside-snapshot`
- `idempotency-conflict`, `seed-volume-conflict`, `seed-failure-conflict`
- `invalid-session-pointer`, `invalid-input`

Transient codes:

- `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, `store-restarting`

`seed-not-declared` is not used. Preview may save one generated seed without a prior `declareSeeds`.

### Main operations

#### `saveExperiment`

- **Input:** `storePath`, `idea`, `packSnapshotFolder`, `notes`, `idempotencyKey`, `minecraftVersion`, optional `biomeName`
- **Action:** inventory the completed pack through `worldgen-files`, copy the listed files into `{storePath}/experiments/{experimentId}/pack/`, create an experiment record, assign an experiment id, append a write-log entry
- **Output:** `experimentId`, `sequenceNumber`, `savedPackFiles`, `packSnapshotPath`, `packSnapshotId`, `createdAt`, `updatedAt`, `loadable`, `missingReferences`
- **Rules:** empty idea is `invalid-input`. Missing or unreadable pack folder is permanent and names store path, idea, and pack folder. `write-incomplete` is transient and held. A complete unloadable pack is saved with `loadable: false`. If loadability cannot be checked, `loadable` is `"unchecked"`. Same idempotency key and same payload returns the original experiment. Same key with a different idea or pack folder is `idempotency-conflict`. Snapshots stay immutable. If `minecraftVersion` is omitted, record the vanilla-cache version when present, otherwise `current-targeted-release`.
- **Concrete example:** `saveExperiment({ storePath, idea: "hills a bit steeper and closer than vanilla hills, grass on top", packSnapshotFolder: "/tmp/hill-pack", notes: "first try", idempotencyKey: "save-hill-1", minecraftVersion: "current-targeted-release" })` returns experiment id `exp_7f3a` and `packSnapshotPath` inside the store

#### `saveBlockVolume`

- **Input:** `storePath`, `experimentId`, decimal-string `seed`, `volumeRecord` (`region`, `generationDepth`, `volumeFilePath` or `volumeBytes`, `blockCounts`, `generationTimeMs`, `minecraftVersion`, `packSnapshotPath`, optional sampler `sequenceNumber`), `idempotencyKey`
- **Action:** read and summarize through `chunk-sampler`, copy verified bytes to `{storePath}/experiments/{experimentId}/volumes/{volumeId}`, mark that seed finished
- **Output:** `volumeId`, `sequenceNumber`
- **Rules:** seed inside the file must match `seed`. Unreadable, invalid, truncated, unknown-format, or scratch-world input is permanent; the seed is not marked finished. Same seed with a new key keeps the previous volume and returns `seed-volume-conflict`. A previously failed seed is not replaced; that returns `seed-failure-conflict`. An undeclared seed may still be saved and is added as finished.
- **Concrete example:** `saveBlockVolume({ storePath, experimentId: "exp_7f3a", seed: "42", volumeRecord, idempotencyKey: "vol-42" })` returns volume id `vol_42`

#### `declareSeeds`

- **Input:** `storePath`, `experimentId`, `seedList` of decimal strings in sweep order, `idempotencyKey`
- **Action:** record the seeds a sweep asked for, so seeds that have not arrived stay visible
- **Output:** the seed table after the declaration, `sequenceNumber`
- **Rules:** a later declaration keeps previously saved volumes and failures, adds newly declared seeds as missing, and leaves undeclared leftover seeds visible. Unknown experiment id is `experiment-not-found`.
- **Concrete example:** `declareSeeds({ storePath, experimentId: "exp_7f3a", seedList: ["1","2","3","4","5","6","7","8"], idempotencyKey: "sweep-8" })` leaves eight seed rows, all missing until volumes or failures arrive

#### `saveSeedFailure`

- **Input:** `storePath`, `experimentId`, decimal-string `seed`, `reason` naming pack snapshot, seed, and region, `idempotencyKey`
- **Action:** mark that seed failed without dropping the rest of the sweep
- **Output:** `sequenceNumber` and the updated seed row
- **Concrete example:** `saveSeedFailure({ storePath, experimentId: "exp_7f3a", seed: "5", reason: "pack snapshot exp_7f3a, seed 5, region spawn, generator exited", idempotencyKey: "fail-5" })` leaves seed 5 failed and the other seeds unchanged

#### `updateNotes`

- **Input:** `storePath`, `experimentId`, `notes`, `idempotencyKey`
- **Action:** replace the experiment notes, including preview notes. Does not change the Biome Idea or pack snapshot
- **Output:** `sequenceNumber` and the saved notes
- **Concrete example:** `updateNotes({ storePath, experimentId: "exp_7f3a", notes: "seed 42 looks closest; valleys still too wide", idempotencyKey: "notes-1" })` returns those notes

#### `saveSessionPointer`

- **Input:** `storePath`, `experimentId`, `sessionPointer` (`sessionId`, decimal-string `seed`, `packSnapshotId`, `packSnapshotPath`, `worldPath`, `mode` `client` or `server`, `startedAt`, optional `stoppedAt`, `outcome`, optional `logPath`, optional `unsaved`), `idempotencyKey`
- **Action:** append a session history pointer. Does not start or stop Minecraft. Does not rewrite an earlier pointer
- **Output:** `pointerId`, `sequenceNumber`
- **Outcomes:** `world-ready`, `spectator`, `stopped`, `stopped-without-save`, `crashed`
- **Rules:** missing seed, world path, session id, or outcome is `invalid-session-pointer`. Retrying the same key returns the original `pointerId`. `getExperiment` lists pointers oldest first
- **Concrete example:** `saveSessionPointer({ storePath, experimentId: "exp_7f3a", sessionPointer: { sessionId: "sess_live_1", seed: "42", worldPath: "/worlds/hills-42", mode: "client", outcome: "stopped" }, idempotencyKey: "minecraft-lab:exp_7f3a:sess_live_1:stopped" })` returns pointer id `sess_1`

#### `getExperiment`

- **Input:** `storePath`, `experimentId`
- **Action:** load the full record
- **Output:** `experimentId`, `idea`, `notes`, `savedAt`, `updatedAt`, `minecraftVersion`, optional `biomeName`, `packSnapshotPath`, `packSnapshotId`, `savedPackFiles`, `packFiles`, `loadable`, `missingReferences`, seed table with finished / failed / missing, volume ids, session history pointers oldest first, `lastSequenceNumber`
- **Rules:** unknown id is `experiment-not-found`. Corrupt snapshot is `experiment-corrupt` or `pack-snapshot-missing`. `packSnapshotPath` is a launchable Minecraft data-pack directory
- **Concrete example:** `getExperiment({ storePath, experimentId: "exp_7f3a" })` returns the hill idea, pack files, snapshot path, and seed `42` as finished

#### `listExperiments`

- **Input:** `storePath`, `filter` (idea-text substring; empty lists all)
- **Action:** list saved experiments newest `updatedAt` first, then `savedAt`
- **Output:** rows of `experimentId`, `idea`, `savedAt`, `updatedAt`, `seedStatusSummary` such as `"6 of 8 seeds finished"`, `lastSequenceNumber`
- **Rules:** empty list is success. Unreadable store is a named failure. Latest saved Experiment is row 0
- **Concrete example:** `listExperiments({ storePath, filter: "hills" })` returns the matching experiments, newest first

#### `getPackSnapshotFile`

- **Input:** `storePath`, `experimentId`, relative pack file name
- **Action:** read one copied snapshot file
- **Output:** `fileName`, `relativePath`, `roleHint` if stored, `contents`, `encoding` (`utf-8` for JSON and text; `base64` if a later pack has binary files)
- **Rules:** missing file is `pack-file-not-found`. A path that escapes the snapshot is `path-outside-snapshot`
- **Concrete example:** `getPackSnapshotFile({ storePath, experimentId: "exp_7f3a", fileName: "data/example/worldgen/biome/steep_hills.json" })` returns that JSON

#### `getBlockVolume`

- **Input:** `storePath`, `volumeId`
- **Action:** load one saved volume record and its store-owned file path
- **Output:** `experimentId`, decimal-string `seed`, `region`, `generationDepth`, `blockCounts`, `generationTimeMs`, `volumeLocation`, `minecraftVersion`, `formatVersion`, `contentHash`
- **Rules:** Minecraft Lab does not need this call to start a session. Fast Preview Lab reopens `volumeLocation` through `chunk-sampler` `readVolumeFile`. Missing volume is `volume-not-found`
- **Concrete example:** `getBlockVolume({ storePath, volumeId: "vol_42" })` returns seed `42` and the stored volume file

#### `listWriteHistory`

- **Input:** `storePath`, optional `experimentId`
- **Action:** read the durable write log
- **Output:** entries with sequence number, time, operation, experiment id, and outcome. A gap is returned as a gap
- **Concrete example:** `listWriteHistory({ storePath })` returns sequence 1 `saveExperiment`, sequence 2 `declareSeeds`, sequence 3 `saveBlockVolume`

#### `watchExperiments`

- **Input:** `storePath`, subscription, optional `lastSeenSequenceNumber`
- **Action:** deliver saved and updated events after they are durable. First subscribe with no last-seen sequence delivers later durable events and the current last sequence number. Reconnect replays missed durable events or reports the gap
- **Output:** events `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, `session-pointer-saved`, each with sequence number
- **Concrete example:** after `saveBlockVolume` for seed `42`, subscribers receive `volume-saved` with that experiment id, seed, volume id, and sequence number

#### `getStoreDiagnostics`

- **Input:** `storePath`
- **Action:** read a secondary diagnostics snapshot
- **Output:** store path, last sequence number, write-queue depth, last retry and backoff, last transient error, compaction or index state, last idempotency key, last pointer or save outcome, and whether background work waited for customer work
- **Concrete example:** Isolation Demo Diagnostics and Minecraft Lab Runtime Setup call this read. It does not mutate the store

### Interface inventory

| Interface | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `saveExperiment` | Fast Preview Lab, Isolation Demo sandbox, later writers | store path, idea, pack snapshot folder, notes, idempotency key, Minecraft version, optional biome name | experiment id, sequence number, saved pack file list, pack snapshot path | inventories pack, writes experiment record, copies pack snapshot, appends write log | Transient: hold and retry until durable. Permanent: name store path, idea, and pack snapshot folder. Never drop an accepted save |
| `saveBlockVolume` | Fast Preview Lab, Isolation Demo sandbox | store path, experiment id, decimal-string seed, volume record, idempotency key | volume id, sequence number | reads volume through chunk-sampler, writes volume record and bytes, marks seed finished | Transient: hold and retry. Permanent: name experiment id, seed, and volume record. Missing experiment id is permanent and named |
| `declareSeeds` | Fast Preview Lab, Isolation Demo sandbox | store path, experiment id, decimal-string seed list, idempotency key | seed table, sequence number | writes declared seed rows without deleting prior volumes | Transient retry. Permanent if experiment id is unknown |
| `saveSeedFailure` | Fast Preview Lab, Isolation Demo sandbox | store path, experiment id, decimal-string seed, reason, idempotency key | sequence number, seed row | writes failed seed row | Transient retry. Permanent if experiment id is unknown. Other seeds stay saved |
| `updateNotes` | Fast Preview Lab, Minecraft Lab, Isolation Demo sandbox | store path, experiment id, notes, idempotency key | sequence number, notes | writes notes | Transient retry. Permanent if experiment id is unknown |
| `saveSessionPointer` | Minecraft Lab, Isolation Demo sandbox | store path, experiment id, session pointer, idempotency key | pointer id, sequence number | appends session history pointer | Transient retry. Permanent if experiment id is unknown or pointer is invalid. Does not touch the live session |
| `getExperiment` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, experiment id | full record including launchable pack snapshot path | reads experiment, pack list, seeds, volumes, pointers | Permanent: experiment not found or corrupt, naming store path and id. Transient read errors retry |
| `listExperiments` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, filter | experiment rows, newest first | reads experiment index | Transient retry. Empty list is a valid result |
| `getPackSnapshotFile` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, experiment id, file name | file contents | reads copied pack snapshot | Permanent: file or experiment not found, names both |
| `getBlockVolume` | Fast Preview Lab, Isolation Demo | store path, volume id | volume record and store-owned location | reads volume | Permanent: volume not found, names volume id |
| `listWriteHistory` | Isolation Demo, apps' diagnostics | store path, optional experiment id | write log with gaps | reads write log | Transient retry |
| `watchExperiments` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, subscription, last-seen sequence | event stream with sequence numbers | reads write log and live writes | On reconnect, replay or report the gap |
| `getStoreDiagnostics` | Isolation Demo, apps' diagnostics | store path | queue, retry, compaction, last error | reads store internals | Transient retry. Does not mutate |

## Store layout

```text
{storePath}/
  experiments/{experimentId}/
    experiment record
    pack/                 # pack.mcmeta + data/<namespace>/...
    volumes/{volumeId}    # copied volume file chunk-sampler can read
  write log
  durable write queue
```

`packSnapshotPath` is `{storePath}/experiments/{experimentId}/pack/`. `volumeLocation` is the copied volume file path. Later edits to the caller's working folders do not change these copies.

## Volume and pack formats this store copies

Pack snapshots are Minecraft data-pack directories. The copy list comes from `worldgen-files` inventory of a completed pack.

Volume files use the format `chunk-sampler` publishes for `writeVolumeFile` / `readVolumeFile`. This store persists identity fields that format carries, including `formatVersion`, `contentHash`, region, generation depth, Minecraft version, block counts, and `packContentHash` when present. It does not invent a pack fingerprint from the volume grid.

If `worldgen-files` Phase 05 names an inventory function other than the requested `inventoryPackForSnapshot`, Phase 06 of this store uses that published name. Required outputs remain the copy list, roles, `loadable`, `missingReferences`, and `write-incomplete`.

If `chunk-sampler` Phase 05 publishes the extension, `formatVersion`, hash algorithm, and fixture path, Phase 06 of this store uses those values. Until then, unreadable or invalid volume files are permanent `saveBlockVolume` failures that name experiment id, seed, and path.

## Normal product screens

This datastore has no production navigation. The founder-facing screens belong to the apps:

- Fast Preview Lab **Experiments** lists saved ideas and reopens one. Data comes from `listExperiments` and `getExperiment`.
- Fast Preview Lab saves from **New Idea**, **Preview**, and **Seed Sweep** through the write interfaces above.
- Minecraft Lab **Start Session** selects the latest saved experiment when one exists, using newest-first `listExperiments` and `getExperiment`. If the id is missing, Minecraft Lab says so and does not invent a pack. Launch uses `packSnapshotPath`.
- Minecraft Lab **Session Status** appends `saveSessionPointer` after world-ready, stop, or crash when the session started from a loaded Experiment.

The Isolation Demo is the only screen this package itself launches.

## Isolation Demo

The Isolation Demo is the store inspector. A founder or developer launches it without Fast Preview Lab or Minecraft Lab. It calls the same public interfaces production customers call. It does not keep a second private database.

This project is desktop and Minecraft Java Edition, not iOS-first. The Isolation Demo is a local web page plus `demo-agent`. It is not an iPhone app, SwiftUI example, or Xcode target.

### Runtime and launch

| Item | Choice |
| --- | --- |
| Runtime | Local web server serving a package-local inspector page, plus `demo-agent` |
| Project / target shape | Package-local Isolation Demo under `packages/datastore/experiment-store/isolation-demo/`. Not an `apps/` workspace |
| Device / viewport | Desktop browser, about 1280×800 or larger |
| Orientation | Landscape desktop window. Left list and right record. No phone portrait layout is required |
| Launch command | `make -C packages/datastore/experiment-store demo` |
| Agent companion | `make -C packages/datastore/experiment-store demo-agent` |
| First URL | `http://127.0.0.1:8766/` unless that port is taken. The launch command prints the URL |

The useful input is a real store path. Fixture ideas and internal ids stay secondary.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Store path | every store call | the production experiment store, opened read-only |
| Filter | `listExperiments` | empty, which lists all experiments |
| Experiment id | `getExperiment`, writes that attach to an experiment | none until the user opens a row or types an id |
| Idea | `saveExperiment` | empty until typed |
| Pack snapshot | `saveExperiment` | none until the user points at a pack folder |
| Notes | `saveExperiment`, `updateNotes` | empty |
| Seed list | `declareSeeds` | empty until typed |
| Seed | `saveBlockVolume`, `saveSeedFailure` | none until typed |
| Volume record | `saveBlockVolume` | none until the user points at a volume file |
| Failure reason | `saveSeedFailure` | empty until typed |
| Session pointer | `saveSessionPointer` | none until typed in sandbox mode |
| Idempotency key | every write | generated per click, shown in Diagnostics, reusable for Retry same key |
| Last-seen sequence | `watchExperiments` | none on first subscribe; after reconnect, the last sequence actually received |

The user can point Store path at another real store folder, open any experiment id in that store, and attach a real pack snapshot and volume file.

### Data mode and safe default

The safe default is **real read-only** against the chosen real store path.

| Demo surface | Data mode | Safe default |
| --- | --- | --- |
| Experiment List | real read-only, or sandbox read after a sandbox switch | real read-only |
| Experiment Record | real read-only, or sandbox read | real read-only |
| Pack file view | real read-only, or sandbox read | real read-only |
| Seed Table | real read-only, or sandbox read | real read-only |
| Write History | real read-only, or sandbox read | real read-only |
| Event Feed | live `watchExperiments` on the current store path | live events from the current store |
| New experiment and other write forms | sandbox write only | hidden while real read-only |
| Fixture starter pack | labeled load into the sandbox only | off |
| Diagnostics | read-only inspection of the current store path | real read-only |

- Real read-only: persistent banner **REAL STORE — READ ONLY**, full store path, no save buttons.
- Sandbox write: persistent banner **SANDBOX — TEST WRITES**, different banner color, every saved row marked **sandbox**.
- The sandbox uses `<repository-root>/.local/experiment-store-sandbox`. Switching back to real read-only hides the forms and reloads the real store.

Fixture records load only into the sandbox after a labeled click. The first launch shows the real store, even if that store is empty.

### Screens and tabs

#### Tab: Experiments

**Question this screen answers:** Which experiments are actually saved in this store, and what does one saved experiment contain?

**What appears:** Focus Bar (Store path, Filter, Experiment id, Refresh), mode banner, Experiment List, Experiment Record with idea, pack snapshot file list, notes, Seed Table, session history pointers, and the one-sentence explanation after a successful open. Sandbox mode adds the write forms.

**Main controls:** Store path, Filter, Experiment id, click a row, Refresh, mode switch, Save, Save volume, Declare seeds, Mark seed failed, Update notes, Save session pointer, Retry same key, Load fixture starter, Reset, Reset sandbox.

**After the main action:**

- Changing Store path reloads list, record, write history, and feed from that store.
- Filter narrows the list by idea text. Clearing Filter restores the full list.
- Clicking a row or typing an experiment id fills the record.
- Clicking a pack file shows `getPackSnapshotFile` contents.
- Clicking a finished seed shows `getBlockVolume`.
- A missing seed stays missing.
- In sandbox mode, Save stays busy until the save is kept. Intermediate state is accepted, queued, retrying, or durable. Only then does the new row appear.

#### Tab: Write History

**Question this screen answers:** In what durable order were records saved, and is any sequence number missing?

**What appears:** one line per write: sequence number, time, operation name, experiment id, outcome. A gap is shown as a missing number. The latest successful save for the open experiment is marked.

**Main controls:** optional experiment id filter, Refresh.

**After the main action:** the history reloads from `listWriteHistory`. A sandbox save adds the next sequence number only after the save is kept.

#### Tab: Event Feed

**Question this screen answers:** Which events would another package receive from `watchExperiments`, in which order, and is any sequence number missing?

**What appears:** live event lines with sequence number, store path, experiment id, time, and payload. A gap names the missing sequence range. A recorded fixture feed is allowed only if labeled as playback.

**Main controls:** reconnect with last-seen sequence, Refresh.

**After the main action:** the feed matches durable writes. Diagnostics stays a separate telemetry list.

#### Tab: Diagnostics (secondary)

**Question this screen answers:** What is the store doing internally while it keeps customer records?

**What appears:** write-queue depth, current retry and backoff, last transient error, compaction or index state, last idempotency key, last sequence number, raw event payloads, telemetry log, and labeled SIMULATION controls.

**Main controls:** Refresh, clear telemetry view, turn one labeled simulation on for one run, then off.

**After the main action:** diagnostic numbers update. Customer records stay unchanged unless a labeled simulation on a disposable store path says otherwise.

Accepted simulations: unknown experiment id, missing pack snapshot folder, missing volume file, unknown volume id, missing pack file, idempotent retry, overlapping writes, transient disk failure, permanent disk failure, crash during save, background compaction during save or read, sequence gap, watch reconnect, sandbox isolation.

### Reset behavior

**Reset** restores REAL STORE — READ ONLY, the production store path, empty Filter, and no open experiment. It clears inspector views and hides sandbox forms. It leaves real store contents, sandbox contents, pack folders, and volume files on disk.

**Reset sandbox** clears only the marked sandbox path after confirmation.

### Click-through tour

1. Launch `make -C packages/datastore/experiment-store demo`. Experiments opens in REAL STORE — READ ONLY on the production store path. The list shows saved experiments, or an empty list. Write forms are hidden.
2. Point Store path at another real store if desired. Type part of an idea into Filter. The list narrows. Clear Filter and the full list returns.
3. Click an experiment row, or type its Experiment id. The record fills with the idea, pack snapshot, notes, Seed Table, and session history pointers, plus the one-sentence explanation.
4. Click a pack file. The record shows that file's saved contents.
5. Read the Seed Table. Finished seeds show a saved volume. A failed seed names the reason. A missing seed stays missing.
6. Open Write History. Each save has a sequence number. A gap stays visible.
7. Open Event Feed. Live `watchExperiments` lines match those writes, with sequence numbers.
8. Switch to Sandbox write. Type a new idea, point Pack snapshot at a real pack folder, add a note, and click Save. The form stays busy until the save is kept. Then the new row appears, marked sandbox.
9. Open the new experiment. Declare seeds `1` through `8`. Save a real seed and volume file as finished, and mark another seed failed. A seed left unsaved remains missing.
10. Retry the same save with the same idempotency key. The original experiment id returns. Update notes. Save a session pointer with a world path and outcome `stopped`. No Minecraft window opens.
11. Switch back to Real store — read-only. Sandbox forms hide. The real store list is unchanged.
12. Open Diagnostics, run a labeled simulation, then Reset. Safe defaults return.
13. Run `demo-agent` against the same store path and read the printed list and one record without the page.

### Agent use

`demo-agent` points at a store path, lists experiments, opens one record, reads a pack file, reads a volume, reads write history, and watches events with no browser. In sandbox mode it also saves, declares seeds, marks a seed failed, updates notes, and saves a session pointer. The inspector is the human path. The callable functions are the agent path. Both use the same store.

## Events

External events another package may subscribe to through `watchExperiments`:

| Event | When | Payload |
| --- | --- | --- |
| `experiment-saved` | a new experiment is durable | store path, experiment id, idea, sequence number, time |
| `experiment-updated` | notes or other experiment fields change and the change is durable | store path, experiment id, sequence number, time |
| `seeds-declared` | a seed list is durable | store path, experiment id, seed list, sequence number, time |
| `volume-saved` | a Block Volume is durable | store path, experiment id, seed, volume id, sequence number, time |
| `seed-failed` | a seed failure is durable | store path, experiment id, seed, reason, sequence number, time |
| `notes-updated` | notes are durable | store path, experiment id, sequence number, time |
| `session-pointer-saved` | a session pointer is durable | store path, experiment id, pointer id, sequence number, time |

Events are at-least-once and fire after the write is durable. Subscribers treat sequence number plus experiment id as the minimum idempotent key, and may also use seed, volume id, or pointer id when present. Recovery after reconnect or process start is `listExperiments`, `getExperiment` for the open id, and event replay from `lastSeenSequenceNumber`.

## Telemetry

Internal telemetry is for the local observer. It is not a substitute for named failures.

- save accepted, save durable, save retrying, save permanently failed
- queue depth and wait time
- bytes copied for a pack snapshot or volume
- pack inventory start and end, including `loadable` true, false, or unchecked
- volume read and summary start and end
- compaction or index pass started and finished, including whether it waited for customer work
- subscription replay or gap report

`getStoreDiagnostics` exposes the secondary snapshot. Telemetry and compaction yield to saves and reads. They never drop a customer record.

## Customer assumptions

### Fast Preview Lab

- Imports this store as an in-process library.
- Saves an experiment after a Biome Pack exists, with idea, pack snapshot, notes, Minecraft version, and optional biome name.
- May save one Preview seed without `declareSeeds`. Declares the seed list before or as a sweep runs, then saves each finished volume or each seed failure.
- Lists experiments newest first and reopens one by id.
- Watches write events and recovers with list and get after a missed event.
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
- Reads seed tables Fast Preview Lab saved so Start Session can offer tried seeds.

### Isolation Demo

- Operates this package alone through `demo` and `demo-agent`.
- Defaults to real read-only on the production store path.
- Writes only to the marked sandbox path.
- Uses the public interfaces, including Event Feed and Diagnostics simulations.

### Shared assumptions

- Store path is chosen by the caller. The first local default is the gitignored production path named above.
- Pack snapshot folders and volume files are readable by this process.
- Callers may overlap writes. This package serializes them.
- Game jars and vanilla data dumps are never stored here.
- Seeds travel as decimal strings.

## Phase 05 producer decisions

Accepted:

- In-process Node library for Fast Preview Lab, Minecraft Lab, Isolation Demo, and agents.
- Shared production store path and separate sandbox path.
- Immutable pack snapshots and launchable `packSnapshotPath`.
- Volume copy after `chunk-sampler` read and summary; store-owned `volumeLocation`.
- Decimal-string seeds, sequence numbers starting at `1`, newest-first lists.
- Overlapping writes queued by this store.
- Session pointer append, oldest-first history, optional `updateNotes`.
- `getStoreDiagnostics`, Isolation Demo Event Feed, `demo-agent`, Reset, Reset sandbox, and labeled simulations.
- Complete unloadable packs saved with `loadable: false`.

Rejected:

- HTTP store service as the first-slice contract.
- Embedding the Isolation Demo in either production app.
- Blind folder copy, store-owned generation, or store-owned pack authoring.
- Silent volume overwrite, silent failed-seed replacement, and in-place snapshot rewrite.
- Production-store writes from the Isolation Demo.
- Returning a different Experiment when an id is missing.
- Requiring Minecraft Lab to call `getBlockVolume` before Start.
- Undo or delete of production history in the first slice.

Open until neighboring Phase 05 responses land:

- Exact `worldgen-files` inventory function name.
- Exact `chunk-sampler` volume-file extension, `formatVersion`, hash algorithm, `packContentHash` presence, and fixture path.

## Validation steps

Phase 06 must prove these. Unit tests against fakes are not enough for the durability claims.

1. **Save and reload.** `saveExperiment` with a real pack folder, then `getExperiment` after closing and reopening the store, returns the same idea, notes, pack files, and `packSnapshotPath`.
2. **List and filter.** `listExperiments` with an empty filter returns every saved experiment newest first. A substring filter returns only matching ideas. Empty store returns an empty list.
3. **Volume round trip.** `saveBlockVolume` then `getBlockVolume` returns the same seed, region, and copied bytes. `readVolumeFile` of `volumeLocation` succeeds after the original path is gone.
4. **Missing seed visibility.** `declareSeeds` with eight seeds, then save six volumes and one failure. `getExperiment` shows six finished, one failed, one missing.
5. **Idempotent retry.** Repeat `saveExperiment` with the same idempotency key. The experiment count stays the same and the same experiment id is returned.
6. **Concurrent writers.** Two callers save different experiments at the same time. Both records appear. Neither caller had to serialize.
7. **Crash during save.** Kill the process after accept and before durable write. On restart, the store finishes the held save or reports a permanent error naming the experiment and record.
8. **Background yield.** Run compaction or indexing while saves and reads arrive. No save is rejected. No saved record disappears.
9. **Sequence gap.** If a write-log number is missing, `listWriteHistory` and `watchExperiments` show the gap.
10. **Sandbox isolation.** Sandbox saves do not change the production store path.
11. **Read-only default.** The Isolation Demo opens real read-only. Save forms are absent until sandbox mode.
12. **Agent path.** List and load experiments through `demo-agent` with no browser.
13. **Cross-package boundary.** A volume record produced as a file by the sampler path, or by a fixture volume file with the documented shape, saves and reloads through this store. Do not fake the store in that test.
14. **Immutable snapshot.** Editing the original working pack folder after save does not change `getPackSnapshotFile` or `packSnapshotPath`.
15. **Seed string round trip.** A seed larger than `Number.MAX_SAFE_INTEGER`, stored as a decimal string, survives save, get, seed table, watch events, and `saveSessionPointer`.
16. **Minecraft Lab launch path.** After reopen, `packSnapshotPath` is still a folder `worldgen-files` or Minecraft can read. A missing id returns `experiment-not-found`.
17. **Session pointer append.** Two pointer outcomes for one session both remain on `getExperiment`, oldest first.
18. **Unloadable pack.** A complete pack with `loadable: false` is saved and keeps the named missing references.
19. **Watch reconnect.** Drop a subscriber, then resubscribe with last-seen sequence. Replay or a named gap appears.

## Test helpers Phase 06 will export

Planning names, not frozen syntax:

- `openTempStore()` opens a caller-owned temporary store path
- `enableStoreFaults(storePath, faults)` turns on delay, crash-after-accept, dropped watch subscriber, sequence gap, unreadable path, and compaction-during-save
- `crashStoreAfterAccept(storePath)` supports the crash-recovery proof
- Fixture pack folder and fixture volume file under this package, with no Minecraft jars or vanilla dumps
- `make -C packages/datastore/experiment-store test`

## First implementation checklist

Leave this spec `unresolved` until Phase 06 builds and validates the work.

- [ ] Create the Node store library with the callable interfaces in the inventory.
- [ ] Persist experiments, pack snapshots, seed tables, volume records, notes, session pointers, and the write log under a store path.
- [ ] Implement the single-writer queue, idempotency keys, sequence numbers starting at 1, time-bounded retry, held writes, and backpressure.
- [ ] Inventory packs through `worldgen-files` and copy snapshots so later source-folder edits cannot change a saved experiment.
- [ ] Read and summarize volumes through `chunk-sampler`, then copy volume bytes into the store.
- [ ] Store and return seeds as decimal strings.
- [ ] Make background compaction and indexing yield to customer saves and reads.
- [ ] Emit `watchExperiments` events with sequence numbers and reconnect replay or gap report.
- [ ] Export `getStoreDiagnostics` and the test helpers named above.
- [ ] Build the Isolation Demo inspector: Experiments, Write History, Event Feed, and secondary Diagnostics.
- [ ] Default the demo to real read-only. Put test writes on the marked sandbox store path.
- [ ] Make real versus sandbox visually unmistakable with banners and row labels.
- [ ] Add `demo-agent`, Reset, Reset sandbox, and labeled failure simulations.
- [ ] Add `make -C packages/datastore/experiment-store demo` and `demo-agent`.
- [ ] Run the validation steps, including concurrency, crash recovery, sandbox isolation, decimal-string seeds, and launchable snapshot paths.
- [ ] Update this package README interface section to match the implemented contract.
- [ ] Mark this spec resolved only after implementation and validation succeed.

## Non-goals for the first implementation

- Drawing Block Volumes
- Generating chunks
- Starting Minecraft
- Authoring or explaining Biome Packs for founder screens
- Multi-user sync or a network database
- Texture preview, underground view, or Distant Horizons-scale storage
- Replacing a saved volume or failed seed in place
- Deleting production experiment or session-pointer history
- A cancelled-seed state distinct from missing
