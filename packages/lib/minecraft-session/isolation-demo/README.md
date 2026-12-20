# Isolation Demo: minecraft-session

This is the package-local runnable target for `packages/lib/minecraft-session`. It is a customer and factory-floor UI inside the package. It is not another product, UI package, or Phase 03 agent.

Phase 06 builds this runnable demo from the completed spec. The status page calls the package public functions.

## Launch

Desktop development machine. Status page in a desktop browser, plus the Minecraft Java client window for a client session. This demo is not an iPhone app, SwiftUI example, or Xcode target.

```sh
make -C packages/lib/minecraft-session demo
make -C packages/lib/minecraft-session demo-agent
```

`demo` opens the human status page. `demo-agent` runs the same public functions from the terminal and prints session state, world path, and log path.

## What it proves

Given a pack folder and seed, the demo shows whether Minecraft started, where the world is, and whether a client player can enter spectator.

Focus inputs: Minecraft version, cache path, pack folder, seed, client or server, world save path.

Safe default: vanilla fixture pack labeled **SAMPLE DATA**, seed `42`, client, real local runtime. Point Pack folder at a real folder to switch to **REAL PACK**.

Screens: Status page, Minecraft window, Runtime details, Logs, Events and telemetry. Full tour, data modes, and controls are in the package spec.

The demo calls `prepareRuntime`, `acceptRuntimeEula`, `startMinecraftSession`, `openSpectator`, `stopMinecraftSession`, `getMinecraftSession`, `getSessionLogs`, `captureSessionView`, `sessionEvents`, `getSessionDiagnostics`, and `cancelQueuedSession`. It does not reimplement launch.

Phase 05 accepted the Isolation Demo request: Recheck versus confirmed download, explicit EULA, Inspect, Capture PNG, Reset that keeps world folders, labeled failure simulations, and a `demo-agent` default of fixture pack, server mode, and seed `42`. The library itself never substitutes the fixture when `packFolder` is omitted; only this demo UI fills that fallback.
