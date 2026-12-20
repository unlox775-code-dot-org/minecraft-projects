# chunk-sampler

**Kind:** `packages/lib/chunk-sampler` — library behavior.  
**Owns no durable production data.** Finished Block Volumes are handed to the caller. Saved experiments belong to `packages/datastore/experiment-store`.

**Goal:** Generate a Block Volume or seed sweep from a Biome Pack, with no Minecraft client window.

A **Biome Pack** is the Minecraft data pack that realizes a biome. A **Block Volume** is a 3D box of generated blocks for one pack, one seed, and one region. A **Seed Sweep** generates that same pack on many seeds.

`packages/lib/worldgen-files` writes the pack. This package generates the blocks. `apps/fast-preview-lab` draws them. `packages/lib/minecraft-session` starts the game.

Spec `01-runtime-cache-and-volume-format.md` is implemented: runtime readiness, shared cache layout, fixtures, `.chunkvol` formatVersion 1, and inspect/read helpers that need no JDK.

Spec `02-generate-block-volume.md` is implemented: `generateBlockVolume` preflights the pack through worldgen-files, runs Minecraft’s dedicated-server generator with no client window, and returns a Block Volume or a named failure.

Spec `03-sweep-queue-hold-cancel-events.md` is implemented: `sweepSeeds`, the shared 32-slot generation queue, volume hold/`releaseVolume`, cancel, request snapshots, and sequenced `generationEvents`.

Spec `04-isolation-demo-and-demo-agent.md` is implemented: the package-local Isolation Demo page and the no-browser `demo-agent` path.

Spec `05-soak-and-owned-checks.md` is implemented: a customer-first soak of generate and sweep under background cleanup, hold, cancel, retry, event gaps, store reads, and the no-client-window generator proof. This package does not start a Minecraft client or enter spectator.

## Import

```js
import {
  getRuntimeStatus,
  prepareRuntime,
  generateBlockVolume,
  sweepSeeds,
  waitForGenerationRequest,
  getGenerationRequest,
  getGenerationSnapshot,
  getSweepStatus,
  cancelGeneration,
  cancelSweep,
  releaseVolume,
  generationEvents,
  getGenerationEvents,
  detectGenerationEventGap,
  readBlock,
  getBlockGrid,
  surfaceHeight,
  summarizeBlockVolume,
  writeVolumeFile,
  readVolumeFile,
  readVolumeBytes,
  writeSurfacePng,
} from "./index.js";
```

Callers import this package from `packages/lib/chunk-sampler`. Every function is async. Most calls return a result object. `generationEvents` returns an async iterable of sequenced events. Failures carry `class` (`permanent`, `transient`, or `setup`), `code`, `reason`, and pack folder / seed / region / volume path / request id / sweep id when those exist. Thrown exceptions are not the customer contract. Seeds are decimal strings.

## Customers

- `apps/fast-preview-lab` — main production caller. Imports this package in-process for generate, sweep, inspect, events, and volume files.
- `packages/datastore/experiment-store` — first implementation imports `readVolumeFile`, `readVolumeBytes`, and `summarizeBlockVolume` to verify a caller-supplied `.chunkvol` before save. It does not generate. `generationEvents` are notifications, not the save trigger.
- Isolation Demo — standing founder/developer customer at `customers/00-isolation-demo.md`.

`apps/minecraft-lab` may pre-generate later. Its main path is opening Minecraft.

## Interface implemented by specs 01, 02, and 03

