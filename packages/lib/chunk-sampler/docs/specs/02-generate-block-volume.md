Depends On: 01-runtime-cache-and-volume-format.md
Cross-Product Depends On: packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:48Z
Product: packages/lib/chunk-sampler

# 02 — One `generateBlockVolume` through Minecraft’s generator

This work order adds one-seed generation. It depends on the runtime, cache, fixtures, inspect helpers, and `.chunkvol` format from `01-runtime-cache-and-volume-format.md`.

Sweep, the shared generation queue, hold/release, cancel, and `generationEvents` belong to `03-sweep-queue-hold-cancel-events.md`. The Isolation Demo belongs to `04-isolation-demo-and-demo-agent.md`. Soak belongs to `05-soak-and-owned-checks.md`.

Planning operation names below are contracts for later implementation. They are not frozen syntax.

## Goal of this spec

`generateBlockVolume(...)` returns a Block Volume for one pack, one seed, and one region, using Minecraft’s own generator, with no Minecraft client window.

The founder job this package serves: see the generated blocks quickly, without waiting for the Minecraft client.

## Boundaries

This spec:

- reads a Biome Pack folder that the caller names, after a worldgen-files generation preflight;
- runs Minecraft’s own generator for that pack and seed;
- cuts the requested region out of that generated land;
- returns a Block Volume and a named failure when generation cannot finish.

This spec does not:

- write or explain a Biome Pack;
- start a Minecraft client or dedicated server, or enter spectator;
- implement `sweepSeeds`, the 32-slot shared queue, hold/`releaseVolume`, cancel, or `generationEvents` (those are spec `03-`);
- build the Isolation Demo;
- keep the long-term experiment list;
- redistribute Minecraft jars.

This spec may run one generator at a time. Callers still do not serialize. A second well-formed generate issued while the first is running is accepted and waits; it is not rejected. Spec `03-` then publishes the shared queue capacity, sweep sharing, hold table, and events.

## Customer-first rules for one generate

- A generate request is accepted when the inputs are well-formed. Acceptance returns a request id. The request then finishes or fails with a named reason.
- The package owns concurrency. Callers do not serialize generate calls. Callers are not asked to serialize Generate behind Prepare.
- A generate issued while setup is incomplete is still accepted, then fails with the setup name if readiness cannot be reached inside the time budget.
- Transient failures retry with backoff bounded by time, not by a count of one. Permanent failures name the pack folder, seed, and region.
- Permanent, transient, and setup classes are explicit on every failure result.
- A failed generate does not return an empty volume marked successful.
- Background cache cleanup, scratch-world deletion, and log rotation yield to generate, inspect, volume-file read, and result delivery. They never reject a generate request and never discard a finished Block Volume the caller has not yet taken. They never delete or rewrite a caller-chosen `.chunkvol` file.
- Scratch world folders used while Minecraft generates are runtime artifacts. They are deleted or reused after the volume is copied out. They are not the experiment authority.
- This package owns no durable experiment store. Durability of saved experiments is the store’s job. This package’s durability job is: accept the request, finish or fail it with a named reason, and deliver the volume or the named failure to the caller without silent loss.

Spec `03-` adds: queue capacity 32, `waitTimeoutMs`, hold until `releaseVolume`, and sequenced events. Until spec `03-` lands, a finished volume from this spec remains available to the caller that requested it.

## Pack preflight

Pack preflight is required on every generate. This package imports `packages/lib/worldgen-files` and calls the shared inspection `inspectPack(minecraftVersion, packFolder)` with biome name optional. Planning alias: `inspectPackForGeneration`.

`inspectPack` returns `loadable`, `completeForGenerator`, `packContentHash`, `generationSource`, missing references, and a named failure when the pack cannot load. Generation does not start from a half-written folder. An unloadable or missing pack is a named generate failure.

Vanilla generation uses the worldgen-files vanilla generation token (`vanilla:<minecraftVersion>` from `getVanillaGenerationSource`). The vanilla card cache is not a generation pack folder. Until that token is available from the worldgen-files numbered spec, a missing vanilla source is a named setup or pack failure.

