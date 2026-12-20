# Customer: isolation demo

Standing human customer for `packages/lib/worldgen-files`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the factory floor for this package. Its customer is a founder or developer who needs to see, with their own hands, that worldgen-files can list biomes, read a vanilla biome as a whole place, write a pack from an idea, and explain the written files.

This customer launches `make -C packages/lib/worldgen-files demo` on a desktop machine and uses a local browser page. It does not open Fast Preview Lab or Minecraft Lab. It imports the same public functions those apps will import.

What this customer is expected to pass:

- Minecraft version
- pack folder, defaulting to the local vanilla cache for reads
- biome name, after the operator picks or types one
- Biome Idea and optional base biome when writing a pack

What this customer is expected to receive:

- biome names and labels
- a Vanilla Biome Card covering hills, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and contributing files
- written pack files and guess notes
- a pack explanation with role labels and any missing references
- structured failures that name the folder, biome, or missing id

Data-mode expectations from the producer side:

- safe default is real read-only vanilla data
- writes default to a sandbox folder labeled SANDBOX
- SAMPLE data appears only as an unmistakable fallback
- the vanilla cache is never a write destination

This customer also needs an agent path: the same focus inputs and outputs without a browser, because pack files and biome cards are already inspectable.

The Isolation Demo is not a second product. It is this package’s standing human customer and package-local runnable target.

## 2. Customer request

I am the founder or a developer sitting at a development machine. I want to operate `packages/lib/worldgen-files` alone, as the factory floor for this package. I prove that this package can list biomes, read a biome as a whole place, write a Biome Pack from an idea, and explain which files make that place, with Fast Preview Lab and Minecraft Lab closed.

This request is proportional to the package. The Isolation Demo is a runnable target inside this package and my standing human customer of worldgen-files.

The producer understanding in section 1 matches the job I need. I want that understanding turned into a concrete demo I can launch, click through, and explain: every primary public interface, representative inputs and outputs, intermediate state, named failures, and a plain-language sentence for why each result appeared.

### How I will launch it

Give me two package-local commands:

```sh
make -C packages/lib/worldgen-files demo
make -C packages/lib/worldgen-files demo-agent
```

`demo` starts a local web page served from this package and prints the URL. The first useful runtime is that page in a desktop browser, about 1280×800 or wider, landscape, usable down to 1024 px wide. First implementation may use `http://127.0.0.1:8766/` unless that port is taken. This is a desktop Minecraft Java workshop page.

`demo-agent` runs the same focus inputs and the same public functions from the terminal. I, or an agent, should be able to list biomes, read a Vanilla Biome Card, write a pack, explain the pack, and read one file from that command. Pack files and biome cards are the inspectable output.

The demo lives in `packages/lib/worldgen-files/isolation-demo/` and is launched from this package. It calls this package as a library. It stays usable when Fast Preview Lab and Minecraft Lab are absent.

### Same public interfaces as production customers

Every button, field, list row, file chip, pane, and agent command on this demo must call the public functions promised to Fast Preview Lab and the other production customers:

- `listVanillaBiomes`
- `readVanillaBiome`
- `writeBiomePack`
- `explainBiomePack`
- `readPackFile`

The demo also subscribes to the public events those callers can rely on.

The demo calls these operations. Pack reading, card building, guess notes, role labels, missing-reference checks, write queueing, and failure objects stay inside the package. If a production customer would receive a Vanilla Biome Card, a pack result, a permanent failure, or a sequence gap, I must see that same result here.

If chunk-sampler later receives a pack-level generation preflight, or experiment-store later receives a snapshot inventory, this demo must also expose that extra public operation. This demo uses the public operations production customers can call.

### Screens and tabs

Give the page two tabs. **Workbench** is the default.

1. **Workbench.** Question: given this Minecraft version, pack folder, and biome name, what is this biome as a whole place, and given this idea, which pack files did `writeBiomePack` write?
2. **Diagnostics.** Secondary. Question: what did the package just do, which events could another package rely on, and which internal timings and file paths explain the last result?

