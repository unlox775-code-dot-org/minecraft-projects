# Sub-Agent Plan

This file is the project phase plan for the AI Product Slice Harness.

Current phase: Phase 01 complete. Alternative B selected on 2026-12-19. Phase 02 scaffold is next.

## Selected Products

Alternative B, selected 2026-12-19. Two apps, three lib packages, one datastore package — six Phase 03 agents.

- `packages/lib/worldgen-files`
- `packages/lib/chunk-sampler`
- `packages/lib/minecraft-session`
- `packages/datastore/experiment-store`
- `apps/fast-preview-lab`
- `apps/minecraft-lab`

A and C were rejected and remain in `docs/SLICE-UP-plan.md` for reference.

## Customer Relationships

TBD after Phase 02.

## Commands

After Phase 02 generates phase scripts:

```sh
make watch
HARNESS_COMMIT_DIRTY=1 make phase-2-5
PHASE_CONFIRMED=1 make phase-6
make phase-7-dry-run
make phase-7
```

See `docs/AI-PRODUCT-SLICE-HARNESS.md` for the full process.
