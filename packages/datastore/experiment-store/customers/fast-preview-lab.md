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

This store accepts Fast Preview Lab as an in-process library customer. Fast Preview Lab’s server process and agent CLI import this package’s public operations and call them with a shared `storePath`. This store is the authority for saved Experiments. Fast Preview Lab owns no durable production experiment list.

Phase 06 implements this response. Function names below are the contract Phase 06 of Fast Preview Lab can import. Implementation of this store stays `Spec Status: unresolved` until the library, Isolation Demo, and validation succeed.

### How this customer will consume the store

**Accepted:** import the Node library in-process; use it as the durable data source and event feed; recover with `listExperiments` and `getExperiment` after a missed event or process restart; hand Minecraft Lab only an Experiment id.

**Rejected:**

- Embedding the Isolation Demo inspector as the Experiments screen.
- A separately launched HTTP store process as the first-slice contract. A later facade, if any, must wrap these same library operations.
- An app-owned JSON experiment list with this store as a backup.
- Watch-only consumption with no list or get recovery.
- Asking this store to call `writeBiomePack` or `generateBlockVolume`.
- Side-channeling the working pack folder to Minecraft Lab.

Default production `storePath`: `<repository-root>/.local/experiment-store`. Fast Preview Lab and Minecraft Lab both open that path unless Setup names another real store. The Isolation Demo sandbox path is `<repository-root>/.local/experiment-store-sandbox` and never appears as the production default. Tests open a caller-chosen temporary `storePath`. Fixture or sandbox rows never mix unlabeled into a production path.

Language-level surface: Node library. Every function takes one options object and returns a Promise of a result object. Success is `{ ok: true, ... }`. Failure is `{ ok: false, failure }` with `class: "permanent" | "transient"`, a stable `code`, `message`, and `storePath` plus experiment id, record kind, seed, volume id, or time range when those exist. Thrown exceptions are not the contract.

Every mutating call waits until the write is durable, then returns ids and `sequenceNumber`. While the Promise is pending, the UI shows saving. Accept-but-not-yet-durable is never shown as saved. If the caller process dies after accept, store restart finishes the held save or reports a named permanent error.

### Seeds, sequence numbers, and latest

Minecraft seeds are stored, compared, and returned as decimal strings on every write, read, seed table, and event. A decimal string that fits a 64-bit signed Minecraft seed is accepted. The first durable sequence number in a store is `1`. An empty store has `lastSequenceNumber` `0`. Sequence numbers increase by one per durable write for that store path.

`listExperiments` with an empty filter returns newest durable `updatedAt` first, then `savedAt`. “Latest saved Experiment” is row 0. There is no separate `getLatestExperiment` call in the first implementation.

### Seven confirmation points Fast Preview Lab asked Phase 05 to settle

1. **`saveExperiment` returns `packSnapshotPath` plus the saved file list only after the snapshot is durable. Pack snapshots stay immutable after save.** Accepted. The store copies the completed pack into `{storePath}/experiments/{experimentId}/pack/`, which is a Minecraft data-pack directory (`pack.mcmeta` plus `data/<namespace>/...`). Later edits to `packSnapshotFolder` cannot change the saved Experiment. A changed idea or rewritten working pack is a new `saveExperiment` with a new idempotency key. Notes change only through `updateNotes`.
2. **`getExperiment` returns the seed table, volume ids, notes, snapshot path, and session pointers Minecraft Lab may have written.** Accepted. Declared seeds with no volume and no failure remain `missing`. Session pointers are listed oldest first, in durable write order.
3. **`saveBlockVolume` accepts a volume file path and a documented volume format, and `getBlockVolume` returns a store-owned location this app can reopen without regenerating.** Accepted. Preferred input is `volumeFilePath`. `volumeBytes` is accepted as the alternative. The store reads and summarizes through `chunk-sampler` `readVolumeFile` and `summarizeBlockVolume`, copies the verified bytes to `{storePath}/experiments/{experimentId}/volumes/{volumeId}`, and returns that path as `volumeLocation`. The copied file remains a legal `readVolumeFile` input after the original working path is gone. This store does not re-parse the volume grid with a private reader and does not regenerate blocks.
4. **Seeds are 64-bit-safe decimal strings on every write, read, and event.** Accepted.
5. **`declareSeeds` runs before or as a sweep saves, and a later sweep does not delete previously saved volumes.** Accepted. A later declaration keeps every previously saved volume and failure, adds newly declared seeds as missing, and leaves undeclared leftover seeds visible. `saveBlockVolume` for a seed that was not declared is accepted and adds that seed as finished, so Preview can save one generated seed without a sweep declaration.
6. **Overlapping saves during a sweep are queued, not rejected.** Accepted. This store serializes durable writes for one store path. Callers may overlap writes. “Callers must serialize” is not a contract.
7. **The same store path is readable by Minecraft Lab, which receives only an Experiment id from this app.** Accepted.

