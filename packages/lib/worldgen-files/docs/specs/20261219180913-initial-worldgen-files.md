Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/worldgen-files

# worldgen-files

Phase 03 product spec, updated in Phase 05 after customer requests. Names below are the producer contract for Phase 06. Leave this spec unresolved until Phase 06 builds and validates the package.

Phase 05 froze one shared pack-folder inspection, `inspectPack`, for generation, session start, snapshot save, and Minecraft Lab launch. Targeted first-implementation release: Minecraft Java Edition **26.4.1**, data pack format **129.0**.

## Product kind and data ownership

This product lives at `packages/lib/worldgen-files`.

- **Lib package:** it owns behavior and the public functions that list biomes, read a biome as a whole place, write a Biome Pack, and explain which files make that place.
- **Apps are runnable products.** The production apps in this slice are `apps/fast-preview-lab` and `apps/minecraft-lab`. This package is imported by those apps and by other packages.
- **UI packages own reusable screens.** This slice selected zero UI packages. This package does not become a UI package.
- **Datastore packages own durable data.** Durable ideas, pack snapshots, seeds, and volume records belong to `packages/datastore/experiment-store`.

**Durable data owned by worldgen-files: none.**

This package may:

- read a caller-chosen pack folder;
- read the local vanilla data cache, which is a gitignored extract of the targeted Minecraft release, not production experiment data;
- write a pack into a caller-chosen folder.

The caller owns that folder after the write returns. The experiment store is the authority for saved experiments and pack snapshots. The vanilla cache is a local read-only extract of game data. This package does not keep an experiment list, a seed-sweep archive, generated Block Volumes, or live Minecraft sessions.

## Terms used in this spec

These names come from the selected slice-up plan. Specialist terms are defined here the first time they are needed.

| Name | Meaning |
| --- | --- |
| Biome | The whole place a player sees and walks through: hills and valleys, colors, weather, surface blocks, vegetation, 3D block geometry, and the generation that produces that land. A biome identifier or biome JSON file is one part of that place. |
| Biome Idea | A plain-language description of a whole place, such as “hills a bit steeper and closer than vanilla hills, grass on top.” |
| Biome Pack | The Minecraft data pack that realizes a biome. A **data pack** is a folder Minecraft can load with `pack.mcmeta` and JSON under `data/<namespace>/`. For this slice the pack covers the biome file, placement, noise settings, density functions, material rules, features, and the other files that generate the land. |
| Vanilla Biome Card | The readable attributes of one existing biome as a whole place, plus the raw files that produce it. |
| Block Volume | A 3D box of generated blocks for one pack, one seed, and one region. This package does not generate volumes. `chunk-sampler` does. |
| Seed | The number Minecraft uses to start world generation. Same pack and same seed should generate the same land. |
| Vanilla data cache | Local extracted worldgen JSON for the targeted Minecraft Java Edition release. Downloaded or generated on the development machine. Never committed or redistributed. |
| Sandbox pack folder | A package-local gitignored folder used for test writes. Isolated from vanilla cache and from the experiment store. |
| Namespace | The Minecraft content id prefix, such as `minecraft` in `minecraft:windswept_hills`. Custom packs in this slice use a caller-supplied or default namespace such as `workshop`. |
| Density function | A Minecraft worldgen file that computes a number for each 3D point. `final_density` is the function that decides solid versus air, and therefore the 3D block geometry of hills. |
| Noise settings | The worldgen file that chooses terrain height, sea level, and which density functions and material rules apply. |
| Material rules | The surface-block rules, stored in current Minecraft as `surface_rule` inside noise settings. They decide grass, stone, sand, and similar blocks on the land. |
| Placed feature | A worldgen file that says where a configured feature, such as a tree or ore vein, appears. |
| Climate values | Temperature, humidity, continentalness, erosion, depth, and weirdness. They decide where a biome appears in the world. |
| Guess notes | Plain-language sentences that say how a Biome Idea was turned into pack files, what was copied from a base biome, and which wording could not be interpreted safely. |
| Isolation Demo | This package’s factory-floor UI. A founder or developer launches it to operate the package without Fast Preview Lab or Minecraft Lab. It is a customer and a runnable target inside this package. |

Planning operation names:

