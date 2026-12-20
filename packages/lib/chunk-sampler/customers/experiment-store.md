# Customer: experiment-store

`packages/datastore/experiment-store` consumes `packages/lib/chunk-sampler`.

## 1. Producer's initial understanding of the customer

Experiment-store is the durable authority for saved Biome Ideas, pack snapshots, seeds, Block Volume records, and notes. Both Fast Preview Lab and Minecraft Lab read that store so a pack invented in one app is the same pack the other app opens.

This customer does not own generation. It needs Block Volume records after the blocks exist, so a saved experiment can show which seeds finished, which failed, and which never arrived.

Usual production path: Fast Preview Lab calls `generateBlockVolume` or `sweepSeeds`, then saves the result through experiment-store. The store still has a customer document here because Alternative B lists the store as consuming sampler volumes, and the store may later call chunk-sampler itself when it must fill a volume record.

What this customer is expected to need from a finished generation:

- Pack folder or pack identity, seed, region, generation depth, and generation outcome.
- A Block Volume summary: block counts, height range, and generation time.
- A volume file path from `writeVolumeFile` when the store keeps the blocks as a saved file rather than only a summary.
- For a seed sweep: one record per seed, with seed id and sequence number, so a missing seed stays visible after save.
- Named failures: a failed seed is saved as failed, with pack, seed, and region named. A missing sequence number is not rewritten as success.
- `generationEvents` if the store watches generation in order to persist volume-ready or volume-failed without polling.

Chunk-sampler owns no durable experiment data. Scratch world folders used during generation are runtime artifacts, not saved experiments. The store must not treat those scratch folders as the authority.

This customer does not need the Isolation Demo Block Map, 3D drawing, or a Minecraft client. It needs records it can save and list. Durability of those saves is the store’s job: a save is kept or retried until saved. Chunk-sampler’s job toward this customer is to deliver every accepted volume or named failure so the store can persist it.

## 2. Customer request

This section is written from `packages/datastore/experiment-store`. This store is the durable authority for saved Experiments: Biome Idea, pack snapshot, notes, declared seeds, Block Volume records, failed-seed records, and session history pointers. Fast Preview Lab and Minecraft Lab reopen the same experiment id from this store.

The producer’s section 1 is the starting picture, and it is mostly right: this customer does not own generation; it needs volume records after the blocks exist; Fast Preview Lab is the usual composer; scratch world folders are runtime artifacts, not saved experiments; and this store needs records it can save and list, including named failures and sweep sequence numbers. This request answers that picture with the integration the store will actually build.

### Who this customer is, and where the producer is used

Callers already have a finished volume or a named seed failure when they write this store:

- Fast Preview Lab generates through chunk-sampler, writes a volume file, then calls `saveBlockVolume(storePath, experimentId, seed, volumeRecord, idempotencyKey)` or `saveSeedFailure(...)`.
- The Isolation Demo, in marked sandbox mode, points Volume record at a volume file and clicks Save volume. The operator types an experiment id and a seed. The demo does not generate terrain.
- An AI helper uses the same callable store functions with no browser. After save, it reopens `getBlockVolume` and the stored file path.
- Fast Preview Lab later reopens a saved seed by reading `getBlockVolume` and loading the copied bytes. Minecraft Lab reopens the pack snapshot; it does not need the Block Volume to start a session.

This store’s job on that path is: accept the volume record, copy the bytes into the store, keep the identity and summary with the experiment, mark that seed finished, and retry until the save is durable. A later edit of the caller’s working volume file must not change `getBlockVolume`.

This store’s Isolation Demo remains a store inspector. It does not embed the chunk-sampler Isolation Demo Block Map, a 3D orbit view, or a Minecraft client.

### Preferred integration, and the alternatives

**Preferred: import chunk-sampler as an in-process library on the volume-save path, and use it only to read and summarize a volume the caller already has.**

On `saveBlockVolume` this store will:

1. Accept a `volumeRecord` that names a volume file path or carries the volume bytes.
2. Call chunk-sampler `readVolumeFile` (or the documented equivalent that loads bytes) and `summarizeBlockVolume`.
3. Check that the volume’s seed matches the `seed` argument, that region and generation depth are present, and that the file is a complete volume rather than a scratch world or a partial write.
4. Copy the verified bytes into the store, persist the summary fields, mark the seed finished, and only then treat the save as durable.

