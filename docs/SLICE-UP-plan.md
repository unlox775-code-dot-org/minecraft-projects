# Slice-Up Plan

Slice-Up Status: Alternative B selected (2026-12-19)

**Selected approach: Alternative B — Two workplaces: Fast Preview Lab and Minecraft Lab.** Chosen 2026-12-19. This is the canonical product-boundary plan going forward.

- **Alternative A — rejected / kept for reference.** Explorer-centric, with Minecraft as a button inside one app.
- **Alternative C — rejected / kept for reference.** Too narrow a chain: runtime first, explorer and Fast Preview postponed.

This plan turns the founder vision into independently useful products. It does not scaffold folders. Phase 02 now creates the Alternative B `apps/` and `packages/` trees.

Read first: `docs/FOUNDER-vision.md`.

## What a biome means in this project

A **biome** is the whole place a player sees and walks through. It includes the hills and valleys, the colors, the textures, the 3D block geometry, the surface materials, the vegetation, and the terrain generation that produces that land. A biome identifier or biome file is one part of that place.

The explorer reads and writes the full biome. In current Minecraft, those parts live in several kinds of data that work together:

- **Biome files** (`data/<namespace>/worldgen/biome/`) contribute climate tint, weather, colors, carvers, features, and environment attributes such as sky color and mob spawns.
- **Noise settings and density functions** contribute terrain shape and 3D block geometry. `final_density` decides solid vs air.
- **Climate values** (temperature, humidity, continentalness, erosion, depth, weirdness) contribute where a biome appears in the world.
- **Material rules** contribute surface blocks.
- **Textures** contribute the look of those blocks when preview reaches that stage.

The first custom idea, “hills slightly different from regular Minecraft,” is a biome change: the hills, colors, surface, geometry, and generated land all belong to that biome. The explorer has to show the whole place.

## Project facts for a public reader

These facts constrain every alternative.

| Fact | Value |
| --- | --- |
| Target game | Current Minecraft Java Edition release line |
| Runtime | A JDK that matches the targeted Minecraft release |
| Authoring format | Data packs for the targeted release; copy schemas from that release’s vanilla data generator |
| Game jar names | Mojang’s own names on current releases |
| First loader candidate | Fabric, because it can load ordinary data packs and is a stable current loader |
| Legal limit | Download Minecraft locally. Do not commit or redistribute game jars, assets, or extracted vanilla data dumps |
| Local setup | A development machine needs a matching JDK, Minecraft game files, and enough CPU and memory to generate worlds and run the client. Exact local inventory stays out of this repository. |

Existing seed maps such as Cubiomes and SeedMapView are useful references for vanilla seeds. They load vanilla rules only, so they cannot preview this project’s invented biomes.

## Project lexicon

Use these names in later specs.

| Name | Meaning |
| --- | --- |
| Biome Idea | A plain-language description of a whole place: hills, colors, textures, 3D geometry, surface, and generation, such as “steeper close hills with grass” |
| Biome Pack | The Minecraft data pack that realizes a biome: biome file, placement, noise, density, material rules, features, and the rest of the generated land |
| Vanilla Biome Card | The readable attributes of one existing biome as a whole place: hills, colors, geometry, generation, and the raw files nearby |
| Block Volume | A 3D box of generated blocks for one pack, one seed, and one region |
| Seed Sweep | The same pack generated on many seeds |
| Fast Preview | Looking at a Block Volume without opening the Minecraft client |
| Minecraft Session | A local Minecraft world loaded with a Biome Pack, ready for spectator flight |
| Experiment | One saved idea, its pack, seeds, and generated samples |
| Minecraft Runtime Harness | The local tools that download game files, start a session, or generate chunks with no client window |
| AI Product Slice Harness | The planning and agent process already installed in this repository |

Planning operation names, not frozen APIs:

- `readVanillaBiome`
- `writeBiomePack`
- `generateBlockVolume`
- `previewBlockVolume`
- `sweepSeeds`
- `startMinecraftSession`
- `saveExperiment`

## Plain-language job map

Do these jobs in this order:

1. **Read a vanilla biome.**  
   Input: `minecraft:windswept_hills`.  
   Output: a Vanilla Biome Card covering the whole biome: hills, colors, geometry, generation, and the files that produce them.

2. **Turn a Biome Idea into a Biome Pack.**  
   Input: “hills a bit steeper and closer than vanilla hills, grass on top.”  
   Output: a data pack the current game can load, covering the whole biome.

3. **Generate a Block Volume from a pack and a seed, without the client.**  
   Input: that pack, seed `1`, a region around spawn.  
   Output: the blocks Minecraft itself would place.

4. **Show the Block Volume quickly.**  
   Input: the generated blocks.  
   Output: a simple 3D view of those blocks.

5. **Sweep seeds.**  
   Input: the same pack and a list of seeds.  
   Output: one Block Volume per seed, saved, with a way to flip through them.

6. **Open the same pack in Minecraft.**  
   Input: the pack and a seed.  
   Output: a running game session where the founder can enter spectator and fly.

7. **Save the Experiment.**  
   Input: idea, pack, seeds, volumes, notes.  
   Output: a durable record that survives a crash or a second try.

Jobs 3 and 6 both need the Minecraft Runtime Harness. Job 3 uses it with no window. Job 6 uses it with the client. Job 4 is the speed path. Job 6 is the truth path.

## Interaction model: human UI and agent-callable use

The founder vision already says an AI helper should try a guess, generate it, and look at the result, and that the founder should be able to do the same thing by hand. This plan makes that dual-mode rule explicit.

Every package’s main callable interfaces are the agent path. An AI agent can be the user: set the same focus inputs, generate, inspect, evaluate, and retry without a human in the loop.

Every Isolation Demo is the human path. A person clicks through the screen tour, changes focus inputs, and sees the same package behavior.

The two paths must stay aligned:

- The demo UI calls the same public functions an agent calls.
- An agent can run the same operations the demo exposes, with the same focus inputs and the same outputs.
- Inspectable results must be available without a mouse: biome cards, pack files, block volumes, seed-sweep records, session state, and store records.
- Visual-only outputs, such as an orbit view or a Minecraft window, also need an agent-readable companion: a volume summary, a saved preview image, a session log, or a world path.

**Browser-free agent loop.** An agent changing a pack, generating land, and looking at the result must not need a browser. For agent-driven iteration, each package that produces visualizable output should emit a static artifact an agent can open without a web page, such as a PNG or other image file, alongside the interactive UI for humans. The static file is the agent companion. The Block Volume, pack files, and session records stay the machine-readable outputs. A PNG is not the only output.

Current design, per package:

- `worldgen-files` already emits pack files and biome cards. An agent can inspect those without a browser. No PNG is required. The isolation demo is still a web page.
- `chunk-sampler` already emits a Block Volume with no client window. That volume is inspectable without a browser. The current design does not load its own preview and does not write a PNG. **Static-output recommendation:** keep the volume as the primary output, and either write a simple height or surface PNG itself or hand the volume to a headless preview export.
- `block-preview` currently returns an interactive 3D view. **Web-UI-only today.** **Static-output recommendation:** add a headless export that writes a PNG or image file of the volume or seed sweep.
- `minecraft-session` already emits session state, logs, and a world path. The Minecraft window is human-only. **Static-output recommendation:** optional screenshot or world snapshot if an agent must see the live world without the window.
- `experiment-store` already emits records an agent can read without a browser. No PNG is required. The isolation demo is still a web page.
- In Alternative B, drawing lives in `apps/fast-preview-lab`. That app is **web-UI-only today** for the 3D view. **Static-output recommendation:** the same headless PNG export, owned by the app until a later slice extracts preview.
- In Alternative C, `minecraft-session` also generates the Block Volume. **Static-output recommendation:** that package must write a volume file and a PNG, because there is no `block-preview` package.

**Chain for a browser-free loop.** `worldgen-files` → `chunk-sampler` → `block-preview`:

- `worldgen-files` does not need a static image. Pack files are enough.
- `chunk-sampler` must keep emitting a Block Volume file an agent can read. A PNG from the sampler is optional if preview can export one.
- `block-preview` **must** emit a static image. Without that export, the agent can generate land and still cannot see it without a browser.

Current plan implication: package tables already list callable operations, but every Isolation Demo tour is written as a human click-through. That leaves the demos UI-only until each one also documents the agent-callable path. Visual demos also stay browser-bound until they can write a static image.

## Shared technical stance for every alternative

These choices are recommended unless a later spec finds a hard blocker.

- Target the **current Minecraft Java Edition release line**. Copy schemas from that release’s vanilla data generator.
- Prefer **data packs** for the first custom biome. Add a Fabric mod only when a data pack cannot do the job.
- Generate custom worlds with **Minecraft’s own generator**. A hand-written noise clone would be faster to start and wrong as soon as the pack changes.
- Keep the first Fast Preview as **colored blocks**. Textures, lighting, and Distant Horizons-style LOD are later work. Textures remain part of the biome; the first preview shows biome geometry first.
- Use the available CPU for parallel seed sweeps, with a bounded worker count so the Minecraft client can still run.
- Store downloaded game files outside git, under a local cache the harness owns.
- Treat a missing JDK, missing game files, or unaccepted EULA as a setup problem the harness reports and then helps fix. Do not hide those failures.

## What this first slice does not include

Keep these out of the first selected products:

- Distant Horizons integration or a new LOD renderer
- underground fly-through as the main view
- real block textures
- a general modding SDK
- Bedrock, Paper plugins, or multi-loader support

They stay on the later-product list at the end of this plan.

---

## Alternative A — REJECTED / kept for reference — One explorer app, pipeline packages

**Status:** rejected 2026-12-19. Reason: explorer-centric, with Minecraft as a button inside one app.

**Principle:** split by the jobs in the job map. One founder-facing app assembles them. Each package can be operated alone.

**Product count:** one app, four lib packages, zero UI packages, one datastore package — **six Phase 03 agents**.

**At a glance:**

- `packages/lib/worldgen-files` — read a vanilla biome as a whole place and write or explain a Biome Pack.
  - Consumes: none of the other packages. Consumed by: `chunk-sampler`, `minecraft-session`, `experiment-store`, `biome-explorer`.
- `packages/lib/chunk-sampler` — generate a Block Volume or seed sweep from a pack, with no client window.
  - Consumes: `worldgen-files`. Consumed by: `block-preview`, `experiment-store`, `biome-explorer`.
- `packages/lib/block-preview` — draw a Block Volume as simple 3D blocks the user can orbit and slice.
  - Consumes: `chunk-sampler`. Consumed by: `biome-explorer`.
- `packages/lib/minecraft-session` — start Minecraft with a pack and seed, then enter spectator.
  - Consumes: `worldgen-files`. Consumed by: `biome-explorer`.
- `packages/datastore/experiment-store` — keep saved ideas, pack snapshots, seeds, and volume records.
  - Consumes: `worldgen-files`, `chunk-sampler`. Consumed by: `biome-explorer`.
- `apps/biome-explorer` — the founder app that lists biomes, invents a pack, previews it, and opens Minecraft.
  - Consumes: all five packages above. Consumed by: the founder.

### `packages/lib/worldgen-files`

**Consumes / consumed by:** consumes no other package in this slice; reads vanilla or pack folders. Consumed by `chunk-sampler`, `minecraft-session`, `experiment-store`, and `biome-explorer`. The isolation demo’s Pack folder and Write pack steps are where that pack output appears.

**Boundary:** this package reads the vanilla files that together define a biome and writes a Biome Pack from a Biome Idea. `packages/lib/chunk-sampler` generates blocks from that pack; it does not author files.

**Owns no durable production data.** It may read the local vanilla data cache and write a pack into a caller-chosen folder or into the experiment store through that store’s interface.

**Main callable interfaces:**

| Operation | Input | Output | Caller | Store |
| --- | --- | --- | --- | --- |
| `listVanillaBiomes` | Minecraft version, pack folder | biome names and short labels | explorer, isolation demo | reads vanilla data cache or the chosen pack |
| `readVanillaBiome` | Minecraft version, biome name, pack folder | Vanilla Biome Card for the whole biome | explorer, isolation demo | reads the chosen pack or vanilla cache |
| `writeBiomePack` | Minecraft version, biome name, pack folder, Biome Idea, optional base biome | Biome Pack files + plain-language guess notes | explorer, isolation demo | writes the chosen pack folder |
| `explainBiomePack` | Minecraft version, biome name, pack folder | which files contribute hills, colors, placement, surface, features, and geometry | explorer, isolation demo | reads the chosen pack folder |

**Isolation Demo:**

This demo is a guided tour of `worldgen-files` through its own screen. It shows how the package reads a vanilla biome as a whole place, writes a Biome Pack from an idea, and explains which files make the hills, colors, geometry, and generation.

**Focus inputs**

The demo operates on a real subject the user can change. These are the inputs the package calls actually take:

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `listVanillaBiomes`, `readVanillaBiome`, `writeBiomePack`, `explainBiomePack` | current targeted release |
| Pack folder | `listVanillaBiomes`, `readVanillaBiome`, `writeBiomePack`, `explainBiomePack` | local vanilla cache for reads; sandbox folder for writes |
| Biome name | `readVanillaBiome`, `writeBiomePack`, `explainBiomePack` | none until the user picks or types one; windswept hills is only a suggested first pick |
| Biome Idea | `writeBiomePack` | empty until typed |
| Base biome | `writeBiomePack` | none, or the biome currently on the card |

The vanilla cache and sandbox folder are fallbacks. The user can point Pack folder at another extracted vanilla tree or at a custom pack, change Minecraft version, and choose any biome name in that pack.

**Focus-data check:** this demo can point at a real Minecraft version, biome name, and pack folder. The cut stands.

**Agent use:** UI-only today. The package functions `listVanillaBiomes`, `readVanillaBiome`, `writeBiomePack`, and `explainBiomePack` are callable, but this demo is documented only as a click-through screen. **Gap to close:** expose the same focus inputs and outputs to an agent so it can read a biome, write a pack, explain the files, and retry without the UI.

**Static output:** already headless. Pack files and biome cards are inspectable without a browser. No PNG is required. The demo page is for humans.

**What the screen looks like**

The demo opens as a desktop browser page with three working areas.

Across the top is the **Focus Bar**: **Minecraft version**, **Pack folder**, and **Biome name**. Changing any of those reloads the subject of the demo.

On the left is the **Vanilla Biomes** list. Each row is a real biome name and a short label from the chosen pack folder and version, such as plains or windswept hills. A search field sits above the list.

In the center is the **Biome Card**. Until a biome is chosen, the card says to pick a biome or type an idea. After a biome is chosen, the card shows the whole place in plain language: hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, and the generation that produces the land. Under the plain-language card is a **Files** strip. Each chip is one contributing file, such as the biome file, a density function, noise settings, or a material rule. Clicking a chip opens that file’s role in a side panel: what part of the biome it contributes, and a short excerpt.

On the right is the **Idea Bench**. It has a large text box labeled “Describe the biome,” an optional **Base biome** picker, a **Write pack** button, and an **Explain pack** button. Below those controls is the **Pack Result** area, which starts empty.

A thin status line at the bottom shows the active Minecraft version, pack folder, and biome name. Vanilla cache reads are read-only; writes go to the chosen pack folder, or to the sandbox fallback.

**Controls and what they do**