- `listVanillaBiomes`
- `readVanillaBiome`
- `writeBiomePack`
- `explainBiomePack`
- `readPackFile` (supporting read of one file’s contents and role)
- `inspectPack` (shared pack-folder inspection; planning aliases: `inspectPackForGeneration`, `inspectPackForSession`, `inventoryPackForSnapshot`, `inspectPackForLaunch`)
- `getVanillaCacheStatus`
- `getVanillaGenerationSource`

## Product goals

1. Let a caller list the biomes in a pack folder for a Minecraft version.
2. Let a caller read one biome as a whole place: hills, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and the files that produce that land. This read works on the vanilla cache and on a custom pack folder.
3. Let a caller turn a Biome Idea into a Biome Pack the current targeted game can load, with guess notes in ordinary language.
4. Let a caller explain an existing pack: which files contribute hills, colors, placement, surface, features, and geometry, and which referenced ids are missing.
5. Let a caller inspect a pack folder with an optional biome name and learn whether generation, session start, snapshot save, and launch can proceed, including pack hash and the copy list.
6. Serve Fast Preview Lab, Minecraft Lab, chunk-sampler, minecraft-session, experiment-store, and the Isolation Demo through the same public functions.
7. Make pack files and biome cards inspectable without a browser, so an AI helper can read a biome, write a pack, explain the files, and retry without a UI.
8. Keep the founder’s meaning of biome intact: the land and its generation belong to the biome, together with colors and the biome file.

## Boundaries

This package reads vanilla or custom pack files and writes or explains a Biome Pack.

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

## Library surface

Import path for planning: `packages/lib/worldgen-files`.

Callers import the package from `packages/lib/worldgen-files` and invoke the functions below. The Isolation Demo calls those same functions. An agent uses the same functions with the same inputs and outputs. Phase 06 adds the package entry that exports these names.

Every function takes an explicit `minecraftVersion`. Reads take `packFolder`. The package does not hide a global “current biome.” Callers may read concurrently. Writes to the same destination folder are queued by this package.

Targeted first-implementation release is **26.4.1**. `writeBiomePack` writes `pack.mcmeta` with `min_format` and `max_format` `[129, 0]`. A pack whose format does not match `minecraftVersion` fails with `version-mismatch`. Phase 06 copies worldgen schemas from that release’s vanilla data generator.

`readVanillaBiome` keeps that name and accepts a custom pack folder as well as the vanilla cache.

`explainBiomePack(minecraftVersion, packFolder, biomeName?)` accepts an omitted biome name when the pack contains one custom biome. If the name is omitted and the pack has several biomes, the result includes the biome list and either explains the pack as a folder or fails with `biome-name-required`.

`inspectPack(minecraftVersion, packFolder, biomeName?)` is the shared pack-folder inspection. `biomeName` is optional. Generation, session start, snapshot inventory, and Minecraft Lab launch all call this one function.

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

**PackFileRef**

- `path`: path relative to the pack folder
- `kind`: `biome`, `noise_settings`, `density_function`, `noise`, `material_rule`, `placed_feature`, `configured_feature`, `dimension`, `biome_source`, or `other`
- `role`: `hills`, `colors`, `placement`, `surface`, `features`, `geometry`, `weather`, `carvers`, `spawns`, or `other`

**BiomePackResult**

- `ok`: true or false
- `packFolder`
- `biomeName`: the biome id written
- `files`: list of written `PackFileRef`
- `guessNotes`: list of plain-language sentences
- `uninterpretedPhrases`: idea wording that could not be applied safely
- `missingReferences`: ids the pack names that are not present
- `failure`: empty on success; on failure, a named reason with kind `permanent` or `transient`

**PackExplanation**

- `biomeName`, `packFolder`, `minecraftVersion`
- `files`: each contributing file with `kind`, `role`, and a one-sentence explanation
- `missingReferences`
- `loadable`: true when every referenced id the pack needs is present and the files parse for the targeted version
- `failure`: empty on success

**PackFileContents**

- `path`, `kind`, `role`
- `excerpt`: short text excerpt
- `contents`: full file text
- `failure`: empty on success

**PackInspection** (returned by `inspectPack`)