This store will not re-parse the volume-file format with a private reader. Chunk-sampler owns that format. Fast Preview Lab, the Isolation Demo, and this store must agree on seed, region, block counts, and file identity.

**Alternative A — opaque byte copy with no sampler import.** The store would keep whatever file the caller named. That is faster to wire, and it would let an incomplete file, a scratch world folder, or a volume whose seed disagrees with the save argument become a durable experiment. Rejected for the first contract.

**Alternative B — this store calls `generateBlockVolume` or `sweepSeeds` to fill a missing seed.** Section 1 left this open for a later fill. The first implementation does not generate. Generating chunks is a non-goal of this package: it would pull JDK, game-file cache, EULA, and pack-folder generation into the durability authority, and it would duplicate Fast Preview Lab’s generate-then-save loop. If a later spec asks the store to fill missing seeds, that is a new consumer request. First implementation copies caller-supplied files and records.

**Alternative C — this store subscribes to `generationEvents` and persists `volume-ready` / `volume-failed` without an explicit save.** Events live for the life of the sampler process. A missed event, a process restart, or a volume the caller has not yet written to a file would hide a seed that should stay missing. Rejected as the save trigger. Callers call `saveBlockVolume` and `saveSeedFailure`. This store’s own `watchExperiments` events fire after the store write is durable.

**Alternative D — call chunk-sampler as a separately launched service, or embed the Isolation Demo.** Adds a process the founder must start, and the store inspector does not need a Block Map. If a later facade exists, it must wrap the same library read and summary operations.

**Tradeoff:** reading and summarizing the volume on save is a little slower than copying bytes blindly. A saved experiment with the wrong seed, a partial file, or an unreadable volume is not acceptable. A Biome Pack volume in this slice is a bounded 3D box; the extra read is the cost of a record Fast Preview Lab can reopen without regenerating.

### Requested APIs and function behavior

Planning names, not frozen syntax. Every call this store makes should return a structured result. Failures need `class: "permanent" | "transient"`, a stable `code`, and the volume path, seed, pack identity, and region when those exist. Thrown exceptions are not a usable contract.

This store will **not** call `prepareRuntime`, `generateBlockVolume`, `sweepSeeds`, `cancelGeneration`, `releaseVolume`, `readBlock`, `surfaceHeight`, `getBlockGrid`, or `writeSurfacePng` on the first save path. Those stay with Fast Preview Lab, the chunk-sampler Isolation Demo, and later optional work. The store still depends on those operations existing, because the volume file and summary fields they produce are what callers hand to `saveBlockVolume`.

#### Volume file read

Preferred shape:

```text
readVolumeFile(volumePath)
  -> {
    ok: true,
    volume,                 // Block Volume the store can summarize
    volumePath,
    formatVersion,
    contentHash,            // stable hash of the file bytes or of the canonical volume payload
    seed,                   // 64-bit-safe form
    packFolder,             // folder the sampler generated from; identity, not the store authority
    packContentHash?,       // if generation recorded one
    minecraftVersion,
    region: { originX, originY, originZ, sizeX, sizeY, sizeZ },
    generationDepth,
    generationTimeMs,
    requestId?,
    sweepId?,
    sequenceNumber?,        // sampler sweep sequence, when the volume came from a sweep
    failure: null
  }
```

Also accept the same load from bytes the caller already read, if the producer prefers `readVolumeBytes(bytes)` beside `readVolumeFile`. Isolation Demo sandbox Save volume points at a path. Fast Preview Lab may pass a path it just wrote with `writeVolumeFile`. Both must work.

`readVolumeFile` must refuse:

- a missing or unreadable path (`cannot-read-volume`, path named);
- a truncated or unknown format (`invalid-volume`, path named);
- a scratch Minecraft world folder presented as a volume (`invalid-volume` or `not-a-volume-file`, path named).

Concurrent `readVolumeFile` of the same completed file must succeed. Callers of chunk-sampler are not asked to serialize volume-file reads. Background scratch-world deletion must not delete or rewrite a caller-chosen volume file this store is reading, and must not reject the read.

#### Volume summary

