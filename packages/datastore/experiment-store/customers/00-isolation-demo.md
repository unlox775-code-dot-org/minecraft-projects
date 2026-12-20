# Customer: isolation demo

Standing human customer for `packages/datastore/experiment-store`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the factory floor for this store. The person using it wants to see which experiments are actually saved, open one record, and watch a write stay until it is durable. They do not want to launch either production app to do that.

This producer understands the customer as:

- A human operator and, on the same interfaces, an AI helper that inspects records without a browser.
- A reader of a real store path first. The safe default is real read-only.
- A test writer only after switching to a marked sandbox. Sandbox rows are labeled. The real store stays unchanged.
- A caller of the same public functions production apps use: `listExperiments`, `getExperiment`, `getPackSnapshotFile`, `getBlockVolume`, `listWriteHistory`, `watchExperiments`, and the sandbox write functions.

What this customer needs to see:

- Experiment List from the chosen store path, filterable by idea text
- Experiment Record with idea, pack snapshot, notes, Seed Table, and session history pointers
- Finished, failed, and missing seeds, with a gap left visible
- Write History with sequence numbers and visible gaps
- REAL STORE — READ ONLY versus SANDBOX — TEST WRITES, unmistakable on screen

Launch expectation: `make -C packages/datastore/experiment-store demo`, desktop browser, landscape. Store records are already inspectable without a browser.

This customer does not ask this package to generate blocks, draw a 3D preview, author a Biome Pack, or start Minecraft.

## 2. Customer request

I am the founder or a developer sitting at a development machine. I want to operate `packages/datastore/experiment-store` alone, as the factory floor for this package. I will not open Fast Preview Lab or Minecraft Lab to prove that this store keeps saved Experiments, pack snapshots, seed tables, Block Volume records, notes, session history pointers, and a write log with visible sequence numbers.

This request is proportional to the package. The Isolation Demo is a runnable target inside this package. It is a store inspector, not another product, UI package, or team.

The producer understanding above matches the job I need. I want that understanding turned into a concrete demo I can operate: every primary public interface, representative inputs and outputs, intermediate state, named failures, and a plain-language explanation of why each result appeared.

### How I will launch it

Give me two package-local commands:

```sh
make -C packages/datastore/experiment-store demo
make -C packages/datastore/experiment-store demo-agent
```

`demo` starts a local web store inspector in a desktop browser, about 1280×800 or wider, landscape. The launch command prints the URL. First implementation may use `http://127.0.0.1:8766/` unless that port is taken. This is not an iPhone app, SwiftUI example, or Xcode target.

`demo-agent` runs the same focus inputs and the same public store functions from the terminal, with no browser and no inspector page. I, or an agent, should be able to point at a store path, list experiments, open one record, read a pack file, read a volume, read write history, and watch events from that command. In sandbox mode the same entry must also save, declare seeds, mark a seed failed, update notes, and save a session pointer.

The demo lives in `packages/datastore/experiment-store/isolation-demo/` and is launched from this package. It must not import, launch, or depend on `apps/fast-preview-lab` or `apps/minecraft-lab`. Store records stay inspectable without a browser. No PNG is required.

### Same public interfaces as production customers

Every button, field, banner, list, record view, and agent command on this demo must call the public functions promised to Fast Preview Lab, Minecraft Lab, and later apps. Every call takes a store path:

- `listExperiments`
- `getExperiment`
- `getPackSnapshotFile`
- `getBlockVolume`
- `listWriteHistory`
- `watchExperiments`
- `saveExperiment`
- `saveBlockVolume`
- `declareSeeds`
- `saveSeedFailure`
- `updateNotes`
- `saveSessionPointer`

The demo must not reimplement save, list, load, seed-table accounting, pack-file copy, volume storage, write-log sequencing, event replay, idempotency, or queueing. It must not keep a second private database. If a production customer would receive a durable save, a missing seed, a named permanent failure, or a sequence gap, I must see that same result here.

Sandbox writes call the same write functions production apps call. Real-store inspection stays read-only.

### Screens and tabs

Keep the demo small. I need these tabs, and no extra product navigation:

1. **Experiments.** Default tab. Question: which experiments are actually saved in this store, and what does one saved experiment contain?
2. **Write History.** Question: in what durable order were records saved, and is any sequence number missing?
3. **Event Feed.** Question: which events would another package receive from `watchExperiments`, in which order, and is any sequence number missing?
4. **Diagnostics.** Secondary. Question: what is the store doing internally while it keeps customer records?

