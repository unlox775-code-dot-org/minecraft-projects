Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/datastore/experiment-store

# Experiment Store

## Goal

Keep every saved **Experiment** — one saved Biome Idea, its Biome Pack snapshot, notes, seeds, Block Volume records, and Minecraft session history pointers — so Fast Preview Lab and Minecraft Lab reopen the same idea, pack, and seeds after a crash, a second try, or a later session.

This is the durable list. Other packages write packs, generate blocks, draw previews, or start Minecraft. This package keeps the records both apps share.

## Product kind and path

This product lives under `packages/datastore/`. Apps are runnable workplaces. UI packages own reusable screens. Lib packages own behavior. Datastore packages own durable data.

- Path: `packages/datastore/experiment-store`
- Kind: datastore package
- Runnable production app: none. Fast Preview Lab and Minecraft Lab are the production apps.
- Package-local Isolation Demo: a store inspector inside this package. It is a customer and a runnable target, not another product or Phase 03 agent.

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
| Sequence number | A number that increases by one for each durable write in a store. A gap means a write is missing and must stay visible |
| Transient error | A failure that may succeed if the same request is retried later, such as a busy disk |
| Permanent error | A failure that will not succeed by retrying the same request, such as a missing experiment id that never existed |
| Isolation Demo | The package-local factory floor a founder or developer launches without either production app |
| Sandbox store | A separate store path used only for labeled test writes |

## Durable data this package owns

**Owns:**

- Experiment records: idea, pack snapshot, notes, created and updated times, experiment id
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

- `packages/lib/worldgen-files` reads vanilla biomes and writes or explains a Biome Pack. This store copies a pack snapshot; it does not author or explain pack files.
- `packages/lib/chunk-sampler` generates a Block Volume. This store keeps a volume the caller already has; it does not generate blocks.
- `packages/lib/minecraft-session` starts and stops a live session. This store keeps a session history pointer; it does not launch Minecraft.
- `apps/fast-preview-lab` invents ideas, previews blocks, and decides when to save. It calls this store. It does not keep its own long-term experiment list.
- `apps/minecraft-lab` opens a saved experiment and starts Minecraft. It reads this store. It does not invent a replacement pack when an experiment id is missing.

**Consume relationships:** Phase 02 listed this package as using `worldgen-files` and `chunk-sampler` because saved experiments contain pack snapshots and volume records that those packages produce. On the save path, callers hand this store files and records they already have. This package does not call `writeBiomePack` or `generateBlockVolume`. If a later customer request requires the store to ask those packages for a snapshot, that is a producer-response decision in Phase 05. The first implementation copies caller-supplied files.

**Production writers:** `apps/fast-preview-lab` and `apps/minecraft-lab`.
**Production readers:** the same two apps, plus later apps in this repository.
**Test writer:** the Isolation Demo, and only against a marked sandbox store.

## Product goals

1. A saved idea, pack snapshot, and notes survive process death and a second launch.
2. Fast Preview Lab and Minecraft Lab load the same experiment id and see the same pack snapshot.
3. A Seed Sweep keeps every requested seed visible: finished, failed, or missing.
4. An accepted save is kept or retried until it is on disk. Permanent failure names the experiment id, the record, and the time range.
5. Background compaction, retention, indexing, and logging never reject a save or a read and never discard a customer record.
6. Callers do not serialize their own writes. This package owns that concurrency.
7. An AI helper can save, list, load, and watch experiments through the same callable interface the Isolation Demo uses, with no browser.
8. A person can inspect a real store read-only, and can test writes only in a clearly marked sandbox.

## Customer-first durability invariants

These invariants are part of the public contract. Implementation must prove them.

