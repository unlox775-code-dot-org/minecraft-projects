Depends On: 01-runtime-cache-and-volume-format.md, 02-generate-block-volume.md
Cross-Product Depends On: packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:48Z
Product: packages/lib/chunk-sampler

# 03 — Sweep, queue, hold, cancel, and events

This work order adds seed sweep, the shared generation queue, volume hold/release, cancel, request snapshots, and sequenced `generationEvents`. It depends on runtime/volume format from `01-runtime-cache-and-volume-format.md` and one-seed generate from `02-generate-block-volume.md`.

The Isolation Demo belongs to `04-isolation-demo-and-demo-agent.md`. Soak belongs to `05-soak-and-owned-checks.md`.

Planning operation names below are contracts for later implementation. They are not frozen syntax.

## Goal of this spec

A caller or an AI agent can:

- `sweepSeeds(...)` and receive one Block Volume per seed, each labeled with its seed id and a sweep sequence number;
- issue generate and sweep without serializing, including Generate during Sweep;
- observe progress through sequenced events and recover state after a missed event;
- cancel remaining work without losing finished seeds or unreceived volumes.

## Names added in this spec

- **Seed Sweep** — the same pack generated on many seeds. The output is one Block Volume per seed.
- **Request id** — an identifier this package assigns when it accepts a generate or sweep request, so a later event or result can be matched to that request.
- **Sweep sequence number** — a rising integer `1..N` on each seed result inside one sweep, in `seedList` order, so a missing seed is visible. These numbers are per sweep. They are not the process-global event sequence.
- **Event sequence number** — a process-global rising integer on each `generationEvents` emission, starting at `1`, so a missed event is visible.

## Customer-first rules

These rules are part of the public contract.

- A generate or sweep request is accepted when the inputs are well-formed. Acceptance returns a request id or sweep id. The request then finishes or fails with a named reason.
- The package owns concurrency. Callers do not serialize generate calls. Generate and Sweep share one generation queue. A new request is queued if generation is already running.
- First-version queue capacity is 32 queued-or-running requests. When the queue is full, the call waits until a slot is free or until the caller’s `waitTimeoutMs` (default 30 seconds). A time-limit wait returns transient `busy` and leaves already-accepted work running.
- Background cache cleanup, scratch-world deletion, and log rotation yield to generate, sweep, inspect, volume-file read, and result delivery. They never reject a customer request and never discard a finished Block Volume the caller has not yet taken. They never delete or rewrite a caller-chosen `.chunkvol` file.
- A finished Block Volume stays available to the caller until the caller has received it, or until a later `releaseVolume(requestId)` after that receipt. Silent drop is forbidden. A new generate does not discard a volume the caller is still holding.
- Seed-sweep results carry seed ids and sweep sequence numbers. A missing seed stays visible as a gap. The package does not skip a seed and continue as if the sweep were complete.
- Transient failures retry with backoff bounded by time, not by a count of one. Permanent failures name the pack folder, seed, and region.
- Permanent, transient, and setup classes are explicit on every failure result.
- Volume-file reads may overlap. Callers are not asked to serialize `readVolumeFile` with generation.
- Default worker bound: 2 concurrent Minecraft generators, configurable, never more than CPU count.

Holding every unreleased finished volume uses memory. First-slice regions are capped, and `releaseVolume` after draw-or-write is the caller’s receipt. The package still refuses to drop an unreceived volume to save memory.

Hold lifetime is in-process. This package owns no durable experiment store. After a restart, Fast Preview Lab reopens volumes from experiment-store files, not from the sampler hold table.

## Pack preflight

Pack preflight is required on every sweep, the same `inspectPack` path spec `02-` uses for generate. An unloadable or missing pack is a named sweep failure. One seed’s generator failure does not cancel the other seeds.

## `sweepSeeds`

```text
sweepSeeds({ minecraftVersion, cachePath, packFolder, seedList, region, generationDepth, idempotencyKey?, waitTimeoutMs? })
  -> { ok: true, sweepId, status: "accepted" | "queued",
       seeds: [{ seed, sequenceNumber, requestId }] }
```