- **Minecraft version** chooses which game data the package reads and writes.
- **Pack folder** points at the vanilla cache or at a real pack the user wants to inspect or write.
- **Biome name** chooses the biome inside that pack. Typing a name or clicking a list row both set it.
- **Search** filters the biome list by name.
- **A biome row** sets Biome name, loads that biome into the Biome Card, and fills the Files strip.
- **A file chip** opens the side panel for that file and highlights the matching part of the card, such as colors or hills.
- **Describe the biome** holds the Biome Idea in ordinary language.
- **Base biome** optionally starts the guess from a vanilla biome already on the card.
- **Write pack** turns the idea into a Biome Pack in the sandbox and fills Pack Result with the written files and guess notes.
- **Explain pack** reads the pack currently in Pack Result, or a pack already in the sandbox, and labels which files contribute hills, colors, placement, surface, features, and geometry.
- **Clear** empties the Idea Bench and Pack Result, leaving the vanilla card as it was.

**Click-through tour**

1. The page opens with the fallback Minecraft version and vanilla cache folder. The biome list fills from that pack. The Biome Card is empty. Pack Result is empty.
2. Change **Pack folder** to another real pack if desired, or leave the vanilla cache. Type “hill” in Search. The list narrows to hill biomes. Click **windswept hills**, or type that biome name in the Focus Bar.
3. The Biome Card fills with the whole place: the hill shape, grass and stone colors, weather, surface blocks, trees and other features, cave carvers, and the generation notes. The Files strip shows the biome file plus the noise, density, and material-rule files that make that land.
4. Click the density-function chip. The side panel explains that this file contributes the 3D block geometry of the hills. The hills section of the card highlights.
5. Click the material-rule chip. The side panel explains the surface blocks. The surface section of the card highlights.
6. In Describe the biome, type “hills a bit steeper and closer than vanilla hills, grass on top.” Leave Base biome on windswept hills, or pick it from the picker.
7. Set **Pack folder** to a real output folder, or leave the sandbox fallback. Click **Write pack**. Pack Result fills with that pack: the biome file, placement, noise, density, material rules, and features. Guess notes sit above the file list and say, in plain language, how the idea was turned into those files.
8. Click one written file in Pack Result. The side panel shows that file’s contents and the part of the new biome it is meant to create.
9. Click **Explain pack**. Each written file gets a role label: hills, colors, placement, surface, features, or geometry. If a referenced feature is missing, Pack Result shows that name and the write stays marked as failed.
10. Click **Clear**. The Idea Bench and Pack Result empty. The windswept hills card stays on screen so the vanilla biome and the invented biome can still be compared by loading the new pack with Explain pack.

This tour is the package’s capability demo: list vanilla biomes, read one as a whole place, inspect the files that make it, write a pack from an idea, and explain what each written file contributes.

Launch footnote: local web page from this package; planning command `make -C packages/lib/worldgen-files demo`.

**Customers:** `apps/biome-explorer`, isolation demo. Later Minecraft projects in this repo may also call it.

### `packages/lib/chunk-sampler`

**Consumes / consumed by:** consumes the Biome Pack from `worldgen-files`. Consumed by `block-preview`, `experiment-store`, and `biome-explorer`. The isolation demo’s Pack folder input and Generate / Sweep results are where that volume output appears.

**Boundary:** this package turns a Biome Pack + seed + region into a Block Volume by running Minecraft generation with no client window. `packages/lib/worldgen-files` writes the pack. `packages/lib/block-preview` draws the volume.

**Owns no durable production data.** Generated volumes are handed to the caller or saved through `packages/datastore/experiment-store`.

**Main callable interfaces:**

| Operation | Input | Output | Caller | Store |
| --- | --- | --- | --- | --- |
| `prepareRuntime` | Minecraft version, local cache path | ready / missing JDK / missing jars / EULA needed | explorer, session package, isolation demo | local game-file cache |
| `generateBlockVolume` | pack folder, seed, region, generation depth (`blocks` first) | Block Volume | explorer, preview, isolation demo | none owned |
| `sweepSeeds` | pack folder, seed list, region | stream of Block Volumes with seed ids | explorer, isolation demo | none owned |
| `generationEvents` | subscription | volume-ready, volume-failed, sweep-progress | explorer, store | none |

**Customer-first rules this package must keep:**

- A generate request is accepted, queued, and finished or failed with a named reason. Background cache cleanup never rejects or drops a generate request.
- Seed-sweep results arrive with seed ids and sequence numbers so a missing seed is visible.
- Transient failures retry with backoff bounded by time. Permanent failures name the pack, seed, and region.

**Isolation Demo:**

This demo is a guided tour of `chunk-sampler` through its own screen. It shows how the package prepares the local Minecraft runtime, generates a Block Volume from a pack and seed with no client window, and sweeps many seeds without dropping a result.

**Focus inputs**

