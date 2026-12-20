# Isolation Demo: chunk-sampler

This is the package-local runnable target for `packages/lib/chunk-sampler`. It is not another product or Phase 03 agent.

## What it proves

Given a pack folder, seed, and region, `generateBlockVolume` returns a Block Volume of the blocks Minecraft would place, with no client window. `sweepSeeds` keeps every seed visible.

## Runtime

- Local web page served from this package
- Desktop browser, about 1280×800 or wider, landscape
- Not an iPhone, SwiftUI, or Xcode target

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

1. **Generate** — pack, seed, and region in; Block Map and volume summary out.
2. **Seed Sweep** — seed list in; one row per seed with sequence numbers out.
3. **Runtime** — real JDK, game files, and EULA readiness.
4. **Details** — secondary timings, retries, request ids, and logs.

Safe default: fixture pack, seed `42`, small origin region, generation depth `blocks`. Fixture packs show a **SAMPLE DATA** banner. A real pack folder shows **REAL PACK**. Sandbox file export shows **SANDBOX WRITE**.

Focus inputs: Minecraft version, cache path, pack folder, seed, seed list, region, generation depth.

Phase 06 builds the runnable demo from `docs/specs/20261219180913-initial-chunk-sampler.md`.
