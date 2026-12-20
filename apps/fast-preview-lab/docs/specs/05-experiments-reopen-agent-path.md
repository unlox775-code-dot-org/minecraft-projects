Depends On: 01-app-shell-vanilla-biomes-setup.md, 02-new-idea-write-explain-save.md, 03-preview-generate-3d-png.md, 04-seed-sweep.md
Cross-Product Depends On:
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
- packages/lib/chunk-sampler `01-runtime-cache-and-volume-format.md`
- packages/datastore/experiment-store `01-store-library-save-get-list.md`
- packages/datastore/experiment-store `02-volume-and-seed-sweep-records.md`
- packages/datastore/experiment-store `03-crash-recovery-queue-watch-compaction.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:00Z
Product: apps/fast-preview-lab

# 05 — Experiments reopen and the agent path

This run adds the Experiments screen, reopen of a saved idea into New Idea / Preview / Seed Sweep, notes update, store watch events, and the browser-free agent path over the same operations the screens use.

Minecraft Lab handoff is spec `06-`. This spec displays session-history pointers Minecraft Lab may have written; it does not write those pointers.

Planning names below are planning contracts, not frozen implementation APIs. Seeds are decimal strings.

## Goal

Save and reopen Experiments through `experiment-store`, and offer the same loop to an AI helper: set the same inputs, generate, inspect a PNG or Block Volume, and retry without a browser.

## Boundaries

This spec owns Experiments, reopen, `updateNotes`, `watchExperiments`, and `make -C apps/fast-preview-lab agent`.

Neighboring products:

- `packages/datastore/experiment-store` is the durable list. This app does not keep a second long-term experiment list.
- `packages/lib/worldgen-files` reads the store snapshot folder on reopen: `inspectPack`, `explainBiomePack`, `readPackFile`, and `readVanillaBiome` when the saved biome can be carded.
- `packages/lib/chunk-sampler` `readVolumeFile` reopens a saved volume. Reopen draws saved volumes and regenerates only when the founder clicks Generate again.

Transient drafts, the currently generated volume, camera pose, and an unsaved preview image may exist in this app’s process. Those are working copies. After a crash, the founder reopens the Experiment from the store.

## Screen: Experiments

**Question this screen answers:** Which ideas have I actually saved, and can I reopen this one?

**What appears:** The saved Experiment list: idea text, save time, and seed-status summary such as “6 of 8 seeds finished.” Opening a row shows the Biome Idea, pack snapshot file list, notes, and Seed Table. Session-history pointers written by Minecraft Lab appear on the open record.

**Main controls:** Filter, an Experiment row, Experiment id, Refresh, Reopen, update notes.

Open in Minecraft Lab is not implemented in this spec. Spec `06-` adds that control.

**After the main action:** Reopen loads that Experiment into New Idea / Preview / Seed Sweep using the store snapshot path, `getPackSnapshotFile`, saved seed records, and `getBlockVolume`. Reopen draws saved volumes and regenerates only when the founder clicks Generate again. Notes can be updated. The idea and pack snapshot stay immutable; a changed idea is saved as a new Experiment.

**Data mode:** real read of `experiment-store`, with real writes only through Save actions already described. Safe default: the local experiment store path. The list never shows fixture Experiments mixed with real ones; a sample store, if needed for tests, is a separate labeled path.

Durable seed statuses after the store is involved: finished, failed, or missing. Queued and running are app generation states. A save still in the store queue is shown as saving, not finished. A declared seed with no volume and no failure remains missing.

## Operations this spec implements

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `updateNotes` | store path, experiment id, notes | ask `experiment-store` to replace notes | saved notes |
| `listExperiments` | store path, filter | ask `experiment-store` for saved ideas | experiment list |
| `getExperiment` | store path, experiment id | ask `experiment-store` for the full record | idea, pack snapshot path, notes, seed table, session pointers |
| `getPackSnapshotFile` | store path, experiment id, file name | ask `experiment-store` for one copied snapshot file | file contents |
| `getBlockVolume` | store path, volume id | ask `experiment-store` for a saved volume location, then reopen it | Block Volume without regenerating |
| `watchExperiments` | store path, subscription, last seen sequence | subscribe to durable store events | saved, seed, volume, and notes events with sequence numbers |
| `readVanillaBiome` | Minecraft version, biome name, pack folder | on reopen, card the saved snapshot folder when the biome can be carded | Vanilla Biome Card |
| `explainBiomePack` / `inspectPack` | Minecraft version, optional biome name, pack folder | on reopen, explain the snapshot folder | file roles, `loadable`, missing references |

`listExperiments` with an empty filter returns newest first. Empty list is success. Unreadable store path is a named failure, not a fake empty list. Filter is an idea-text substring.

`getExperiment` returns `packSnapshotPath` as a store-owned Minecraft data-pack directory. Unknown id is permanent `experiment-not-found` naming store path and id. This app does not invent a pack or a seed table for a missing id.

`getPackSnapshotFile` reads one copied snapshot file. Re-reading the original working folder is not the contract. A path that escapes the snapshot is named.

`getBlockVolume` returns a store-owned `volumeLocation` this app passes to `chunk-sampler` `readVolumeFile`. Missing volume id is named. Reopen needs no JDK.

`updateNotes` replaces notes only. It does not change the Biome Idea or the pack snapshot. Unknown id is named. Notes such as “seed 42 looks closest” go through this operation.

`watchExperiments` subscribes for the life of the app process, keeps the last seen sequence number, and reconnects with that number. First durable sequence number in a store is `1`. Events fire after the write is durable. Delivery is at least once. The idempotent key is sequence number plus experiment id, and seed or volume id or pointer id when present. A gap in sequence numbers is shown. The app does not invent missing records.

Recovery after reconnect or process start: `listExperiments`, plus `getExperiment` for the open id, plus event replay from `lastSeenSequenceNumber`.

Events this app forwards:

- `experiment-saved` / `experiment-updated` from `watchExperiments`, with sequence numbers
- seed, volume, notes, and `session-pointer-saved` events update Seed Sweep and Experiments even when the founder is on another screen

## Agent path and static output

The founder vision already says an AI helper should try a guess, generate it, and look at the result. The same public operations the screens use are the agent path.

An agent must be able to:

1. Set Minecraft version, pack folder, biome name, Biome Idea, seed, seed list, and region.
2. Call `listVanillaBiomes`, `readVanillaBiome`, `proposeBiomePack` or `writeBiomePack`, `generateAndPreview`, `sweepSeeds`, `saveExperiment`, and `exportPreviewPng`.
3. Read the Vanilla Biome Card, pack files, Block Volume, seed-sweep records, Experiment record, and PNG without clicking the UI.

The interactive 3D view is for humans. The PNG and volume summary are the browser-free companions. A PNG is an extra output; the Block Volume and Experiment record stay the machine-readable outputs.

Planning agent command:

```sh
make -C apps/fast-preview-lab agent ARGS="preview --pack <folder> --seed 42 --png <path>"
```

The agent command calls the same operations as the screens and prints cards, pack files, volume summaries, seed tables, Experiment records, PNG paths, and named failures.

The agent path also exposes the operations from specs `01-` through `04-`: `readPackFile`, `explainBiomePack`, `prepareRuntime`, `previewBlockVolume`, `previewSeedSweep`, `cancelSweep`, `declareSeeds`, `saveBlockVolume`, `saveSeedFailure`, `updateNotes`, `listExperiments`, `getExperiment`, `getPackSnapshotFile`, `getBlockVolume`, `watchExperiments`, and `listWriteHistory`.

`handOffToMinecraftLab` is added to the agent path in spec `06-`.

## Customer-first rules for this spec

- A save, notes update, or reopen read is accepted and finished or failed with a named reason. List refresh never rejects founder work.
- Transient store failures retry with backoff bounded by time, not by a count of one.
- Permanent failure names the Experiment id and path when those exist.
- This app owns its own concurrency. The founder is never told to wait until another screen finishes, then click again.
- Background list refresh and watch handling yield to founder saves.
- The Experiments list never mixes fixture Experiments with real ones.
- After a crash, reopen from the store. Working copies may vanish. Saved Experiments, pack snapshots, and volume records do not.

## Out of scope for this spec

- Minecraft Lab handoff (spec `06-`)
- Writing session-history pointers
- A second app-owned experiment catalog

## Acceptance criteria

1. Experiments lists real saved ideas from the store, with idea text, save time, and a seed-status summary such as “6 of 8 seeds finished.” Filter narrows by idea text. Empty store shows an empty list, not fixtures.
2. Opening a row shows the Biome Idea, pack snapshot file list, notes, Seed Table, and any session-history pointers already on the record.
3. Reopen loads the store snapshot path into New Idea / Preview / Seed Sweep. Preview draws the stored volume without regenerating. Generate still regenerates when clicked.
4. `getPackSnapshotFile` returns copied snapshot contents. Editing the original working folder after save does not change those contents.
5. Update notes replaces notes and leaves the idea and pack snapshot unchanged. Unknown Experiment id is named.
6. Kill the app and reopen. The Experiment is still there. `listExperiments` and `getExperiment` recover the record after a missed watch event.
7. `watchExperiments` delivers saved, seed, volume, and notes events with sequence numbers. A sequence gap is shown. The app does not invent missing records.
8. Change the idea after save and confirm the new save creates a second Experiment while the first snapshot stays readable.
9. `make -C apps/fast-preview-lab agent` runs `proposeBiomePack` → `generateAndPreview` → `exportPreviewPng` with no browser, and prints named failures.
10. The agent can list vanilla biomes, read a card, sweep seeds, save an Experiment, list Experiments, and read a Block Volume or PNG without clicking the UI.
11. A sample store used for tests is a separate labeled path and never appears mixed into the founder list.

## Validation

Save an Experiment, kill the app process, and reopen from the real store. Reopen must draw the stored volume without regenerating. Run the agent loop with no browser. Isolated fakes are not enough to prove save, watch, and reopen across the real `experiment-store` boundary. Concurrency, fault-injection, and soak checks across real package boundaries belong in a later cross-package spec.

## Resolution

Resolved on 2026-12-20. Fast Preview Lab now has an Experiments screen reachable from the app shell. The list reads real saved ideas from `experiment-store`, with idea text, save time, and a seed-status summary such as “1 of 8 seeds finished.” Filter narrows by idea text. An empty store shows an empty list. An unreadable store path is a named failure, not a fake empty list. A labeled sample store is a separate path and never mixes into the founder list.

Opening a row shows the Biome Idea, pack snapshot file list, notes, Seed Table, and any session-history pointers already on the record. This spec displays those pointers and does not write them. Reopen loads the store snapshot path into New Idea, Preview, and Seed Sweep. Preview draws the stored volume without regenerating. Generate still regenerates when clicked. Reopen needs no JDK. `getPackSnapshotFile` returns copied snapshot contents; editing the original working folder after save does not change those contents. Update notes replaces notes and leaves the idea and pack snapshot unchanged. Unknown Experiment id is named. Changing the idea after save creates a second Experiment while the first snapshot stays readable.

Kill the app and reopen: the Experiment is still there. `listExperiments` and `getExperiment` recover the record after a missed watch event. `watchExperiments` delivers saved, seed, volume, and notes events with sequence numbers. A sequence gap is shown. Missing records are not invented.

`make -C apps/fast-preview-lab agent` runs the same operations with no browser. The loop calls `proposeBiomePack`, then `generateAndPreview` and `exportPreviewPng` when generation succeeds, and prints named failures. The agent can list vanilla biomes, read a card, sweep seeds, save an Experiment, list Experiments, and read a Block Volume or PNG without clicking the UI. A written hill pack that Minecraft cannot load stays a named generate failure; successful generate, PNG, and sweep checks used a loadable pack.

Validation: `make -C apps/fast-preview-lab test` passed 58 checks, including 15 Experiments checks against the real `worldgen-files`, `chunk-sampler`, and `experiment-store` packages. Save, kill the app process, and reopen from the real store drew the stored volume without regenerating. Live Experiments listed a saved idea, opened the record, updated notes, reopened into New Idea / Preview / Seed Sweep, filtered the list, and showed the labeled sample-store banner.
