# Isolation Demo: worldgen-files

This is the package-local runnable target for `packages/lib/worldgen-files`. It is not another product or Phase 03 agent.

## What it is

A desktop browser page that operates this package alone: list biomes from a pack folder, read one biome as a whole place, write a Biome Pack from an idea, and explain which files contribute hills, colors, placement, surface, features, and geometry.

The demo calls the same public functions production customers call. It does not reimplement pack reading or writing.

## Runtime

- Local web server plus a desktop browser
- Viewport: 1280×800 or larger, usable from 1024 px wide
- Orientation: landscape / desktop
- Project shape: this `isolation-demo/` folder inside the package

Launch planning commands:

```sh
make -C packages/lib/worldgen-files demo
make -C packages/lib/worldgen-files demo-agent
```

## Tabs

1. **Workbench** — Focus Bar, Vanilla Biomes list, Biome Card, Files strip, Idea Bench, Pack Result, File Role panel. Answers: given this version, folder, and biome, what is this place, and which pack files did the idea write?
2. **Diagnostics** — event feed, telemetry, last failure. Answers: what did the package just do?

## Data mode

- Safe default: `REAL READ-ONLY` against the local vanilla cache
- Writes default to `SANDBOX WRITE`
- `REAL WRITE` only when the operator points the destination at a real folder
- `SAMPLE` only as a labeled fallback if the vanilla cache is missing and the operator opts in

The banner always says REAL, SAMPLE, or SANDBOX in words.

## Focus inputs

Minecraft version, pack folder, biome name, biome idea, base biome. Vanilla cache and sandbox folder are fallbacks. The operator can point at a real pack.

## Agent path

`demo-agent` calls the same public functions, including `inspectPack`, without the page. Pack files, biome cards, and inspection JSON are the inspectable output. No PNG is required.

Phase 06 builds the runnable demo from `docs/specs/20261219180913-initial-worldgen-files.md`.
