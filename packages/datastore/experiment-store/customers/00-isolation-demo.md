# Customer: isolation demo

Standing human customer for `packages/datastore/experiment-store`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

I am the founder or a developer sitting at this development machine. I want to operate `packages/datastore/experiment-store` by itself: list saved experiments, open a record, attach seed results, watch writes become durable, and see failures with names, without launching Fast Preview Lab or Minecraft Lab.

This Isolation Demo is the package factory floor. It is package-local, one runnable target inside this package, and it stays proportional to a store inspector. It proves `saveExperiment`, `saveBlockVolume`, `getExperiment`, `listExperiments`, and `watchExperiments` by calling the same public interfaces production customers call. Persistence and concurrency stay inside the package. Launching this demo requires only this package.

Phase 03 left the producer-understanding section as a placeholder. This request is grounded in the package README, the initial stub spec, the slice-up Isolation Demo for this store, and the harness factory-floor standard.

### Launch, runtime, and first screen

- **Launch command:** `make -C packages/datastore/experiment-store demo`
- **Runtime:** package-local local web server. Human surface is a desktop browser page. Layout is responsive around a desktop viewport; orientation is unconstrained. Store records stay inspectable without a browser through the same callable interfaces an agent can use; the page is the human path.
- **Project shape:** a demo target or example inside this package.
- **First screen:** the store inspector, already pointed at the safe default store path, already in **Real read-only**, with the Experiment List loaded and the Experiment Record waiting for a row.

I need to leave knowing: which experiments are actually saved, which seeds finished or never arrived, whether a write is still being kept until it is durable, and what a failure named.

### Public interfaces the demo must exercise

Every control on the page maps to one of these public calls. Representative inputs, outputs, intermediate state, failures, and a short explanation sit on the same screen.

| Operation | Representative inputs | What I must see after the call |
| --- | --- | --- |
| `listExperiments` | store path, optional filter | experiment rows: idea text, save time, seed-status summary such as “6 of 8 seeds finished” |
| `getExperiment` | store path, experiment id | full record: Biome Idea, pack snapshot file list, notes, Seed Table, any preview notes and session-history pointers the record already holds |
| `saveExperiment` | store path, idea, pack snapshot, notes | returned experiment id only after the save is kept; busy state until then |
| `saveBlockVolume` | store path, experiment id, seed, volume record | returned volume id only after the save is kept; Seed Table row updates to finished or failed |
| `watchExperiments` | store path, subscription | live saved / updated events with sequence numbers; a gap stays visible |

If the producer later adds reads or writes for preview notes or session-history pointers, those calls belong on this same inspector. Until then, showing those fields on `getExperiment` is enough.

The demo subscribes with `watchExperiments`. Event payloads must match what Fast Preview Lab and Minecraft Lab would rely on: experiment id, operation, sequence number, and whether the write is saved or updated.

### Screens and layout

One desktop store-inspector page, with one secondary disclosure. Fixture picking stays a control on that inspector. The list, record, and Seed Table stay the main view.

**Focus Bar (top)**

- **Store path** — real folder the inspector reads. Fallback default: the local experiment store.
- **Filter** — idea-text filter for `listExperiments`. Empty lists all experiments.
- **Experiment id** — opens that record with `getExperiment`.
- **Data mode** — **Fixture**, **Generated**, **Real read-only**, **Sandbox write**. Safe default: **Real read-only**.
- **Refresh** — reloads the list from the current store through `listExperiments` / `getExperiment`.
- **Reset** — see reset behavior below.

**Experiment List (left)**

Each row is one saved experiment from the chosen store: idea, time saved, seed-status summary. Clicking a row sets Experiment id and opens the record.

**Experiment Record (right)**

Until a row is opened: “pick an experiment.” After open: idea, pack snapshot files, notes, Seed Table. Each seed row shows finished, failed, or missing, plus volume status. A missing seed stays on the table so a gap is visible. Clicking a pack file shows that saved file’s name, role, and contents.

**Write History (below the record)**