Keep hashes, raw JSON, and telemetry off the primary story. The primary story is the biome list, the whole-place card, the written pack, the file roles, and named failures.

The demo stays a factory floor. Fast Preview Lab’s Vanilla Biomes, New Idea, Preview, Seed Sweep, and Experiments screens stay in that app.

### Focus inputs and safe defaults

These are the inputs the package calls actually take. I can change every one of them.

| Focus input | Used by | Safe default |
| --- | --- | --- |
| Minecraft version | every operation | current targeted release recorded by the local vanilla cache |
| Pack folder | every read; `writeBiomePack` destination only after I choose a real write folder | local vanilla cache for reads |
| Write destination | `writeBiomePack` | package-local sandbox folder |
| Biome name | `readVanillaBiome`, optional base for `writeBiomePack`, `explainBiomePack` | empty until I pick or type one. Windswept hills is a suggested first pick I can click |
| Biome Idea | `writeBiomePack` | empty until typed |
| Base biome | `writeBiomePack` | the biome currently on the card, or empty |
| Namespace | `writeBiomePack` | `workshop`, still editable |
| Relative path | `readPackFile` | empty until I click a file chip or a written file |

The vanilla cache and sandbox folder are fallbacks. I can point Pack folder at another extracted vanilla tree or at a custom pack, change Minecraft version, and choose any biome name in that pack. I can leave Write destination on the sandbox, or point it at a real folder I chose.

### Data modes and labels

Make the data mode unmistakable on every primary surface. A visible banner states the current mode in words. Real and sample data use different banner colors and the words REAL or SAMPLE on every card and file list.

- **REAL READ-ONLY** — Pack folder is the local vanilla cache or another real pack I chose. Reads go through the public functions against that real folder. This is the safe default on open, against the vanilla cache.
- **SANDBOX WRITE** — Write destination is the package-local sandbox. Pack Result and the banner both say `SANDBOX`. This is the safe default for the next write.
- **REAL WRITE** — I pointed Write destination at a real folder. The banner reads `REAL WRITE`. The vanilla cache remains a rejected write destination.
- **SAMPLE** — a labeled fixture biome list and card, offered only when the vanilla cache is missing and I opt in. SAMPLE is a fallback I choose. Real cache data remains the safe default whenever the cache is present.

On first open: Minecraft version at the targeted release, Pack folder at the vanilla cache, Write destination at the sandbox, biome name empty, idea empty, banner `REAL READ-ONLY`, with the sandbox prepared for the next write. If the cache is missing, the page still opens, names `vanilla-cache-missing` with the version and expected folder, and offers SAMPLE only after I choose it.

Vanilla cache reads stay read-only. The demo writes packs only to the sandbox or to a real folder I named. Saved experiments belong to experiment-store. This demo writes packs in sandbox or real-write mode and leaves the experiment list to that store.

### Controls

Put these controls on the page, with the action each one performs:

- **Minecraft version, Pack folder, Write destination, Biome name, Describe the biome, Base biome, Namespace** set the next call’s inputs.
- **Search** filters the biome list by name or label after `listVanillaBiomes` has filled the list.
- **A biome row** sets Biome name and calls `readVanillaBiome`. The Biome Card and Files strip fill from that card.
- **A file chip or written file** calls `readPackFile` for that relative path. The File Role panel shows kind, role, excerpt, and contents. The matching card section, such as hills or surface, highlights.
- **Write pack** calls `writeBiomePack` with the current idea, optional base biome, namespace, version, and destination. Pack Result fills with written files and guess notes, or with the named failure.
- **Explain pack** calls `explainBiomePack` on Pack Result’s folder, or on the current Pack folder if Pack Result is empty. Each file gets a role label. A missing reference is named.
- **Clear** empties the Idea Bench and Pack Result. The vanilla or current biome card stays, so I can still compare the place I just read with the pack I just wrote by running Explain pack on that pack.
- **Use as pack folder** copies the current Write destination into Pack folder, then reloads the list with `listVanillaBiomes` so I can open the biome I just wrote.
- **Reset** restores the safe defaults and clears the current session’s panels, as described below.
- **Failure simulations** live on Diagnostics, labeled **SIMULATION**, so I can prove failure behavior without damaging the vanilla cache.

