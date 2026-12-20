Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: apps/fast-preview-lab

# Fast Preview Lab

This is the founder’s everyday workbench. It lets a person learn a vanilla biome as a whole place, invent a new biome in ordinary language, generate the land Minecraft would place, look at those blocks quickly, sweep many seeds, and save the Experiment. Opening the same world in Minecraft is Minecraft Lab’s job.

This spec stays `Spec Status: unresolved` until Phase 06 builds and validates the first useful version. Phase 05 finalized the planned founder contract in `customers/founder.md`. That producer response does not mark this implementation spec resolved.

## Lexicon used in this spec

A **biome** is the whole place a player sees and walks through: hills and valleys, colors, textures, 3D block geometry, surface materials, vegetation, weather, spawn settings, and the terrain generation that produces that land. A biome identifier or biome file is one part of that place.

A **Biome Idea** is a plain-language description of that whole place, such as “hills a bit steeper and closer than vanilla hills, grass on top.”

A **Biome Pack** is the Minecraft data pack that realizes a biome: biome file, placement, noise settings, density functions, material rules, features, and the rest of the generated land. A **data pack** is Minecraft’s folder of JSON files the current Java Edition release loads.

A **Vanilla Biome Card** is the readable whole-place description of one existing biome, with the contributing files nearby.

A **Block Volume** is a 3D box of generated blocks for one pack, one seed, and one region.

A **Seed Sweep** is the same pack generated on many seeds.

**Fast Preview** is looking at a Block Volume without opening the Minecraft client. In this selected slice, the drawing lives inside this app.

An **Experiment** is one saved idea, its pack snapshot, seeds, generated samples, and notes. `packages/datastore/experiment-store` is the authority for that record.

**Setup readiness** is whether this machine can generate: a matching JDK, local Minecraft game files, and an accepted EULA. `packages/lib/chunk-sampler` reports that through `prepareRuntime`.

An **Isolation Demo** is a package-local factory-floor UI. Apps are already runnable and do not get one.

Planning operation names below are planning contracts, not frozen implementation APIs.

## Product kind and durable data

This product lives at `apps/fast-preview-lab`. It is an app: a runnable product that owns navigation, screens, the AI-assisted idea loop, Fast Preview drawing, and headless preview-image export.

It owns no durable production data.

- Saved ideas, pack snapshots, seeds, Block Volume records, preview notes, and session-history pointers live in `packages/datastore/experiment-store`.
- Vanilla biome files are read from the local vanilla cache or a chosen pack folder through `packages/lib/worldgen-files`. This app does not keep a second vanilla catalog.
- Generated Block Volumes are handed back by `packages/lib/chunk-sampler`. This app draws them and, when the founder saves, asks `experiment-store` to keep the volume record.
- Downloaded Minecraft jars, the live Minecraft process, and world folders belong to the Minecraft Runtime Harness and `apps/minecraft-lab`.

Transient drafts, the currently generated volume, camera pose, and an unsaved preview image may exist in this app’s process. Those are working copies. After a crash, the founder reopens the Experiment from the store. A pack snapshot written to a working folder is handed to the store; the store remains the long-term authority.

This product must not invent another app, UI package, or preview package. The selected product list remains:

- `packages/lib/worldgen-files`
- `packages/lib/chunk-sampler`
- `packages/lib/minecraft-session`
- `packages/datastore/experiment-store`
- `apps/fast-preview-lab`
- `apps/minecraft-lab`

Fast Preview drawing stays in this app because only this workplace needs the interactive viewer in this slice. A later split into a reusable preview package waits until colored-block preview is real.

## Goals

1. Open on the real vanilla biome list and let the founder learn one biome as a whole place.
2. Turn a Biome Idea into a Biome Pack, show the guessed files, and stop for human attention when the guess cannot be checked.
3. Generate one seed’s land with no Minecraft window and show colored 3D blocks the founder can orbit, slice, and inspect.
4. Sweep many seeds, keep every seed visible, and let the founder flip through the results.
5. Save and reopen Experiments through `experiment-store` so Minecraft Lab can open the same pack and seed.
6. Offer the same loop to an AI helper: set the same inputs, generate, inspect a PNG or Block Volume, and retry without a browser.
7. Hand the current Experiment id to Minecraft Lab. This app does not start the Minecraft client.

## Boundaries

