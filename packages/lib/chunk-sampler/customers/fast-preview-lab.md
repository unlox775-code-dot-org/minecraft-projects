# Customer: fast-preview-lab

`apps/fast-preview-lab` consumes `packages/lib/chunk-sampler`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab is the everyday workbench: invent a biome, generate blocks, look at them quickly, sweep seeds, and save the experiment. It is the main production customer of chunk-sampler.

This customer does not generate terrain itself. After `worldgen-files` has written a Biome Pack, Fast Preview Lab calls chunk-sampler to turn that pack, a seed, and a region into a Block Volume. The app then draws those blocks. Drawing lives in the app in this slice. Saving lives in experiment-store.

What this customer is expected to need:

- `prepareRuntime` so the Preview and Seed Sweep screens can say whether generation can start, or name the missing JDK, game files, or EULA.
- `generateBlockVolume(packFolder, seed, region, generationDepth)` returning a Block Volume with block ids, seed, region, and generation time. The Preview screen draws that volume. The app needs `readBlock` and `summarizeBlockVolume` to inspect cells and show counts.
- `sweepSeeds(packFolder, seedList, region)` returning one result per seed, with seed ids and sequence numbers, so the Seed Sweep screen can show finished, failed, and missing seeds.
- `generationEvents` so the screens can update while a volume is queued, running, ready, or failed.
- `writeVolumeFile` so the app can hand a durable file path to experiment-store after generation.
- Named failures: a failed generate leaves the experiment saved and tells the app the pack, seed, and region. The app must not invent blocks.
- Queueing and backpressure owned by chunk-sampler. Fast Preview Lab should be able to ask for another seed while a previous volume is still finishing.

This customer assumes generation uses Minecraft’s own generator and opens no client window. First generation depth is `blocks`. Colored-block preview is enough for the first version. Real textures come later and stay outside this package.

The app is also the usual composer for the store: it generates here, then saves through experiment-store. Chunk-sampler does not write the store.

`apps/minecraft-lab` is a different customer of the experiment store and of minecraft-session. Fast Preview Lab hands an experiment id to Minecraft Lab. It does not need chunk-sampler to start the game.

## 2. Customer request

This section is written from the perspective of `apps/fast-preview-lab`. It answers the producer understanding in section 1 with the integration Fast Preview Lab will actually build.

### Who this customer is

Fast Preview Lab is the founder’s everyday workbench. The founder learns a vanilla biome as a whole place, writes a Biome Pack, generates land with no Minecraft window, looks at colored blocks, sweeps seeds, and saves the Experiment. An AI helper runs the same loop without a browser.

This app owns screens, navigation, the AI-assisted idea loop, Fast Preview 3D drawing, filmstrip thumbnails, and headless PNG export. It owns no durable production data. Saved Experiments live in `packages/datastore/experiment-store`. Packs come from `packages/lib/worldgen-files`. This request covers only the generation contract with `packages/lib/chunk-sampler`.

The producer’s section 1 is correct on the main path: after a pack exists, this app asks chunk-sampler for a Block Volume or a Seed Sweep, draws the blocks, then saves through experiment-store. Chunk-sampler does not draw the Preview canvas and does not write the store. This app does not start the Minecraft client; it hands an Experiment id to Minecraft Lab.

### How Fast Preview Lab will consume chunk-sampler

**Preferred integration: import as an in-process library.** Fast Preview Lab’s server process will import chunk-sampler’s public operations and call them with the same inputs the screens collect. The app will not embed the Isolation Demo page, will not treat chunk-sampler as a remote service the founder must start separately, and will not copy generation logic into the app.

The same library calls are the agent path. An AI helper must set pack folder, seed, region, and generation depth, generate, read a Block Volume or volume file, and retry without opening this app’s browser UI.

**Alternatives considered:**

| Option | Why not preferred |
| --- | --- |
| Embed the Isolation Demo Block Map as the Preview | Fast Preview Lab’s job is orbit, zoom, Slice Y, Surface only / Full box, and a 3D block inspector. A top-down map is the factory floor, not this app’s Preview. |
| Call chunk-sampler as a separately launched HTTP service | Adds a second process and a second failure mode for the founder’s short loop. If the producer later exposes an HTTP facade, it must be a wrapper over the same library operations, not a different contract. |
| Have this app read scratch world folders | Scratch worlds are runtime artifacts. This app needs a Block Volume, not a Minecraft world path. |
| Subscribe only to events and never poll | Events are the live path. `getGenerationRequest` remains required so an agent or a reconnecting UI can recover state after a missed event. |

