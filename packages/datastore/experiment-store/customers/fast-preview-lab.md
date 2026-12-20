# Customer: fast-preview-lab

`apps/fast-preview-lab` consumes `packages/datastore/experiment-store`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab is the everyday workbench. It invents a Biome Idea, writes a pack through `worldgen-files`, generates and previews blocks, sweeps seeds, and saves the Experiment. This store is the durable list that workbench reopens.

This producer understands the customer as:

- The main writer of experiments, pack snapshots, seed lists, volume records, seed failures, and preview notes.
- A reader of `listExperiments` and `getExperiment` for the Experiments screen, and of `getBlockVolume` when reopening a saved seed.
- A watcher of `watchExperiments` so the saved list can update when a write becomes durable.
- A caller that may overlap saves while a sweep is still finishing. This store serializes those writes. Fast Preview Lab does not have to.
- A customer that hands an experiment id to Minecraft Lab. The pack snapshot Minecraft Lab opens must be the snapshot this store kept.

Expected save loop:

1. `saveExperiment(storePath, idea, packSnapshotFolder, notes, idempotencyKey)` after a pack exists.
2. `declareSeeds` when a sweep asks for a seed list.
3. `saveBlockVolume` for each finished seed, or `saveSeedFailure` naming pack, seed, and region.
4. `updateNotes` when the founder records which seed looked right.
5. `listExperiments` / `getExperiment` to reopen the same idea later.

Durability this customer relies on:

- An accepted save is kept or retried until saved. Fast Preview Lab must not "retry once then move on."
- A missing seed stays visible as missing.
- Permanent failure names the experiment id and the record that failed.
- Background store work never rejects a save or drops a volume record.

This store does not draw the 3D preview, generate the Block Volume, or author the pack. Fast Preview Lab already has those files when it saves.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
