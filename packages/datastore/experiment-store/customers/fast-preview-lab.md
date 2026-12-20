# Customer: fast-preview-lab

Placeholder customer document. `fast-preview-lab` consumes `packages/datastore/experiment-store`.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

Written from `apps/fast-preview-lab`. Phase 03 left the producer-understanding section above as a placeholder, and the Fast Preview Lab and experiment-store specs are still Phase 02 stubs. This request is the lab's own contract ask, grounded in `docs/FOUNDER-vision.md`, selected Alternative B in `docs/SLICE-UP-plan.md`, the stub interfaces, and the customer-first durability rules.

### Who this customer is

Fast Preview Lab is the founder's everyday workbench. It lists vanilla biomes as whole places, turns a Biome Idea into a Biome Pack, generates Block Volumes without the Minecraft client, draws those blocks, sweeps seeds, and saves the work. The founder and an AI helper both use this loop. Minecraft Lab is the later truth check: it opens the same saved experiment by id. Fast Preview Lab owns screens, preview drawing, and the AI-assisted idea loop. Durable experiments live in this store.

The lab is also an unattended agent customer. An agent must be able to save, read, list, and watch experiments with the same public operations a person uses through the screens. Store records are already inspectable without a browser; the lab will not require the store Isolation Demo or a web page in order to persist a guess.

### How the lab will consume this store

**Preferred integration: import `packages/datastore/experiment-store` as an in-process library** on the lab's local backend. The lab passes a `storePath`, calls read/write functions, and subscribes to store events. The store owns file layout, locking, the write queue, retries, compaction, and crash recovery.

The lab will **not** embed the store Isolation Demo as a UI brick. The Experiments screen is a lab screen that reads this store. Preview drawing stays inside Fast Preview Lab.

The lab will **not** treat generated files on a temporary pack folder as the long-term record. After `worldgen-files` writes a pack and `chunk-sampler` emits a Block Volume, the lab asks this store to keep a durable copy.

**Tradeoff — local HTTP service.** A small store daemon would let Fast Preview Lab and Minecraft Lab share one writer process. That adds a second launch path for a local workshop. The lab prefers a library **if** two processes can open the same `storePath` at once and the store itself serializes writers. If the producer cannot make a multi-process library safe, a local service is the acceptable alternative. Callers must never be told to "take turns" with Minecraft Lab.

**Tradeoff — path-only snapshots.** Saving a pack folder path is cheaper, but the working folder can move or be overwritten on the next guess. The lab needs the store to copy pack files and volume bytes into store-owned storage.

### Where the store is used on each lab screen

| Lab screen | Store use | Data mode |
| --- | --- | --- |
| Vanilla Biomes | No required write. Optional later: remember the last opened biome name. First version can skip this. | Real vanilla files, read-only, from `worldgen-files`. |
| New Idea | After a pack guess, `saveExperiment` keeps the idea, Minecraft version, base biome, guess notes, and a full pack snapshot. The screen stays on "saving" until the store reports the write kept or a permanent failure. | Generated pack, then durable experiment write. |
| Preview | After `generateBlockVolume`, `saveBlockVolume` keeps seed, region, generation depth, status, and volume bytes. Drawing uses the in-memory volume; the store is durability and later reopen. | Generated volume, then durable write. |
| Seed Sweep | Start a sweep record, then save every seed result as it finishes or fails. A missing seed stays missing. The lab flips through saved volumes without regenerating when the bytes are present. | Generated sweep, durable per seed. |
| Experiments | `listExperiments` and `getExperiment` reopen idea, pack snapshot, notes, seed table, and volumes. Filter by idea text. | Real store reads. |
| Setup / diagnostics | Store path, pending writes, last sequence number, sequence gaps, and permanent write failures. | Real store status. |
| Open in Minecraft Lab | Hand off `experimentId` only. Minecraft Lab reads this same store. If the id is missing, Minecraft Lab reports that; the lab must have saved first. | Durable experiment id. |

Vanilla Biomes does not write experiments. New Idea is the first durable write of an invention. Preview and Seed Sweep attach samples to that experiment. Experiments is how the founder returns to a saved idea.

### End-to-end save sequence the lab will run

