# Sub-Agent Plan

This file is the project phase plan for the AI Product Slice Harness.

Current phase: Phase 02 scaffold complete. Review the scaffold, then run planning.

## Selected Products

Alternative B, selected 2026-12-19. Two apps, three lib packages, one datastore package — six Phase 03 agents.

- `packages/lib/worldgen-files`
- `packages/lib/chunk-sampler`
- `packages/lib/minecraft-session`
- `packages/datastore/experiment-store`
- `apps/fast-preview-lab`
- `apps/minecraft-lab`

A and C were rejected and remain in `docs/SLICE-UP-plan.md` for reference.

Phase 07 runs `apps/minecraft-lab` last. Phase 06 implementation order is producers first: worldgen-files, chunk-sampler, minecraft-session, experiment-store, fast-preview-lab, minecraft-lab.

## Customer Relationships

- `packages/lib/chunk-sampler` uses `packages/lib/worldgen-files`
- `packages/lib/minecraft-session` uses `packages/lib/worldgen-files`
- `packages/datastore/experiment-store` uses `packages/lib/worldgen-files`
- `apps/fast-preview-lab` uses `packages/lib/worldgen-files`
- `apps/minecraft-lab` uses `packages/lib/worldgen-files`
- `packages/datastore/experiment-store` uses `packages/lib/chunk-sampler`
- `apps/fast-preview-lab` uses `packages/lib/chunk-sampler`
- `apps/minecraft-lab` uses `packages/lib/minecraft-session`
- `apps/fast-preview-lab` uses `packages/datastore/experiment-store`
- `apps/minecraft-lab` uses `packages/datastore/experiment-store`

Each package also has a standing isolation-demo customer at `customers/00-isolation-demo.md`.

## Commands

```sh
make watch
HARNESS_COMMIT_DIRTY=1 make phase-2-5
PHASE_CONFIRMED=1 make phase-6
make phase-7-dry-run
make phase-7
```

See `docs/AI-PRODUCT-SLICE-HARNESS.md` for the full process.