### Where each screen uses this package

| App surface | Chunk-sampler operations | What the app does with the result |
| --- | --- | --- |
| Setup / diagnostics | `prepareRuntime`; optional download of missing game files into the cache | Readiness badge; named missing JDK, game files, or EULA. Download writes only the local gitignored cache. |
| Preview | `prepareRuntime`, `generateBlockVolume`, `generationEvents`, `getGenerationRequest`, `readBlock`, `surfaceHeight`, `summarizeBlockVolume`, `getBlockGrid`, `writeVolumeFile`, `readVolumeFile`, `cancelGeneration`, `releaseVolume` | Header names pack folder and seed. Canvas draws colored 3D blocks. Inspector and hover use block id and height. Save volume writes a file, then asks experiment-store to keep it. |
| Seed Sweep | `sweepSeeds` plus the inspect, write, cancel, and event operations above | One row per seed with sequence number and queued / running / finished / failed. A missing sequence stays visible. Clicking a finished seed redraws Preview from that volume. |
| New Idea (AI check) | `generateBlockVolume` after `writeBiomePack` / `explainBiomePack` | The helper’s pack is checked by generating land. Failure stays on New Idea. This app never invents blocks to hide a generate failure. |
| Experiments reopen | `readVolumeFile` (and inspect helpers) | Reopen draws the saved volume. It does not regenerate unless the founder clicks Generate again. |
| Agent path | The same operations, plus `writeVolumeFile` and this app’s own `exportPreviewPng` | Browser-free loop: generate, summarize, write a volume file, export a PNG from the app. |

Default Preview inputs this app will send when the founder names nothing else: seed `42`, generation depth `blocks`, and the producer’s default origin box (size 32×64×32, origin X=-16, Y=-32, Z=-16), unless Phase 05 documents a different first-version default. The founder and the agent can still name any other box the runtime can generate.

Minecraft seeds are 64-bit. This app will pass `seed` as a decimal string (and a sweep seed list as decimal strings) so values above `Number.MAX_SAFE_INTEGER` survive a JavaScript process. Please accept that form, or document an equivalent 64-bit form, on every generate, sweep, event, and volume field.

### Requested library surface

Planning names, not frozen syntax. Every mutating or long-running call should return a structured result. Failures need `class: "permanent" | "transient" | "setup"`, a stable `code`, and the pack folder, seed, and region when those exist.

#### Runtime

`prepareRuntime({ minecraftVersion, cachePath, downloadMissingGameFiles })`

- Returns `{ status: "ready" | "missing-jdk" | "missing-game-files" | "eula-needed", minecraftVersion, cachePath, requiredJdk?, missingPaths?, eulaStep?, download? }`.
- `downloadMissingGameFiles` defaults to `false` when Preview or Seed Sweep only wants a badge. Setup may pass `true`. Download must target `cachePath` only, never git.
- A transient download interruption is `class: "transient"` and is retried by the package with time-bounded backoff, or returned with the last transient reason after the time budget.
- Please also expose a cheap `getRuntimeStatus({ minecraftVersion, cachePath })` snapshot that does not start a download, so Setup can refresh the badge without a side effect. If Phase 05 keeps only `prepareRuntime`, document whether that call is read-only unless download is requested.

This app will call `prepareRuntime` on Setup, and again before Generate / Sweep so the founder sees a setup problem instead of a generic generate failure. A generate issued while setup is incomplete should still be accepted, then fail with the setup name if readiness cannot be reached inside the time budget — matching the producer spec. This app will not be asked to serialize Generate behind Prepare.

Share the cache layout and readiness answers with `minecraft-session`. This app does not call minecraft-session, but the founder uses one machine cache for both workplaces.

#### Single-seed generate

`generateBlockVolume({ minecraftVersion, cachePath, packFolder, seed, region, generationDepth, idempotencyKey? })`

Preferred acceptance behavior, matching section 1 and the producer spec:

1. Well-formed input is **accepted immediately** and returns `{ requestId, status: "accepted" | "queued", seed, packFolder, region }`.
2. The call is not rejected because another volume is still finishing. Chunk-sampler owns the queue.
3. If the queue is full, the call waits until a slot is free or until the caller’s time limit. A timed-out wait returns `busy` as **transient** and leaves already-accepted work running. The request is not dropped.
4. Completion is observed through `generationEvents` and `getGenerationRequest(requestId)`.

`region` is `{ originX, originY, originZ, sizeX, sizeY, sizeZ }` in block coordinates.