Durable save order from `watchExperiments`. Each line has a sequence number. A gap in the sequence stays visible.

**Sandbox forms (Sandbox write only)**

- **New experiment:** idea, pack snapshot path, notes, **Save** → `saveExperiment`. The row appears only after the save is kept.
- **Save volume:** experiment id, seed, volume record, **Save volume** → `saveBlockVolume`.

**Event feed**

A live strip of the same `watchExperiments` events another package can subscribe to. This is the customer-visible stream. Diagnostics stay in the secondary disclosure.

**Diagnostics (secondary disclosure)**

Hashes, record versions, call timings, queue depth, retry state, last compaction/retention activity, raw event payloads, and internal debug logs. These explain what the store did, beside the list, record, and Seed Table.

### Data modes, fixtures, and safe defaults

Label every view with the active mode: fixture catalog, generated session data, labeled sandbox records, or the real retained store.

| Mode | What it shows | Writes | Default use |
| --- | --- | --- | --- |
| **Fixture** | bundled sample experiments, pack snapshots, and volume records shipped with the demo | fixture store only | first tour when I want a known catalog |
| **Generated** | synthetic experiment ids, ideas, pack snapshots, and volume records created by the demo for this session | generated/sandbox store only | load tests of list, save, and watch without Minecraft |
| **Real read-only** | the real store at Store path | none | **safe default** |
| **Sandbox write** | labeled sandbox records | sandbox store, or explicitly marked sandbox writes | prove `saveExperiment` and `saveBlockVolume` without touching the real retained catalog |

Safe defaults:

- Store path: local experiment store.
- Data mode: Real read-only.
- Filter: empty.
- Experiment id: none until I open a row.
- Idea, notes: empty until typed.
- Pack snapshot: none until I point at a pack folder. Fixture pack is the fallback only in Fixture or Generated mode.
- Seed: none until typed. Fixture seed `42` only in Fixture or Generated mode.
- Volume record: none until I point at a volume file. Fixture volume only in Fixture or Generated mode.
- Writes never land on the real store unless I leave the default and choose an explicitly labeled sandbox or write mode. Real-data mutations stay off by default.

I must be able to point Store path at another real store folder, open any experiment id in that store, and attach a real pack snapshot and volume file. Fixture and generated data are fallbacks for the tour. Store path, experiment id, pack snapshot, and volume file remain settable to real subjects.

Pack snapshots and volume records enter as files or as fixture/generated records, then move through the store’s public save and read calls. Generation, vanilla biome reading, and session start stay with the packages that own those jobs.

### Controls and what happens

- **Store path** — point the inspector at a real store, the fixture store, or the sandbox store. Changing it reloads the list for the current mode.
- **Filter** — `listExperiments` with idea text; clearing Filter restores the full list.
- **Experiment id / row click** — `getExperiment`; record, snapshot files, notes, and Seed Table fill.
- **Pack file in the snapshot** — show that saved file’s name, role, and contents.
- **Seed row** — show whether that seed’s Block Volume was saved, failed, or never arrived.
- **Save** — `saveExperiment`. Form stays busy until the save is kept. Then the new row appears and Write History gains the next sequence number.
- **Save volume** — `saveBlockVolume`. Seed Table updates. A seed left unsaved remains missing.
- **Refresh** — reread through the public list/get calls.
- **Data mode switch** — change subject and write rights. Switching back to Real read-only hides sandbox forms. The real store list stays unchanged by sandbox writes.
- **Reset** — described below.
- **Simulate failure** — described below.
- **Diagnostics disclosure** — open hashes, versions, timings, retries, and debug logs.

Representative tour inputs I expect to be able to type or pick:

- Idea: `hills a bit steeper and closer than vanilla hills, grass on top`
- Notes: `first hill guess`
- Seed: `42`, then `43`
- Filter: `hill`
- Pack snapshot: a real pack folder, or the fixture pack in Fixture mode
- Volume record: a real volume file, or the fixture volume in Fixture mode

### Intermediate state, explanations, and failures

