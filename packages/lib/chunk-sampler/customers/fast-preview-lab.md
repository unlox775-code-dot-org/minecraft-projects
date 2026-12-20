# Customer: fast-preview-lab

`apps/fast-preview-lab` consumes `packages/lib/chunk-sampler`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab is the everyday workbench: invent a biome, generate blocks, look at them quickly, sweep seeds, and save the experiment. It is the main production customer of chunk-sampler.

This customer does not generate terrain itself. After `worldgen-files` has written a Biome Pack, Fast Preview Lab calls chunk-sampler to turn that pack, a seed, and a region into a Block Volume. The app then draws those blocks. Drawing lives in the app in this slice. Saving lives in experiment-store.

What this customer is expected to need:

- `prepareRuntime` so the Preview and Seed Sweep screens can say whether generation can start, or name the missing JDK, game files, or EULA.
- `generateBlockVolume(packFolder, seed, region, generationDepth)` returning a Block Volume with block ids, seed, region, and generation time. The Preview screen draws that volume. The app needs `readBlock` and `summarizeBlockVolume` to inspect cells and show counts.
- `sweepSeeds(packFolder, seedList, region)` returning one result per seed, with seed ids and sequence numbers, so the Seed Sweep screen can show finished, failed, and missing seeds.
- `generationEvents` so the screens can update while a volume is queued, running, ready, or failed.
- `writeVolumeFile` so the app can hand a durable file path to experiment-store after generation.
- Named failures: a failed generate leaves the experiment saved and tells the app the pack, seed, and region. The app must not invent blocks.
- Queueing and backpressure owned by chunk-sampler. Fast Preview Lab should be able to ask for another seed while a previous volume is still finishing.

This customer assumes generation uses Minecraft’s own generator and opens no client window. First generation depth is `blocks`. Colored-block preview is enough for the first version. Real textures come later and stay outside this package.

The app is also the usual composer for the store: it generates here, then saves through experiment-store. Chunk-sampler does not write the store.

`apps/minecraft-lab` is a different customer of the experiment store and of minecraft-session. Fast Preview Lab hands an experiment id to Minecraft Lab. It does not need chunk-sampler to start the game.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
