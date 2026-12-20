# Customer: fast-preview-lab

`apps/fast-preview-lab` consumes `packages/datastore/experiment-store`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab is the everyday workbench. It invents a Biome Idea, writes a pack through `worldgen-files`, generates and previews blocks, sweeps seeds, and saves the Experiment. This store is the durable list that workbench reopens.

This producer understands the customer as:

- The main writer of experiments, pack snapshots, seed lists, volume records, seed failures, and preview notes.
- A reader of `listExperiments` and `getExperiment` for the Experiments screen, and of `getBlockVolume` when reopening a saved seed.
- A watcher of `watchExperiments` so the saved list can update when a write becomes durable.
- A caller that may overlap saves while a sweep is still finishing. This store serializes those writes. Fast Preview Lab does not have to.
- A customer that hands an experiment id to Minecraft Lab. The pack snapshot Minecraft Lab opens must be the snapshot this store kept.

Expected save loop:

1. `saveExperiment(storePath, idea, packSnapshotFolder, notes, idempotencyKey)` after a pack exists.
2. `declareSeeds` when a sweep asks for a seed list.
3. `saveBlockVolume` for each finished seed, or `saveSeedFailure` naming pack, seed, and region.
4. `updateNotes` when the founder records which seed looked right.
5. `listExperiments` / `getExperiment` to reopen the same idea later.

Durability this customer relies on:

- An accepted save is kept or retried until saved. Fast Preview Lab must not "retry once then move on."
- A missing seed stays visible as missing.
- Permanent failure names the experiment id and the record that failed.
- Background store work never rejects a save or drops a volume record.

This store does not draw the 3D preview, generate the Block Volume, or author the pack. Fast Preview Lab already has those files when it saves.

## 2. Customer request

This section is written from the perspective of `apps/fast-preview-lab`. It answers the producer understanding in section 1 with the integration Fast Preview Lab will actually build.

### Who this customer is

Fast Preview Lab is the founder’s everyday workbench. The founder learns a vanilla biome as a whole place, types a Biome Idea, writes a pack through `worldgen-files`, generates land with `chunk-sampler`, looks at colored blocks, sweeps seeds, and saves the Experiment. An AI helper runs the same loop without a browser.

This app owns screens, navigation, the AI-assisted idea loop, Fast Preview 3D drawing, filmstrip thumbnails, and headless PNG export. It owns **no durable production data**. Saved ideas, pack snapshots, seeds, Block Volume records, failed-seed records, and notes live in this store. Transient drafts, the currently generated volume, camera pose, and an unsaved PNG may exist in the app process. After a crash, the founder reopens the Experiment from this store.

The producer’s section 1 is correct on the main path: this app is the main writer of experiments, pack snapshots, seed lists, volume records, seed failures, and preview notes; a reader of saved experiments; a watcher of durable writes; and the app that hands an Experiment id to Minecraft Lab. This store does not draw the 3D preview, generate the Block Volume, or author the pack. Fast Preview Lab already has those files when it saves.

Fast Preview Lab does not start the Minecraft client. Open in Minecraft Lab hands the current Experiment id. Minecraft Lab then reads **this store** for that id. The pack snapshot Minecraft Lab opens must be the snapshot this store kept, not the working folder this app used while writing the pack.

### How Fast Preview Lab will consume this store

**Preferred integration: import as an in-process library and use it as the durable data source.** Fast Preview Lab’s server process and agent CLI will import this package’s public operations and call them with the same inputs the screens collect. The store is the authority for Experiments. This app will not embed the Isolation Demo inspector, will not treat the store as a remote service the founder must start separately, and will not keep a second long-term experiment list on disk.

The same library calls are the agent path. An AI helper must save, list, load, watch, and update notes through these operations with no browser. Records are already headless. A PNG from this app is an extra preview artifact, not a store output.

**Alternatives considered:**