Idea: "hills a bit steeper and closer than vanilla hills, grass on top." Seed `42`. Region: a small box around spawn. Minecraft version: the targeted release.

1. Lab calls `worldgen-files.writeBiomePack`. Output: pack files and guess notes.
2. Lab calls `saveExperiment` with a caller-chosen `saveKey`, the idea, version, base biome, guess notes, notes, and the pack snapshot. The store copies the pack files. The call is accepted immediately and completes when the experiment is durable, returning `experimentId` and `sequence`.
3. If step 2 hits a transient error, the lab keeps the on-screen pack and the store keeps retrying. The lab does not drop the idea.
4. Lab calls `chunk-sampler.generateBlockVolume` for seed `42`.
5. Lab draws the volume, then `saveBlockVolume` with the same experiment, seed, region, and volume record. Generation success plus save failure still leaves the experiment saved; the volume save is retried until kept.
6. Lab starts a sweep of about 20 seeds. Each finished or failed seed is saved with its seed id. Sequence gaps and missing seeds stay visible on the Seed Sweep and Experiments screens.
7. Founder adds a preview note such as "seed 42 hills look right."
8. Founder clicks Open in Minecraft Lab with that `experimentId`.

If pack write fails, the lab does not create a half-saved experiment unless the founder explicitly saves a draft idea with no pack. First version request: save after a successful pack write, and also allow `saveExperiment` with idea-only draft status so a typed idea survives a crash before the pack exists.

### Requested operations

Planning names, not frozen syntax. Every call takes `storePath` unless noted. The store returns structured results, not thrown unstructured strings.

#### Store open and status

`openStore(storePath)`  
Creates the store directory if needed, recovers any unfinished writes, and returns `{ storePath, schemaVersion, lastSequence, pendingWriteCount, recoveredWriteCount }`. The lab calls this at startup and from Setup.

`getStoreStatus(storePath)`  
Returns `{ lastSequence, pendingWrites: [{ saveKey, kind, experimentId, seed, acceptedAt }], lastPermanentError, compactionState }`. Background compaction may appear here. It must not block this read.

`closeStore(storePath)`  
Flushes accepted writes. Returns only after pending customer writes are kept or a permanent error is named. Process exit in the lab will call this.

#### Experiments

`saveExperiment(storePath, input) -> { experimentId, sequence, status: "kept" }`

Input:

```text
{
  saveKey,                 // idempotency key chosen by the lab, required
  experimentId,            // omit to create; present to update the same experiment
  minecraftVersion,
  biomeIdea,               // plain-language idea, may be empty on a vanilla study save
  baseBiome,               // optional, e.g. minecraft:windswept_hills
  guessedBiomeName,        // optional pack biome id
  guessNotes,              // plain-language notes from writeBiomePack
  notes,                   // founder notes
  packSnapshot,            // { sourcePackFolder } or { files: [{ relativePath, bytes or utf8 }] }
  draft: boolean           // true if idea is saved before a pack exists
}
```

The store copies pack files into store-owned storage. A later read returns those files even if `sourcePackFolder` is gone. Saving the same `saveKey` twice returns the original `experimentId` and does not create a second experiment.

`updateExperimentNotes(storePath, { saveKey, experimentId, notes })`  
Notes-only update. Same durability as save.

`getExperiment(storePath, experimentId) -> ExperimentRecord`  
Full record, including pack file list, seed table, current volume ids, preview notes, and any session history pointers Minecraft Lab wrote. Missing id is a permanent `notFound` naming the id.

`listExperiments(storePath, filter) -> ExperimentSummary[]`

Filter:

```text
{
  ideaText,                // substring match, empty lists all
  minecraftVersion,        // optional
  updatedAfter,            // optional ISO time
  limit,                   // optional
  cursor                   // optional, for stable pagination
}
```

Each summary: `{ experimentId, biomeIdea, minecraftVersion, updatedAt, lastSequence, seedCounts: { requested, finished, failed, missing }, latestNote }`. Sort newest `updatedAt` first. The Experiments screen must be able to open on this list without loading every volume blob.

`materializePackSnapshot(storePath, experimentId, destFolder)`  
Writes the saved pack files into a caller folder so `chunk-sampler` and Minecraft Lab can use an ordinary pack path. The store remains the authority; `destFolder` is a working copy.

