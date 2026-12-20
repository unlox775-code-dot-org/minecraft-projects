# Customer: fast-preview-lab

`apps/fast-preview-lab` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab is the everyday founder workbench: learn a vanilla biome as a whole place, type a Biome Idea, write a pack, generate blocks, preview them, sweep seeds, and save the experiment. This package supplies the file-reading and pack-writing half of that loop. The app owns screens, navigation, 3D drawing, and the AI-assisted guess-and-check loop.

How this customer is expected to use worldgen-files:

- **Vanilla Biomes screen:** `listVanillaBiomes` and `readVanillaBiome` against the real vanilla cache, read-only. The founder opens plains or windswept hills and reads the whole place next to the contributing files, using `readPackFile` when a file chip is opened.
- **New Idea screen:** `writeBiomePack` with the typed idea and optional base biome, then `explainBiomePack` on the written folder. Guess notes and uninterpreted phrases are shown to the founder. If a referenced feature is missing, the write stays failed on that screen.
- After a successful write, the app asks experiment-store to save the idea and pack snapshot, and asks chunk-sampler to generate. Those later steps are not this package’s job.

Inputs this customer is expected to pass:

- targeted Minecraft version
- vanilla cache path or another pack folder
- biome name
- Biome Idea text
- optional base biome
- destination pack folder for the write

Outputs this customer needs:

- biome list for the first screen
- Vanilla Biome Card with whole-place sections and file list
- written pack files and guess notes
- pack explanation and missing references
- structured failures the New Idea screen can show without inventing a different pack

The app may have an AI helper propose idea wording or a pack guess. This package still validates references and returns guess notes. Unsupported results stay visible to the founder.

Concurrency: the founder can change biome while a previous card is loading, and can write a pack while listing biomes. This package owns overlapping calls. The app is not required to serialize.

Assumed non-goals: Fast Preview Lab does not ask this package to generate blocks, draw 3D, or start Minecraft.

## 2. Customer request

This section is written from the perspective of `apps/fast-preview-lab`. It answers the producer understanding in section 1 with the integration Fast Preview Lab will actually build.

### Who this customer is

Fast Preview Lab is the founder’s everyday workbench. The founder learns a vanilla biome as a whole place, types a Biome Idea, writes a pack, generates land with no Minecraft window, looks at colored blocks, sweeps seeds, and saves the Experiment. An AI helper runs the same loop without a browser.

This app owns screens, navigation, the AI-assisted idea loop, Fast Preview 3D drawing, filmstrip thumbnails, and headless PNG export. It owns no durable production data. Saved Experiments live in `packages/datastore/experiment-store`. Blocks come from `packages/lib/chunk-sampler`. This request covers only the file-reading and pack-writing contract with `packages/lib/worldgen-files`.

The producer’s section 1 is correct on the main path: this package supplies list, read, write, explain, and one-file reads. This app owns the screens. After a successful write, this app asks experiment-store to save and chunk-sampler to generate. Those later steps stay outside this package. This app does not start the Minecraft client.

### How Fast Preview Lab will consume worldgen-files

**Preferred integration: import as an in-process library.** Fast Preview Lab’s server process will import worldgen-files public operations and call them with the same inputs the screens collect. The app will not embed the worldgen-files Isolation Demo, will not call this package as a remote service the founder must start separately, and will not re-parse Minecraft JSON or invent file roles itself.

The same library calls are the agent path. An AI helper must set Minecraft version, pack folder, biome name, Biome Idea, and base biome, then list, read, write, explain, and read one file without opening this app’s browser UI.

**Alternatives considered:**

| Option | Why not preferred |
| --- | --- |
| Embed the worldgen-files Isolation Demo Workbench as Vanilla Biomes / New Idea | Those screens are this app’s founder workplace. The Isolation Demo is the package factory floor. Embedding it would duplicate navigation and mix SAMPLE / SANDBOX demo modes into the production first screen. |
| Call worldgen-files as a separately launched HTTP service | Adds a second process and a second failure mode for the founder’s short loop. If the producer later exposes an HTTP facade, it must wrap the same library operations. |
| Have this app scan `data/*/worldgen/biome/*.json` itself | File roles, loadability, guess notes, and missing references would drift from the producer. This app will treat worldgen-files as the pack authority. |
| Subscribe only to `pack-written` / `biome-read` events | Events are notifications. The function result object is the source of truth. A missed event must not hide a completed write or a finished card. |
| Have this app call chunk-sampler or experiment-store to author packs | Authoring stays here. Generation and durable save are neighboring products. |