- `ok`, `readable`, `loadable`
- `completeForGenerator`, `completeForSession`, `completeForLaunch` — one shared completeness check in this slice: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims
- `minecraftVersion`, `packFolder`, `packFormat` as `{ major, minor }`
- `packContentHash`
- `generationSource`: `custom-pack`, `vanilla-datapack`, `fixture-pack`, or a caller `sourceHint` such as `experiment-snapshot`
- `namespace`, `biomes` / `biomeNames`, `biomeName` when known
- `files`: authoritative copy list including `pack.mcmeta`, each with `path`, `kind`, `role`, `byteLength`, `sha256`
- `missingReferences`, `incompleteWrite`, `waitedForWrite`
- `writeState`: `complete` or `write-incomplete`
- `packMcmetaPresent`
- `hillsChangeGeneration`: true when the pack overrides noise settings or density functions
- `suggestedWorldDatapackName`
- `failure`

**VanillaCacheStatus**

- `present`, `cachePath`, `minecraftVersion`, `failure`

**VanillaGenerationSource**

- `ok`, `packFolder` token `vanilla:<minecraftVersion>`, `generationSource: vanilla-datapack`, `minecraftVersion`, `failure`

### Failure result

Every function returns a result object. A thrown exception is not the customer contract.

Failure fields:

- `kind`: `permanent` or `transient`
- `code`: machine-readable. Permanent codes include `pack-folder-missing`, `vanilla-cache-missing`, `vanilla-generation-source-missing`, `biome-not-found`, `biome-name-required`, `version-mismatch`, `idea-empty`, `missing-feature`, `missing-reference`, `destination-read-only`, `write-incomplete`, `unreadable-pack`, `unreadable-json`, `pack-mcmeta-missing`, `no-biome-files`, `not-a-datapack`, `requires-loader`, `path-outside-pack`, `permission-denied`. Transient codes include `io-busy` and `write-wait-timeout`.
- `message`: plain-language sentence
- `minecraftVersion`, `packFolder`, `biomeName` when known
- `path` when a specific file failed
- `missingReferences` when ids are absent

Permanent failures name what was wrong and do not ask the caller to “try once.” Transient failures, such as a brief filesystem busy state, are retried by this package with backoff bounded by time. After the time bound, the package returns the failure and keeps the named reason.

The package never drops a write to simplify its own work. Background cleanup of the sandbox yields to in-flight reads and writes.

## Interface inventory

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `listVanillaBiomes` | `fast-preview-lab`, Isolation Demo, `minecraft-lab` when showing biomes in a pack, `chunk-sampler` when checking a pack has biomes | `minecraftVersion`, `packFolder` | list of `BiomeListEntry` | reads the chosen pack folder or vanilla cache; writes nothing | permanent: folder missing, cache missing, unreadable files, version mismatch. transient: filesystem busy, retried by this package |
| `readVanillaBiome` | `fast-preview-lab`, Isolation Demo | `minecraftVersion`, `biomeName`, `packFolder` | `VanillaBiomeCard` for the whole biome | reads biome file and the noise, density, material, feature, and placement files that make that place; writes nothing | permanent: biome not found, folder missing, unreadable biome file. Card may still return with `unknowns` filled when a side file is missing, and names that file |
| `writeBiomePack` | `fast-preview-lab`, Isolation Demo | `minecraftVersion`, `packFolder` (destination), `biomeIdea`, optional `biomeName`, optional `baseBiome`, optional `namespace` | `BiomePackResult` with pack files, guess notes, and `packContentHash` | writes the caller-chosen destination folder. Default Isolation Demo destination is the sandbox. Vanilla cache is read-only and rejected as a destination | permanent: empty idea, destination missing or read-only, missing referenced feature named, idea cannot be turned into a loadable pack. transient: filesystem busy, retried. Incomplete write reports which files were written and which were not |
| `explainBiomePack` | `fast-preview-lab`, Isolation Demo, `minecraft-lab`, `minecraft-session`, `chunk-sampler`, `experiment-store` when attaching a pack snapshot | `minecraftVersion`, `packFolder`, optional `biomeName` | `PackExplanation` | reads the chosen pack folder; writes nothing | permanent: folder missing, biome not in pack, `biome-name-required` on a multi-biome pack with no name, unreadable JSON. Missing referenced feature is named; `loadable` is false |
| `readPackFile` | Isolation Demo, `fast-preview-lab` Files strip, `experiment-store` when copying a snapshot file list, other customers after a named failure | `minecraftVersion`, `packFolder`, `relativePath` | `PackFileContents` | reads one file under the pack folder; writes nothing | permanent: path outside the pack, file missing, unreadable |
| `inspectPack` | `chunk-sampler`, `minecraft-session`, `experiment-store`, `minecraft-lab`, `fast-preview-lab` Preview / Sweep / reopen, Isolation Demo | `minecraftVersion`, `packFolder`, optional `biomeName`, optional `sourceHint` | `PackInspection` | reads the chosen pack folder or vanilla generation token; writes nothing | permanent: folder missing, not a datapack, version mismatch, write-incomplete after wait, missing references with `loadable` false. transient: `io-busy`, `write-wait-timeout` |
| `getVanillaCacheStatus` | `fast-preview-lab` Setup, Isolation Demo | `minecraftVersion` | `VanillaCacheStatus` | reads whether the local vanilla cache exists; writes nothing | permanent setup: cache missing, with version and expected path |
| `getVanillaGenerationSource` | `chunk-sampler`, `minecraft-session`, `minecraft-lab` | `minecraftVersion` | `VanillaGenerationSource` | names the vanilla generation / session token; writes nothing | permanent: `vanilla-generation-source-missing` |

