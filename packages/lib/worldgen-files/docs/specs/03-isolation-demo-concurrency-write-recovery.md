Depends On: 01-vanilla-cache-list-read-explain-inspect.md, 02-write-biome-pack.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:04Z
Product: packages/lib/worldgen-files

# 03 — Isolation Demo, demo-agent, concurrency, and write-recovery proofs

This work order builds the package-local Isolation Demo and `demo-agent`, then proves concurrency and write recovery against the real package paths from `01-vanilla-cache-list-read-explain-inspect.md` and `02-write-biome-pack.md`.

The demo calls the public package functions. It does not reimplement pack reading, card building, guess notes, role labels, missing-reference checks, write queueing, hashing, or failure objects.

This package consumes no other package in the selected slice. Cross-product spec dependencies: none.

## Isolation Demo

The Isolation Demo is a separately launchable factory-floor UI for this package. It is not another product, UI package, or Phase 03 agent. A founder or developer launches it to operate the package without Fast Preview Lab or Minecraft Lab. It is a customer and a runnable target inside this package.

This lib package owns no production screens. Fast Preview Lab owns Vanilla Biomes, New Idea, Preview, Seed Sweep, Experiments, and Setup. Minecraft Lab owns Start Session, Session Status, and Runtime Setup. Those apps call this package. The screens below belong only to the Isolation Demo.

### Runtime, device, and launch

This project is a desktop Minecraft Java workshop, not an iOS app. The Isolation Demo is a local web page served from this package.

| Item | Choice |
| --- | --- |
| Runtime | Local web server plus a desktop browser |
| Project shape | Package-local demo under `packages/lib/worldgen-files/isolation-demo/`, started by the package Makefile or equivalent script |
| Device / viewport | Desktop browser, 1280×800 or larger. Layout stays usable down to 1024 px wide |
| Orientation | Landscape / desktop. Portrait phone layout is out of scope |
| Launch command | `make -C packages/lib/worldgen-files demo` |
| Agent command | `make -C packages/lib/worldgen-files demo-agent` |
| First URL | `http://127.0.0.1:8766/` unless that port is taken |
| Headless companion | The same operations are callable from `demo-agent` or the language API. Pack files and biome cards are the agent-readable output. No PNG is required |

`demo` prints the URL. The demo stays usable when Fast Preview Lab and Minecraft Lab are absent.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | every operation | current targeted release recorded by the local vanilla cache; first implementation `26.4.1` unless the cache records another installed release |
| Pack folder | every read, and `writeBiomePack` destination when the operator chooses a real folder | local vanilla cache for reads; sandbox folder for writes |
| Write destination | `writeBiomePack` | package-local sandbox folder |
| Biome name | `readVanillaBiome`, `writeBiomePack` base, `explainBiomePack` | empty until the operator picks or types one. Windswept hills is a suggested first pick, not a silent default |
| Biome Idea | `writeBiomePack` | empty until typed |
| Base biome | `writeBiomePack` | the biome currently on the card, or empty |
| Namespace | `writeBiomePack` | `workshop`, still editable |
| Relative path | `readPackFile` | empty until a file chip or written file is clicked |

The vanilla cache and sandbox folder are fallbacks. The operator can point Pack folder at another extracted vanilla tree or at a custom pack, change Minecraft version, and choose any biome name in that pack.

### Screens and tabs

The demo opens one desktop page with a **Workbench** tab and a secondary **Diagnostics** tab. Workbench is the default.

#### Workbench tab

**Data mode:** deliberate switch.

- Reads default to **real read-only** against the vanilla cache or the chosen pack folder.
- Writes default to **sandbox write**.
- A **SAMPLE** fixture mode exists only as a clearly labeled fallback when the vanilla cache is missing and the operator chooses to inspect a sample card. SAMPLE is never the safe default.
- A visible banner states the current mode in words: `REAL READ-ONLY`, `SANDBOX WRITE`, `REAL WRITE`, or `SAMPLE`. Real and sample data use different banner colors and the words REAL or SAMPLE on every card and file list. Sandbox writes also show `SANDBOX` on Pack Result.

