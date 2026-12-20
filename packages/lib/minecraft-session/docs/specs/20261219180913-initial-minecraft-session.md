Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/minecraft-session

# Initial stub: minecraft-session

## Goal

Start Minecraft with a pack and seed, then enter spectator.

## Boundary

This product lives at `packages/lib/minecraft-session`. Owns no durable experiment data. World folders are runtime artifacts. Saved experiments belong to experiment-store.

## Expected interfaces

- `prepareRuntime(minecraftVersion, cachePath)` returns the same readiness result as chunk-sampler.
- `startMinecraftSession(packFolder, seed, clientOrServer, optionalWorldSavePath)` returns session id, ports, and world path.
- `openSpectator(sessionId)` puts the player in spectator.
- `stopMinecraftSession(sessionId)` stops the session.
- `sessionEvents` emits starting, world-ready, crashed, and stopped.

## Isolation Demo

Status page plus Minecraft window. Focus inputs: Minecraft version, cache path, pack folder, seed, client or server, world save path. Launch planning command: `make -C packages/lib/minecraft-session demo`.

## TODO for Phase 03

Expand this stub into a complete product spec: goals, boundaries, interface inventory, screens, Isolation Demo details, customer assumptions, validation plan, and first implementation checklist. Leave `Spec Status: unresolved`.