The demo operates on a real subject the user can change. These are the inputs the package calls actually take:

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime` | current targeted release |
| Local cache path | `prepareRuntime` | the harness game-file cache |
| Pack folder | `generateBlockVolume`, `sweepSeeds` | fixture pack, only until the user points at a real pack |
| Seed | `generateBlockVolume` | `42` |
| Seed list | `sweepSeeds` | eight sequential seeds starting at the chosen seed |
| Region | `generateBlockVolume`, `sweepSeeds` | a small box around the origin |
| Generation depth | `generateBlockVolume` | `blocks` |

The fixture pack is a fallback. The user can point Pack folder at a real Biome Pack, change version, cache path, seed, seed list, region, and generation depth.

**Focus-data check:** this demo can point at a real Minecraft version, pack folder, seed, and region. The cut stands.

**Agent use:** UI-only today. The package functions `prepareRuntime`, `generateBlockVolume`, and `sweepSeeds` are callable, but this demo is documented only as a click-through screen. **Gap to close:** let an agent set the same focus inputs, generate, read the Block Volume and seed-sweep records, and retry without the UI.

**Static output:** the Block Volume is already a headless artifact. Current design does not load a preview and does not write a PNG. **Recommendation:** keep the volume as the primary output; add an optional surface or height PNG, or rely on `block-preview` to export one. The demo page is for humans.

**What the screen looks like**

The demo opens as a desktop browser page with a control bar across the top and two working areas below.

The top bar holds **Minecraft version**, **Cache path**, **Pack folder**, **Seed**, **Seed list**, **Region**, **Generation depth**, **Generate**, **Sweep**, **Cancel**, and a **Runtime** badge. The badge reads ready, missing JDK, missing game files, or EULA needed.

On the left is the **Block Map**. Until a generate finishes, it is an empty grid. After generate, it shows a top-down view of the generated blocks, colored by block type. Moving the pointer over a cell shows the block id, X/Y/Z, and surface height.

On the right is the **Volume Panel**. It starts empty. After generate, it shows the seed, region, block counts, generation time, and any failure with the pack, seed, and region named. Below that is the **Seed Sweep** list. Each row is one seed with queued, running, finished, or failed. A missing seed stays visible as a gap in the sequence.

A thin event line at the bottom shows volume-ready, volume-failed, and sweep-progress as they arrive.

**Controls and what they do**

- **Runtime badge** reports whether generation can start. Clicking it opens the readiness details: JDK, game files, EULA.
- **Minecraft version** chooses the game runtime used to generate.
- **Cache path** points at the local game-file cache.
- **Pack folder** points at the real pack to generate. The fixture pack is used only if no folder is chosen.
- **Seed** is the world seed for the next generate.
- **Seed list** is the set of seeds for a sweep.
- **Region** sets the Block Volume box.
- **Generation depth** chooses how far generation runs; the first demo defaults to blocks.
- **Generate** queues one Block Volume. The request is accepted even if a previous volume is still finishing.
- **Sweep** asks for N seeds and fills the Seed Sweep list as each volume arrives.
- **Cancel** stops the current generate or sweep and leaves finished seeds on the list.
- **A finished seed row** loads that seed’s Block Map and Volume Panel.
- **A map cell** shows the block id, coordinates, and height.

**Click-through tour**

1. The page opens with the fallback version, cache path, fixture pack, seed `42`, and a small region. The Block Map and Volume Panel are empty. The Runtime badge says ready, or names what is missing.
2. Point **Pack folder** at a real pack, or leave the fixture fallback. Confirm **Minecraft version**, **Seed**, and **Region**. Click **Generate**.
3. The Volume Panel shows the request as queued, then running. The event line prints sweep-progress or volume-ready.
4. The Block Map fills with colored blocks. Move the pointer across a hill. The Volume Panel shows grass or stone, the coordinates, and the height at that cell.
5. Change Seed to `43` and click **Generate** again. The new volume replaces the map. The previous seed is still listed if it was part of a sweep.
6. Set Sweep to `8` seeds and click **Sweep**. The Seed Sweep list fills with eight rows. Finished rows turn ready one by one. If one seed fails, that row names the pack, seed, and region, and the other seeds keep going.
7. Click a finished seed row. The Block Map and Volume Panel switch to that seed’s blocks.
8. Click **Cancel** during a running sweep. Remaining queued seeds stop. Finished seeds stay on the list with their maps intact.
9. Point **Pack folder** at a different real pack, keep the same seed, and click **Generate**. The map now shows the blocks that pack produces.

This tour is the package’s capability demo: check runtime readiness, generate one Block Volume, inspect blocks and heights, sweep seeds, and keep every seed result visible.

Launch footnote: local web page from this package; planning command `make -C packages/lib/chunk-sampler demo`.

**Customers:** `apps/biome-explorer`, `packages/lib/block-preview` if preview pulls volumes itself, isolation demo. `packages/lib/minecraft-session` shares `prepareRuntime` rather than downloading jars a second way.

### `packages/lib/block-preview`

**Consumes / consumed by:** consumes a Block Volume from `chunk-sampler`, or a volume file that sampler wrote. Consumed by `biome-explorer`. The isolation demo’s Volume file, Pack folder + Seed, and Sweep folder inputs are where that volume enters the view.

**Boundary:** this package draws a Block Volume as simple 3D blocks. It does not generate terrain and does not launch Minecraft.

**Owns no durable production data.**

**Main callable interfaces:**

| Operation | Input | Output | Caller | Store |
| --- | --- | --- | --- | --- |
| `previewBlockVolume` | Block Volume, or volume file path, pack folder + seed | interactive 3D view | explorer, isolation demo | none |
| `previewSeedSweep` | list of volumes, or sweep folder | filmstrip or grid of previews | explorer, isolation demo | none |
| `colorForBlock` | block id | display color | preview internals | none |

**Isolation Demo:**

This demo is a guided tour of `block-preview` through its own screen. It shows how the package draws a Block Volume as simple 3D blocks, lets a person orbit and slice that land, and flips through a seed sweep without launching Minecraft.

**Focus inputs**

The demo operates on a real subject the user can change. These are the inputs the package calls actually take:

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Volume file path | `previewBlockVolume` | fixture volume, only until the user points at a real file |
| Pack folder | `previewBlockVolume` | none; used with seed when the volume was generated from a pack |
| Seed | `previewBlockVolume`, `previewSeedSweep` | the seed stored in the loaded volume |
| Sweep folder | `previewSeedSweep` | fixture sweep, only until the user points at a real sweep folder |
| Block Volume | `previewBlockVolume` | the volume loaded from the chosen file or pack+seed |
| Block id | `colorForBlock` | the block the user clicks |

The fixture volume is a fallback. The user can point at a real generated volume file, a pack folder plus seed, or a sweep folder of real seed results.

**Focus-data check:** this demo can point at a real volume file, pack folder, seed, or sweep folder. The cut stands.

**Agent use:** UI-only today. `previewBlockVolume` currently returns an interactive 3D view, and the demo tour is orbit, slice, and click. **Gap to close:** keep the human 3D view, and add an agent-readable companion such as a volume summary, height sample, or saved preview image so an agent can inspect and iterate without the canvas.

**Static output:** **web-UI-only today.** The current design has no headless image export. **Recommendation:** add a PNG or image-file export of the volume and of a seed-sweep grid. This export is required for a browser-free `worldgen-files` → `chunk-sampler` → `block-preview` loop.

**What the screen looks like**

The demo opens as a desktop browser page. The main view is a 3D canvas. Until a volume is loaded, the canvas is empty and a prompt says to load a volume.

Across the top is the **Focus Bar**: **Volume file**, **Pack folder**, **Seed**, and **Sweep folder**. Above the canvas is a toolbar: **Load volume**, **Surface only / Full box**, **Slice Y**, **Previous seed**, and **Next seed**. A seed label shows which volume is on screen.

On the right is the **Block Inspector**. It starts blank. Clicking a block fills it with the block id, X/Y/Z, and display color.

Below the canvas is the **Seed Filmstrip**. For a single volume it shows one thumbnail. For a sweep it shows one thumbnail per seed. The current seed is outlined.

A small legend maps display colors to common blocks such as grass, stone, water, and sand.

**Controls and what they do**

- **Volume file** points at a real generated Block Volume.
- **Pack folder** and **Seed** point at the pack and seed that produced a volume, when that pair is the subject.
- **Sweep folder** points at a real folder of seed volumes.
- **Load volume** draws the chosen real volume, or the fixture fallback if no path is set.
- **Mouse drag** orbits the camera around the land.
- **Scroll** zooms in and out.
- **Surface only / Full box** switches between the outer land and the whole 3D box, including cut faces.
- **Slice Y** hides blocks above a chosen height so a hillside or cave mouth can be inspected.
- **A click on a block** fills the Block Inspector.
- **Previous seed / Next seed** and a filmstrip thumbnail change which sweep volume is drawn.
- **Reset view** returns the camera to the starting orbit.

**Click-through tour**

1. The page opens on an empty canvas. The Block Inspector is blank. The filmstrip is empty. Focus inputs show the fixture fallback.
2. Point **Volume file** at a real generated volume, or leave the fixture fallback. Click **Load volume**. Colored blocks appear as the land in that volume. The seed label names the loaded seed.
3. Drag to orbit. Scroll to zoom toward a slope. The hill’s 3D shape stays readable as colored blocks.
4. Click a grass block on the top. The Block Inspector shows grass, the coordinates, and the display color. Click a stone block on the side and the inspector updates.
5. Switch to **Full box**. The cut faces of the volume appear, so the inside of the hill is visible. Switch back to **Surface only**.
6. Move **Slice Y** downward. Blocks above that height disappear, leaving a horizontal cut through the hill. Move it back up and the full surface returns.
7. Point **Sweep folder** at a real sweep, or leave the fixture sweep fallback. The filmstrip fills with one thumbnail per seed. Click **Next seed**. The canvas redraws the next volume. Click a thumbnail to jump to that seed.
8. Click **Reset view**. The camera returns to the starting orbit on the current seed.
9. Point **Pack folder** and **Seed** at a real generated pair, click **Load volume**, and use the same orbit, slice, and inspector tools on that land.

This tour is the package’s capability demo: load a Block Volume, orbit the land, inspect a block, slice the geometry, and flip through seeds.

Launch footnote: local web page with a simple 3D canvas; planning command `make -C packages/lib/block-preview demo`.

**Customers:** `apps/biome-explorer`, isolation demo.

This is a lib package with a visual demo, not a `packages/ui/` product. The 3D view is one focused viewer, not a separate UI system with its own navigation and roadmap beyond drawing volumes.

### `packages/lib/minecraft-session`

**Consumes / consumed by:** consumes the Biome Pack from `worldgen-files`. Consumed by `biome-explorer`. Shares runtime prep with `chunk-sampler`. The isolation demo’s Pack folder, Seed, and World save inputs are where that pack becomes a live session.

**Boundary:** this package starts a local Minecraft client or dedicated server with a chosen Biome Pack and seed, then puts the player in a world that can be switched to spectator. It does not invent packs and does not draw the Fast Preview.

**Owns no durable production data.** World folders are runtime artifacts. Saved Experiments belong to the experiment store. The session package may keep a local worlds directory as a cache of generated worlds; the store remains the authority for ideas and notes.

**Main callable interfaces:**

| Operation | Input | Output | Caller | Store |
| --- | --- | --- | --- | --- |
| `prepareRuntime` | Minecraft version, local cache path | same readiness result as chunk-sampler | explorer, isolation demo | local game-file cache |
| `startMinecraftSession` | pack folder, seed, `client` or `server`, optional world save path | session id, ports, world path | explorer, isolation demo | world cache |
| `openSpectator` | session id | player in spectator at a useful viewpoint | explorer | session |
| `stopMinecraftSession` | session id | stopped | explorer | session |
| `sessionEvents` | subscription | starting, world-ready, crashed, stopped | explorer | none |

**Customer-first rules:**

- Starting a session is queued if another session is shutting down. The package owns that concurrency.
- A crash is reported with the log path. The pack and seed are not discarded.
- World save is durable. Stopping waits for save or reports exactly what was not saved.

**Isolation Demo:**

This demo is a guided tour of `minecraft-session` through its status page and the Minecraft window it starts. It shows how the package prepares the runtime, starts a client or headless server with a chosen pack and seed, opens spectator, and stops cleanly.

**Focus inputs**

The demo operates on a real subject the user can change. These are the inputs the package calls actually take:

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime` | current targeted release |
| Local cache path | `prepareRuntime` | the harness game-file cache |
| Pack folder | `startMinecraftSession` | vanilla fixture pack, only until the user points at a real pack |
| Seed | `startMinecraftSession` | `42` |
| Client or server | `startMinecraftSession` | client |
| World save path | `startMinecraftSession` | a new world folder named from the pack and seed |
| Session id | `openSpectator`, `stopMinecraftSession` | the session just started |

