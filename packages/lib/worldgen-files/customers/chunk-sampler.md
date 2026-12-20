# Customer: chunk-sampler

`packages/lib/chunk-sampler` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

chunk-sampler generates a Block Volume or a seed sweep from a pack, with no client window. It needs a pack folder that Minecraft’s own generator can load. This package is the author and explainer of that pack. chunk-sampler does not invent biome files.

How this customer is expected to use worldgen-files:

- receive a pack folder path that this package wrote, or a vanilla/custom pack folder the founder chose;
- optionally call `explainBiomePack(minecraftVersion, biomeName, packFolder)` before generation, so an unloadable pack fails with a named missing id instead of a later generator crash;
- optionally call `listVanillaBiomes` if it needs to confirm the pack contains biomes;
- read pack files from disk while Minecraft generates. This package does not stream blocks.

Inputs this customer is expected to care about:

- `minecraftVersion` matching the runtime it will generate with
- `packFolder` on disk
- `biomeName` when explaining a custom biome

Outputs this customer needs:

- a stable on-disk data pack layout: `pack.mcmeta` plus `data/<namespace>/worldgen/...`
- `PackExplanation.loadable` and `missingReferences`
- failure objects that name the pack folder

This customer owns no pack-authoring. It owns no durable volumes; those go to the caller or to experiment-store. Concurrent generation jobs may explain the same pack folder at the same time. This package must allow concurrent reads and must not require chunk-sampler to serialize with pack writes beyond waiting for a complete folder.

Assumed non-goals for this customer: it does not call `writeBiomePack`, does not need the Vanilla Biome Card for generation, and does not launch the Isolation Demo.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