This app invents, inspects, generates through `chunk-sampler`, previews, sweeps seeds, and saves Experiments.

Neighboring products do the rest:

- `packages/lib/worldgen-files` lists vanilla biomes, reads a Vanilla Biome Card, writes a Biome Pack from an idea, and explains which files make the land.
- `packages/lib/chunk-sampler` prepares the local runtime, generates a Block Volume, and streams a Seed Sweep with no client window.
- `packages/datastore/experiment-store` keeps the durable Experiment list, pack snapshots, volume records, and notes.
- `apps/minecraft-lab` starts Minecraft with a saved Experiment or pack and puts the player in spectator.
- `packages/lib/minecraft-session` is Minecraft Lab’s launch package. Fast Preview Lab may deep-link into Minecraft Lab; it does not call `startMinecraftSession` on the main path.

Out of this first slice: real block textures, underground fly-through as the main view, Distant Horizons-style far terrain, a general modding SDK, Bedrock or Paper, and committing or redistributing Minecraft game files or extracted vanilla dumps.

## Who calls this app

The founder is the primary customer. An AI helper may be the same user: it calls the agent-facing operations with the same focus inputs and reads the same outputs. Later Minecraft projects in this repository may reuse the saved Experiments through the store; they do not need to embed this app’s screens.

Minecraft Lab is a neighboring app, not a library customer of Fast Preview Lab. The handoff is an Experiment id. Minecraft Lab reads that id from `experiment-store`. If the id is missing, Minecraft Lab says so and does not invent a different pack.

## Library and UI surface

This app is the UI. It exports no reusable `packages/ui/` surface. It imports:

- `worldgen-files` for biome files and pack writing
- `chunk-sampler` for runtime readiness, Block Volumes, and Seed Sweeps
- `experiment-store` for durable saves, reads, and watch events

Public operations this app itself offers to the founder UI and to an agent. Seeds are decimal strings. Planning names, not frozen syntax.

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `listVanillaBiomes` | Minecraft version, pack folder | ask `worldgen-files` for biome names | biome names and short labels |
| `readVanillaBiome` | Minecraft version, biome name, pack folder | ask `worldgen-files` for the whole place; custom pack folders are in scope on reopen | Vanilla Biome Card and contributing file list |
| `readPackFile` | Minecraft version, pack folder, relative path | ask `worldgen-files` for one contributing file | role, excerpt, and contents |
| `writeBiomePack` | Minecraft version, optional biome name or new name, optional namespace, Biome Idea, optional base biome, working pack folder | ask `worldgen-files` to write the pack, then show guess notes | pack files, returned biome id, guess notes, uninterpreted phrases |
| `explainBiomePack` | Minecraft version, optional biome name, pack folder | ask `worldgen-files` which files contribute hills, colors, placement, surface, features, and geometry | role labels, `loadable`, missing references |
| `proposeBiomePack` | Biome Idea, optional base biome, Minecraft version | optional helper rewording, then `writeBiomePack`, `explainBiomePack`, and generate-and-preview check | proposed pack files, guess notes, and a stop reason if the check fails |
| `prepareRuntime` | Minecraft version, local cache path, optional download flag | ask `chunk-sampler` whether generation can start | ready / missing JDK / missing game files / EULA needed |
| `generateAndPreview` | pack folder, seed, region, generation depth | ask `chunk-sampler` for a Block Volume, then draw it | Block Volume plus interactive 3D view and volume summary |
| `previewBlockVolume` | Block Volume, or a volume record path | draw colored 3D blocks from a bulk grid plus inspect helpers | orbitable view, block inspector, volume summary |
| `sweepSeeds` | pack folder, seed list, region | ask `chunk-sampler` to generate each seed; declare seeds on the saved Experiment; draw finished volumes | one Block Volume per seed, with seed id and sequence number |
| `previewSeedSweep` | list of volumes or saved sweep records | show a filmstrip or grid of previews | thumbnails and the current seed’s 3D view |
| `cancelSweep` | sweep id or request id | ask `chunk-sampler` to stop remaining queued seeds | finished seeds stay; remaining seeds labeled cancelled |
| `exportPreviewPng` | current Block Volume or Seed Sweep | write a static image an agent can open without a browser | PNG path plus the volume summary |
| `saveExperiment` | store path, idea, pack snapshot, notes, Minecraft version, optional biome name | ask `experiment-store` to keep the record until durable | experiment id and reopenable pack snapshot path, only after kept |
| `declareSeeds` | store path, experiment id, seed list | ask `experiment-store` to record the requested seeds | seed table with those seeds missing until volumes or failures arrive |
| `saveBlockVolume` | store path, experiment id, seed, volume file | write the volume file, then ask `experiment-store` to attach it | volume id, only after kept |
| `saveSeedFailure` | store path, experiment id, seed, reason | ask `experiment-store` to mark that seed failed | failed seed row |
| `updateNotes` | store path, experiment id, notes | ask `experiment-store` to replace notes | saved notes |
| `listExperiments` | store path, filter | ask `experiment-store` for saved ideas | experiment list |
| `getExperiment` | store path, experiment id | ask `experiment-store` for the full record | idea, pack snapshot path, notes, seed table, session pointers |
| `getPackSnapshotFile` | store path, experiment id, file name | ask `experiment-store` for one copied snapshot file | file contents |
| `getBlockVolume` | store path, volume id | ask `experiment-store` for a saved volume location, then reopen it | Block Volume without regenerating |
| `watchExperiments` | store path, subscription, last seen sequence | subscribe to durable store events | saved, seed, volume, and notes events with sequence numbers |
| `listWriteHistory` | store path, optional experiment id | read the durable write log for Setup | write-log rows with visible gaps |
| `handOffToMinecraftLab` | experiment id, optional seed | confirm the id is durable, then give Minecraft Lab that id | Minecraft Lab open on that Experiment, or a named missing-experiment result |

