# minecraft-session

**Kind:** `lib` under `packages/`.

**Job:** Start a local Minecraft Session with a chosen Biome Pack and seed, then put a client player in spectator.

A **Minecraft Session** is a local Minecraft world loaded with a Biome Pack, ready for spectator flight. A **Biome Pack** is the data pack that realizes a biome. This package loads a pack folder; `packages/lib/worldgen-files` writes packs.

**Durable data:** this package owns none. World folders are runtime artifacts. Saved Experiments belong to `packages/datastore/experiment-store`. Downloaded game files live in a gitignored local cache shared with `chunk-sampler`.

Phase 03 completed the product spec. Phase 05 froze the producer contract in the customer documents and in the spec. Implementation waits until Phase 06. The spec stays `Spec Status: unresolved` until that implementation is built and validated.

- Spec: [docs/specs/20261219180913-initial-minecraft-session.md](docs/specs/20261219180913-initial-minecraft-session.md)
- Isolation Demo: [isolation-demo/README.md](isolation-demo/README.md)
- Customers: [customers/00-isolation-demo.md](customers/00-isolation-demo.md), [customers/minecraft-lab.md](customers/minecraft-lab.md)

## Interface

Phase 05 froze these public functions. Callers import this package and pass one options object. The Isolation Demo calls the same functions. Seed is a decimal string. Start requires `packFolder` and never substitutes the demo fixture.

| Operation | Input | Output |
| --- | --- | --- |
| `prepareRuntime` | `{ minecraftVersion?, cachePath?, downloadMissingGameFiles? }` | `ready` / `missing-jdk` / `missing-jars` / `eula-needed` |
| `acceptRuntimeEula` | `{ cachePath?, confirmed: true }` | EULA accepted |
| `startMinecraftSession` | `{ packFolder, seed, mode, worldSavePath?, minecraftVersion?, cachePath?, requestId? }` | session id immediately, then ports and world path |
| `openSpectator` | `{ sessionId }` | player in spectator at a useful viewpoint |
| `stopMinecraftSession` | `{ sessionId }` | stopped, world saved, or a named save failure |
| `getMinecraftSession` | `{ sessionId? }` | session snapshot; omit id to reattach |
| `getSessionLogs` | `{ sessionId, maxLines? }` | log path and latest lines |
| `captureSessionView` | `{ sessionId, outputImagePath }` | PNG of a client world, or `no-window` |
| `sessionEvents` | `{ onEvent, lastSeenSequenceNumber?, sessionId? }` | queued, starting, world-ready, spectator-ready, stopping, crashed, stopped |
| `getSessionDiagnostics` | `{ sessionId? }` | secondary timings, pid, retries |
| `cancelQueuedSession` | `{ sessionId }` | cancelled, only while still queued |

### Durability and concurrency

- One live session at a time in the first version. A new start while another session is shutting down is accepted and queued. Callers do not serialize starts.
- Background cache cleanup and log work yield to start, spectator, and stop.
- Stop waits for the world save, or reports exactly which world path was not saved.
- A crash keeps pack folder, seed, world path, and log path.
- Transient failures retry with backoff bounded by time. Permanent failures name pack, seed, world path, and session id when those exist.
- Events are at-least-once. A missed sequence number is a visible gap; recover with `getMinecraftSession`.
- A live session survives the caller process exiting. Reattach with `getMinecraftSession`.
- Default game-file cache: `~/.cache/minecraft-projects/game-files`, shared with `chunk-sampler`.

## Who calls this package

- `apps/minecraft-lab` — founder Start Session, Session Status, and Runtime Setup.
- Isolation Demo — operate launch alone, without Minecraft Lab.
- Later apps in this repository that need to start Minecraft with custom content.

This package consumes pack folders. It may read a pack written by `worldgen-files`. It does not author packs, draw Fast Preview, or save Experiments.

## Isolation Demo

Local status page plus the Minecraft window. Desktop development machine. This project is not iOS-first.

```sh
make -C packages/lib/minecraft-session demo
make -C packages/lib/minecraft-session demo-agent
```

Focus inputs: Minecraft version, cache path, pack folder, seed, client or server, world save path. The vanilla fixture pack is a labeled SAMPLE DATA fallback. A chosen pack folder is labeled REAL PACK.

The agent companion starts, inspects, and stops a session from the terminal without a browser.
