# Customer: minecraft-lab

`apps/minecraft-lab` consumes `packages/lib/minecraft-session`.

## 1. Producer's initial understanding of the customer

Minecraft Lab is the founder-facing app whose job is to start a client or server with a custom pack and fly in spectator. It owns the screens Start Session, Session Status, and Runtime Setup. It does not author biome ideas. Durable Experiments live in `packages/datastore/experiment-store`.

This producer understands Minecraft Lab as a library caller:

- Runtime Setup calls `prepareRuntime` and `acceptRuntimeEula`, then shows ready, missing JDK, missing game files, or EULA needed.
- Start Session passes a pack folder, seed, client or server, and an optional world save path into `startMinecraftSession`. The pack folder is either a folder the founder chose or the pack snapshot of a saved Experiment that Minecraft Lab already read from the store. This package never looks up an Experiment id.
- Session Status reads `getMinecraftSession`, `getSessionLogs`, and `sessionEvents`; it calls `openSpectator` after a client world is ready, and `stopMinecraftSession` to save and end the session.
- The first useful handoff from Fast Preview Lab is an Experiment id into Minecraft Lab. Minecraft Lab then calls this package with that Experiment’s pack and seed.

What Minecraft Lab should be able to rely on:

- A start is accepted and queued if another session is still shutting down. Minecraft Lab does not serialize launches.
- `world-ready` includes session id, world path, and ports.
- A crash event includes the log path and keeps pack folder and seed so the founder can start again.
- Stop waits for the world save or reports exactly which world path was not saved.
- Client sessions can enter spectator. Server sessions return world path and ports and open no game window.
- Event sequence numbers make a missed update visible; Minecraft Lab can recover with `getMinecraftSession`.

Minecraft Lab may also call `chunk-sampler` to pre-generate a world. That is Minecraft Lab’s composition. This package’s main path is loading the pack and starting Minecraft.

Fast Preview Lab is not a direct customer of this package in the selected slice. It deep-links into Minecraft Lab.

## 2. Customer request

TODO: Phase 04 fills this section from the consuming product's perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