This app will send an optional `idempotencyKey` when an agent retries the same generate after a crash of the app process. Retrying the same key while the original request is still known should return the original `requestId` rather than starting a second identical generator. A second founder click of Generate with the same seed is a new request unless the app reuses the key; the package should not silently coalesce founder clicks.

The founder can Generate seed 43 while the canvas still shows seed 42. Please **keep the previous finished volume available** until this app calls `releaseVolume`. A new generate must not discard a volume the Preview is still drawing.

#### Seed sweep

`sweepSeeds({ minecraftVersion, cachePath, packFolder, seedList, region, generationDepth, idempotencyKey? })`

- Returns `{ sweepId, status: "accepted" | "queued", seeds: [{ seed, sequenceNumber, requestId }] }` immediately, with `sequenceNumber` running `1..N` in the order of `seedList`.
- Default this app will send: eight sequential seeds starting at the current Preview seed, same region and depth as Preview.
- One seed’s failure does not cancel the others. The failed seed names pack folder, seed, and region.
- A missing sequence number stays visible. The sweep is not complete while a sequence is absent.
- `cancelGeneration(sweepId)` or `cancelSweep(sweepId)` stops remaining queued seeds and leaves finished seeds and their volumes available.

This app will not call `generateBlockVolume` eight times and assemble the sweep itself. The producer owns per-seed sequencing.

Please document whether a sweep and a single-seed Generate share one queue. Preferred: one generation queue, so a Preview Generate issued during a sweep is queued rather than rejected, and the founder is never told to wait and click again.

#### Request state, cancel, hold, release

`getGenerationRequest(requestId)` returns:

```text
{
  requestId, sweepId?, seed, packFolder, region, generationDepth,
  status: "queued" | "running" | "finished" | "failed" | "cancelled",
  sequenceNumber?,
  volume? ,          // present when finished and still held
  summary?,
  failure?           // class, code, reason, packFolder, seed, region
}
```

Unknown `requestId` is permanent `unknown-request`.

`cancelGeneration(requestId)` cancels that generate or, if given a sweep id, the remaining sweep. A request that already finished stays finished and its volume stays held.

`releaseVolume(requestId)` is called only after this app has received the volume (drawn it, written a file, or both). Release before delivery is refused with `volume-not-delivered`. Background scratch cleanup must not release a held volume.

Please document the in-process hold lifetime if the app process restarts: this package owns no durable experiment store, so after a restart this app will reopen volumes from experiment-store files, not from the sampler hold table. That split is acceptable.

#### Inspect and bulk read for drawing

This app’s 3D view cannot call `readBlock` once per cell for a 32×64×32 volume on every orbit frame.

Required inspect helpers:

- `readBlock(volume, x, y, z)` → block id, or permanent `out-of-region`. Used by the Block Inspector after a click.
- `surfaceHeight(volume, x, z)` → highest non-air Y, or `empty-column`. Used by hover and by height labels.
- `summarizeBlockVolume(volume)` → `{ seed, packFolder, minecraftVersion, region, generationDepth, generationTimeMs, blockCounts, minSurfaceHeight, maxSurfaceHeight }`. Shown on Preview and on the agent path.

**Required for drawing:** `getBlockGrid(volume)` returning a documented bulk layout, for example:

```text
{
  region,
  axisOrder: "x-then-z-then-y" | other documented order,
  palette: ["minecraft:air", "minecraft:grass_block", ...],
  indices: Uint16Array or equivalent, length sizeX * sizeY * sizeZ
}
```

`readBlock` must agree with `getBlockGrid` for every coordinate. Please freeze the axis order, palette meaning (including air), and whether indices are local to the region origin.

If Phase 05 prefers the volume object itself to expose `palette` and `indices`, that is acceptable as long as this app can read the whole grid without N³ library calls.

#### Volume file, reopen, optional PNG

`writeVolumeFile(volume, outputPath)` writes a caller-chosen file. This app will write to a working path, then pass that path into experiment-store `saveBlockVolume`. The file must include a format version and the volume identity fields: pack folder or pack identity, Minecraft version, seed, region, generation depth, generation time, and the block grid.

`readVolumeFile(volumePath)` loads that file. Experiments reopen and agent tests depend on this. Round-trip must preserve block ids.

Please publish the volume-file format (extension, version field, and a minimal fixture) so experiment-store can store the bytes and this app can reopen them without regenerating.

`writeSurfacePng` is useful but **not** this app’s Preview export. Fast Preview Lab owns `exportPreviewPng` for the 3D view and the seed-sweep grid. A sampler top-down PNG may be used later as a cheap filmstrip fallback; the first version will draw thumbnails in this app from the Block Volume. A PNG failure must not discard the volume.