The vanilla fixture pack is a fallback. The user can point at a real pack folder, change version, seed, client/server, and reopen a real world save.

**Focus-data check:** this demo can point at a real Minecraft version, pack folder, seed, and world save. The cut stands.

**Agent use:** UI-only today. `prepareRuntime`, `startMinecraftSession`, `openSpectator`, and `stopMinecraftSession` are callable, but this demo is documented as a status page plus a Minecraft window. **Gap to close:** let an agent start a headless or client session, read session state and logs, and stop or retry without clicking the page. Spectator flight can stay a human check.

**Static output:** session state, logs, and world path are already headless. The Minecraft window is human-only. **Recommendation:** optional screenshot or world snapshot if an agent must see the live world without the window.

**What the screen looks like**

The demo has two surfaces. The first is a small status page in the browser. The second is the Minecraft window, which is the real output of a client session.

The status page opens on **No session**. Across the top are **Minecraft version**, **Cache path**, **Pack folder**, **Seed**, **World save**, **Client / Server**, **Start**, **Spectator**, **Stop**, and **Open logs**. A **Runtime** badge reads ready, missing JDK, missing game files, or EULA needed.

Below the controls is the **Session Card**. It shows session state, world path, ports, and the last event: starting, world-ready, crashed, or stopped. A log pane under the card shows the latest session lines.

When Client is chosen and Start succeeds, the Minecraft window opens on the generated world. Spectator then puts the player in the air above that land.

**Controls and what they do**

- **Runtime badge** reports whether a session can start. Clicking it opens JDK, game files, and EULA details.
- **Minecraft version** chooses the game runtime.
- **Cache path** points at the local game-file cache.
- **Pack folder** points at the real pack used for the world. The vanilla fixture is used only if no folder is chosen.
- **Seed** is the world seed.
- **World save** points at an existing world folder, or names the new world to create.
- **Client / Server** chooses a visible game window or a headless server.
- **Start** queues a session. If another session is still shutting down, the new start waits and the card says queued.
- **Spectator** puts the player in spectator at a useful viewpoint after the world is ready. It stays disabled until world-ready.
- **Stop** saves the world and ends the session. If save fails, the card names what was not saved.
- **Open logs** shows the session log path and the latest lines.
- **Session Card** is the live state of the current session.

**Click-through tour**

1. The status page opens on No session. Spectator is disabled. Focus inputs show the fallback version, cache path, vanilla fixture pack, and seed `42`. The Runtime badge says ready, or names what is missing.
2. Point **Pack folder** at a real pack, or leave the vanilla fixture fallback. Confirm **Minecraft version**, **Seed**, and **World save**. Choose **Client**. Click **Start**.
3. The Session Card changes to starting. The log pane fills with launch lines. When the world is ready, the card shows world-ready and the world path, and the Minecraft window opens on that land.
4. Click **Spectator**. The player rises into spectator and can fly over the generated biome.
5. Click **Open logs**. The log pane shows the full session log path and the ready line.
6. Click **Stop**. The card shows stopping, then stopped. The Minecraft window closes. The world path remains on the card so the same world can be started again.
7. Choose **Server**, keep the same pack and seed, and click **Start**. No game window opens. The Session Card shows the server world path and ports. The log pane shows the headless server ready.
8. Click **Stop** again. The server session ends and the card returns to stopped.
9. Point **Pack folder** at a different real pack, choose Client, and click **Start**. The Minecraft window opens on that custom biome. Spectator again lets the player fly.
10. If a start is clicked while Stop is still saving, the card shows the new session as queued, then starts it after the previous session finishes.

This tour is the package’s capability demo: check runtime readiness, start a client world, enter spectator, start a headless server, stop with a saved world, and repeat with a custom pack.

Launch footnote: status page plus the Minecraft window; planning command `make -C packages/lib/minecraft-session demo`.

**Customers:** `apps/biome-explorer`, isolation demo, later apps in this repository.

This is the Minecraft Runtime Harness package. Chunk generation without a window can live here or in `chunk-sampler`; this alternative keeps generation in `chunk-sampler` and client/server launch in `minecraft-session`, sharing one runtime-prep path.

### `packages/datastore/experiment-store`

**Consumes / consumed by:** consumes pack snapshots from `worldgen-files` and volume records from `chunk-sampler`, usually through `biome-explorer`. Consumed by `biome-explorer`. The isolation demo’s Store path, Pack snapshot, and Volume record inputs are where those saved outputs appear.

**Boundary:** this package is the authority for saved Biome Ideas, pack snapshots, seeds, Block Volume records, and notes. Other packages generate or display; they do not keep the long-term experiment list.

**Keeps:** experiments, pack snapshots, seed-sweep records, preview notes, session history pointers.

**Writers:** `apps/biome-explorer`, isolation demo in sandbox mode.

**Readers:** `apps/biome-explorer`, isolation demo, later apps.

**Does not own:** downloaded Minecraft jars, live session processes, or vanilla game data.

**Main callable interfaces:**

| Operation | Input | Output | Caller |
| --- | --- | --- | --- |
| `saveExperiment` | store path, idea, pack snapshot, notes | experiment id | explorer |
| `saveBlockVolume` | store path, experiment id, seed, volume record | volume id | explorer, sampler via explorer |
| `getExperiment` | store path, experiment id | full record | explorer |
| `listExperiments` | store path, filter | experiment list | explorer |
| `watchExperiments` | store path, subscription | saved / updated events with sequence numbers | explorer |

**Durability:** a save is kept or retried until saved. Permanent failure names the experiment id and the record that failed. Background compaction yields to saves and reads.

**Isolation Demo:**

This demo is a guided tour of `experiment-store` through its store inspector. It shows which experiments are actually saved, which seeds finished, and how a write is kept until it is durable.

**Focus inputs**

The demo operates on a real subject the user can change. These are the inputs the package calls actually take:

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Store path | every store call | the local experiment store |
| Filter | `listExperiments` | empty, which lists all experiments |
| Experiment id | `getExperiment`, `saveBlockVolume` | none until the user opens a row |
| Idea | `saveExperiment` | empty until typed |
| Pack snapshot | `saveExperiment` | none until the user points at a pack folder |
| Notes | `saveExperiment` | empty |
| Seed | `saveBlockVolume` | none until typed |
| Volume record | `saveBlockVolume` | none until the user points at a volume file |

