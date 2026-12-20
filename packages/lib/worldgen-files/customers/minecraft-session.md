# Customer: minecraft-session

`packages/lib/minecraft-session` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

minecraft-session starts a local Minecraft client or dedicated server with a chosen pack and seed, then can put the player in spectator. It needs a pack folder Minecraft can load. This package writes and explains that pack. minecraft-session does not author biome ideas.

How this customer is expected to use worldgen-files:

- receive a pack folder path from Minecraft Lab or from its own Isolation Demo;
- optionally call `explainBiomePack` before `startMinecraftSession`, so a missing feature or biome is reported with the pack and biome named;
- load the pack from disk as ordinary Minecraft content. This package does not start the game.

Inputs this customer is expected to care about:

- `minecraftVersion` matching the session runtime
- `packFolder`
- `biomeName` of the custom or vanilla biome the session is meant to show

Outputs this customer needs:

- a loadable data pack on disk
- `loadable` and `missingReferences` from `explainBiomePack`
- failures that name pack folder and biome, so a session start can stop before launch

This customer may start sessions while other callers read the same pack folder. Reads must be safe to run concurrently. This package must not delete or rewrite a pack folder that a live session is using unless the caller asked `writeBiomePack` to write that same destination.

Assumed non-goals: minecraft-session does not need the Isolation Demo UI, does not generate packs, and does not save experiments.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