Changing Minecraft version, Pack folder, or Biome name reloads the subject. The biome list refills from `listVanillaBiomes`. The card reloads when a biome name is set.

### Primary interfaces the demo must operate

Expose every public operation production customers are promised, by calling that operation:

| Operation | How I use it in the demo |
| --- | --- |
| `listVanillaBiomes` | Workbench list on open, after a folder or version change, and after Use as pack folder |
| `readVanillaBiome` | clicking a biome row or submitting a biome name |
| `writeBiomePack` | Write pack |
| `explainBiomePack` | Explain pack, and the loadable check shown after a write |
| `readPackFile` | clicking a file chip or a written file |

### Outputs, intermediate state, and explanations

On Workbench, put the input on the left as the Vanilla Biomes list, the whole place in the center as the Biome Card, and the invented pack on the right as the Idea Bench and Pack Result.

**Before a biome is chosen:** the list is filled from the current pack folder and version. The Biome Card says to pick a biome or type an idea. Pack Result is empty.

**While a list, read, write, or explain is running:** show the human status on Workbench: listing, reading, writing, or explaining. Keep request identity and durations on Diagnostics. A second Write pack stays accepted and queued. Callers are not asked to serialize.

**After `listVanillaBiomes`:** each row shows the namespaced id, short label, and `vanilla` or `pack`. Beside the list, write one plain sentence such as: “These biome names came from this pack folder for this Minecraft version.”

**After `readVanillaBiome`:** fill the Vanilla Biome Card with the whole place in plain language: hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and generation. Show colors and climate when the files supply them. Show the Files strip of contributing files. Show `unknowns` when a field could not yet be described, and name a missing side file when the card still returned. Beside the card, write one plain sentence such as: “This card is the whole place those files describe for this biome.”

**After `writeBiomePack` succeeds:** Pack Result shows the biome id written, the file list, guess notes in ordinary language, and any `uninterpretedPhrases`. The banner reads `SANDBOX WRITE` or `REAL WRITE`. Beside Pack Result, write one plain sentence such as: “These files are the pack this idea wrote, and the guess notes say how the idea was turned into them.”

**After `writeBiomePack` fails:** Pack Result stays marked failed, names Minecraft version, pack folder, biome when known, failure class (`permanent` or `transient`), code, and message. If files landed, list which files were written and which were not. An unloadable pack stays marked failed. If a referenced feature is missing, name that id.

**After `explainBiomePack`:** each contributing file gets a `kind`, a `role` (`hills`, `colors`, `placement`, `surface`, `features`, `geometry`, `weather`, `carvers`, `spawns`, or `other`), and a one-sentence explanation. Show `loadable` and any `missingReferences`. Beside that explanation, write one plain sentence such as: “These files contribute those parts of the biome, and loadable is true only when the referenced ids are present.”

**After `readPackFile`:** the File Role panel shows path, kind, role, excerpt, and full contents. A path outside the pack fails with that path named.

On failure of any call, name the folder, biome, or missing id when known, and keep the last successful card or pack visible until I clear or reset.

### Event feed

Keep a live event feed visible on Workbench, with the full filterable feed also on Diagnostics. It shows the events another package can subscribe to:

- `biomes-listed` — `listVanillaBiomes` finished; version, pack folder, biome count
- `biome-read` — `readVanillaBiome` finished; version, pack folder, biome name
- `pack-written` — `writeBiomePack` finished with `ok: true`; version, pack folder, biome name, file count
- `pack-write-failed` — `writeBiomePack` finished with `ok: false`; version, pack folder, biome name, failure code, missing references
- `pack-explained` — `explainBiomePack` finished; version, pack folder, biome name, loadable
- `pack-file-read` — `readPackFile` finished; pack folder, relative path

