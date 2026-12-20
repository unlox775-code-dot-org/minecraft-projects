# Fast Preview Lab

Everyday workbench for learning a vanilla biome as a whole place, inventing a new biome, generating the land Minecraft would place, looking at colored blocks quickly, sweeping seeds, and saving the Experiment.

**Kind:** app under `apps/fast-preview-lab`. Apps are runnable products. This app owns screens, navigation, the AI-assisted idea loop, Fast Preview drawing, and headless PNG export.

**Durable data:** none. Saved ideas, pack snapshots, seeds, Block Volume records, and notes live in `packages/datastore/experiment-store`. Vanilla files are read through `packages/lib/worldgen-files`. Generated Block Volumes come from `packages/lib/chunk-sampler`.

**Does not do:** start the Minecraft client. A button hands the current Experiment id to `apps/minecraft-lab`.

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

- `packages/lib/worldgen-files`: `listVanillaBiomes`, `readVanillaBiome`, `writeBiomePack`, `explainBiomePack`
- `packages/lib/chunk-sampler`: `prepareRuntime`, `generateBlockVolume`, `sweepSeeds`, `generationEvents`
- `packages/datastore/experiment-store`: `saveExperiment`, `saveBlockVolume`, `getExperiment`, `listExperiments`, `watchExperiments`

App-owned operations: `previewBlockVolume`, `previewSeedSweep`, `exportPreviewPng`, `proposeBiomePack`, `handOffToMinecraftLab`.

## Launch

Planning command for the first useful version:

```sh
make -C apps/fast-preview-lab run
```

Desktop browser, landscape, about 1280×800 or larger. Implementation waits until Phase 06.

## Customer-first durability

A generate, sweep, or save is accepted and finished or failed with a named reason. Preview drawing, PNG export, and list refresh never reject founder work. Saves are shown as saved only after `experiment-store` keeps them. A missing sweep seed stays visible. The AI helper never silently replaces a saved pack.

## Specs

See `docs/specs/20261219180913-initial-fast-preview-lab.md`. The spec stays unresolved until implementation is built and validated.

## Customer

The founder is the standing human customer. See `customers/founder.md`.