Safe default on open: targeted Minecraft version, Pack folder at the vanilla cache, Write destination at the sandbox, biome name empty, idea empty, namespace `workshop`, banner `REAL READ-ONLY`, with the sandbox prepared for the next write. If the cache is missing, the page still opens, names `vanilla-cache-missing` with the version and expected folder, and offers SAMPLE only after the operator chooses it.

**Question this tab answers:** Given this Minecraft version, pack folder, and biome name, what is this biome as a whole place, and given this idea, which pack files did `writeBiomePack` write?

**What appears**

Across the top, the **Focus Bar**: Minecraft version, Pack folder, Biome name, and the mode banner.

On the left, **Vanilla Biomes**: search field and a list of biome names and short labels from the chosen pack.

In the center, **Biome Card**: empty until a biome is chosen, then the whole place in plain language, with a **Files** strip of contributing file chips.

On the right, **Idea Bench**: “Describe the biome,” optional Base biome, **Write pack**, **Explain pack**, **Inspect pack**, **Clear**. Below that, **Pack Result**, empty until a write, explain, or inspect.

A **File Role** side panel opens when a file chip or written file is clicked.

A thin status line shows version, pack folder, and biome name.

A live event feed is visible on Workbench. Each line shows sequence number, time, operation, and payload. A gap names the missing sequence range. The function return value remains the source of truth: a missed event still leaves the result object on screen, and Explain pack can re-read the folder.

**Main controls and what changes after the main action**

- Changing Minecraft version, Pack folder, or Biome name reloads the subject. The biome list refills. The card reloads when a biome name is set.
- Search filters the biome list by name or label.
- Clicking a biome row sets Biome name, fills the Biome Card and Files strip.
- Clicking a file chip opens the File Role panel and highlights the matching card section.
- **Write pack** calls `writeBiomePack` into the sandbox or the chosen real write folder. Pack Result fills with written files and guess notes. The banner stays `SANDBOX WRITE` unless the operator switched the destination to a real folder, in which case the banner reads `REAL WRITE`.
- **Explain pack** calls `explainBiomePack` on Pack Result’s folder, or on the current Pack folder if Pack Result is empty. Each file gets a role label. A missing reference is named and the write stays marked failed.
- **Inspect pack** calls `inspectPack` on the current Pack folder or Pack Result folder, with biome name optional. Pack Result shows loadable, completeness, hash, missing references, and `waitedForWrite`.
- **Use as pack folder** copies the current Write destination into Pack folder, then reloads the list.
- **Clear** empties the Idea Bench and Pack Result. The vanilla card stays.
- **Reset** restores safe defaults and clears session panels. Sandbox files stay on disk. **Clear sandbox** is a separate labeled action.
- Diagnostics **SIMULATION** controls prove named failures without changing the vanilla cache.

While a list, read, write, or explain is running, Workbench shows the human status: listing, reading, writing, or explaining. A second Write pack stays accepted and queued. Callers are not asked to serialize.

On failure of any call, name the folder, biome, or missing id when known, and keep the last successful card or pack visible until Clear or Reset.

**After each successful call, show one plain sentence:**

- After `listVanillaBiomes`: “These biome names came from this pack folder for this Minecraft version.”
- After `readVanillaBiome`: “This card is the whole place those files describe for this biome.”
- After `writeBiomePack` succeeds: “These files are the pack this idea wrote, and the guess notes say how the idea was turned into them.”
- After `explainBiomePack`: “These files contribute those parts of the biome, and loadable is true only when the referenced ids are present.”

**Click-through tour**

