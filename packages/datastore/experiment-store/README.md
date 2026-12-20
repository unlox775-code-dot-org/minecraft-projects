# experiment-store

Keep saved Biome Ideas, pack snapshots, seeds, Block Volume records, preview notes, and Minecraft session history pointers so Fast Preview Lab and Minecraft Lab reopen the same Experiment.

**Kind:** datastore under `packages/`.
**Path:** `packages/datastore/experiment-store`

Apps are runnable. UI packages own reusable screens. Lib packages own behavior. This datastore package owns durable experiment data.

## Durable data

**Owns:** experiments, copied pack snapshots, declared seed lists, Block Volume records, failed-seed records, notes, session history pointers, the write log, and the durable write queue.

**Does not own:** downloaded Minecraft jars, live session processes, vanilla game data, Fast Preview drawings, or pack authoring.

Spec `01-store-library-save-get-list.md` implements experiment records, pack snapshots, notes, session history pointers, and the write log. Spec `02-volume-and-seed-sweep-records.md` implements declared seed lists, Block Volume records, failed-seed records, and `getBlockVolume`.

## Customers

- `apps/fast-preview-lab` writes and reads experiments
- `apps/minecraft-lab` reads experiments and writes session history pointers after a session started from a loaded Experiment
- Isolation Demo inspects a real store read-only and writes only to a marked sandbox

Phase 05 producer responses live in `customers/*.md`.

## Store paths

| Path | Value |
| --- | --- |
| Production default | `<repository-root>/.local/experiment-store` |
| Isolation Demo sandbox | `<repository-root>/.local/experiment-store-sandbox` |
| Tests / founder override | any caller-chosen `storePath` |

Fast Preview Lab and Minecraft Lab both open the production default unless Setup names another real store. Sandbox rows never mix unlabeled into a production path.

## Import

```js
import {
  saveExperiment,
  updateNotes,
  saveSessionPointer,
  declareSeeds,
  saveBlockVolume,
  saveSeedFailure,
  getExperiment,
  listExperiments,
  getPackSnapshotFile,
  getBlockVolume,
  listWriteHistory,
  watchExperiments,
  getStoreDiagnostics,
  openTempStore,
  enableStoreFaults,
  crashStoreAfterAccept,
} from "./index.js";
```

## Interface

Node library. Every call takes one options object that includes `storePath` and returns a Promise of `{ ok: true, ... }` or `{ ok: false, failure }` with `class`, stable `code`, and named ids. Thrown exceptions are not the contract. Mutating calls return ids only after the write is durable. Seeds are decimal strings. The first durable sequence number is `1`. An empty store has `lastSequenceNumber` `0`. `listExperiments` with an empty filter returns newest `updatedAt` first, then `savedAt`.

### Operations implemented by spec 01

| Operation | Input | Output |
| --- | --- | --- |
| `saveExperiment` | `storePath`, `idea`, `packSnapshotFolder`, `notes`, `idempotencyKey`, `minecraftVersion`, optional `biomeName` | `experimentId`, `sequenceNumber`, `savedPackFiles`, `packSnapshotPath`, `packSnapshotId`, `createdAt`, `updatedAt`, `loadable`, `missingReferences` |
| `updateNotes` | `storePath`, `experimentId`, `notes`, `idempotencyKey` | `sequenceNumber`, saved `notes` |
| `saveSessionPointer` | `storePath`, `experimentId`, `sessionPointer`, `idempotencyKey` | `pointerId`, `sequenceNumber` |
| `getExperiment` | `storePath`, `experimentId` | full record, including launchable `packSnapshotPath`, seed table, volume ids, session pointers oldest first |
| `listExperiments` | `storePath`, `filter` | experiment rows with `seedStatusSummary`, newest first |
| `getPackSnapshotFile` | `storePath`, `experimentId`, `fileName` | saved pack file contents and encoding |
| `listWriteHistory` | `storePath`, optional `experimentId` | write log with sequence numbers and visible gaps |

`saveExperiment` inventories the completed pack through `worldgen-files` `inspectPack` with no required biome name, then copies the listed files. Blind recursive copy is out of contract. A complete unloadable pack is saved with `loadable: false` and named `missingReferences`. A `write-incomplete` folder is held and retried. If `minecraftVersion` is omitted, the store records the vanilla-cache version when present, otherwise `current-targeted-release`.

`sessionPointer.seed` is a decimal string. `getExperiment` lists session pointers oldest first.

Callers may overlap writes. This store serializes durable writes for one store path.

`packSnapshotPath` is `{storePath}/experiments/{experimentId}/pack/` and stays a Minecraft data-pack directory for the life of the Experiment. Minecraft Lab launches from that folder. Pack snapshots stay immutable after save.

### Operations implemented by spec 02