| Option | Why not preferred |
| --- | --- |
| Embed the Isolation Demo Experiments / Write History pages | Those pages are the factory floor. This app’s Experiments screen is the founder workplace: idea text, reopen into New Idea / Preview / Seed Sweep, and Open in Minecraft Lab. |
| Call the store as a separately launched HTTP service | Adds a second process and a second failure mode for the founder’s short loop. If Phase 05 later exposes an HTTP facade, it must wrap the same library operations, not a different contract. |
| Keep Experiments as app-owned JSON files and treat the store as a backup | This app owns no durable production data. A second list would drift from Minecraft Lab. |
| Subscribe only to `watchExperiments` and never read | Events are the live path. `listExperiments` and `getExperiment` remain required so a reconnecting UI or an agent can recover after a missed event or a process restart. |
| Ask this store to call `writeBiomePack` or `generateBlockVolume` | Apps write packs and generate volumes, then hand completed files to the store. The store copies caller-supplied files. |
| Side-channel the working pack folder to Minecraft Lab | Minecraft Lab must load the store snapshot. Later edits to this app’s working folder must not change a saved Experiment. |

Default store path this app will use when Setup names nothing else: a gitignored local folder on the development machine, the same path Minecraft Lab will read. The founder can point Setup’s Store path at another real store. A sample store, if needed for tests, is a separate labeled path and never mixed into the founder list.

### Where each screen uses this store

| App surface | Store operations | What the app does with the result |
| --- | --- | --- |
| New Idea | `saveExperiment`; later `updateNotes` | Save experiment stays busy until the store has kept the record. Experiment id appears only after that. Unsaved guesses stay labeled not yet saved. AI guesses never silently replace a saved pack. |
| Preview | `saveBlockVolume`; `getBlockVolume` and `getPackSnapshotFile` on reopen | Save volume attaches the seed result only after the store keeps it. Reopen draws the saved volume. It does not regenerate unless the founder clicks Generate again. |
| Seed Sweep | `declareSeeds`; `saveBlockVolume`; `saveSeedFailure`; `getExperiment` / `getBlockVolume` on reopen | Sweep starts by declaring the seed list so missing seeds stay visible. Each finished or failed seed is saved. A missing seed stays a gap. Clicking a finished saved seed redraws Preview from the stored volume. |
| Experiments | `listExperiments`; `getExperiment`; `getPackSnapshotFile`; `getBlockVolume`; `updateNotes`; `watchExperiments` | Real store list with idea text, save time, and seed-status summary such as “6 of 8 seeds finished.” Reopen loads idea, pack snapshot, notes, and Seed Table into the working screens. |
| Setup / diagnostics | store path; `listWriteHistory`; `watchExperiments` | Store path control. Secondary event feed and write history. Queue depth, retries, and sequence gaps live here, not as a substitute for founder-facing save errors. |
| Open in Minecraft Lab | `getExperiment` only as a check that the id is durable before handoff | Handoff passes the Experiment id. Minecraft Lab reads the store itself. This app does not copy pack files into Minecraft Lab. |
| Agent path | The same operations, plus this app’s `exportPreviewPng` | Browser-free loop: save, list, load, watch, export a PNG from the app. |

Vanilla Biomes does not call this store. First-screen shortcut to Experiments may later read `listExperiments`; that is still a store read, not a second catalog.

### Save loop this app will run

Planning names, not frozen syntax. Every mutating call takes `storePath` and an `idempotencyKey`.

1. After `writeBiomePack` has a completed working pack folder, New Idea Save calls `saveExperiment`. Generation is not required first. A later generate failure must leave the Experiment saved.
2. When Seed Sweep starts, `declareSeeds` records the requested seed list so seeds that have not arrived stay missing.
3. When a generate or sweep seed finishes, this app writes a volume file with `chunk-sampler` `writeVolumeFile`, then `saveBlockVolume` with that path. The store copies the bytes.
4. When a seed fails, `saveSeedFailure` names pack snapshot, seed, and region. Other seeds keep saving.
5. When the founder records which seed looked right, `updateNotes` replaces notes.
6. Experiments uses `listExperiments` and `getExperiment`. Preview reopen uses `getBlockVolume`.
7. `watchExperiments` updates the saved list as writes become durable.

This app may overlap saves while a sweep is still finishing, and may start a second Generate while a save is queued. The founder is never told “wait until the other screen finishes, then click again.” This store serializes durable writes for one store path. This app will still keep its own save queue so founder clicks are accepted even while a store call is in flight; it will **not** serialize store writes itself as a contract requirement.

### Requested library surface