`readPackFile` is a supporting read so customers can show one contributing file without re-parsing the pack. `inspectPack` is the required preflight for generation, session start, snapshot save, and Minecraft Lab launch. The four slice-up operations remain the founder-facing jobs.

### Concrete operation sentences

- `listVanillaBiomes("26.4.1", vanillaCacheFolder)` returns biome names and short labels from that cache.
- `readVanillaBiome("26.4.1", "minecraft:windswept_hills", vanillaCacheFolder)` returns a Vanilla Biome Card covering hills, colors, geometry, generation, and the files that produce them.
- `writeBiomePack` with version `26.4.1`, the sandbox folder, idea “hills a bit steeper and closer than vanilla hills, grass on top.”, and base `minecraft:windswept_hills` returns the written Biome Pack files and guess notes.
- `explainBiomePack("26.4.1", sandboxFolder, "workshop:steep_hills")` returns which files contribute hills, colors, placement, surface, features, and geometry.
- `readPackFile("26.4.1", sandboxFolder, "data/workshop/worldgen/density_function/steep_hills.json")` returns that file’s contents and its geometry role.
- `inspectPack("26.4.1", sandboxFolder)` returns loadable, completeness flags, biomes, copy list, and `packContentHash` with no biome name required.
- `getVanillaGenerationSource("26.4.1")` returns pack folder token `vanilla:26.4.1` for generation and session start with no overlay pack.

The earlier `"1.21.x"` examples in this spec are historical planning strings. Phase 06 uses `26.4.1` unless the local cache records another installed targeted release.

### writeBiomePack behavior

`writeBiomePack` turns a Biome Idea into pack files. Fast Preview Lab owns the founder-facing guess-and-check loop. This package owns the file write.

Preferred input object: `minecraftVersion`, destination `packFolder`, required non-empty `biomeIdea`, optional destination `biomeName`, optional `namespace` (default `workshop`), optional `baseBiome`. If `biomeName` is omitted, this package derives a namespaced id and returns the id that was written.

Completed writes return `namespace`, `packContentHash`, and `waitedBecause` when the write was queued behind an earlier write to the same folder.

First implementation guess, in order:

1. Resolve `baseBiome`. If omitted, use `minecraft:windswept_hills` when the idea mentions hills, otherwise `minecraft:plains`. Record that choice in guess notes.
2. Copy the base biome’s contributing files into the destination under the chosen namespace, rewritten so ids point at the new files.
3. Apply interpreted idea phrases:
   - steeper / taller hills: raise the density or noise amplitude that controls hill height;
   - closer / tighter hills: shorten the horizontal noise scale so hills sit nearer each other;
   - grass on top: set material rules so the surface block is grass;
   - other phrases that this version cannot apply stay in `uninterpretedPhrases` and in guess notes.
4. Write `pack.mcmeta`, the biome file, placement, noise settings, density functions, material rules, and the features the base biome needs.
5. Run `explainBiomePack` on the written folder. If a referenced feature or density function is missing, return `ok: false`, name the missing ids, and leave the destination files in place so a caller can inspect them. Do not report success for an unloadable pack.
6. Return guess notes that a founder can read without opening JSON.

The destination folder is created if the parent exists and the destination is writable. The package writes files completely, then replaces any previous pack files for the same biome ids in that destination. If the process stops mid-write, the next call reports `write-incomplete` with the files that landed and finishes or fails with a named reason. The package owns that recovery. Callers do not serialize writes.

### Concurrency and customer-first rules