The local store path is a fallback. The user can point Store path at another real store folder, open any experiment id in that store, and attach a real pack snapshot and volume file.

**Focus-data check:** this demo can point at a real store path, experiment id, pack snapshot, and volume record. The cut stands.

**Agent use:** UI-only today. The store functions `saveExperiment`, `saveBlockVolume`, `getExperiment`, `listExperiments`, and `watchExperiments` are callable, but this demo is documented only as a store-inspector screen. **Gap to close:** let an agent point at a store path, save and read experiments, and watch write history without the UI.

**Static output:** already headless. Store records are inspectable without a browser. No PNG is required. The demo page is for humans.

**What the screen looks like**

The demo opens as a desktop browser page with a list on the left and a record view on the right.

Across the top is the **Focus Bar**: **Store path**, **Filter**, and **Experiment id**.

On the left is the **Experiment List**. Each row is one saved experiment from the chosen store: the idea text, the time it was saved, and a seed-status summary such as “6 of 8 seeds finished.” A mode switch chooses **Read-only** or **Sandbox write**. Read-only is the default.

On the right is the **Experiment Record**. Until a row is opened, it says to pick an experiment. After a row is opened, the record shows the Biome Idea, the pack snapshot file list, notes, and the **Seed Table**. Each seed row shows finished, failed, or missing, plus the volume status.

Below the record is **Write History**. Each line is a save or update with a sequence number. A gap in the sequence stays visible.

In Sandbox write mode, a **New experiment** form appears above the list: idea text, pack snapshot path, notes, and **Save**. A second form, **Save volume**, takes an experiment id, a seed, and a volume file.

**Controls and what they do**

- **Store path** points at the real experiment store to inspect.
- **Filter** narrows the Experiment List by idea text.
- **Experiment id** opens that record directly.
- **An experiment row** sets Experiment id and opens that record.
- **Read-only / Sandbox write** switches between inspecting the real store and writing labeled sandbox records.
- **A pack file in the snapshot** shows that saved file’s name and role.
- **A seed row** shows whether that seed’s Block Volume was saved, failed, or never arrived.
- **Save** writes a new sandbox experiment and adds it to the list only after the save is kept.
- **Save volume** attaches a seed result to the open experiment.
- **Write History** shows the durable save order.
- **Refresh** reloads the list from the store.

**Click-through tour**

1. The page opens in Read-only mode on the fallback local store path. The Experiment List shows the saved experiments in that store. The Experiment Record is empty.
2. Point **Store path** at another real store if desired. Type part of an idea into Filter. The list narrows to matching experiments. Clear Filter and the full list returns.
3. Click an experiment row, or type its Experiment id. The record fills with the idea, pack snapshot, notes, and Seed Table.
4. Click a pack file in the snapshot. The record shows that file’s saved contents.
5. Read the Seed Table. Finished seeds show a saved volume. A missing seed stays on the table as missing, so a gap is visible.
6. Scroll Write History. Each save has a sequence number. The latest successful save matches the open record.
7. Switch to Sandbox write. The New experiment form appears, labeled as sandbox.
8. Type a new idea, point **Pack snapshot** at a real pack folder, add a note, and click **Save**. The form stays busy until the save is kept. Then the new row appears in the list and Write History gains the next sequence number.
9. Open the new experiment. Use Save volume to attach a real seed and volume file as finished, and another seed as failed. The Seed Table updates. A seed left unsaved remains missing.
10. Switch back to Read-only. The sandbox form hides. The real store list is unchanged by the sandbox writes.

This tour is the package’s capability demo: list saved experiments, open a pack snapshot, see which seeds finished, watch write history, and save a sandbox experiment without losing a record.

Launch footnote: local web store inspector; planning command `make -C packages/datastore/experiment-store demo`.

**Customers:** `apps/biome-explorer`, isolation demo.

### `apps/biome-explorer`

**Consumes / consumed by:** consumes `worldgen-files`, `chunk-sampler`, `block-preview`, `minecraft-session`, and `experiment-store`. Consumed by the founder. The app screens pass pack folders and volumes from one package demo subject to the next.

**Boundary:** this is the founder-facing app. It owns screens, navigation, and the AI-assisted “guess a pack from this idea” loop. Packages own files, generation, preview, sessions, and saved records.

**Primary customer:** the founder.

**Screens:**

1. **Vanilla Biomes.** List of biomes. Main action: open a Vanilla Biome Card. Data: real vanilla files, read-only.
2. **New Idea.** Text box for a Biome Idea, guessed pack files, explain-this-file notes. Main action: write pack and save experiment. Data: generated pack, then saved experiment.
3. **Preview.** Fast 3D blocks for the current pack and seed. Main action: generate and preview. Data: generated Block Volume.
4. **Seed Sweep.** Grid of seeds for the current pack. Main action: run sweep, click a seed to preview. Data: generated volumes.
5. **Open in Minecraft.** Start a session with the current pack and seed. Main action: launch and spectator. Data: live session.
6. **Experiments.** Saved ideas. Main action: reopen one. Data: real experiment store.
7. **Setup / diagnostics.** Secondary screen: JDK, game files, EULA, logs, timings.

**AI-assisted judgment:** on New Idea, the helper proposes a Biome Pack. `explainBiomePack` and a generate-and-preview pass check the guess. If the pack fails to load or the land does not match the idea, the result stops on the New Idea screen for the founder to edit or retry. The helper does not silently replace a saved pack.

**Who calls whom:**

```text
biome-explorer -> worldgen-files
biome-explorer -> chunk-sampler
biome-explorer -> block-preview
biome-explorer -> minecraft-session
biome-explorer -> experiment-store
chunk-sampler -> worldgen-files   (reads pack files)
block-preview -> chunk-sampler    (optional: preview asks for a volume)
minecraft-session and chunk-sampler share runtime prep
```

### End-to-end data walkthrough

Idea: “hills a bit steeper and closer than vanilla hills, grass on top.” Seed: `42`.

1. Founder types the idea in `apps/biome-explorer`.
2. App calls `writeBiomePack` on `worldgen-files`. Output: pack files and guess notes. If a referenced feature id is missing, the pack write fails with that id named.
3. App calls `saveExperiment` on `experiment-store`. The idea and pack snapshot become durable.
4. App calls `generateBlockVolume` on `chunk-sampler` with the pack, seed `42`, and a region. `chunk-sampler` uses the local Minecraft runtime. Output: Block Volume. If generation fails, the experiment stays saved and the failure names pack, seed, and region.
5. App calls `saveBlockVolume`, then `previewBlockVolume` on `block-preview`.
6. Founder runs `sweepSeeds` for 20 seeds. Each finished seed is saved with its seed id. A missing seed is visible.
7. Founder calls `startMinecraftSession` with the same pack and seed `42`, then flies in spectator.

### User walkthrough

The founder opens Biome Explorer. The first screen is Vanilla Biomes, with real biome names. They open windswept hills, read the card, and see the hills, colors, geometry, and generated land that make that biome. They go to New Idea, type the hill sentence, and read the guessed files. They click Generate and see colored blocks. They run a seed sweep, pick a seed that looks right, then click Open in Minecraft and fly.

### When this is built, this is what you get

The first useful version runs on a development machine with a matching JDK and the local Minecraft game files installed.

You open Biome Explorer. The first screen lists vanilla biomes from the real game data. You open one and read the whole biome in plain language: hills, colors, geometry, and generation.

You type a new hill idea. The app shows the guessed pack and which files change the land. You generate one seed and orbit the blocks in the Fast Preview. You run a handful of seeds and click through them. You save the experiment.

When a seed looks right, you open the same pack in Minecraft, switch to spectator, and fly. The second idea is the same loop: new sentence, new pack, new preview, optional game session.

AI proposes packs. The preview and the game are the check. A pack that will not load stays on screen with the error.

You end with a saved experiment: idea, pack, seeds, block previews, and a Minecraft world you can reopen.

### Strengths, risks, and why someone might choose A

