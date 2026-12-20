Depends On: 01-store-library-save-get-list.md
Cross-Product Depends On: packages/lib/chunk-sampler `01-runtime-cache-and-volume-format.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:42Z
Product: packages/datastore/experiment-store

# 02 — Volume and seed-sweep records

This work order adds Block Volume records, declared seed lists, failed-seed records, and `getBlockVolume` to the store library from `01-store-library-save-get-list.md`. It depends on that spec by filename, and on `packages/lib/chunk-sampler` `01-runtime-cache-and-volume-format.md`, which publishes `readVolumeFile` and `.chunkvol`.

Crash recovery, watch events for volume writes, and Isolation Demo seed-table screens belong to later specs.

This spec is resolved after volume and seed-sweep records were built and the acceptance criteria passed.

## Goal

Keep every requested seed of a Seed Sweep visible: finished, failed, or missing. Copy verified Block Volume bytes into the store so Fast Preview Lab can reopen a saved seed after the original working file is gone.

## Terms added by this work order

| Name | Meaning |
| --- | --- |
| Block Volume | A 3D box of generated blocks for one pack, one seed, and one region |
| Seed Sweep | The same pack generated on many seeds |
| Volume record | The saved identity and bytes of one Block Volume for one experiment and one seed |
| Decimal-string seed | A Minecraft 64-bit seed written as a decimal string so JavaScript callers keep values above `Number.MAX_SAFE_INTEGER` |

## Durable data this work order owns

**Owns:**

- Declared seed lists for a Seed Sweep, including seeds that have not arrived yet
- Block Volume records and the volume bytes for each finished seed
- Failed-seed records that name experiment, seed, pack snapshot, and region

**Does not own:**

- Generated Block Volumes that were never handed to `saveBlockVolume`
- Generation, sweep cancel, or drawing
- The original working `.chunkvol` file a caller still has outside the store

## Boundaries

- This store reads and summarizes a volume the caller already has through `chunk-sampler`, then copies the bytes. It does not generate blocks.
- This store imports `readVolumeFile`, `readVolumeBytes`, and `summarizeBlockVolume` only. It does not call `generateBlockVolume`, `sweepSeeds`, or `generationEvents`.
- Fast Preview Lab writes seed lists, volumes, and seed failures. Minecraft Lab reads the seed table so Start Session can offer tried seeds. Minecraft Lab does not need `getBlockVolume` to start a session.
- Blind recursive copy of a volume path is out of contract. The store copies bytes only after `chunk-sampler` has read and summarized them.

## Customer-first durability invariants for volume and seed writes

1. **Accept then keep.** Once `saveBlockVolume`, `declareSeeds`, or `saveSeedFailure` accepts a request, the store holds that record until it is durable, or returns a permanent error that names what failed.
2. **Idempotent retries.** A retry with the same idempotency key returns the original volume id or the original declaration or failure outcome.
3. **Sequence numbers.** Each of these durable writes gets the next sequence number for that store.
4. **Missing seeds stay missing.** A declared seed with no volume and no failure record remains on the seed table as missing.
5. **Permanent loss is loud.** Permanent failure names the store path, experiment id, record kind (volume or seed), seed when present, and the time range of the failed write.
6. **Decimal-string seeds.** Seeds are stored and returned as decimal strings on every write, read, seed table, and later event.
7. **No silent overwrite.** Saving the same seed again with a new key keeps the previous volume and returns `seed-volume-conflict`. A previously failed seed is not replaced; that returns `seed-failure-conflict`.
8. **Callers do not serialize.** Overlapping volume saves during a sweep are queued by this store.

## Published volume format this store copies

Until the numbered chunk-sampler spec filename exists, use the format already published by `packages/lib/chunk-sampler`:

| Item | First published value |
| --- | --- |
| Extension | `.chunkvol` |
| `formatVersion` | `1` |
| Encoding | UTF-8 JSON, one stable serialization from `writeVolumeFile` |
| Identity fields | `formatVersion`, `minecraftVersion`, `packFolder`, `packContentHash`, `generationSource`, `seed`, `region`, `generationDepth`, `generationTimeMs`, optional `requestId` / `sweepId` / `sequenceNumber`, `palette`, `axisOrder`, `indices` |
| `contentHash` | SHA-256 of the exact file bytes, lowercase hex, prefixed `sha256:` |
| Fixture volume | `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol` |
| Invalid fixtures | `fixtures/volumes/truncated.chunkvol` and a documented scratch-world directory helper |

This store persists identity fields that format carries, including `formatVersion`, `contentHash`, region, generation depth, Minecraft version, block counts, and `packContentHash` when present. It does not invent a pack fingerprint from the volume grid.

If `chunk-sampler` later publishes a different extension, `formatVersion`, hash algorithm, or fixture path, this store uses those published values. A store copy of the same bytes remains a legal `readVolumeFile` input and keeps the same `contentHash`. Reopen needs no JDK and no game files.

If copy fails after a successful read, this store retries copy from the bytes it already read, or re-reads the file. If a listed `contentHash` no longer matches, that is a permanent save failure naming the path: the source file changed during save.

## Result and error codes added by this work order

Permanent codes:

- `volume-file-unreadable`, `invalid-volume`, `volume-not-found`, `seed-mismatch`
- `seed-volume-conflict`, `seed-failure-conflict`
- `experiment-not-found` for a write against an unknown experiment id
- `invalid-input` for a malformed seed string

Transient codes remain `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, and `store-restarting`.

