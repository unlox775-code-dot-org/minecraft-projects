Depends On: none

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:04Z
Product: packages/lib/worldgen-files

# 01 — Vanilla cache, list, read, explain, and inspectPack

This is the first implementation work order for `packages/lib/worldgen-files`. It builds the read surface: local vanilla-cache status, biome listing, whole-place biome cards, one-file reads, pack explanation, and the shared pack-folder inspection. It also adds the package-local fixtures those reads need.

`writeBiomePack` is specified in `02-write-biome-pack.md`. The Isolation Demo, `demo-agent`, overlapping-write proofs, and live write-recovery proofs are specified in `03-isolation-demo-concurrency-write-recovery.md`.

This package consumes no other package in the selected slice. Cross-product spec dependencies: none.

## Product kind and data ownership

This product lives at `packages/lib/worldgen-files`.

- **Lib package:** it owns behavior and the public functions that list biomes, read a biome as a whole place, write a Biome Pack, and explain which files make that place. This spec implements the read half of that surface.
- **Apps are runnable products.** The production apps in this slice are `apps/fast-preview-lab` and `apps/minecraft-lab`. This package is imported by those apps and by other packages.
- **UI packages own reusable screens.** This slice selected zero UI packages. This package does not become a UI package.
- **Datastore packages own durable data.** Durable ideas, pack snapshots, seeds, and volume records belong to `packages/datastore/experiment-store`.

**Durable data owned by worldgen-files: none.**

This package may:

- read a caller-chosen pack folder;
- read the local vanilla data cache, which is a gitignored extract of the targeted Minecraft release, not production experiment data;
- write a pack into a caller-chosen folder (write path is spec `02-write-biome-pack.md`).

The caller owns that folder after a write returns. The experiment store is the authority for saved experiments and pack snapshots. The vanilla cache is a local read-only extract of game data. This package does not keep an experiment list, a seed-sweep archive, generated Block Volumes, or live Minecraft sessions.

This package does not download or redistribute Minecraft jars, assets, or extracted vanilla dumps. The vanilla cache is downloaded or generated on the development machine by the local workshop setup. This spec reads that cache when it is present and reports a named setup failure when it is missing.

## Terms used in this spec

| Name | Meaning |
| --- | --- |
| Biome | The whole place a player sees and walks through: hills and valleys, colors, weather, surface blocks, vegetation, 3D block geometry, and the generation that produces that land. A biome identifier or biome JSON file is one part of that place. |
| Biome Pack | The Minecraft data pack that realizes a biome. A **data pack** is a folder Minecraft can load with `pack.mcmeta` and JSON under `data/<namespace>/`. For this slice the pack covers the biome file, placement, noise settings, density functions, material rules, features, and the other files that generate the land. |
| Vanilla Biome Card | The readable attributes of one existing biome as a whole place, plus the raw files that produce it. |
| Block Volume | A 3D box of generated blocks for one pack, one seed, and one region. This package does not generate volumes. `chunk-sampler` does. |
| Seed | The number Minecraft uses to start world generation. Same pack and same seed should generate the same land. |
| Vanilla data cache | Local extracted worldgen JSON for the targeted Minecraft Java Edition release. Downloaded or generated on the development machine. Never committed or redistributed. |
| Sandbox pack folder | A package-local gitignored folder used for test writes. Isolated from vanilla cache and from the experiment store. Spec `02-write-biome-pack.md` writes here. |
| Namespace | The Minecraft content id prefix, such as `minecraft` in `minecraft:windswept_hills`. Custom packs in this slice use a caller-supplied or default namespace such as `workshop`. |
| Density function | A Minecraft worldgen file that computes a number for each 3D point. `final_density` is the function that decides solid versus air, and therefore the 3D block geometry of hills. |
| Noise settings | The worldgen file that chooses terrain height, sea level, and which density functions and material rules apply. |
| Material rules | The surface-block rules, stored in current Minecraft as `surface_rule` inside noise settings. They decide grass, stone, sand, and similar blocks on the land. |
| Placed feature | A worldgen file that says where a configured feature, such as a tree or ore vein, appears. |
| Climate values | Temperature, humidity, continentalness, erosion, depth, and weirdness. They decide where a biome appears in the world. |
| Isolation Demo | This package’s factory-floor UI. Built in spec `03-isolation-demo-concurrency-write-recovery.md`. |