Strengths: matches the founder’s first product name; one place to work; packages stay reusable for later projects; Fast Preview and Minecraft launch are both first-class.

Risks: six products is a full first slice; the explorer app must stay a composer and not reimplement generation; `chunk-sampler` and `minecraft-session` can drift unless they share runtime prep.

A was not chosen. It remains here for reference: one explorer app, with Minecraft launch as a button inside it.

---

## Alternative B — SELECTED — Two workplaces: Fast Preview Lab and Minecraft Lab

**Status:** selected 2026-12-19. This is the canonical first-slice product boundary.

**Principle:** split by the two ways the founder actually sits down to work. One workplace invents and looks quickly. The other starts Minecraft. Shared packages keep packs, generation, sessions, and saved experiments consistent.

**Product count:** two apps, three lib packages, zero UI packages, one datastore package — **six Phase 03 agents**.

**At a glance:**

- `packages/lib/worldgen-files` — read a vanilla biome as a whole place and write or explain a Biome Pack.
  - Consumes: none of the other packages. Consumed by: `chunk-sampler`, `experiment-store`, `fast-preview-lab`, `minecraft-lab`.
- `packages/lib/chunk-sampler` — generate a Block Volume or seed sweep from a pack, with no client window.
  - Consumes: `worldgen-files`. Consumed by: `experiment-store`, `fast-preview-lab`.
- `packages/lib/minecraft-session` — start Minecraft with a pack and seed, then enter spectator.
  - Consumes: `worldgen-files`. Consumed by: `minecraft-lab`.
- `packages/datastore/experiment-store` — keep saved ideas, pack snapshots, seeds, and volume records for both apps.
  - Consumes: `worldgen-files`, `chunk-sampler`. Consumed by: `fast-preview-lab`, `minecraft-lab`.
- `apps/fast-preview-lab` — invent, inspect, preview, and sweep seeds; 3D drawing lives in this app.
  - Consumes: `worldgen-files`, `chunk-sampler`, `experiment-store`. Consumed by: the founder.
- `apps/minecraft-lab` — start a client or server with a custom pack and fly in spectator.
  - Consumes: `worldgen-files`, `minecraft-session`, `experiment-store`. Consumed by: the founder.

The Fast Preview drawing code lives inside `apps/fast-preview-lab`, because only that app needs the interactive viewer in this slice. Minecraft Lab does not embed the 3D canvas.

### `packages/lib/worldgen-files`

**Consumes / consumed by:** consumes no other package in this slice. Consumed by `chunk-sampler`, `fast-preview-lab`, `minecraft-lab`, and `experiment-store`. The isolation demo’s Pack folder and Write pack steps are where that pack output appears.

Same job as in Alternative A: read vanilla biomes as whole places, write and explain Biome Packs. Owns no durable data.

**Customers:** `apps/fast-preview-lab`, `apps/minecraft-lab`, isolation demo.

**Isolation Demo:** same guided tour as Alternative A, including focus inputs Minecraft version, pack folder, and biome name. Fallback vanilla cache and sandbox folder stay defaults only.

**Agent use:** UI-only today, same gap as Alternative A. Close it by making the demo’s callable path available to an agent.

**Static output:** already headless. Pack files are inspectable without a browser. No PNG is required.

### `packages/lib/chunk-sampler`

**Consumes / consumed by:** consumes the Biome Pack from `worldgen-files`. Consumed by `fast-preview-lab` and `experiment-store`; `minecraft-lab` may pre-generate with it. The isolation demo’s Pack folder and Generate results are where that volume output appears.

Same job as in Alternative A: generate Block Volumes and seed sweeps with no client window. Owns no durable data.

**Customers:** `apps/fast-preview-lab`, isolation demo. Minecraft Lab may call it to pre-generate a world before launch, but its main path is opening the game.

**Isolation Demo:** same guided tour as Alternative A, including focus inputs Minecraft version, cache path, pack folder, seed, seed list, region, and generation depth. The fixture pack stays a fallback default only.

**Agent use:** UI-only today, same gap as Alternative A. Close it by making the demo’s callable path available to an agent.

**Static output:** the Block Volume is already headless. Current design writes no PNG. **Recommendation:** optional sampler PNG, or a headless image export from `fast-preview-lab`.

### `packages/lib/minecraft-session`

**Consumes / consumed by:** consumes the Biome Pack from `worldgen-files`. Consumed by `minecraft-lab`. The isolation demo’s Pack folder, Seed, and World save inputs are where that pack becomes a live session.

Same job as in Alternative A: start Minecraft with a custom pack. Owns no durable experiment data.

**Customers:** `apps/minecraft-lab`, isolation demo. Fast Preview Lab may deep-link into Minecraft Lab rather than calling this package directly.

**Isolation Demo:** same guided tour as Alternative A, including focus inputs Minecraft version, cache path, pack folder, seed, client or server, and world save path. The vanilla fixture pack stays a fallback default only.

**Agent use:** UI-only today, same gap as Alternative A. Close it by making the demo’s callable path available to an agent.

**Static output:** session state, logs, and world path are already headless. The Minecraft window is human-only. **Recommendation:** optional screenshot if an agent must see the live world.

### `packages/datastore/experiment-store`

**Consumes / consumed by:** consumes pack snapshots from `worldgen-files` and volume records from `chunk-sampler`. Consumed by `fast-preview-lab` and `minecraft-lab`. The isolation demo’s Store path, Pack snapshot, and Volume record inputs are where those saved outputs appear.

Same authority as in Alternative A. Both apps read and write experiments through this store so a pack invented in Fast Preview Lab is the same pack Minecraft Lab opens.

**Customers:** both apps, isolation demo.

**Isolation Demo:** same guided tour as Alternative A, including focus inputs store path, filter, experiment id, pack snapshot, seed, and volume record. The local store path stays a fallback default only.

**Agent use:** UI-only today, same gap as Alternative A. Close it by making the demo’s callable path available to an agent.

**Static output:** already headless. Store records are inspectable without a browser. No PNG is required.

### `apps/fast-preview-lab`

**Consumes / consumed by:** consumes `worldgen-files`, `chunk-sampler`, and `experiment-store`. Consumed by the founder; hands an experiment id to `minecraft-lab`. Preview drawing lives in this app, so it consumes sampler volumes directly.

**Static output:** the 3D view in this app is **web-UI-only today**. **Recommendation:** add a headless PNG export of the current volume or seed sweep so an agent can inspect Fast Preview without a browser.

**Boundary:** invent, inspect, generate, preview, sweep seeds, save experiments. It does not open the Minecraft client. A button can hand the current experiment id to Minecraft Lab.

**Screens:**

1. Vanilla Biomes
2. New Idea
3. Preview
4. Seed Sweep
5. Experiments
6. Setup / diagnostics

**Data modes:** vanilla screens are real read-only; preview and sweep are generated; experiments are real writes.

**AI-assisted judgment:** same as Alternative A, on the New Idea screen.

**Isolation Demo:** apps do not get one. The package demos remain the way to operate generation and files alone.

### `apps/minecraft-lab`

**Consumes / consumed by:** consumes `minecraft-session`, `experiment-store`, and pack folders from `worldgen-files`. Consumed by the founder. Start Session is where a saved pack or experiment becomes a live world.

**Boundary:** prepare the local runtime, start a client or server with any custom pack, show logs, and help enter spectator. It can open a saved experiment, but it does not author biome ideas.

**Screens:**

1. **Start Session.** Pick a saved experiment or a pack folder, pick a seed, start client or server. Data: real packs and real sessions.
2. **Session Status.** World path, logs, stop, reopen. Data: live session.
3. **Runtime Setup.** JDK, game files, EULA. Secondary diagnostics.

**First screen:** Start Session, with the latest saved experiment already selected when one exists.

### End-to-end data walkthrough