`colorForBlock(blockId)` is an internal drawing helper: it returns the display color for one block id. Callers of the screens do not need it as a separate product operation.

Default region when the founder names none: size 32×64×32, origin X=-16, Y=-32, Z=-16. Default Preview seed: `42`. Default generation depth: `blocks`. Default sweep: eight sequential seeds starting at the current Preview seed.

## Interface inventory

Planning names. Callers are the founder through a screen, an agent through the same operation, or a later test harness. Store column names what is read or changed.

| Callable interface | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `listVanillaBiomes` | Vanilla Biomes screen; agent | Minecraft version, pack folder | biome names and short labels | reads vanilla cache or chosen pack; no app store | missing pack or unreadable cache, with the path named; no fixture list as success |
| `readVanillaBiome` | Vanilla Biomes; Experiments reopen; agent | Minecraft version, biome name, pack folder | Vanilla Biome Card | reads chosen pack, vanilla cache, or saved snapshot folder | unknown biome or unreadable file, with biome name and path named |
| `readPackFile` | Vanilla Biomes; New Idea; Experiments; agent | Minecraft version, pack folder, relative path | role, excerpt, contents | reads one pack file | path outside the pack, or missing file, with folder and path named |
| `writeBiomePack` | New Idea; agent | version, optional biome name, optional namespace, working pack folder, Biome Idea, optional base biome | pack files, written biome id, guess notes, uninterpreted phrases | writes the working pack folder; the store remains the long-term authority | missing referenced feature or unwritable folder, with the id or path named; previous saved pack stays |
| `explainBiomePack` | New Idea; Preview preflight; Seed Sweep preflight; Experiments reopen; agent | version, optional biome name, pack folder | file roles, `loadable`, missing references | reads the pack folder | unloadable pack stays on the founder screen with every missing id named |
| `proposeBiomePack` | New Idea; agent | Biome Idea, optional base biome, version | proposed pack plus check result | working pack folder only until save | idea empty, pack failed to write, or check failed; result stays on New Idea for edit or retry |
| `prepareRuntime` | Setup; Preview; Seed Sweep; agent | version, cache path, optional download | readiness badge | reads local game-file cache; Setup may download into that cache only | missing JDK, missing jars, or EULA needed, named as setup problems |
| `generateAndPreview` | Preview; New Idea check; agent | pack folder, seed, region, generation depth | Block Volume, 3D view, volume summary | none owned; later `saveBlockVolume` may write the store | generation failure names pack, seed, and region; the Experiment stays saved; the previous volume stays on screen until the replacement is ready |
| `previewBlockVolume` | Preview; Seed Sweep; agent companion uses summary and PNG | Block Volume | interactive 3D view and volume summary | none | unreadable volume, with the path or seed named |
| `sweepSeeds` | Seed Sweep; agent | pack folder, seed list, region | stream of volumes with seed ids | `declareSeeds` when an Experiment is already saved | one seed’s failure names pack, seed, and region; other seeds keep going |
| `previewSeedSweep` | Seed Sweep | list of volumes | filmstrip or grid | none | empty sweep or missing seed stays visible as a gap |
| `cancelSweep` | Seed Sweep; agent | sweep id or request id | remaining seeds cancelled; finished seeds kept | none | unknown id named; already finished seeds stay finished |
| `exportPreviewPng` | Preview; Seed Sweep; agent | current volume or sweep | PNG path | writes an image file in a caller-chosen or app export folder; the store remains the Experiment authority | write failure names the path; the Block Volume remains |
| `saveExperiment` | New Idea; Experiments; agent | store path, idea, pack snapshot, notes, version, optional biome name | experiment id and snapshot path, after the save is kept | writes `experiment-store`; copies the pack snapshot | transient failure: hold and retry until saved or until a named permanent failure; permanent failure names what was not saved |
| `declareSeeds` | Seed Sweep; agent | store path, experiment id, seed list | seed table | writes declared seed rows | unknown Experiment id named |
| `saveBlockVolume` | Preview; Seed Sweep; agent | store path, experiment id, seed, volume file | volume id, after kept | writes `experiment-store` | same durability rule; a missing seed stays missing rather than silently omitted |
| `saveSeedFailure` | Seed Sweep; agent | store path, experiment id, seed, reason naming pack, seed, and region | failed seed row | writes `experiment-store` | unknown id named; other seeds stay saved |
| `updateNotes` | Experiments; agent | store path, experiment id, notes | saved notes | writes notes only | unknown id named; idea and pack snapshot stay unchanged |
| `getExperiment` | Experiments; handoff check; agent; Minecraft Lab reads the store itself | store path, experiment id | full record, including snapshot path and session pointers | reads `experiment-store` | unknown id, named |
| `getPackSnapshotFile` | Experiments; agent | store path, experiment id, file name | copied snapshot file contents | reads `experiment-store` | missing file or id, named |
| `getBlockVolume` | Preview reopen; Seed Sweep reopen; agent | store path, volume id | saved volume location and identity | reads `experiment-store` | missing volume id, named |
| `listExperiments` | Experiments; first-screen shortcut later | store path, filter | experiment list | reads `experiment-store` | unreadable store path, named |
| `watchExperiments` | app process | store path, subscription, last seen sequence | saved / updated / seed / volume / notes events with sequence numbers | reads `experiment-store` | a gap in sequence numbers is shown; the app does not invent missing records |
| `listWriteHistory` | Setup / diagnostics | store path, optional experiment id | write log with visible gaps | reads `experiment-store` | unreadable store path, named |
| `handOffToMinecraftLab` | Preview; Experiments; Seed Sweep | experiment id, optional seed | Minecraft Lab launched or instructed with that id | reads `getExperiment` to confirm durability; Minecraft Lab reads the store | no saved Experiment yet, unknown id, or Minecraft Lab cannot be started; the pack and seed stay on this app’s screen |