### Accepted write contracts

#### `saveExperiment`

Accepted input fields: `storePath`, `idea` (required, non-empty), `packSnapshotFolder`, `notes`, `idempotencyKey`, `minecraftVersion`, optional `biomeName`. If `minecraftVersion` is omitted, the store records the version from the local vanilla cache metadata when present; otherwise it records `current-targeted-release` and says so in telemetry.

Durable output:

```text
{
  ok: true,
  experimentId,
  sequenceNumber,
  savedPackFiles,
  packSnapshotPath,
  packSnapshotId,
  createdAt,
  updatedAt,
  loadable,
  missingReferences
}
```

`savedPackFiles` is the relative path list. Snapshot behavior:

- Inventory the completed pack through `worldgen-files`, then copy the listed files. Blind recursive copy is rejected because temp files and incomplete writes must not become durable experiments.
- Missing folder, unreadable folder, missing `pack.mcmeta`, no biome files, or a path that escapes the pack are permanent and named. No experiment row appears.
- `write-incomplete` is transient: the store holds the save and retries inventory until the folder is complete, or reports a named failure if it never completes. A silent partial experiment is never marked saved.
- A complete but unloadable pack is saved with `loadable: false` and named `missingReferences`. This store does not invent a different pack.
- If loadability cannot be decided because the vanilla cache is missing, the complete files are still copied and `loadable` is `"unchecked"` with a named reason.
- Retrying the same `idempotencyKey` with the same idea and pack folder returns the original `experimentId`.
- The same key with a different idea or pack folder is permanent `idempotency-conflict`.

This store will import `worldgen-files` on the save path for inventory, roles, `loadable`, and `missingReferences`. It will not call `writeBiomePack`, `readVanillaBiome`, or author pack files.

#### `declareSeeds`

Accepted. `seedList` is decimal-string seeds in sweep order. Returns `{ ok: true, seedTable, sequenceNumber }` after durable. Unknown `experimentId` is permanent `experiment-not-found`.

#### `saveBlockVolume`

Accepted input includes decimal-string `seed` and a `volumeRecord` with `region`, `generationDepth`, `volumeFilePath` or `volumeBytes`, `blockCounts`, `generationTimeMs`, `minecraftVersion`, `packSnapshotPath`, and optional sampler `sequenceNumber`.

Durable output: `{ ok: true, volumeId, sequenceNumber }`.

- Seed inside the file must match the `seed` argument. Mismatch is permanent `seed-mismatch` and names both seeds.
- Missing experiment id is permanent `experiment-not-found`.
- Unreadable volume file is permanent `volume-file-unreadable`. Invalid or truncated volume, unknown format, or a scratch world folder is permanent `invalid-volume`. The seed is not marked finished.
- Saving the same seed again with a new idempotency key keeps the previous volume and returns permanent `seed-volume-conflict`. Silent overwrite is rejected. An explicit replace that keeps old bytes is deferred past the first implementation.
- A previously failed seed later given a successful volume is refused with permanent `seed-failure-conflict`. The failure remains in write history. The founder can start a new sweep declaration only in the sense of adding seeds; replacing a failed seed is not first-slice behavior.
- Idempotent retry with the same key returns the original `volumeId`.

This store will import `chunk-sampler` to read and summarize caller-supplied volume files. It will not call `generateBlockVolume`, `sweepSeeds`, or `generationEvents` to decide that a save happened.