Every mutating or long-running call should return a structured result. Failures need `class: "permanent" | "transient"`, a stable `code`, and the store path, experiment id, record kind, seed, and time range when those exist.

Minecraft seeds are 64-bit. This app will pass `seed` as a decimal string, and a sweep seed list as decimal strings, so values above `Number.MAX_SAFE_INTEGER` survive a JavaScript process. Please accept that form on `declareSeeds`, `saveBlockVolume`, `saveSeedFailure`, events, seed tables, and `getBlockVolume`.

#### `saveExperiment`

Preferred input:

```text
saveExperiment({
  storePath,
  idea,                    // Biome Idea text; required, non-empty
  packSnapshotFolder,      // completed working pack folder this app already wrote
  notes,                   // optional; may include guess notes the caller chose to keep
  idempotencyKey,
  minecraftVersion,        // requested extra field; the release the pack was written for
  biomeName                // optional; custom or base biome this idea is about
})
```

Preferred durable output, returned only after the save is kept:

```text
{
  experimentId,
  sequenceNumber,
  savedPackFiles,          // relative paths copied into the store
  packSnapshotPath,        // store-owned folder Minecraft Lab and this app can reopen
  createdAt,
  updatedAt
}
```

The UI shows “saved” and the Experiment id only after this result. Accept-but-not-yet-durable is shown as saving, not as saved.

Requested snapshot behavior:

- Copy the completed pack into the store so later edits to `packSnapshotFolder` cannot change the saved Experiment.
- Return `packSnapshotPath` as a Minecraft data-pack directory this app can pass to `chunk-sampler` and `worldgen-files` after reopen, and that Minecraft Lab can pass to `minecraft-session`.
- A missing folder, unreadable folder, or incomplete pack write is a named permanent or in-progress failure. Do not mark a silent partial experiment as saved.
- A complete but unloadable pack may still be saved if the files are complete. Keep `loadable: false` and named missing references on the experiment if the producer records them, so reopen can show the failed guess. This app will not ask the store to invent a different pack.
- Retrying the same `idempotencyKey` returns the original `experimentId` and does not create a second experiment.
- The same key with a different idea or pack folder is a named permanent conflict, not a silent overwrite.

**Pack snapshots stay immutable after save.** A changed idea or a rewritten working pack is a new `saveExperiment` with a new idempotency key, not an in-place rewrite of the saved snapshot. Notes may change through `updateNotes`. This matches the app rule that the AI helper never silently replaces a saved pack.

If `minecraftVersion` and `biomeName` cannot be added in the first implementation, `getExperiment` must still return enough pack identity for reopen: snapshot path, file list, and whatever version or biome names the store inventoried.

#### `declareSeeds`

```text
declareSeeds({ storePath, experimentId, seedList, idempotencyKey })
```

Returns `{ seedTable, sequenceNumber }` after the declaration is durable. `seedList` is decimal-string seeds in sweep order. After this call, every declared seed is `missing` until a volume or failure arrives.

This app will call `declareSeeds` when Sweep starts, before or as generation runs. Preferred policy if a later sweep names a different list: keep every previously saved volume and failure, add newly declared seeds as missing, and leave undeclared leftover seeds visible rather than deleting them. Please document that policy. Do not drop a saved volume because a new sweep list omitted that seed.

An unknown `experimentId` is permanent and named.

#### `saveBlockVolume`

```text
saveBlockVolume({
  storePath,
  experimentId,
  seed,                    // decimal string
  volumeRecord,
  idempotencyKey
})
```

Preferred `volumeRecord`:

```text
{
  region: { originX, originY, originZ, sizeX, sizeY, sizeZ },
  generationDepth,         // first version: "blocks"
  volumeFilePath,          // preferred; file this app wrote with chunk-sampler writeVolumeFile
  volumeBytes,             // acceptable alternative if the file is not used
  blockCounts,
  generationTimeMs,
  minecraftVersion,
  packSnapshotPath,        // store snapshot or working folder identity at generate time
  sequenceNumber           // sweep sequence, when this seed belonged to a declared sweep
}
```

Preferred output after durable: `{ volumeId, sequenceNumber }`.

Please publish the volume-file format this store will copy (extension, version field, identity fields) so `chunk-sampler` files save and `getBlockVolume` reloads without regenerating. Round-trip must preserve block ids.

