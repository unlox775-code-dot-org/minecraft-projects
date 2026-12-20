# worldgen-files

`packages/lib/worldgen-files` is a **lib** package. It owns behavior: list biomes, read a biome as a whole place, write a Biome Pack from a Biome Idea, and explain which files make that place.

**Durable data owned: none.** Callers pass a pack folder. This package may read the local vanilla data cache and write a pack into a caller-chosen folder. Saved experiments and pack snapshots belong to `packages/datastore/experiment-store`. Vanilla game files stay in a local gitignored cache and are never committed.

In this project a **biome** is the whole place: hills, colors, weather, surface, vegetation, 3D block geometry, and the generation that produces that land.

## Import

```js
import {
  listVanillaBiomes,
  readVanillaBiome,
  writeBiomePack,
  explainBiomePack,
  readPackFile,
  inspectPack,
  getVanillaCacheStatus,
  getVanillaGenerationSource,
} from "./index.js";
```

Callers import this package from `packages/lib/worldgen-files`. Every function is async and returns a result object. Failures carry `kind` (`permanent` or `transient`), `code`, `message`, and version / folder / biome / path / missing ids when known. Thrown exceptions are not the customer contract.

## Public operations

- `listVanillaBiomes(minecraftVersion, packFolder)` returns biome names and short labels.
- `readVanillaBiome(minecraftVersion, biomeName, packFolder)` returns a Vanilla Biome Card for the whole biome, including custom pack folders.
- `writeBiomePack({ minecraftVersion, packFolder, biomeIdea, biomeName?, namespace?, baseBiome? })` turns a Biome Idea into a Biome Pack. Default namespace is `workshop`. Completed writes return `namespace`, `packContentHash`, guess notes, and `waitedBecause` when the write was queued behind an earlier write to the same folder.
- `explainBiomePack(minecraftVersion, packFolder, biomeName?)` returns which files contribute hills, colors, placement, surface, features, and geometry.
- `inspectPack(minecraftVersion, packFolder, biomeName?, sourceHint?)` is the shared pack-folder inspection for generation, session start, snapshot save, and launch. `biomeName` may be omitted. Planning aliases: `inspectPackForGeneration`, `inspectPackForSession`, `inventoryPackForSnapshot`, `inspectPackForLaunch`.
- `readPackFile(minecraftVersion, packFolder, relativePath)` returns one contributing file’s contents and role.
- `getVanillaCacheStatus(minecraftVersion)` reports whether the local vanilla cache is present.
- `getVanillaGenerationSource(minecraftVersion)` returns the vanilla generation token `vanilla:<version>`.

Reads may run concurrently. If a write to the same folder is in flight, a read waits up to 30 seconds or returns the last complete pack. After that bound the call returns transient `write-wait-timeout`. Ordinary reads return within 15 seconds including time-bounded IO retries. Writes to one destination folder are queued in arrival order. A second write is accepted and queued. Transient write IO is retried with backoff bounded by 30 seconds. The vanilla cache is rejected as a write destination with `destination-read-only`.

## Vanilla cache and generation source

Default vanilla cache path:

```text
~/.cache/minecraft-projects/vanilla-cache/<minecraftVersion>
```

Override with `WORLDGEN_FILES_VANILLA_CACHE`. The cache is a read extract of local game data. It is **not** a legal generation, session, or launch `packFolder`. Vanilla generation uses `getVanillaGenerationSource`, which returns `vanilla:<minecraftVersion>` when local game files exist.

This package does not download or redistribute Minecraft jars, assets, or extracted vanilla dumps. `make -C packages/lib/worldgen-files ensure-cache` copies or extracts worldgen JSON from local files already on the development machine into the gitignored cache.

A missing cache is `vanilla-cache-missing` with the version and expected folder named. A self-contained custom pack does not need that cache.

Targeted first implementation: Minecraft Java Edition **26.4.1**, data pack format **129.0**.

26.4.1 worldgen layout used by this package:

```text
data/<namespace>/worldgen/biome/
data/<namespace>/worldgen/density_function/
data/<namespace>/worldgen/noise/
data/<namespace>/worldgen/noise_settings/
data/<namespace>/worldgen/material_rule/
data/<namespace>/worldgen/placed_feature/
data/<namespace>/worldgen/feature/          # configured features in this release
data/<namespace>/worldgen/carver/
data/<namespace>/worldgen/world_preset/
```

## Hash rules

Hash only a completed pack. SHA-256 over UTF-8 `minecraftVersion`, a newline, then for each copy-list file sorted by relative path with `/`: the path, a NUL byte, the lowercase hex SHA-256 of the file bytes, and a newline. The result is lowercase hex.

## Fixtures

JSON and `pack.mcmeta` only. No vanilla dumps, jars, or assets.

- `fixtures/complete-hill-pack/`
- `fixtures/unloadable-missing-feature/`
- `fixtures/write-incomplete/`
- `fixtures/version-mismatch/`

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

The Isolation Demo and `demo-agent` call the same public functions as production customers. `demo` prints `http://127.0.0.1:8766/` unless that port is taken.

## Spec

Numbered work orders:

1. `docs/specs/01-vanilla-cache-list-read-explain-inspect.md`
2. `docs/specs/02-write-biome-pack.md`
3. `docs/specs/03-isolation-demo-concurrency-write-recovery.md`

## Tests

```sh
make -C packages/lib/worldgen-files test
make -C packages/lib/worldgen-files demo
make -C packages/lib/worldgen-files demo-agent ARGS="list --version 26.4.1 --pack <folder>"
```
