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
- `apps/minecraft-lab` reads experiments and may write session history pointers
- Isolation Demo inspects a real store read-only and writes only to a marked sandbox

## Interface

Planning operations, not frozen syntax. Every call takes a store path.

| Operation | Input | Output |
| --- | --- | --- |
| `saveExperiment` | store path, idea, pack snapshot folder, notes, idempotency key | experiment id, sequence number, saved pack file list |
| `saveBlockVolume` | store path, experiment id, seed, volume record, idempotency key | volume id, sequence number |
| `declareSeeds` | store path, experiment id, seed list, idempotency key | seed table, sequence number |
| `saveSeedFailure` | store path, experiment id, seed, reason, idempotency key | sequence number, failed seed row |
| `updateNotes` | store path, experiment id, notes, idempotency key | sequence number, notes |
| `saveSessionPointer` | store path, experiment id, session pointer, idempotency key | pointer id, sequence number |
| `getExperiment` | store path, experiment id | full record, including seed table and session pointers |
| `listExperiments` | store path, filter | experiment rows with seed-status summary |
| `getPackSnapshotFile` | store path, experiment id, file name | saved pack file contents |
| `getBlockVolume` | store path, volume id | volume record and stored location |
| `listWriteHistory` | store path, optional experiment id | write log with sequence numbers and visible gaps |
| `watchExperiments` | store path, subscription, last-seen sequence | saved and updated events with sequence numbers |

Callers may overlap writes. This store serializes durable writes for one store path.

## Durability invariants

- An accepted save is kept or retried until it is on disk.
- Transient failures retry with backoff bounded by time.
- Permanent failure names the store path, experiment id, record kind, and time range.
- Sequence numbers increase by one per durable write. A gap stays visible.
- Background compaction, retention, indexing, and logging yield to saves and reads. They never reject a customer request or discard a record.
- Retrying the same idempotency key returns the original record.
- A declared seed with no volume and no failure remains missing on the seed table.

## Isolation Demo

Store inspector. Safe default: real store, read-only. Test writes use a marked sandbox store.

Launch: `make -C packages/datastore/experiment-store demo`

Focus inputs: store path, filter, experiment id, idea, pack snapshot, notes, seed list, seed, volume record.

Phase 03 completed the product spec. Implementation waits until Phase 06. The initial spec stays `Spec Status: unresolved` until that implementation is built and validated.

See `docs/specs/20261219180913-initial-experiment-store.md`.
