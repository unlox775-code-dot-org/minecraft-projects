Depends On: none
Cross-Product Depends On:
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
- packages/lib/chunk-sampler `01-runtime-cache-and-volume-format.md`
- packages/datastore/experiment-store `01-store-library-save-get-list.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:00Z
Product: apps/fast-preview-lab

# 01 — App shell, Vanilla Biomes, and Setup

This is the first Fast Preview Lab implementation run. It scaffolds the runnable app, opens on Vanilla Biomes, and puts Setup / diagnostics on a secondary screen. Later numbered specs add New Idea, Preview, Seed Sweep, Experiments, the agent path, and Minecraft Lab handoff.

Planning names below are planning contracts, not frozen implementation APIs. Seeds are decimal strings.

## Goal

A founder can launch the app, see real vanilla biome names, open one biome as a whole place, and learn whether this machine can generate.

## Product kind and durable data

This product lives at `apps/fast-preview-lab`. It is an app: a runnable product that owns navigation, screens, the AI-assisted idea loop, Fast Preview drawing, and headless preview-image export.

This spec owns the app shell, first-screen Vanilla Biomes, and Setup / diagnostics.

It owns no durable production data.

- Vanilla biome files are read from the local vanilla cache or a chosen pack folder through `packages/lib/worldgen-files`. This app does not keep a second vanilla catalog.
- Setup readiness is reported by `packages/lib/chunk-sampler` through `prepareRuntime` and `getRuntimeStatus`.
- Setup diagnostics read `packages/datastore/experiment-store` through `listWriteHistory`. Saved Experiments themselves belong to later specs.
- Downloaded Minecraft jars, the live Minecraft process, and world folders belong to the Minecraft Runtime Harness and `apps/minecraft-lab`.

This product must not invent another app, UI package, or preview package. The selected product list remains:

- `packages/lib/worldgen-files`
- `packages/lib/chunk-sampler`
- `packages/lib/minecraft-session`
- `packages/datastore/experiment-store`
- `apps/fast-preview-lab`
- `apps/minecraft-lab`

Fast Preview drawing stays in this app because only this workplace needs the interactive viewer in this slice. A later split into a reusable preview package waits until colored-block preview is real.

Apps do not get an Isolation Demo. Fast Preview Lab is already the runnable founder workplace. This app has no Isolation Demo screens or tabs, no Isolation Demo data mode, and no Isolation Demo launch command.

## Lexicon used in this spec

A **biome** is the whole place a player sees and walks through: hills and valleys, colors, textures, 3D block geometry, surface materials, vegetation, weather, spawn settings, and the terrain generation that produces that land. A biome identifier or biome file is one part of that place.

A **Vanilla Biome Card** is the readable whole-place description of one existing biome, with the contributing files nearby.

**Setup readiness** is whether this machine can generate: a matching JDK, local Minecraft game files, and an accepted EULA. `packages/lib/chunk-sampler` reports that through `prepareRuntime`.

## Boundaries

This spec builds the shell, Vanilla Biomes, and Setup.

Neighboring products do the rest:

- `packages/lib/worldgen-files` lists vanilla biomes, reads a Vanilla Biome Card, and reads one contributing file.
- `packages/lib/chunk-sampler` prepares the local runtime.
- `packages/datastore/experiment-store` keeps the durable Experiment list and write log.
- `apps/minecraft-lab` starts Minecraft with a saved Experiment or pack. This spec does not start the Minecraft client and does not implement handoff.

Out of this first slice: real block textures, underground fly-through as the main view, Distant Horizons-style far terrain, a general modding SDK, Bedrock or Paper, and committing or redistributing Minecraft game files or extracted vanilla dumps.

This spec does not implement New Idea, Preview drawing, Seed Sweep, Experiments reopen, the agent CLI, or Minecraft Lab handoff. Those belong to later numbered specs. Navigation may name those later screens; they must not pretend to be finished.

## Launch and viewport

Launch target for the first useful version:

- Runtime: local web app served from this app folder on the development machine.
- Viewport: desktop browser, about 1280×800 and larger; usable down to a 1024-wide window.
- Orientation: landscape desktop. Portrait phones are out of the first useful version.
- Project shape: runnable app under `apps/fast-preview-lab`, assembled from the consumed packages.
- Planning launch command: `make -C apps/fast-preview-lab run`
- First screen: Vanilla Biomes, with real biome names from the chosen pack or vanilla cache.

Import `worldgen-files`, `chunk-sampler`, and `experiment-store`. Do not copy their logic into this app.

Keep Minecraft jars, vanilla dumps, and local caches out of git.

## Sample versus real data

Sample versus real data must be unmistakable. Vanilla screens default to real read-only against local game data. A fixture pack may appear only as a labeled fallback when no real pack is chosen yet, with a banner that the land is sample data.

Vanilla Biomes safe default: local vanilla cache, current targeted release. No sample biome list unless the real cache is missing, in which case the screen says the cache is missing and points at Setup. A fixture list is never returned as success.

Default inputs when the founder names nothing else:

- Minecraft version: the targeted current Java Edition release recorded by the local vanilla cache (Phase 05 package contract: `26.4.1` when that cache is present)
- Pack folder on Vanilla Biomes: the local vanilla cache, read-only
- Suggested first biome: windswept hills, shown as a suggestion rather than a silent default
- Store path: the same gitignored local experiment store Minecraft Lab will read (`<repository-root>/.local/experiment-store` unless Setup names another real store)
- Cache path: the harness game-file cache

## Screen: Vanilla Biomes

**Question this screen answers:** What does this vanilla biome actually contain as a whole place?

**What appears:** A list of real biome names and short labels. After a biome is chosen, the Vanilla Biome Card shows hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, and the generation that produces the land. A Files strip lists contributing files. A side panel shows one file’s role and a short excerpt.

**Main controls:** Minecraft version, Pack folder, Biome name, Search, a biome row, a file chip.

**After the main action:** Opening a biome fills the card and Files strip from `readVanillaBiome`. Clicking a file chip calls `readPackFile` and highlights the matching part of the card, such as colors or hills. Search filters names and labels in this app. `listVanillaBiomes` returns every biome in the chosen folder; Search is a client-side filter.

**Data mode:** real read-only against the vanilla cache or chosen pack.

## Screen: Setup / diagnostics

**Question this screen answers:** Can this machine generate yet, and what just failed?

**What appears:** JDK, game files, EULA, cache path, store path, recent logs, timings, event feed, and hashes if present. This screen is secondary. It does not replace Vanilla Biomes as the first screen.

**Main controls:** Minecraft version, Cache path, Store path, Prepare runtime, Open logs.

**After the main action:** Prepare runtime calls `prepareRuntime` and updates the readiness badge. Failures name the missing JDK, jars, or EULA and point at the local cache, which stays outside git. `getRuntimeStatus` is the cheap badge snapshot and does not start a download. Setup may pass `downloadMissingGameFiles: true`. Download writes only the local gitignored cache.

`getVanillaCacheStatus` names a missing vanilla cache without treating a failed list as the only signal. `listWriteHistory` shows write-log rows with visible gaps. An unreadable store path is named.

**Data mode:** real read-only machine and cache state, plus real store path. Safe default: harness game-file cache and local experiment store.

Internal telemetry on Setup, behind a details control:

- which package call ran, with pack folder when present;
- retry counts and backoff for transient store or cache failures;
- vanilla cache present or missing;
- write-history sequence numbers and any reported gap.

Telemetry is for understanding a failure. It is not a substitute for the named path, JDK, jars, or EULA in the founder-facing failure.

## Operations this spec implements

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `listVanillaBiomes` | Minecraft version, pack folder | ask `worldgen-files` for biome names | biome names and short labels |
| `readVanillaBiome` | Minecraft version, biome name, pack folder | ask `worldgen-files` for the whole place; custom pack folders are in scope | Vanilla Biome Card and contributing file list |
| `readPackFile` | Minecraft version, pack folder, relative path | ask `worldgen-files` for one contributing file | role, excerpt, and contents |
| `prepareRuntime` | Minecraft version, local cache path, optional download flag | ask `chunk-sampler` whether generation can start | ready / missing JDK / missing game files / EULA needed |
| `listWriteHistory` | store path, optional experiment id | read the durable write log for Setup | write-log rows with visible gaps |

`readVanillaBiome` returns whole-place sections this app can render without opening JSON: hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and generation. Role values this app highlights: `hills`, `colors`, `placement`, `surface`, `features`, `geometry`, `weather`, `carvers`, `spawns`, `other`. If a side file is missing, the card still returns with `unknowns` filled and that file named.

Failures this screen must name:

- `vanilla-cache-missing` with version and expected path
- `pack-folder-missing` with the path named
- `version-mismatch` naming requested version and pack format
- `biome-not-found` naming biome and folder
- path outside the pack, or missing file, with folder and path named
- missing JDK, missing jars, or EULA needed
- unreadable store path

Permanent vs transient classes stay visible. Transient filesystem busy is retried by the package with backoff bounded by time. This app does not retry once and move on.

Results echo `minecraftVersion`, `packFolder`, and `biomeName` when those inputs exist, so a stale card can be dropped. The founder can change biome while a previous card is loading. This app owns that concurrency. The founder is never told to wait until another screen finishes, then click again.

## Customer-first rules for this spec

- A list, read, or prepare request is accepted and finished or failed with a named reason. UI refreshes never reject or drop that request.
- This app owns its own concurrency. Overlapping biome reads are normal.
- Background work in this app — list refresh, diagnostics — yields to founder reads.
- Missing cache is named. A fixture biome list is never shown as success.

## Out of scope for this spec

- New Idea write / explain / save
- Preview generate, 3D view, and PNG
- Seed Sweep
- Experiments reopen and the agent path
- Minecraft Lab handoff
- Isolation Demo
- Starting the Minecraft client

## Acceptance criteria

1. `make -C apps/fast-preview-lab run` launches a desktop web app whose first screen is Vanilla Biomes.
2. When a real local vanilla cache is present, the first screen lists real biome names, including `minecraft:plains` and `minecraft:windswept_hills`, not fixture names.
3. Opening `minecraft:windswept_hills` fills the whole-place card with hills, colors, geometry, and generation, and lists contributing files. Clicking a file chip shows that file’s role and excerpt and highlights the matching card section.
4. Search filters names and labels in this app.
5. When the vanilla cache is missing, Vanilla Biomes says the cache is missing, names the expected path, and points at Setup. No fixture list appears as success.
6. Setup reports missing JDK, missing game files, or EULA needed without hiding the problem. `getRuntimeStatus` does not download. Prepare runtime with download writes only the gitignored cache.
7. Setup shows cache path, store path, and `listWriteHistory` rows. A sequence gap stays visible. An unreadable store path is named.
8. The viewport is usable at about 1280×800 and down to 1024 px wide, landscape desktop.
9. Minecraft jars, vanilla dumps, and local caches stay out of git.
10. The app imports `worldgen-files`, `chunk-sampler`, and `experiment-store` and does not copy their logic.
11. There is no Isolation Demo for this app.

## Validation

Validate against real local game files when they are present; otherwise Setup and Vanilla Biomes must name what is missing. Isolated fakes are not enough to prove missing-cache behavior against the real `worldgen-files` package.

## Resolution

Resolved on 2026-12-20. Fast Preview Lab now launches with `make -C apps/fast-preview-lab run` as a desktop web app whose first screen is Vanilla Biomes.

The app imports `worldgen-files`, `chunk-sampler`, and `experiment-store`. Vanilla Biomes lists real cache names, including `minecraft:plains` and `minecraft:windswept_hills`, opens a whole-place card, filters names and labels in this app, and reads a contributing file’s role and excerpt. A missing vanilla cache is named with the expected path and points at Setup; no fixture list is shown as success. Setup reports JDK, game files, and EULA through `getRuntimeStatus` without downloading, shows cache path, store path, and `listWriteHistory` gaps, and names an unreadable store. Later screens are named in navigation and stay unfinished. There is no Isolation Demo.

Validation: `make -C apps/fast-preview-lab test` passed 13 acceptance checks against the real local vanilla cache and the real producer packages, including a missing-cache run with `WORLDGEN_FILES_VANILLA_CACHE` pointed at an empty folder. Live launch on this machine listed 68 real biomes and reported Setup `eula-needed` without hiding it.
