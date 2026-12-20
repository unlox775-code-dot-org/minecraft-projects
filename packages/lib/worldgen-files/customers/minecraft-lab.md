# Customer: minecraft-lab

`apps/minecraft-lab` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

Minecraft Lab starts a client or server with a custom pack and helps the founder fly in spectator. It does not author biome ideas. It needs a pack folder: either a saved experiment’s pack snapshot from experiment-store, or a folder the founder points at. This package can explain that folder so the lab can refuse an unloadable pack before launch.

How this customer is expected to use worldgen-files:

- on **Start Session**, take the pack folder from the selected experiment or from a folder picker;
- optionally call `listVanillaBiomes` or `explainBiomePack` to show which biome the pack contains and whether it is loadable;
- pass the same pack folder to minecraft-session to start the game.

Inputs this customer is expected to pass:

- Minecraft version matching the runtime
- pack folder
- biome name when explaining a custom pack

Outputs this customer needs:

- loadable true or false
- missing references named
- biome names in the pack when the founder needs to confirm the content
- failures that name the pack folder, so Minecraft Lab can say the pack is missing instead of inventing a different pack

If Minecraft Lab cannot find the experiment pack, that is the store’s or the lab’s report. This package only explains a folder it is given.

Assumed non-goals: Minecraft Lab does not call `writeBiomePack` on the main path, does not need the Vanilla Biome Card as its first screen, and does not use this package to launch the client.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