Each line shows sequence number, time, operation, and payload. A gap names the missing sequence range. The feed is the external contract. The function return value remains the source of truth: a missed event still leaves the result object on screen, and Explain pack can re-read the folder. Diagnostics holds the internal telemetry.

Safe default: live events from the current demo process. A recorded fixture session is allowed only if it is labeled playback and cannot be mistaken for the live feed.

### Failure simulations

On Diagnostics, give me labeled simulations I can turn on for one run, then turn off:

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
- **Read during write** — list or explain the sandbox while a write to that folder is in flight. The package waits or returns the last complete pack and says which.
- **Transient IO busy** — a brief filesystem busy state retries with backoff bounded by time, then succeeds or returns the named transient failure.
- **Event-sequence gap** — drop or pause the subscriber, then show the missing sequence range. The Workbench result object stays complete.
- **Sandbox cleanup during a write** — cleanup yields; the write still finishes or fails with a named reason; the caller-chosen destination stays in place.

Simulations stay labeled SIMULATION. A simulation leaves the real vanilla cache intact. After a simulation, Reset or a new list should still work.

Permanent versus transient must be visible. Transient cases show retrying. Permanent cases name folder, biome, path, or missing id when those exist. Every write is saved, or held and retried until saved, with a named reason if a permanent failure stops it.

### Reset behavior

**Reset** returns the factory floor to a known starting point and keeps my real work in place:

- Restore focus inputs to the safe defaults: targeted Minecraft version, vanilla cache as Pack folder, sandbox as Write destination, biome name empty, idea empty, namespace `workshop`.
- Clear Biome Card, Files strip, Idea Bench, Pack Result, File Role panel, Workbench status line extras, and the current event feed.
- Restore the banner to `REAL READ-ONLY`.
- Leave the vanilla cache, any real pack folder, and any REAL WRITE destination on disk.
- Leave sandbox pack files on disk. A labeled **Clear sandbox** action, separate from Reset, is how I empty the sandbox if I want a blank write folder.
- If a write is queued or running, Reset waits for that write to finish or names the incomplete result, then clears the session UI. Callers are not asked to cancel by serializing.

After Reset I should be able to run the click-through tour again from REAL READ-ONLY, empty biome name, sandbox write destination.

### Secondary diagnostics

Diagnostics is the secondary screen. It shows:

- operation name, start and end time, duration
- pack folder, version, biome name, write destination
- files read or written
- guess-note count and uninterpreted phrases
- retry attempts and backoff delay for transient IO
- vanilla cache present or missing
- last failure object
- hashes of written files
- schema or pack-format version
- raw result JSON
- raw event payloads and log lines

I can filter by operation name, copy the last result JSON, and clear the on-screen log. Clearing the log leaves in-flight writes running. Diagnostics explains what the package did. The biome card and pack files remain the product.

### Customer-first behavior I will try

I will click Write pack twice in a row and expect both writes accepted, the second queued, and neither dropped. I will list biomes while a write to the same sandbox folder is running and expect a complete pack or a named wait. I will write into the vanilla cache and expect `destination-read-only` with the cache unchanged. I will write a pack with a missing feature and expect the missing id named, with the files still inspectable. I will start a write while sandbox cleanup is running and expect the write to finish or fail with a named reason.

### Agent companion

`demo-agent` is part of this customer request, still inside the package. It uses the same focus inputs as flags and the same public functions. Safe default for that loop: targeted Minecraft version, vanilla cache for reads, sandbox for writes.

