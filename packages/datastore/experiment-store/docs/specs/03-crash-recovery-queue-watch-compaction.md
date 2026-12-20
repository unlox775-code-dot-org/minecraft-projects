Depends On: 01-store-library-save-get-list.md, 02-volume-and-seed-sweep-records.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:42Z
Product: packages/datastore/experiment-store

# 03 — Crash recovery, queue, watch/replay, and compaction yield

This work order proves and completes the customer-first durability machinery for every write and read from specs 01 and 02: the single-writer queue, held writes across process death, time-bounded retry, backpressure, `watchExperiments` with reconnect replay or gap report, sequence-gap visibility, background compaction yield, and `getStoreDiagnostics`.

The Isolation Demo Event Feed and Diagnostics simulations belong to `04-isolation-demo-inspector-and-demo-agent.md`. This spec makes the library behavior those screens will show.

This spec is resolved after crash recovery, the write queue, watch/replay, compaction yield, and diagnostics were built and the acceptance criteria passed.

## Goal

An accepted save is kept or retried until it is on disk, including across process death. Callers may overlap writes. Background compaction, retention, indexing, and logging yield to customer saves and reads. Subscribers receive durable events with sequence numbers, and a missing number stays visible as a gap.

## Customer-first durability invariants this work order must prove

These invariants are part of the public contract. Implementation must prove them with concurrency tests, fault-injection tests, and restart tests across the real store library. Isolated unit tests against fakes are not enough.

1. **Accept then keep.** Once `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, `updateNotes`, or `saveSessionPointer` accepts a request, the store holds that record and retries until it is durable, or returns a permanent error that names what failed.
2. **Single-writer queue per store path.** The store serializes durable writes for one store path. Callers may submit overlapping saves.
3. **Idempotent retries.** A retry with the same idempotency key returns the original experiment id, volume id, or pointer id.
4. **Sequence numbers and gaps.** Every durable write gets the next sequence number for that store, starting at `1`. `watchExperiments` and the write history show those numbers. A missing number stays visible as a gap.
5. **Time-bounded retry, not a single retry.** Transient failures retry with backoff. The caller-visible wait budget is 30 seconds. After that the call may return the last transient reason with `stillHeld: true`. The accepted write stays held until it is durable or a permanent error names what failed.
6. **Backpressure, not drop.** If the write queue is busy, the caller waits. The store does not drop the record and emit an error as a substitute for saving.
7. **Background work yields.** Compaction, retention, indexing, and logging wait behind customer saves and reads. They never cause a customer request to be rejected or a record to be discarded.
8. **Permanent loss is loud.** Permanent failure names the store path, experiment id, record kind (experiment, pack snapshot, volume, seed, note, or session pointer), and the time range of the failed write.
9. **Crash recovery.** If the process dies after accept and before durable write, restart finishes the held save or reports a permanent error naming the experiment and record.
10. **Sandbox isolation.** Writes to `<repository-root>/.local/experiment-store-sandbox` never change `<repository-root>/.local/experiment-store`.

Forbidden contracts: reject a customer request because background work is running; drop a record and emit an error as a substitute for saving; require callers to serialize; retry once then move on.

## Queue and held-write behavior

- One durable write queue exists per store path.
- Mutating calls wait until the write is durable, then return ids and `sequenceNumber`.
- While the Promise is pending, callers show saving.
- If the caller process dies after the store accepted a save, store restart finishes the held save or reports a named permanent error.
- Transient codes the store retries: `disk-busy`, `lock-wait`, `interrupted-copy`, `write-incomplete`, `store-restarting`.
- After the 30-second caller-visible budget, the call may return `{ ok: false, failure, stillHeld: true }` with the last transient reason. The write remains held.
- Permanent failure after hold names store path, experiment id, record kind, and time range.

## `watchExperiments`

- **Input:** `storePath`, subscription, optional `lastSeenSequenceNumber`
- **Action:** deliver saved and updated events after they are durable. First subscribe with no last-seen sequence delivers later durable events and the current last sequence number. Reconnect replays missed durable events or reports the gap
- **Output:** events `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, `session-pointer-saved`, each with sequence number
- **Concrete example:** after `saveBlockVolume` for seed `42`, subscribers receive `volume-saved` with that experiment id, seed, volume id, and sequence number

Events are at-least-once and fire after the write is durable. Subscribers treat sequence number plus experiment id as the minimum idempotent key, and may also use seed, volume id, or pointer id when present.

Recovery after reconnect or process start is `listExperiments`, `getExperiment` for the open id, and event replay from `lastSeenSequenceNumber`. A dedicated store snapshot is not required for the first implementation.

Background `watchExperiments` does not block a save or a read.

### Event payloads

| Event | When | Payload |
| --- | --- | --- |
| `experiment-saved` | a new experiment is durable | store path, experiment id, idea, sequence number, time |
| `experiment-updated` | notes or other experiment fields change and the change is durable | store path, experiment id, sequence number, time |
| `seeds-declared` | a seed list is durable | store path, experiment id, seed list, sequence number, time |
| `volume-saved` | a Block Volume is durable | store path, experiment id, seed, volume id, sequence number, time |
| `seed-failed` | a seed failure is durable | store path, experiment id, seed, reason, sequence number, time |
| `notes-updated` | notes are durable | store path, experiment id, sequence number, time |
| `session-pointer-saved` | a session pointer is durable | store path, experiment id, pointer id, sequence number, time |

Each payload also includes `storePath`, `experimentId`, `sequenceNumber`, and `time`.

## `listWriteHistory` gaps