1. The page opens with the fallback Minecraft version and vanilla cache. The biome list fills from that cache. The Biome Card and Pack Result are empty. The banner reads `REAL READ-ONLY`. If the cache is missing, the page names that setup gap and offers SAMPLE only after opt-in.
2. Type “hill” in Search. The list narrows to hill biomes. Click **windswept hills**, or type `minecraft:windswept_hills`.
3. The Biome Card fills with the whole place: hill shape, grass and stone colors, weather, surface blocks, trees and other features, cave carvers, spawn settings, 3D geometry, and generation notes. The Files strip shows the biome file plus the noise, density, and material-rule files.
4. Click the density-function chip. The side panel says this file contributes the 3D block geometry of the hills. The hills section of the card highlights.
5. Click the material-rule chip. The side panel explains the surface blocks. The surface section highlights.
6. Type “hills a bit steeper and closer than vanilla hills, grass on top.” Leave Base biome on windswept hills.
7. Leave the sandbox destination. Click **Write pack**. Pack Result fills with the new pack files and guess notes. The banner reads `SANDBOX WRITE`. The event feed prints `pack-written`.
8. Click one written file. The side panel shows that file’s contents and the part of the new biome it is meant to create.
9. Click **Explain pack**. Each written file gets a role label. If a referenced feature is missing, Pack Result names it and marks the write failed.
10. Click **Inspect pack**. Pack Result shows loadable, completeness, hash, missing references, and `waitedForWrite`.
11. Click **Clear**. Idea Bench and Pack Result empty. The windswept hills card stays so the vanilla biome and the invented pack can still be compared.

#### Diagnostics tab

**Data mode:** real read-only for live events and telemetry from the current demo process. Fixture events appear only if the operator loads a labeled SAMPLE session.

**Question this tab answers:** What did the package just do, which events could another package rely on, and which internal timings and file paths explain the last result?

**What appears:** event feed, telemetry log, last failure object, active folders, Minecraft version, and whether the vanilla cache was found.

**Main controls:** filter by operation name, copy last result JSON, clear the on-screen log. Clearing the log does not cancel a write.

**After the main action:** the log shows list, read, write, explain, inspect, and read-file calls with duration and outcome. Events appear in order.

Secondary tools stay on this tab: hashes of written files, schema version, timings, raw JSON, retry attempts and backoff delay, guess-note count, uninterpreted phrases. They do not replace the Workbench input and output.

### Public operations the page and demo-agent both call

- `listVanillaBiomes`
- `readVanillaBiome`
- `writeBiomePack`
- `explainBiomePack`
- `readPackFile`
- `inspectPack`
- `getVanillaCacheStatus`
- `getVanillaGenerationSource`

Hidden demo-only APIs that production customers cannot call are forbidden.

### Failure simulations

On Diagnostics, labeled **SIMULATION**, turn on for one run, then turn off:

- **Missing vanilla cache** — list and read name `vanilla-cache-missing`, the version, and the expected folder. SAMPLE stays opt-in.
- **Missing pack folder** — point Pack folder at a path that does not exist. Permanent failure names the folder.
- **Biome not found** — type a biome id that is absent. Permanent failure names the biome and the folder.
- **Empty idea** — click Write pack with an empty idea. Permanent failure names `idea-empty`.
- **Write into the vanilla cache** — point Write destination at the vanilla cache. Permanent failure names `destination-read-only`. The cache stays unchanged.
- **Missing referenced feature** — write or explain a pack that names an absent feature or density function. The result stays failed, `loadable` is false, and the missing id is named. Written files stay inspectable.
- **Write incomplete** — interrupt a write, or load a labeled incomplete sandbox folder. The result names files that landed and files that did not.
- **Path outside the pack** — ask `readPackFile` for `../` or another path outside the pack folder. Permanent failure names the path.
- **Version mismatch** — read a pack whose format does not match the chosen Minecraft version. Permanent failure names version and folder.
- **Overlapping writes** — click Write pack twice in a row on the same destination. Both writes are accepted; the second is queued; the later idea is the folder’s later result.
- **Read during write** — list, inspect, or explain the sandbox while a write to that folder is in flight. The package waits or returns the last complete pack and says which.
- **Transient IO busy** — a brief filesystem busy state retries with backoff bounded by time, then succeeds or returns the named transient failure.
- **Event-sequence gap** — drop or pause the subscriber, then show the missing sequence range. The Workbench result object stays complete.
- **Sandbox cleanup during a write** — cleanup yields; the write still finishes or fails with a named reason; the caller-chosen destination stays in place.

Simulations stay labeled SIMULATION. A simulation leaves the real vanilla cache intact. After a simulation, Reset or a new list should still work.

