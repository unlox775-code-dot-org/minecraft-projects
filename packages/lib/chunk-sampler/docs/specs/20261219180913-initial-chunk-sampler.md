Spec Status: resolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/chunk-sampler

# Chunk Sampler — split index

The combined initial product spec was split before implementation. It is not an implementation work order. Build the numbered specs below, in filename order.

| Order | Spec | Depends On |
| --- | --- | --- |
| 1 | `01-runtime-cache-and-volume-format.md` | none; cross-product `packages/lib/worldgen-files` `01-vanilla-cache-list-read-explain-inspect.md` |
| 2 | `02-generate-block-volume.md` | `01-runtime-cache-and-volume-format.md`; `packages/lib/worldgen-files` `01-vanilla-cache-list-read-explain-inspect.md` |
| 3 | `03-sweep-queue-hold-cancel-events.md` | `01-runtime-cache-and-volume-format.md`, `02-generate-block-volume.md` |
| 4 | `04-isolation-demo-and-demo-agent.md` | `01-runtime-cache-and-volume-format.md`, `02-generate-block-volume.md`, `03-sweep-queue-hold-cancel-events.md` |
| 5 | `05-soak-and-owned-checks.md` | `01-runtime-cache-and-volume-format.md`, `02-generate-block-volume.md`, `03-sweep-queue-hold-cancel-events.md`, `04-isolation-demo-and-demo-agent.md` |

Each numbered spec is `Spec Status: unresolved` and `Spec Type: work-order` until that work order is built and validated.

This package does not own Minecraft client start or spectator. Those checks stay with `packages/lib/minecraft-session` and `apps/minecraft-lab`. Spec `05-` records that boundary and keeps the soak plus the generator-output proof this package owns.

Customer contracts remain in `customers/*.md`. The package README still describes the public surface; implementation runs update that README as the numbered specs require.

## Resolution

Resolved as a planning index on 2026-12-20. The original combined document was replaced by the five numbered work-order specs listed above. Implementation of those work orders has not started in this resplit.