Customer-first rules this app must keep:

- A generate, sweep, or save request is accepted and finished or failed with a named reason. Preview drawing, PNG export, and UI refreshes never reject or drop that request.
- Seed Sweep results keep seed ids and sequence numbers so a missing seed is visible.
- Transient save and generate failures retry with backoff bounded by time, not by a count of one.
- Permanent failure names the Experiment, pack, seed, and region when those exist.
- This app owns its own concurrency. The founder is never told “wait until the other screen finishes, then click again.” A second Generate queues. A save during a sweep stays queued until `experiment-store` keeps it.
- Background work in this app — thumbnail generation, PNG export, list refresh — yields to founder saves and generates.
- The AI helper never silently replaces a saved pack. A failed or unmatched guess stays on New Idea.

## Normal product screens

Launch target for the first useful version:

- Runtime: local web app served from this app folder on the development machine.
- Viewport: desktop browser, about 1280×800 and larger; usable down to a 1024-wide window.
- Orientation: landscape desktop. Portrait phones are out of the first useful version.
- Project shape: runnable app under `apps/fast-preview-lab`, assembled from the three consumed packages.
- Planning launch command: `make -C apps/fast-preview-lab run`
- Planning agent command: `make -C apps/fast-preview-lab agent`
- First screen: Vanilla Biomes, with real biome names from the chosen pack or vanilla cache.

