Depends On: 01-app-shell-vanilla-biomes-setup.md, 02-new-idea-write-explain-save.md, 03-preview-generate-3d-png.md
Cross-Product Depends On:
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
- packages/lib/chunk-sampler `03-sweep-queue-hold-cancel-events.md`
- packages/datastore/experiment-store `02-volume-and-seed-sweep-records.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:00Z
Product: apps/fast-preview-lab

# 04 — Seed Sweep

This run adds Seed Sweep: generate the same pack on many seeds, keep every seed visible, flip through the results, cancel remaining queued seeds, and save finished or failed seeds when an Experiment id exists.

Open in Minecraft Lab on the selected seed is added in `06-minecraft-lab-handoff.md`. Reopening a saved sweep from Experiments is spec `05-`.

Planning names below are planning contracts, not frozen implementation APIs. Seeds are decimal strings.

## Goal

Sweep many seeds, keep every seed visible, and let the founder flip through the results.

## Lexicon used in this spec

A **Seed Sweep** is the same pack generated on many seeds.

A **Block Volume** is a 3D box of generated blocks for one pack, one seed, and one region.

## Boundaries

This spec owns the Seed Sweep screen, `sweepSeeds`, `previewSeedSweep`, app-owned `cancelSweep`, `declareSeeds`, per-seed `saveBlockVolume`, and `saveSeedFailure`.

Neighboring products:

- `packages/lib/worldgen-files` preflights the pack once with `inspectPack` or `explainBiomePack` and reuses that result while the pack folder is unchanged.
- `packages/lib/chunk-sampler` owns per-seed sequencing, the shared generate/sweep queue, hold, cancel, and events. This app does not assemble a sweep from eight independent `generateBlockVolume` calls.
- `packages/datastore/experiment-store` records declared seeds, finished volumes, and failed seeds.

Default sweep: eight sequential seeds starting at the current Preview seed, same region and depth as Preview.

## Screen: Seed Sweep

**Question this screen answers:** How does this same idea look on these other seeds?

**What appears:** A filmstrip or grid of seed thumbnails, the current seed’s 3D view, and a seed table with queued, running, finished, or failed. A missing seed stays visible as a gap in the sequence.

**Main controls:** Seed list, Region, Sweep, Cancel, Previous seed, Next seed, a thumbnail, Save finished volumes.

Open in Minecraft Lab on the selected seed is not implemented in this spec. Spec `06-` adds that control.

**After the main action:** Sweep calls `sweepSeeds` after the pack preflight. If an Experiment is already saved, this app also calls `declareSeeds`, then saves finished seeds with `saveBlockVolume` and failed seeds with `saveSeedFailure`. If the pack is still unsaved, the seed table still keeps every row visible; after Save, the same list is declared and finished or failed seeds are stored. Clicking a finished seed redraws Preview for that volume. Cancel stops remaining queued seeds, leaves finished seeds on the list, and labels cancelled seeds as cancelled. Declared seeds that never arrived stay missing in the store.

**Data mode:** generated. Safe default: eight sequential seeds starting at the current seed. The header names pack folder. Fixture volumes, if used, carry a SAMPLE banner.

This app draws thumbnails from the Block Volume. A later sampler top-down PNG may be a cheap filmstrip fallback. `exportPreviewPng` for a seed-sweep grid is in scope for this spec, using the PNG path from spec `03-`.

## Operations this spec implements

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `sweepSeeds` | pack folder, seed list, region | ask `chunk-sampler` to generate each seed; declare seeds on the saved Experiment; draw finished volumes | one Block Volume per seed, with seed id and sequence number |
| `previewSeedSweep` | list of volumes or saved sweep records | show a filmstrip or grid of previews | thumbnails and the current seed’s 3D view |
| `cancelSweep` | sweep id or request id | ask `chunk-sampler` to stop remaining queued seeds | finished seeds stay; remaining seeds labeled cancelled |
| `declareSeeds` | store path, experiment id, seed list | ask `experiment-store` to record the requested seeds | seed table with those seeds missing until volumes or failures arrive |
| `saveBlockVolume` | store path, experiment id, seed, volume file | write the volume file, then ask `experiment-store` to attach it | volume id, only after kept |
| `saveSeedFailure` | store path, experiment id, seed, reason | ask `experiment-store` to mark that seed failed | failed seed row |
| `exportPreviewPng` | current Seed Sweep | write a static grid image an agent can open without a browser | PNG path plus the sweep summary |

`sweepSeeds` returns `{ sweepId, status: "accepted" | "queued", seeds: [{ seed, sequenceNumber, requestId }] }` immediately. `sequenceNumber` runs `1..N` in `seedList` order. Those numbers are per sweep. They are not the process-global event sequence.

One seed’s failure does not cancel the others. The failed seed names pack folder, seed, and region. A missing sequence number stays visible. The sweep is not complete while a sequence is absent.

`cancelGeneration(sweepId)` or `cancelSweep(sweepId)` stops remaining queued seeds and leaves finished seeds and their volumes available. Unknown id is named. Already finished seeds stay finished.

A later `declareSeeds` keeps every previously saved volume and failure, adds newly declared seeds as missing, and leaves undeclared leftover seeds visible. A saved volume is not dropped because a new sweep list omitted that seed.

`saveSeedFailure` names pack, seed, and region. Other seeds stay saved. A previously failed seed later given a successful volume is refused with a named conflict. The founder can start a new Experiment when the sample must change.

Sweep cancel is an app and `chunk-sampler` action. Already accepted store writes still finish. Seeds that never arrived stay missing. Cancelled remaining generation is labeled cancelled in the app; the store still shows those declared seeds as missing unless a volume or failure was saved.

A Preview Generate issued during a sweep is queued on the shared generation queue, not rejected.

External events this spec forwards:

- `volume-ready` / `volume-failed` / `sweep-progress` from `chunk-sampler` `generationEvents`
- store events `seeds-declared`, `volume-saved`, and `seed-failed` once spec `05-` wires `watchExperiments`; until then Seed Sweep updates from function results and generation events

## Customer-first rules for this spec

- A sweep or save request is accepted and finished or failed with a named reason. Preview drawing, PNG export, thumbnail work, and UI refreshes never reject or drop that request.
- Seed Sweep results keep seed ids and sequence numbers so a missing seed is visible.
- Transient generate and save failures retry with backoff bounded by time, not by a count of one.
- Permanent failure names the Experiment, pack, seed, and region when those exist.
- This app owns its own concurrency. A second Sweep or Generate queues. A save during a sweep stays queued until `experiment-store` keeps it.
- Background work — thumbnail generation, PNG export, list refresh — yields to founder saves and generates.
- Cancel keeps finished seeds. Remaining seeds are labeled cancelled.

## Out of scope for this spec

- Experiments list and reopen of saved sweep records (spec `05-`)
- Agent CLI (spec `05-`)
- Minecraft Lab handoff (spec `06-`)

## Acceptance criteria

1. Seed Sweep is reachable from the app shell. Default seed list is eight sequential seeds starting at the current Preview seed.
2. Sweep starts only after the pack is loadable. A pack failure names the pack folder; seeds are not generated against an unknown pack.
3. Sweeping eight seeds shows every seed row with seed id and sequence number `1..8`, and statuses queued, running, finished, or failed.
4. A forced failure names pack, seed, and region. Other seeds keep going. A withheld result stays visible as a gap in the sequence.
5. Clicking a finished seed redraws Preview for that volume using the 3D view from spec `03-`.
6. Cancel stops remaining queued seeds, leaves finished seeds on the list, and labels cancelled seeds as cancelled. Unknown cancel id is named.
7. If an Experiment is already saved, Sweep declares the seed list, then saves finished volumes and failed seeds only after the store keeps each record. A missing seed stays missing in `getExperiment`.
8. If the pack is still unsaved, every seed row stays visible. After Save, the same list is declared and finished or failed seeds are stored.
9. Export PNG of the seed-sweep grid writes an image a file viewer can open without the app UI.
10. A Generate issued during a sweep is queued, not rejected. A save during a sweep stays queued until kept.
11. Seeds are decimal strings. Thumbnail generation yields to founder saves and generates.

## Validation

Sweep against a real or written pack when the runtime is ready. Force one seed failure and confirm the named reason and the visible gap. Isolated fakes are not enough to prove sequenced sweep, cancel, and missing-seed visibility across `chunk-sampler` and `experiment-store`.

## Resolution

Resolved on 2026-12-20. Fast Preview Lab now has a Seed Sweep screen reachable from the app shell. The default seed list is eight sequential decimal-string seeds starting at the current Preview seed. Sweep starts only after the pack is loadable; an unloadable pack names the pack folder and does not generate seeds. `sweepSeeds` asks `chunk-sampler` for the whole list and returns sweep sequence numbers `1..N`. Every seed row stays visible as queued, running, finished, failed, cancelled, or missing. A forced seed failure names pack, seed, and region, and the other seeds keep going. A withheld sequence stays a visible gap. Clicking a finished seed redraws Preview from that volume with the spec `03` 3D view. Cancel stops remaining queued seeds, leaves finished seeds on the list, labels cancelled seeds cancelled, and names an unknown cancel id.

If an Experiment is already saved, Sweep declares the seed list, then saves finished volumes and failed seeds only after `experiment-store` keeps each record. A missing seed stays missing in `getExperiment`. If the pack is still unsaved, every seed row stays visible; after Save, the same list is declared and finished or failed seeds are stored. Export PNG of the seed-sweep grid writes an image a file viewer can open. A Generate issued during a sweep is queued. A save during a sweep stays queued until kept. Thumbnail generation yields to founder saves and generates. Seeds stay decimal strings, including values above `Number.MAX_SAFE_INTEGER`. Open in Minecraft Lab, Experiments reopen, and the agent CLI remain later numbered specs.

Validation: `make -C apps/fast-preview-lab test` passed 43 checks, including 8 Seed Sweep checks against the real `worldgen-files`, `chunk-sampler`, and `experiment-store` packages. Real generation used a temporary ready cache with linked jars and local EULA acceptance. Live Seed Sweep accepted a two-seed fixture sweep, finished both seeds, redrew seed `42` with a SAMPLE banner, and wrote a PNG.
