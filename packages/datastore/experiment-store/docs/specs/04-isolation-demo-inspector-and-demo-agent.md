Depends On: 01-store-library-save-get-list.md, 02-volume-and-seed-sweep-records.md, 03-crash-recovery-queue-watch-compaction.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:42Z
Product: packages/datastore/experiment-store

# 04 — Isolation Demo inspector and demo-agent

This work order builds the package-local Isolation Demo: a store inspector plus `demo-agent`. It depends on the library work orders by filename. The demo calls the same public interfaces production customers call. It does not keep a second private database.

This spec is resolved after the Isolation Demo inspector and `demo-agent` were built and the acceptance criteria passed.

## Goal

A founder or developer can inspect a real store read-only, test writes only in a clearly marked sandbox, and operate every public store function without Fast Preview Lab or Minecraft Lab. An AI helper can do the same through `demo-agent` with no browser.

## Product kind

The Isolation Demo is a customer and a runnable target inside `packages/datastore/experiment-store`. It is not another product, UI package, or Phase 03 agent.

This project is desktop and Minecraft Java Edition. The Isolation Demo is a local web page plus `demo-agent`. It is not an iPhone app, SwiftUI example, or Xcode target.

The demo must not import, launch, or depend on `apps/fast-preview-lab` or `apps/minecraft-lab`.

## Runtime and launch

| Item | Choice |
| --- | --- |
| Runtime | Local web server serving a package-local inspector page, plus `demo-agent` |
| Project / target shape | Package-local Isolation Demo under `packages/datastore/experiment-store/isolation-demo/`. Not an `apps/` workspace |
| Device / viewport | Desktop browser, about 1280×800 or larger |
| Orientation | Landscape desktop window. Left list and right record. No phone portrait layout is required |
| Launch command | `make -C packages/datastore/experiment-store demo` |
| Agent companion | `make -C packages/datastore/experiment-store demo-agent` |
| First URL | `http://127.0.0.1:8766/` unless that port is taken. The launch command prints the URL |

The useful input is a real store path. Fixture ideas and internal ids stay secondary.

Every inspector control and every `demo-agent` flag calls the public store library. The demo does not reimplement save, list, load, seed-table accounting, pack-file copy, volume storage, write-log sequencing, event replay, idempotency, or queueing.

## Public operations the demo exercises