If worldgen-files publishes a pack-hash algorithm, record that published `packContentHash` on the volume. Otherwise record SHA-256 of sorted relative paths plus file bytes of the completed pack folder at generation time, lowercase hex, prefixed `sha256:`.

If the pack folder changes after preflight and before generation finishes, fail with permanent `pack-changed` naming pack, seed, and region.

## `generateBlockVolume`

```text
generateBlockVolume({ minecraftVersion, cachePath, packFolder, seed, region, generationDepth, idempotencyKey?, waitTimeoutMs? })
  -> { ok: true, requestId, status: "accepted" | "queued", seed, packFolder, region }
```

Later the request finishes as a Block Volume or a named failure. Completion in this spec may be observed by waiting on the accepted request. Spec `03-` adds `generationEvents` and `getGenerationRequest`.

Rules:

1. Well-formed input is accepted immediately and returns a request id.
2. The call is not rejected because another volume is still finishing.
3. `region` is `{ originX, originY, originZ, sizeX, sizeY, sizeZ }`. Library callers must pass a region. Omitting it is permanent `region-invalid`.
4. Library callers must pass a seed as a decimal string.
5. Default generation depth: `blocks`. Unknown depth is permanent `generation-depth-unknown`.
6. First-version maximum region is 64×128×64 blocks. A larger box returns permanent `region-too-large` and does not hang.
7. Optional `idempotencyKey`: retrying the same key while the original request is still known in this process returns the original request id. A second founder Generate click without a reused key is a new request. After process restart, the in-process key table is gone.
8. `waitTimeoutMs` default is 30 seconds when a later queue wait is needed. Spec `03-` owns the full-queue `busy` contract. This spec must not drop a well-formed request.
9. Generation uses Minecraft’s own generator. Vanilla seed maps load vanilla rules only. No Minecraft client window opens.
10. Default worker bound for the package is 2 concurrent Minecraft generators, configurable, never more than CPU count. This spec may use one worker. Spec `03-` uses the bound for overlapping generate and sweep work.

Default first-demo region, used only when the Isolation Demo or `demo-agent --region default` names no other box: size 32 by 64 by 32 blocks, origin at X=-16, Y=-32, Z=-16. That default is documented here so spec `04-` can use it. Library callers still must pass a region.

## Block Volume returned by generate

Every finished volume carries the fields published in spec `01-`, plus:

- `requestId`;
- `packFolder` actually generated;
- `packContentHash`;
- `generationSource` when known;
- `minecraftVersion`;
- `seed` as a decimal string;
- `region`;
- `generationDepth`;
- `generationTimeMs`;
- block ids for every cell in the region.

`readBlock` answers match the region size and `getBlockGrid`. `writeVolumeFile` then `readVolumeFile` round-trips the same blocks and the same `contentHash`.

After runtime is ready, the default origin box is expected to finish in seconds to a few tens of seconds on a typical development machine. No millisecond SLA.

## Failure classes and codes for generate

Every failure names pack folder, seed, and region when those exist.

| Class | Codes | Delivery |
| --- | --- | --- |
| Permanent | `pack-missing`, `pack-failed-to-load`, `pack-incomplete`, `version-mismatch`, `pack-changed`, `region-invalid`, `region-too-large`, `generation-depth-unknown` | Name pack, seed, region, and reason. Do not retry the same inputs as if they might succeed |
| Transient | generator crash, cache temporarily unreadable, runtime not ready yet, `io-busy` | Retry with backoff bounded by time. After the time budget, return the last transient reason and keep the request record |
| Setup | `missing-jdk`, `missing-game-files`, `eula-needed` | Same as readiness. A generate call while setup is incomplete is accepted, then fails with the setup name if readiness cannot be reached inside the time budget |

Failure object shape, also used later by experiment-store `saveSeedFailure`:

```text
{
  class: "permanent" | "transient" | "setup",
  code,
  reason,
  packFolder,
  seed,
  region,
  requestId?
}
```

## Interface inventory for this spec

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `generateBlockVolume` | Fast Preview Lab, Isolation Demo, later Minecraft Lab for pre-generate | Pack folder, seed string, region, generation depth, optional idempotency key and wait timeout | Accepted request id immediately; later a Block Volume | Reads the pack folder and the game-file cache. Writes only runtime scratch, then the in-memory or caller-held volume. Writes no experiment record | Permanent pack/region/depth codes. Transient generator/cache/`busy`. Setup readiness codes. Every failure names pack folder, seed, and region |

Inspect, runtime, and volume-file operations from spec `01-` remain on the public surface.

## Internal telemetry for this spec

Visible later in the Isolation Demo Details tab and in process logs:

- request accepted, started, finished, failed;
- pack preflight hash, loadable result, and missing ids;
- generator process start and exit;
- retry attempts and backoff delay;
- scratch world path and whether it was cleaned;
- time spent generating the seed.

Telemetry explains what the package did. It is not a substitute for the Block Volume.

## Acceptance criteria

Prove these across the real package boundary, not only against fakes.

1. **Depends on 01.** Runtime readiness, fixtures, inspect helpers, and `.chunkvol` round-trip from spec `01-` still pass.
2. **One volume.** With a real or fixture pack, seed `"42"`, and the default region, `generateBlockVolume` returns a Block Volume whose `readBlock` answers match the region size and `getBlockGrid`. `writeVolumeFile` then `readVolumeFile` round-trips the same blocks and the same `contentHash`.
3. **No client window.** Generation does not open a Minecraft client window.
4. **Minecraft’s generator.** The volume is produced by Minecraft’s generator for that pack and seed at generation depth `blocks`. Spec `05-` records the later Minecraft Lab comparison. A volume that is not Minecraft’s generator output fails this spec.
5. **Preflight.** A missing pack folder returns a permanent failure naming that folder, the seed, and the region. No empty volume is returned as success. An unloadable pack fails with pack folder, seed, region, and the named missing id.
6. **Region cap.** A region larger than 64×128×64 returns permanent `region-too-large`. An omitted library region returns permanent `region-invalid`.
7. **Setup during generate.** A generate issued while JDK, game files, or EULA are missing is accepted, then fails with the matching setup name if readiness cannot be reached inside the time budget.
8. **Transient retry.** A forced generator crash retries with time-bounded backoff, then either succeeds or returns a named transient-exhausted failure. The request record remains readable.
9. **Background yield.** Cache cleanup or scratch deletion running during generate does not reject the generate call and does not discard the finished volume.
10. **64-bit seed.** Seed `"9007199254740993"` survives generate, `writeVolumeFile`, `readVolumeFile`, and `summarizeBlockVolume` unchanged as a decimal string.
11. **Idempotency.** Retrying the same `idempotencyKey` while the original request is still known returns the original request id. Two Generate calls without a reused key are two requests.
12. **Callers do not serialize.** A second well-formed generate issued while the first is running is accepted and later finishes or fails with a named reason. Neither request is dropped.
13. Leave this spec `Spec Status: unresolved` until implementation and the acceptance criteria above have passed. Then mark it resolved and add a Resolution section.

## Out of scope for this spec

- `sweepSeeds` and sweep sequence numbers `1..N`.
- Shared queue capacity 32, Generate-during-Sweep, `busy` after `waitTimeoutMs`.
- Hold until `releaseVolume`, `getGenerationRequest`, `getGenerationSnapshot`, `cancelGeneration`.
- `generationEvents` and event-sequence gap detection.
- Isolation Demo and `demo-agent`.
- Customer-first soak.
- Starting the Minecraft client or entering spectator.
- Saving experiments.

## Resolution

Resolved on 2026-12-20 after implementing one-seed `generateBlockVolume` in `packages/lib/chunk-sampler`.

