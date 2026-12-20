# chunk-sampler

**Kind:** `packages/lib/chunk-sampler` — library behavior.  
**Owns no durable production data.** Finished Block Volumes are handed to the caller. Saved experiments belong to `packages/datastore/experiment-store`.

**Goal:** Generate a Block Volume or seed sweep from a Biome Pack, with no Minecraft client window.

A **Biome Pack** is the Minecraft data pack that realizes a biome. A **Block Volume** is a 3D box of generated blocks for one pack, one seed, and one region. A **Seed Sweep** generates that same pack on many seeds.

`packages/lib/worldgen-files` writes the pack. This package generates the blocks. `apps/fast-preview-lab` draws them. `packages/lib/minecraft-session` starts the game.

## Customers

- `apps/fast-preview-lab` — main production caller for generate, sweep, and volume inspect.
- `packages/datastore/experiment-store` — consumes volume records after generation, usually through Fast Preview Lab.
- Isolation Demo — standing founder/developer customer at `customers/00-isolation-demo.md`.

`apps/minecraft-lab` may pre-generate later. Its main path is opening Minecraft.

## Interface

Planning names, not frozen syntax:

| Operation | Input | Output |
| --- | --- | --- |
| `prepareRuntime` | Minecraft version, cache path | ready / missing JDK / missing game files / EULA needed |
| `generateBlockVolume` | pack folder, seed, region, generation depth | Block Volume |
| `sweepSeeds` | pack folder, seed list, region | Block Volumes with seed ids and sequence numbers |
| `generationEvents` | subscription | volume-ready, volume-failed, sweep-progress |
| `readBlock` | volume, X, Y, Z | block id |
| `summarizeBlockVolume` | volume | seed, region, block counts, generation time |
| `writeVolumeFile` | volume, output path | volume file an agent can read without a browser |

Customer-first rules: a generate or sweep request is accepted, queued, and finished or failed with a named reason. Background cache cleanup never drops a request or a finished volume the caller has not taken. Sweep results keep sequence numbers so a missing seed stays visible. Transient failures retry with backoff bounded by time. Permanent failures name the pack, seed, and region.

Callers do not serialize. This package owns its generate queue.

## Isolation Demo

Package-local web page. Not another product.

```sh
make -C packages/lib/chunk-sampler demo
```

Agent path, no browser:

```sh
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
```

Safe default: fixture pack, labeled **SAMPLE DATA**. A real pack folder is labeled **REAL PACK**.

Full contract: `docs/specs/20261219180913-initial-chunk-sampler.md`. Implementation waits until Phase 06.