### Where each screen uses this package

| App surface | worldgen-files operations | What the app does with the result |
| --- | --- | --- |
| Vanilla Biomes (first screen) | `listVanillaBiomes`, `readVanillaBiome`, `readPackFile` | List real biome names and short labels. Open a biome into the Vanilla Biome Card. Click a file chip, load that file’s role and excerpt, and highlight the matching card section. Real read-only against the vanilla cache or chosen pack. |
| New Idea | `writeBiomePack`, `explainBiomePack`, `readPackFile`; optional `readVanillaBiome` on the written biome | Write pack or Propose pack fills pack files, guess notes, and uninterpreted phrases. Explain pack labels hills, colors, placement, surface, features, and geometry. Missing references stay on this screen. Unsaved guesses are labeled not yet saved. |
| Preview | `explainBiomePack` on the current pack folder before generate; `readPackFile` only if a pack-load failure names a path | Header names pack folder and seed. An unloadable pack is refused with the missing id named before this app asks chunk-sampler to generate. Drawing itself does not call worldgen-files. |
| Seed Sweep | `explainBiomePack` once for the current pack, reused while the pack folder is unchanged | Sweep starts only after the pack is loadable. A pack failure names the pack folder; seeds are not generated against an unknown pack. |
| Experiments reopen | `explainBiomePack`, `readPackFile`, and `readVanillaBiome` when the saved biome can be carded | Reopen loads the saved pack snapshot folder. File list and roles come from the producer. This app does not re-author the saved pack. |
| Setup / diagnostics | missing-cache and missing-folder failures from `listVanillaBiomes`; optional cache-status read | If the first screen cannot list real biomes, Setup names the version and expected vanilla cache path. Sample biome lists are not the first-screen default. |
| Agent path | The same operations, same inputs and outputs | Browser-free loop: list, read a card, write or propose a pack, explain, inspect files, then this app generates and exports a PNG. |

Default Vanilla Biomes inputs this app will send when the founder names nothing else: the targeted Minecraft release recorded by the local vanilla cache, and that cache folder. Windswept hills is a suggested first pick, not a silent default. New Idea working pack folder defaults to a local sandbox path; Save experiment is the only step that copies the pack into experiment-store.

### Response to the producer’s assumptions

The producer understanding is close. These are the places this app needs a firmer contract:

- This app **does** call `readPackFile`. The Files strip and New Idea file list depend on it. The producer section 1 already named this; keep it as a public operation, not an Isolation Demo private helper.
- This app **does** call `explainBiomePack` after every write, on Propose pack, on Experiments reopen, and as the pack-load check before Preview / Seed Sweep.
- This app needs `writeBiomePack` to accept an optional destination **biome name** (and optional namespace). The app spec’s write input is “version, biome name or new name, Biome Idea, optional base biome, working pack folder.” If the founder leaves the name empty, the producer may derive a namespaced id and must return the id that was written.
- `readVanillaBiome` must work on a **custom pack folder** as well as the vanilla cache, so Experiments reopen and the written-pack check can show the whole place. If the name stays `readVanillaBiome`, document that custom packs are in scope. A separate `readBiomeCard` with the same card shape is acceptable.
- Vanilla Biomes Search is a client-side filter over names and labels. The producer does not need a search API if `listVanillaBiomes` returns every biome in the chosen folder.
- This app will not serialize overlapping calls. Changing biome while a card is loading, listing while a write runs, and writing while Preview is open are normal. Results must echo `minecraftVersion`, `packFolder`, and `biomeName` so this app can drop a stale card without asking the founder to wait.
- Sample data appears only when the real cache is missing, and then the screen says the cache is missing and points at Setup. The producer must not silently return a fixture biome list as success.