- `listExperiments`
- `getExperiment`
- `getPackSnapshotFile`
- `getBlockVolume`
- `listWriteHistory`
- `watchExperiments`
- `getStoreDiagnostics`
- In sandbox mode only: `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, `updateNotes`, `saveSessionPointer`

## Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Store path | every store call | the production experiment store, opened read-only |
| Filter | `listExperiments` | empty, which lists all experiments |
| Experiment id | `getExperiment`, writes that attach to an experiment | none until the user opens a row or types an id |
| Idea | `saveExperiment` | empty until typed |
| Pack snapshot | `saveExperiment` | none until the user points at a pack folder |
| Notes | `saveExperiment`, `updateNotes` | empty |
| Seed list | `declareSeeds` | empty until typed |
| Seed | `saveBlockVolume`, `saveSeedFailure` | none until typed |
| Volume record | `saveBlockVolume` | none until the user points at a volume file |
| Failure reason | `saveSeedFailure` | empty until typed |
| Session pointer | `saveSessionPointer` | none until typed in sandbox mode |
| Idempotency key | every write | generated per click, shown in Diagnostics, reusable for Retry same key |
| Last-seen sequence | `watchExperiments` | none on first subscribe; after reconnect, the last sequence actually received |

The user can point Store path at another real store folder, open any experiment id in that store, and attach a real pack snapshot and volume file.

Default paths:

| Path | Value |
| --- | --- |
| Production store | `<repository-root>/.local/experiment-store` |
| Sandbox store | `<repository-root>/.local/experiment-store-sandbox` |
| Caller override | any caller-chosen `storePath` |

## Data mode and safe default

The safe default is **real read-only** against the chosen real store path.

| Demo surface | Data mode | Safe default |
| --- | --- | --- |
| Experiment List | real read-only, or sandbox read after a sandbox switch | real read-only |
| Experiment Record | real read-only, or sandbox read | real read-only |
| Pack file view | real read-only, or sandbox read | real read-only |
| Seed Table | real read-only, or sandbox read | real read-only |
| Write History | real read-only, or sandbox read | real read-only |
| Event Feed | live `watchExperiments` on the current store path | live events from the current store |
| New experiment and other write forms | sandbox write only | hidden while real read-only |
| Fixture starter pack | labeled load into the sandbox only | off |
| Diagnostics | read-only inspection of the current store path | real read-only |

- Real read-only: persistent banner **REAL STORE — READ ONLY**, full store path, no save buttons.
- Sandbox write: persistent banner **SANDBOX — TEST WRITES**, different banner color, every saved row marked **sandbox**.
- The sandbox uses `<repository-root>/.local/experiment-store-sandbox`. Switching back to real read-only hides the forms and reloads the real store.
- Fixture records load only into the sandbox after a labeled click. The first launch shows the real store, even if that store is empty.
- A sandbox save is a real durable write to the sandbox path. Label it sandbox.

## Screens and tabs

Keep hashes, queue ids, timings, and retry counts off the primary story. The primary story is store path, experiment list, one opened record, which seeds finished, failed, or are still missing, and the durable write order.

### Tab: Experiments

**Question this screen answers:** Which experiments are actually saved in this store, and what does one saved experiment contain?

**What appears:** Focus Bar (Store path, Filter, Experiment id, Refresh), mode banner, Experiment List, Experiment Record with idea, pack snapshot file list, notes, Seed Table, session history pointers, and the one-sentence explanation after a successful open. Sandbox mode adds the write forms.

**Main controls:** Store path, Filter, Experiment id, click a row, Refresh, mode switch, Save, Save volume, Declare seeds, Mark seed failed, Update notes, Save session pointer, Retry same key, Load fixture starter, Reset, Reset sandbox.

**After the main action:**

- Changing Store path reloads list, record, write history, and feed from that store.
- Filter narrows the list by idea text. Clearing Filter restores the full list.
- Clicking a row or typing an experiment id fills the record.
- Clicking a pack file shows `getPackSnapshotFile` contents.
- Clicking a finished seed shows `getBlockVolume`.
- A failed seed names the reason.
- A missing seed stays missing.
- In sandbox mode, Save stays busy until the save is kept. Intermediate state is accepted, queued, retrying, or durable. Only then does the new row appear.
- After a successful open, the record shows one plain sentence such as: “This store kept this idea, this pack snapshot, and this seed table, and sequence N is the latest durable write for it.”

### Tab: Write History

**Question this screen answers:** In what durable order were records saved, and is any sequence number missing?

**What appears:** one line per write: sequence number, time, operation name, experiment id, outcome. A gap is shown as a missing number. The latest successful save for the open experiment is marked.

**Main controls:** optional experiment id filter, Refresh.

**After the main action:** the history reloads from `listWriteHistory`. A sandbox save adds the next sequence number only after the save is kept.

### Tab: Event Feed

**Question this screen answers:** Which events would another package receive from `watchExperiments`, in which order, and is any sequence number missing?

**What appears:** live event lines with sequence number, store path, experiment id, time, and payload. A gap names the missing sequence range. A recorded fixture feed is allowed only if labeled as playback.

Events shown: `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, `session-pointer-saved`.

**Main controls:** reconnect with last-seen sequence, Refresh.

**After the main action:** the feed matches durable writes. Diagnostics stays a separate telemetry list.

### Tab: Diagnostics (secondary)

**Question this screen answers:** What is the store doing internally while it keeps customer records?

**What appears:** write-queue depth, current retry and backoff, last transient error, compaction or index state, last idempotency key, last sequence number, raw event payloads, telemetry log, and labeled SIMULATION controls.

**Main controls:** Refresh, clear telemetry view, turn one labeled simulation on for one run, then off.

