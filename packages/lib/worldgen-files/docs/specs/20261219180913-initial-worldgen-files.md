Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/worldgen-files

# Initial stub: worldgen-files

## Goal

Read a vanilla biome as a whole place and write or explain a Biome Pack.

## Boundary

This product lives at `packages/lib/worldgen-files`. Owns no durable production data. It may read the local vanilla data cache and write a pack into a caller-chosen folder.

## Expected interfaces

- `listVanillaBiomes(minecraftVersion, packFolder)` returns biome names and short labels.
- `readVanillaBiome(minecraftVersion, biomeName, packFolder)` returns a Vanilla Biome Card for the whole biome.
- `writeBiomePack(minecraftVersion, biomeName, packFolder, biomeIdea, optionalBaseBiome)` returns Biome Pack files and guess notes.
- `explainBiomePack(minecraftVersion, biomeName, packFolder)` returns which files contribute hills, colors, placement, surface, features, and geometry.

## Isolation Demo

Package-local web tour. Focus inputs: Minecraft version, pack folder, biome name, biome idea, base biome. Launch planning command: `make -C packages/lib/worldgen-files demo`.

## TODO for Phase 03

Expand this stub into a complete product spec: goals, boundaries, interface inventory, screens, Isolation Demo details, customer assumptions, validation plan, and first implementation checklist. Leave `Spec Status: unresolved`.