1. **Accept then keep.** Once `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, `updateNotes`, or `saveSessionPointer` accepts a request, the store holds that record and retries until it is durable, or returns a permanent error that names what failed.
2. **Single-writer queue per store path.** The store serializes durable writes for one store path. Callers may submit overlapping saves. "Callers must serialize" is a provider bug.
3. **Idempotent retries.** A retry with the same idempotency key returns the original experiment id or volume id. It does not create a duplicate experiment.
4. **Sequence numbers and gaps.** Every durable write gets the next sequence number for that store. `watchExperiments` and the write history show those numbers. A missing number stays visible as a gap.
5. **Time-bounded retry, not a single retry.** Transient failures retry with backoff until a time bound. The contract does not say "retry once then move on."
6. **Backpressure, not drop.** If the write queue is busy, the caller waits. The store does not drop the record and emit an error as a substitute for saving.
7. **Background work yields.** Compaction, retention, indexing, and logging wait behind customer saves and reads. They never cause a customer request to be rejected or a record to be discarded.
8. **Permanent loss is loud.** Permanent failure names the store path, experiment id, record kind (experiment, pack snapshot, volume, seed, note, or session pointer), and the time range of the failed write. Nothing is lost silently.
9. **Missing seeds stay missing.** A declared seed with no volume and no failure record remains on the seed table as missing.
10. **Real store and sandbox store stay separate.** Sandbox writes never change the real store path.

## Library surface

Planning names below are the public contract for this phase. They are not frozen syntax. Every call takes `storePath` so a customer can point at the real store or at a sandbox.

### Main operations

#### `saveExperiment`

- **Input:** `storePath`, `idea`, `packSnapshotFolder`, `notes`, `idempotencyKey`
- **Action:** copy the pack snapshot into the store, create an experiment record, assign an experiment id, append a write-log entry
- **Output:** `experimentId`, `sequenceNumber`, saved pack file list
- **Concrete example:** `saveExperiment(store, "hills a bit steeper and closer than vanilla hills, grass on top", "/tmp/hill-pack", "first try", "save-hill-1")` returns experiment id `exp_7f3a`

#### `saveBlockVolume`

- **Input:** `storePath`, `experimentId`, `seed`, `volumeRecord` (region, generation depth, volume file path or bytes, block counts), `idempotencyKey`
- **Action:** store the volume for that experiment and seed, mark that seed finished
- **Output:** `volumeId`, `sequenceNumber`
- **Concrete example:** `saveBlockVolume(store, "exp_7f3a", 42, volumeFromSeed42, "vol-42")` returns volume id `vol_42`

#### `declareSeeds`

- **Input:** `storePath`, `experimentId`, `seedList`, `idempotencyKey`
- **Action:** record the seeds a sweep asked for, so seeds that have not arrived stay visible
- **Output:** the seed table after the declaration, `sequenceNumber`
- **Concrete example:** `declareSeeds(store, "exp_7f3a", [1, 2, 3, 4, 5, 6, 7, 8], "sweep-8")` leaves eight seed rows, all missing until volumes or failures arrive

#### `saveSeedFailure`

- **Input:** `storePath`, `experimentId`, `seed`, `reason` naming pack snapshot, seed, and region, `idempotencyKey`
- **Action:** mark that seed failed without dropping the rest of the sweep
- **Output:** `sequenceNumber` and the updated seed row
- **Concrete example:** `saveSeedFailure(store, "exp_7f3a", 5, "pack snapshot exp_7f3a, seed 5, region spawn, generator exited")` leaves seed 5 failed and the other seeds unchanged

#### `updateNotes`

- **Input:** `storePath`, `experimentId`, `notes`, `idempotencyKey`
- **Action:** replace the experiment notes, including preview notes
- **Output:** `sequenceNumber` and the saved notes
- **Concrete example:** `updateNotes(store, "exp_7f3a", "seed 42 looks closest; valleys still too wide", "notes-1")` returns those notes

#### `saveSessionPointer`

- **Input:** `storePath`, `experimentId`, `sessionPointer` (seed, pack snapshot id, world path, client or server, started time, stopped time, outcome), `idempotencyKey`
- **Action:** append a session history pointer. Does not start or stop Minecraft
- **Output:** `pointerId`, `sequenceNumber`
- **Concrete example:** `saveSessionPointer(store, "exp_7f3a", {seed: 42, worldPath: "/worlds/hills-42", outcome: "stopped"})` returns pointer id `sess_1`

#### `getExperiment`

- **Input:** `storePath`, `experimentId`
- **Action:** load the full record
- **Output:** idea, notes, pack snapshot file list, seed table with finished / failed / missing, volume ids, session history pointers, last sequence number
- **Concrete example:** `getExperiment(store, "exp_7f3a")` returns the hill idea, pack files, and seed 42 as finished

#### `listExperiments`

- **Input:** `storePath`, `filter` (idea-text substring; empty lists all)
- **Action:** list saved experiments
- **Output:** rows of experiment id, idea, saved time, and seed-status summary such as "6 of 8 seeds finished"
- **Concrete example:** `listExperiments(store, "hills")` returns the matching experiments, newest first

#### `getPackSnapshotFile`

- **Input:** `storePath`, `experimentId`, relative pack file name
- **Action:** read one saved pack file
- **Output:** file name, role hint if the caller stored one, and file contents
- **Concrete example:** `getPackSnapshotFile(store, "exp_7f3a", "data/example/worldgen/biome/steep_hills.json")` returns that JSON

#### `getBlockVolume`

- **Input:** `storePath`, `volumeId`
- **Action:** load one saved volume record and its bytes or file path inside the store
- **Output:** experiment id, seed, region, generation depth, block counts, volume location
- **Concrete example:** `getBlockVolume(store, "vol_42")` returns seed 42 and the stored volume file

#### `listWriteHistory`

- **Input:** `storePath`, optional `experimentId`
- **Action:** read the durable write log
- **Output:** entries with sequence number, time, operation, experiment id, and outcome. A gap is returned as a gap, not skipped
- **Concrete example:** `listWriteHistory(store)` returns sequence 1 `saveExperiment`, sequence 2 `declareSeeds`, sequence 3 `saveBlockVolume`

#### `watchExperiments`

- **Input:** `storePath`, subscription, optional last-seen sequence number
- **Action:** deliver saved and updated events. If the subscriber reconnects, replay from the last-seen sequence or report the gap
- **Output:** events `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, `session-pointer-saved`, each with sequence number
- **Concrete example:** after `saveBlockVolume` for seed 42, subscribers receive `volume-saved` with that experiment id, seed, volume id, and sequence number