**After the main action:** diagnostic numbers update. Customer records stay unchanged unless a labeled simulation on a disposable store path says otherwise.

Accepted simulations, each using the public functions and explaining the result on the record, write history, or event feed:

- unknown experiment id
- missing pack snapshot folder
- missing volume file
- unknown volume id
- missing pack file
- idempotent retry
- overlapping writes
- transient disk failure
- permanent disk failure
- crash during save
- background compaction during save or read
- sequence gap
- watch reconnect
- sandbox isolation

Permanent versus transient stays visible. Transient cases show retrying. Permanent cases name what failed. Simulations stay labeled SIMULATION. A simulation does not mutate the production store unless Store path has been switched to a disposable copy and the simulation is clearly labeled.

## Reset behavior

**Reset** restores REAL STORE — READ ONLY, the production store path, empty Filter, and no open experiment. It clears inspector views and hides sandbox forms. It leaves real store contents, sandbox contents, pack folders, and volume files on disk.

**Reset sandbox** clears only the marked sandbox path after confirmation.

## Click-through tour

1. Launch `make -C packages/datastore/experiment-store demo`. Experiments opens in REAL STORE — READ ONLY on the production store path. The list shows saved experiments, or an empty list. Write forms are hidden.
2. Point Store path at another real store if desired. Type part of an idea into Filter. The list narrows. Clear Filter and the full list returns.
3. Click an experiment row, or type its Experiment id. The record fills with the idea, pack snapshot, notes, Seed Table, and session history pointers, plus the one-sentence explanation.
4. Click a pack file. The record shows that file's saved contents.
5. Read the Seed Table. Finished seeds show a saved volume. A failed seed names the reason. A missing seed stays missing.
6. Open Write History. Each save has a sequence number. A gap stays visible.
7. Open Event Feed. Live `watchExperiments` lines match those writes, with sequence numbers.
8. Switch to Sandbox write. Type a new idea, point Pack snapshot at a real pack folder, add a note, and click Save. The form stays busy until the save is kept. Then the new row appears, marked sandbox.
9. Open the new experiment. Declare seeds `1` through `8`. Save a real seed and volume file as finished, and mark another seed failed. A seed left unsaved remains missing.
10. Retry the same save with the same idempotency key. The original experiment id returns. Update notes. Save a session pointer with a world path and outcome `stopped`. No Minecraft window opens.
11. Switch back to Real store — read-only. Sandbox forms hide. The real store list is unchanged.
12. Open Diagnostics, run a labeled simulation, then Reset. Safe defaults return.
13. Run `demo-agent` against the same store path and read the printed list and one record without the page.

## Agent use

`demo-agent` points at a store path, lists experiments, opens one record, reads a pack file, reads a volume, reads write history, and watches events with no browser. In sandbox mode it also saves, declares seeds, marks a seed failed, updates notes, and saves a session pointer. Safe default: production store path, read-only, empty filter. It prints experiment rows, one full record, pack file contents, volume record, and write history as text or JSON. Sandbox writes through `demo-agent` stay on the marked sandbox path.

The inspector is the human path. The callable functions are the agent path. Both use the same store.

## What this demo leaves to other products

This factory floor lists, opens, and sandbox-writes Experiments. Fast Preview Lab invents ideas, draws the 3D preview, and decides when to save. Minecraft Lab starts the game. `worldgen-files` writes the Biome Pack. `chunk-sampler` generates the Block Volume. A pack folder and a volume file are files the operator points at.

## Acceptance criteria