| Operation | Input | Output |
| --- | --- | --- |
| `declareSeeds` | `storePath`, `experimentId`, `seedList` of decimal strings, `idempotencyKey` | `seedTable`, `sequenceNumber` |
| `saveBlockVolume` | `storePath`, `experimentId`, decimal-string `seed`, `volumeRecord`, `idempotencyKey` | `volumeId`, `sequenceNumber` |
| `saveSeedFailure` | `storePath`, `experimentId`, decimal-string `seed`, `reason`, `idempotencyKey` | `sequenceNumber`, updated `seedRow` |
| `getBlockVolume` | `storePath`, `volumeId` | `experimentId`, decimal-string `seed`, `region`, `generationDepth`, `blockCounts`, `generationTimeMs`, `volumeLocation`, `minecraftVersion`, `formatVersion`, `contentHash` |

`saveBlockVolume` reads and summarizes the caller-supplied volume through `chunk-sampler` `readVolumeFile` or `readVolumeBytes` and `summarizeBlockVolume`, then copies the verified bytes to `{storePath}/experiments/{experimentId}/volumes/{volumeId}`. Preferred input is `volumeFilePath`. `volumeBytes` is accepted as the alternative. Blind recursive copy is out of contract. This store does not call `generateBlockVolume`, `sweepSeeds`, or `generationEvents`.

The copied file remains a legal `chunk-sampler` `readVolumeFile` input after the original working path is gone, with the same `contentHash`. Reopen needs no JDK and no game files. `volumeLocation` is that store-owned path. Later edits to the caller's working volume file do not change the copy.

Published volume format this store copies, from `packages/lib/chunk-sampler`:

| Item | Value |
| --- | --- |
| Extension | `.chunkvol` |
| `formatVersion` | `1` |
| Encoding | UTF-8 JSON, one stable serialization from `writeVolumeFile` |
| `contentHash` | SHA-256 of the exact file bytes, lowercase hex, prefixed `sha256:` |
| Fixture volume | `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol` |

This store also keeps a same-bytes copy at `fixtures/volumes/fixture-default.chunkvol`.

`volumeRecord` fields: `region`, `generationDepth`, `volumeFilePath` or `volumeBytes`, `blockCounts`, `generationTimeMs`, `minecraftVersion`, `packSnapshotPath`, optional sampler `sequenceNumber`. The seed inside the file must match the `seed` argument.

Seed-table rules:

- `declareSeeds` records the requested list so seeds that have not arrived stay `missing`.
- A later declaration keeps previously saved volumes and failures, adds newly declared seeds as missing, and leaves undeclared leftover seeds visible.
- `saveBlockVolume` for a seed that was never declared succeeds and adds that seed as finished. `seed-not-declared` is not used.
- A declared seed with no volume and no failure remains `missing`.
- Saving the same finished seed again with a new idempotency key keeps the previous volume and returns `seed-volume-conflict`.
- A previously failed seed is not replaced; `saveBlockVolume` returns `seed-failure-conflict` and the failure remains in write history.
- Idempotent retry with the same key returns the original `volumeId` or the original declaration or failure outcome.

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

`listExperiments` rows keep `seedStatusSummary` such as `"6 of 8 seeds finished"` or `"no seeds declared"`.

Minecraft Lab reads seed tables so Start Session can offer tried seeds. Minecraft Lab does not need `getBlockVolume` to start a session. Fast Preview Lab reopens a finished seed with `getBlockVolume` and `readVolumeFile` of `volumeLocation`.

Overlapping volume saves during a sweep are queued by this store.

### Operations implemented by spec 03

| Operation | Input | Output |
| --- | --- | --- |
| `watchExperiments` | `storePath`, `subscription`, optional `lastSeenSequenceNumber` | durable events with sequence numbers; first subscribe returns the current last sequence number; reconnect replays missed events or reports a named gap |
| `getStoreDiagnostics` | `storePath` | store path, last sequence number, write-queue depth, last retry and backoff, last transient error, compaction or index state, last idempotency key, last pointer or save outcome, and whether background work waited for customer work |

`watchExperiments` delivers `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, and `session-pointer-saved` after the write is durable. Each payload includes `storePath`, `experimentId`, `sequenceNumber`, and `time`. Seeds on events stay decimal strings. Delivery is at least once. Subscribers treat sequence number plus experiment id as the minimum idempotent key. A missing sequence number stays visible as a gap. Background `watchExperiments` does not block a save or a read.

Recovery after reconnect or process start is `listExperiments`, `getExperiment` for the open id, and event replay from `lastSeenSequenceNumber`.

One durable write queue exists per store path. Callers may overlap writes. Mutating calls wait until the write is durable, then return ids and `sequenceNumber`. If the caller process dies after accept, store restart finishes the held save or reports a named permanent error. Transient codes the store retries: `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, `store-restarting`. After the 30-second caller-visible wait, the call may return `{ ok: false, failure, stillHeld: true }`. The accepted write stays held.