Planning operation names implemented by this spec:

- `listVanillaBiomes`
- `readVanillaBiome`
- `explainBiomePack`
- `readPackFile`
- `inspectPack` (shared pack-folder inspection; planning aliases: `inspectPackForGeneration`, `inspectPackForSession`, `inventoryPackForSnapshot`, `inspectPackForLaunch`)
- `getVanillaCacheStatus`
- `getVanillaGenerationSource`

`writeBiomePack` is out of scope for this spec.

## Product goals this spec covers

1. Let a caller list the biomes in a pack folder for a Minecraft version.
2. Let a caller read one biome as a whole place: hills, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and the files that produce that land. This read works on the vanilla cache and on a custom pack folder.
3. Let a caller explain an existing pack: which files contribute hills, colors, placement, surface, features, and geometry, and which referenced ids are missing.
4. Let a caller inspect a pack folder with an optional biome name and learn whether generation, session start, snapshot save, and launch can proceed, including pack hash and the copy list.
5. Serve Fast Preview Lab, Minecraft Lab, chunk-sampler, minecraft-session, experiment-store, and the later Isolation Demo through the same public read functions.
6. Make pack files and biome cards inspectable without a browser, so an AI helper can read a biome and explain the files without a UI.
7. Keep the founder’s meaning of biome intact: the land and its generation belong to the biome, together with colors and the biome file.

## Boundaries

This package reads vanilla or custom pack files and, in a later spec, writes or explains a Biome Pack.

Neighboring products do other jobs:

- `packages/lib/chunk-sampler` generates a Block Volume or seed sweep from a pack, with no client window.
- `packages/lib/minecraft-session` starts Minecraft with a pack and seed, then enters spectator.
- `packages/datastore/experiment-store` keeps saved ideas, pack snapshots, seeds, and volume records.
- `apps/fast-preview-lab` owns the founder screens for vanilla biomes, new ideas, preview, and seed sweep, including the AI-assisted “guess a pack from this idea” loop.
- `apps/minecraft-lab` starts a client or server with a custom pack. It does not author biome ideas.

This package does not:

- generate blocks, draw a 3D preview, or launch Minecraft;
- save experiments or own a durable catalog;
- download or redistribute Minecraft jars, assets, or extracted vanilla dumps;
- become a general modding SDK for items, structures, dimensions, or Bedrock;
- invent another app, UI package, or Isolation Demo product.

## Library surface for this spec

Import path for planning: `packages/lib/worldgen-files`.

Callers import the package from `packages/lib/worldgen-files` and invoke the functions below. Phase 06 of this spec adds the package entry that exports these names. `writeBiomePack` may be absent or unimplemented until spec `02-write-biome-pack.md`; if it is exported early it must not pretend a write succeeded.

Every function takes an explicit `minecraftVersion`. Reads take `packFolder`. The package does not hide a global “current biome.” Callers may read concurrently.

Targeted first-implementation release is **26.4.1**, data pack format **129.0**. A pack whose format does not match `minecraftVersion` fails with `version-mismatch`. Phase 06 copies worldgen schemas from that release’s vanilla data generator. If a worldgen folder name differs from the layout below, that generator is the authority; record the actual path in this spec’s Resolution.

`readVanillaBiome` keeps that name and accepts a custom pack folder as well as the vanilla cache.

`explainBiomePack(minecraftVersion, packFolder, biomeName?)` accepts an omitted biome name when the pack contains one custom biome. If the name is omitted and the pack has several biomes, the result includes the biome list and either explains the pack as a folder or fails with `biome-name-required`.

`inspectPack(minecraftVersion, packFolder, biomeName?)` is the shared pack-folder inspection. `biomeName` is optional. Generation, session start, snapshot inventory, and Minecraft Lab launch all call this one function. Optional `sourceHint` such as `experiment-snapshot` is accepted.

### Vanilla cache and generation source

The vanilla card cache is a read extract. It is **not** a legal generation, session, or launch `packFolder`. Vanilla generation and launch use `getVanillaGenerationSource`, which returns token `vanilla:<minecraftVersion>`. Generation uses the game’s own vanilla data with no overlay pack.

`getVanillaCacheStatus(minecraftVersion)` returns whether the local vanilla cache exists, the cache path, the version, and a failure when the cache is missing.