- `sequenceNumber` runs `1..N` in `seedList` order.
- Seeds are decimal strings.
- Default Isolation Demo / Fast Preview Lab list: eight sequential seeds starting at the current seed, same region and depth as Preview. Library callers must pass `seedList` and `region`.
- One seed’s failure does not cancel the others. The failed seed names pack folder, seed, and region.
- A missing sequence number stays visible. The sweep is not complete while a sequence is absent.
- Callers do not assemble a sweep from eight independent `generateBlockVolume` calls. This package owns per-seed sequencing.
- Optional `idempotencyKey` follows the same in-process rule as generate.
- Optional `waitTimeoutMs` defaults to 30 seconds when the queue is full.

## Request state, cancel, hold, release

```text
getGenerationRequest(requestId)
  -> {
    requestId, sweepId?, seed, packFolder, region, generationDepth,
    status: "queued" | "running" | "finished" | "failed" | "cancelled",
    sequenceNumber?,
    volume?,
    summary?,
    failure?
  }
```

Unknown `requestId` is permanent `unknown-request`. `volume` is present when finished and still held.

```text
getGenerationSnapshot()
  -> {
    lastEventSequenceNumber,
    inFlight: [{ requestId, sweepId?, seed, status }],
    heldVolumes: [{ requestId, seed }],
    queueDepth
  }
```

Readiness on reconnect is `getRuntimeStatus` from spec `01-`. Missed events replay from the in-process log when the subscriber reconnects with `lastSequenceNumber`. `getGenerationRequest` remains the per-request recovery path.

`cancelGeneration(requestIdOrSweepId)` stops that request or remaining sweep seeds and leaves already-finished sweep seeds intact. `cancelSweep(sweepId)` is an alias. Unknown id is permanent. A request that already finished stays finished and its volume stays held. Cancelled remaining seeds are labeled cancelled, not missing and not failed.

`releaseVolume(requestId)` tells the package the caller has taken the finished volume. Release is called only after the caller has received the volume. Release before delivery is refused with `volume-not-delivered`. Unknown request id is permanent. Background scratch cleanup does not release a held volume.

## Events

`generationEvents({ lastSequenceNumber? })` delivers volume-ready, volume-failed, and sweep-progress events.

| Event | When | Payload |
| --- | --- | --- |
| `sweep-progress` | A request is queued, starts, or a sweep seed advances | event sequence number, request id, sweep id if any, seed, sweep sequence number, status, pack folder, region |
| `volume-ready` | A Block Volume finished and is held for the caller | event sequence number, request id, seed, region, sweep sequence number, volume summary; held volume via `getGenerationRequest` |
| `volume-failed` | A request failed permanently or exhausted transient retries | event sequence number, request id, seed, region, sweep sequence number, pack folder, failure class, code, and named reason |

Event sequence numbers are process-global, start at `1`, and increase by one. A subscriber that reconnects with the last seen number can ask for replay of the in-process log. A gap names the missing sequence range.

`generationEvents` are notifications. experiment-store does not use them as the save trigger.

## Failure classes and codes added by this spec

| Class | Codes | Delivery |
| --- | --- | --- |
| Permanent | `unknown-request`, `volume-not-delivered`, plus generate permanent codes from spec `02-` on each failed seed | Name pack, seed, region, or request id, and reason |
| Transient | `busy`, plus generator crash, cache temporarily unreadable, `io-busy` | Retry with backoff bounded by time. After the time budget, return the last transient reason and keep the request record |
| Setup | `missing-jdk`, `missing-game-files`, `eula-needed` | A sweep issued while setup is incomplete is accepted, then fails with the setup name if readiness cannot be reached inside the time budget |

Sweep failure object includes optional `sweepId` and `sequenceNumber`.