Keep hashes, queue ids, timings, and retry counts off the primary story. The primary story is store path, experiment list, one opened record, which seeds finished, failed, or are still missing, and the durable write order.

### Focus inputs and safe defaults

These are the inputs the package calls actually take. I can change every one of them.

| Focus input | Used by | Safe default |
| --- | --- | --- |
| Store path | every store call | the local real experiment store, opened read-only |
| Filter | `listExperiments` | empty, which lists all experiments |
| Experiment id | `getExperiment`, writes that attach to an experiment | none until I open a row or type an id |
| Idea | `saveExperiment` | empty until typed |
| Pack snapshot | `saveExperiment` | none until I point at a pack folder |
| Notes | `saveExperiment`, `updateNotes` | empty |
| Seed list | `declareSeeds` | empty until typed |
| Seed | `saveBlockVolume`, `saveSeedFailure` | none until typed |
| Volume record | `saveBlockVolume` | none until I point at a volume file |
| Failure reason | `saveSeedFailure` | empty until typed; a failed seed still names experiment, seed, and region |
| Session pointer | `saveSessionPointer` | none until typed in sandbox mode |
| Idempotency key | every write | generated per click, shown in Diagnostics, reusable for a labeled retry |
| Last-seen sequence | `watchExperiments` | none on first subscribe; after reconnect, the last sequence I actually received |

The local store path is a fallback so the page can open, even if that store is empty. I can point Store path at another real store folder, open any experiment id in that store, and attach a real pack snapshot and volume file.

### Data modes, labels, and safe defaults

The safe default is **real read-only** against the chosen real store path. Make the data mode unmistakable on every primary screen.

| Demo surface | Data mode | Safe default |
| --- | --- | --- |
| Experiment List | real read-only, or sandbox read after a sandbox switch | real read-only |
| Experiment Record | real read-only, or sandbox read | real read-only |
| Pack file view | real read-only, or sandbox read | real read-only |
| Seed Table | real read-only, or sandbox read | real read-only |
| Write History | real read-only, or sandbox read | real read-only |
| Event Feed | live `watchExperiments` on the current store path | live events from the current store |
| New experiment and other write forms | sandbox write only | hidden while real read-only |
| Fixture starter pack | labeled load into the sandbox only | off; first launch shows the real store |
| Diagnostics | read-only inspection of the current store path | real read-only |

- **REAL STORE — READ ONLY.** Persistent banner, full store path shown, no save buttons. This is the first screen.
- **SANDBOX — TEST WRITES.** Different banner color. Every saved row is marked **sandbox**. Sandbox uses its own store path. Switching back to real read-only hides the forms and reloads the real store, which sandbox writes must not change.
- **FIXTURE STARTER.** Allowed only as a labeled starter pack I can load into the sandbox. Fixture records never appear unlabeled inside the real store inspector. Fixture ids stay secondary to real store contents.
- **GENERATED TEST WRITE.** A sandbox save is a real durable write to the sandbox path. Label it sandbox. Do not pretend a fixture record was found in the real store.

I can switch Store path, Filter, Experiment id, and the sandbox write inputs. The demo must not generate chunks, draw a 3D preview, author a Biome Pack, or start Minecraft. A pack folder from `worldgen-files` and a volume file from `chunk-sampler` are just files I point at.

### Controls

Put these controls on the page, with the action each one performs:

- **Store path** sets the store every public call uses. Changing it reloads the list, record, write history, and event feed from that store.
- **Filter** narrows `listExperiments` by idea text. Clearing Filter restores the full list.
- **Experiment id** opens that record with `getExperiment`.
- **An experiment row** sets Experiment id and calls `getExperiment`.
- **Refresh** reloads the current list, open record, write history, and feed from the public reads.
- **Read-only / Sandbox write** switches between inspecting the current real store and writing labeled sandbox records on the sandbox path.
- **A pack file in the snapshot** calls `getPackSnapshotFile` and shows that saved file’s name, role hint if present, and contents.
- **A finished seed row** calls `getBlockVolume` for that seed’s volume id and shows seed, region, generation depth, block counts, and stored location.
- **A failed seed row** shows the saved reason naming experiment, seed, pack snapshot, and region.
- **A missing seed row** stays on the table as missing.
- **Save** (sandbox) calls `saveExperiment`. The form stays busy until the save is kept. Only then does the new row appear and Write History gain the next sequence number.
- **Save volume** (sandbox) calls `saveBlockVolume` with experiment id, seed, and volume file.
- **Declare seeds** (sandbox) calls `declareSeeds` and fills the Seed Table with every requested seed as missing until volumes or failures arrive.
- **Mark seed failed** (sandbox) calls `saveSeedFailure` and leaves other seeds unchanged.
- **Update notes** (sandbox) calls `updateNotes` and shows the saved notes.
- **Save session pointer** (sandbox) calls `saveSessionPointer`. No Minecraft window opens.
- **Retry same key** (sandbox) resubmits the last write with the same idempotency key so I can see the original experiment id or volume id return and the experiment count stay the same.
- **Load fixture starter** (sandbox) writes labeled fixture records through the public write functions. It is off until I click it.
- **Reset** and **Reset sandbox** — see reset behavior below.
- **Failure simulations** on Diagnostics, labeled **SIMULATION**.

### What I must see before, during, and after each action

- **Before any action:** REAL STORE — READ ONLY. Local store path. Empty Filter. Experiment Record says to pick an experiment. Write forms hidden. Event Feed subscribed with `watchExperiments`. If the real store is empty, show an empty list, not unlabeled fixture rows.
- **After changing Store path:** list, history, and feed come from that path. Empty remains a valid result.
- **After Filter:** matching idea rows only. Clearing Filter returns the full list.
- **After opening a row or typing an experiment id:** idea, notes, pack snapshot file list, Seed Table, session history pointers, and last sequence number from `getExperiment`.
- **After clicking a pack file:** saved file contents from `getPackSnapshotFile`.
- **After clicking a finished seed:** volume record from `getBlockVolume`.
- **After switching to sandbox:** SANDBOX — TEST WRITES. Write forms appear. Rows are marked sandbox.
- **During a sandbox save:** the form stays busy. Intermediate state is visible as accepted, queued, retrying, or durable. Do not jump from click to “saved” with no in-between. The new row appears only after the save is kept.
- **After a kept save:** experiment id, sequence number, saved pack file list, sandbox label, and a matching write-history line plus `watchExperiments` event.
- **After declare seeds:** every requested seed is on the table as missing.
- **After save volume / mark failed:** that seed becomes finished or failed. A seed left unsaved remains missing.
- **After save session pointer:** the record lists seed, world path, client or server, times, and outcome. No game window opens.
- **After switching back to real read-only:** forms hide. The real store list is unchanged.

Beside a successful open of a record, write one plain sentence such as: “This store kept this idea, this pack snapshot, and this seed table, and sequence N is the latest durable write for it.”

### Event feed

The Event Feed tab is the customer event feed, fed by `watchExperiments` on the current store path. I need these events, each with sequence number, store path, experiment id, time, and payload:

- `experiment-saved`
- `experiment-updated`
- `seeds-declared`
- `volume-saved`
- `seed-failed`
- `notes-updated`
- `session-pointer-saved`

Each line shows sequence number. A gap names the missing sequence range. After reconnect, the subscriber passes its last-seen sequence number; the store replays or reports the gap. Do not skip a sequence number silently.

The feed is the external contract. Diagnostics holds the internal telemetry. Those two lists stay separate.

Safe default: live events from the current store. A recorded fixture feed is allowed only if it is labeled as playback and cannot be mistaken for live `watchExperiments`.

### Failure simulations

On Diagnostics, give me labeled simulations I can turn on for one run, then turn off. Each simulation uses the public functions and explains the result on the record, write history, or event feed:

- **Unknown experiment id** — `getExperiment` or a sandbox attach-write with an id that never existed. Permanent failure names store path and experiment id.
- **Missing pack snapshot folder** — sandbox `saveExperiment` with a folder that does not exist. Permanent failure names store path, idea, and pack snapshot folder. No experiment row appears.
- **Missing volume file** — sandbox `saveBlockVolume` with a missing volume path. Permanent failure names experiment id, seed, and volume record.
- **Unknown volume id** — `getBlockVolume` with an id that was never saved. Permanent failure names the volume id.
- **Missing pack file** — `getPackSnapshotFile` with a file that is not in the snapshot. Permanent failure names experiment id and file name.
- **Idempotent retry** — resubmit the same write with the same idempotency key. The original id returns. A second experiment is not created.
- **Overlapping writes** — submit two sandbox saves without waiting. Both are accepted and kept. I am not asked to serialize them.
- **Transient disk failure** — a busy or interrupted write retries with backoff bounded by time, then becomes durable or reports a named transient-exhausted failure. The accepted record is not dropped.
- **Permanent disk failure** — names store path, experiment id, record kind, and time range.
- **Crash during save** — kill or simulate process death after accept and before durable write. On restart the store finishes the held save or reports a permanent error naming the experiment and record.
- **Background compaction during save or read** — customer save and read still finish. No record disappears.
- **Sequence gap** — the write history and event feed show the missing number as a gap, not a skipped line.
- **Watch reconnect** — pause or drop the subscriber, then resubscribe with last-seen sequence. Replay or a named gap appears.
- **Sandbox isolation** — sandbox writes never change the real store path.

Simulations stay labeled SIMULATION. A simulation must not mutate the real store unless I have switched Store path to a disposable copy and the simulation is clearly labeled. After a simulation, Reset or a new action should still work.

Permanent versus transient must be visible. Transient cases show retrying. Permanent cases name what failed.

### Reset behavior

**Reset** returns the factory floor to a known starting point without destroying my real work:

- Restore mode to REAL STORE — READ ONLY.
- Restore Store path to the local real experiment store, Filter to empty, and Experiment id to none.
- Clear the open record, write forms, current event-feed view, and Diagnostics view.
- Hide sandbox forms.
- Leave the real store contents, sandbox store contents, pack folders, and volume files on disk.
- Do not delete a real experiment. The default Reset is not a store wipe.

**Reset sandbox** is a separate, labeled action that clears only the marked sandbox store path, after I confirm. It does not touch the real store.

After Reset I should be able to run the click-through tour again from REAL STORE — READ ONLY.

### Secondary diagnostics

Diagnostics is the secondary tab. It shows write-queue depth, current retry and backoff delay, last transient error, compaction or index state, last idempotency key, last sequence number, raw event payloads, and a telemetry log. I can select an experiment id, copy a store path, and see whether background work waited for customer work.

Telemetry explains what the package did: save accepted, save durable, save retrying, save permanently failed, queue wait time, bytes copied for a pack snapshot or volume, compaction started and finished, subscription replay or gap report. Telemetry never replaces the Experiment List or the open record.

### Agent companion

`demo-agent` is part of this customer request, still inside the package. It uses the same focus inputs as flags and the same public functions. Safe default: real store path, read-only, empty filter. It prints experiment rows, one full record, pack file contents, volume record, and write history as text or JSON. Sandbox writes through `demo-agent` stay on the marked sandbox path. I should be able to list and load the same records I see in the inspector, with no browser.

### Customer-first behavior I will try

I will open the demo with both production apps closed and expect the real store to list. I will submit two sandbox saves without waiting and expect both kept. I will retry a save with the same idempotency key and expect the original experiment id. I will declare eight seeds, save six volumes, mark one seed failed, and expect one seed to stay missing. I will save while compaction is simulated and expect the save to finish. I will switch back to real read-only and expect the real store to be unchanged.

### What this demo leaves to other products

This factory floor lists, opens, and sandbox-writes Experiments. Fast Preview Lab invents ideas, draws the 3D preview, and decides when to save. Minecraft Lab starts the game. worldgen-files writes the Biome Pack. chunk-sampler generates the Block Volume. The inspector is enough for me to see which records this store actually kept.

### Click-through I will run

1. Launch `make -C packages/datastore/experiment-store demo`. Experiments opens in REAL STORE — READ ONLY on the local store path. The list shows saved experiments, or an empty list. Write forms are hidden.
2. Point Store path at another real store if desired. Type part of an idea into Filter. The list narrows. Clear Filter and the full list returns.
3. Click an experiment row, or type its Experiment id. The record fills with the idea, pack snapshot, notes, Seed Table, and session history pointers, plus the one-sentence explanation.
4. Click a pack file. The record shows that file’s saved contents.
5. Read the Seed Table. Finished seeds show a saved volume I can open. A failed seed names the reason. A missing seed stays missing.
6. Open Write History. Each save has a sequence number. A gap stays visible. The latest successful save matches the open record.
7. Open Event Feed. Live `watchExperiments` lines match those writes, with sequence numbers.
8. Switch to Sandbox write. The banner changes to SANDBOX — TEST WRITES. Type a new idea, point Pack snapshot at a real pack folder, add a note, and click Save. The form stays busy until the save is kept. Then the new row appears, marked sandbox, and Write History gains the next sequence number.
9. Open the new experiment. Declare seeds `1` through `8`. Save a real seed and volume file as finished, and mark another seed failed. The table updates. A seed left unsaved remains missing.
10. Retry the same save with the same idempotency key. The original experiment id returns. Update notes. Save a session pointer with a world path and outcome `stopped`. No Minecraft window opens.
11. Switch back to Real store — read-only. Sandbox forms hide. The real store list is unchanged.
12. Open Diagnostics, run a labeled simulation, then Reset. Safe defaults return. Real and sandbox files stay unless I used Reset sandbox.
13. Run `demo-agent` against the same store path and read the printed list and one record without the page.