### Operations deferred to later specs

| Operation | Spec |
| --- | --- |
| Isolation Demo inspector and `demo-agent` | implemented by `04-isolation-demo-inspector-and-demo-agent.md` |

### Error codes

Permanent codes: `store-path-missing`, `store-path-unreadable` (`store-unreadable` is the same failure), `experiment-not-found`, `experiment-corrupt`, `pack-snapshot-missing`, `pack-snapshot-unreadable`, `pack-snapshot-incomplete`, `pack-file-not-found`, `path-outside-snapshot`, `idempotency-conflict`, `invalid-session-pointer`, `invalid-input`, `volume-file-unreadable`, `invalid-volume`, `volume-not-found`, `seed-mismatch`, `seed-volume-conflict`, and `seed-failure-conflict`.

`invalid-input` covers a malformed seed string. chunk-sampler read refusals map onto store failures: missing path is `volume-file-unreadable`; truncated, unknown format, unknown `formatVersion`, or scratch world is `invalid-volume`. The seed is not marked finished.

Transient codes: `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, and `store-restarting`.

## Durability invariants

- An accepted save is kept or retried until it is on disk.
- Transient failures retry with backoff bounded by time. After a 30-second caller-visible wait, the write may still be held with `stillHeld: true`.
- Permanent failure names the store path, experiment id, record kind, seed when present, and time range.
- Sequence numbers increase by one per durable write, starting at `1`. A gap stays visible.
- Background compaction, retention, indexing, and logging yield to saves and reads. They never reject a customer request or discard a record.
- Retrying the same idempotency key returns the original record.
- Callers do not serialize writes. This store owns that concurrency.
- Pack snapshots stay immutable after save. A changed idea is a new experiment.
- A declared seed with no volume and no failure remains missing.
- Saved volumes are not silently overwritten. Failed seeds are not silently replaced.
- Writes to one `storePath` never change another `storePath`.
- If the process dies after accept and before durable write, restart finishes the held save or reports a permanent error naming the experiment and record.
- `watchExperiments` and `listWriteHistory` show sequence numbers. A missing number stays visible as a gap.
- Sandbox-path writes never change the production store path.

## Test helpers

- `openTempStore()` opens a caller-owned temporary store path and returns `{ storePath, close() }`.
- `enableStoreFaults(storePath, faults)` turns on delay, crash-after-accept, dropped watch subscriber, sequence gap, unreadable path, transient disk failure, and compaction during save or read.
- `crashStoreAfterAccept(storePath)` arms the next accepted write to persist the hold and then exit, so restart recovery can be proved.
- Fixture packs under this package, JSON and `pack.mcmeta` only:
  - `fixtures/complete-hill-pack/`
  - `fixtures/unloadable-missing-feature/`
  - `fixtures/write-incomplete/`
- Fixture volumes, same bytes and format as `chunk-sampler`:
  - `fixtures/volumes/fixture-default.chunkvol` (seed `"42"`)
  - `fixtures/volumes/fixture-64bit-seed.chunkvol` (seed `"9007199254740993"`)
  - `fixtures/volumes/truncated.chunkvol`
- `fixtureVolumePath()`, `fixture64BitVolumePath()`, `truncatedVolumePath()`, and `scratchWorldFixturePath()` name the published `chunk-sampler` fixtures.

```sh
make -C packages/datastore/experiment-store test
```

## Isolation Demo

Store inspector. Safe default: real store, read-only, on `<repository-root>/.local/experiment-store`. Test writes use the marked sandbox store at `<repository-root>/.local/experiment-store-sandbox`. The banner reads **REAL STORE — READ ONLY** until the operator switches to **SANDBOX — TEST WRITES**. Sandbox rows are labeled **sandbox**. Reset restores the read-only real-store view and leaves store files on disk. Reset sandbox clears only the sandbox path after confirmation.

```sh
make -C packages/datastore/experiment-store demo
make -C packages/datastore/experiment-store demo-agent
```

`demo` starts the local web inspector and prints the URL. First URL is `http://127.0.0.1:8766/` unless that port is taken. `demo-agent` lists and opens the same records with no browser. Safe default: production store path, read-only, empty filter. Sandbox writes through `demo-agent` require `--sandbox` and stay on the marked sandbox path.

Focus inputs: store path, filter, experiment id, idea, pack snapshot, notes, seed list, seed, volume record, failure reason, session pointer, idempotency key, last-seen sequence.

Tabs: Experiments, Write History, Event Feed, Diagnostics.

The demo calls the public store library. It keeps no second private database and does not launch Fast Preview Lab or Minecraft Lab.

See `docs/specs/01-store-library-save-get-list.md`, `docs/specs/02-volume-and-seed-sweep-records.md`, `docs/specs/03-crash-recovery-queue-watch-compaction.md`, and `docs/specs/04-isolation-demo-inspector-and-demo-agent.md`.
