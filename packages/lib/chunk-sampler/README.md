# chunk-sampler

**Kind:** `packages/lib/chunk-sampler` — library behavior.  
**Owns no durable production data.** Finished Block Volumes are handed to the caller. Saved experiments belong to `packages/datastore/experiment-store`.

**Goal:** Generate a Block Volume or seed sweep from a Biome Pack, with no Minecraft client window.

A **Biome Pack** is the Minecraft data pack that realizes a biome. A **Block Volume** is a 3D box of generated blocks for one pack, one seed, and one region. A **Seed Sweep** generates that same pack on many seeds.

`packages/lib/worldgen-files` writes the pack. This package generates the blocks. `apps/fast-preview-lab` draws them. `packages/lib/minecraft-session` starts the game.

Phase 05 producer responses are in `customers/*.md`. The initial spec stays unresolved until Phase 06 builds and validates this package.

## Customers

- `apps/fast-preview-lab` — main production caller. Imports this package in-process for generate, sweep, inspect, events, and volume files.
- `packages/datastore/experiment-store` — first implementation imports `readVolumeFile`, `readVolumeBytes`, and `summarizeBlockVolume` to verify a caller-supplied `.chunkvol` before save. It does not generate.
- Isolation Demo — standing founder/developer customer at `customers/00-isolation-demo.md`.

`apps/minecraft-lab` may pre-generate later. Its main path is opening Minecraft.

## Interface

Planning names, not frozen syntax. Seeds are decimal strings. Every call returns a structured result with `class`, `code`, and named pack / seed / region / path on failure.

| Operation | Input | Output |
| --- | --- | --- |
| `getRuntimeStatus` | Minecraft version, cache path | ready / missing JDK / missing game files / EULA needed; no download |
| `prepareRuntime` | Minecraft version, cache path, optional download flag | same readiness; download only when asked, only into the cache |
| `generateBlockVolume` | pack folder, seed, region, generation depth, optional idempotency key | accepted request id, then a Block Volume |
| `sweepSeeds` | pack folder, seed list, region | accepted sweep id, then Block Volumes with seed ids and sequence `1..N` |
| `generationEvents` | subscription, optional last sequence | volume-ready, volume-failed, sweep-progress; process sequence starts at `1` |
| `getGenerationRequest` | request id | queued / running / finished / failed / cancelled, plus held volume |
| `getGenerationSnapshot` | none | in-flight requests, held volumes, queue depth, last event sequence |
| `cancelGeneration` | request id or sweep id | cancelled; finished sweep seeds stay held |
| `readBlock` | volume, X, Y, Z | block id |
| `getBlockGrid` | volume | palette and indices, axis order `x-then-z-then-y` |
| `surfaceHeight` | volume, X, Z | highest non-air Y, or empty column |
| `summarizeBlockVolume` | volume | seed, region, block counts, generation time, height range, pack hash |
| `writeVolumeFile` | volume, output path | `.chunkvol` file (`formatVersion` 1) |
| `readVolumeFile` / `readVolumeBytes` | path or bytes | Block Volume, `contentHash` of file bytes |
| `writeSurfacePng` | volume, output path | optional top-down PNG; volume stays available if PNG fails |
| `releaseVolume` | request id | releases a held volume after the caller has received it |

Default Isolation Demo region: origin `X=-16, Y=-32, Z=-16`, size `32×64×32`. First-version maximum region: `64×128×64`. Default worker bound: 2. Generate and Sweep share one queue.

Published fixtures, with no Minecraft jars and no vanilla dumps:

- pack: `fixtures/packs/sample-hills/`
- volume: `fixtures/volumes/fixture-default.chunkvol`

Customer-first rules: a generate or sweep request is accepted, queued, and finished or failed with a named reason. Background cache cleanup never drops a request or a finished volume the caller has not taken, and never rewrites a caller-chosen `.chunkvol`. Sweep results keep sequence numbers so a missing seed stays visible. Transient failures retry with backoff bounded by time. Permanent failures name the pack, seed, and region.

Callers do not serialize. This package owns its generate queue.

Stable failure codes include `pack-missing`, `pack-failed-to-load`, `pack-incomplete`, `version-mismatch`, `pack-changed`, `region-invalid`, `region-too-large`, `generation-depth-unknown`, `unknown-request`, `out-of-region`, `cannot-write-volume`, `cannot-read-volume`, `invalid-volume`, `not-a-volume-file`, `unknown-format-version`, `volume-not-delivered`, `busy`, `missing-jdk`, `missing-game-files`, and `eula-needed`.

## Isolation Demo

Package-local web page. Not another product.

```sh
make -C packages/lib/chunk-sampler demo
```

Agent path, no browser:

```sh
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
```

Safe default: fixture pack, labeled **SAMPLE DATA**. A real pack folder is labeled **REAL PACK**. Sandbox export is labeled **SANDBOX WRITE**.

Full contract: `docs/specs/20261219180913-initial-chunk-sampler.md`. Implementation waits until Phase 06.
