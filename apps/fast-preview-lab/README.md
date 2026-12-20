# Fast Preview Lab

Everyday workbench for learning a vanilla biome as a whole place, inventing a new biome, generating the land Minecraft would place, looking at colored blocks quickly, sweeping seeds, and saving the Experiment.

**Kind:** app under `apps/fast-preview-lab`. Apps are runnable products. This app owns screens, navigation, the AI-assisted idea loop, Fast Preview drawing, and headless PNG export.

**Durable data:** none. Saved ideas, pack snapshots, seeds, Block Volume records, and notes live in `packages/datastore/experiment-store`. Vanilla files are read through `packages/lib/worldgen-files`. Generated Block Volumes come from `packages/lib/chunk-sampler`.

**Minecraft truth check:** a button hands the current saved Experiment id, and optional seed, to `apps/minecraft-lab`. Minecraft Lab starts the client.

**Isolation Demo:** apps do not get one. Package Isolation Demos remain the way to operate files, generation, sessions, and the store alone.

## First screen

Vanilla Biomes, listing real biome names from the local vanilla cache or chosen pack folder.

## Screens

1. **Vanilla Biomes** — real read-only whole-place card and contributing files. Built in spec `01`.
2. **New Idea** — generated pack guess, explain-this-file notes, save Experiment. Built in spec `02`.
3. **Preview** — generated 3D colored blocks for one pack and seed. Built in spec `03`.
4. **Seed Sweep** — generated volumes for many seeds, with gaps visible. Built in spec `04`.
5. **Experiments** — real store list; reopen a saved idea. Built in spec `05`.
6. **Setup / diagnostics** — JDK, game files, EULA, logs, timings. Built in spec `01`.

## Packages this app calls

- `packages/lib/worldgen-files`: `listVanillaBiomes`, `readVanillaBiome`, `readPackFile`, `writeBiomePack`, `explainBiomePack`, `inspectPack`
- `packages/lib/chunk-sampler`: `prepareRuntime`, `generateBlockVolume`, `sweepSeeds`, `generationEvents`, inspect helpers, `writeVolumeFile`, `readVolumeFile`, cancel, hold, and release
- `packages/datastore/experiment-store`: `saveExperiment`, `declareSeeds`, `saveBlockVolume`, `saveSeedFailure`, `updateNotes`, `getExperiment`, `listExperiments`, `getPackSnapshotFile`, `getBlockVolume`, `listWriteHistory`, `watchExperiments`

App-owned operations: `previewBlockVolume`, `previewSeedSweep`, `exportPreviewPng`, `proposeBiomePack`, `generateAndPreview`, `cancelSweep`, `reopenExperiment`, `handOffToMinecraftLab`.

Seeds are decimal strings. Default Preview seed is `42`. Default region is 32×64×32 around the origin.

## Launch

```sh
make -C apps/fast-preview-lab run
make -C apps/fast-preview-lab test
make -C apps/fast-preview-lab agent ARGS="preview --pack <folder> --seed 42 --png <path>"
```

`make -C apps/fast-preview-lab run` serves a desktop web app on `http://127.0.0.1:4173`. The first screen is Vanilla Biomes. Setup / diagnostics is the secondary screen. Desktop browser, landscape, about 1280×800 or larger, usable down to 1024 px wide.

`make -C apps/fast-preview-lab agent` is the browser-free path over the same operations the screens use. It prints cards, pack files, volume summaries, seed tables, Experiment records, PNG paths, handed Experiment ids, and named failures. Seeds stay decimal strings.

```sh
make -C apps/fast-preview-lab agent ARGS="handoff --id <experimentId> --seed 42"
```

## Experiments and reopen

The Experiments screen lists saved ideas from `experiment-store`: idea text, save time, and a seed-status summary such as “6 of 8 seeds finished.” Filter is an idea-text substring. An empty store is an empty list. An unreadable store path is a named failure.

Opening a row shows the Biome Idea, pack snapshot files, notes, Seed Table, and any session-history pointers Minecraft Lab already wrote. This app does not write those pointers.

Reopen loads the store snapshot path into New Idea, Preview, and Seed Sweep. Preview draws the stored volume with `getBlockVolume` and `readVolumeFile` and does not regenerate. Generate still regenerates when clicked. Reopen needs no JDK. Notes update through `updateNotes` and leave the idea and pack snapshot unchanged. A changed idea is saved as a new Experiment.

`watchExperiments` stays subscribed for the life of the app process, keeps the last seen sequence number, and reconnects with that number. Events carry sequence numbers. Delivery is at least once. The idempotent key is sequence number plus experiment id, and seed or volume id or pointer id when present. A sequence gap is shown. Missing records are not invented. After reconnect or process start, recovery is `listExperiments`, plus `getExperiment` for the open id, plus event replay from `lastSeenSequenceNumber`.

A labeled sample store is a separate path. Sample Experiments never mix into the founder list.

## Minecraft Lab handoff

Open in Minecraft Lab appears on Preview, Seed Sweep, and Experiments. The control requires a saved Experiment id. `handOffToMinecraftLab` calls `getExperiment` to confirm the id is durable, then opens Minecraft Lab with `experimentId=<id>` and optional decimal-string `seed`. Minecraft Lab reads the same store. Pack files, idea text, and volume bytes stay in the store.

An unsaved working pack is refused with a named “no saved Experiment yet” result. A missing id is named. This app does not invent a pack or a seed, does not copy pack files into Minecraft Lab, and does not call `startMinecraftSession`. If Minecraft Lab cannot be started, the failure is named and the pack and seed stay on this app’s screen. `handoff-requested` is emitted with the Experiment id.

## Founder contract

Phase 05 filled `customers/founder.md` section 3. Phase 04 assigned no founder-request agent, so that response uses the founder vision, the producer understanding, and this spec as the customer request. Accepted first-version work is the six-screen loop, durable store saves, PNG export, agent path, and Experiment-id handoff. Textures, underground fly-through, Distant Horizons-style terrain, and Minecraft launch stay later or belong to Minecraft Lab.

## Customer-first durability

A generate, sweep, save, or handoff is accepted and finished or failed with a named reason. Preview drawing, PNG export, and list refresh never reject founder work. Saves are shown as saved only after `experiment-store` keeps them. A missing sweep seed stays visible. Background work never drops a handoff request. The AI helper never silently replaces a saved pack.

## Specs

See `docs/specs/20261219180913-initial-fast-preview-lab.md`. Spec `01-app-shell-vanilla-biomes-setup.md` built the shell. Spec `02-new-idea-write-explain-save.md` built New Idea write, explain, and save. Spec `03-preview-generate-3d-png.md` built Preview generate, 3D view, PNG export, single-seed volume save, and the `proposeBiomePack` land check. Spec `04-seed-sweep.md` built Seed Sweep, cancel, declare/save of finished and failed seeds, and seed-sweep PNG export. Spec `05-experiments-reopen-agent-path.md` built Experiments, reopen, notes, store watch, and the agent path. Spec `06-minecraft-lab-handoff.md` built Open in Minecraft Lab: confirm a saved Experiment id, then hand that id and optional seed to Minecraft Lab.

## Customer

The founder is the standing human customer. See `customers/founder.md`.