Sample versus real data must be unmistakable. Vanilla and Experiment screens default to real read-only or real write against local game data and the real store. Generated screens say “generated from pack … seed …” in the header. A fixture pack may appear only as a labeled fallback when no real pack is chosen yet, with a banner that the land is sample data.

### 1. Vanilla Biomes

**Question this screen answers:** What does this vanilla biome actually contain as a whole place?

**What appears:** A list of real biome names and short labels. After a biome is chosen, the Vanilla Biome Card shows hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, and the generation that produces the land. A Files strip lists contributing files. A side panel shows one file’s role and a short excerpt.

**Main controls:** Minecraft version, Pack folder, Biome name, Search, a biome row, a file chip.

**After the main action:** Opening a biome fills the card and Files strip from `readVanillaBiome`. Clicking a file chip calls `readPackFile` and highlights the matching part of the card, such as colors or hills. Search filters names and labels in this app.

**Data mode:** real read-only against the vanilla cache or chosen pack. Safe default: local vanilla cache, current targeted release. No sample biome list unless the real cache is missing, in which case the screen says the cache is missing and points at Setup.

### 2. New Idea

**Question this screen answers:** If I describe this biome in ordinary language, what pack files would create it, and did the check pass?

**What appears:** A large “Describe the biome” box, optional Base biome, the guessed pack file list, guess notes in plain language, and explain-this-file role labels. If the helper’s pack fails to load or the land does not match the idea, the failure stays on this screen.

**Main controls:** Describe the biome, Base biome, optional destination biome name, Write pack, Explain pack, Propose pack (AI), Save experiment, Clear.

**After the main action:** Write pack or Propose pack fills the pack result from `writeBiomePack` / `proposeBiomePack`. Explain pack labels file roles. A file chip opens `readPackFile`. Save experiment calls `saveExperiment` and shows the Experiment id only after the store has kept the record. Clear empties the Idea Bench and Pack Result on screen. It leaves the working folder and any saved Experiment in place.

**Data mode:** generated pack in a working folder, then real write to `experiment-store` when saved. Safe default: working pack folder is a local sandbox path; the real store is used only on Save. The screen labels unsaved guesses as not yet saved.

**AI-assisted judgment:** On this screen the helper proposes a Biome Pack. First version: optional helper rewording, then `writeBiomePack`, `explainBiomePack`, and generate-and-preview. If the pack fails to load, a referenced id is missing, generation fails, or uninterpreted phrases remain, the result stops here for the founder to edit or retry. Whether the hills look like the idea stays a founder or helper look at the blocks or PNG. This app does not claim an automatic visual match in the first version. The helper never silently replaces a saved pack.

### 3. Preview

**Question this screen answers:** What blocks does this pack actually generate for this seed?

**What appears:** A 3D canvas of colored blocks. A Block Inspector shows block id, X/Y/Z, and display color after a click. A volume summary shows seed, region, block counts, and generation time. A seed label names the volume on screen. An agent companion is the volume summary plus `exportPreviewPng`.

**Main controls:** Pack folder, Seed, Region, Generation depth, Generate, Surface only / Full box, Slice Y, orbit drag, zoom, Export PNG, Save volume, Open in Minecraft Lab.

**After the main action:** Generate queues `generateAndPreview` after `explainBiomePack` reports the pack loadable. The current volume stays on screen until the replacement is ready. The canvas fills with that seed’s land. Save volume writes a volume file, then attaches it through `saveBlockVolume` only after the store keeps it. Open in Minecraft Lab requires a saved Experiment id.

**Data mode:** generated from the current pack and seed. Safe default: seed `42`, a small box around the origin, generation depth `blocks`. The header always names pack folder and seed. Fixture volumes, if used before the runtime is ready, carry a SAMPLE banner.

### 4. Seed Sweep

**Question this screen answers:** How does this same idea look on these other seeds?

**What appears:** A filmstrip or grid of seed thumbnails, the current seed’s 3D view, and a seed table with queued, running, finished, or failed. A missing seed stays visible as a gap in the sequence.

**Main controls:** Seed list, Region, Sweep, Cancel, Previous seed, Next seed, a thumbnail, Save finished volumes, Open in Minecraft Lab on the selected seed.