### Block Volume fields this app requires

Every finished volume, in memory or on disk, must carry:

- `packFolder` (the folder actually generated)
- `minecraftVersion`
- `seed` (64-bit-safe form)
- `region`
- `generationDepth`
- `generationTimeMs`
- block ids for every cell in the region
- `requestId` and, for sweeps, `sweepId` and `sequenceNumber`
- `volumeFilePath` when `writeVolumeFile` has succeeded

A failed generate must not return an empty volume marked successful.

### Events this app will subscribe to

`generationEvents({ lastSequenceNumber? })`

This app will subscribe for the life of the app process, keep the last seen sequence number, and reconnect with that number. Please replay missed in-process events. A gap must name the missing sequence range; this app will show the gap and will not invent the missing seed.

| Event | App use | Payload this app needs |
| --- | --- | --- |
| `sweep-progress` | Preview and Seed Sweep show queued / running; sweep rows update | `requestId`, `sweepId?`, `seed`, `sequenceNumber`, `status`, `packFolder`, `region` |
| `volume-ready` | Draw Preview or fill a sweep row; then optionally save | `requestId`, `sweepId?`, `seed`, `sequenceNumber`, `region`, `summary`, and a way to obtain the held volume (`requestId` is enough if `getGenerationRequest` returns it) |
| `volume-failed` | Show the named failure; leave any saved Experiment intact; do not draw fake blocks | `requestId`, `sweepId?`, `seed`, `sequenceNumber`, `region`, `packFolder`, `failure.class`, `failure.code`, `failure.reason` |

Please also document the first sequence number in a process (`0` or `1`) and whether sequence numbers are process-global or per subscription. This app will treat them as a single generation-event log for the process.

State snapshot this app wants after reconnect: current readiness, in-flight request ids with status, held finished volumes not yet released, and the last event sequence number. If that snapshot is `getGenerationRequest` plus `prepareRuntime` plus event replay, say so; a dedicated `getGenerationSnapshot()` is welcome if it is cheaper.

### Telemetry this app will show on Setup / diagnostics

Behind the secondary details control, not as a substitute for founder-facing errors:

- request id, pack folder, seed, region, generation depth
- queue depth for generate and sweep
- retry count and backoff delay for transient generator or cache failures
- `generationTimeMs` per seed
- generator process start / exit when a child JVM is used
- event sequence numbers and any reported gap

This app will forward `volume-ready`, `volume-failed`, and `sweep-progress` to its own founder-visible event feed. It will not require the Isolation Demo page to do that.

### Timing expectations

The founder’s loop is idea → generated land → change the guess → look again. This app needs:

- Immediate accept / queued acknowledgement so the UI can change state without waiting for the generator.
- Progress events while a seed is running, not only a final ready/failed event.
- `generationTimeMs` on every finished volume.
- A documented first-version maximum region size and a permanent `region-too-large` result instead of a hang.
- A documented worker bound so a seed sweep uses the machine without starving a later Minecraft Lab session on the same computer. Slice-up already asks for a bounded worker count; please name the default bound.
- No client window during generate or sweep.

This app will not hard-code a millisecond SLA in the first version. Please document expected time for the default origin box on a typical development machine so Preview can show “still generating” honestly.

### Error, retry, cancel, and what this app will show

Permanent failures this app must be able to name on screen, with pack folder, seed, and region:

- `pack-missing`, `pack-failed-to-load`
- `region-invalid`, `region-too-large`
- `generation-depth-unknown`
- `unknown-request`
- `out-of-region`
- `cannot-write-volume`, `cannot-read-volume`
- setup: `missing-jdk`, `missing-game-files`, `eula-needed`

Transient failures: generator crash, cache temporarily unreadable, download interrupted, queue wait `busy`. Chunk-sampler retries these with backoff bounded by time. After the time budget, return the last transient reason and keep the request record readable through `getGenerationRequest`. This app will not “retry once then move on.”

Cancel: Seed Sweep’s Cancel control calls the producer cancel. Finished seeds stay on the list with maps and volumes intact. Cancelled remaining seeds are labeled cancelled, not missing and not failed.

Retry from the founder’s point of view: after a named failure, Generate or Sweep can be issued again. The previous saved Experiment and any previously finished volumes this app still holds stay available.

There is no undo of generation. The closest required behavior is: keep the currently displayed volume until the replacement volume is ready, then let this app switch. Do not clear the held previous volume when the next request is accepted.