### Interface inventory

| Interface | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `saveExperiment` | Fast Preview Lab, Isolation Demo sandbox, later writers | store path, idea, pack snapshot folder, notes, idempotency key | experiment id, sequence number, saved pack file list | writes experiment record, copies pack snapshot, appends write log | Transient: hold and retry until durable. Permanent: name store path, idea, and pack snapshot folder. Never drop an accepted save |
| `saveBlockVolume` | Fast Preview Lab, Isolation Demo sandbox | store path, experiment id, seed, volume record, idempotency key | volume id, sequence number | writes volume record and bytes; marks seed finished | Transient: hold and retry. Permanent: name experiment id, seed, and volume record. Missing experiment id is permanent and named |
| `declareSeeds` | Fast Preview Lab, Isolation Demo sandbox | store path, experiment id, seed list, idempotency key | seed table, sequence number | writes declared seed rows | Transient retry. Permanent if experiment id is unknown |
| `saveSeedFailure` | Fast Preview Lab, Isolation Demo sandbox | store path, experiment id, seed, reason, idempotency key | sequence number, seed row | writes failed seed row | Transient retry. Permanent if experiment id is unknown. Other seeds stay saved |
| `updateNotes` | Fast Preview Lab, Minecraft Lab, Isolation Demo sandbox | store path, experiment id, notes, idempotency key | sequence number, notes | writes notes | Transient retry. Permanent if experiment id is unknown |
| `saveSessionPointer` | Minecraft Lab, Isolation Demo sandbox | store path, experiment id, session pointer, idempotency key | pointer id, sequence number | writes session history pointer | Transient retry. Permanent if experiment id is unknown. Does not touch the live session |
| `getExperiment` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, experiment id | full record | reads experiment, pack list, seeds, volumes, pointers | Permanent: experiment not found, naming store path and id. Transient read errors retry |
| `listExperiments` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, filter | experiment rows | reads experiment index | Transient retry. Empty list is a valid result, not a failure |
| `getPackSnapshotFile` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, experiment id, file name | file contents | reads pack snapshot | Permanent: file or experiment not found, names both |
| `getBlockVolume` | Fast Preview Lab, Isolation Demo | store path, volume id | volume record and location | reads volume | Permanent: volume not found, names volume id |
| `listWriteHistory` | Isolation Demo, apps' diagnostics | store path, optional experiment id | write log with gaps | reads write log | Transient retry |
| `watchExperiments` | Fast Preview Lab, Minecraft Lab, Isolation Demo | store path, subscription, last-seen sequence | event stream with sequence numbers | reads write log and live writes | On reconnect, replay or report the gap. Do not skip a sequence number silently |

## Normal product screens

This datastore has no production navigation. The founder-facing screens belong to the apps:

- Fast Preview Lab **Experiments** lists saved ideas and reopens one. Data comes from `listExperiments` and `getExperiment`.
- Fast Preview Lab saves from **New Idea**, **Preview**, and **Seed Sweep** through the write interfaces above.
- Minecraft Lab **Start Session** selects the latest saved experiment when one exists, using `listExperiments` and `getExperiment`. If the id is missing, Minecraft Lab says so and does not invent a pack.