`listWriteHistory` already exists from spec 01. This work order makes a missing sequence number visible as a gap in that read, matching `watchExperiments`.

## `getStoreDiagnostics`

- **Input:** `storePath`
- **Action:** read a secondary diagnostics snapshot
- **Output:** store path, last sequence number, write-queue depth, last retry and backoff, last transient error, compaction or index state, last idempotency key, last pointer or save outcome, and whether background work waited for customer work
- **Rules:** this read does not mutate the store. Transient read errors retry. Isolation Demo Diagnostics and Minecraft Lab Runtime Setup call this read.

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

## Test helpers this work order exports

Planning names, not frozen syntax:

- `enableStoreFaults(storePath, faults)` turns on delay, crash-after-accept, dropped watch subscriber, sequence gap, unreadable path, and compaction-during-save
- `crashStoreAfterAccept(storePath)` supports the crash-recovery proof
- `make -C packages/datastore/experiment-store test`

Faults include: delay a save, crash after accept, drop a watch subscriber, return a sequence gap, make the store path unreadable, and compact or index during save or read.

## Acceptance criteria

1. **Concurrent writers.** Two callers save different experiments at the same time. Both records appear. Neither caller had to serialize.
2. **Overlapping mixed writes.** A Fast Preview Lab-style `saveExperiment` overlapping a Minecraft Lab-style `saveSessionPointer` and a `listExperiments` read keeps every accepted write and returns the read.
3. **Crash during save.** Kill the process after accept and before durable write. On restart, the store finishes the held save or reports a permanent error naming the experiment and record.
4. **Crash during pointer save.** The same crash-recovery rule applies to `saveSessionPointer`.
5. **Held write after wait budget.** A transient disk failure retries with backoff. After 30 seconds the call may return the last transient reason with `stillHeld: true`, and the accepted write remains held.
6. **Backpressure.** A busy queue makes the caller wait. The record is kept.
7. **Background yield.** Run compaction or indexing while saves and reads arrive. No save is rejected. No saved record disappears. Reads still finish.
8. **Sequence gap.** If a write-log number is missing, `listWriteHistory` and `watchExperiments` show the gap.
9. **Watch after durable write.** After `saveBlockVolume` for seed `42`, a subscriber receives `volume-saved` with experiment id, seed, volume id, and sequence number. The event arrives after the write is durable.
10. **All seven events.** Durable `saveExperiment`, notes or other experiment-field change, `declareSeeds`, `saveBlockVolume`, `saveSeedFailure`, `updateNotes`, and `saveSessionPointer` each emit the matching event.
11. **Watch reconnect.** Drop a subscriber, then resubscribe with last-seen sequence. Replay or a named gap appears.
12. **First subscribe.** A first subscribe with no last-seen sequence delivers later durable events and the current last sequence number.
13. **Sandbox isolation.** Sandbox-path saves do not change the production store path.
14. **Diagnostics read.** `getStoreDiagnostics` returns queue depth, retry, compaction state, last sequence number, and whether background work waited for customer work, without mutating the store.
15. **Seed string on events.** A seed larger than `Number.MAX_SAFE_INTEGER` survives `watchExperiments` payloads as a decimal string.
16. **Real library.** These proofs call the real store library on a real store path. The store is not faked.
17. **README.** This package README interface section includes `watchExperiments`, `getStoreDiagnostics`, and the durability invariants this work order proves.

## Implementation checklist

- [x] Implement the single-writer queue, held writes, time-bounded retry, and backpressure for every mutating operation from specs 01 and 02.
- [x] Recover held writes after process death, or report a named permanent error.
- [x] Emit `watchExperiments` events with sequence numbers and reconnect replay or gap report.
- [x] Make `listWriteHistory` show sequence gaps.
- [x] Make background compaction and indexing yield to customer saves and reads.
- [x] Export `getStoreDiagnostics`, `enableStoreFaults`, and `crashStoreAfterAccept`.
- [x] Run the acceptance criteria, including concurrency, crash recovery, sandbox isolation, and watch reconnect.
- [x] Update this package README interface section to match the implemented durability contract.
- [x] Mark this spec resolved only after implementation and validation succeed.

## Non-goals for this work order

- Isolation Demo screens, banners, and labeled simulations
- `demo-agent`
- Changing the save, list, get, volume, or seed contracts from specs 01 and 02
- Multi-user sync or a network database
- Deleting production history

## Resolution

Implemented crash recovery, the single-writer queue, held writes, time-bounded retry, backpressure, `watchExperiments`, sequence-gap visibility, compaction yield, and `getStoreDiagnostics` in `packages/datastore/experiment-store`. Accepted writes persist to `held-writes.json` before the durable commit. Restart finishes a held save or reports a named permanent error. Callers may overlap writes. After the 30-second caller-visible wait a transient failure may return `stillHeld: true` while the write stays held. `watchExperiments` emits the seven durable events with sequence numbers; first subscribe returns the current last sequence number; reconnect replays missed events or reports a named gap. Background compaction and indexing wait for customer saves and reads. Seeds on events stay decimal strings.

Validation: `make -C packages/datastore/experiment-store test` — 49 passed, 0 failed. The tests cover concurrent writers, mixed overlapping writes, crash recovery for experiment and session-pointer saves, the 30-second held-write budget, backpressure, compaction during save and read, sequence gaps, all seven watch events, watch reconnect, first subscribe, sandbox isolation, diagnostics, 64-bit seed strings on events, README operations, and the spec 01 and 02 library paths.

Left for later specs: Isolation Demo inspector and `demo-agent` (04).