#### Volumes and seed sweeps

`saveBlockVolume(storePath, input) -> { volumeId, sequence, status: "kept" }`

Input:

```text
{
  saveKey,
  experimentId,
  seed,                    // decimal string or integer; store must preserve values beyond 2^53 if seeds are 64-bit
  region: { originX, originY, originZ, sizeX, sizeY, sizeZ },
  generationDepth,         // first version: "blocks"
  minecraftVersion,
  generationStatus: "finished" | "failed",
  volume,                  // present when finished: bytes, file path to copy, or structured block payload
  summary,                 // blockCounts, minY, maxY, generationTimeMs, optional surface height samples
  failure                  // present when failed: { code, message, packFolder or experimentId, seed, region }
}
```

The lab will save **failed** seed results as well as finished volumes, so the seed table can show failed instead of missing. Re-saving the same `saveKey` is idempotent. Regenerating the same seed writes a new `volumeId`; `getExperiment` reports the latest finished volume as current and keeps prior volume ids in write history.

`getBlockVolume(storePath, { experimentId, seed, volumeId optional })`  
Returns the current or named volume record, including bytes or a store-owned file path the lab can read. The Preview and Seed Sweep screens use this to reopen a saved seed without calling `chunk-sampler`. If the volume was never saved, return `notFound` with experiment id and seed, which the lab displays as missing.

`listBlockVolumes(storePath, experimentId)`  
Seed table rows: `{ seed, generationStatus: "finished"|"failed"|"missing"|"saving", volumeId, sequence, failure }`. Missing means the sweep requested the seed and no kept result exists.

`startSeedSweep(storePath, { saveKey, experimentId, seeds[], region, generationDepth }) -> { sweepId, sequence }`  
Records the requested seed list **before** generation starts, so a crash mid-sweep still shows which seeds were requested. Each seed begins as `missing` or `queued`.

`getSeedSweep(storePath, sweepId)`  
Sweep status plus the same seed table.

The lab does not need the store to run generation. `chunk-sampler` generates; the lab saves.

#### Preview notes

`savePreviewNote(storePath, { saveKey, experimentId, seed optional, text })`  
Keeps a founder or agent note on the experiment, optionally tied to one seed. Notes appear on `getExperiment`.

#### Watch, history, snapshots

`watchExperiments(storePath, { afterSequence optional }) -> subscription`

The lab subscribes when Experiments or a sweep is on screen, and whenever an agent loop needs live save confirmation. Events are at-least-once, carry monotonic `sequence` numbers, and include `saveKey` so the lab can ignore duplicates.

`unwatchExperiments(subscription)`

`getWriteHistory(storePath, { experimentId optional, afterSequence optional, limit optional })`  
Durable save order for Setup / diagnostics. A gap in sequence stays visible.

`getStoreSnapshot(storePath)`  
Point-in-time `{ lastSequence, experiments: ExperimentSummary[] }` so the lab can resync after a watch gap without guessing.

### Event names and payloads

| Event | When | Payload the lab needs |
| --- | --- | --- |
| `experiment.accepted` | Save queued | `{ sequence, saveKey, experimentId or null, kind }` |
| `experiment.kept` | Experiment durable | `{ sequence, saveKey, experimentId, updatedAt }` |
| `experiment.updated` | Notes or pack snapshot kept | `{ sequence, saveKey, experimentId, updatedAt }` |
| `sweep.started` | Requested seeds recorded | `{ sequence, saveKey, experimentId, sweepId, seeds }` |
| `volume.kept` | Finished volume durable | `{ sequence, saveKey, experimentId, sweepId, seed, volumeId }` |
| `volume.failed` | Failed generation kept as a seed result | `{ sequence, saveKey, experimentId, seed, failure }` |
| `note.kept` | Preview note durable | `{ sequence, saveKey, experimentId, seed, noteId }` |
| `write.transient` | Retry in progress | `{ saveKey, kind, experimentId, seed, attempt, nextRetryAt, message }` |
| `write.permanent` | Permanent failure | `{ sequence optional, saveKey, kind, experimentId, seed, recordName, message }` |
| `store.sequenceGap` | Watch skipped a sequence | `{ expectedSequence, receivedSequence }` |
| `store.recovered` | Open recovered unfinished writes | `{ recoveredWriteCount, lastSequence }` |