Permanent versus transient must be visible. Transient cases show retrying. Permanent cases name folder, biome, path, or missing id when those exist. Every write is saved, or held and retried until saved, with a named reason if a permanent failure stops it.

### Reset behavior

**Reset** returns the factory floor to a known starting point and keeps real work in place:

- Restore focus inputs to the safe defaults: targeted Minecraft version, vanilla cache as Pack folder, sandbox as Write destination, biome name empty, idea empty, namespace `workshop`.
- Clear Biome Card, Files strip, Idea Bench, Pack Result, File Role panel, Workbench status line extras, and the current event feed.
- Restore the banner to `REAL READ-ONLY`.
- Leave the vanilla cache, any real pack folder, and any REAL WRITE destination on disk.
- Leave sandbox pack files on disk. A labeled **Clear sandbox** action, separate from Reset, is how the operator empties the sandbox.
- If a write is queued or running, Reset waits for that write to finish or names the incomplete result, then clears the session UI. Callers are not asked to cancel by serializing.

After Reset the click-through tour can run again from REAL READ-ONLY, empty biome name, sandbox write destination.

## Agent path for the demo

An agent can set the same focus inputs, call the same functions, and read the biome card, pack files, inspection JSON, and explanation without opening the page. The page is the human path. Both paths must stay aligned.

`demo-agent` accepts `list`, `read`, `write`, `explain`, `inspect`, `read-file`, `cache-status`, and `vanilla-source`, and prints the same result objects the page shows.

Planning commands:

```sh
make -C packages/lib/worldgen-files demo-agent ARGS="list --version <ver> --pack <folder>"
make -C packages/lib/worldgen-files demo-agent ARGS="read --version <ver> --pack <folder> --biome minecraft:windswept_hills"
make -C packages/lib/worldgen-files demo-agent ARGS="write --version <ver> --pack <sandbox> --idea 'hills a bit steeper and closer than vanilla hills, grass on top.' --base minecraft:windswept_hills"
make -C packages/lib/worldgen-files demo-agent ARGS="explain --version <ver> --pack <folder> --biome workshop:steep_hills"
make -C packages/lib/worldgen-files demo-agent ARGS="inspect --version 26.4.1 --pack packages/lib/worldgen-files/fixtures/complete-hill-pack"
make -C packages/lib/worldgen-files demo-agent ARGS="read-file --version <ver> --pack <folder> --path data/workshop/worldgen/density_function/steep_hills.json"
```

Those commands print the biome list, card sections, written file list, guess notes, explanation, inspection JSON, file role, and named failures, and they leave the pack files on disk so they can be opened without the page.

Safe default for that loop: targeted Minecraft version, vanilla cache for reads, sandbox for writes.

## Concurrency and write-recovery proofs

These proofs run against the real package write and inspect paths. Isolated unit tests against fakes are not enough.

Customer-first rules that this spec must prove:

- Reads may run at the same time.
- Writes to one destination folder are queued by this package in arrival order.
- A second Write pack while the first is running is queued, not rejected.
- A read of a folder that is being written waits for that write to finish or returns the last complete pack, and says which it did. The wait bound is 30 seconds. After that bound the call returns transient `write-wait-timeout` with the folder named. The package owns this wait. Callers are not told to serialize.
- Ordinary list, read, inspect, explain, and read-file calls return within 15 seconds including time-bounded IO retries. Writes may take up to 30 seconds.
- Transient `io-busy` is retried with backoff bounded by those same times.
- Sandbox cleanup never rejects a list, read, write, inspect, or explain call, and never deletes a caller-chosen destination folder.
- If the process stops mid-write, the next call reports `write-incomplete` with the files that landed and finishes or fails with a named reason. The package owns that recovery.
- Events carry sequence numbers starting at 1. A gap names the missing range. The function return value remains the source of truth.
- Permanent loss of an accepted write is forbidden. If a write cannot finish, the named failure is the delivery, with files that landed still inspectable.

Forbidden producer contracts remain forbidden: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.

## Event and telemetry expectations

**External events** another package can subscribe to:

| Event | When | Payload |
| --- | --- | --- |
| `biomes-listed` | `listVanillaBiomes` finished | version, pack folder, biome count |
| `biome-read` | `readVanillaBiome` finished | version, pack folder, biome name |
| `pack-written` | `writeBiomePack` finished with `ok: true` | version, pack folder, biome name, file count |
| `pack-write-failed` | `writeBiomePack` finished with `ok: false` | version, pack folder, biome name, failure code, missing references |
| `pack-explained` | `explainBiomePack` finished | version, pack folder, biome name, loadable |
| `pack-file-read` | `readPackFile` finished | pack folder, relative path |
| `pack-inspected` | `inspectPack` finished | version, pack folder, biome name if any, loadable, completeForGenerator, packContentHash |

Every event carries a sequence number starting at 1. The demo event feed shows these events in order.

**Internal telemetry** for the Diagnostics tab:

- operation name, start and end time, duration;
- pack folder, version, biome name;
- files read or written;
- guess-note count and uninterpreted phrases;
- retry attempts for transient IO;
- vanilla cache present or missing.

Telemetry stays local to the process and the demo. It is not durable production data.

## Implementation checklist

- [x] Add the Isolation Demo server, Workbench tab, Diagnostics tab, mode banner, Inspect pack, Reset, Clear sandbox, simulations, and launch command `make -C packages/lib/worldgen-files demo`.
- [x] Add `make -C packages/lib/worldgen-files demo-agent` that runs the same operations and prints inspectable output.
- [x] Keep the demo calling public package functions only.
- [x] Prove two overlapping writes to the same sandbox folder both complete; the second result is the later idea; the caller did not serialize.
- [x] Prove concurrent inspections of one completed fixture both succeed.
- [x] Prove inspection during a write waits or returns the completed pack, without caller serialization.
- [x] Prove write recovery after an interrupted write: `write-incomplete` names files that landed and files that did not; the next call finishes or fails with a named reason.
- [x] Prove sandbox cleanup during a write yields and does not delete a caller-chosen destination.
- [x] Keep vanilla data, sandbox packs, and game files out of git.
- [x] Run the acceptance criteria and record results in this spec’s Resolution section when implementation is complete.
- [x] Leave `Spec Status: unresolved` until that validation is done.

## Acceptance criteria

This spec is complete only when all of the following are true.

1. `make -C packages/lib/worldgen-files demo` serves the Workbench and Diagnostics tabs, with the REAL / SAMPLE / SANDBOX banner visible. First URL is `http://127.0.0.1:8766/` unless that port is taken. Layout is usable at 1280×800 and down to 1024 px wide.
2. On open, the safe default is `REAL READ-ONLY` against the vanilla cache, sandbox destination prepared, biome name empty. If the cache is missing, the page names `vanilla-cache-missing` and offers SAMPLE only after opt-in.
3. The click-through tour above can be run: list windswept hills, read the whole-place card, open density and material-rule chips, write the hill idea into the sandbox, explain and inspect the written pack, then Clear with the vanilla card still visible.
4. Inspect pack shows `loadable`, completeness flags, `packContentHash`, `missingReferences`, and `waitedForWrite`.
5. `demo-agent` can call list, read, write, explain, inspect, and read-file with no browser and print the card, inspection JSON, and pack file list. It also supports `cache-status` and `vanilla-source`.
6. Two overlapping writes to the same sandbox folder both complete; the second result is the later idea. The caller did not serialize.
7. Concurrent inspections of one completed fixture both succeed.
8. Inspection during a write waits or returns the completed pack, without caller serialization. After 30 seconds the call returns transient `write-wait-timeout` with the folder named if the write has not finished.
9. An interrupted write reports `write-incomplete` with the files that landed and the files that did not. The next call finishes recovery or fails with a named reason. Callers did not serialize.
10. Two inspections of `fixtures/complete-hill-pack` return the same hash. A rewrite returns a new hash.
11. Write into the vanilla cache fails with `destination-read-only` and leaves the cache unchanged.
12. Diagnostics simulations listed above can be turned on without changing the vanilla cache. Permanent versus transient is visible.
13. Reset restores safe defaults and leaves vanilla cache, real folders, and sandbox files on disk. Clear sandbox is a separate action.
14. Tests against fakes are not enough for items 1–5. Those use real local vanilla data when the cache exists, or record a setup skip that names the missing cache. Concurrency items 6, 7, and 8 run against the real package write and inspect paths.
15. No Minecraft jar, asset, or extracted vanilla dump is committed.
16. The demo does not generate Block Volumes, launch Minecraft, or save experiments.