`seed-not-declared` is not used. Preview may save one generated seed without a prior `declareSeeds`.

chunk-sampler read refusals map onto store failures: missing path is `volume-file-unreadable`; truncated, unknown format, unknown `formatVersion`, or scratch world is `invalid-volume`. The seed is not marked finished.

## Operations this work order implements

#### `saveBlockVolume`

- **Input:** `storePath`, `experimentId`, decimal-string `seed`, `volumeRecord` (`region`, `generationDepth`, `volumeFilePath` or `volumeBytes`, `blockCounts`, `generationTimeMs`, `minecraftVersion`, `packSnapshotPath`, optional sampler `sequenceNumber`), `idempotencyKey`
- **Action:** read and summarize through `chunk-sampler`, copy verified bytes to `{storePath}/experiments/{experimentId}/volumes/{volumeId}`, mark that seed finished
- **Output:** `volumeId`, `sequenceNumber`
- **Rules:**
  - Preferred input is `volumeFilePath`. `volumeBytes` is accepted as the alternative.
  - Seed inside the file must match `seed`. Mismatch is permanent `seed-mismatch` and names both seeds.
  - Unreadable, invalid, truncated, unknown-format, or scratch-world input is permanent; the seed is not marked finished.
  - Same seed with a new key keeps the previous volume and returns `seed-volume-conflict`.
  - A previously failed seed is not replaced; that returns `seed-failure-conflict`. The failure remains in write history.
  - An undeclared seed may still be saved and is added as finished.
  - Missing experiment id is `experiment-not-found`.
  - Idempotent retry with the same key returns the original `volumeId`.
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
- **Rules:** unknown experiment id is `experiment-not-found`. Other seeds stay saved. Retrying the same key returns the original failed row.
- **Concrete example:** `saveSeedFailure({ storePath, experimentId: "exp_7f3a", seed: "5", reason: "pack snapshot exp_7f3a, seed 5, region spawn, generator exited", idempotencyKey: "fail-5" })` leaves seed 5 failed and the other seeds unchanged

#### `getBlockVolume`

- **Input:** `storePath`, `volumeId`
- **Action:** load one saved volume record and its store-owned file path
- **Output:** `experimentId`, decimal-string `seed`, `region`, `generationDepth`, `blockCounts`, `generationTimeMs`, `volumeLocation`, `minecraftVersion`, `formatVersion`, `contentHash`
- **Rules:** Minecraft Lab does not need this call to start a session. Fast Preview Lab reopens `volumeLocation` through `chunk-sampler` `readVolumeFile`. Missing volume is `volume-not-found`.
- **Concrete example:** `getBlockVolume({ storePath, volumeId: "vol_42" })` returns seed `42` and the stored volume file

## Record shapes this work order fills

`getExperiment` seed table rows:

```text
{
  seed,                 // decimal string
  sequenceNumber?,
  status,               // "finished" | "failed" | "missing"
  volumeId?,
  failureReason?
}
```

A declared seed with no volume and no failure remains `missing`.

`listExperiments` rows keep `seedStatusSummary` such as `"6 of 8 seeds finished"` or `"no seeds declared"`.

`volumeLocation` is `{storePath}/experiments/{experimentId}/volumes/{volumeId}`. Later edits to the caller's working volume file do not change this copy.

## Store layout added by this work order

```text
{storePath}/
  experiments/{experimentId}/
    volumes/{volumeId}    # copied volume file chunk-sampler can read
```

## Customer assumptions

### Fast Preview Lab

- May save one Preview seed without `declareSeeds`.
- Declares the seed list before or as a sweep runs, then saves each finished volume or each seed failure.
- Reopens a finished seed with `getBlockVolume` and `readVolumeFile` of `volumeLocation`.
- Expects overlapping saves during a sweep to be queued.

### Minecraft Lab

- Reads seed tables Fast Preview Lab saved so Start Session can offer tried seeds.
- Does not need `getBlockVolume` to start a session.

### Shared