## Interface inventory for this spec

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `sweepSeeds` | Fast Preview Lab, Isolation Demo | Pack folder, seed list of decimal strings, region, generation depth | Accepted sweep id; seeds with sweep sequence `1..N`; then one result per seed | Same reads as generate. Writes no experiment record | One seed failure does not cancel the other seeds. The failed seed names pack, seed, and region. A missing sequence number stays visible. Cancel stops remaining queued seeds and keeps finished ones |
| `generationEvents` | Fast Preview Lab, Isolation Demo | Subscription, optional last seen event sequence number | Stream of `volume-ready`, `volume-failed`, `sweep-progress`, each with event sequence number, request id, and seed | None | Reconnect with the last sequence number replays the in-process log. A gap names the missing sequence range. First event sequence number is `1` |
| `getGenerationRequest` | Fast Preview Lab, Isolation Demo, agent path | Request id | Status plus Block Volume or named failure | Reads the in-process request table | Unknown request id is permanent `unknown-request` |
| `getGenerationSnapshot` | Fast Preview Lab, Isolation Demo, agent path | none | last event sequence, in-flight requests, held volumes, queue depth | Reads in-process state | none beyond process failure |
| `cancelGeneration` | Fast Preview Lab, Isolation Demo | Request id or sweep id | Cancelled, with finished sweep seeds listed | Changes in-process request state. Does not delete finished volumes the caller has not taken | Unknown id is permanent. A request that already finished stays finished |
| `releaseVolume` | Any generate caller | Request id | Released | Drops the in-process hold on that finished volume after the caller has received it | Unknown request id is permanent. Release before the caller has received the volume is refused with `volume-not-delivered` |

`generateBlockVolume` from spec `02-` now shares this queue, hold table, and event log.

## Internal telemetry

- request accepted, queued, started, finished, failed, cancelled;
- retry attempts and backoff delay;
- time spent generating each seed;
- queue depth;
- event sequence numbers and any reported gap.

## README update owned by this spec

After this spec’s operations exist, update `packages/lib/chunk-sampler/README.md` with the implemented library interface, structured-result contract, fixture paths, queue/hold rules, and stable failure codes. Launch commands for the Isolation Demo are added in spec `04-`. This resplit job does not edit the README; the implementation run for this spec does.

## Acceptance criteria

Prove these across the real package boundary, not only against fakes. Isolated unit tests against fakes are not enough for queue, hold, and cancel.

1. **Depends on 01 and 02.** Runtime, volume format, and one-seed generate still pass.
2. **Queue.** Two generate calls in a row are both accepted. The second waits and then finishes. Neither is dropped. A Generate issued during a sweep is queued on the same queue.
3. **Queue full.** When 32 queued-or-running requests are already present, a new call waits until a slot is free or until `waitTimeoutMs` (default 30 seconds). A timed-out wait returns transient `busy` and leaves already-accepted work running.
4. **Sweep completeness.** `sweepSeeds` for eight seeds returns eight sweep sequence numbers `1..8`. Killing one seed’s generator marks that seed failed with pack, seed, and region named. The other seeds still finish.
5. **Missing sequence stays visible.** A sweep is not reported complete while a sequence number is absent.
6. **Cancel.** Cancel during a sweep leaves finished seeds available and stops queued seeds. Cancelled remaining seeds are labeled cancelled.
7. **Hold.** A second generate does not discard the previous finished volume until `releaseVolume`. Release before delivery returns `volume-not-delivered`. After receipt, `releaseVolume` succeeds.
8. **Background yield.** Cache cleanup or scratch deletion running during generate or sweep does not reject the call and does not discard a finished volume the caller has not taken. A concurrent `readVolumeFile` of a caller-chosen `.chunkvol` still succeeds.
9. **Events.** The first event sequence number is `1`. Events increase by one. `sweep-progress`, `volume-ready`, and `volume-failed` carry the documented payload fields.
10. **Event gap.** A subscriber that skips a sequence number can detect the gap from the next event or from replay. Reconnect with the last seen number replays the in-process log.
11. **Snapshot recovery.** `getGenerationSnapshot` returns last event sequence, in-flight requests, held volumes, and queue depth. `getGenerationRequest` returns the held volume for a finished request. Unknown request id is `unknown-request`.
12. **Worker bound.** Default concurrent Minecraft generators is 2, configurable, never more than CPU count.
13. **README.** The package README lists the implemented interface and stable failure codes.
14. Leave this spec `Spec Status: unresolved` until implementation and the acceptance criteria above have passed. Then mark it resolved and add a Resolution section.