A save during a sweep is queued by the store until kept. This app shows that seed as saving until then. A missing experiment id, unknown seed against a declared table, or unreadable volume file is permanent and named. Other seeds stay saved.

Idempotent retry with the same key returns the original `volumeId`. Saving the same seed again with a **new** key: preferred first-version policy is keep the previous volume and return a named conflict, unless Phase 05 documents an explicit replace that still keeps the old bytes until the new record is durable. Silent overwrite is not acceptable.

#### `saveSeedFailure`

```text
saveSeedFailure({
  storePath,
  experimentId,
  seed,
  reason,                  // names pack snapshot, seed, and region
  idempotencyKey
})
```

Returns `{ sequenceNumber, seedRow }` after durable. The seed row is `failed` with that reason. Other seeds stay unchanged. A later successful `saveBlockVolume` for a previously failed seed: preferred first-version policy is refuse with a named conflict so a failure record is not silently replaced; the founder can start a new sweep or a new experiment. If Phase 05 allows a replacement, the previous failure must remain in write history.

#### `updateNotes`

```text
updateNotes({ storePath, experimentId, notes, idempotencyKey })
```

Replaces experiment notes, including preview notes such as “seed 42 looks closest; valleys still too wide.” Returns `{ sequenceNumber, notes }` after durable. Unknown experiment id is permanent.

This app will not use `updateNotes` to change the Biome Idea or the pack snapshot.

#### Reads this app needs

`listExperiments({ storePath, filter })`

- `filter` is an idea-text substring; empty lists all.
- Rows: `{ experimentId, idea, savedAt, seedStatusSummary }` where `seedStatusSummary` is plain language such as `"6 of 8 seeds finished"` or `"no seeds declared"`.
- Newest first.
- Empty list is a valid result, not a failure.
- Unreadable store path is a named failure. The Experiments screen stays usable enough to show that path.

`getExperiment({ storePath, experimentId })`

Returns the full record this app will reopen:

- `experimentId`, `idea`, `notes`, `createdAt`, `updatedAt`, `lastSequenceNumber`
- `minecraftVersion` and `biomeName` when stored
- `packSnapshotPath` plus `savedPackFiles` with optional role hints
- `loadable` and `missingReferences` when the store recorded them
- seed table rows: `{ seed, sequenceNumber?, status: "finished" | "failed" | "missing", volumeId?, failureReason? }`
- session history pointers Minecraft Lab may have written: `{ pointerId, seed, packSnapshotId, worldPath, clientOrServer, startedAt, stoppedAt, outcome }`
- a declared seed with no volume and no failure remains `missing`

Unknown id is permanent `experiment-not-found` naming store path and id. This app will not invent a pack or a seed table for a missing id.

`getPackSnapshotFile({ storePath, experimentId, fileName })`

Returns `{ fileName, roleHint?, contents }` for one **copied** snapshot file. Relative path uses `/` and stays inside the snapshot. This app uses it on the Experiments file list and when a founder opens one saved file. Re-reading the original working folder is not the contract.

`getBlockVolume({ storePath, volumeId })`

Returns `{ experimentId, seed, region, generationDepth, blockCounts, generationTimeMs, volumeLocation }` where `volumeLocation` is a store-owned file path this app can pass to `chunk-sampler` `readVolumeFile` or read as bytes. Reopen and agent tests depend on this. Missing volume is permanent and names `volumeId`.

`listWriteHistory({ storePath, experimentId? })`

Returns write-log entries `{ sequenceNumber, time, operation, experimentId, outcome }`. A gap is returned as a gap, not skipped. Setup / diagnostics uses this. It is secondary.

#### `watchExperiments`

```text
watchExperiments({ storePath, subscription, lastSeenSequenceNumber? })
```

This app will subscribe for the life of the app process, keep the last seen sequence number, and reconnect with that number. Please replay missed events from the durable write log. A gap must name the missing sequence range. This app will show the gap and will not invent missing records.

Events are at-least-once. This app treats sequence number plus experiment id (and seed or volume id when present) as the idempotent key.