```text
summarizeBlockVolume(volume)
  -> {
    seed,
    packFolder,
    packContentHash?,
    minecraftVersion,
    region,
    generationDepth,
    generationTimeMs,
    blockCounts,            // map of block id -> count, including air if the producer counts it
    minSurfaceHeight,
    maxSurfaceHeight
  }
```

This store will persist those summary fields on the volume record so `getBlockVolume`, `getExperiment`, and the Isolation Demo Seed Table can show what was saved without regenerating. `getBlockVolume` returns the stored location of the copied file plus those fields. Fast Preview Lab then loads the stored file through `readVolumeFile`; this store does not draw blocks.

Malformed volume is permanent `invalid-volume`.

#### Volume file write, only as the producer of the artifact callers hand us

This store does not need to call `writeVolumeFile` to create the caller’s working file. Fast Preview Lab and the sampler Isolation Demo write that file. This store **does** need the published file format:

- extension and `formatVersion`;
- identity fields inside the file: seed, pack folder or pack identity, `packContentHash` when known, Minecraft version, region, generation depth, generation time, and the block grid;
- round-trip: `writeVolumeFile` then `readVolumeFile` then `summarizeBlockVolume` returns the same seed, region, block counts, and block ids;
- a stored copy inside this store remains a legal `readVolumeFile` input after the original working path is gone;
- a partial write is never returned as a successful volume file.

Please publish that format, including a minimal fixture file, so this store can save and reload it. Fast Preview Lab already asked for the same published format. One format serves both customers.

#### Inspect helpers this store does not call, but whose results must survive in the file

`readBlock` and `getBlockGrid` stay Fast Preview Lab’s drawing contract. The volume file this store copies must still contain every block id in the region, so a later `readVolumeFile` by Fast Preview Lab matches the original generate. This store’s round-trip test is file bytes plus summary, not a 3D view.

#### Seed and identity types

Minecraft seeds are 64-bit. Fast Preview Lab asked to pass seeds as decimal strings. This store will store and compare seeds in that same 64-bit-safe form on `saveBlockVolume`, the seed table, and the volume record. Please keep seed fields on the Block Volume, `summarizeBlockVolume`, `readVolumeFile`, sweep results, and failure objects in that form. A JavaScript number above `Number.MAX_SAFE_INTEGER` is not an acceptable stored seed.

Region is `{ originX, originY, originZ, sizeX, sizeY, sizeZ }`. Generation depth for the first slice is `blocks`.

If generation preflight records `packContentHash`, put that hash on the Block Volume and in the volume file. This store already snapshots the pack on `saveExperiment`. Persisting the hash lets a reopened volume say which pack bytes produced it. If the hash is absent, say so; this store will not invent a pack fingerprint from the volume grid.

#### Failure records callers will pass to `saveSeedFailure`

This store’s `saveSeedFailure` takes a reason that names pack snapshot, seed, and region. Callers will build that reason from chunk-sampler’s named failure. Please keep the failure object stable:

```text
{
  class: "permanent" | "transient" | "setup",
  code,
  reason,
  packFolder,
  seed,
  region,
  requestId?,
  sweepId?,
  sequenceNumber?
}
```

A failed seed is saved as failed. A missing sampler sequence number is not rewritten as success. This store maps a permanent generate failure onto `saveSeedFailure`. A transient-exhausted failure is also a named seed failure the caller may save; the store does not retry generation.

Setup failures (`missing-jdk`, `missing-game-files`, `eula-needed`) name the setup gap. The caller may save the experiment and leave seeds missing or failed with that name. This store does not call `prepareRuntime`.

### Data this store will keep from a volume

On a successful `saveBlockVolume`, the volume record keeps:

- experiment id, volume id, seed in 64-bit-safe form
- region and generation depth
- Minecraft version
- original caller volume path, plus the store-owned copied file path
- `formatVersion` and `contentHash` of the bytes this store copied
- pack folder used at generation time, and `packContentHash` when the volume carries one
- block counts, min/max surface height, generation time
- optional sampler `requestId`, `sweepId`, and sampler `sequenceNumber` as diagnostics
- store write sequence number (this store’s durability sequence, separate from the sampler’s event sequence)

This store’s write sequence numbers and the sampler’s generation-event sequence numbers are different logs. Persist both when the caller supplies the sampler number. Do not treat a sampler sequence as this store’s write-log sequence.

