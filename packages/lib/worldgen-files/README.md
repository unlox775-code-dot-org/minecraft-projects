# worldgen-files

`packages/lib/worldgen-files` is a **lib** package. It owns behavior: list biomes, read a biome as a whole place, write a Biome Pack from a Biome Idea, and explain which files make that place.

**Durable data owned: none.** Callers pass a pack folder. This package may read the local vanilla data cache and write a pack into a caller-chosen folder. Saved experiments and pack snapshots belong to `packages/datastore/experiment-store`. Vanilla game files stay in a local gitignored cache and are never committed.

In this project a **biome** is the whole place: hills, colors, weather, surface, vegetation, 3D block geometry, and the generation that produces that land.

## Planning operations

These names are planning contracts from the slice-up plan.

- `listVanillaBiomes(minecraftVersion, packFolder)` returns biome names and short labels.
- `readVanillaBiome(minecraftVersion, biomeName, packFolder)` returns a Vanilla Biome Card for the whole biome, including custom pack folders.
- `writeBiomePack(...)` returns Biome Pack files and guess notes. Optional destination biome name and namespace are accepted.
- `explainBiomePack(minecraftVersion, packFolder, optionalBiomeName)` returns which files contribute hills, colors, placement, surface, features, and geometry.
- `inspectPack(minecraftVersion, packFolder, optionalBiomeName)` is the shared pack-folder inspection for generation, session start, snapshot save, and launch.
- `readPackFile(minecraftVersion, packFolder, relativePath)` returns one contributing file’s contents and role.
- `getVanillaCacheStatus(minecraftVersion)` reports whether the local vanilla cache is present.
- `getVanillaGenerationSource(minecraftVersion)` returns the vanilla generation token `vanilla:<version>`.

Every call returns a result object. Failures are `permanent` or `transient` and name the version, folder, and biome when known. First implementation targets Minecraft Java Edition 26.4.1. Customer responses live in `customers/*.md`.

## Customers

- Isolation Demo: `customers/00-isolation-demo.md`
- `packages/lib/chunk-sampler`
- `packages/lib/minecraft-session`
- `packages/datastore/experiment-store`
- `apps/fast-preview-lab`
- `apps/minecraft-lab`

This package consumes no other package in the selected slice.

## Isolation Demo

Package-local desktop web page. Launch planning command:

```sh
make -C packages/lib/worldgen-files demo
make -C packages/lib/worldgen-files demo-agent
```

Focus inputs: Minecraft version, pack folder, biome name, biome idea, base biome. Reads default to real read-only vanilla data. Writes default to a sandbox folder. Real, sample, and sandbox data are labeled on the page.

An agent can call the same functions and inspect pack files and biome cards without a browser.

## Spec

The initial product spec is `docs/specs/20261219180913-initial-worldgen-files.md`. It stays `Spec Status: unresolved` until Phase 06 implements and validates the package.

Implementation waits until Phase 06.