This app will not invent blocks, substitute vanilla terrain, or mark a seed finished when the sampler returned a failure.

### Customer-first rules this customer will hold the producer to

- A generate or sweep is accepted, queued, and finished or failed with a named reason.
- Callers do not serialize. A second Generate during a running generate or sweep is queued.
- Background cache cleanup, scratch-world deletion, and log rotation never reject a generate and never discard a finished volume this app has not taken.
- Transient retries are bounded by time, not by a count of one.
- Sweep results keep seed ids and sequence numbers. A missing seed stays visible.
- Permanent loss of an accepted request is forbidden. If a request cannot finish, the named failure is the delivery.

### Testing hooks that will make this app’s implementation easier

Please provide, as part of the package rather than as private demo fixtures:

1. A documented fixture pack path and a documented fixture volume file that `readVolumeFile` can load, so this app’s Preview tests can draw without a JDK.
2. Stable failure `code` strings listed in the package README.
3. A way to run generate against the fixture pack in automated tests, labeled as sample generation, plus the real-pack path used when local game files exist.
4. Event sequence numbers and gap reporting exercisable without the Isolation Demo UI.
5. `writeVolumeFile` / `readVolumeFile` round-trip usable from this app’s process.
6. No requirement that tests launch Fast Preview Lab’s browser to prove a volume was delivered.

Isolated fakes are not enough to prove queue, hold, and cancel behavior. This app’s later integration tests will call the real library. Please keep the public operations sufficient for that, including a soak where cache cleanup runs during generate.

### What this customer will not ask chunk-sampler to do

- Draw orbit, zoom, Slice Y, or the seed filmstrip.
- Author or explain a Biome Pack.
- Save Experiments or write experiment-store.
- Start Minecraft, open spectator, or own world saves.
- Redistribute game files.
- Act as the Isolation Demo customer; that request lives in `customers/00-isolation-demo.md`.

### Preferred contract summary for Phase 05

Accept Fast Preview Lab as an in-process library customer. Keep the producer’s accept-and-queue generate, sequenced sweep, held volumes, inspect helpers, volume file, and sequenced events. Add bulk `getBlockGrid` (or an equivalent documented grid on the volume), 64-bit-safe seeds, a published volume-file format, a readiness snapshot that can avoid an unwanted download, and a shared queue policy for Generate-during-Sweep. Confirm those points in the producer response so Phase 06 of this app can import one stable surface.

## 3. Producer response

This section is written from `packages/lib/chunk-sampler`. Phase 05 pins the in-process library contract Fast Preview Lab will import. Implementation waits until Phase 06. The initial spec stays `Spec Status: unresolved`.

The preferred contract summary is accepted: Fast Preview Lab is an in-process library customer. Generate and sweep are accepted and queued. Sweep results stay sequenced. Finished volumes stay held until release. Inspect helpers, volume files, and sequenced events stay on the public surface. This response adds bulk `getBlockGrid`, 64-bit-safe seeds, a published volume-file format, a readiness snapshot that avoids an unwanted download, and one shared queue for Generate-during-Sweep.

### Accepted requests

**Integration.** Accepted. Fast Preview Lab’s server process imports `packages/lib/chunk-sampler` and calls the public operations with the same inputs the screens collect. The app does not embed the Isolation Demo page, does not treat this package as a remote service the founder must start, and does not copy generation logic. The same library calls are the agent path.

Rejected alternatives stay rejected: Isolation Demo Block Map as Preview, scratch-world reads as the volume contract, and events-only recovery with no `getGenerationRequest`. If a later HTTP facade exists, it wraps these same library operations.

**Screens and ownership.** Accepted. Setup uses readiness. Preview and Seed Sweep use generate, sweep, events, inspect, write, cancel, and release. New Idea uses generate after a pack exists. Experiments reopen uses `readVolumeFile`. This app draws 3D blocks, filmstrip thumbnails, and `exportPreviewPng`. This package does not write experiment-store and does not start Minecraft.

**Default Preview inputs.** Accepted. When the founder names nothing else, this app may send seed `"42"`, generation depth `blocks`, and the default origin box: origin `X=-16, Y=-32, Z=-16`, size `32×64×32`. Library callers must pass a region; omitting it is permanent `region-invalid`. The founder and the agent can name any other box within the first-version cap.

**64-bit seeds.** Accepted. `seed` and every sweep seed-list entry are decimal strings on generate, sweep, events, volume fields, summaries, and failure objects. Values above `Number.MAX_SAFE_INTEGER` survive a JavaScript process.