### Requested library surface

Planning names, not frozen syntax. Phase 05 may rename operations if the shapes and guarantees stay.

Import path for planning: `packages/lib/worldgen-files`.

Every call returns a result object. Failures need `kind` (`permanent` or `transient`), a stable `code`, a plain-language `message`, and `minecraftVersion`, `packFolder`, `biomeName`, `path`, and `missingReferences` when those exist. Thrown exceptions are not the contract this app will catch as the normal path.

#### 1. `listVanillaBiomes(minecraftVersion, packFolder)`

Returns `{ ok, biomes: BiomeListEntry[], minecraftVersion, packFolder, failure }`.

`BiomeListEntry`:

- `name`: namespaced id, such as `minecraft:windswept_hills` or `workshop:steep_hills`
- `label`: short human label
- `source`: `vanilla` or `pack`

This app will call it on first launch, whenever Minecraft version or Pack folder changes, and on Experiments reopen if the snapshot folder should fill a biome picker. An empty list is not success for a folder that should contain biomes. Missing vanilla cache is `vanilla-cache-missing` with the version and expected path named. Missing folder is `pack-folder-missing` with the path named.

Please also expose a cheap cache/setup snapshot, planning name `getVanillaCacheStatus(minecraftVersion)`, returning `{ present, cachePath, minecraftVersion, failure }`. Setup and the first-screen missing-cache banner can then name the gap without treating a failed list as the only signal. If Phase 05 keeps only `listVanillaBiomes`, document that a missing cache is always that call’s permanent failure.

#### 2. `readVanillaBiome(minecraftVersion, biomeName, packFolder)`

Returns a `VanillaBiomeCard` this app can render without opening JSON:

- `name`, `label`, `minecraftVersion`, `packFolder`
- `wholePlace`: plain-language sections for hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and generation
- `colors`: grass, foliage, water, sky, and fog when the files supply them
- `climate`: temperature, humidity, continentalness, erosion, depth, and weirdness when present
- `files`: `PackFileRef[]` with `path`, `kind`, and `role`
- `unknowns`: fields this version cannot yet describe in plain language
- `rawNearby`: contributing file paths
- `failure`: empty on success

Role values this app will highlight on the card: `hills`, `colors`, `placement`, `surface`, `features`, `geometry`, `weather`, `carvers`, `spawns`, `other`. Kind values from the producer spec should be returned as given.

If a side file is missing, return the card with `unknowns` filled and name that file. Do not return an empty card as success. Unknown biome is `biome-not-found` with the biome name and folder named.

This app will pass the biome currently selected on Vanilla Biomes, including after the founder types a namespaced id. Fast clicks on two biomes may overlap; each result must identify which biome it describes.

#### 3. `writeBiomePack(...)`

Preferred input:

```text
writeBiomePack({
  minecraftVersion,
  packFolder,          // destination working folder, not the vanilla cache
  biomeIdea,           // required, non-empty
  biomeName,           // optional; namespaced id or new name such as "steep_hills"
  namespace,           // optional; default "workshop" is acceptable
  baseBiome            // optional; often the biome currently on the Vanilla Biome Card
})
```

Returns `BiomePackResult`:

- `ok`
- `packFolder`
- `biomeName`: the id actually written
- `namespace`
- `files`: written `PackFileRef[]`
- `guessNotes`: plain-language sentences the founder can read without opening JSON
- `uninterpretedPhrases`
- `missingReferences`
- `packContentHash` when the write completed (same hash rules as a later explain of that folder)
- `waitedBecause`: empty, or that this write was queued behind an earlier write to the same folder
- `failure`

First-version guess behavior this app will rely on, matching the producer spec’s first implementation order: resolve base biome, copy and rewrite contributing files, apply interpreted hill / spacing / grass phrases, write a loadable datapack, run explain, and fail the write if a referenced id is missing. Uninterpreted wording stays visible. This app’s `proposeBiomePack` is an app-owned loop: optional AI wording, then this write, then explain, then generate-and-preview. This package does not need to call an external model in the first version.

On failure:

- empty idea is `idea-empty`
- vanilla cache as destination is `destination-read-only`
- missing referenced feature or density function is named; `ok` is false; destination files stay inspectable
- incomplete write is `write-incomplete` with files that landed and files that did not
- a previous **saved** Experiment pack is not in this folder and must not be touched

This app writes into a working folder. It shows the Experiment as saved only after experiment-store keeps the snapshot. A failed write stays on New Idea. Clear empties the Idea Bench and Pack Result on screen; it does not ask worldgen-files to delete the working folder or a saved snapshot.

#### 4. `explainBiomePack(minecraftVersion, biomeName, packFolder)`

Preferred: accept an omitted `biomeName` when the pack contains one custom biome, and still explain the folder. Isolation-style folder checks and this app’s Preview preflight should not be blocked on a missing typed name. If `biomeName` is omitted and the pack has several biomes, return the biome list and either explain the pack as a folder or fail with `biome-name-required` and the names present.

Returns `PackExplanation`:

- `biomeName`, `packFolder`, `minecraftVersion`
- `files` with `kind`, `role`, and a one-sentence explanation
- `missingReferences`
- `loadable`: true only when the pack can load for the targeted version
- `completeForGenerator` if the producer already returns it for chunk-sampler: true only when `pack.mcmeta` and the worldgen files this pack claims are present. This app will use that flag before Generate / Sweep when it exists; otherwise `loadable` plus `missingReferences` is the check this app will show on New Idea.
- `packContentHash`
- `waitedForWrite` when the producer waited for an in-flight write to the same folder
- `failure`

New Idea Explain pack, Propose pack check, Experiments reopen, and Preview preflight all call this. `loadable: false` stays on the founder screen with every missing id named. This app will not invent a different pack.

#### 5. `readPackFile(minecraftVersion, packFolder, relativePath)`

Returns `PackFileContents`: `path`, `kind`, `role`, `excerpt`, `contents`, `failure`.

Used when the founder clicks a Files-strip chip or a written file. The side panel shows role, excerpt, and contents. A path outside the pack folder is a permanent failure. A missing file names the path and folder.

### Data this app will keep from the producer

Working copies in this app process, not durable authority:

- last `BiomeListEntry[]` for the current version and pack folder
- current `VanillaBiomeCard`
- last `BiomePackResult`, including guess notes and written file list
- last `PackExplanation`
- working `packFolder` and written `biomeName`
- `packContentHash` after a completed write or explain

On Save experiment, this app passes the working pack folder to experiment-store. The store snapshots files. After save, reopen uses the store snapshot path as `packFolder`. This app does not keep a second vanilla catalog.

On Preview / Seed Sweep, this app passes the current pack folder and Minecraft version to chunk-sampler. This app will also record `packContentHash` from the explain/write that preceded generate, so a later rewrite of the same folder is distinguishable.

### Events, snapshots, telemetry, and timing

Producer events this app may subscribe to for Setup / diagnostics, as notifications only:

| Event | App use | Payload this app needs |
| --- | --- | --- |
| `biomes-listed` | Diagnostics log; first screen still uses the function result | version, pack folder, biome count |
| `biome-read` | Diagnostics log | version, pack folder, biome name |
| `pack-written` | Diagnostics log; New Idea still uses the write result | version, pack folder, biome name, file count, packContentHash if available |
| `pack-write-failed` | Diagnostics log; New Idea still uses the write result | version, pack folder, biome name, failure code, missing references |
| `pack-explained` | Diagnostics log; load check still uses the explain result | version, pack folder, biome name, loadable, packContentHash if available |
| `pack-file-read` | Diagnostics log | pack folder, relative path |

Please document the first sequence number if events are sequenced. A gap must not hide a completed result object. This app’s founder-visible event feed already forwards experiment-store and chunk-sampler events; worldgen-files events may stay on the secondary diagnostics control.

State snapshot this app wants after reconnect or a refresh: last completed list, card, write, and explain results for the current inputs, or a statement that those results are only available as return values and the app should re-call the reads. Re-calling list / read / explain on a completed folder is acceptable.

Internal telemetry this app will show behind Setup details:

- operation name, duration, version, pack folder, biome name
- files read or written
- guess-note count and uninterpreted phrases
- retry attempts and backoff for transient IO
- whether a read waited for an in-flight write
- vanilla cache present or missing

Timing:

- List and card reads should return promptly enough for an interactive first screen. A documented bound is enough.
- Write pack is allowed to take longer than a card read. New Idea must be able to show “writing” from the moment the call is accepted. If write is queued behind another write to the same folder, say so.
- If a write to the same folder is in flight, a read waits or returns the last complete pack and says which. That wait is the producer’s job. After a documented bound, return a transient failure with the folder named.
- Transient filesystem busy is retried by worldgen-files with backoff bounded by time. After that bound, this app receives the named transient failure and keeps the screen’s previous successful card or saved Experiment visible.
- Background sandbox cleanup never rejects a list, read, write, or explain, and never deletes this app’s working pack folder or a store snapshot folder.

### Error, retry, undo, and what this app will show

Permanent failures this app must be able to name on screen:

| Producer code | App behavior |
| --- | --- |
| `vanilla-cache-missing` | Vanilla Biomes says the cache is missing and points at Setup. No fixture list as success. |
| `pack-folder-missing` | Name the path. Keep the previous successful screen contents. |
| `version-mismatch` | Name requested version and pack format. |
| `biome-not-found` | Name the biome and folder. |
| `idea-empty` | New Idea asks for an idea. No pack write. |
| `destination-read-only` | Name the folder. Vanilla cache stays read-only. |
| `missing-feature` / missing density or other id | New Idea stays failed. Name every missing id. Files remain inspectable. |
| `write-incomplete` | Name files that landed and files that did not. Do not enable Save experiment as if the pack were complete. |
| unreadable JSON / file missing / path outside pack | Name folder and path. |
| `biome-name-required` | Only if explain is called with no name on a multi-biome pack. Show the biome names present. |

Transient failures: `io-busy` and similar. worldgen-files retries with time-bounded backoff. If still failing, this app may retry the same read or write. This app will not “retry once and move on,” and will not drop the founder’s typed idea.

Retry from the founder’s point of view: after a named failure, Write pack or Explain pack can be issued again. The typed idea, base biome, and previously saved Experiment stay on screen.

Undo: this package has no pack undo API. Closest required behavior: a failed write does not replace a previously saved Experiment; a successful rewrite of the **working** folder returns the new files and hash; Clear does not delete saved data. If the founder wants the earlier saved pack back, this app reopens it from experiment-store.

This app will not invent biome cards, substitute vanilla files for a failed custom pack, or mark a pack loadable when explain returned `loadable: false`.

### Concurrency and customer-first rules this customer will hold the producer to

- Reads may overlap. The founder can open a second biome while the first card is still loading.
- Writes to one destination folder are queued by worldgen-files in arrival order. This app will not serialize Write pack with list or card reads.
- A second Write pack while the first is running is queued, not rejected. New Idea shows queued / writing.
- Callers are never told to wait until another screen finishes, then click again.
- A completed write or card remains available as a return value even if an event is missed.
- Permanent loss of an accepted write is forbidden. If a write cannot finish, the named failure is the delivery, with files that landed still inspectable.

### Testing hooks that will make this app’s implementation easier

Please provide, as package-local fixtures or documented sandbox outputs that do not include Minecraft jars or committed vanilla dumps:

1. Real local vanilla cache present: `listVanillaBiomes` returns `minecraft:plains` and `minecraft:windswept_hills` with labels.
2. `readVanillaBiome` on windswept hills returns whole-place text covering hills, colors, surface, features, and geometry, and a files list that includes the biome file and at least one density or noise file.
3. A completed hill-idea write into a sandbox folder, with guess notes, `pack.mcmeta`, and a returned `biomeName`.
4. `explainBiomePack` on that folder labels hills or geometry, surface, and features, and returns `loadable: true`.
5. A pack that references a missing feature, with that id in `missingReferences` and `ok` / `loadable` false.
6. Vanilla cache as write destination, returning `destination-read-only`.
7. Missing cache and missing pack folder, each with the path named.
8. Two overlapping writes to the same sandbox folder; the later idea wins; the caller did not serialize.
9. A card read issued while a write to the same folder is in flight, proving wait / last-complete-pack without caller serialization.
10. `readPackFile` refusing a path outside the pack folder.
11. Headless list, read, write, explain, and read-file with no Isolation Demo and no browser.
12. Custom pack snapshot folder accepted by `readVanillaBiome` / `explainBiomePack` the same way a working folder is.