The Isolation Demo is the only screen this package itself launches.

## Isolation Demo

The Isolation Demo is the store inspector. A founder or developer launches it without Fast Preview Lab or Minecraft Lab. It calls the same public interfaces production customers call. It does not keep a second private database.

This project is desktop and Minecraft Java Edition, not iOS-first. The Isolation Demo is a local web page plus the same callable functions an agent can use. It is not an iPhone app, SwiftUI example, or Xcode target.

### Runtime and launch

| Item | Choice |
| --- | --- |
| Runtime | Local web server serving a package-local inspector page, plus a headless callable entry that runs the same store functions |
| Project / target shape | Package-local Isolation Demo under `packages/datastore/experiment-store/isolation-demo/`. Not an `apps/` workspace |
| Device / viewport | Desktop browser, about 1280×800 or larger |
| Orientation | Landscape desktop window. The layout is a left list and a right record. No phone portrait layout is required for the first demo |
| Launch command | `make -C packages/datastore/experiment-store demo` |
| Agent companion | The same `make` target also documents a headless command that lists and loads records as text or JSON, so an agent can inspect the store with no browser. Store records are already headless. No PNG is required |

The useful input is a real store path. Fixture ideas and internal ids stay secondary.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Store path | every store call | the local real experiment store, opened read-only |
| Filter | `listExperiments` | empty, which lists all experiments |
| Experiment id | `getExperiment`, writes that attach to an experiment | none until the user opens a row or types an id |
| Idea | `saveExperiment` | empty until typed |
| Pack snapshot | `saveExperiment` | none until the user points at a pack folder |
| Notes | `saveExperiment`, `updateNotes` | empty |
| Seed list | `declareSeeds` | empty until typed |
| Seed | `saveBlockVolume`, `saveSeedFailure` | none until typed |
| Volume record | `saveBlockVolume` | none until the user points at a volume file |
| Session pointer | `saveSessionPointer` | none until typed in sandbox mode |

The local store path is a fallback. The user can point Store path at another real store folder, open any experiment id in that store, and attach a real pack snapshot and volume file.

### Data mode and safe default

The safe default is **real read-only** against the chosen real store path.

| Demo surface | Data mode | Safe default |
| --- | --- | --- |
| Experiment List | real read-only, or sandbox read-only after a sandbox switch | real read-only |
| Experiment Record | real read-only, or sandbox read-only | real read-only |
| Pack file view | real read-only, or sandbox read-only | real read-only |
| Seed Table | real read-only, or sandbox read-only | real read-only |
| Write History | real read-only, or sandbox read-only | real read-only |
| New experiment form | sandbox write only | hidden while real read-only |
| Save volume / declare seeds / mark failed / save session pointer forms | sandbox write only | hidden while real read-only |
| Diagnostics | real read-only, or sandbox read-only | real read-only |

A mode switch chooses **Real store — read-only** or **Sandbox — write**. Real versus sample data must be unmistakable:

- Real read-only: a persistent banner **REAL STORE — READ ONLY**, store path shown in full, no save buttons.
- Sandbox write: a persistent banner **SANDBOX — TEST WRITES**, a different banner color, and every saved row marked **sandbox**.
- The sandbox uses its own store path. Switching back to real read-only hides the forms and reloads the real store, which sandbox writes must not change.

Fixture records are allowed only as a labeled starter pack the operator can load into the sandbox. They never appear unlabeled inside the real store inspector. The first launch shows the real store, even if that store is empty.

### Screens and tabs

#### Tab: Experiments

**Question this screen answers:** Which experiments are actually saved in this store, and what does one saved experiment contain?

**What appears:**

- Focus Bar: Store path, Filter, Experiment id, Refresh
- Mode banner: REAL STORE — READ ONLY, or SANDBOX — TEST WRITES
- Experiment List on the left: idea text, saved time, seed-status summary
- Experiment Record on the right: until a row is opened, "Pick an experiment." After open: Biome Idea, pack snapshot file list, notes, Seed Table, session history pointers
- In sandbox mode only: New experiment form, Save volume form, Declare seeds form, Mark seed failed form, Save session pointer form

**Main controls:** Store path, Filter, Experiment id, click a row, Refresh, mode switch, and the sandbox forms listed above.

**After the main action:**