**After the main action:** Sweep calls `sweepSeeds` after the pack preflight. If an Experiment is already saved, this app also calls `declareSeeds`, then saves finished seeds with `saveBlockVolume` and failed seeds with `saveSeedFailure`. If the pack is still unsaved, the seed table still keeps every row visible; after Save, the same list is declared and finished or failed seeds are stored. Clicking a finished seed redraws Preview for that volume. Cancel stops remaining queued seeds, leaves finished seeds on the list, and labels cancelled seeds as cancelled. Declared seeds that never arrived stay missing in the store.

**Data mode:** generated. Safe default: eight sequential seeds starting at the current seed. Real saved sweep records from an Experiment reopen as labeled real records from the store.

### 5. Experiments

**Question this screen answers:** Which ideas have I actually saved, and can I reopen this one?

**What appears:** The saved Experiment list: idea text, save time, and seed-status summary such as “6 of 8 seeds finished.” Opening a row shows the Biome Idea, pack snapshot file list, notes, and Seed Table.

**Main controls:** Filter, an Experiment row, Experiment id, Refresh, Reopen, update notes, Open in Minecraft Lab.

**After the main action:** Reopen loads that Experiment into New Idea / Preview / Seed Sweep using the store snapshot path, `getPackSnapshotFile`, saved seed records, and `getBlockVolume`. Reopen draws saved volumes and regenerates only when the founder clicks Generate again. Notes can be updated. The idea and pack snapshot stay immutable; a changed idea is saved as a new Experiment. Open in Minecraft Lab hands that Experiment id to Minecraft Lab. Session-history pointers written by Minecraft Lab appear on the open record.

**Data mode:** real read of `experiment-store`, with real writes only through Save actions already described. Safe default: the local experiment store path. The list never shows fixture Experiments mixed with real ones; a sample store, if needed for tests, is a separate labeled path.

### 6. Setup / diagnostics

**Question this screen answers:** Can this machine generate yet, and what just failed?

**What appears:** JDK, game files, EULA, cache path, store path, recent logs, timings, event feed, and hashes if present. This screen is secondary. It does not replace Vanilla Biomes as the first screen.

**Main controls:** Minecraft version, Cache path, Store path, Prepare runtime, Open logs.

**After the main action:** Prepare runtime calls `prepareRuntime` and updates the readiness badge. Failures name the missing JDK, jars, or EULA and point at the local cache, which stays outside git.

**Data mode:** real read-only machine and cache state, plus real store path. Safe default: harness game-file cache and local experiment store.

## Isolation Demo

Apps do not get an Isolation Demo. Fast Preview Lab is already the runnable founder workplace.

Package Isolation Demos remain the way to operate files, generation, sessions, and the store alone:

- `packages/lib/worldgen-files` Isolation Demo
- `packages/lib/chunk-sampler` Isolation Demo
- `packages/lib/minecraft-session` Isolation Demo
- `packages/datastore/experiment-store` Isolation Demo

This app has no Isolation Demo screens or tabs, no Isolation Demo data mode, and no Isolation Demo launch command. The runnable target is the app itself, specified above.

This project is desktop- and Java-Edition-first, not iOS-first. There is no iPhone Isolation Demo target.

## Agent path and static output

The founder vision already says an AI helper should try a guess, generate it, and look at the result. The same public operations above are the agent path.

An agent must be able to:

1. Set Minecraft version, pack folder, biome name, Biome Idea, seed, seed list, and region.
2. Call `listVanillaBiomes`, `readVanillaBiome`, `proposeBiomePack` or `writeBiomePack`, `generateAndPreview`, `sweepSeeds`, `saveExperiment`, and `exportPreviewPng`.
3. Read the Vanilla Biome Card, pack files, Block Volume, seed-sweep records, Experiment record, and PNG without clicking the UI.

The interactive 3D view is for humans. The PNG and volume summary are the browser-free companions. A PNG is an extra output; the Block Volume and Experiment record stay the machine-readable outputs.

Planning agent command:

```sh
make -C apps/fast-preview-lab agent ARGS="preview --pack <folder> --seed 42 --png <path>"
```

The agent command calls the same operations as the screens and prints cards, pack files, volume summaries, seed tables, Experiment records, PNG paths, and named failures.

## Customer assumptions

