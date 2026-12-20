# Customer: experiment-store

`packages/datastore/experiment-store` consumes `packages/lib/chunk-sampler`.

## 1. Producer's initial understanding of the customer

Experiment-store is the durable authority for saved Biome Ideas, pack snapshots, seeds, Block Volume records, and notes. Both Fast Preview Lab and Minecraft Lab read that store so a pack invented in one app is the same pack the other app opens.

This customer does not own generation. It needs Block Volume records after the blocks exist, so a saved experiment can show which seeds finished, which failed, and which never arrived.

Usual production path: Fast Preview Lab calls `generateBlockVolume` or `sweepSeeds`, then saves the result through experiment-store. The store still has a customer document here because Alternative B lists the store as consuming sampler volumes, and the store may later call chunk-sampler itself when it must fill a volume record.

What this customer is expected to need from a finished generation:

- Pack folder or pack identity, seed, region, generation depth, and generation outcome.
- A Block Volume summary: block counts, height range, and generation time.
- A volume file path from `writeVolumeFile` when the store keeps the blocks as a saved file rather than only a summary.
- For a seed sweep: one record per seed, with seed id and sequence number, so a missing seed stays visible after save.
- Named failures: a failed seed is saved as failed, with pack, seed, and region named. A missing sequence number is not rewritten as success.
- `generationEvents` if the store watches generation in order to persist volume-ready or volume-failed without polling.

Chunk-sampler owns no durable experiment data. Scratch world folders used during generation are runtime artifacts, not saved experiments. The store must not treat those scratch folders as the authority.

This customer does not need the Isolation Demo Block Map, 3D drawing, or a Minecraft client. It needs records it can save and list. Durability of those saves is the store’s job: a save is kept or retried until saved. Chunk-sampler’s job toward this customer is to deliver every accepted volume or named failure so the store can persist it.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
