Depends On: 01-app-shell-vanilla-biomes-setup.md
Cross-Product Depends On:
- packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
- packages/lib/worldgen-files `02-write-biome-pack.md`
- packages/datastore/experiment-store `01-store-library-save-get-list.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:00Z
Product: apps/fast-preview-lab

# 02 — New Idea write, explain, and save

This run adds the New Idea screen. The founder describes a biome in ordinary language, writes or proposes a pack, sees guess notes and file roles, and saves an Experiment only after `experiment-store` keeps the record.

The generate-and-preview land check for `proposeBiomePack` is added in `03-preview-generate-3d-png.md`. This spec implements write, explain, inspect, uninterpreted-phrase stop, and durable save.

Planning names below are planning contracts, not frozen implementation APIs.

## Goal

Turn a Biome Idea into a Biome Pack, show the guessed files, stop for human attention when the guess cannot be checked, and save the Experiment only after the store keeps it.

## Lexicon used in this spec

A **Biome Idea** is a plain-language description of a whole place, such as “hills a bit steeper and closer than vanilla hills, grass on top.”

A **Biome Pack** is the Minecraft data pack that realizes a biome: biome file, placement, noise settings, density functions, material rules, features, and the rest of the generated land. A **data pack** is Minecraft’s folder of JSON files the current Java Edition release loads.

An **Experiment** is one saved idea, its pack snapshot, seeds, generated samples, and notes. `packages/datastore/experiment-store` is the authority for that record.

## Boundaries

This spec owns New Idea, working-pack writes, explain/inspect, and `saveExperiment`.

Neighboring products:

- `packages/lib/worldgen-files` writes a Biome Pack from an idea and explains which files make the land.
- `packages/datastore/experiment-store` keeps the durable Experiment and pack snapshot.

This app does not reimplement pack schemas or durable storage. The working pack folder is a local sandbox path. Save is the step that copies the pack into the store. The store remains the long-term authority.

A pack snapshot written to a working folder is handed to the store. Later edits to the working folder must not change a saved Experiment.

## Screen: New Idea

**Question this screen answers:** If I describe this biome in ordinary language, what pack files would create it, and did the check pass?

**What appears:** A large “Describe the biome” box, optional Base biome, the guessed pack file list, guess notes in plain language, and explain-this-file role labels. If the helper’s pack fails to load or a referenced id is missing, the failure stays on this screen. Unsaved guesses are labeled not yet saved.

**Main controls:** Describe the biome, Base biome, optional destination biome name, Write pack, Explain pack, Propose pack (AI), Save experiment, Clear.

**After the main action:** Write pack or Propose pack fills the pack result from `writeBiomePack` / `proposeBiomePack`. Explain pack labels file roles. A file chip opens `readPackFile`. Save experiment calls `saveExperiment` and shows the Experiment id only after the store has kept the record. Clear empties the Idea Bench and Pack Result on screen. It leaves the working folder and any saved Experiment in place.

**Data mode:** generated pack in a working folder, then real write to `experiment-store` when saved. Safe default: working pack folder is a local sandbox path; the real store is used only on Save.

**AI-assisted judgment:** On this screen the helper proposes a Biome Pack. First version: optional helper rewording, then `writeBiomePack` and `explainBiomePack` / `inspectPack`. If the pack fails to load, a referenced id is missing, or uninterpreted phrases remain, the result stops here for the founder to edit or retry. Spec `03-` adds the generate-and-preview land check. Whether the hills look like the idea stays a founder or helper look at the blocks or PNG. This app does not claim an automatic visual match in the first version. The helper never silently replaces a saved pack.

An external model is optional in the first version. Rule-based pack writing plus explain is enough to start. `worldgen-files` owns the file write and the phrase-to-pack guess. This app owns the check-and-stop loop.

## Operations this spec implements

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `writeBiomePack` | Minecraft version, optional biome name or new name, optional namespace, Biome Idea, optional base biome, working pack folder | ask `worldgen-files` to write the pack, then show guess notes | pack files, returned biome id, guess notes, uninterpreted phrases |
| `explainBiomePack` | Minecraft version, optional biome name, pack folder | ask `worldgen-files` which files contribute hills, colors, placement, surface, features, and geometry | role labels, `loadable`, missing references |
| `proposeBiomePack` | Biome Idea, optional base biome, Minecraft version | optional helper rewording, then `writeBiomePack` and `explainBiomePack` | proposed pack files, guess notes, and a stop reason if the check fails |
| `saveExperiment` | store path, idea, pack snapshot, notes, Minecraft version, optional biome name | ask `experiment-store` to keep the record until durable | experiment id and reopenable pack snapshot path, only after kept |
| `readPackFile` | Minecraft version, pack folder, relative path | ask `worldgen-files` for one contributing file | role, excerpt, and contents |

`writeBiomePack` accepts optional destination `biomeName` and optional `namespace`. Default namespace is `workshop`. If the founder leaves the name empty, the producer derives a namespaced id and returns the id that was written. Completed writes return `packContentHash`. If a hash is absent, record the pack folder and Minecraft version and say the hash was not provided.

`explainBiomePack` accepts an omitted biome name when the pack contains one custom biome. Preview and Sweep preflight in later specs should call `inspectPack`, which never requires a biome name. New Idea still uses explain for per-file role sentences.

`saveExperiment` preferred input includes `storePath`, idea, `packSnapshotFolder`, notes, `idempotencyKey`, `minecraftVersion`, and optional `biomeName`. Durable output, returned only after the save is kept: `experimentId`, `sequenceNumber`, `savedPackFiles`, `packSnapshotPath`. Prefer `packSnapshotPath` on `saveExperiment` and later `getExperiment`. If that field name differs, `getExperiment` must still return a store-owned pack folder this app and Minecraft Lab can reopen.

Save policy:

- Generation is not required before Save. A later generate failure leaves the Experiment saved.
- The Experiment id appears only after `experiment-store` keeps the snapshot. Accept-but-not-yet-durable is shown as saving, not as saved.
- Snapshots stay immutable. A changed idea after save is a new Experiment with a new idempotency key. The previous snapshot stays.
- Transient save failures retry with backoff bounded by time, not by a count of one. Permanent failure names what was not saved.
- Retrying the same `idempotencyKey` returns the original `experimentId`. The same key with a different idea or pack folder is a named permanent conflict.
- A complete but unloadable pack may still be saved with `loadable: false` and named missing references, so reopen can show the failed guess. This app does not invent a different pack.
- A missing referenced feature or unwritable folder fails with the id or path named. The previous saved pack stays.

Failures this screen must name:

- `idea-empty`
- `destination-read-only` (vanilla cache stays read-only)
- missing referenced feature or density function, every missing id named
- `write-incomplete`, naming files that landed and files that did not; Save stays disabled as if the pack were complete
- unloadable pack with every missing id named
- unknown or unreadable store path
- permanent save failure naming what was not saved

A second Write pack while the first is running is queued, not rejected. New Idea shows queued / writing. Callers are never told to wait until another screen finishes, then click again.

## Customer-first rules for this spec

- A save request is accepted and finished or failed with a named reason. UI refreshes never reject or drop that request.
- Transient save failures retry with backoff bounded by time, not by a count of one.
- Permanent failure names the Experiment, pack, and path when those exist.
- This app owns its own concurrency. A save during other work stays queued until `experiment-store` keeps it.
- Background work in this app yields to founder saves.
- The AI helper never silently replaces a saved pack. A failed or unmatched guess stays on New Idea.
- Durable data is saved, or held and retried until saved. Permanent loss happens only on a truly permanent error, and is reported precisely.

## Out of scope for this spec

- Generate-and-preview land check (spec `03-`)
- Preview 3D view and PNG
- Seed Sweep declare / volume / failure saves
- Experiments list, reopen, and notes update
- Agent CLI
- Minecraft Lab handoff

## Acceptance criteria

1. New Idea is reachable from the app shell built in `01-app-shell-vanilla-biomes-setup.md`.
2. Typing “hills a bit steeper and closer than vanilla hills, grass on top.” and clicking Write pack fills pack files, guess notes, and the returned biome id. Explain pack labels file roles for hills or geometry, surface, and features.
3. A missing feature id fails with that id named. The previously saved Experiment stays. Uninterpreted phrases stay visible.
4. An empty idea fails with `idea-empty` and writes no pack. Writing into the vanilla cache fails with `destination-read-only`.
5. Propose pack runs optional helper rewording, then write and explain. If the pack is unloadable, a referenced id is missing, or uninterpreted phrases remain, the result stays on New Idea for edit or retry. The helper never silently replaces a saved pack.
6. Unsaved guesses are labeled not yet saved. Save experiment shows the Experiment id only after the store has kept the record. `listExperiments` shows the idea only after that keep.
7. Kill the app and reopen the store path; the saved idea and pack snapshot are still there. Editing the working pack folder after save does not change the saved snapshot.
8. Changing the idea after save and saving again creates a second Experiment. The first snapshot stays readable.
9. A second Write pack while the first is running is queued, not rejected.
10. Clear empties the on-screen Idea Bench and Pack Result and leaves the working folder and any saved Experiment in place.
11. Transient save failure holds and retries until saved or until a named permanent failure. The UI never shows saved before the store keeps the record.

## Validation

Use a real working pack folder and the real `experiment-store` on a caller-chosen or default store path. Isolated fakes are not enough to prove save-and-reopen durability.

## Resolution

Resolved on 2026-12-20. Fast Preview Lab now has a New Idea screen reachable from the app shell. The founder can describe a biome, write or propose a pack into a local working folder, explain file roles, and save an Experiment only after `experiment-store` keeps the record.

Write pack with “hills a bit steeper and closer than vanilla hills, grass on top.” fills pack files, guess notes, and the returned biome id. Explain pack labels hills or geometry, surface, and features. Empty idea fails with `idea-empty` and writes no pack. Writing into the vanilla cache fails with `destination-read-only`. A missing feature id is named, uninterpreted phrases stay visible, and a previously saved Experiment stays. Propose pack runs optional helper rewording, then write and explain, and stops on New Idea when the pack is unloadable, a referenced id is missing, or uninterpreted phrases remain. The helper never silently replaces a saved pack.

Unsaved guesses are labeled not yet saved. Save experiment shows the Experiment id only after the store keeps the record, and `listExperiments` shows the idea only after that keep. Kill and reopen keeps the saved idea and pack snapshot. Editing the working folder after save does not change the snapshot. A changed idea saved again creates a second Experiment. A second Write pack while the first is running is queued. Clear empties the on-screen Idea Bench and Pack Result and leaves the working folder and saved Experiment in place. Transient save failure holds and retries until kept. Generate-and-preview remains spec `03`.

Validation: `make -C apps/fast-preview-lab test` passed 26 checks, including 13 New Idea checks against a real working pack folder, the real `worldgen-files` writer/explainer, and the real `experiment-store` on a caller-chosen temporary store path. Live launch wrote `workshop:steep_hills`, explained hills/geometry/surface/features, and saved Experiment `exp_89176b08` only after the store kept it.