- Seeds travel as decimal strings, including values above `Number.MAX_SAFE_INTEGER`.
- Sweep cancel is an app and `chunk-sampler` action. Already accepted store writes still finish. Declared seeds that never arrived stay missing. A cancelled-seed state is deferred.

## Test helpers this work order uses

- Fixture volume file matching the published `.chunkvol` format. Prefer `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol`. This package may also keep a copy under its own fixtures if tests need a local path, with the same bytes and format.
- Truncated and scratch-world inputs from the chunk-sampler invalid fixtures, or equivalent files with the documented shape.
- `openTempStore()` from spec 01.

## Acceptance criteria

1. **Volume round trip.** `saveBlockVolume` then `getBlockVolume` returns the same seed, region, and copied bytes. `readVolumeFile` of `volumeLocation` succeeds after the original path is gone, with the same `contentHash`.
2. **Missing seed visibility.** `declareSeeds` with eight seeds, then save six volumes and one failure. `getExperiment` shows six finished, one failed, one missing.
3. **Later declaration keeps history.** A second `declareSeeds` with a different list keeps previously saved volumes and failures, adds newly declared seeds as missing, and leaves undeclared leftover seeds visible.
4. **Undeclared preview seed.** `saveBlockVolume` for a seed that was never declared succeeds and adds that seed as finished.
5. **Seed mismatch.** A volume file whose seed differs from the `seed` argument returns `seed-mismatch` and does not mark the seed finished.
6. **Invalid volume.** Unreadable, truncated, unknown-format, or scratch-world input returns the named permanent code and does not mark the seed finished.
7. **Volume conflict.** Saving the same finished seed again with a new idempotency key keeps the previous volume and returns `seed-volume-conflict`.
8. **Failure conflict.** Saving a volume for a previously failed seed returns `seed-failure-conflict` and leaves the failure in write history.
9. **Idempotent volume retry.** Repeat `saveBlockVolume` with the same key. The original `volumeId` returns and a second volume is not created.
10. **Seed string round trip.** A seed larger than `Number.MAX_SAFE_INTEGER`, stored as a decimal string, survives `declareSeeds`, `saveBlockVolume`, `saveSeedFailure`, `getExperiment`, and `getBlockVolume`.
11. **Cross-package boundary.** A volume record produced as a file by the sampler path, or by a fixture volume file with the documented shape, saves and reloads through this store. Do not fake the store in that test.
12. **List summary.** After six finished seeds of eight declared, `listExperiments` shows a seed-status summary such as `"6 of 8 seeds finished"`.
13. **Unknown experiment.** Volume and seed writes against an unknown experiment id return `experiment-not-found` and name the id.
14. **README.** This package README interface section includes the four operations this work order implements.

## Implementation checklist

The work is built and validated.

- [x] Implement `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, and `getBlockVolume`.
- [x] Read and summarize volumes through `chunk-sampler`, then copy volume bytes into the store.
- [x] Keep declared seeds visible as finished, failed, or missing.
- [x] Store and return seeds as decimal strings.
- [x] Refuse silent volume overwrite and silent failed-seed replacement with the named conflict codes.
- [x] Fill `getExperiment` seed tables and `listExperiments` seed-status summaries.
- [x] Run the acceptance criteria in this spec, including the real fixture volume file.
- [x] Update this package README interface section for these operations.
- [x] Mark this spec resolved only after implementation and validation succeed.

## Non-goals for this work order

- Generating chunks or running seed sweeps
- Drawing Block Volumes
- Replacing a saved volume or failed seed in place
- A cancelled-seed state distinct from missing
- Isolation Demo seed-table screens
- Watch events for volume writes, which spec 03 emits once these writes exist

## Resolution

Implemented `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, and `getBlockVolume` in `packages/datastore/experiment-store`. Volume saves read and summarize caller-supplied `.chunkvol` files or bytes through `chunk-sampler`, then copy the verified bytes to `{storePath}/experiments/{experimentId}/volumes/{volumeId}`. Declared seeds stay visible as finished, failed, or missing. Seeds remain decimal strings, including values above `Number.MAX_SAFE_INTEGER`. A second save of a finished seed with a new key returns `seed-volume-conflict`. A volume save for a previously failed seed returns `seed-failure-conflict`. Idempotent retries return the original volume id, including after the original working file is gone.

Validation: `make -C packages/datastore/experiment-store test` — 33 passed, 0 failed. The tests cover volume round trip after the original path is gone, missing-seed visibility, later declaration history, undeclared preview seeds, seed mismatch, invalid volumes, volume and failure conflicts, idempotent retry, 64-bit decimal seeds, the real `chunk-sampler` fixture volume, list summaries, unknown experiment ids, overlapping volume saves, `volumeBytes`, README operations, and the spec 01 library path.

Left for later specs: crash-recovery / watch / compaction proofs (03) and the Isolation Demo (04).