`getVanillaGenerationSource(minecraftVersion)` returns:

- on success: `ok: true`, `packFolder` token `vanilla:<minecraftVersion>`, `generationSource: vanilla-datapack`, `minecraftVersion`;
- when local game files or the generation source are missing: permanent `vanilla-generation-source-missing`, naming version and expected folder.

Inspecting the vanilla card cache as a generation folder returns `not-a-datapack` or names that the cache is not a generation source.

A missing vanilla cache is a reported setup problem: code `vanilla-cache-missing`, with the version and expected folder named. A self-contained custom pack whose referenced ids all live inside the pack does not need that cache. Missing cache blocks inspection only when a referenced vanilla id must be checked and the cache is absent. In that case `loadable` is unknown or false with `vanilla-cache-missing` named. This package never silently returns a fixture biome list as success.

`inspectPack` must also accept the vanilla generation token `vanilla:<minecraftVersion>` and return `generationSource: vanilla-datapack` when that source exists.

### Shared pack layout Minecraft and the generator load

```text
<packFolder>/
  pack.mcmeta
  data/<namespace>/worldgen/biome/...
  data/<namespace>/worldgen/density_function/...
  data/<namespace>/worldgen/noise/...
  data/<namespace>/worldgen/noise_settings/...
  data/<namespace>/worldgen/placed_feature/...
  data/<namespace>/worldgen/configured_feature/...
  data/<namespace>/worldgen/world_preset/ or dimension / biome_source files the targeted release needs
```

`writeBiomePack` in spec `02-write-biome-pack.md` writes `pack.mcmeta` with `min_format` and `max_format` `[129, 0]`:

```json
{
  "pack": {
    "description": "Workshop biome pack",
    "min_format": [129, 0],
    "max_format": [129, 0]
  }
}
```

A biome-file-only overlay can be complete and loadable. Generated hills change only when noise settings or density functions are overridden. `hillsChangeGeneration` reports that fact.

Default namespace is `workshop`. A custom pack may also override vanilla ids under `minecraft` when the idea needs that overlay.

A fixture pack includes marker file `.worldgen-files-fixture` so `inspectPack` can return `generationSource: fixture-pack`. When the caller passes `sourceHint: "experiment-snapshot"`, inspection returns `generationSource: experiment-snapshot`. Otherwise a snapshot folder inspects as `custom-pack`.

### Input and output shapes

**BiomeListEntry**

- `name`: namespaced id, such as `minecraft:windswept_hills`
- `label`: short human label, such as `windswept hills`
- `source`: `vanilla` or `pack`

**VanillaBiomeCard**

- `name`, `label`, `minecraftVersion`, `packFolder`
- `wholePlace`: plain-language sections for hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and generation
- `colors`: grass, foliage, water, sky, and fog when the files supply them
- `climate`: the climate values that place the biome, when present
- `files`: list of `PackFileRef` that contribute to this biome
- `unknowns`: fields the files contain that this version of the package cannot yet describe in plain language
- `rawNearby`: paths of the contributing files, so a caller can open them
- `failure`: empty on success

If a side file is missing, return the card with `unknowns` filled and name that file. Do not return an empty card as success.

**PackFileRef**

- `path`: path relative to the pack folder
- `kind`: `biome`, `noise_settings`, `density_function`, `noise`, `material_rule`, `placed_feature`, `configured_feature`, `dimension`, `biome_source`, or `other`
- `role`: `hills`, `colors`, `placement`, `surface`, `features`, `geometry`, `weather`, `carvers`, `spawns`, or `other`

**PackExplanation**

- `biomeName`, `packFolder`, `minecraftVersion`
- `files`: each contributing file with `kind`, `role`, and a one-sentence explanation
- `missingReferences`
- `loadable`: true when every referenced id the pack needs is present and the files parse for the targeted version
- `packContentHash` on a completed pack
- `waitedForWrite` when this call waited for an in-flight write
- `failure`: empty on success

**PackFileContents**

- `path`, `kind`, `role`
- `excerpt`: short text excerpt
- `contents`: full file text
- `failure`: empty on success

**PackInspection** (returned by `inspectPack`)

