# Customer: experiment-store

`packages/datastore/experiment-store` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

experiment-store is the durable authority for saved Biome Ideas, pack snapshots, seeds, Block Volume records, and notes. It copies pack files that this package wrote. It does not invent pack files and does not become a second worldgen reader for founder-facing biome cards, unless a later customer request asks for that.

How this customer is expected to use worldgen-files:

- receive a pack folder after Fast Preview Lab called `writeBiomePack`;
- snapshot those files into the store;
- optionally call `explainBiomePack` while saving, so the stored snapshot can record whether the pack was loadable and which files had which roles;
- optionally call `readPackFile` to copy or display one snapshot file by relative path.

Inputs this customer is expected to care about:

- `packFolder` of the pack to snapshot
- `minecraftVersion`
- `biomeName` of the biome the experiment is about
- relative file paths inside that pack

Outputs this customer needs:

- the list of pack files and their roles
- file contents for snapshot copy
- `loadable` and `missingReferences`
- failures that name the pack folder so a save can stop without storing a silent partial pack

Durability boundary: this package writes the caller’s pack folder and then returns. The store is responsible for keeping the snapshot until it is saved. This package does not keep the experiment list. If the store copies files, it should copy from a completed write result, not from a folder still marked `write-incomplete`.

The store may read pack explanations while apps save experiments. Concurrent reads are required. The store’s Isolation Demo may inspect snapshots; that demo is a customer of the store, not of this package’s UI.

Assumed non-goals: experiment-store does not call `writeBiomePack` as its primary job. Apps call write, then ask the store to save.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