**Structured results.** Accepted. Failures carry `class: "permanent" | "transient" | "setup"`, a stable `code`, `reason`, and pack folder, seed, and region when those exist.

#### Runtime

Accepted.

```text
getRuntimeStatus({ minecraftVersion, cachePath })
  -> { status: "ready" | "missing-jdk" | "missing-game-files" | "eula-needed",
       minecraftVersion, cachePath, requiredJdk?, missingPaths?, eulaStep? }

prepareRuntime({ minecraftVersion, cachePath, downloadMissingGameFiles })
  -> same status fields, plus download progress when a download ran
```

- `getRuntimeStatus` is the cheap badge snapshot. It does not start a download.
- `prepareRuntime` is read-only unless `downloadMissingGameFiles` is `true`. Preview and Seed Sweep pass `false` or omit the flag. Setup may pass `true`.
- Download writes only `cachePath`, never git.
- Transient download interruption is `class: "transient"` and is retried with time-bounded backoff, or returned with the last transient reason after the time budget.
- This app calls readiness on Setup and again before Generate / Sweep. A generate issued while setup is incomplete is still accepted, then fails with the setup name if readiness cannot be reached inside the time budget. Callers do not serialize Generate behind Prepare.
- Cache layout and readiness answers are shared with `minecraft-session`. One machine cache serves both workplaces.

#### Single-seed generate

Accepted.

```text
generateBlockVolume({ minecraftVersion, cachePath, packFolder, seed, region, generationDepth, idempotencyKey?, waitTimeoutMs? })
  -> { ok: true, requestId, status: "accepted" | "queued", seed, packFolder, region }
```

1. Well-formed input is accepted immediately and returns a request id.
2. The call is not rejected because another volume is still finishing. This package owns the queue.
3. Generate and Sweep share **one generation queue** and one worker pool. A Preview Generate issued during a sweep is queued.
4. Queue capacity for the first version is 32 queued-or-running requests. When the queue is full, the call waits until a slot is free or until `waitTimeoutMs` (default 30 seconds). A timed-out wait returns transient `busy` and leaves already-accepted work running.
5. Completion is observed through `generationEvents` and `getGenerationRequest(requestId)`.
6. `region` is `{ originX, originY, originZ, sizeX, sizeY, sizeZ }`.
7. Optional `idempotencyKey`: retrying the same key while the original request is still known returns the original `requestId`. A second founder click of Generate with the same seed is a new request unless the app reuses the key. After this process restarts, the in-process key table is gone; reopen volumes from experiment-store files.

The previous finished volume stays held until this app calls `releaseVolume`. A new generate does not discard a volume Preview is still drawing.

Before the generator starts, this package preflights the pack folder through worldgen-files. An unloadable pack fails with pack folder, seed, region, and the named missing id. Generation does not start from a half-written folder.

#### Seed sweep

Accepted.

```text
sweepSeeds({ minecraftVersion, cachePath, packFolder, seedList, region, generationDepth, idempotencyKey?, waitTimeoutMs? })
  -> { ok: true, sweepId, status: "accepted" | "queued",
       seeds: [{ seed, sequenceNumber, requestId }] }
```

- `sequenceNumber` runs `1..N` in `seedList` order. Those numbers are per sweep. They are not the process-global event sequence.
- Default this app may send: eight sequential seeds starting at the current Preview seed, same region and depth as Preview.
- One seed’s failure does not cancel the others. The failed seed names pack folder, seed, and region.
- A missing sequence number stays visible. The sweep is not complete while a sequence is absent.
- `cancelGeneration(sweepId)` stops remaining queued seeds and leaves finished seeds and their volumes held. `cancelSweep(sweepId)` is an alias.
- This app does not assemble a sweep from eight independent `generateBlockVolume` calls. This package owns per-seed sequencing.

#### Request state, cancel, hold, release

Accepted.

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

Unknown `requestId` is permanent `unknown-request`.

`cancelGeneration(requestId)` cancels that generate or, if given a sweep id, the remaining sweep. A request that already finished stays finished and its volume stays held.

`releaseVolume(requestId)` is called only after this app has received the volume. Release before delivery is refused with `volume-not-delivered`. Background scratch cleanup does not release a held volume.

Hold lifetime is in-process. This package owns no durable experiment store. After a restart, this app reopens volumes from experiment-store files.

`getGenerationSnapshot()` is accepted for reconnect:

```text
getGenerationSnapshot()
  -> {
    lastEventSequenceNumber,
    inFlight: [{ requestId, sweepId?, seed, status }],
    heldVolumes: [{ requestId, seed }],
    queueDepth
  }
```

Readiness on reconnect is `getRuntimeStatus`. Missed events replay from the in-process log when the subscriber reconnects with `lastSequenceNumber`. `getGenerationRequest` remains the per-request recovery path.

#### Inspect and bulk read

Accepted.

- `readBlock(volume, x, y, z)` → block id, or permanent `out-of-region`.
- `surfaceHeight(volume, x, z)` → highest non-air Y, or `empty-column`.
- `summarizeBlockVolume(volume)` → `{ seed, packFolder, packContentHash, minecraftVersion, region, generationDepth, generationTimeMs, blockCounts, minSurfaceHeight, maxSurfaceHeight }`. `blockCounts` includes air.
- **`getBlockGrid(volume)`** is required for drawing:

```text
{
  region,
  axisOrder: "x-then-z-then-y",
  palette: ["minecraft:air", "minecraft:grass_block", ...],
  indices: Uint16Array or equivalent, length sizeX * sizeY * sizeZ
}
```

Index formula, with local coordinates inside the region:

```text
index = ((x - originX) * sizeZ + (z - originZ)) * sizeY + (y - originY)
```

`readBlock` agrees with `getBlockGrid` for every coordinate. The volume object also exposes `palette` and `indices` so a caller that already holds the volume can read the grid without a second copy. Air is a palette entry.

#### Volume file, reopen, PNG

Accepted. Format is the same `.chunkvol` `formatVersion` 1 document experiment-store will copy. See that customer’s producer response and the package spec for the field list.

- `writeVolumeFile(volume, outputPath)` writes a caller-chosen `.chunkvol` path.
- `readVolumeFile(volumePath)` loads it. Round-trip preserves block ids.
- Fixture volume: `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol`.
- Fixture pack: `packages/lib/chunk-sampler/fixtures/packs/sample-hills/`.
- `writeSurfacePng` is optional and is not this app’s Preview export. Fast Preview Lab owns `exportPreviewPng`. A sampler PNG failure does not discard the volume.

#### Block Volume fields

Accepted. Every finished volume carries `packFolder`, `packContentHash`, `minecraftVersion`, `seed` as a decimal string, `region`, `generationDepth`, `generationTimeMs`, block ids for every cell, `requestId`, and for sweeps `sweepId` and `sequenceNumber`. `volumeFilePath` is set after `writeVolumeFile` succeeds. A failed generate does not return an empty volume marked successful.

#### Events

Accepted. `generationEvents({ lastSequenceNumber? })` is a process-global generation-event log.

- First sequence number in a process: `1`.
- Each emitted event increments by one.
- Reconnect with the last seen number replays missed in-process events.
- A gap names the missing sequence range.

| Event | Payload this app receives |
| --- | --- |
| `sweep-progress` | `eventSequenceNumber`, `requestId`, `sweepId?`, `seed`, `sequenceNumber`, `status`, `packFolder`, `region` |
| `volume-ready` | `eventSequenceNumber`, `requestId`, `sweepId?`, `seed`, `sequenceNumber`, `region`, `summary`; held volume via `getGenerationRequest(requestId)` |
| `volume-failed` | `eventSequenceNumber`, `requestId`, `sweepId?`, `seed`, `sequenceNumber`, `region`, `packFolder`, `failure.class`, `failure.code`, `failure.reason` |

#### Telemetry

Accepted as secondary diagnostics: request id, pack folder, seed, region, generation depth, queue depth, retry count and backoff delay, `generationTimeMs` per seed, generator process start / exit, event sequence numbers, and any reported gap. This app forwards the three public events to its founder-visible feed. The Isolation Demo page is not required for that.

#### Timing

Accepted.

- Immediate accept / queued acknowledgement.
- Progress events while a seed is running.
- `generationTimeMs` on every finished volume.
- First-version maximum region: size at most `64×128×64` blocks. Larger boxes return permanent `region-too-large` and do not hang.
- Default worker bound: `2` concurrent Minecraft generators, configurable, never more than CPU count. The bound leaves room for a later Minecraft Lab session on the same computer.
- No client window during generate or sweep.
- No millisecond SLA. After runtime is ready, the default origin box is expected to finish in seconds to a few tens of seconds on a typical development machine. Preview shows still generating until `volume-ready` or `volume-failed`.

#### Error, retry, cancel

Accepted permanent codes this app names on screen, with pack folder, seed, and region when those exist:

- `pack-missing`, `pack-failed-to-load`, `pack-incomplete`, `version-mismatch`, `pack-changed`
- `region-invalid`, `region-too-large`
- `generation-depth-unknown`
- `unknown-request`
- `out-of-region`
- `cannot-write-volume`, `cannot-read-volume`, `invalid-volume`, `not-a-volume-file`, `unknown-format-version`
- `volume-not-delivered`
- setup: `missing-jdk`, `missing-game-files`, `eula-needed`

Transient: generator crash, cache temporarily unreadable, download interrupted, queue wait `busy`, pack filesystem `io-busy`. This package retries with backoff bounded by time. After the time budget, it returns the last transient reason and keeps the request record readable through `getGenerationRequest`.

Cancel: finished seeds stay available. Cancelled remaining seeds are labeled cancelled.

There is no undo of generation. The currently displayed volume stays held until this app switches after the replacement is ready.

#### Customer-first rules

Accepted as written in the customer request. Callers do not serialize. Background cleanup never rejects a generate and never discards a finished volume this app has not taken. Sweep results keep seed ids and sequence numbers. Permanent loss of an accepted request is forbidden.

#### Testing hooks

Accepted:

1. Documented fixture pack path and fixture volume file that `readVolumeFile` can load with no JDK.
2. Stable failure `code` strings listed in this package README and spec.
3. Sample generation against the fixture pack in automated tests, plus the real-pack path when local game files exist.
4. Event sequence numbers and gap reporting exercisable without the Isolation Demo UI.
5. `writeVolumeFile` / `readVolumeFile` round-trip from this app’s process.
6. No requirement that tests launch this app’s browser to prove a volume was delivered.
7. Queue, hold, cancel, and soak-with-cleanup tests call the real library.

### Rejected requests

- Drawing orbit, zoom, Slice Y, or the seed filmstrip in this package.
- Authoring or explaining a Biome Pack.
- Saving Experiments or writing experiment-store.
- Starting Minecraft or owning world saves.
- Silently coalescing founder Generate clicks that do not share an `idempotencyKey`.
- Using a JavaScript number as the seed contract.

### Tradeoffs

- One shared queue can make a Preview Generate wait behind sweep seeds. The founder sees queued status instead of a rejection. That wait is preferred to dropping the request or asking the founder to click again.
- Default worker bound `2` favors a machine that may also start Minecraft later. A later spec can raise the bound after measurement.
- Holding every unreleased finished volume uses memory. First-slice regions are capped, and `releaseVolume` after draw-or-write is the caller’s receipt. The package still refuses to drop an unreceived volume to save memory.
- JSON volume files are inspectable and copy-stable. They are larger than a binary grid; the first-version region cap keeps that acceptable.

### Open questions

- Exact targeted Minecraft release and JDK pin belong to Phase 06.
- Pack preflight field names wait on the worldgen-files Phase 05 response. This package still fails generate with a named pack reason if the pack cannot load.
- Vanilla generation `packFolder` value (materialized datapack versus jar-plus-cache token) is a worldgen-files answer. Until that answer exists, vanilla generate uses the folder or token that producer documents, and a missing vanilla source is a named setup failure.

Phase 06 of this app can import the surface named above. This package’s spec records the same contract. The spec stays unresolved until implementation is built and validated.

### Phase 06 implementation pin

Spec `01-runtime-cache-and-volume-format.md` implements readiness, cache layout, fixtures, inspect helpers, and `.chunkvol` files. Spec `02-generate-block-volume.md` implements `generateBlockVolume` and `waitForGenerationRequest`. Spec `03-sweep-queue-hold-cancel-events.md` implements `sweepSeeds`, the shared 32-slot queue, hold/`releaseVolume`, cancel, `getGenerationRequest`, `getGenerationSnapshot`, and `generationEvents`. Spec `04-isolation-demo-and-demo-agent.md` implements the Isolation Demo and `demo-agent`. Spec `05-soak-and-owned-checks.md` proves the customer-first soak: every accepted generate or sweep finishes as a volume or a named failure while cache cleanup runs, held volumes stay available, sweep gaps stay visible, and generation uses Minecraft’s generator with no client window. Targeted release is Minecraft `26.4.1` with JDK 25. Default cache path is `~/.cache/minecraft-projects/game-files`, override `MINECRAFT_GAME_CACHE`. Fixture pack: `fixtures/packs/sample-hills/`. Fixture volume: `fixtures/volumes/fixture-default.chunkvol`. Default worker bound is 2. Queue-full wait timeout default is 30 seconds, then transient `busy`.