```sh
make -C packages/lib/worldgen-files demo-agent ARGS="list --version <ver> --pack <folder>"
make -C packages/lib/worldgen-files demo-agent ARGS="read --version <ver> --pack <folder> --biome minecraft:windswept_hills"
make -C packages/lib/worldgen-files demo-agent ARGS="write --version <ver> --pack <sandbox> --idea 'hills a bit steeper and closer than vanilla hills, grass on top.' --base minecraft:windswept_hills"
make -C packages/lib/worldgen-files demo-agent ARGS="explain --version <ver> --pack <folder> --biome workshop:steep_hills"
make -C packages/lib/worldgen-files demo-agent ARGS="read-file --version <ver> --pack <folder> --path data/workshop/worldgen/density_function/steep_hills.json"
```

Those commands print the biome list, card sections, written file list, guess notes, explanation, file role, and named failures, and they leave the pack files on disk so I can open them without the page.

### What this demo leaves to other products

This factory floor lists, reads, writes, and explains Biome Packs. chunk-sampler generates Block Volumes. Fast Preview Lab draws the interactive 3D preview. Minecraft Lab starts the game. experiment-store saves experiments. The Vanilla Biome Card, Files strip, guess notes, and pack explanation are enough for me to see the package work on this page.

### Click-through I will run

1. Launch `make -C packages/lib/worldgen-files demo`. Workbench opens with the targeted version, vanilla cache, sandbox write destination, empty biome name, and a `REAL READ-ONLY` banner. The biome list fills from the cache. The Biome Card and Pack Result are empty. If the cache is missing, the page names that setup gap and offers SAMPLE only after I opt in.
2. Type “hill” in Search. The list narrows to hill biomes. Click **windswept hills**, or type `minecraft:windswept_hills`.
3. The Biome Card fills with the whole place: hill shape, grass and stone colors, weather, surface blocks, trees and other features, cave carvers, spawn settings, 3D geometry, and generation notes. The Files strip shows the biome file plus the noise, density, and material-rule files. I read the one-sentence explanation beside the card.
4. Click the density-function chip. The File Role panel says this file contributes the 3D block geometry of the hills. The hills section of the card highlights. Click the material-rule chip. The panel explains the surface blocks. The surface section highlights.
5. Type “hills a bit steeper and closer than vanilla hills, grass on top.” Leave Base biome on windswept hills. Leave the sandbox destination. Click **Write pack**. Pack Result fills with the new pack files and guess notes. The banner reads `SANDBOX WRITE`. The event feed prints `pack-written`.
6. Click one written file. The File Role panel shows that file’s contents and the part of the new biome it is meant to create.
7. Click **Explain pack**. Each written file gets a role label. If a referenced feature is missing, Pack Result names it and marks the write failed.
8. Click **Clear**. Idea Bench and Pack Result empty. The windswept hills card stays so I can still compare the vanilla biome with the invented pack by pointing Pack folder at the sandbox and running Explain pack.
9. Click Write pack twice in a row. Both writes are accepted. Overlapping and failed writes stay named.
10. Open Diagnostics to confirm timings, retries, sequence numbers, last failure JSON, and a labeled simulation. Copy the last result JSON.
11. Point Pack folder at another real pack if I have one, or at the sandbox after Use as pack folder. Confirm `REAL READ-ONLY` or the matching banner, and read that pack’s biome list and card.
12. Click Reset. Safe defaults and `REAL READ-ONLY` return. The vanilla cache and any real folders on disk stay as they were.
13. Run `demo-agent` with the same version, folder, biome, and hill idea, and read the printed card and pack file list without the page.

After that tour I should know which biomes a real folder contains, what windswept hills is as a whole place, which files a hill idea wrote, which role each file plays, and that the same card and pack files are available without the page.

### What this customer does not request

- Generating Block Volumes, seed sweeps, or Fast Preview drawing
- Launching Minecraft, spectator flight, or runtime JDK / EULA setup
- Saving, listing, or reopening experiments
- A second Fast Preview Lab inside this package
- Hidden demo-only APIs that production customers cannot call
- Committing Minecraft jars, assets, or extracted vanilla dumps