After that tour I should know which experiments this store actually saved, which seeds finished, failed, or are missing, that a write stays until it is durable, and that the same records are available without the page.

### What this customer does not request

- Generating Block Volumes or running seed sweeps
- Drawing a 3D preview or writing a PNG
- Writing or explaining a Biome Pack
- Starting Minecraft or owning live session processes
- A second Fast Preview Lab Experiments screen inside this package
- Hidden demo-only APIs that production customers cannot call
- Writes against the real store from this demo

If a public function, event, or failure named in the package spec cannot be exercised here, the demo is incomplete.

### Acceptance

This request is met when I can launch the package-local demo, operate every public operation above with representative inputs, see outputs, intermediate state, failures, and explanations, inspect a real store read-only, write only to a marked sandbox, and do that work with Fast Preview Lab and Minecraft Lab closed.

## 3. Producer response

This store accepts the Isolation Demo as the standing human and agent customer of `packages/datastore/experiment-store`. The demo is the package-local factory floor. It calls the same public functions Fast Preview Lab and Minecraft Lab call. It does not keep a second private database, and it does not launch either production app.

Phase 06 implements this response. This section is the planned contract. Implementation specs stay `Spec Status: unresolved` until that work is built and validated.

### Integration this producer will provide

- Two launch commands, both package-local:
  - `make -C packages/datastore/experiment-store demo` starts the local web store inspector. The command prints the URL. First implementation uses `http://127.0.0.1:8766/` unless that port is taken.
  - `make -C packages/datastore/experiment-store demo-agent` runs the same focus inputs and public functions from the terminal, with no browser. Safe default: production store path, read-only, empty filter. Sandbox writes stay on the marked sandbox path.
- Runtime: desktop browser, about 1280×800 or wider, landscape. This is a local web page plus the callable Node library, not an iPhone, SwiftUI, or Xcode target.
- Every inspector control and every `demo-agent` flag calls the public store library. The demo does not reimplement save, list, load, seed-table accounting, pack-file copy, volume storage, write-log sequencing, event replay, idempotency, or queueing.

Default paths this producer publishes:

| Path | Value | Who uses it |
| --- | --- | --- |
| Production store | `<repository-root>/.local/experiment-store` | Real-store inspection. Fast Preview Lab and Minecraft Lab also open this path. |
| Sandbox store | `<repository-root>/.local/experiment-store-sandbox` | Isolation Demo test writes only. |
| Caller override | any caller-chosen `storePath` | Tests and a founder who points Store path at another real store. |

The demo first launch uses the production path in **REAL STORE — READ ONLY**. Sandbox writes never change that production path. Fixture starter records load only into the sandbox, after a labeled click.

### Accepted demo requests

**Screens.** Experiments (default), Write History, Event Feed, and secondary Diagnostics. Event Feed is a separate tab fed by `watchExperiments`. Diagnostics holds queue depth, retry, compaction, telemetry, and labeled simulations.

**Focus inputs.** Every input named in the customer request is accepted, including Failure reason, Idempotency key, and Last-seen sequence. Changing Store path reloads list, record, write history, and event feed from that path. Empty Filter lists every experiment. An empty real store shows an empty list.

**Public operations the demo will exercise.** `listExperiments`, `getExperiment`, `getPackSnapshotFile`, `getBlockVolume`, `listWriteHistory`, `watchExperiments`, `getStoreDiagnostics`, and, in sandbox mode only, `saveExperiment`, `saveBlockVolume`, `declareSeeds`, `saveSeedFailure`, `updateNotes`, `saveSessionPointer`.