- `ok`, `readable`, `loadable`
- `completeForGenerator`, `completeForSession`, `completeForLaunch` — one shared completeness check in this slice: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims. A single readable biome file is not enough.
- `minecraftVersion`, `packFolder`, `packFormat` as `{ major, minor }`
- `packContentHash`
- `generationSource`: `custom-pack`, `vanilla-datapack`, `fixture-pack`, or a caller `sourceHint` such as `experiment-snapshot`
- `namespace`, `biomes` / `biomeNames`, `biomeName` when known
- `files`: authoritative copy list including `pack.mcmeta`, each with `path`, `kind`, `role`, `byteLength`, `sha256`. Paths are relative, use `/`, and stay inside `packFolder`. The list excludes editor droppings, temp write files, and anything outside the pack folder.
- `missingReferences`, `incompleteWrite`, `waitedForWrite`
- `writeState`: `complete` or `write-incomplete`
- `packMcmetaPresent`
- `hillsChangeGeneration`: true when the pack overrides noise settings or density functions
- `suggestedWorldDatapackName`: `workshop-<biomePath>` when one custom biome is present, for example `workshop-steep_hills`. Otherwise `workshop-pack`, or `<namespace>-pack`.
- `failure`

When `biomeName` is omitted and the pack contains exactly one custom biome, fill `biomeName` on the result. Empty biome list on a custom pack is `no-biome-files`.

A complete but unloadable pack may still be inventoried: files fully written, `loadable: false`, missing ids named. An incomplete write is not a finished pack.

If a pack cannot load as a data pack, inspection returns permanent `requires-loader` and names the loader.

A path that escapes the pack folder is permanent `path-outside-pack`.

**VanillaCacheStatus**

- `present`, `cachePath`, `minecraftVersion`, `failure`

**VanillaGenerationSource**

- `ok`, `packFolder` token `vanilla:<minecraftVersion>`, `generationSource: vanilla-datapack`, `minecraftVersion`, `failure`

### Hash rules

Hash only a completed pack. Do not hash a folder mid-write.

Algorithm: SHA-256 over UTF-8 `minecraftVersion`, a newline, then for each copy-list file sorted by relative path with `/`: the path, a NUL byte, the lowercase hex SHA-256 of the file bytes, and a newline. The result is lowercase hex.

Same files and same version produce the same hash. Two inspections of `fixtures/complete-hill-pack` return the same hash. A later rewrite produces a new hash; that rewrite proof belongs to spec `02-write-biome-pack.md` and spec `03-isolation-demo-concurrency-write-recovery.md`.

`packContentHash` is on `inspectPack` and on `explainBiomePack` for a completed pack.

### Failure result

Every function returns a result object. A thrown exception is not the customer contract.

Failure fields:

- `kind`: `permanent` or `transient`
- `code`: machine-readable. Permanent codes used by this spec include `pack-folder-missing`, `vanilla-cache-missing`, `vanilla-generation-source-missing`, `biome-not-found`, `biome-name-required`, `version-mismatch`, `missing-feature`, `missing-reference`, `write-incomplete`, `unreadable-pack`, `unreadable-json`, `pack-mcmeta-missing`, `no-biome-files`, `not-a-datapack`, `requires-loader`, `path-outside-pack`, `permission-denied`. Transient codes include `io-busy` and `write-wait-timeout`.
- `message`: plain-language sentence
- `minecraftVersion`, `packFolder`, `biomeName` when known
- `path` when a specific file failed
- `missingReferences` when ids are absent

Results echo `minecraftVersion`, `packFolder`, and `biomeName` when those inputs exist, so a caller can drop a stale card.

Permanent failures name what was wrong and do not ask the caller to “try once.” Transient failures, such as a brief filesystem busy state, are retried by this package with backoff bounded by time. After the time bound, the package returns the failure and keeps the named reason.

The package never drops a read to simplify its own work. Background cleanup of the sandbox yields to in-flight reads.

`biome-not-found` is returned only when the caller passed a biome name.

