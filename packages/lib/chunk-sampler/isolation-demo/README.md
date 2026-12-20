# Isolation Demo: chunk-sampler

This is the package-local runnable target for `packages/lib/chunk-sampler`. It is not another product or Phase 03 agent.

Phase 05 accepted this demo as the standing factory-floor customer. Phase 06 builds the runnable page from `docs/specs/20261219180913-initial-chunk-sampler.md`.

## What it proves

Given a pack folder, seed, and region, `generateBlockVolume` returns a Block Volume of the blocks Minecraft would place, with no client window. `sweepSeeds` keeps every seed visible. The same operations run on the agent path with no browser.

## Runtime

- Local web page served from this package
- Desktop browser, about 1280×800 or wider, landscape
- Not an iPhone, SwiftUI, or Xcode target
- Calls the same public library operations production customers call

## Launch

```sh
make -C packages/lib/chunk-sampler demo
```

Agent path, same operations, no browser:

```sh
make -C packages/lib/chunk-sampler demo-agent ARGS="prepare --version <ver> --cache <path>"
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
make -C packages/lib/chunk-sampler demo-agent ARGS="sweep --pack <folder> --seeds 42,43,44 --region default --out <folder>"
```

## Screens

1. **Generate** — pack, seed, and region in; Block Map and volume summary out. Load volume file reopens a `.chunkvol`.
2. **Seed Sweep** — seed list in; one row per seed with sequence numbers out.
3. **Runtime** — real JDK, game files, and EULA readiness. Check runtime does not download unless asked.
4. **Details** — secondary timings, retries, request ids, logs, sandbox export, and labeled SIMULATION failures.

Safe default: fixture pack at `fixtures/packs/sample-hills/`, seed `42`, origin region `32×64×32` at `X=-16, Y=-32, Z=-16`, generation depth `blocks`. Fixture packs show a **SAMPLE DATA** banner. A real pack folder shows **REAL PACK**. Sandbox file export shows **SANDBOX WRITE**. Failure simulations show **SIMULATION**.

Focus inputs: Minecraft version, cache path, pack folder, seed, seed list, region, generation depth.

Reset restores those defaults and clears the session view. It leaves the game-file cache, EULA marker, and real pack folders on disk untouched.

Customer request and producer response: `customers/00-isolation-demo.md`.