- Reads may run at the same time.
- Writes to one destination folder are queued by this package in arrival order.
- A read of a folder that is being written waits for that write to finish or returns the last complete pack, and says which it did. The wait bound is 30 seconds. After that bound the call returns transient `write-wait-timeout` with the folder named. The package owns this wait. Callers are not told to serialize.
- Ordinary list, read, inspect, explain, and read-file calls return within 15 seconds including time-bounded IO retries. Writes may take up to 30 seconds.
- Transient `io-busy` is retried with backoff bounded by those same times.
- Sandbox cleanup never rejects a list, read, write, inspect, or explain call, and never deletes a caller-chosen destination folder.
- A missing vanilla cache is a reported setup problem: code `vanilla-cache-missing`, with the version and expected folder named. A self-contained custom pack whose referenced ids all live inside the pack does not need that cache.
- The vanilla card cache is a read extract. It is not a legal generation, session, or launch `packFolder`. Vanilla generation and launch use `getVanillaGenerationSource`, which returns token `vanilla:<minecraftVersion>`.
- Hash only a completed pack. Algorithm: SHA-256 over UTF-8 `minecraftVersion`, a newline, then for each copy-list file sorted by relative path: path, NUL, lowercase hex SHA-256 of the file bytes, newline. Same files and version produce the same hash.
- Events carry sequence numbers starting at 1. A gap names the missing range. The function return value remains the source of truth.

## Normal product screens

This lib package owns no production screens. Fast Preview Lab owns Vanilla Biomes, New Idea, Preview, Seed Sweep, Experiments, and Setup. Minecraft Lab owns Start Session, Session Status, and Runtime Setup.

Those apps call this package. The screens below belong only to the Isolation Demo.

## Isolation Demo

The Isolation Demo is a separately launchable factory-floor UI for this package. It is not another product, UI package, or Phase 03 agent.

### Runtime, device, and launch

This project is a desktop Minecraft Java workshop, not an iOS app. The Isolation Demo is a local web page served from this package.

| Item | Choice |
| --- | --- |
| Runtime | Local web server plus a desktop browser |
| Project shape | Package-local demo under `packages/lib/worldgen-files/isolation-demo/`, started by the package Makefile or equivalent script |
| Device / viewport | Desktop browser, 1280×800 or larger. Layout stays usable down to 1024 px wide |
| Orientation | Landscape / desktop. Portrait phone layout is out of scope |
| Launch command | `make -C packages/lib/worldgen-files demo` |
| Agent command | `make -C packages/lib/worldgen-files demo-agent` |
| First URL | `http://127.0.0.1:8766/` unless that port is taken |
| Headless companion | The same operations are callable from `demo-agent` or the language API. Pack files and biome cards are the agent-readable output. No PNG is required |

The demo calls the public package functions. It does not reimplement pack reading or writing.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | every operation | current targeted release recorded by the local vanilla cache |
| Pack folder | every read, and `writeBiomePack` destination when the operator chooses a real folder | local vanilla cache for reads; sandbox folder for writes |
| Biome name | `readVanillaBiome`, `writeBiomePack` base, `explainBiomePack` | empty until the operator picks or types one. Windswept hills is a suggested first pick, not a silent default |
| Biome Idea | `writeBiomePack` | empty until typed |
| Base biome | `writeBiomePack` | the biome currently on the card, or empty |

The vanilla cache and sandbox folder are fallbacks. The operator can point Pack folder at another extracted vanilla tree or at a custom pack, change Minecraft version, and choose any biome name in that pack.

### Screens and tabs

The demo opens one desktop page with a **Workbench** tab and a secondary **Diagnostics** tab.

#### Workbench tab

**Data mode:** deliberate switch.

- Reads default to **real read-only** against the vanilla cache or the chosen pack folder.
- Writes default to **sandbox write**.
- A **SAMPLE** fixture mode exists only as a clearly labeled fallback when the vanilla cache is missing and the operator chooses to inspect a sample card. SAMPLE is never the safe default.
- A visible banner states the current mode in words: `REAL READ-ONLY`, `SANDBOX WRITE`, `REAL WRITE`, or `SAMPLE`. Real and sample data use different banner colors and the words REAL or SAMPLE on every card and file list. Sandbox writes also show `SANDBOX` on Pack Result.

Safe default on open: `REAL READ-ONLY` for the vanilla cache, sandbox destination prepared for the next write.