Cross-package validation this app will run in Phase 06:

- First screen lists real vanilla names when the cache exists; missing cache is named on screen.
- Hill idea write, explain, save, generate seed `42`, preview, sweep, reopen.
- Missing feature id fails on New Idea with that id named; the previously saved Experiment stays.
- Agent path: write or propose, explain, generate, export PNG, with no browser.

Isolated fakes are not enough to prove overlapping reads/writes and missing-cache behavior against the real package.

### What this customer will not ask worldgen-files to do

- Generate Block Volumes, sweep seeds, or prepare the Minecraft JDK / EULA runtime.
- Draw Fast Preview, export the 3D PNG, or start Minecraft.
- Save Experiments or own the durable experiment list.
- Become a UI brick embedded in this app’s navigation.
- Redistribute game files or committed vanilla dumps.
- Act as the Isolation Demo customer; that request lives in `customers/00-isolation-demo.md`.

### Preferred contract summary for Phase 05

Accept Fast Preview Lab as an in-process library customer. Keep list, read, write, explain, and read-file as the public surface. Add or confirm: optional destination `biomeName` and `namespace` on write; `readVanillaBiome` on custom pack folders; `explainBiomePack` with optional biome name; `packContentHash` on completed write/explain; missing-cache status the first screen can name; overlapping-call identity fields; queued writes; and the fixture/headless hooks above. Confirm those points in the producer response so Phase 06 of this app can import one stable surface.

## 3. Producer response

This response is written from `packages/lib/worldgen-files` for `apps/fast-preview-lab`. Fast Preview Lab is accepted as an in-process library customer. This package supplies list, read, write, explain, inspect, and one-file reads. The app owns screens, navigation, 3D drawing, and the AI-assisted guess-and-check loop.

### Accepted integration

Preferred integration is accepted: import `packages/lib/worldgen-files` in the app server process. The app does not embed this Isolation Demo, does not call this package as a required separate HTTP service, and does not re-parse Minecraft JSON.

Public operations for this customer:

```text
listVanillaBiomes(minecraftVersion, packFolder)
readVanillaBiome(minecraftVersion, biomeName, packFolder)
writeBiomePack({ minecraftVersion, packFolder, biomeIdea, biomeName?, namespace?, baseBiome? })
explainBiomePack(minecraftVersion, packFolder, biomeName?)
inspectPack(minecraftVersion, packFolder, biomeName?)
readPackFile(minecraftVersion, packFolder, relativePath)
getVanillaCacheStatus(minecraftVersion)
getVanillaGenerationSource(minecraftVersion)
```

Every call returns a result object. Failures carry `kind`, `code`, `message`, and version / folder / biome / path / missing ids when known. Results echo `minecraftVersion`, `packFolder`, and `biomeName` when those inputs exist, so the app can drop a stale card.

### Screen mapping

| App surface | Operations |
| --- | --- |
| Vanilla Biomes | `listVanillaBiomes`, `readVanillaBiome`, `readPackFile`, `getVanillaCacheStatus` |
| New Idea | `writeBiomePack`, `explainBiomePack`, `inspectPack`, `readPackFile`; optional `readVanillaBiome` on the written biome |
| Preview / Seed Sweep | `inspectPack` or `explainBiomePack` before generate; `readPackFile` if a failure names a path |
| Experiments reopen | `inspectPack`, `explainBiomePack`, `readPackFile`, `readVanillaBiome` on the store snapshot folder |
| Setup | `getVanillaCacheStatus`; missing cache is also a permanent `listVanillaBiomes` failure |
| Agent path | The same operations, no browser |

Search stays a client-side filter over names and labels. `listVanillaBiomes` returns every biome in the chosen folder.