#### `saveSeedFailure`

Accepted. Returns `{ ok: true, sequenceNumber, seedRow }` after durable. The seed row is `failed` with the named reason. Other seeds stay unchanged. Unknown experiment id is permanent.

#### `updateNotes`

Accepted. Replaces experiment notes. Returns `{ ok: true, sequenceNumber, notes }` after durable. It does not change the Biome Idea or the pack snapshot. Unknown experiment id is permanent. Retrying the same key returns the original saved notes.

### Accepted reads, events, and diagnostics

`listExperiments({ storePath, filter })` returns rows `{ experimentId, idea, savedAt, updatedAt, seedStatusSummary, lastSequenceNumber }`. Empty list is success. Unreadable store is a named failure, not a fake empty list.

`getExperiment` returns the full record Fast Preview Lab named, including `minecraftVersion`, `biomeName` when stored, `packSnapshotPath`, `packSnapshotId`, `savedPackFiles`, `packFiles` with optional role hints, `loadable`, `missingReferences`, seed table rows, session pointers, and `lastSequenceNumber`. Unknown id is permanent `experiment-not-found`. Corrupt or incomplete snapshot is permanent `experiment-corrupt` or `pack-snapshot-missing`.

`getPackSnapshotFile` returns `{ fileName, relativePath, roleHint?, contents, encoding }` for one copied snapshot file. Relative path uses `/` and stays inside the snapshot. Missing file is permanent `pack-file-not-found`. A path that escapes the snapshot is permanent `path-outside-snapshot`.

`getBlockVolume` returns `{ experimentId, seed, region, generationDepth, blockCounts, generationTimeMs, volumeLocation, minecraftVersion, formatVersion, contentHash }` where `volumeLocation` is the store-owned file path. Missing volume is permanent `volume-not-found`.

`listWriteHistory` returns `{ sequenceNumber, time, operation, experimentId, outcome }` and returns a gap as a gap.

`watchExperiments` is accepted as requested. First subscribe with no last-seen sequence delivers events for writes that become durable after the subscription starts and returns the current last sequence number so the caller can recover older state with list and get. Reconnect with `lastSeenSequenceNumber` replays durable events after that number, or reports a named gap. Events fire after the write is durable. Delivery is at least once. The idempotent key is sequence number plus experiment id, and seed or volume id or pointer id when present.

Event payloads include at least:

| Event | Payload |
| --- | --- |
| `experiment-saved` | `storePath`, `experimentId`, `idea`, `sequenceNumber`, `time` |
| `experiment-updated` | `storePath`, `experimentId`, `sequenceNumber`, `time` |
| `seeds-declared` | `storePath`, `experimentId`, `seedList`, `sequenceNumber`, `time` |
| `volume-saved` | `storePath`, `experimentId`, `seed`, `volumeId`, `sequenceNumber`, `time` |
| `seed-failed` | `storePath`, `experimentId`, `seed`, `reason`, `sequenceNumber`, `time` |
| `notes-updated` | `storePath`, `experimentId`, `sequenceNumber`, `time` |
| `session-pointer-saved` | `storePath`, `experimentId`, `pointerId`, `sequenceNumber`, `time` |

Recovery path after reconnect or process start: `listExperiments`, plus `getExperiment` for the open id, plus event replay from `lastSeenSequenceNumber`. A dedicated store snapshot is not required for the first implementation.

`getStoreDiagnostics(storePath)` is accepted as a public read-only snapshot: store path, last sequence number, write-queue depth, last retry and backoff, last transient error, compaction or index state, last idempotency key, and whether background work waited for customer work.

### Timing this producer documents

On a development-machine local disk, a typical small pack snapshot and one default-region volume are expected to become durable in under two seconds after accept. A slow disk stays visible as saving. This producer does not publish a hard millisecond SLA.

Transient retries visible to the caller use backoff bounded by 30 seconds. After that budget the call may return the last transient reason with `stillHeld: true`. The accepted write stays held and continues retrying until it is durable or a permanent error names what failed. The caller is not told the record was dropped. Compaction never turns a read or save into a rejected request.