1. **Launch.** `make -C packages/datastore/experiment-store demo` starts the local web inspector, prints the URL, and opens Experiments.
2. **Read-only default.** The Isolation Demo opens real read-only on the production store path. Save forms are absent until sandbox mode. The banner reads **REAL STORE — READ ONLY**.
3. **Empty real store.** An empty production store shows an empty list. Unlabeled fixture rows do not appear.
4. **List, filter, open.** Filter narrows by idea text. Opening a row or typing an experiment id fills the record from `getExperiment`, including pack files, Seed Table, and session pointers.
5. **Pack file and volume reads.** Clicking a pack file shows `getPackSnapshotFile` contents. Clicking a finished seed shows `getBlockVolume`.
6. **Missing seed visibility.** After declaring eight seeds, saving six volumes, and marking one seed failed, the Seed Table shows six finished, one failed, and one missing.
7. **Sandbox writes.** Sandbox mode shows **SANDBOX — TEST WRITES**, marks rows **sandbox**, and keeps Save busy until the write is durable. Intermediate state is visible as accepted, queued, retrying, or durable.
8. **Sandbox isolation.** Sandbox saves do not change the production store path. Switching back to real read-only hides forms and reloads the unchanged real store.
9. **Idempotent retry control.** Retry same key returns the original experiment id or volume id.
10. **Session pointer.** Sandbox `saveSessionPointer` records seed, world path, client or server, times, and outcome. No Minecraft window opens.
11. **Write History and Event Feed.** Sequence numbers appear. A gap stays visible. Reconnect with last-seen sequence replays or reports the gap.
12. **Diagnostics simulations.** Each labeled simulation in this spec can be turned on for one run, then off, and explains the named result.
13. **Reset.** Reset restores real read-only defaults and leaves store files on disk. Reset sandbox clears only the sandbox path after confirmation.
14. **Agent path.** List and load experiments through `demo-agent` with no browser. Sandbox writes through `demo-agent` stay on the marked sandbox path.
15. **Same public interfaces.** Every demo control and agent flag calls the public store library. The demo keeps no second private database.
16. **Tour.** The click-through tour in this spec can be run with Fast Preview Lab and Minecraft Lab closed.
17. **Make targets.** `make -C packages/datastore/experiment-store demo` and `demo-agent` exist and launch from this package.

## Implementation checklist

- [x] Build the Isolation Demo inspector: Experiments, Write History, Event Feed, and secondary Diagnostics.
- [x] Default the demo to real read-only. Put test writes on the marked sandbox store path.
- [x] Make real versus sandbox visually unmistakable with banners and row labels.
- [x] Add `demo-agent`, Reset, Reset sandbox, and labeled failure simulations.
- [x] Add `make -C packages/datastore/experiment-store demo` and `demo-agent`.
- [x] Run the acceptance criteria, including the click-through tour and the agent path.
- [x] Update this package README Isolation Demo section if launch details changed.
- [x] Mark this spec resolved only after implementation and validation succeed.

## Non-goals for this work order

- Generating Block Volumes or running seed sweeps
- Drawing a 3D preview or writing a PNG
- Writing or explaining a Biome Pack
- Starting Minecraft or owning live session processes
- A second Fast Preview Lab Experiments screen inside this package
- Hidden demo-only APIs that production customers cannot call
- Writes against the real store from this demo
- A default Reset that wipes the real store

## Resolution

Implemented the package-local Isolation Demo inspector and `demo-agent` in `packages/datastore/experiment-store/isolation-demo/`. `make -C packages/datastore/experiment-store demo` starts the local web inspector and prints `http://127.0.0.1:8766/` unless that port is taken. The first screen is Experiments in **REAL STORE — READ ONLY** on `<repository-root>/.local/experiment-store`. Sandbox writes use `<repository-root>/.local/experiment-store-sandbox`, show **SANDBOX — TEST WRITES**, and mark rows **sandbox**. Every inspector control and `demo-agent` flag calls the public store library. The demo keeps no second private database and does not launch Fast Preview Lab or Minecraft Lab.

Validation: `make -C packages/datastore/experiment-store test` — 51 passed, 0 failed. Headless Chrome ran the click-through tour with Fast Preview Lab and Minecraft Lab closed: empty real list, sandbox save with accepted → queued → durable, retry same key, declare seeds, finished/failed/missing seed rows, pack-file and volume reads, notes, session pointer, write history, live event feed, switch back to unchanged real store, labeled simulation, and Reset. `demo-agent` listed the production store and sandbox records with no browser. Sandbox writes through the demo and `demo-agent` stayed off the production path.