`experiment.saved` / `updated` from the stub remain acceptable aliases if the producer keeps those names, as long as kept vs accepted is distinguishable and sequence numbers are present.

### Experiment record shape the lab will render

```text
ExperimentRecord {
  experimentId,
  schemaVersion,
  createdAt,
  updatedAt,
  lastSequence,
  minecraftVersion,
  biomeIdea,
  baseBiome,
  guessedBiomeName,
  guessNotes,
  notes,
  draft,
  packSnapshot: {
    snapshotId,
    files: [{ relativePath, role optional, byteLength, contentHash }]
  },
  previewNotes: [{ noteId, seed, text, createdAt, sequence }],
  sweeps: [{ sweepId, seeds, region, generationDepth, startedAt }],
  seeds: [{
    seed,
    generationStatus,      // finished | failed | missing | saving
    volumeId,
    region,
    summary,
    failure,
    sequence
  }],
  sessionHistoryPointers: [{ sessionId, seed, worldPath, startedAt, stoppedAt, status }]
}
```

`sessionHistoryPointers` are written by Minecraft Lab. Fast Preview Lab reads them on the Experiments screen so the founder can see that a seed was already flown. The lab will not start sessions and will not write those pointers in the first version.

Pack file `role` may be empty until `worldgen-files.explainBiomePack` has labeled hills, colors, placement, surface, features, or geometry. The lab can fill role on a later `saveExperiment` update.

Volume bytes can be large. List and get-experiment must not require loading every volume payload. `getBlockVolume` loads one volume.

Do not store Minecraft jars, extracted vanilla dumps, or live world process state. Pack snapshots are this project's generated data-pack files.

### Timing and UI expectations

- Accepting a save should be fast enough that the New Idea and Preview screens can show "saving" immediately.
- The durable `kept` result is what lets the lab add a row to Experiments or mark a seed finished. The lab will not treat "accepted" as saved.
- Target for a typical experiment save (idea + pack snapshot, no volume): kept within a few seconds on a local disk under normal load.
- Volume saves may take longer; the Preview view can already draw the in-memory blocks while the volume save is still pending, with a visible saving badge.
- `listExperiments` and `getExperiment` should return quickly enough to open the Experiments screen without a loading ritual. Volume blobs load on seed click.
- Watch events should arrive promptly enough that a 20-seed sweep can update rows as saves complete.
- Store open after a crash should recover unfinished accepted writes before the lab lists experiments, or list should include those pending writes as `saving`.
- The lab may generate the next seed while a previous volume save is still pending. The store must queue that; generation speed must not be gated on the lab inventing its own retry loop.

### Error behavior, retry, and undo

**Transient errors** (disk busy, lock wait, temporary I/O): the store holds the write and retries with backoff bounded by **time**. The lab may also retry the call with the same `saveKey`. Duplicate delivery must be safe. The lab will show the experiment or seed as saving, with the store message, until kept or permanent.