- Changing Store path reloads the list from that store.
- Filter narrows the list by idea text. Clearing Filter restores the full list.
- Clicking a row or typing an experiment id fills the record, pack file list, notes, and Seed Table.
- Clicking a pack file shows that saved file's contents.
- In sandbox mode, Save stays busy until the save is kept. Only then does the new row appear and Write History gain the next sequence number.

#### Tab: Write History

**Question this screen answers:** In what durable order were records saved, and is any sequence number missing?

**What appears:** one line per write: sequence number, time, operation name, experiment id, outcome. A gap is shown as a missing number, not skipped. The latest successful save for the open experiment is marked.

**Main controls:** optional experiment id filter, Refresh.

**After the main action:** the history reloads from `listWriteHistory`. A sandbox save adds the next sequence number only after the save is kept.

#### Tab: Diagnostics (secondary)

**Question this screen answers:** What is the store doing internally while it keeps customer records?

**What appears:** write-queue depth, current retry, last transient error, compaction or index state, event feed matching `watchExperiments`, and a telemetry log. This tab is secondary. It does not replace the experiment list or the record view.

**Main controls:** Refresh, clear telemetry view. No production mutation controls.

**After the main action:** the diagnostic numbers update. Customer records stay unchanged.

### Click-through tour

1. The page opens in Real store — read-only on the fallback local store path. The Experiment List shows the saved experiments in that store, or an empty list if none exist. The Experiment Record is empty. Save forms are hidden.
2. Point Store path at another real store if desired. Type part of an idea into Filter. The list narrows. Clear Filter and the full list returns.
3. Click an experiment row, or type its Experiment id. The record fills with the idea, pack snapshot, notes, Seed Table, and session history pointers.
4. Click a pack file in the snapshot. The record shows that file's saved contents.
5. Read the Seed Table. Finished seeds show a saved volume. A failed seed names the reason. A missing seed stays on the table as missing.
6. Open Write History. Each save has a sequence number. A gap stays visible. The latest successful save matches the open record.
7. Switch to Sandbox write. The banner changes to SANDBOX — TEST WRITES. The New experiment form appears.
8. Type a new idea, point Pack snapshot at a real pack folder, add a note, and click Save. The form stays busy until the save is kept. Then the new row appears, marked sandbox, and Write History gains the next sequence number.
9. Open the new experiment. Declare seeds `1` through `8`. The Seed Table shows eight missing seeds. Save a real seed and volume file as finished, and mark another seed failed. The table updates. A seed left unsaved remains missing.
10. Save a session pointer with a world path and outcome `stopped`. The record lists that pointer. No Minecraft window opens.
11. Switch back to Real store — read-only. Sandbox forms hide. The real store list is unchanged by the sandbox writes.

This tour is the package's capability demo: list saved experiments, open a pack snapshot, see which seeds finished, watch write history, and save a sandbox experiment without losing a record.

### Agent use

