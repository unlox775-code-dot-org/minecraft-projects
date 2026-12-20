# experiment-store

Keep saved Biome Ideas, pack snapshots, seeds, Block Volume records, preview notes, and Minecraft session history pointers so Fast Preview Lab and Minecraft Lab reopen the same Experiment.

**Kind:** datastore under `packages/`.
**Path:** `packages/datastore/experiment-store`

Apps are runnable. UI packages own reusable screens. Lib packages own behavior. This datastore package owns durable experiment data.

## Durable data

**Owns:** experiments, copied pack snapshots, declared seed lists, Block Volume records, failed-seed records, notes, session history pointers, the write log, and the durable write queue.

**Does not own:** downloaded Minecraft jars, live session processes, vanilla game data, Fast Preview drawings, or pack authoring.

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

## Interface

Node library. Every call takes one options object that includes `storePath` and returns a Promise of `{ ok: true, ... }` or `{ ok: false, failure }` with `class`, stable `code`, and named ids. Mutating calls return ids only after the write is durable. Seeds are decimal strings. The first durable sequence number is `1`. `listExperiments` with an empty filter returns newest first.

| Operation | Input | Output |
| --- | --- | --- |
| `saveExperiment` | store path, idea, pack snapshot folder, notes, idempotency key, Minecraft version, optional biome name | experiment id, sequence number, saved pack file list, `packSnapshotPath` |
| `saveBlockVolume` | store path, experiment id, decimal-string seed, volume record, idempotency key | volume id, sequence number |
| `declareSeeds` | store path, experiment id, decimal-string seed list, idempotency key | seed table, sequence number |
| `saveSeedFailure` | store path, experiment id, decimal-string seed, reason, idempotency key | sequence number, failed seed row |
| `updateNotes` | store path, experiment id, notes, idempotency key | sequence number, notes |
| `saveSessionPointer` | store path, experiment id, session pointer, idempotency key | pointer id, sequence number |
| `getExperiment` | store path, experiment id | full record, including launchable `packSnapshotPath`, seed table, and session pointers |
| `listExperiments` | store path, filter | experiment rows with seed-status summary, newest first |
| `getPackSnapshotFile` | store path, experiment id, file name | saved pack file contents |
| `getBlockVolume` | store path, volume id | volume record and store-owned location |
| `listWriteHistory` | store path, optional experiment id | write log with sequence numbers and visible gaps |
| `watchExperiments` | store path, subscription, last-seen sequence | saved and updated events with sequence numbers |
| `getStoreDiagnostics` | store path | queue depth, retry, compaction, last error |

Callers may overlap writes. This store serializes durable writes for one store path.

`packSnapshotPath` is `{storePath}/experiments/{experimentId}/pack/` and stays a Minecraft data-pack directory for the life of the Experiment. Minecraft Lab launches from that folder. Pack snapshots stay immutable after save.

Permanent codes include `store-path-missing`, `store-path-unreadable`, `experiment-not-found`, `experiment-corrupt`, `pack-snapshot-missing`, `pack-snapshot-unreadable`, `pack-snapshot-incomplete`, `volume-file-unreadable`, `invalid-volume`, `volume-not-found`, `seed-mismatch`, `pack-file-not-found`, `path-outside-snapshot`, `idempotency-conflict`, `seed-volume-conflict`, `seed-failure-conflict`, `invalid-session-pointer`, and `invalid-input`. Transient codes include `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, and `store-restarting`.

## Durability invariants

- An accepted save is kept or retried until it is on disk.
- Transient failures retry with backoff bounded by time. After a 30-second caller-visible wait, the write may still be held with `stillHeld: true`.
- Permanent failure names the store path, experiment id, record kind, and time range.
- Sequence numbers increase by one per durable write, starting at `1`. A gap stays visible.
- Background compaction, retention, indexing, and logging yield to saves and reads. They never reject a customer request or discard a record.
- Retrying the same idempotency key returns the original record.
- A declared seed with no volume and no failure remains missing on the seed table.
- Callers do not serialize writes. This store owns that concurrency.

## Isolation Demo

Store inspector. Safe default: real store, read-only. Test writes use the marked sandbox store.

```sh
make -C packages/datastore/experiment-store demo
make -C packages/datastore/experiment-store demo-agent
```

Focus inputs: store path, filter, experiment id, idea, pack snapshot, notes, seed list, seed, volume record, failure reason, session pointer, idempotency key, last-seen sequence.

Tabs: Experiments, Write History, Event Feed, Diagnostics.

Phase 05 completed the producer responses and updated this contract. Implementation waits until Phase 06. The initial spec stays `Spec Status: unresolved` until that implementation is built and validated.

See `docs/specs/20261219180913-initial-experiment-store.md`.