On `getExperiment`, the seed table shows each declared seed as finished (with volume id), failed (with named reason), or missing. A declared seed with no volume and no failure stays missing.

This store does not keep scratch world folders, JDK paths, or the local game-file cache. After save, Fast Preview Lab reopens the store copy.

### Timing, concurrency, and customer-first rules

- `readVolumeFile` and `summarizeBlockVolume` are reads. They must run concurrently with other reads of the same completed volume file, and with Fast Preview Lab still holding or drawing that volume.
- This store will hold `saveBlockVolume` until read, summary, and copy are done. A busy sampler read is backpressure on the save, not a dropped volume record.
- Transient read failures should already have been retried by chunk-sampler with backoff bounded by time. If a transient failure still returns, this store retries the **same** `saveBlockVolume` idempotency key. Chunk-sampler does not need an undo API for reads.
- Background cache cleanup, scratch-world deletion, and log rotation in chunk-sampler must not reject a volume-file read and must not discard a volume file the caller handed to this store.
- Callers may overlap `saveBlockVolume` writes for different seeds. This store serializes durable writes for one store path. Chunk-sampler must not require those callers to serialize volume-file reads with generation.
- After this store copies the file, `readVolumeFile` of the store copy must succeed with no JDK and no game files. Reopen is a file read.

Queue, hold, and `releaseVolume` remain between Fast Preview Lab and chunk-sampler. This store’s durability starts when `saveBlockVolume` accepts a volume record. A volume that was generated and never handed to `saveBlockVolume` is not this store’s record; the seed stays missing if it was declared.

### Error behavior this store needs

Every read or summary call returns a result object. This store maps that result into its own save failure.

Permanent failures this store will treat as “do not mark the seed finished”:

| Producer code | Store save result |
| --- | --- |
| `cannot-read-volume` | permanent; name experiment id, seed, and volume path |
| `invalid-volume` | permanent; name experiment id, seed, and volume path |
| `not-a-volume-file` | permanent; name the path. A scratch world is not a volume record |
| seed inside the file disagrees with `saveBlockVolume` seed | permanent; name both seeds. Do not save the volume under the wrong seed |
| region or generation depth missing | permanent; name the volume path |
| unknown `formatVersion` | permanent; name the version and the path |

A generate failure is not a successful empty volume. If a caller hands this store a volume file, `readVolumeFile` must load a real Block Volume. Failed seeds arrive through `saveSeedFailure`, not as finished volumes with zero blocks pretending to be land.

`loadable` pack checks stay on the pack snapshot path with worldgen-files. A volume file whose pack later turns out unloadable can still be a finished sample of the blocks that were generated. This store keeps the volume and the pack snapshot’s `loadable` flag as separate facts.

Transient failure after the producer’s time-bounded retry: this store keeps the save in its write queue and retries with the same idempotency key. The producer message still names the volume path and seed.

### Undo, retry, and idempotency

Volume-file reads have no undo. Copy, store write queue, sequence numbers, and idempotency keys are this store’s job.

What this store asks of the producer:

- The same completed volume file returns the same summary and the same `contentHash`.
- A retry after a transient read failure is safe: the read does not mutate the file.
- Retrying `saveBlockVolume` with the same idempotency key returns the original volume id. The producer file format must be stable enough that a retry reads the same bytes, or names that the source file changed.

If copy fails after a successful read, this store retries copy from the bytes it already read, or re-reads the file. If a listed `contentHash` no longer matches, that is a permanent save failure naming the path: the source file changed during save.

Cancel of generation is Fast Preview Lab’s concern. Cancelled remaining sweep seeds are not missing and not failed unless the caller saves them that way. This store will record cancelled only if a later spec adds that seed state. First implementation keeps finished, failed, and missing.

### Events, state, and telemetry

This store does not subscribe to `generationEvents` to decide that a volume save happened. Apps and agents call `saveBlockVolume` or `saveSeedFailure`.

Useful producer events, if already emitted, remain notifications Fast Preview Lab uses. This store may log them in diagnostics if a caller includes them; they are not the durability contract.

This store’s own `watchExperiments` events stay store events (`volume-saved`, `seed-failed`, `seeds-declared`) after the write is durable.

State snapshot this store wants from a finished volume read, so Diagnostics can explain a save without decoding the grid:

- volume path, format version, content hash, seed, region, generation depth
- pack folder, pack content hash when present, Minecraft version
- block counts, height range, generation time
- duration of `readVolumeFile` and `summarizeBlockVolume`
- last failure object

Internal chunk-sampler telemetry can stay in that package. This store will record, in its own secondary diagnostics: volume read start/end, retry, bytes copied, seed, and whether the summary succeeded.

### Testing hooks this store needs for Phase 06

Unit tests against a fake volume reader are not enough for the volume-record boundary. Please provide, as package-local fixtures or documented sandbox outputs that do not include Minecraft jars or vanilla dumps:

1. **Documented fixture volume file** — a small volume `readVolumeFile` can load with no JDK, with seed, region, generation depth, Minecraft version, block counts, and a known `contentHash`. Isolation Demo sandbox Save volume and this store’s round-trip test use this file.
2. **Matching fixture pack** already requested by Fast Preview Lab, so a later real `writeVolumeFile` output has the same format as the fixture volume.
3. **Truncated or unknown-format file** — `invalid-volume` with the path named. This store’s test must show the seed is not marked finished.
4. **Missing path** — `cannot-read-volume` with the path named.
5. **Scratch-world folder presented as a volume** — named refusal, so a world directory cannot become a volume record.
6. **Seed mismatch** — volume file seed `42` handed to `saveBlockVolume` with seed `43` is a permanent store failure. The producer must expose the file seed so the store can compare.
7. **Hash stability** — two `readVolumeFile` calls of the fixture return the same seed, summary, and `contentHash`.
8. **Concurrent read** — two callers read the same fixture volume at once; both succeed; neither is told to serialize.
9. **Store-copy round trip** — after this store copies the fixture into a store volume folder, `readVolumeFile` of that copy returns the same blocks summary and hash.
10. **Named generate failure object** — a fixture or documented example of the failure object with pack, seed, region, `class`, and `code`, so `saveSeedFailure` can persist a real reason string.
11. **Headless call** — `readVolumeFile` and `summarizeBlockVolume` run with no chunk-sampler Isolation Demo and no browser.

Cross-package validation this store will run in Phase 06:

- `saveBlockVolume` with the fixture volume file, close and reopen the store, `getBlockVolume` returns the same seed, region, block counts, and copied bytes, and `readVolumeFile` of the stored path succeeds.
- Save against a truncated file does not mark the seed finished and does not create a durable volume id for a partial grid.
- `declareSeeds` with eight seeds, then save six fixture volumes and one named failure. `getExperiment` shows six finished, one failed, one missing.
- Editing or deleting the original fixture path after save does not change `getBlockVolume` output.
- A 64-bit seed above `Number.MAX_SAFE_INTEGER`, stored as a decimal string, round-trips unchanged.

Do not fake the store in the cross-package volume test. The fixture volume file may stand in for a live generate when JDK or game files are absent; the store side stays real.

### What this store will do in its own later spec work

This request does not edit the experiment-store spec. For Phase 05/06 planning, the producer should assume this store will:

- import chunk-sampler as a library on `saveBlockVolume` to read and summarize caller-supplied volume files
- copy verified volume bytes into the store
- persist seed, region, generation depth, version, summary fields, format version, and content hash
- return a stored volume path from `getBlockVolume` for Fast Preview Lab reopen
- keep `saveSeedFailure` as the path for named generate failures
- leave generation, preview drawing, pack authoring, and Minecraft launch to their owning products
- keep generating chunks out of the first store implementation

### Details Phase 05 should pin down

Please answer these in the producer response so Phase 06 of this store can import one stable read surface:

1. Exact exported names and result shapes for `readVolumeFile`, optional byte load, and `summarizeBlockVolume`.
2. Published volume-file format: extension, `formatVersion`, identity fields, hash algorithm, and where the fixture volume file lives.
3. 64-bit seed form on the volume, summary, and failure object.
4. Whether `packContentHash` is present on the volume file after generation.
5. Full permanent / transient code list this store should map, including scratch-world and partial-file cases.
6. Whether `contentHash` is of the file bytes or of a canonical payload, so a store copy compares equal after the original path is gone.
7. Confirmation that this store is not required to call `generateBlockVolume`, `sweepSeeds`, or `generationEvents` in the first implementation.
8. Import / package entry this store should depend on from `packages/datastore/experiment-store`.