- The first customer is the founder on a development machine with a matching JDK, local Minecraft game files, and enough CPU and memory to generate worlds.
- Game files are downloaded locally into a gitignored cache. This app never asks the founder to commit those files.
- The founder wants a short loop: idea, generated land, change the guess, look again. Minecraft remains the truth check in the other app.
- An AI helper may run the same loop unattended and must be able to inspect results without a browser.
- Later customers are the same person using saved Experiments from Minecraft Lab and from later projects in this repository.
- `worldgen-files`, `chunk-sampler`, and `experiment-store` keep the contracts described in their own specs. This app does not reimplement generation, pack schemas, or durable storage.

## Events and telemetry

External events another product or the founder can rely on:

- `experiment-saved` / `experiment-updated` — forwarded from `experiment-store` `watchExperiments`, with sequence numbers.
- `volume-ready` / `volume-failed` / `sweep-progress` — forwarded from `chunk-sampler` `generationEvents`.
- `preview-png-written` — this app finished `exportPreviewPng` and names the file path.
- `handoff-requested` — the founder asked to open an Experiment id in Minecraft Lab.

Internal telemetry, shown on Setup / diagnostics behind a details control:

- which package call ran, with pack folder, seed, and region;
- queue depth for generate, sweep, and save;
- retry counts and backoff for transient store or generation failures;
- generation time, preview draw time, and PNG export time;
- AI guess check result: explain output, generate result, and whether the result stopped for the founder.

Telemetry is for understanding a failure. It is not a substitute for the named pack, seed, region, and Experiment id in the founder-facing failure.

## End-to-end example

Idea: “hills a bit steeper and closer than vanilla hills, grass on top.” Seed: `42`.

1. Founder types the idea on New Idea.
2. This app calls `writeBiomePack` on `worldgen-files`. Output: pack files and guess notes. If a referenced feature id is missing, the pack write fails with that id named.
3. This app calls `saveExperiment` on `experiment-store`. The idea and pack snapshot become durable only after the store keeps them.
4. This app calls `generateBlockVolume` on `chunk-sampler` with the pack, seed `42`, and a region. Output: Block Volume. If generation fails, the Experiment stays saved and the failure names pack, seed, and region.
5. This app draws the volume with `previewBlockVolume`, calls `saveBlockVolume`, and can `exportPreviewPng`.
6. Founder runs `sweepSeeds` for several seeds. Each finished seed is saved with its seed id. A missing seed is visible.
7. Founder clicks Open in Minecraft Lab. This app confirms the Experiment id with `getExperiment`, then hands that id and seed `42` to Minecraft Lab. Minecraft Lab reads the same store snapshot and starts the client there.

## Validation steps

1. Launch `make -C apps/fast-preview-lab run` and confirm the first screen lists real vanilla biome names, not fixture names.
2. Open `minecraft:windswept_hills` and read the whole-place card: hills, colors, geometry, and generation, with contributing files.
3. Type the hill idea, write or propose a pack, and confirm guess notes and file roles appear. A missing feature id fails with that id named.
4. Save the Experiment and confirm `listExperiments` shows it only after the store kept it. Kill the app and reopen; the Experiment is still there.
5. Generate seed `42` with no Minecraft window. Orbit the colored blocks, click a grass block, slice Y, and confirm the inspector.
6. Export a PNG and confirm an agent or file viewer can open the image without the app UI. Confirm the Block Volume is still available.
7. Sweep eight seeds. Confirm every seed row, including a forced failure that names pack, seed, and region, and a visible gap if one result is withheld.
8. Start a second Generate while the first is still running. Confirm the second request is queued, not rejected.
9. Confirm Setup reports missing JDK, missing game files, or EULA needed without hiding the problem.
10. Hand the Experiment id to Minecraft Lab. Confirm Minecraft Lab opens that same pack and seed, or names a missing id without inventing a pack.
11. Run the same `proposeBiomePack` → `generateAndPreview` → `exportPreviewPng` loop from `make -C apps/fast-preview-lab agent` with no browser.
12. Reopen a saved Experiment and confirm Preview draws the stored volume without regenerating.
13. Change the idea after save and confirm the new save creates a second Experiment while the first snapshot stays readable.

Concurrency, fault-injection, and soak checks across the real package boundaries belong in a later cross-package spec. Isolated fakes are not enough to prove saves and sweeps survive retries and restarts.

