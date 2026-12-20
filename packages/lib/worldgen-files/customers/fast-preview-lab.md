# Customer: fast-preview-lab

`apps/fast-preview-lab` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab is the everyday founder workbench: learn a vanilla biome as a whole place, type a Biome Idea, write a pack, generate blocks, preview them, sweep seeds, and save the experiment. This package supplies the file-reading and pack-writing half of that loop. The app owns screens, navigation, 3D drawing, and the AI-assisted guess-and-check loop.

How this customer is expected to use worldgen-files:

- **Vanilla Biomes screen:** `listVanillaBiomes` and `readVanillaBiome` against the real vanilla cache, read-only. The founder opens plains or windswept hills and reads the whole place next to the contributing files, using `readPackFile` when a file chip is opened.
- **New Idea screen:** `writeBiomePack` with the typed idea and optional base biome, then `explainBiomePack` on the written folder. Guess notes and uninterpreted phrases are shown to the founder. If a referenced feature is missing, the write stays failed on that screen.
- After a successful write, the app asks experiment-store to save the idea and pack snapshot, and asks chunk-sampler to generate. Those later steps are not this package’s job.

Inputs this customer is expected to pass:

- targeted Minecraft version
- vanilla cache path or another pack folder
- biome name
- Biome Idea text
- optional base biome
- destination pack folder for the write

Outputs this customer needs:

- biome list for the first screen
- Vanilla Biome Card with whole-place sections and file list
- written pack files and guess notes
- pack explanation and missing references
- structured failures the New Idea screen can show without inventing a different pack

The app may have an AI helper propose idea wording or a pack guess. This package still validates references and returns guess notes. Unsupported results stay visible to the founder.

Concurrency: the founder can change biome while a previous card is loading, and can write a pack while listing biomes. This package owns overlapping calls. The app is not required to serialize.

Assumed non-goals: Fast Preview Lab does not ask this package to generate blocks, draw 3D, or start Minecraft.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