Until those answers exist, this store will treat an unreadable or invalid volume file as a permanent `saveBlockVolume` failure that names the experiment id, seed, and path, and will leave the seed unfinished rather than saving a silent partial volume.

## 3. Producer response

This section is written from `packages/lib/chunk-sampler`. Phase 05 pins the volume-file read contract experiment-store will import on `saveBlockVolume`. Implementation waits until Phase 06. The initial spec stays `Spec Status: unresolved`.

The preferred integration is accepted: experiment-store imports this package as an in-process library and uses it to read and summarize a volume the caller already has. This store is not required to generate chunks in the first implementation.

### Accepted requests

**Import and first-save path.** Accepted.

- Package entry: depend on `packages/lib/chunk-sampler` and import the library module. Planning module path: `packages/lib/chunk-sampler` public library exports.
- First save path calls only `readVolumeFile`, optional `readVolumeBytes`, and `summarizeBlockVolume`.
- Confirmation: this store is **not** required to call `prepareRuntime`, `generateBlockVolume`, `sweepSeeds`, `generationEvents`, `cancelGeneration`, `releaseVolume`, `readBlock`, `surfaceHeight`, `getBlockGrid`, or `writeSurfacePng` in the first implementation.
- Fast Preview Lab and this package’s Isolation Demo write the working volume file. This store copies verified bytes after a successful read and summary.

**Rejected alternatives, as this store already judged them.** Alternative A (opaque byte copy with no sampler import), Alternative B (store-initiated generate), Alternative C (persist from `generationEvents`), and Alternative D (separate service or embedded Isolation Demo) stay rejected for the first contract. Generation stays out of the durability authority.

**Structured results.** Accepted. Every read and summary returns a result object. Failures carry `class: "permanent" | "transient" | "setup"`, a stable `code`, `reason`, and the volume path, seed, pack folder, and region when those exist. Thrown exceptions are not the contract.

**Volume file read.** Accepted, with these pinned shapes.

```text
readVolumeFile(volumePath)
  -> {
    ok: true,
    volume,
    volumePath,
    formatVersion,          // 1 for the first published format
    contentHash,            // sha256:<hex> of the exact file bytes
    seed,                   // decimal string, 64-bit-safe
    packFolder,
    packContentHash,        // sha256:<hex> recorded at generation; always present after a successful generate
    minecraftVersion,
    region: { originX, originY, originZ, sizeX, sizeY, sizeZ },
    generationDepth,
    generationTimeMs,
    requestId?,
    sweepId?,
    sequenceNumber?,
    generationSource?,      // custom-pack | vanilla-datapack | fixture-pack
    failure: null
  }

readVolumeBytes(bytes, optionalSourcePath?)
  -> same success shape; volumePath is optionalSourcePath when the caller names one
```

`readVolumeFile` refuses:

- missing or unreadable path: permanent `cannot-read-volume`, path named
- truncated, unknown, or incomplete file: permanent `invalid-volume`, path named
- unknown `formatVersion`: permanent `unknown-format-version`, version and path named
- scratch Minecraft world folder presented as a volume: permanent `not-a-volume-file`, path named
- missing seed, region, or generation depth inside the file: permanent `invalid-volume`, path named

Concurrent reads of the same completed file succeed. Callers do not serialize volume-file reads. Background scratch-world deletion does not delete or rewrite a caller-chosen volume file and does not reject the read.

**Volume summary.** Accepted.

```text
summarizeBlockVolume(volume)
  -> {
    ok: true,
    seed,                   // decimal string
    packFolder,
    packContentHash,
    minecraftVersion,
    region,
    generationDepth,
    generationTimeMs,
    blockCounts,            // map of block id -> count; air is included
    minSurfaceHeight,
    maxSurfaceHeight,
    failure: null
  }
```

Malformed volume is permanent `invalid-volume`. The same completed volume returns the same summary. The read does not mutate the file.

**Published volume-file format.** Accepted. One format serves Fast Preview Lab, this store, and the Isolation Demo.