## First implementation checklist

- [ ] Scaffold the runnable app under `apps/fast-preview-lab` with the planning launch command above.
- [ ] Import `worldgen-files`, `chunk-sampler`, and `experiment-store`; do not copy their logic into this app.
- [ ] Build the six screens with the questions, controls, and data modes in this spec.
- [ ] Default Vanilla Biomes to real read-only vanilla data; label any sample fallback.
- [ ] Implement the New Idea AI check-and-stop loop; never silently replace a saved pack.
- [ ] Draw colored 3D blocks for one Block Volume: orbit, zoom, surface/full box, slice Y, block inspector.
- [ ] Implement Seed Sweep with sequence numbers, visible gaps, cancel, and per-seed preview.
- [ ] Save and reopen Experiments only through `experiment-store`; show success only after the save is kept.
- [ ] Add `exportPreviewPng` for the current volume and for a seed-sweep grid.
- [ ] Expose the agent-callable operations with the same inputs and outputs as the screens, including `make -C apps/fast-preview-lab agent`.
- [ ] Call `readPackFile`, `declareSeeds`, `saveSeedFailure`, `updateNotes`, `getPackSnapshotFile`, and `getBlockVolume` as specified in the Phase 05 contract.
- [ ] Pass seeds as decimal strings and keep the current Preview volume on screen until a replacement volume is ready.
- [ ] Add Open in Minecraft Lab handoff by Experiment id; do not launch the client from this app.
- [ ] Put setup, logs, events, and timings on the secondary Setup screen.
- [ ] Keep Minecraft jars, vanilla dumps, and local caches out of git.
- [ ] Validate with the steps above against real local game files when they are present; otherwise Setup must name what is missing.

## Phase 05 founder contract

Phase 04 assigned no founder-request agent. `customers/founder.md` section 2 is still the placeholder. Until the founder writes a different request, this spec plus the founder vision and section 1 of that customer document are the request this producer answered.

Accepted first-version loop: Vanilla Biomes, New Idea, colored-block Preview, Seed Sweep, Experiments, Setup, PNG export, agent path, and Experiment-id handoff to Minecraft Lab.

Deferred from this workplace: Minecraft client launch, real textures, underground fly-through as the main view, Distant Horizons-style far terrain, a reusable preview package, iOS or phone layout, and an Isolation Demo for this app.

First-version AI check: explain the pack, generate the land, and stop on New Idea when the pack is unloadable, a referenced id is missing, generation fails, or uninterpreted phrases remain. Visual match to the idea stays a founder or helper look at the blocks or PNG.

Save policy: the Experiment id appears only after `experiment-store` keeps the snapshot. Snapshots stay immutable. A changed idea after save is a new Experiment. Notes update through `updateNotes`. Reopen draws saved volumes without regenerating unless Generate is clicked again.

Package consumption this app will implement, pending the parallel package producer responses:

- `worldgen-files`: list, card, write, explain, and `readPackFile`. Prefer optional destination biome name and namespace, custom-pack card reads, optional biome name on explain, and `packContentHash`. If a hash is absent, record the pack folder and Minecraft version and say the hash was not provided.
- `chunk-sampler`: accept-and-queue generate and sweep, held volumes, inspect helpers, volume file, sequenced events. Prefer `getBlockGrid` or an equivalent documented grid on the volume. If bulk grid access is refused, Phase 06 must still obtain every block id without N³ per-frame library calls, or the Preview screen cannot meet this founder contract.
- `experiment-store`: durable save, `declareSeeds`, volume and failure saves, notes, list, get, snapshot file, volume reopen, write history, and watch. Prefer `packSnapshotPath` on `saveExperiment` and `getExperiment`. If that field name differs, `getExperiment` must still return a store-owned pack folder this app and Minecraft Lab can reopen.

Handoff contract: saved Experiment id plus optional seed. Minecraft Lab reads the store. This app copies no pack files into Minecraft Lab.

Open questions that remain after this producer response: a later founder-written section 2; confirmed package Phase 05 surfaces; the exact current Minecraft version id from the local cache; the Minecraft Lab URL or CLI argument shape; and whether a later helper model rewords ideas. None of these mark this spec resolved.

## Resolution

Left unresolved on purpose. Phase 03 completed planning detail. Phase 05 finalized the planned founder contract. Implementation and validation happen in Phase 06.
