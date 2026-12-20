Spec Status: resolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/datastore/experiment-store

# Experiment Store — split index

The combined initial spec will not be built as-is. Implementation uses the numbered work-order specs below, in filename order.

| Order | Spec | Depends On |
| --- | --- | --- |
| 1 | `01-store-library-save-get-list.md` | none; cross-product `packages/lib/worldgen-files` `01-vanilla-cache-list-read-explain-inspect.md` |
| 2 | `02-volume-and-seed-sweep-records.md` | `01-store-library-save-get-list.md`; cross-product `packages/lib/chunk-sampler` `01-runtime-cache-and-volume-format.md` |
| 3 | `03-crash-recovery-queue-watch-compaction.md` | `01-store-library-save-get-list.md`, `02-volume-and-seed-sweep-records.md` |
| 4 | `04-isolation-demo-inspector-and-demo-agent.md` | `01-store-library-save-get-list.md`, `02-volume-and-seed-sweep-records.md`, `03-crash-recovery-queue-watch-compaction.md` |

## Resolution

Split complete. The combined document is no longer an unresolved implementation work order. Each numbered spec remains `Spec Status: unresolved` until that work order is built and validated.

Source contract preserved across the numbered specs: durable experiment records, immutable pack snapshots, decimal-string seeds, volume and seed-sweep records, crash recovery, single-writer queue, watch/replay, compaction yield, and the Isolation Demo inspector with `demo-agent`.