## Interface inventory for this spec

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `listVanillaBiomes` | `fast-preview-lab`, Isolation Demo, `minecraft-lab` when showing biomes in a pack, `chunk-sampler` when checking a pack has biomes | `minecraftVersion`, `packFolder` | list of `BiomeListEntry` | reads the chosen pack folder or vanilla cache; writes nothing | permanent: folder missing, cache missing, unreadable files, version mismatch. transient: filesystem busy, retried by this package |
| `readVanillaBiome` | `fast-preview-lab`, Isolation Demo | `minecraftVersion`, `biomeName`, `packFolder` | `VanillaBiomeCard` for the whole biome | reads biome file and the noise, density, material, feature, and placement files that make that place; writes nothing | permanent: biome not found, folder missing, unreadable biome file. Card may still return with `unknowns` filled when a side file is missing, and names that file |
| `explainBiomePack` | `fast-preview-lab`, Isolation Demo, `minecraft-lab`, `minecraft-session`, `chunk-sampler`, `experiment-store` when attaching a pack snapshot | `minecraftVersion`, `packFolder`, optional `biomeName` | `PackExplanation` | reads the chosen pack folder; writes nothing | permanent: folder missing, biome not in pack, `biome-name-required` on a multi-biome pack with no name, unreadable JSON. Missing referenced feature is named; `loadable` is false |
| `readPackFile` | Isolation Demo, `fast-preview-lab` Files strip, `experiment-store` when copying a snapshot file list, other customers after a named failure | `minecraftVersion`, `packFolder`, `relativePath` | `PackFileContents` | reads one file under the pack folder; writes nothing | permanent: path outside the pack, file missing, unreadable |
| `inspectPack` | `chunk-sampler`, `minecraft-session`, `experiment-store`, `minecraft-lab`, `fast-preview-lab` Preview / Sweep / reopen, Isolation Demo | `minecraftVersion`, `packFolder`, optional `biomeName`, optional `sourceHint` | `PackInspection` | reads the chosen pack folder or vanilla generation token; writes nothing | permanent: folder missing, not a datapack, version mismatch, write-incomplete after wait, missing references with `loadable` false. transient: `io-busy`, `write-wait-timeout` |
| `getVanillaCacheStatus` | `fast-preview-lab` Setup, Isolation Demo | `minecraftVersion` | `VanillaCacheStatus` | reads whether the local vanilla cache exists; writes nothing | permanent setup: cache missing, with version and expected path |
| `getVanillaGenerationSource` | `chunk-sampler`, `minecraft-session`, `minecraft-lab` | `minecraftVersion` | `VanillaGenerationSource` | names the vanilla generation / session token; writes nothing | permanent: `vanilla-generation-source-missing` |

`readPackFile` is a supporting read so customers can show one contributing file without re-parsing the pack. `inspectPack` is the required preflight for generation, session start, snapshot save, and Minecraft Lab launch.

`listVanillaBiomes` reads biome ids from `data/<namespace>/worldgen/biome/*.json` in a datapack, and from the equivalent vanilla-cache layout for the targeted release. Custom ids such as `workshop:steep_hills` return `source: pack`. Vanilla ids return `source: vanilla`. Search is a client-side filter; this function returns every biome in the chosen folder.

### Concrete operation sentences

- `listVanillaBiomes("26.4.1", vanillaCacheFolder)` returns biome names and short labels from that cache.
- `readVanillaBiome("26.4.1", "minecraft:windswept_hills", vanillaCacheFolder)` returns a Vanilla Biome Card covering hills, colors, geometry, generation, and the files that produce them.
- `explainBiomePack("26.4.1", fixtureOrSandboxFolder, "workshop:steep_hills")` returns which files contribute hills, colors, placement, surface, features, and geometry.
- `readPackFile("26.4.1", packFolder, "data/workshop/worldgen/density_function/steep_hills.json")` returns that file’s contents and its geometry role.
- `inspectPack("26.4.1", packFolder)` returns loadable, completeness flags, biomes, copy list, and `packContentHash` with no biome name required.
- `getVanillaGenerationSource("26.4.1")` returns pack folder token `vanilla:26.4.1` for generation and session start with no overlay pack.
- `getVanillaCacheStatus("26.4.1")` reports present or missing with the expected path.

The earlier `"1.21.x"` examples in planning docs are historical planning strings. This spec uses `26.4.1` unless the local cache records another installed targeted release.

## Concurrency and customer-first rules for reads