The package entry `index.js` now also exports async `generateBlockVolume`, `waitForGenerationRequest`, `getGenerationTelemetry`, `DEFAULT_REGION`, and `MAX_REGION`. Spec `03-` still owns `sweepSeeds`, the 32-slot shared queue, hold/`releaseVolume`, cancel, `getGenerationRequest`, and `generationEvents`. Until then, completion is observed with `waitForGenerationRequest`. A finished volume stays available to the caller that requested it.

`generateBlockVolume` accepts well-formed input immediately and returns `{ requestId, status: "accepted" | "queued", seed, packFolder, region }`. Callers do not serialize. This spec runs one Minecraft generator at a time; a second well-formed generate issued while the first is running is queued. Library callers must pass a region and a decimal-string seed. Default generation depth is `blocks`. First-version maximum region is `64×128×64`. Default Isolation Demo region remains origin `X=-16, Y=-32, Z=-16`, size `32×64×32`. Optional `idempotencyKey` returns the original request id while that request is still known in-process.

Pack preflight calls worldgen-files `inspectPack`. Vanilla generation uses token `vanilla:<minecraftVersion>`. The volume records the published `packContentHash` prefixed `sha256:`. If the pack folder changes after preflight and before generation finishes, generate fails with permanent `pack-changed`. Generation starts Minecraft 26.4.1 `server.jar` with `nogui`, copies the inspected pack into a scratch world datapack, forceloads the needed chunks, cuts the requested region from `world/dimensions/minecraft/overworld/region`, then deletes the scratch world. No Minecraft client window opens. This package still does not write cache EULA acceptance.

The fixture pack `fixtures/packs/sample-hills/` was updated so Minecraft 26.4.1 can load it. New pack hash `sha256:b87bf0dc7be8be91e61d91ad8b688f3e751311373e036cdaf0f5d8f00b35a771`. Fixture volume `contentHash` is `sha256:a37423884f2153fd88973d8d42829a0cd8c8a4ec89c2a7b48644f68338c6deba`.

Validation: `make -C packages/lib/chunk-sampler test` — 23 tests, 23 passed, 0 skipped.

1. Spec `01-` readiness, fixtures, inspect helpers, and `.chunkvol` round-trip still passed.
2. Fixture pack, seed `"42"`, default region: `generateBlockVolume` returned a Block Volume whose `readBlock` answers matched `getBlockGrid`. `writeVolumeFile` then `readVolumeFile` kept the same blocks and `contentHash`. Default-box generation finished in about 7–9 seconds.
3. Generation did not open a Minecraft client window. Telemetry recorded `server.jar` with `nogui`.
4. The volume came from Minecraft’s generator for that pack and seed at generation depth `blocks`.
5. A missing pack folder returned permanent `pack-missing` naming folder, seed, and region. An unloadable pack returned permanent `pack-failed-to-load` naming `workshop:missing_hill_feature`. No empty success volume was returned.
6. A region larger than `64×128×64` returned permanent `region-too-large`. An omitted library region returned permanent `region-invalid`.
7. A generate issued while JDK, game files, or EULA were missing was accepted, then failed with `missing-jdk`, `missing-game-files`, or `eula-needed`.
8. A forced generator crash retried with time-bounded backoff and then succeeded. A crash that exhausted the time budget returned transient `generator-crash`, and the request record stayed readable.
9. Cache cleanup during generate did not reject the generate call and did not discard the finished volume. Accepted and queued generates hold the customer-op lock so cleanup yields until those requests finish.
10. Seed `"9007199254740993"` survived generate, `writeVolumeFile`, `readVolumeFile`, and `summarizeBlockVolume` as a decimal string.
11. Retrying the same `idempotencyKey` returned the original request id. Two Generate calls without a reused key were two requests.
12. A second well-formed generate issued while the first was running was accepted as queued and later finished. Neither request was dropped.

Left for later numbered specs: sweep/queue/hold/cancel/events (`03-`), Isolation Demo / `demo-agent` (`04-`), soak (`05-`).
