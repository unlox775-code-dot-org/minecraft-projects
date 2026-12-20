# Customer: isolation demo

Standing human customer for `packages/lib/minecraft-session`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the standing founder/developer customer of this package. It is documented here so the package can be operated by itself. It is not another product, package, or Phase 03 agent.

This producer understands the customer as a person at a development machine who wants to check runtime readiness, start Minecraft with a pack and seed, enter spectator, inspect logs, and stop with a saved world — without opening Minecraft Lab.

What this customer needs from `minecraft-session`:

- The same public functions Minecraft Lab will call: `prepareRuntime`, `acceptRuntimeEula`, `startMinecraftSession`, `openSpectator`, `stopMinecraftSession`, `getMinecraftSession`, `getSessionLogs`, `captureSessionView`, and `sessionEvents`.
- A package-local launch: `make -C packages/lib/minecraft-session demo` for the status page and Minecraft window, and `make -C packages/lib/minecraft-session demo-agent` for a browser-free agent loop.
- Changeable focus inputs: Minecraft version, cache path, pack folder, seed, client or server, world save path, and the session id of the live session.
- A labeled fallback vanilla fixture pack, used only until the operator points at a real pack folder. The status page must show SAMPLE DATA versus REAL PACK so sample and real data cannot be confused.
- Status page answers: given this pack folder and seed, did Minecraft start, and where is the world?
- Minecraft window answers: what does this pack and seed look like inside Minecraft?
- Runtime details answer: can a session start on this machine, and what is missing?
- Logs answer: what did the session print, and where is the full log?
- Queued start while a previous session is still saving; crash reporting with the log path; stop that saves the world or names what was not saved.
- Spectator stays a human fly-through. Session state, logs, world path, and an optional still image remain available without watching the window.

This customer does not need Experiment saving, Biome Pack authoring, or Fast Preview drawing. Those belong to other products.

The demo must call this package’s public functions. It must not reimplement launch.

## 2. Customer request

TODO: Phase 04 fills this section from the isolation-demo perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