1. Founder writes an idea in Fast Preview Lab.
2. `worldgen-files` writes the pack; `experiment-store` saves it.
3. `chunk-sampler` generates seed `42`; Fast Preview Lab draws the blocks and saves the volume record.
4. Founder clicks “Open in Minecraft Lab”. Minecraft Lab reads the same experiment id from the store.
5. `minecraft-session` starts the client with that pack and seed.

If Minecraft Lab cannot find the experiment, it says so and does not invent a different pack.

### User walkthrough

The founder opens Fast Preview Lab, learns a vanilla biome as a whole place, invents a new biome, and sweeps seeds. When a seed looks right, they open Minecraft Lab, start the session, and fly. The two windows match because both read the experiment store.

### When this is built, this is what you get

You have two apps. Fast Preview Lab is the everyday workbench: whole biomes, ideas, block preview, seed sweeps. Minecraft Lab is the runtime harness with a window: pick a pack, start the game, fly.

The first screen of Fast Preview Lab is the vanilla biome list. The first screen of Minecraft Lab is Start Session.

A second idea is saved in the store and appears in both apps. Later projects can reuse Minecraft Lab without opening the biome tools.

### Strengths, risks, and why someone might choose B

Strengths: Minecraft Lab can be built and used as a general “start Minecraft with custom content” tool; Fast Preview Lab stays fast and window-light; later Distant Horizons work can attach to Minecraft Lab.

Risks: two apps means two launch paths and a handoff; the founder may bounce between windows; preview drawing is trapped inside one app until a later slice extracts it.

B is the selected plan: the Minecraft runtime harness is its own product from day one, usable even when you are not exploring biomes.

---

## Alternative C — REJECTED / kept for reference — Minecraft Lab first, explorer later

**Status:** rejected 2026-12-19. Reason: too narrow a chain; runtime first, explorer and Fast Preview postponed.

**Principle:** prove custom Minecraft launch and headless generation before building the biome workbench. The first finished picture is “start Minecraft with this pack,” plus a command-line way to generate and dump blocks.

**Product count:** one app, two lib packages, zero UI packages, zero datastore packages — **three Phase 03 agents**.

**At a glance:**

- `packages/lib/worldgen-files` — list and explain vanilla biomes, and write a pack to a folder.
  - Consumes: none of the other packages. Consumed by: `minecraft-session`, `minecraft-lab`.
- `packages/lib/minecraft-session` — generate a Block Volume and start Minecraft with a pack and seed.
  - Consumes: `worldgen-files`. Consumed by: `minecraft-lab`.
- `apps/minecraft-lab` — start a session or generate blocks from a pack folder.
  - Consumes: `worldgen-files`, `minecraft-session`. Consumed by: the founder.

This is a smaller first slice. The biome explorer, Fast Preview, seed-sweep UI, and experiment store become a later slice after the runtime works.

### `packages/lib/worldgen-files`

**Consumes / consumed by:** consumes no other package in this slice. Consumed by `minecraft-session` and `minecraft-lab`. The isolation demo’s Pack folder and Write pack steps are where that pack output appears.

Same file-reading and pack-writing job as in A, with a thinner first version: list and explain vanilla biomes as whole places, write a hand-authored or AI-guessed pack to a folder. No experiment database yet.

**Customers:** `apps/minecraft-lab`, isolation demo.

**Isolation Demo:** same focus-data rule as Alternative A. The demo must let the user set Minecraft version, pack folder, and biome name. Vanilla cache and sandbox folder are fallback defaults only.

**Focus-data check:** this demo can point at a real Minecraft version, biome name, and pack folder. The cut stands.

**Agent use:** UI-only today unless the thinner C demo also exposes the callable path. **Gap to close:** an agent must be able to list, read, write, and explain packs without the demo page.

**Static output:** already headless. Pack files are inspectable without a browser. No PNG is required.

### `packages/lib/minecraft-session`

**Consumes / consumed by:** consumes the Biome Pack from `worldgen-files`. Consumed by `minecraft-lab`. The isolation demo’s Pack folder, Seed, Region, and World save inputs are where generation and launch meet.

Launch client or server with a pack. Also expose headless `generateBlockVolume` in this first slice, because there is no separate sampler package yet.

**Owns no durable experiment store.** World folders are runtime artifacts.

**Customers:** `apps/minecraft-lab`, isolation demo.

**Isolation Demo:** same focus-data rule as Alternative A, plus the generate inputs this slice keeps in `minecraft-session`: Minecraft version, cache path, pack folder, seed, region, client or server, and world save path. Fixture packs are fallback defaults only.

**Focus-data check:** this demo can point at a real pack folder, seed, region, and world save. The cut stands. Combining launch and generation is already marked as a risk to watch; the demo can still point at a real subject.

**Agent use:** UI-only today unless the thinner C demo also exposes the callable path. **Gap to close:** an agent must be able to generate a volume, start a session, read logs and world path, and retry without the Minecraft Lab screens.

**Static output:** a Block Volume file and session records can be headless. Current design has no preview package and no PNG export. **Recommendation:** this package must write a volume file and a PNG, because the C chain has no `block-preview`. The Minecraft window stays human-only.

**Risk to watch:** combining launch and generation in one package is acceptable only while the slice stays small. If both jobs grow, split generation out before the explorer slice.

### `apps/minecraft-lab`

**Consumes / consumed by:** consumes `worldgen-files` and `minecraft-session`. Consumed by the founder. Start Session and Generate Blocks are where a pack folder becomes a volume file or a live world.

**Screens:**

1. Start Session with pack + seed
2. Generate Blocks command/status for a pack + seed, writing a volume file
3. Runtime Setup

The founder can already fly through a custom world. Fast 3D preview is a later app.

### End-to-end data walkthrough

1. `worldgen-files` writes a hill pack to a folder.
2. `minecraft-session` generates a Block Volume file for seed `42`.
3. A simple dump or slice image shows that blocks exist. There is no orbit viewer yet.
4. `minecraft-session` starts the client with the same pack and seed. The founder flies in spectator.

### User walkthrough

The founder opens Minecraft Lab, points it at a pack, starts the game, and flies. To iterate without the client, they run generate and inspect a block dump. Learning a biome as a whole place is a CLI or demo page on `worldgen-files`, not yet a full explorer.

### When this is built, this is what you get

You can install the runtime, load a custom pack, generate a region without the client, and open that world in Minecraft. You cannot yet browse whole biomes in a dedicated explorer or orbit a 3D preview. Those arrive in the next slice, reusing the same runtime package.

### Strengths, risks, and why someone might choose C

Strengths: smallest path to “spin up Minecraft with anything custom”; fewer agents; runtime problems show up immediately.

Risks: the founder’s stated first product is the biome explorer; without Fast Preview, AI iteration stays slow; combining generate and launch may need a split soon after.

C was not chosen. It remains here for reference: prove the Minecraft runtime before any explorer UI.

---

## Later products, after the first slice

These are remembered so the first slice does not paint over them. They are not Phase 03 products yet.

| Later product | Job |
| --- | --- |
| Texture Preview | Draw Block Volumes with real Minecraft block textures |
| Underground View | Inspect caves, overhangs, and below-ground biomes in 3D |
| Far Terrain Lab | Distant Horizons-style large views, including real generation rather than only distant colors |
| Mod Pattern Library | Reusable examples for items, structures, dimensions, and other common mod shapes |
| Texture Preview as its own package | Optional later split if Fast Preview Lab’s drawing should become reusable |

Texture preview can later become its own package or stay inside Fast Preview Lab. That decision waits until colored-block preview is real.

## Decision

**Alternative B was selected on 2026-12-19.** Fast Preview Lab and Minecraft Lab are the first apps. Shared packages are `worldgen-files`, `chunk-sampler`, `minecraft-session`, and `experiment-store`.

A and C remain in this document as rejected alternatives for reference. They are not the plan going forward.

Phase 02 is next: scaffold the six Alternative B products, write stub specs and customer placeholders, and generate the Phase 03–07 scripts. Implementation still waits until the planning phases finish.