| Item | First published value |
| --- | --- |
| Extension | `.chunkvol` |
| `formatVersion` | `1` |
| Encoding | UTF-8 JSON document |
| Identity fields inside the file | `formatVersion`, `minecraftVersion`, `packFolder`, `packContentHash`, `generationSource`, `seed` (decimal string), `region`, `generationDepth`, `generationTimeMs`, optional `requestId` / `sweepId` / `sequenceNumber`, `palette`, `axisOrder` (`x-then-z-then-y`), `indices` |
| Block grid | every cell in the region; `readBlock` agrees with the stored indices |
| `contentHash` | SHA-256 of the exact file bytes, lowercase hex, prefixed `sha256:`. A store copy of those bytes has the same hash after the original path is gone |
| Partial write | `writeVolumeFile` writes a temporary sibling file, then renames. A truncated or leftover temp file is never a successful volume. `readVolumeFile` returns `invalid-volume` |
| Fixture volume | `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol` — small complete volume, loadable with no JDK, known seed, region, block counts, and `contentHash` |
| Matching fixture pack | `packages/lib/chunk-sampler/fixtures/packs/sample-hills/` |

Round-trip: `writeVolumeFile` then `readVolumeFile` then `summarizeBlockVolume` returns the same seed, region, block counts, and block ids. A stored copy remains a legal `readVolumeFile` input. Reopen of a completed `.chunkvol` needs no JDK and no game files.

**64-bit seeds.** Accepted. Seed fields on the Block Volume, `summarizeBlockVolume`, `readVolumeFile`, `readVolumeBytes`, sweep results, events, and failure objects are decimal strings. A JavaScript number is not the stored form. This store may compare the file seed with the `saveBlockVolume` seed as strings. A mismatch is the store’s permanent save failure; this package exposes the file seed so that comparison is possible.

**`packContentHash`.** Accepted as present on a successful generated volume and in the volume file. Algorithm: SHA-256 of sorted relative paths plus file bytes of the completed pack folder at generation time, lowercase hex, prefixed `sha256:`. If worldgen-files later returns the same hash from generation preflight, this package records that value. A volume file missing `packContentHash` is permanent `invalid-volume`. This store does not invent a pack fingerprint from the volume grid.

**Failure object for `saveSeedFailure`.** Accepted.

```text
{
  class: "permanent" | "transient" | "setup",
  code,
  reason,
  packFolder,
  seed,                 // decimal string
  region,
  requestId?,
  sweepId?,
  sequenceNumber?
}
```

A failed generate is not a successful empty volume. Setup codes `missing-jdk`, `missing-game-files`, and `eula-needed` name the setup gap. This store still does not call `prepareRuntime`.

**Codes this store maps on the save path.**

| Code | Class | Store meaning |
| --- | --- | --- |
| `cannot-read-volume` | permanent | do not mark the seed finished; name path |
| `invalid-volume` | permanent | truncated, malformed, or missing identity fields |
| `not-a-volume-file` | permanent | scratch world or other non-volume path |
| `unknown-format-version` | permanent | name version and path |
| `io-busy` | transient | producer already retried with time-bounded backoff; store may retry the same save idempotency key |
| `volume-changed` | permanent | listed `contentHash` no longer matches the file bytes |

Seed disagreement, missing region, and missing generation depth are detected by this store from the successful read result, or by `invalid-volume` when those fields are absent from the file.

**Concurrency and customer-first rules.** Accepted. `readVolumeFile` and `summarizeBlockVolume` run concurrently with other reads of the same completed file and with Fast Preview Lab still holding or drawing that volume. A busy read is backpressure, not a dropped record. Cache cleanup, scratch-world deletion, and log rotation do not reject a volume-file read and do not discard a volume file the caller handed to this store. After this store copies the file, `readVolumeFile` of the store copy succeeds.

Queue, hold, and `releaseVolume` stay between Fast Preview Lab and this package. A volume that was generated and never handed to `saveBlockVolume` is not this store’s record.

**Events.** Accepted as this store requested: `generationEvents` are notifications, not the save trigger. Callers call `saveBlockVolume` and `saveSeedFailure`.

**Diagnostics snapshot from a finished volume read.** Accepted: volume path, format version, content hash, seed, region, generation depth, pack folder, pack content hash, Minecraft version, block counts, height range, generation time, duration of the read and summary, and last failure object.

**Testing hooks.** Accepted as package-local fixtures that include no Minecraft jars and no vanilla dumps:

