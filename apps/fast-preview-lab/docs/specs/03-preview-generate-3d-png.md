Depends On: 01-app-shell-vanilla-biomes-setup.md, 02-new-idea-write-explain-save.md
Cross-Product Depends On:
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
- packages/lib/chunk-sampler `01-runtime-cache-and-volume-format.md`
- packages/lib/chunk-sampler `02-generate-block-volume.md`
- packages/lib/chunk-sampler `03-sweep-queue-hold-cancel-events.md`
- packages/datastore/experiment-store `02-volume-and-seed-sweep-records.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:00Z
Product: apps/fast-preview-lab

# 03 — Preview generate, 3D view, and PNG

This run adds Fast Preview: generate one seed’s land with no Minecraft window, draw colored 3D blocks, inspect a block, export a PNG, and save one volume when an Experiment id exists. It also completes the `proposeBiomePack` land check that spec `02-` deferred.

Open in Minecraft Lab is added in `06-minecraft-lab-handoff.md`. Seed Sweep is spec `04-`.

Planning names below are planning contracts, not frozen implementation APIs. Seeds are decimal strings.

## Goal

Generate one seed’s land with no Minecraft window and show colored 3D blocks the founder can orbit, slice, and inspect. Export a PNG an agent can open without a browser.

## Lexicon used in this spec

A **Block Volume** is a 3D box of generated blocks for one pack, one seed, and one region.

**Fast Preview** is looking at a Block Volume without opening the Minecraft client. In this selected slice, the drawing lives inside this app.

## Boundaries

This spec owns Preview drawing, `generateAndPreview`, `previewBlockVolume`, `exportPreviewPng`, and single-seed `saveBlockVolume`.

Neighboring products:

- `packages/lib/worldgen-files` preflights the pack with `inspectPack` or `explainBiomePack`.
- `packages/lib/chunk-sampler` generates a Block Volume, holds it, and writes or reads a `.chunkvol` file.
- `packages/datastore/experiment-store` keeps the volume record after this app asks it to.

This app draws the volume. It does not generate blocks itself. If bulk grid access is refused, this spec must still obtain every block id without N³ per-frame library calls, or the Preview screen cannot meet the founder contract. Prefer `getBlockGrid` with `axisOrder: "x-then-z-then-y"`.

Default region when the founder names none: size 32×64×32, origin X=-16, Y=-32, Z=-16. Default Preview seed: `42`. Default generation depth: `blocks`. First-version maximum region: size at most 64×128×64; larger boxes return permanent `region-too-large`.

## Screen: Preview

**Question this screen answers:** What blocks does this pack actually generate for this seed?

**What appears:** A 3D canvas of colored blocks. A Block Inspector shows block id, X/Y/Z, and display color after a click. A volume summary shows seed, region, block counts, and generation time. A seed label names the volume on screen. An agent companion is the volume summary plus `exportPreviewPng`.

**Main controls:** Pack folder, Seed, Region, Generation depth, Generate, Surface only / Full box, Slice Y, orbit drag, zoom, Export PNG, Save volume.

Open in Minecraft Lab is not implemented in this spec. Spec `06-` adds that control.

**After the main action:** Generate queues `generateAndPreview` after `inspectPack` or `explainBiomePack` reports the pack loadable. The current volume stays on screen until the replacement is ready. The canvas fills with that seed’s land. Save volume writes a volume file with `writeVolumeFile`, then attaches it through `saveBlockVolume` only after the store keeps it. Save volume requires a saved Experiment id. Preview may save one generated seed without a prior `declareSeeds`.

**Data mode:** generated from the current pack and seed. Safe default: seed `42`, a small box around the origin, generation depth `blocks`. The header always names pack folder and seed: “generated from pack … seed …”. Fixture volumes, if used before the runtime is ready, carry a SAMPLE banner.

`colorForBlock(blockId)` is an internal drawing helper: it returns the display color for one block id. Callers of the screens do not need it as a separate product operation.

## Propose pack land check

After spec `02-` write and explain, `proposeBiomePack` also runs generate-and-preview. If generation fails, the result stops on New Idea for the founder to edit or retry. This app does not invent blocks to hide a generate failure. Visual match to the idea stays a founder or helper look at the blocks or PNG.

## Operations this spec implements

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `prepareRuntime` | Minecraft version, cache path, optional download | ask `chunk-sampler` whether generation can start; Preview passes download false or omits the flag | ready / missing JDK / missing game files / EULA needed |
| `generateAndPreview` | pack folder, seed, region, generation depth | ask `chunk-sampler` for a Block Volume, then draw it | Block Volume plus interactive 3D view and volume summary |
| `previewBlockVolume` | Block Volume, or a volume record path | draw colored 3D blocks from a bulk grid plus inspect helpers | orbitable view, block inspector, volume summary |
| `exportPreviewPng` | current Block Volume | write a static image an agent can open without a browser | PNG path plus the volume summary |
| `saveBlockVolume` | store path, experiment id, seed, volume file | write the volume file, then ask `experiment-store` to attach it | volume id, only after kept |

`generateBlockVolume` is accepted immediately and returns a request id. Completion is observed through `generationEvents` and `getGenerationRequest`. Generate and Sweep share one generation queue. A second Generate queues. The previous finished volume stays held until this app calls `releaseVolume` after it has received the replacement. A new generate does not discard a volume Preview is still drawing.

Inspect helpers this spec uses:

- `getBlockGrid(volume)` for drawing
- `readBlock(volume, x, y, z)` for the Block Inspector
- `surfaceHeight(volume, x, z)` for hover and height labels
- `summarizeBlockVolume(volume)` for the volume summary
- `writeVolumeFile` / `readVolumeFile` for `.chunkvol` `formatVersion` 1

Every finished volume carries `packFolder`, `packContentHash` when provided, `minecraftVersion`, `seed` as a decimal string, `region`, `generationDepth`, `generationTimeMs`, and block ids for every cell. A failed generate does not return an empty volume marked successful.

`exportPreviewPng` writes an image file in a caller-chosen or app export folder. The store remains the Experiment authority. A PNG write failure names the path and leaves the Block Volume available. `chunk-sampler` `writeSurfacePng` is not this app’s Preview export.

`saveBlockVolume` shows saved only after the store keeps the record. Transient failures retry with backoff bounded by time. A missing seed stays missing rather than silently omitted. Saving the same seed again with a new key keeps the previous volume and returns a named conflict.

Generation failure names pack, seed, and region. The Experiment stays saved. Setup problems name missing JDK, missing game files, or EULA needed. A generate issued while setup is incomplete is still accepted, then fails with the setup name if readiness cannot be reached inside the time budget. Callers do not serialize Generate behind Prepare.

External events this spec forwards:

- `volume-ready` / `volume-failed` / `sweep-progress` from `chunk-sampler` `generationEvents`, with sequence numbers starting at `1`
- `preview-png-written` when this app finishes `exportPreviewPng` and names the file path

A gap in event sequence numbers is shown. This app does not invent missing volumes.

## Customer-first rules for this spec

- A generate or save request is accepted and finished or failed with a named reason. Preview drawing, PNG export, and UI refreshes never reject or drop that request.
- Transient generate and save failures retry with backoff bounded by time, not by a count of one.
- Permanent failure names the Experiment, pack, seed, and region when those exist.
- This app owns its own concurrency. A second Generate queues. The founder is never told to wait until another screen finishes, then click again.
- Background work — thumbnail generation, PNG export, list refresh — yields to founder saves and generates.
- The current Preview volume stays on screen until a replacement volume is ready.

## Out of scope for this spec

- Seed Sweep filmstrip, declare, cancel, and per-seed failures (spec `04-`)
- Experiments reopen of a saved volume (spec `05-`)
- Agent CLI (spec `05-`)
- Minecraft Lab handoff (spec `06-`)
- Real block textures, underground fly-through as the main view, Distant Horizons-style far terrain

## Acceptance criteria

1. Preview is reachable from the app shell. The header names pack folder and seed.
2. With a loadable pack, seed `42`, and the default region, Generate produces a Block Volume with no Minecraft window. The founder can orbit, zoom, switch Surface only / Full box, Slice Y, and click a grass block to see id, X/Y/Z, and display color.
3. An unloadable pack is refused before generate, with every missing id named. A generation failure names pack, seed, and region. The Experiment stays saved. The previous volume stays on screen until the replacement is ready.
4. Start a second Generate while the first is still running. The second request is queued, not rejected.
5. Export PNG writes an image a file viewer can open without the app UI. The Block Volume remains available. A PNG write failure names the path.
6. Save volume, when an Experiment id exists, writes a `.chunkvol` file and shows the volume id only after `experiment-store` keeps it.
7. `proposeBiomePack` now includes generate-and-preview. A generate failure stays on New Idea. The helper never silently replaces a saved pack.
8. Fixture volumes used before the runtime is ready carry a SAMPLE banner. Generated screens never mix unlabeled sample land with real generation.
9. Seeds are passed and shown as decimal strings, including values above `Number.MAX_SAFE_INTEGER`.
10. Drawing uses a bulk grid. Orbit frames do not call `readBlock` once per cell for a 32×64×32 volume.

## Validation

When local game files are present, generate against a real or written pack. When they are absent, Setup must name what is missing, and fixture volumes may be drawn only with a SAMPLE banner. Isolated fakes are not enough to prove queue and hold behavior against the real `chunk-sampler` package.

## Resolution

Resolved on 2026-12-20. Fast Preview Lab now has a Preview screen reachable from the app shell. The header names pack folder and seed. Generate with a loadable pack, seed `42`, and the default region produces a Block Volume with no Minecraft window. The founder can orbit, zoom, switch Surface only / Full box, Slice Y, and click a block to see id, X/Y/Z, and display color. Drawing uses `getBlockGrid` with `axisOrder: "x-then-z-then-y"`. Orbit frames read the bulk grid and do not call `readBlock` once per cell.

An unloadable pack is refused before generate, with every missing id named. A generation failure names pack, seed, and region, leaves a saved Experiment saved, and keeps the previous volume on screen until a replacement is ready. A second Generate is queued. Export PNG writes an image a file viewer can open; a PNG write failure names the path and leaves the Block Volume available. Save volume writes a `.chunkvol` file and shows the volume id only after `experiment-store` keeps it. Saving the same seed again with a new key returns a named conflict. `proposeBiomePack` now runs generate-and-preview after write and explain. A generate failure stays on New Idea. The helper never silently replaces a saved pack. Fixture volumes carry a SAMPLE banner. Seeds stay decimal strings, including `9007199254740993`.

Validation: `make -C apps/fast-preview-lab test` passed 35 checks, including 9 Preview checks against the real `worldgen-files`, `chunk-sampler`, and `experiment-store` packages. Real generation used a temporary ready cache with linked jars and local EULA acceptance; the founder cache stayed `eula-needed` and Generate named that setup problem. Live Preview drew a SAMPLE fixture, inspected `minecraft:grass_block`, exported a PNG, and generated vanilla seed `42` with the SAMPLE banner hidden.