- Reads may run at the same time. Concurrent inspections of one completed fixture both succeed. Callers are not told to serialize.
- A read of a folder that is being written waits for that write to finish or returns the last complete pack, and says which it did. The wait bound is 30 seconds. After that bound the call returns transient `write-wait-timeout` with the folder named. The package owns this wait. Callers are not told to serialize. Spec `02-write-biome-pack.md` adds the writer; spec `03-isolation-demo-concurrency-write-recovery.md` proves the live wait. This spec must still implement the wait-or-complete-pack rule and must treat a static `write-incomplete` fixture as incomplete.
- Ordinary list, read, inspect, explain, and read-file calls return within 15 seconds including time-bounded IO retries.
- Transient `io-busy` is retried with backoff bounded by those same times.
- Sandbox cleanup never rejects a list, read, inspect, or explain call, and never deletes a caller-chosen destination folder.
- If a write is still in flight when inspection starts, inspection waits rather than failing immediately with `write-incomplete`. After the writer finishes, inspection runs on the completed folder. If the write ends incomplete, `write-incomplete` names files that landed and files that did not.
- Reads see a complete pack or a named incomplete / missing failure.
- Events carry sequence numbers starting at 1. A gap names the missing range. The function return value remains the source of truth.

Forbidden producer contracts: reject a read and tell the caller to click again; retry once then move on; require callers to serialize with writes; drop a read because sandbox cleanup is running; return success for a missing folder by substituting another pack; silently return a fixture biome list when the real cache is missing.

## Fixtures this spec owns

JSON and `pack.mcmeta` only. No vanilla dumps, jars, or assets.

- `packages/lib/worldgen-files/fixtures/complete-hill-pack/` — loadable custom hill pack for 26.4.1, format 129.0, marker `.worldgen-files-fixture`
- `packages/lib/worldgen-files/fixtures/unloadable-missing-feature/` — complete files, `loadable: false`, at least one missing referenced id named
- `packages/lib/worldgen-files/fixtures/write-incomplete/` — inspection returns `write-incomplete` and names the folder
- `packages/lib/worldgen-files/fixtures/version-mismatch/` — pack format does not match 26.4.1

Keep vanilla data, sandbox packs, and game files out of git.

A byte-identical copy of `complete-hill-pack` inspects to the same hash and file list. Re-inventory of a copied snapshot folder returns the same file list and loadable flag.

## Event and telemetry expectations for this spec

**External events** another package can subscribe to, emitted by the operations in this spec:

| Event | When | Payload |
| --- | --- | --- |
| `biomes-listed` | `listVanillaBiomes` finished | version, pack folder, biome count |
| `biome-read` | `readVanillaBiome` finished | version, pack folder, biome name |
| `pack-explained` | `explainBiomePack` finished | version, pack folder, biome name, loadable |
| `pack-file-read` | `readPackFile` finished | pack folder, relative path |
| `pack-inspected` | `inspectPack` finished | version, pack folder, biome name if any, loadable, completeForGenerator, packContentHash |

Every event carries a sequence number starting at 1.

Events are notifications. The function return value remains the source of truth. A missed event must not hide a completed read: the caller still has the result object, and a later `explainBiomePack` or `inspectPack` can re-read the folder.

**Internal telemetry** for later Diagnostics:

- operation name, start and end time, duration;
- pack folder, version, biome name;
- files read;
- retry attempts for transient IO;
- vanilla cache present or missing;
- whether a read waited for an in-flight write.

Telemetry stays local to the process. It is not durable production data.

## Customer assumptions this spec must satisfy

Phase 04 customer requests and Phase 05 producer responses are recorded in `customers/*.md`. For the read surface this package assumes:

- **fast-preview-lab** imports this package in-process. It lists and cards vanilla and custom packs, explains and inspects, and uses `getVanillaCacheStatus` on Setup. Preview and Sweep preflight with `inspectPack`. `readPackFile` is a public operation.
- **minecraft-lab** inspects a pack folder before Start is enabled, with biome name optional. It does not receive a hidden default pack. A self-contained custom pack does not require the vanilla card cache.
- **minecraft-session** requires `inspectPack` before start, copies the returned file list into the world, and records `packContentHash`. Vanilla start uses token `vanilla:<version>`. This package does not copy files into a world.
- **chunk-sampler** requires `inspectPack` before generate and sweep. It records `packContentHash`. Vanilla generation uses the same token. The vanilla card cache is not a generation pack folder.
- **experiment-store** inventories a pack folder with `inspectPack` and no required biome name, then copies the returned file list. A complete unloadable pack may still be saved with `loadable: false`. An incomplete write is not saved as a finished snapshot. This package does not write the store snapshot folder.