1. Documented fixture volume file at the path above.
2. Matching fixture pack.
3. Truncated or unknown-format file fixture: `fixtures/volumes/truncated.chunkvol` → `invalid-volume`.
4. Missing path → `cannot-read-volume`.
5. Scratch-world folder fixture or documented test helper that presents a world directory → `not-a-volume-file`.
6. Fixture volume seed is readable so this store can prove seed `42` handed to `saveBlockVolume` with seed `43` fails.
7. Two `readVolumeFile` calls of the fixture return the same seed, summary, and `contentHash`.
8. Concurrent read of the same fixture succeeds without caller serialization.
9. Store-copy round trip: after bytes are copied, `readVolumeFile` of the copy returns the same summary and hash.
10. Documented example failure object with pack, seed, region, `class`, and `code`.
11. Headless `readVolumeFile` and `summarizeBlockVolume` with no Isolation Demo and no browser.

A fixture volume may stand in for a live generate when JDK or game files are absent. Cross-package tests still use the real store.

**Cancel and seed states.** Accepted. Cancelled remaining sweep seeds are not missing and not failed unless a caller saves them that way. First store implementation keeps finished, failed, and missing.

### Rejected requests

- This store calling `generateBlockVolume` or `sweepSeeds` to fill a missing seed in the first implementation.
- This store treating `generationEvents` as the durability trigger.
- A private store-side volume-file parser. This package owns the format.
- Saving a successful empty volume for a failed generate.
- Treating a sampler event sequence number as this store’s write-log sequence. Both numbers may be persisted; they are different logs.

### Tradeoffs

- Reading and summarizing on save is slower than copying bytes blindly. The extra read is accepted so a partial file, a scratch world, or a seed mismatch cannot become a durable finished volume.
- JSON `.chunkvol` files are larger than a packed binary grid. First-slice regions are bounded, and agents plus this store can inspect the file without a private decoder. A later formatVersion may add a compact encoding; version `1` stays readable.
- `contentHash` is of the file bytes, so a store copy compares equal. It is not a hash of a separately canonicalized payload. Rewriting the same volume with different JSON whitespace would change the hash; `writeVolumeFile` emits one stable serialization.

### Open questions

These do not block the first save-path contract:

- Exact targeted Minecraft version string is pinned in Phase 06.
- If worldgen-files Phase 05 publishes a different pack-hash algorithm, this package will record that published hash on new volumes and document both the algorithm and the field. Existing fixture files keep a known `packContentHash`.
- A later spec may ask this store to fill missing seeds. That remains a new consumer request.

Until Phase 06 implements this surface, this store’s stated fallback still holds: an unreadable or invalid volume file is a permanent `saveBlockVolume` failure that names the experiment id, seed, and path, and the seed stays unfinished.

### Phase 06 implementation pin

Spec `01-runtime-cache-and-volume-format.md` now publishes the save-path surface this store imports:

- Package entry: `packages/lib/chunk-sampler/index.js`
- `readVolumeFile(volumePath)`, `readVolumeBytes(bytes, optionalSourcePath?)`, `summarizeBlockVolume(volume)`
- Targeted Minecraft version `26.4.1`; JDK 25
- `.chunkvol` `formatVersion` 1; `contentHash` is `sha256:` of the exact file bytes
- `packContentHash` is `sha256:` plus the worldgen-files pack hash
- Fixture volume: `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol`, seed `"42"`, `contentHash` `sha256:a37423884f2153fd88973d8d42829a0cd8c8a4ec89c2a7b48644f68338c6deba`
- 64-bit seed fixture: `fixtures/volumes/fixture-64bit-seed.chunkvol`, seed `"9007199254740993"`
- Truncated file, scratch-world helper, and example failure object are published under `fixtures/`
- Spec `02-` now generates volumes; this store is still not required to call generate, sweep, or `generationEvents`
- Spec `03-` now publishes sweep sequence numbers, hold/`releaseVolume`, and `generationEvents` as notifications. This store still saves from caller-supplied volume files and named seed failures, not from the event log.
- Spec `05-` repeats the store read path under soak: fixture read with no JDK, truncated `invalid-volume`, scratch-world `not-a-volume-file`, concurrent reads, and copied-fixture hash stability, while generate, sweep, and cache cleanup are running.