**Question this tab answers:** Given this Minecraft version, pack folder, and biome name, what is this biome as a whole place, and given this idea, which pack files did `writeBiomePack` write?

**What appears**

Across the top, the **Focus Bar**: Minecraft version, Pack folder, Biome name, and the mode banner.

On the left, **Vanilla Biomes**: search field and a list of biome names and short labels from the chosen pack.

In the center, **Biome Card**: empty until a biome is chosen, then the whole place in plain language, with a **Files** strip of contributing file chips.

On the right, **Idea Bench**: “Describe the biome,” optional Base biome, **Write pack**, **Explain pack**, **Clear**. Below that, **Pack Result**, empty until a write or explain.

A **File Role** side panel opens when a file chip or written file is clicked.

A thin status line shows version, pack folder, and biome name.

**Main controls and what changes after the main action**

- Changing Minecraft version, Pack folder, or Biome name reloads the subject. The biome list refills. The card reloads when a biome name is set.
- Search filters the biome list by name or label.
- Clicking a biome row sets Biome name, fills the Biome Card and Files strip.
- Clicking a file chip opens the File Role panel and highlights the matching card section.
- **Write pack** calls `writeBiomePack` into the sandbox or the chosen real write folder. Pack Result fills with written files and guess notes. The banner stays `SANDBOX WRITE` unless the operator switched the destination to a real folder, in which case the banner reads `REAL WRITE`.
- **Explain pack** calls `explainBiomePack` on Pack Result’s folder, or on the current Pack folder if Pack Result is empty. Each file gets a role label. A missing reference is named and the write stays marked failed.
- **Inspect pack** calls `inspectPack` on the current Pack folder or Pack Result folder, with biome name optional. Pack Result shows loadable, completeness, hash, missing references, and `waitedForWrite`.
- **Use as pack folder** copies the current Write destination into Pack folder, then reloads the list.
- **Clear** empties the Idea Bench and Pack Result. The vanilla card stays.
- **Reset** restores safe defaults and clears session panels. Sandbox files stay on disk. **Clear sandbox** is a separate labeled action.
- Diagnostics **SIMULATION** controls prove named failures without changing the vanilla cache.

**Click-through tour**

1. The page opens with the fallback Minecraft version and vanilla cache. The biome list fills from that cache. The Biome Card and Pack Result are empty. The banner reads `REAL READ-ONLY`.
2. Type “hill” in Search. The list narrows to hill biomes. Click **windswept hills**, or type `minecraft:windswept_hills`.
3. The Biome Card fills with the whole place: hill shape, grass and stone colors, weather, surface blocks, trees and other features, cave carvers, spawn settings, 3D geometry, and generation notes. The Files strip shows the biome file plus the noise, density, and material-rule files.
4. Click the density-function chip. The side panel says this file contributes the 3D block geometry of the hills. The hills section of the card highlights.
5. Click the material-rule chip. The side panel explains the surface blocks. The surface section highlights.
6. Type “hills a bit steeper and closer than vanilla hills, grass on top.” Leave Base biome on windswept hills.
7. Leave the sandbox destination. Click **Write pack**. Pack Result fills with the new pack files and guess notes. The banner reads `SANDBOX WRITE`.
8. Click one written file. The side panel shows that file’s contents and the part of the new biome it is meant to create.
9. Click **Explain pack**. Each written file gets a role label. If a referenced feature is missing, Pack Result names it and marks the write failed.
10. Click **Clear**. Idea Bench and Pack Result empty. The windswept hills card stays so the vanilla biome and the invented pack can still be compared.

#### Diagnostics tab

**Data mode:** real read-only for live events and telemetry from the current demo process. Fixture events appear only if the operator loads a labeled SAMPLE session.

**Question this tab answers:** What did the package just do, which events could another package rely on, and which internal timings and file paths explain the last result?

**What appears:** event feed, telemetry log, last failure object, active folders, Minecraft version, and whether the vanilla cache was found.

**Main controls:** filter by operation name, copy last result JSON, clear the on-screen log. Clearing the log does not cancel a write.

**After the main action:** the log shows list, read, write, explain, and read-file calls with duration and outcome. Events appear in order.

Secondary tools stay on this tab: hashes of written files, schema version, timings, raw JSON. They do not replace the Workbench input and output.

### Agent path for the demo