## Out of scope for this spec

- Rebuilding the library read or write surfaces except as needed to expose them on the demo and to prove concurrency and recovery.
- Generating Block Volumes or drawing Fast Preview.
- Launching Minecraft.
- Saving experiments.
- A second Fast Preview Lab inside this package.
- Hidden demo-only APIs.

## Resolution

Resolved on 2026-12-20 after building the Isolation Demo, `demo-agent`, and the concurrency / write-recovery proofs in `packages/lib/worldgen-files`.

The demo lives in `isolation-demo/` and is launched by `make -C packages/lib/worldgen-files demo`. It prints `http://127.0.0.1:8766/` unless that port is taken. Workbench and Diagnostics call the public package functions only. Safe default on open is `REAL READ-ONLY` against the vanilla cache, sandbox write destination, empty biome name. SAMPLE stays opt-in when the cache is missing. `demo-agent` runs `list`, `read`, `write`, `explain`, `inspect`, `read-file`, `cache-status`, and `vanilla-source` with no browser.

Writes acquire the per-folder queue before creating the destination, inspect the completed folder before releasing that queue, and recover an interrupted write on the next `writeBiomePack`. Sandbox cleanup yields to customer work and never deletes a caller-chosen destination. Reset restores safe defaults and leaves sandbox files on disk. Clear sandbox is a separate action.

Validation: `make -C packages/lib/worldgen-files test` — 42 tests, 42 passed, 0 skipped. Headless Chrome click-through of the Workbench tour, Reset, 1024 px layout, and missing-cache SAMPLE opt-in also passed. Real local vanilla cache: `~/.cache/minecraft-projects/vanilla-cache/26.4.1`.

1. `make demo` served Workbench and Diagnostics with the REAL / SAMPLE / SANDBOX banner. First URL was `http://127.0.0.1:8766/`. Layout was usable at 1280×800 and 1024 px wide.
2. On open, the banner was `REAL READ-ONLY`, biome name empty, sandbox prepared. With the cache missing, the page named `vanilla-cache-missing` and offered SAMPLE only after opt-in.
3. The click-through tour listed windswept hills, filled the whole-place card, opened density and material-rule chips, wrote the hill idea into the sandbox, explained and inspected the written pack, then Clear left the vanilla card visible.
4. Inspect pack showed `loadable`, completeness flags, `packContentHash`, `missingReferences`, and `waitedForWrite`.
5. `demo-agent` listed, read, wrote, explained, inspected, and read a file with no browser, and also ran `cache-status` and `vanilla-source`.
6. Two overlapping writes to the same folder both completed; the later idea was the folder’s later result. The caller did not serialize.
7. Concurrent inspections of `fixtures/complete-hill-pack` both succeeded.
8. Inspection during a write waited and then returned the completed pack with `waitedForWrite: true`. After 30 seconds a held write returned transient `write-wait-timeout` with the folder named.
9. An interrupted write reported `write-incomplete` with landed and missing files named. The next `writeBiomePack` recovered. Callers did not serialize.
10. Two inspections of `fixtures/complete-hill-pack` returned the same hash. A rewrite returned a new hash.
11. Write into the vanilla cache failed with `destination-read-only` and left the cache unchanged.
12. Diagnostics simulations ran labeled SIMULATION without changing the vanilla cache. Permanent versus transient was visible.
13. Reset restored safe defaults and left sandbox files on disk. Clear sandbox is a separate action.
14. Items 1–5 used the real local vanilla cache. Concurrency items 6, 7, and 8 ran against the real write and inspect paths.
15. No Minecraft jar, asset, or extracted vanilla dump is committed.
16. The demo does not generate Block Volumes, launch Minecraft, or save experiments.