An agent must be able to point at a store path, call `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `getExperiment`, `listExperiments`, and `watchExperiments`, and read the write history without the inspector page. The inspector is the human path. The callable functions are the agent path. Both use the same store.

## Events

External events another package may subscribe to through `watchExperiments`:

| Event | When | Payload |
| --- | --- | --- |
| `experiment-saved` | a new experiment is durable | store path, experiment id, idea, sequence number |
| `experiment-updated` | notes, pack snapshot, or other experiment fields change and the change is durable | store path, experiment id, sequence number |
| `seeds-declared` | a seed list is durable | store path, experiment id, seed list, sequence number |
| `volume-saved` | a Block Volume is durable | store path, experiment id, seed, volume id, sequence number |
| `seed-failed` | a seed failure is durable | store path, experiment id, seed, reason, sequence number |
| `notes-updated` | notes are durable | store path, experiment id, sequence number |
| `session-pointer-saved` | a session pointer is durable | store path, experiment id, pointer id, sequence number |

Events are at-least-once. Subscribers treat sequence number plus experiment id as the idempotent key. A subscriber that reconnects passes its last-seen sequence number.

## Telemetry

Internal telemetry is for the local observer. It is not a customer contract.

- save accepted, save durable, save retrying, save permanently failed
- queue depth and wait time
- bytes copied for a pack snapshot or volume
- compaction or index pass started and finished, including whether it waited for customer work
- subscription replay or gap report

Telemetry and compaction yield to saves and reads. They never drop a customer record.

## Customer assumptions

### Fast Preview Lab

- Saves an experiment after a Biome Pack exists, with idea, pack snapshot, and notes.
- Declares the seed list before or as a sweep runs, then saves each finished volume or each seed failure.
- Lists experiments and reopens one by id.
- Watches write events so the Experiments screen can update without polling guesses.
- Expects an accepted save to finish or fail with a named permanent error. It does not retry once and move on.
- Hands an experiment id to Minecraft Lab. It does not copy the pack into Minecraft Lab by a side channel.

### Minecraft Lab

- Lists experiments and selects the latest saved experiment when one exists.
- Loads `getExperiment` and reads the pack snapshot from the store.
- If the experiment id is missing, reports that and does not invent a different pack.
- After a session, may write a session history pointer and notes. It does not author the Biome Idea.
- Reads the same store path Fast Preview Lab writes.

### Isolation Demo

- Operates this package alone.
- Defaults to real read-only.
- Writes only to a marked sandbox.
- Uses the public interfaces, not a private inspector database.

### Shared assumptions

- Store path is chosen by the caller. The first local default is a gitignored folder on the development machine.
- Pack snapshot folders and volume files are readable by this process.
- Callers may overlap writes. This package serializes them.
- Game jars and vanilla data dumps are never stored here.

## Validation steps

Phase 06 must prove these. Unit tests against fakes are not enough for the durability claims.

1. **Save and reload.** `saveExperiment` with a real pack folder, then `getExperiment` after closing and reopening the store, returns the same idea, notes, and pack files.
2. **List and filter.** `listExperiments` with an empty filter returns every saved experiment. A substring filter returns only matching ideas.
3. **Volume round trip.** `saveBlockVolume` then `getBlockVolume` returns the same seed, region, and volume bytes.
4. **Missing seed visibility.** `declareSeeds` with eight seeds, then save six volumes and one failure. `getExperiment` shows six finished, one failed, one missing.
5. **Idempotent retry.** Repeat `saveExperiment` with the same idempotency key. The experiment count stays the same and the same experiment id is returned.
6. **Concurrent writers.** Two callers save different experiments at the same time. Both records appear. Neither caller had to serialize.
7. **Crash during save.** Kill the process after accept and before durable write. On restart, the store finishes the held save or reports a permanent error naming the experiment and record. The record is not silently absent.
8. **Background yield.** Run compaction or indexing while saves and reads arrive. No save is rejected. No saved record disappears.
9. **Sequence gap.** If a write-log number is missing, `listWriteHistory` and `watchExperiments` show the gap.
10. **Sandbox isolation.** Sandbox saves do not change a real store opened at a different path.
11. **Read-only default.** The Isolation Demo opens real read-only. Save forms are absent until sandbox mode.
12. **Agent path.** List and load experiments through the headless callable entry with no browser.
13. **Cross-package boundary.** A volume record produced as a file by the sampler path, or by a fixture volume file with the documented shape, saves and reloads through this store. Do not fake the store in that test.

## First implementation checklist

Leave this spec `unresolved` until Phase 06 builds and validates the work.

- [ ] Create the store library with the callable interfaces in the inventory.
- [ ] Persist experiments, pack snapshots, seed tables, volume records, notes, session pointers, and the write log under a store path.
- [ ] Implement the single-writer queue, idempotency keys, sequence numbers, time-bounded retry, and backpressure.
- [ ] Copy pack snapshots and volume bytes into the store so later source-folder edits cannot change a saved experiment.
- [ ] Make background compaction and indexing yield to customer saves and reads.
- [ ] Emit `watchExperiments` events with sequence numbers and reconnect replay or gap report.
- [ ] Build the Isolation Demo inspector: Experiments, Write History, and secondary Diagnostics.
- [ ] Default the demo to real read-only. Put test writes on a marked sandbox store path.
- [ ] Make real versus sandbox visually unmistakable with banners and row labels.
- [ ] Add the headless callable entry for agents.
- [ ] Add `make -C packages/datastore/experiment-store demo`.
- [ ] Run the validation steps, including concurrency, crash recovery, and sandbox isolation.
- [ ] Update this package README interface section to match the implemented contract.
- [ ] Mark this spec resolved only after implementation and validation succeed.

## Non-goals for the first implementation

- Drawing Block Volumes
- Generating chunks
- Starting Minecraft
- Authoring or explaining Biome Packs
- Multi-user sync or a network database
- Texture preview, underground view, or Distant Horizons-scale storage
