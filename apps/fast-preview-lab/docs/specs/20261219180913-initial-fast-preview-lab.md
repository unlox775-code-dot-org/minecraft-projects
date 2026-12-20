Spec Status: resolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: apps/fast-preview-lab

# Fast Preview Lab — split index

The combined initial product spec is resolved as an index. Implementation work orders are the numbered specs below. Sorting by filename gives build order.

1. `01-app-shell-vanilla-biomes-setup.md` — app shell, Vanilla Biomes, and Setup. Depends On: none.
2. `02-new-idea-write-explain-save.md` — New Idea write, explain, and save. Depends On: `01-app-shell-vanilla-biomes-setup.md`.
3. `03-preview-generate-3d-png.md` — Preview generate, 3D view, and PNG. Depends On: `01-app-shell-vanilla-biomes-setup.md`, `02-new-idea-write-explain-save.md`.
4. `04-seed-sweep.md` — Seed Sweep. Depends On: `01-app-shell-vanilla-biomes-setup.md`, `02-new-idea-write-explain-save.md`, `03-preview-generate-3d-png.md`.
5. `05-experiments-reopen-agent-path.md` — Experiments reopen and the agent path. Depends On: `01-app-shell-vanilla-biomes-setup.md`, `02-new-idea-write-explain-save.md`, `03-preview-generate-3d-png.md`, `04-seed-sweep.md`.
6. `06-minecraft-lab-handoff.md` — Minecraft Lab handoff, after Minecraft Lab exists. Depends On: `03-preview-generate-3d-png.md`, `04-seed-sweep.md`, `05-experiments-reopen-agent-path.md`.

Do not implement this index. Build the numbered work orders in filename order.

## Resolution

Resolved as a split index on 2026-12-20T05:02:00Z. The six numbered specs remain `Spec Status: unresolved` until each is built and validated.