No customer is required to serialize calls. No customer is required to launch Fast Preview Lab to use this package.

## Implementation checklist

- [x] Create the package library entry that exports the public read functions named above.
- [x] Resolve `minecraftVersion` and `packFolder`; detect a missing vanilla cache.
- [x] Implement `getVanillaCacheStatus` and `getVanillaGenerationSource`.
- [x] Implement `listVanillaBiomes` from biome JSON in the vanilla cache and in a datapack folder.
- [x] Implement `readVanillaBiome` and build the Vanilla Biome Card, including contributing files, on both the vanilla cache and a custom pack folder.
- [x] Implement `readPackFile` with path containment under the pack folder.
- [x] Implement `explainBiomePack` with optional biome name, role labels, and missing-reference detection.
- [x] Implement `inspectPack` as the shared pack-folder inspection, including hash, copy list, completeness flags, fixture marker, vanilla generation token, and wait-for-write.
- [x] Return structured permanent and transient failures, including the Phase 05 code list that applies to reads.
- [x] Emit the external events listed above, with sequence numbers starting at 1.
- [x] Add fixtures under `fixtures/` with no vanilla dumps.
- [x] Keep vanilla data, sandbox packs, and game files out of git.
- [x] Run the acceptance criteria and record results in this spec’s Resolution section when implementation is complete.
- [x] Leave `Spec Status: unresolved` until that validation is done.

## Acceptance criteria

This spec is complete only when all of the following are true.

1. The package entry exports `listVanillaBiomes`, `readVanillaBiome`, `explainBiomePack`, `readPackFile`, `inspectPack`, `getVanillaCacheStatus`, and `getVanillaGenerationSource`. Every call returns a result object. Failures carry `kind`, `code`, `message`, and version / folder / biome / path / missing ids when known.
2. `listVanillaBiomes` on a real local vanilla cache returns `minecraft:plains` and `minecraft:windswept_hills` with labels. If the cache is missing, the call returns `vanilla-cache-missing` with the version and expected path named, and does not return a fixture list as success.
3. `readVanillaBiome(..., "minecraft:windswept_hills", ...)` returns a card whose whole-place text covers hills, colors, surface, features, and geometry, and whose files include the biome file and at least one density or noise file. The same read works on a custom pack folder, including `fixtures/complete-hill-pack`.
4. `explainBiomePack` on `fixtures/complete-hill-pack` labels hills or geometry, surface, and features. Calling it with no biome name on that one-biome pack still explains the folder. A multi-biome pack with no name returns the biome list and either explains the folder or fails with `biome-name-required`.
5. `inspectPack` on `fixtures/complete-hill-pack` with no biome name returns `completeForGenerator: true`, `completeForSession: true`, `completeForLaunch: true`, a copy list that includes `pack.mcmeta`, `generationSource: fixture-pack`, and a stable `packContentHash`. Two inspections of that fixture return the same hash.
6. `inspectPack` on `fixtures/unloadable-missing-feature` returns `loadable: false` and names the missing id. The complete file list may still be returned. `inspectPack` on `fixtures/write-incomplete` returns `write-incomplete`. `inspectPack` on `fixtures/version-mismatch` returns `version-mismatch`.
7. A missing pack folder returns `pack-folder-missing` with the path named. `readPackFile` refuses a path outside the pack with `path-outside-pack` and names the path.
8. `getVanillaCacheStatus("26.4.1")` reports present or missing with the expected path. `getVanillaGenerationSource` returns token `vanilla:26.4.1` when local game files exist, and `vanilla-generation-source-missing` when they do not. Inspecting the vanilla card cache as a generation folder returns `not-a-datapack` or names that the cache is not a generation source. `inspectPack` of token `vanilla:26.4.1` succeeds when local game files exist.
9. Concurrent inspections of one completed fixture both succeed. The caller did not serialize.
10. No Minecraft jar, asset, or extracted vanilla dump is committed.
11. Tests against fakes are not enough for items 2, 3, and 8. Those use real local vanilla data when the cache exists, or record a setup skip that names the missing cache. Concurrency item 9 runs against the real package inspect path.
12. Headless library calls of list, read, explain, inspect, and read-file succeed with no Isolation Demo and no browser. Spec `03-isolation-demo-concurrency-write-recovery.md` adds `demo-agent`; this spec must already make those library calls possible.