| Event | App use | Payload this app needs |
| --- | --- | --- |
| `experiment-saved` | Experiments list gains the new row; New Idea can show the durable id | `storePath`, `experimentId`, `idea`, `sequenceNumber` |
| `experiment-updated` | Open record reloads notes or other durable fields | `storePath`, `experimentId`, `sequenceNumber` |
| `seeds-declared` | Seed Sweep and Experiments seed table show the declared list as missing | `storePath`, `experimentId`, `seedList`, `sequenceNumber` |
| `volume-saved` | Seed row becomes finished; Preview may mark the volume saved | `storePath`, `experimentId`, `seed`, `volumeId`, `sequenceNumber` |
| `seed-failed` | Seed row shows the named failure | `storePath`, `experimentId`, `seed`, `reason`, `sequenceNumber` |
| `notes-updated` | Experiments record shows the new notes | `storePath`, `experimentId`, `sequenceNumber` |
| `session-pointer-saved` | Experiments record lists the pointer Minecraft Lab wrote | `storePath`, `experimentId`, `pointerId`, `sequenceNumber` |

Please document the first sequence number in a store (`0` or `1`). Sequence numbers increase by one per durable write for that store path.

State snapshot this app wants after reconnect or process start: `listExperiments` plus `getExperiment` for the open id, plus event replay from `lastSeenSequenceNumber`. If that is the recovery path, say so. A dedicated store snapshot is welcome if cheaper. After a crash, this app reopens from the store, not from in-memory drafts.

This app will forward `experiment-saved` and `experiment-updated` on its founder-visible event feed. Seed and notes events update Seed Sweep and Experiments even when the founder is on another screen.

### Data models this app will show

Experiment list row: idea text, save time, seed-status summary.

Open experiment: Biome Idea, pack snapshot file list, notes, Seed Table, session history pointers.

Seed Table statuses: queued/running are **app** generation states. After the store is involved, durable statuses are finished, failed, or missing. A save still in the store queue is shown as saving, not finished.

The Experiments list never shows fixture Experiments mixed with real ones.

### Timing expectations

The founder’s loop is idea → generated land → change the guess → look again → save. This app needs:

- Durable completion of `saveExperiment` before the UI shows the Experiment id.
- Immediate queueing of a save issued during a sweep, without rejecting the founder click.
- `volume-saved` / `seed-failed` soon enough that Seed Sweep can mark a seed saved without polling guesses. A slow disk is shown as saving.
- Reads of `listExperiments` and `getExperiment` that are not blocked by compaction.
- No requirement that this app wait for Minecraft Lab.

This app will not hard-code a millisecond SLA. Please document expected save time for a typical small pack snapshot and one default-region volume on a development machine so the UI can say “still saving” honestly.

### Error, retry, undo, and what this app will show

Permanent failures this app must be able to name on screen:

- `store-path-unreadable`, `store-path-missing`
- `experiment-not-found`
- `pack-snapshot-missing`, `pack-snapshot-unreadable`, `pack-snapshot-incomplete`
- `volume-file-unreadable`, `volume-not-found`
- `seed-not-declared` if the store requires declaration before a volume save
- `idempotency-conflict`
- `pack-file-not-found`

Transient failures: busy disk, temporary lock, interrupted copy. The store holds the accepted save and retries with backoff bounded by time. After the time budget, return the last transient reason and keep the write-log record readable. This app will **not** “retry once then move on.” If this app’s process dies after the store accepted a save, restart recovery belongs to the store: finish the held save or report a permanent error naming the experiment and record.

Permanent loss is loud: name store path, experiment id, record kind (experiment, pack snapshot, volume, seed, note), and the time range of the failed write.

There is no undo of a durable save in this first request. The closest required behavior:

- Unsaved working packs and generated volumes stay in the app until Save.
- A failed save leaves the previous saved Experiment intact.
- Changing an idea after save creates a new Experiment; it does not rewrite the old snapshot.
- Notes can be replaced through `updateNotes`.

Cancel of a Seed Sweep is an app / `chunk-sampler` action. Already accepted store writes still finish. Seeds that never arrived stay missing. Cancelled remaining generation is labeled cancelled in the app; the store still shows those declared seeds as missing unless a volume or failure was saved.

This app will not mark an Experiment or volume saved before the store keeps it, will not omit a missing seed from the Seed Table, and will not substitute another pack when an id is missing.