| Operation | Input | Output |
| --- | --- | --- |
| `getRuntimeStatus` | `{ minecraftVersion, cachePath }` | `ready` / `missing-jdk` / `missing-game-files` / `eula-needed`; no download |
| `prepareRuntime` | `{ minecraftVersion, cachePath, downloadMissingGameFiles }` | same readiness; download only when asked, only into the cache |
| `generateBlockVolume` | `{ minecraftVersion, cachePath, packFolder, seed, region, generationDepth, idempotencyKey?, waitTimeoutMs? }` | accepted `{ requestId, status: "accepted" \| "queued", seed, packFolder, region }` |
| `sweepSeeds` | `{ minecraftVersion, cachePath, packFolder, seedList, region, generationDepth, idempotencyKey?, waitTimeoutMs? }` | accepted `{ sweepId, status, seeds: [{ seed, sequenceNumber, requestId }] }` with sweep sequence `1..N` |
| `waitForGenerationRequest` | request id | finished Block Volume, cancelled status, or a named failure |
| `getGenerationRequest` | request id | status plus held Block Volume or named failure. Unknown id is `unknown-request` |
| `getGenerationSnapshot` | none | last event sequence, in-flight requests, held volumes, queue depth |
| `getSweepStatus` | sweep id | per-seed status, missing sequence numbers, and whether the sweep is complete |
| `cancelGeneration` / `cancelSweep` | request id or sweep id | cancelled remaining work; finished seeds stay held |
| `releaseVolume` | request id | drops the in-process hold after the caller has received the volume |
| `generationEvents` | `{ lastSequenceNumber? }` | async iterable of `sweep-progress`, `volume-ready`, `volume-failed` |
| `getGenerationEvents` | none | in-process event log |
| `detectGenerationEventGap` | optional event list | named missing sequence range |
| `readBlock` | volume, X, Y, Z | `{ ok, blockId }` or permanent `out-of-region` |
| `getBlockGrid` | volume | palette, indices, `axisOrder: "x-then-z-then-y"`, region |
| `surfaceHeight` | volume, X, Z | highest non-air Y, or `empty-column` |
| `summarizeBlockVolume` | volume | seed, pack hash, region, block counts including air, height range |
| `writeVolumeFile` | volume, output path | `.chunkvol` path and `contentHash` |
| `readVolumeFile` / `readVolumeBytes` | path or bytes | Block Volume, `contentHash` of file bytes |
| `writeSurfacePng` | volume, output path | optional top-down PNG; volume stays available if PNG fails |

`generateBlockVolume` and `sweepSeeds` accept well-formed input immediately. Callers do not serialize. Generate and Sweep share one generation queue. A Generate issued during a Sweep is queued. First-version queue capacity is `QUEUE_CAPACITY` 32 queued-or-running requests. When the queue is full, the call waits until a slot is free or until `waitTimeoutMs` (default 30 seconds). A timed-out wait returns transient `busy` and leaves already-accepted work running.

Default worker bound is 2 concurrent Minecraft generators, configurable with `CHUNK_SAMPLER_WORKER_BOUND`, never more than CPU count. Library callers must pass a region and a decimal-string seed. Sweep callers must pass `seedList`. Default generation depth is `blocks`. First-version maximum region is `64×128×64`. Default Isolation Demo region: origin `X=-16, Y=-32, Z=-16`, size `32×64×32`. Default Isolation Demo / Fast Preview Lab seed list: eight sequential seeds starting at the current seed.

Pack preflight calls worldgen-files `inspectPack` on every generate and every sweep seed. Vanilla generation uses token `vanilla:<minecraftVersion>`. Generation starts Minecraft’s dedicated server with `nogui`, cuts the requested region from the generated overworld, then deletes the scratch world. A generate or sweep issued while JDK, game files, or EULA are missing is accepted, then fails with that setup name if readiness cannot be reached inside the time budget. One seed’s generator failure does not cancel the other seeds. A missing sweep sequence number stays visible, and the sweep is not complete while a sequence is absent.

A finished Block Volume stays held until the caller has received it and then calls `releaseVolume(requestId)`. Release before delivery returns `volume-not-delivered`. A new generate does not discard a volume the caller is still holding. Hold lifetime is in-process. After a restart, reopen volumes from experiment-store files.

`generationEvents` sequence numbers are process-global, start at `1`, and increase by one. Reconnect with `lastSequenceNumber` replays the in-process log. A gap names the missing sequence range. Subscribe with no `lastSequenceNumber` to receive live events from that moment.

Targeted first implementation: Minecraft Java Edition **26.4.1**, data pack format **129.0**, JDK **25**.

Default game-file cache, shared with `minecraft-session`:

```text
~/.cache/minecraft-projects/game-files/     # override with cachePath or MINECRAFT_GAME_CACHE
  versions/<minecraftVersion>/client.jar
  versions/<minecraftVersion>/server.jar
  libraries/
  assets/
  eula-accepted.json
  worlds/
  sessions/
```

This package does not write EULA acceptance. `getRuntimeStatus` never downloads. `prepareRuntime` downloads only when `downloadMissingGameFiles` is `true`.

