# Fast Preview Lab

Everyday workbench for learning a vanilla biome as a whole place, inventing a new biome, generating the land Minecraft would place, looking at colored blocks quickly, sweeping seeds, and saving the Experiment.

**Kind:** app under `apps/fast-preview-lab`. Apps are runnable products. This app owns screens, navigation, the AI-assisted idea loop, Fast Preview drawing, and headless PNG export.

**Durable data:** none. Saved ideas, pack snapshots, seeds, Block Volume records, and notes live in `packages/datastore/experiment-store`. Vanilla files are read through `packages/lib/worldgen-files`. Generated Block Volumes come from `packages/lib/chunk-sampler`.

**Minecraft truth check:** a button hands the current saved Experiment id, and optional seed, to `apps/minecraft-lab`. Minecraft Lab starts the client.

**Isolation Demo:** apps do not get one. Package Isolation Demos remain the way to operate files, generation, sessions, and the store alone.

## First screen

Vanilla Biomes, listing real biome names from the local vanilla cache or chosen pack folder.

## Screens

1. **Vanilla Biomes** — real read-only whole-place card and contributing files.
2. **New Idea** — generated pack guess, explain-this-file notes, save Experiment.
3. **Preview** — generated 3D colored blocks for one pack and seed.
4. **Seed Sweep** — generated volumes for many seeds, with gaps visible.
5. **Experiments** — real store list; reopen a saved idea.
6. **Setup / diagnostics** — JDK, game files, EULA, logs, timings.

## Packages this app calls

- `packages/lib/worldgen-files`: `listVanillaBiomes`, `readVanillaBiome`, `readPackFile`, `writeBiomePack`, `explainBiomePack`
- `packages/lib/chunk-sampler`: `prepareRuntime`, `generateBlockVolume`, `sweepSeeds`, `generationEvents`, inspect helpers, `writeVolumeFile`, `readVolumeFile`, cancel, hold, and release
- `packages/datastore/experiment-store`: `saveExperiment`, `declareSeeds`, `saveBlockVolume`, `saveSeedFailure`, `updateNotes`, `getExperiment`, `listExperiments`, `getPackSnapshotFile`, `getBlockVolume`, `listWriteHistory`, `watchExperiments`

App-owned operations: `previewBlockVolume`, `previewSeedSweep`, `exportPreviewPng`, `proposeBiomePack`, `generateAndPreview`, `cancelSweep`, `handOffToMinecraftLab`.

Seeds are decimal strings. Default Preview seed is `42`. Default region is 32×64×32 around the origin.

## Launch

Planning commands for the first useful version:

```sh
make -C apps/fast-preview-lab run
make -C apps/fast-preview-lab agent
```

Desktop browser, landscape, about 1280×800 or larger. The agent command runs the same operations with no browser and can write a PNG. Implementation waits until Phase 06.

## Founder contract

Phase 05 filled `customers/founder.md` section 3. Phase 04 assigned no founder-request agent, so that response uses the founder vision, the producer understanding, and this spec as the customer request. Accepted first-version work is the six-screen loop, durable store saves, PNG export, agent path, and Experiment-id handoff. Textures, underground fly-through, Distant Horizons-style terrain, and Minecraft launch stay later or belong to Minecraft Lab.

## Customer-first durability

A generate, sweep, or save is accepted and finished or failed with a named reason. Preview drawing, PNG export, and list refresh never reject founder work. Saves are shown as saved only after `experiment-store` keeps them. A missing sweep seed stays visible. The AI helper never silently replaces a saved pack.

## Specs

See `docs/specs/20261219180913-initial-fast-preview-lab.md`. The spec stays unresolved until implementation is built and validated.

## Customer

The founder is the standing human customer. See `customers/founder.md`.
