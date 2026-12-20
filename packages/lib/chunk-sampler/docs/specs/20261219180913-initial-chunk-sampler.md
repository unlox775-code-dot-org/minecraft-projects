Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/chunk-sampler

# Initial stub: chunk-sampler

## Goal

Generate a Block Volume or seed sweep from a pack, with no client window.

## Boundary

This product lives at `packages/lib/chunk-sampler`. Owns no durable production data. Generated volumes are handed to the caller or saved through experiment-store.

## Expected interfaces

- `prepareRuntime(minecraftVersion, cachePath)` returns ready / missing JDK / missing jars / EULA needed.
- `generateBlockVolume(packFolder, seed, region, generationDepth)` returns a Block Volume.
- `sweepSeeds(packFolder, seedList, region)` streams Block Volumes with seed ids.
- `generationEvents` emits volume-ready, volume-failed, and sweep-progress.

## Isolation Demo

Package-local web tour. Focus inputs: Minecraft version, cache path, pack folder, seed, seed list, region, generation depth. Launch planning command: `make -C packages/lib/chunk-sampler demo`.

## TODO for Phase 03

Expand this stub into a complete product spec: goals, boundaries, interface inventory, screens, Isolation Demo details, customer assumptions, validation plan, and first implementation checklist. Leave `Spec Status: unresolved`.