## Out of scope for this spec

- Isolation Demo page, banners, simulations, and `demo-agent` commands.
- Customer-first soak long run (spec `05-`).
- Starting the Minecraft client or entering spectator.
- Saving experiments.
- Fast Preview Lab 3D drawing.

## Resolution

Resolved on 2026-12-20 after implementing sweep, the shared generation queue, hold/release, cancel, snapshots, and sequenced events in `packages/lib/chunk-sampler`.

The package entry `index.js` now also exports async `sweepSeeds`, `getGenerationRequest`, `getGenerationSnapshot`, `getSweepStatus`, `cancelGeneration`, `cancelSweep`, `releaseVolume`, `generationEvents`, `getGenerationEvents`, `detectGenerationEventGap`, and `getGenerationWorkerBound`. `generateBlockVolume` shares the same queue, hold table, and event log. Queue capacity is 32 queued-or-running requests. A full queue waits until a slot is free or `waitTimeoutMs` (default 30 seconds), then returns transient `busy` and leaves accepted work running. Default worker bound is 2 concurrent Minecraft generators, configurable with `CHUNK_SAMPLER_WORKER_BOUND`, never more than CPU count.

`sweepSeeds` returns sweep sequence numbers `1..N` in `seedList` order. One seed’s generator failure does not cancel the other seeds. A missing sequence stays visible through `getSweepStatus`, and the sweep is not complete while a sequence is absent. Cancel stops remaining sweep seeds, leaves finished seeds held, and labels cancelled seeds cancelled. A finished volume stays held until the caller has received it and then calls `releaseVolume`. Release before delivery returns `volume-not-delivered`. `generationEvents` sequence numbers are process-global, start at `1`, and increase by one. Reconnect with `lastSequenceNumber` replays the in-process log. A gap names the missing sequence range.

Validation: `make -C packages/lib/chunk-sampler test` — 36 tests, 36 passed, 0 skipped.

1. Spec `01-` and `02-` runtime, volume format, and one-seed generate still passed.
2. Two generate calls in a row were both accepted; the second waited and finished. A Generate issued during a sweep was queued on the same queue.
3. With 32 queued-or-running requests, a new call waited until `waitTimeoutMs` and returned transient `busy`. Already-accepted work kept running.
4. An eight-seed sweep returned sequence numbers `1..8`. Killing seed `"43"` marked that seed failed with pack, seed, and region named. The other seeds finished.
5. A sweep was not complete while a sequence number was absent.
6. Cancel during a sweep left finished seeds available and labeled remaining seeds cancelled.
7. A second generate did not discard the previous finished volume until `releaseVolume`. Release before delivery returned `volume-not-delivered`. After receipt, `releaseVolume` succeeded.
8. Cache cleanup during sweep did not reject the call, did not discard a held volume, and a concurrent `readVolumeFile` of a caller-chosen `.chunkvol` succeeded.
9. The first event sequence number was `1`. Events increased by one. `sweep-progress`, `volume-ready`, and `volume-failed` carried the documented payload fields.
10. A skipped sequence number was a named gap. Reconnect with the last seen number replayed the in-process log.
11. `getGenerationSnapshot` returned last event sequence, in-flight requests, held volumes, and queue depth. `getGenerationRequest` returned the held volume. Unknown request id was `unknown-request`.
12. Default concurrent Minecraft generators was 2, configurable, never more than CPU count.
13. The package README lists the implemented interface and stable failure codes.

Left for later numbered specs: Isolation Demo / `demo-agent` (`04-`) and soak (`05-`).