### Error codes Fast Preview Lab can show

Permanent:

- `store-path-missing`, `store-path-unreadable` (`store-unreadable` is accepted as the same failure)
- `experiment-not-found`, `experiment-corrupt`
- `pack-snapshot-missing`, `pack-snapshot-unreadable`, `pack-snapshot-incomplete`
- `volume-file-unreadable`, `invalid-volume`, `volume-not-found`, `seed-mismatch`
- `pack-file-not-found`, `path-outside-snapshot`
- `idempotency-conflict`, `seed-volume-conflict`, `seed-failure-conflict`
- `invalid-input` for an empty idea or a malformed seed string

`seed-not-declared` is not used. An undeclared seed may be saved.

Transient:

- `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, `store-restarting`

Permanent loss names store path, experiment id, record kind, and the time range of the failed write.

### Customer-first rules this producer keeps

An accepted save is kept or retried until it is on disk. Callers may overlap writes. Background compaction, retention, indexing, and logging yield to saves and reads. Transient retries are bounded by time. Backpressure is wait. Sequence numbers and gaps stay visible. Retrying the same idempotency key returns the original record. A declared seed with no volume and no failure remains missing. Permanent failure names what failed.

There is no undo of a durable save. A failed save leaves the previous saved Experiment intact. Changing an idea after save creates a new Experiment. Sweep cancel is an app and `chunk-sampler` action; already accepted store writes still finish, and declared seeds that never arrived stay missing. This first implementation keeps seed states finished, failed, and missing. A cancelled-seed state is deferred.

### Testing hooks this store will provide

1. Any caller-chosen temporary `storePath`.
2. A documented complete fixture pack folder under this package, with no Minecraft jars or vanilla dumps.
3. A documented fixture volume file matching the format `chunk-sampler` publishes, so save and get round-trip in automated tests. Until that format is published, Phase 06 uses the fixture path `chunk-sampler` names.
4. Stable failure `code` strings listed in this package README.
5. Headless callable operations with no Isolation Demo and no browser.
6. Event sequence numbers, reconnect replay, and gap reporting exercisable from the app process.
7. Idempotent retry of the same key exercisable without the Isolation Demo UI.
8. Test helpers, planning names: `openTempStore()`, `enableStoreFaults(storePath, faults)`, `crashStoreAfterAccept(storePath)`. Faults include delay a save, crash after accept, drop a watch subscriber, return a sequence gap, make the store path unreadable, and compact or index during save or read.
9. Validation command planning name: `make -C packages/datastore/experiment-store test`.

Cross-package tests call the real library. The store is not faked in the save-and-reopen proofs Fast Preview Lab listed.

### Requests this store will not take

Drawing, PNG export, pack authoring, block generation, starting Minecraft, writing session pointers for Fast Preview Lab, redistributing game files, keeping camera pose or unsaved PNG files, and acting as the Isolation Demo customer.

### Tradeoffs

- Inventory-plus-copy and volume read-plus-copy are slower than blind byte copy. A durable experiment with the wrong pack file set, the wrong seed, or a partial volume is not acceptable.
- Refusing a second volume or a replacement of a failed seed keeps history honest. The founder starts a new experiment when the idea or the sample must change.
- Mutating calls wait until durable rather than returning a held handle. Fast Preview Lab can show saving while the Promise is pending, which matches “show saved only after the store keeps it.”
- `saveBlockVolume` does not require prior `declareSeeds`, because Preview saves one seed. Sweep still declares first so missing seeds stay visible.

### Open questions

- Exact `worldgen-files` inventory function name, waiting on that package’s Phase 05 response. Required outputs remain the copy list, roles, `loadable`, `missingReferences`, and `write-incomplete`.
- Exact `chunk-sampler` volume-file extension, `formatVersion`, hash algorithm, whether `packContentHash` is present, and fixture path, waiting on that package’s Phase 05 response. This store will persist whatever identity fields that format carries, including `packContentHash` when present, and will not invent a pack fingerprint from the volume grid.

These neighboring freezes are expected before this store’s Phase 06, because implementation order builds `worldgen-files` and `chunk-sampler` first.
