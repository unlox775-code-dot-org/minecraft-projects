# Customer: minecraft-lab

`apps/minecraft-lab` consumes `packages/datastore/experiment-store`.

## 1. Producer's initial understanding of the customer

Minecraft Lab starts a client or server with a custom pack and helps the founder fly in spectator. It can open a saved Experiment. It does not invent biome ideas.

This producer understands the customer as:

- A reader of the same store Fast Preview Lab writes, so a pack invented in Fast Preview Lab is the pack Minecraft Lab opens.
- A caller of `listExperiments` and `getExperiment`. The first screen, Start Session, selects the latest saved experiment when one exists.
- A reader of pack snapshot files through `getPackSnapshotFile` or through the pack files `getExperiment` names.
- A reporter, not a guesser: if the experiment id is missing, Minecraft Lab says so and does not invent a different pack.
- An optional writer of `saveSessionPointer` and `updateNotes` after a session starts or stops. Those writes record history. They do not start or stop Minecraft.
- A watcher of `watchExperiments` so a newly saved experiment from Fast Preview Lab can appear without a private copy of the list.

Durability this customer relies on:

- `getExperiment` returns the durable pack snapshot, seeds, and notes, or a named not-found error.
- A session pointer save is kept or retried until saved.
- Reads are not rejected because the store is compacting or indexing.

This store does not own live session processes or world-folder caches. Minecraft Lab and `minecraft-session` own those. This store may keep a world path pointer after the session reports it.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