While a save is in flight, the form stays busy and the record shows **accepted / queued / saving / kept**. Background compaction or retention must not reject that save. The busy state stays until the public call reports kept or a permanent failure.

A successful save is kept. A transient failure holds the request and retries with backoff bounded by time; the page says it is retrying and why. A permanent failure names the experiment id and the record that failed. Loss is never silent.

When a seed is missing from a sweep, the Seed Table keeps that seed as **missing**. When `watchExperiments` skips a sequence number, Write History keeps the gap visible and the event feed prints the gap.

Every public-call result gets a short plain-language explanation next to it: what was saved, which experiment id came back, why a seed is missing, why a write is still retrying, or why a read found no record.

Failure simulations I need on the inspector, each clearly marked as a simulation:

- missing or unreadable store path
- unknown experiment id
- pack snapshot path that cannot be read
- volume record that cannot be read
- transient save failure that then retries and keeps
- permanent save failure that names experiment id and record
- seed left unsaved so the Seed Table shows missing
- simulated sequence gap on `watchExperiments`
- overlapping `saveExperiment` / `saveBlockVolume` / `getExperiment` while diagnostics show compaction or retention running, proving customer reads and saves still complete
- store path switched mid-watch, so the event feed stops and resubscribes without leaking events from the previous store

Simulations must go through the same public interfaces or through package test hooks those interfaces already honor. A simulated kept save must still be a save the store actually kept.

### Reset behavior

**Reset** returns the demo to a known starting point for the current data mode:

- Real read-only: clear Filter, clear Experiment id, close the open record, clear Write History and the event feed, resubscribe `watchExperiments` on the current Store path, hide diagnostics. Real records stay.
- Fixture: restore the bundled fixture catalog, then the same UI clear as above.
- Generated: drop this session’s generated records, then the same UI clear.
- Sandbox write: clear sandbox records created by this demo session, hide sandbox forms, switch back to Real read-only, then the same UI clear. Real retained experiments stay.

Reset leaves the real local experiment store in place. A separate, explicitly labeled sandbox-clear control may exist inside Sandbox write; it must say that it touches sandbox records only.

### Walkthrough I need to be able to complete alone

1. Launch with `make -C packages/datastore/experiment-store demo`. The page opens in Real read-only on the local store path. The list shows saved experiments, or an empty-store explanation if none exist.
2. Point Store path at another real store, or switch to Fixture to load the sample catalog. Filter by `hill`. Clear Filter.
3. Open an experiment by row click or Experiment id. Read idea, pack snapshot, notes, and Seed Table. Open one pack file.
4. Confirm finished seeds show a saved volume and a missing seed stays missing.
5. Read Write History. Sequence numbers are visible. The latest successful save matches the open record. The event feed shows the same `watchExperiments` events.
6. Switch to Sandbox write. Type the hill idea, point Pack snapshot at a real or fixture pack, add a note, Save. Wait until kept. The new row and next sequence number appear.
7. Open the new experiment. Save volume for seed `42` as finished and seed `43` as failed. Leave another seed unsaved and confirm it stays missing.
8. Run one transient-retry simulation and one permanent-failure simulation. The first keeps the save; the second names the experiment id and record.
9. Open Diagnostics, confirm timings, retries, and compaction state, then close it.
10. Reset. Sandbox rows are gone, Real read-only returns, and the real store list is unchanged.

This tour is the customer acceptance check for the factory floor: I can operate every primary store interface, see inputs and outputs, see intermediate and failed states, and explain what the store kept.

### Scope of this request

This request stays on the store inspector: list, open, save, attach volumes, watch writes, simulate store failures, and reset the demo session. Fast Preview Lab and Minecraft Lab remain the production apps. Minecraft runtime prep, generation, drawing, and session start stay with the packages that own those jobs. Diagnostics stay secondary. Public store interfaces stay the only persistence path the demo uses. Real-store writes stay off by default.

If a later spec expands the store’s public interface, this inspector should add those calls on the same page.

## 3. Producer response

Placeholder. Phase 05 fills this section.