### Customer-first rules this customer will hold the producer to

- An accepted save is kept or retried until it is on disk.
- Callers may overlap writes. This store serializes them. “Callers must serialize” is a provider bug.
- Background compaction, retention, indexing, and logging yield to saves and reads. They never reject a customer request or discard a record.
- Transient retries are bounded by time, not by a count of one.
- Backpressure is wait, not drop.
- Sequence numbers and gaps stay visible on `watchExperiments` and `listWriteHistory`.
- Retrying the same idempotency key returns the original record.
- A declared seed with no volume and no failure remains missing.
- Permanent failure names what failed. Nothing is lost silently.

### Telemetry this app will show on Setup / diagnostics

Behind the secondary details control:

- which store call ran, with store path, experiment id, seed, and record kind
- save queue depth
- retry count and backoff for transient store failures
- save duration and bytes copied for pack snapshot or volume
- event sequence numbers and any reported gap
- write-history sequence numbers from `listWriteHistory`

Telemetry is for understanding a failure. It is not a substitute for the named Experiment id, pack, seed, and region in the founder-facing failure.

### Testing hooks that will make this app’s implementation easier

Please provide, as part of the package rather than as private demo fixtures:

1. A documented way to open a real store on a caller-chosen temporary path, so this app’s tests do not write the founder’s default store.
2. A documented complete fixture pack folder this store can snapshot, with no Minecraft jars or vanilla dumps.
3. A documented fixture volume file matching the published volume format, so `saveBlockVolume` and `getBlockVolume` round-trip in automated tests.
4. Stable failure `code` strings listed in the package README.
5. Headless callable operations: save, declare seeds, save volume, save seed failure, update notes, list, get, get pack file, get volume, list write history, and watch — with no Isolation Demo and no browser.
6. Event sequence numbers, reconnect replay, and gap reporting exercisable from this app’s process.
7. Idempotent retry of the same key exercisable without the Isolation Demo UI.

Isolated fakes are not enough to prove saves survive retries, overlapping writes, and restarts. This app’s later integration tests will call the real library. Please keep the public operations sufficient for:

- save an experiment, kill the app process, reopen, `getExperiment` returns the same idea, notes, and pack files
- declare eight seeds, save six volumes and one failure, `getExperiment` shows six finished, one failed, one missing
- two overlapping saves of different experiments both appear
- editing the original working pack folder after save does not change `getPackSnapshotFile`
- a soak where compaction or indexing runs while this app saves and reads

Cross-package validation across real package boundaries belongs in a later cross-package spec. Please still make the store callable from this app without launching Minecraft.

### What this customer will not ask this store to do

- Draw orbit, zoom, Slice Y, the seed filmstrip, or PNG export.
- Author or explain a Biome Pack, or generate blocks.
- Start Minecraft, open spectator, or own world saves.
- Write session history pointers. Minecraft Lab writes those. This app only reads them on `getExperiment`.
- Redistribute game files.
- Act as the Isolation Demo customer; that request lives in `customers/00-isolation-demo.md`.
- Keep camera pose, draft idea text, or unsaved PNG files.

### Preferred contract summary for Phase 05

Accept Fast Preview Lab as an in-process library customer whose Experiments authority is this store. Keep the producer’s accept-and-keep writes, single-writer queue, idempotency keys, sequence numbers, missing-seed visibility, and `watchExperiments` events. Confirm these points in the producer response so Phase 06 of this app can import one stable surface:

1. `saveExperiment` returns `packSnapshotPath` plus the saved file list only after the snapshot is durable, and pack snapshots stay immutable after save.
2. `getExperiment` returns the seed table, volume ids, notes, snapshot path, and session pointers Minecraft Lab may have written.
3. `saveBlockVolume` accepts a volume file path and a documented volume format, and `getBlockVolume` returns a store-owned location this app can reopen without regenerating.
4. Seeds are 64-bit-safe decimal strings on every write, read, and event.
5. `declareSeeds` runs before or as a sweep saves, and a later sweep does not delete previously saved volumes.
6. Overlapping saves during a sweep are queued, not rejected.
7. The same store path is readable by Minecraft Lab, which receives only an Experiment id from this app.

## 3. Producer response

TODO: Phase 05 fills this section.