## Queue, hold, and customer-first rules

- A generate or sweep request is accepted when the inputs are well-formed. Acceptance returns a request id or sweep id. The request then finishes, fails, or is cancelled with a named status.
- The package owns concurrency. Callers do not serialize generate or sweep calls.
- Background cache cleanup, scratch-world deletion, and log rotation yield to generate, sweep, inspect, volume-file read, and result delivery. They never reject a customer request and never discard a finished Block Volume the caller has not yet taken. They never delete or rewrite a caller-chosen `.chunkvol` file. Cleanup also skips a scratch world that still belongs to an in-flight generate, including a generate running in another process on the same cache.
- Seed-sweep results carry seed ids and sweep sequence numbers. Cancelled remaining seeds are labeled cancelled, not missing and not failed.
- Transient failures retry with backoff bounded by time, not by a count of one. Permanent failures name the pack folder, seed, and region.
- Volume-file reads may overlap. Callers are not asked to serialize `readVolumeFile` with generation.

## `.chunkvol` formatVersion 1

UTF-8 JSON, one stable serialization from `writeVolumeFile`. Identity fields: `formatVersion`, `minecraftVersion`, `packFolder`, `packContentHash`, `generationSource`, `seed`, `region`, `generationDepth`, `generationTimeMs`, optional `requestId` / `sweepId` / `sequenceNumber`, `palette`, `axisOrder`, `indices`.

`contentHash` is SHA-256 of the exact file bytes, lowercase hex, prefixed `sha256:`. `packContentHash` records the worldgen-files pack hash, prefixed `sha256:`. Partial writes go to a temporary sibling, then rename.

Grid index:

```text
index = ((x - originX) * sizeZ + (z - originZ)) * sizeY + (y - originY)
```

## Fixtures

No Minecraft jars and no vanilla dumps:

- pack: `fixtures/packs/sample-hills/` (`generationSource: fixture-pack`)
- volume: `fixtures/volumes/fixture-default.chunkvol` (seed `"42"`, `contentHash` `sha256:a37423884f2153fd88973d8d42829a0cd8c8a4ec89c2a7b48644f68338c6deba`)
- 64-bit seed volume: `fixtures/volumes/fixture-64bit-seed.chunkvol` (seed `"9007199254740993"`)
- truncated: `fixtures/volumes/truncated.chunkvol` → `invalid-volume`
- scratch world helper: `scratchWorldFixturePath()` → `fixtures/scratch-world/` → `not-a-volume-file`
- example failure: `fixtures/failures/example-seed-failure.json`

## Stable failure codes

Permanent: `out-of-region`, `cannot-write-volume`, `cannot-read-volume`, `invalid-volume`, `not-a-volume-file`, `unknown-format-version`, `volume-changed`, `pack-missing`, `pack-failed-to-load`, `pack-incomplete`, `version-mismatch`, `pack-changed`, `region-invalid`, `region-too-large`, `generation-depth-unknown`, `unknown-request`, `volume-not-delivered`.

Transient: `io-busy`, `download-interrupted`, `generator-crash`, `busy`.

Setup: `missing-jdk`, `missing-game-files`, `eula-needed`.

Sweep failure objects include optional `sweepId` and `sequenceNumber`.

## Isolation Demo

Package-local web page. Not another product. Built in spec `04-isolation-demo-and-demo-agent.md`. Numbered specs `01-` through `05-` live under `docs/specs/`.

```sh
make -C packages/lib/chunk-sampler demo
make -C packages/lib/chunk-sampler demo-agent ARGS="prepare --version 26.4.1 --cache $HOME/.cache/minecraft-projects/game-files"
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack fixtures/packs/sample-hills --seed 42 --region default --out /tmp/sample.chunkvol"
make -C packages/lib/chunk-sampler demo-agent ARGS="sweep --pack fixtures/packs/sample-hills --seeds 42,43,44 --region default --out /tmp/sample-sweep"
```

`demo` prints the URL. First implementation uses `http://127.0.0.1:8765/` unless that port is taken.

## Tests

```sh
make -C packages/lib/chunk-sampler test
make -C packages/lib/chunk-sampler soak
```

`test` runs the package acceptance suite, including the spec `05-` soak. `soak` runs only `test/soak-acceptance.js`.