### Confirmed contract points

- `readPackFile` is a public operation.
- `readVanillaBiome` works on a **custom pack folder** as well as the vanilla cache. The function name stays `readVanillaBiome`.
- `writeBiomePack` accepts optional destination `biomeName` and optional `namespace`. Default namespace is `workshop`. If the founder leaves the name empty, this package derives a namespaced id from the idea or base biome and returns the id that was written.
- `explainBiomePack` accepts an omitted `biomeName` when the pack contains one custom biome. If `biomeName` is omitted and the pack has several biomes, the result includes the biome list and either explains the pack as a folder or fails with `biome-name-required` and the names present. Preview preflight should call `inspectPack`, which never requires a biome name.
- `packContentHash` is returned on a completed write, explain, and inspect.
- `writeBiomePack` returns `namespace`, `packContentHash`, and `waitedBecause` when the write was queued behind an earlier write to the same folder.
- Missing cache is `vanilla-cache-missing` with version and expected path. This package never silently returns a fixture biome list as success.
- First-version write path stays a deterministic guesser with guess notes. `proposeBiomePack` remains an app-owned loop. Spec `02-write-biome-pack.md` now exports `writeBiomePack` from the package entry.

First-version guess order stays: resolve base biome, copy and rewrite contributing files, apply steeper / closer / grass-on-top phrases, write a loadable datapack for 26.4.1, run inspect/explain, and fail the write if a referenced id is missing. Uninterpreted wording stays visible.

A failed write does not replace a previously saved Experiment. This package has no pack undo API. Clear does not delete the working folder or a saved snapshot.

### Timing, concurrency, events

- List and card reads return within 15 seconds including IO retries.
- Write pack may take up to 30 seconds. New Idea can show writing from the moment the call is accepted. A second Write pack to the same folder is queued, not rejected, and `waitedBecause` says so.
- A read during a write waits or returns the last complete pack and says which. After 30 seconds: transient `write-wait-timeout`.
- Transient `io-busy` is retried by this package with time-bounded backoff.
- Background sandbox cleanup never rejects a list, read, write, inspect, or explain, and never deletes the app’s working pack folder or a store snapshot folder.
- Events carry sequence numbers starting at 1. Founder-visible New Idea state still uses the function result.

Permanent codes the app should name on screen: `vanilla-cache-missing`, `pack-folder-missing`, `version-mismatch`, `biome-not-found`, `idea-empty`, `destination-read-only`, `missing-feature`, `missing-reference`, `write-incomplete`, `unreadable-json`, `unreadable-pack`, file missing, `path-outside-pack`, `biome-name-required`.

Transient codes: `io-busy`, `write-wait-timeout`. After a named failure, the typed idea, base biome, and previously saved Experiment stay the app’s to keep on screen.

### Testing hooks

Same real-cache and sandbox validations already listed in the product spec, plus:

- `getVanillaCacheStatus("26.4.1")` reports present or missing with the expected path.
- Custom pack snapshot folder accepted by `readVanillaBiome`, `explainBiomePack`, and `inspectPack`.
- Headless list, read, write, explain, inspect, and read-file with no Isolation Demo and no browser.
- Two overlapping writes; later idea wins; caller did not serialize.
- Card or inspect issued while a write to the same folder is in flight.

### Rejected

- Embedding the Isolation Demo Workbench as Vanilla Biomes / New Idea.
- Requiring a separately launched HTTP service for the founder’s short loop.
- The app scanning biome JSON itself.
- Subscribing only to pack-written / biome-read events as the source of truth.
- This package generating blocks, drawing 3D, saving experiments, or starting Minecraft.
- Silently substituting SAMPLE data when the real cache is missing.

### Tradeoffs

`inspectPack` is added beside `explainBiomePack` so Preview and Seed Sweep can preflight a folder with no biome name, while New Idea still uses explain for per-file role sentences.

Write destination for New Idea stays a working folder. Save experiment is the only step that copies the pack into experiment-store.

### Open questions

None that block Phase 06. A later spec may add a model-backed guesser if the deterministic path cannot carry the founder’s hill idea.