An agent can set the same focus inputs, call the same functions, and read the biome card, pack files, and explanation without opening the page. The page is the human path. Both paths must stay aligned.

## Customer assumptions

Phase 04 customer requests and Phase 05 producer responses are recorded in `customers/*.md`. This package now assumes:

- **Isolation Demo** launches `demo` and `demo-agent`, operates every public function including `inspectPack`, defaults to real read-only vanilla data and sandbox writes, and can run labeled failure simulations.
- **fast-preview-lab** imports this package in-process. It lists and cards vanilla and custom packs, writes with optional biome name and namespace, explains and inspects, and uses `getVanillaCacheStatus` on Setup. Preview and Sweep preflight with `inspectPack`.
- **minecraft-lab** inspects a pack folder before Start is enabled, with biome name optional. It does not author ideas and does not receive a hidden default pack.
- **minecraft-session** requires `inspectPack` before start, copies the returned file list into the world, and records `packContentHash`. Vanilla start uses token `vanilla:<version>`.
- **chunk-sampler** requires `inspectPack` before generate and sweep. It records `packContentHash`. Vanilla generation uses the same token. The vanilla card cache is not a generation pack folder.
- **experiment-store** inventories a pack folder with `inspectPack` and no required biome name, then copies the returned file list. A complete unloadable pack may still be saved with `loadable: false`. An incomplete write is not saved as a finished snapshot.

No customer is required to serialize calls. No customer is required to launch Fast Preview Lab to use this package.

Shared pack layout Minecraft and the generator load:

```text
<packFolder>/
  pack.mcmeta
  data/<namespace>/worldgen/biome/...
  data/<namespace>/worldgen/density_function/...
  data/<namespace>/worldgen/noise/...
  data/<namespace>/worldgen/noise_settings/...
  data/<namespace>/worldgen/placed_feature/...
  data/<namespace>/worldgen/configured_feature/...
```

A biome-file-only overlay can be complete and loadable. Generated hills change only when noise settings or density functions are overridden.

Fixtures this package owns, JSON and `pack.mcmeta` only:

- `fixtures/complete-hill-pack/`
- `fixtures/unloadable-missing-feature/`
- `fixtures/write-incomplete/`
- `fixtures/version-mismatch/`

A fixture pack includes marker file `.worldgen-files-fixture` so `inspectPack` can return `generationSource: fixture-pack`.

## Event and telemetry expectations

**External events** another package can subscribe to:

| Event | When | Payload |
| --- | --- | --- |
| `biomes-listed` | `listVanillaBiomes` finished | version, pack folder, biome count |
| `biome-read` | `readVanillaBiome` finished | version, pack folder, biome name |
| `pack-written` | `writeBiomePack` finished with `ok: true` | version, pack folder, biome name, file count |
| `pack-write-failed` | `writeBiomePack` finished with `ok: false` | version, pack folder, biome name, failure code, missing references |
| `pack-explained` | `explainBiomePack` finished | version, pack folder, biome name, loadable |
| `pack-file-read` | `readPackFile` finished | pack folder, relative path |
| `pack-inspected` | `inspectPack` finished | version, pack folder, biome name if any, loadable, completeForGenerator, packContentHash |

Every event carries a sequence number starting at 1.

Events are notifications. The function return value remains the source of truth. A missed event must not hide a completed write: the caller still has the result object, and a later `explainBiomePack` can re-read the folder.

**Internal telemetry** for the Diagnostics tab:

- operation name, start and end time, duration;
- pack folder, version, biome name;
- files read or written;
- guess-note count and uninterpreted phrases;
- retry attempts for transient IO;
- vanilla cache present or missing.

Telemetry stays local to the process and the demo. It is not durable production data.

## AI-assisted judgment

Fast Preview Lab may propose a Biome Idea or ask this package to write a pack. `writeBiomePack` may apply a deterministic guess in the first version, or accept files proposed by a helper.

Independent checks owned here:

- referenced ids must exist in the written pack or in the vanilla files the pack is allowed to use;
- `explainBiomePack` must mark the pack loadable;
- uninterpreted idea wording must be listed.

If the pack is unloadable, `writeBiomePack` returns failure with the missing ids named. The helper does not silently replace a caller’s existing pack files in a real folder without writing the new files completely and returning the result. Generation and preview, owned by other products, remain the land check. Minecraft remains the truth check.

## Validation steps

Phase 06 must prove:

1. `listVanillaBiomes` on a real local vanilla cache returns `minecraft:plains` and `minecraft:windswept_hills` with labels.
2. `readVanillaBiome(..., "minecraft:windswept_hills", ...)` returns a card whose whole-place text covers hills, colors, surface, features, and geometry, and whose files include the biome file and at least one density or noise file. The same read works on a custom pack folder.
3. `writeBiomePack` with the hill idea writes a pack folder containing `pack.mcmeta` with format 129.0 and a biome file, and returns guess notes, `biomeName`, and `packContentHash`.
4. `explainBiomePack` on that folder labels hills or geometry, surface, and features.
5. `inspectPack` on that folder with no biome name returns `completeForGenerator: true`, a copy list that includes `pack.mcmeta`, and a stable `packContentHash`.
6. A pack that references a missing feature fails with that id named. A complete unloadable fixture may still be inventoried.
7. `writeBiomePack` into the vanilla cache folder fails with `destination-read-only`.
8. Two overlapping writes to the same sandbox folder both complete; the second result is the later idea. The caller did not serialize.
9. A missing pack folder returns `pack-folder-missing` with the path named.
10. `getVanillaGenerationSource` returns token `vanilla:26.4.1` when local game files exist, and `vanilla-generation-source-missing` when they do not. Inspecting the vanilla card cache as a generation folder returns `not-a-datapack` or names that the cache is not a generation source.
11. `make -C packages/lib/worldgen-files demo` serves the Workbench and Diagnostics tabs, with the REAL / SAMPLE / SANDBOX banner visible.
12. `demo-agent` can call list, read, write, explain, inspect, and read-file with no browser and print the card, inspection JSON, and pack file list.
13. Two inspections of `fixtures/complete-hill-pack` return the same hash. A rewrite returns a new hash.
14. Concurrent inspections of one completed fixture both succeed.
15. Inspection during a write waits or returns the completed pack, without caller serialization.
16. No Minecraft jar, asset, or extracted vanilla dump is committed.

Tests against fakes are not enough for items 1–5 and 10–12. Those use real local vanilla data when the cache exists, or record a setup skip that names the missing cache. Concurrency items 8, 14, and 15 run against the real package write and inspect paths.

## First implementation checklist

- [ ] Create the package library entry that exports the public functions.
- [ ] Resolve `minecraftVersion` and `packFolder`; detect a missing vanilla cache.
- [ ] Implement `listVanillaBiomes` from `data/<namespace>/worldgen/biome/*.json`.
- [ ] Implement `readVanillaBiome` and build the Vanilla Biome Card, including contributing files.
- [ ] Implement `readPackFile` with path containment under the pack folder.
- [ ] Implement `explainBiomePack` with optional biome name, role labels, and missing-reference detection.
- [ ] Implement `inspectPack` as the shared pack-folder inspection, including hash, copy list, completeness flags, and wait-for-write.
- [ ] Implement `getVanillaCacheStatus` and `getVanillaGenerationSource`.
- [ ] Implement `writeBiomePack` for the first hill-idea phrases, optional biome name and namespace, guess notes, and uninterpreted wording. Write 26.4.1 `pack.mcmeta` format 129.0.
- [ ] Queue writes per destination folder; retry transient IO with time-bounded backoff.
- [ ] Return structured permanent and transient failures, including the Phase 05 code list.
- [ ] Emit the external events listed above, with sequence numbers starting at 1.
- [ ] Add fixtures under `fixtures/` with no vanilla dumps.
- [ ] Add the Isolation Demo server, Workbench tab, Diagnostics tab, mode banner, Inspect pack, Reset, simulations, and launch command `make -C packages/lib/worldgen-files demo`.
- [ ] Add `make -C packages/lib/worldgen-files demo-agent` that runs the same operations and prints inspectable output.
- [ ] Keep vanilla data, sandbox packs, and game files out of git.
- [ ] Run the validation steps and record results in this spec’s Resolution section when implementation is complete.
- [ ] Leave `Spec Status: unresolved` until that validation is done.

## Out of scope for this first spec

- Generating Block Volumes or drawing Fast Preview.
- Launching Minecraft.
- Saving experiments.
- Real block textures, caves as the main view, Distant Horizons-style far terrain.
- A general natural-language model as a required first-version dependency. The first write path may be a deterministic guesser with guess notes. A later spec may add a model-backed guesser if the deterministic path cannot carry the founder’s hill idea.