**Data modes.** Real read-only is the safe default, with a persistent **REAL STORE — READ ONLY** banner and the full store path. Sandbox write uses a different banner color, **SANDBOX — TEST WRITES**, marks every saved row **sandbox**, and uses the sandbox path. Switching back hides write forms and reloads the real store.

**Write behavior the operator will see.** A sandbox Save stays busy until the store has kept the record. Intermediate state is visible as accepted, queued, retrying, or durable. The new row appears only after the save is kept. Retry same key resubmits the last write with the same idempotency key and returns the original experiment id or volume id. Overlapping sandbox saves are accepted and kept; the operator is not asked to serialize them.

**Seed Table.** Declare seeds leaves every requested seed missing. Save volume marks that seed finished and lets the operator open `getBlockVolume`. Mark seed failed names experiment, seed, pack snapshot, and region. A seed left unsaved stays missing.

**Session pointer.** Sandbox `saveSessionPointer` records seed, world path, client or server, times, and outcome. No Minecraft window opens.

**Events.** Event Feed shows `experiment-saved`, `experiment-updated`, `seeds-declared`, `volume-saved`, `seed-failed`, `notes-updated`, and `session-pointer-saved`, each with sequence number, store path, experiment id, time, and payload. The first durable sequence number in a store is `1`. A gap names the missing sequence range. Reconnect passes last-seen sequence; the store replays missed durable events or reports the gap.

**Failure simulations.** Diagnostics provides the labeled SIMULATION list from the customer request: unknown experiment id, missing pack snapshot folder, missing volume file, unknown volume id, missing pack file, idempotent retry, overlapping writes, transient disk failure, permanent disk failure, crash during save, background compaction during save or read, sequence gap, watch reconnect, and sandbox isolation. Permanent versus transient stays visible. Simulations stay labeled. A simulation does not mutate the production store unless Store path has been switched to a disposable copy.

**Reset.** Reset restores REAL STORE — READ ONLY, the production store path, empty Filter, and no open experiment. It clears the inspector view. It leaves real store contents, sandbox contents, pack folders, and volume files on disk. Reset sandbox is a separate labeled action that clears only the sandbox path after confirmation.

**Agent companion.** `demo-agent` prints list rows, one full record, pack file contents, a volume record, and write history as text or JSON. Store records stay inspectable without a browser. No PNG is required.

**Explanation sentence.** After a successful open, the record shows one plain sentence such as: “This store kept this idea, this pack snapshot, and this seed table, and sequence N is the latest durable write for it.”

### Rejected demo requests

- Writes against the production store path from this demo. Test writes use the marked sandbox path.
- Demo-only APIs that production customers cannot call, including a private inspector database.
- Generating Block Volumes, drawing a 3D preview, writing a PNG, authoring or explaining a Biome Pack, or starting Minecraft.
- A second Fast Preview Lab Experiments screen inside this package.
- Unlabeled fixture rows inside the real store inspector.
- A default Reset that wipes the real store.

### Tradeoffs

- The inspector is a store inspector, not a second workbench. Pack folders and volume files are files the operator points at. That keeps the factory floor able to run with both production apps closed.
- Sandbox isolation uses a second store path rather than a write flag on the production path. Real versus sample data stays visually unmistakable, and a sandbox reset cannot delete founder work.
- Failure simulations are injectable test hooks on Diagnostics. Production apps call the same public functions; they do not need the simulation panel.
- `getStoreDiagnostics` is a public read used by Diagnostics. Hashes, queue ids, and retry counts stay on that secondary tab.

### Open questions

- `worldgen-files` has not yet frozen the inventory function name this store will call on `saveExperiment`. This store will inventory a completed pack before copy and will not blind-copy a folder. Phase 06 of this store uses the name `worldgen-files` publishes.
- `chunk-sampler` has not yet published the volume-file extension, `formatVersion`, hash algorithm, or fixture path. Sandbox Save volume will accept a file that `readVolumeFile` can load. Phase 06 of this store uses that published format and fixture.

### Acceptance this producer will meet

The Isolation Demo request is met when Phase 06 can launch the package-local inspector and `demo-agent`, operate every public operation above with representative inputs, show outputs, intermediate state, named failures, and explanations, inspect a real store read-only, write only to the marked sandbox, and do that work with Fast Preview Lab and Minecraft Lab closed.