**Permanent errors** (invalid input, unreadable store that cannot be recovered, disk full reported as permanent only after the store's documented policy): return `{ class: "permanent", code, message, experimentId, seed, saveKey, recordName }`. The lab keeps the on-screen idea, pack, and unsaved volume and shows that named failure. Nothing is dropped silently.

**Not found:** `getExperiment` / `getBlockVolume` name the missing experiment id and seed.

**Customer-first rules the lab is relying on:**

- A save is accepted, queued, and kept, or failed permanently with the experiment id and record named.
- The store's compaction, indexing, retention, and logging yield to lab saves and reads. Those background jobs never reject a save or discard a volume.
- The store owns concurrency. Fast Preview Lab and Minecraft Lab may read and write the same `storePath` without the apps coordinating. "Call the store from only one app at a time" is not an acceptable contract.
- The lab will not implement "retry once then move on." If the public API only accepts a write after it is kept, that is fine; if it returns accepted first, the store must keep retrying until kept or permanent failure.
- Sequence numbers are monotonic per store. After a gap, the lab resyncs with `getStoreSnapshot` or `listExperiments` + `getWriteHistory`.

**Undo.** First version does not require deleting experiments. The lab needs:

- notes update without rewriting the pack;
- a new pack snapshot on the same `experimentId` when the founder revises the idea, keeping write history of the previous snapshot;
- regenerating a seed without erasing the fact that an earlier volume existed.

If the producer offers `deleteExperiment`, it must be an explicit durable write with the same kept/permanent rules, and Minecraft Lab must then see `notFound` for that id. The lab will not call delete unless the founder asks; first version can omit delete.

Draft ideas: if `saveExperiment` is called with `draft: true` and no pack, later attaching a pack snapshot updates the same id.

### Agent and testing hooks

The lab's AI loop will call the same functions: save a guess, generate, save volumes, read them back, write a note. Required agent-readable outputs: experiment records, pack file lists, volume summaries, seed tables, and write history. A PNG of the preview is a lab concern, not a store concern.

Please provide these testing hooks so the lab can prove the boundary later:

- Open a store on a temp `storePath`.
- Inject transient write failure after accept, then recover, and show the record kept with one `experimentId`.
- Inject permanent failure and show the named error fields.
- Crash after accept, reopen, and recover the write.
- Two processes or two handles writing and listing the same store at once.
- Sweep of N seeds with one failed seed and one never saved: table shows finished, failed, and missing.
- Duplicate `saveKey` does not create two experiments or two current volumes.
- Watch subscriber that disconnects mid-sweep can resync from `afterSequence` or snapshot with no silent gap.
- List/get during compaction still succeeds.
- `materializePackSnapshot` produces a pack folder `chunk-sampler` can read.

A fake in-memory store is useful for lab UI tests only if it honors the same kept/permanent, idempotent `saveKey`, and sequence behavior. Integration tests must use the real store package.

### What the lab will pass in, and what it needs back

**Inputs the lab will pass:** `storePath`; idea text; Minecraft version; optional base biome; guess notes; founder notes; pack folder or pack file list from `worldgen-files`; seed; region; generation depth; Block Volume payload or file from `chunk-sampler`; failure objects from generation; `saveKey`; optional `experimentId` when updating.

**Outputs the lab needs:** stable `experimentId` that Minecraft Lab can open; `volumeId`; `sweepId`; monotonic `sequence`; kept vs accepted; full experiment record; experiment summaries; one volume payload for drawing; materialized pack folder; watch events; store status for diagnostics; permanent errors that name the record.

**UI surfaces requested from this package:** none for production. The lab draws Experiments, Seed Sweep status, and Setup itself. The store Isolation Demo remains the founder/developer inspector for operating the store alone.

### Preferred defaults

- Default `storePath`: a local experiment store directory outside git, configurable on the lab Setup screen. The exact path can be chosen by the producer as long as both apps can be pointed at the same folder.
- Schema version on every record so a later slice can add textures or extra notes without silent misreads.
- Seed values preserved exactly.
- First generation depth: `blocks`.
- Real store writes from the lab are real writes. Sandbox mode belongs to the Isolation Demo, not to Fast Preview Lab's founder screens.

### Details that will make lab implementation easier

Please freeze, in the producer response:

1. Exact function names, argument objects, and return objects for the operations above, including which fields are required on first save.
2. On-disk or interchange format enough for Minecraft Lab to read the same `storePath` from a second process.
3. Whether `saveExperiment` / `saveBlockVolume` resolve only when kept, or return accepted and then emit `*.kept`. The lab can implement either; it cannot guess.
4. Volume payload form: bytes, structured arrays, or a file the store copies. Include any size limits and how a large volume is read back.
5. How 64-bit seeds are represented in JSON or the chosen runtime.
6. `saveKey` lifetime: unique per store forever, or unique per experiment.
7. Update semantics when `experimentId` is present: replace pack snapshot or append a new snapshot version.
8. Multi-process story: library with store-owned locking, or local service.
9. Time bound for transient retry before a failure becomes permanent, and what disk-full does.
10. Event subscribe API in the lab's runtime, plus how to resume from `afterSequence`.
11. Test helper entry points named above.

This customer needs the store to be the durable memory of the Fast Preview loop: idea, pack, seeds, volumes, and notes, kept across crashes, visible as missing when a seed never arrived, and readable by Minecraft Lab from the same experiment id.

## 3. Producer response

Placeholder. Phase 05 fills this section.