If a public function, event, or failure named in the package spec cannot be exercised here, the demo is incomplete.

### Acceptance

This request is met when I can launch the package-local demo, operate every public operation above with representative inputs, see outputs, intermediate state, failures, and explanations, and do that work with Fast Preview Lab and Minecraft Lab closed.

## 3. Producer response

This response is written from `packages/lib/worldgen-files`. The Isolation Demo stays this package’s factory floor and standing human customer. Phase 06 builds the runnable page and `demo-agent` from the updated spec. This spec stays `Spec Status: unresolved` until that implementation is validated.

### Accepted request

The Isolation Demo request is accepted as the human path for every public operation production customers can call.

Launch:

```sh
make -C packages/lib/worldgen-files demo
make -C packages/lib/worldgen-files demo-agent
```

`demo` serves a package-local desktop page from `packages/lib/worldgen-files/isolation-demo/` and prints the URL. First implementation uses `http://127.0.0.1:8766/` unless that port is taken. Viewport: 1280×800 or larger, usable down to 1024 px, landscape / desktop.

`demo-agent` runs the same focus inputs and the same public functions from the terminal, with no browser.

Public operations the page and `demo-agent` both call:

- `listVanillaBiomes`
- `readVanillaBiome`
- `writeBiomePack`
- `explainBiomePack`
- `readPackFile`
- `inspectPack` — the shared pack-folder inspection production customers now call
- `getVanillaCacheStatus`
- `getVanillaGenerationSource`

The demo does not reimplement pack reading, card building, guess notes, role labels, missing-reference checks, write queueing, hashing, or failure objects.

### Screens, modes, and controls

Workbench is the default tab. Diagnostics is secondary.

Safe default on open: targeted Minecraft version `26.4.1` unless the local vanilla cache records another installed release, Pack folder at the vanilla cache, Write destination at the package-local sandbox, biome name empty, idea empty, namespace `workshop`, banner `REAL READ-ONLY`. SAMPLE appears only when the cache is missing and the operator opts in.

Accepted Workbench controls: Search, biome row, file chip, Write pack, Explain pack, Inspect pack, Clear, Use as pack folder, Reset. Inspect pack calls `inspectPack` on the current Pack folder, or on Pack Result’s folder after a write, with biome name optional. That is how this factory floor shows `loadable`, `completeForGenerator`, `packContentHash`, `missingReferences`, and `waitedForWrite` without a production app.

Accepted Diagnostics simulations stay labeled `SIMULATION` and leave the real vanilla cache intact: missing cache, missing pack folder, biome not found, empty idea, write into the vanilla cache, missing referenced feature, write incomplete, path outside the pack, version mismatch, overlapping writes, read during write, transient IO busy, event-sequence gap, sandbox cleanup during a write.

Reset restores safe defaults and leaves the vanilla cache, real folders, REAL WRITE destinations, and sandbox files on disk. `Clear sandbox` is a separate labeled action. If a write is queued or running, Reset waits for that write to finish or names the incomplete result.

### Events and agent path

Events carry sequence numbers starting at `1`. A gap names the missing range. The function return value remains the source of truth.

`demo-agent` accepts `list`, `read`, `write`, `explain`, `inspect`, `read-file`, `cache-status`, and `vanilla-source`, and prints the same result objects the page shows.

### Rejected or narrowed

- Hidden demo-only APIs that production customers cannot call.
- SAMPLE as the safe default when the vanilla cache is present.
- Writing into the vanilla cache.
- Generating Block Volumes, launching Minecraft, or saving experiments on this page.

### Tradeoffs

The demo shows Inspect pack as its own control because generation, session, snapshot, and launch customers now require pack-folder inspection with an optional biome name. Explain pack remains the file-role view for a named biome.

### Open questions

None that block Phase 06. If a later production customer adds another public read, this demo will expose that same function.