## Out of scope for this spec

- `writeBiomePack` and hill-idea guessing (`02-write-biome-pack.md`).
- Isolation Demo page, `demo-agent`, overlapping-write proofs, and live write-recovery proofs (`03-isolation-demo-concurrency-write-recovery.md`).
- Generating Block Volumes or drawing Fast Preview.
- Launching Minecraft.
- Saving experiments.
- Real block textures, caves as the main view, Distant Horizons-style far terrain.
- A general natural-language model as a required first-version dependency.

## Resolution

Resolved on 2026-12-20 after implementing the spec 01 read surface in `packages/lib/worldgen-files`.

The package entry `index.js` exports async `listVanillaBiomes`, `readVanillaBiome`, `explainBiomePack`, `readPackFile`, `inspectPack`, `getVanillaCacheStatus`, and `getVanillaGenerationSource`. `writeBiomePack` is not exported. Every call returns a result object. Failures carry `kind`, `code`, `message`, and version / folder / biome / path / missing ids when known.

Default vanilla cache path: `~/.cache/minecraft-projects/vanilla-cache/<minecraftVersion>`, override `WORLDGEN_FILES_VANILLA_CACHE`. `make -C packages/lib/worldgen-files ensure-cache` copies or extracts worldgen JSON from local files already on this machine. This package does not download Minecraft.

26.4.1 worldgen layout recorded from the local vanilla data generator / jar:

- configured features live in `data/<namespace>/worldgen/feature/`, not `configured_feature/`
- surface rules live in `data/<namespace>/worldgen/material_rule/`, referenced from `noise_settings.material_rule`
- biome spawn settings live under `attributes.minecraft:gameplay/natural_mob_spawns`
- this release’s vanilla extract has no `data/minecraft/dimension/` folder; placement uses `worldgen/world_preset` and `multi_noise_biome_source_parameter_list`
- pack format is 129.0; fixtures write `min_format` / `max_format` `[129, 0]`; inspection also accepts numeric `129`

Validation: `make -C packages/lib/worldgen-files test` — 18 tests, 18 passed, 0 skipped.

1. Package entry exports the seven read functions. Calls return result objects.
2. Real local cache list includes `minecraft:plains` and `minecraft:windswept_hills` with labels. A missing cache returns `vanilla-cache-missing` with version and expected path, and does not return a fixture list as success.
3. `readVanillaBiome` on real `minecraft:windswept_hills` returns whole-place text covering hills, colors, surface, features, and geometry, plus the biome file and density/noise files. The same read works on `fixtures/complete-hill-pack`.
4. `explainBiomePack` on the complete fixture labels hills or geometry, surface, and features. Omitting the biome name on that one-biome pack still explains the folder. A multi-biome pack with no name returns the biome list and explains the folder.
5. `inspectPack` on `fixtures/complete-hill-pack` returns complete-for-generator/session/launch, copy list including `pack.mcmeta`, `generationSource: fixture-pack`, `loadable: true`, and a stable hash across two inspections.
6. Unloadable fixture returns `loadable: false` and names `workshop:missing_hill_feature`. Write-incomplete fixture returns `write-incomplete`. Version-mismatch fixture returns `version-mismatch`.
7. Missing pack folder returns `pack-folder-missing` with the path named. `readPackFile` refuses `../secret.json` with `path-outside-pack`.
8. `getVanillaCacheStatus("26.4.1")` reports present with the expected path. `getVanillaGenerationSource` returns `vanilla:26.4.1`. Inspecting the vanilla card cache returns `not-a-datapack` and names that the cache is not a generation source. `inspectPack("26.4.1", "vanilla:26.4.1")` succeeds because local game files exist.
9. Concurrent inspections of the completed fixture both succeed without caller serialization.
10. No Minecraft jar, asset, or extracted vanilla dump is committed.
11. Items 2, 3, and 8 ran against the real local vanilla cache at `~/.cache/minecraft-projects/vanilla-cache/26.4.1`. Concurrency item 9 ran against the real inspect path.
12. Headless list, read, explain, inspect, and read-file succeed with no Isolation Demo and no browser.

Left for later numbered specs: `writeBiomePack` (`02-`), Isolation Demo / `demo-agent` / live overlapping-write proofs (`03-`).
