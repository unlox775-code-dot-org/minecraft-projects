Spec Status: resolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/worldgen-files

# worldgen-files — split index

The combined initial product spec was split before implementation. It is not an implementation work order.

Build the numbered specs in filename order:

1. `01-vanilla-cache-list-read-explain-inspect.md` — Depends On: none
2. `02-write-biome-pack.md` — Depends On: 01-vanilla-cache-list-read-explain-inspect.md
3. `03-isolation-demo-concurrency-write-recovery.md` — Depends On: 01-vanilla-cache-list-read-explain-inspect.md, 02-write-biome-pack.md

The vanilla cache extract is a local gitignored read of already-extracted game data. This package does not download or redistribute Minecraft jars or vanilla dumps, so the cache extract did not need its own numbered spec. Cache status, generation source, list, read, explain, `inspectPack`, and fixtures live in `01-`. The hill-idea writer is large enough for `02-`. Isolation Demo, `demo-agent`, concurrency, and write-recovery proofs live in `03-`.

This package consumes no other package in the selected slice.

## Resolution

Resolved as a split index on 2026-12-20T05:02:04Z. Implementation remains in the numbered work-order specs listed above. Those specs stay `Spec Status: unresolved` until Phase 06 builds and validates them.
