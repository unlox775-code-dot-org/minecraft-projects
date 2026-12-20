# Customer: minecraft-lab

`apps/minecraft-lab` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

Minecraft Lab starts a client or server with a custom pack and helps the founder fly in spectator. It does not author biome ideas. It needs a pack folder: either a saved experiment’s pack snapshot from experiment-store, or a folder the founder points at. This package can explain that folder so the lab can refuse an unloadable pack before launch.

How this customer is expected to use worldgen-files:

- on **Start Session**, take the pack folder from the selected experiment or from a folder picker;
- optionally call `listVanillaBiomes` or `explainBiomePack` to show which biome the pack contains and whether it is loadable;
- pass the same pack folder to minecraft-session to start the game.

Inputs this customer is expected to pass:

- Minecraft version matching the runtime
- pack folder
- biome name when explaining a custom pack

Outputs this customer needs:

- loadable true or false
- missing references named
- biome names in the pack when the founder needs to confirm the content
- failures that name the pack folder, so Minecraft Lab can say the pack is missing instead of inventing a different pack

If Minecraft Lab cannot find the experiment pack, that is the store’s or the lab’s report. This package only explains a folder it is given.

Assumed non-goals: Minecraft Lab does not call `writeBiomePack` on the main path, does not need the Vanilla Biome Card as its first screen, and does not use this package to launch the client.

## 2. Customer request

This section is Minecraft Lab’s own request, written after reading the producer
understanding above. Minecraft Lab agrees with that understanding and asks for
the concrete contract below so Start Session, Session Status, and the agent CLI
can inspect a pack folder without re-parsing worldgen JSON or inventing another
pack.

### Who this customer is

Minecraft Lab is the founder-facing truth-check app. The founder opens a custom
Biome Pack in a real Minecraft world and flies through it in spectator. An AI
helper is the same customer on a second path: it loads an Experiment or pack
folder, inspects that folder, starts a server session, reads world path and
logs, and stops, with no browser.

Minecraft Lab owns only screens, navigation, and the current selection
(Experiment id, pack folder, seed, client or server). It reads Experiments from
`packages/datastore/experiment-store` and live sessions from
`packages/lib/minecraft-session`. Pack folders are folders on disk: either the
store’s pack snapshot path, or a folder the founder typed or pasted.

Minecraft Lab does not author Biome Ideas, draw Fast Preview, generate Block
Volumes, or keep a second pack reader. Fast Preview Lab invents packs and can
hand an Experiment id here. This app only confirms that the folder it is about
to open is a real, version-matched, loadable Biome Pack.

### How Minecraft Lab will consume this package

**Preferred integration: import as a library.** Minecraft Lab will import
`packages/lib/worldgen-files` into the local web app and the agent CLI, then
call the public functions from Start Session, Session Status recovery, and the
CLI. The Isolation Demo stays a separate package-local customer. This app will
not embed that demo page.

Minecraft Lab will **not**:

- embed this package as a UI brick (the founder screens belong to the app);
- call it as a remote network service (the first slice is one development
  machine);
- consume `pack-written` / `pack-explained` events as the source of truth;
- call `writeBiomePack` on the main path;
- treat the Vanilla Biome Card as the first screen;
- ask this package to launch Minecraft or look up an Experiment id.

**Alternatives considered:**

- **Disk reads only.** Minecraft Lab would pass any folder to
  `minecraft-session` and let the game fail later. Rejected: the lab spec
  requires Start to stay off when the pack is unreadable, and a named path or
  missing id on Start Session is the customer-facing failure. A Minecraft log
  is the later diagnosis, not the first report.
- **`listVanillaBiomes` plus `explainBiomePack` per biome.** Acceptable
  fallback if the producer keeps the current names and extends them so a pack
  folder can be inspected with no biome name. Isolation Demo-style authoring
  often knows a biome. Start Session’s pack-folder picker does not.
- **Trust experiment-store metadata only.** After `getExperiment`, the store
  may already record `loadable` and `missingReferences` from snapshot time.
  Minecraft Lab will still re-inspect the **snapshot folder path** immediately
  before Start. Snapshot files could be missing on disk, and a founder-chosen
  pack folder never went through the store.
- **Ask `minecraft-session` to explain the pack.** That package may also call
  worldgen-files before launch. Minecraft Lab still needs its own inspection
  result so Start Session can show the pack readout, disable Start, and name
  the folder without starting a session.

### Response to the producer understanding

The producer understanding matches Minecraft Lab’s plan. These points need to
be explicit so Phase 06 lab work does not guess:

1. On **Start Session**, the pack folder comes from the selected Experiment’s
   snapshot path, from a folder the founder typed or pasted, or from a Fast
   Preview Lab handoff that loaded an Experiment id. This package never looks
   up that id. If the store cannot find the Experiment, Minecraft Lab says so
   and does not ask worldgen-files to invent a pack.
2. Inspection is **required** before Start is enabled, including the agent CLI.
   Optional inspection would let Start launch an unloadable pack. Minecraft Lab
   will not do that.
3. `biomeName` is **optional**. A saved Experiment may name a biome. A pasted
   pack folder may not. `explainBiomePack` as currently planned requires
   `biomeName`. Minecraft Lab needs a pack-folder inspection that works with
   the folder alone.
4. `listVanillaBiomes` is useful for the pack readout: the founder should see
   which biomes the pack contains before opening the game. It is a supporting
   read, not a substitute for loadability.
5. Failures must name the pack folder. Start Session then says the pack is
   missing or unreadable. It never substitutes another Experiment, a vanilla
   fixture, or the Isolation Demo sandbox pack.
6. Empty store and first open: Start Session asks for a pack folder and shows
   no sample pack as if it were saved work. This package must not offer a
   hidden default pack path.
7. If worldgen-files cannot find the Experiment pack, that report belongs to
   the store or to Minecraft Lab. This package only explains a folder it is
   given. That split is accepted.

Assumed non-goals stay accepted: no `writeBiomePack`, no Vanilla Biome Card as
the first screen, no client launch from this package.

### Screens and when each operation runs

#### Start Session

Question: which pack and seed should open in Minecraft, and can this machine
start that session?

After Minecraft Lab has a pack folder:

1. `inspectPackForLaunch` (preferred name below) or the documented
   `explainBiomePack` fallback, with `minecraftVersion` from the Start Session
   picker and `packFolder` from the Experiment snapshot or the founder path.
2. The pack readout fills: pack folder, biome names and short labels, readable
   / loadable, file roles if cheap, missing references, and the named failure
   if inspection failed.
3. Start stays off until inspection returns a completed, loadable pack for
   that version. Seed, client/server, and runtime readiness are lab checks on
   top of that; worldgen-files does not start the session.
4. On Start, Minecraft Lab passes the **same** inspected `packFolder` to
   `minecraft-session` `startMinecraftSession`. Lab does not rewrite the pack.

Changing the Experiment, the pack folder, or the Minecraft version re-runs
inspection. A previous successful readout is discarded. The founder never
starts yesterday’s pack under today’s folder path.

Data-mode banner stays **REAL PACK**. Inspection is a real read-only look at
the chosen folder. There is no sample-pack default on this screen.

#### Session Status

This screen does not author packs. After `world-ready` it shows the pack
folder that was started. If Minecraft crashes or the session log names a pack
load failure, Minecraft Lab may call `readPackFile` for a named path from the
earlier inspection so the log pane can show a short excerpt. That is a
secondary aid. The session log path remains the live diagnostic.

Reopen uses the same pack folder, seed, and world path. Before Reopen, lab
re-inspects that pack folder. If the folder is gone or no longer loadable,
Reopen stays off and names the folder. Lab will not reopen a different pack.

#### Runtime Setup

This screen does not call worldgen-files. JDK, game files, and EULA belong to
`minecraft-session`. A missing vanilla cache is a worldgen-files setup result
only when inspection actually needed that cache. If a custom pack folder is
self-contained and readable, Start Session should not block on the vanilla
card cache.

#### Agent CLI

Planning command:
`make -C apps/minecraft-lab session EXPERIMENT=<id> SEED=<n> MODE=server`

The CLI calls the same functions as the screens:

1. Check runtime through minecraft-session.
2. Lab loads the Experiment from experiment-store, or takes a pack folder
   argument if the command grows one.
3. Inspect that pack folder through worldgen-files. Print biome names,
   loadable, missing references, and pack folder.
4. Start a server session only when inspection says loadable.
5. Print session id, world path, ports, and log path, then stop.

A missing Experiment id is a lab/store named miss. An unreadable pack folder
is a worldgen-files named miss. The CLI does not open a different pack.

#### Handoff from Fast Preview Lab

Open Minecraft Lab with `experimentId=<id>`. Lab loads that Experiment, takes
the pack snapshot path, then inspects that path. If the id is missing, Start
Session names the id and does not inspect a substitute folder.

### Preferred pack-folder inspection

Planning names. Phase 05 may rename syntax if the shapes and guarantees stay.

Preferred new or extended operation:

```text
inspectPackForLaunch(minecraftVersion, packFolder, optionalBiomeName)
```

If the producer prefers to keep the current names, then:

```text
explainBiomePack(minecraftVersion, optionalBiomeName, packFolder)
```

must accept an omitted biome name and return the launch fields below.
`listVanillaBiomes(minecraftVersion, packFolder)` remains a supporting read so
the pack readout can list biome names and short labels.

Requested `LaunchPackInspection` (or extended `PackExplanation`) fields:

| Field | Why Minecraft Lab needs it |
| --- | --- |
| `ok` | Inspection finished with a usable answer. |
| `readable` | False when the folder is missing, unreadable, or not a pack. Start stays off. |
| `loadable` | False when referenced ids are missing or files do not parse for this version. Start stays off. |
| `completeForLaunch` | True only when the folder is a data pack Minecraft can load for this version: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims to override. |
| `minecraftVersion` | Echo of the version Start Session asked about. |
| `packFolder` | Stable path Minecraft Lab will pass unchanged to minecraft-session. |
| `packFormat` | Datapack format from `pack.mcmeta`. |
| `packContentHash` | Stable hash of the completed pack. Session Status and the session-history pointer can record which pack bytes were opened. |
| `packSource` | `experiment-snapshot`, `founder-folder`, `vanilla-datapack`, or another named source. Start Session uses this with the REAL PACK banner. Isolation Demo sandbox packs are not a lab default. |
| `biomes` | Namespaced ids and short labels present in the pack. Empty is a named failure for a custom pack. |
| `biomeName` | Filled when the caller passed one, or when the pack contains exactly one custom biome. |
| `files` | Optional contributing `PackFileRef` list with `kind` and `role`. Useful on the readout and after a load failure. |
| `missingReferences` | Ids the pack names that are not present. Shown on Start Session. |
| `incompleteWrite` | True when the folder is still `write-incomplete`. Start stays off. |
| `waitedForWrite` | True when the producer waited for an in-flight write to the same folder, then inspected the completed pack. |
| `failure` | Empty on success. |

`completeForLaunch` is the field Start Session keys on. A single readable
biome file is not enough if noise settings, a density function, or
`pack.mcmeta` is missing. A custom hill pack that only changes the biome JSON
and leaves vanilla generation alone should still be explainable: please say
whether such a pack is `completeForLaunch` when it is a legal overlay.

Every call returns a result object. Failures carry `kind` (`permanent` or
`transient`), `code`, `message`, and the version / pack folder / biome name /
path / missing ids when known. Thrown exceptions are not the contract
Minecraft Lab will catch as the normal path.

### Supporting reads Minecraft Lab will call

```text
listVanillaBiomes(minecraftVersion, packFolder)
  -> { ok, biomes: BiomeListEntry[], failure }

readPackFile(minecraftVersion, packFolder, relativePath)
  -> PackFileContents
```

Minecraft Lab calls `listVanillaBiomes` when the pack readout needs biome
names and the inspection result did not already include them. It calls
`readPackFile` only after a named inspection or session load failure, to show
the offending file. It does not re-parse pack JSON itself.

`readVanillaBiome` is not on the first required path. Founder flow “learn a
vanilla biome as a whole place” lives in Fast Preview Lab. Minecraft Lab will
not grow a second Vanilla Biome Card unless a later lab spec asks for it.

`writeBiomePack` is not called.

### Pack folder kinds Minecraft Lab will pass

The producer should document, and inspection should accept, these
`packFolder` values:

1. **Experiment pack snapshot.** Path returned by experiment-store
   `getExperiment`. This is the main Fast Preview Lab handoff and the first
   open path when a saved Experiment exists. Inspection must treat that
   snapshot folder as an ordinary pack folder. Minecraft Lab will not convert
   store records into a second pack layout.
2. **Founder-chosen pack folder.** Typed or pasted on Start Session. May be a
   worldgen-files output folder, a snapshot copy, or any other datapack the
   founder names. Inspection reports whether it is complete and loadable. Lab
   does not invent a replacement pack.
3. **Vanilla launch source.** Minecraft Lab is also a general “start Minecraft
   with this content” tool. If the founder wants vanilla land, please say
   which `packFolder` or documented token minecraft-session should receive,
   and whether the vanilla card cache path is a legal launch pack folder. If
   vanilla launch uses the game jar with no overlay, say so explicitly.
   Minecraft Lab will not convert a vanilla dump into a datapack on its own.
4. **Not accepted as a silent default:** Isolation Demo sandbox packs, SAMPLE
   fixtures, or “latest folder in the vanilla cache.” Those appear only if the
   founder points at them, and they stay labeled as the folder they are.

### On-disk layout Minecraft Lab will hand to minecraft-session

Please freeze a launch layout note Minecraft Lab can pass through unchanged:

```text
<packFolder>/
  pack.mcmeta
  data/<namespace>/worldgen/biome/...
  data/<namespace>/worldgen/density_function/...
  data/<namespace>/worldgen/noise/...
  data/<namespace>/worldgen/noise_settings/...   (includes surface / material rules)
  data/<namespace>/worldgen/placed_feature/...
  data/<namespace>/worldgen/configured_feature/...
  data/<namespace>/worldgen/world_preset/ or dimension / biome_source files the targeted release needs
```

Please also state:

- the `pack.mcmeta` `pack_format` for the targeted Minecraft release, and the
  failure code when it does not match `minecraftVersion` (`version-mismatch`);
- whether a custom biome pack must override noise settings and placement, or
  only the biome file, for the in-game hills to change;
- the default namespace (`workshop` or caller-supplied) and how a vanilla
  overlay pack coexists with vanilla ids such as `minecraft:plains`;
- that a successful `writeBiomePack` leaves this layout complete, or returns
  `ok: false` with missing ids named and files left inspectable.

Minecraft Lab will pass this folder to minecraft-session as a data pack. It
will not rewrite ids or copy files into the vanilla cache.

### Pack identity for Session Status and session history

Start Session already shows pack folder and seed. Minecraft Lab also wants
`packContentHash` from the inspection that happened immediately before Start,
so Session Status, crash recovery, and the experiment-store session-history
pointer can name which pack bytes were opened.

Requested hash rules:

- Hash only a completed pack. Do not hash a folder mid-write.
- Same files and same version produce the same hash.
- A later rewrite of that folder produces a new hash. Reopen re-inspects and
  records the new hash, or refuses if the folder is gone.
- Document the algorithm (for example SHA-256 of sorted relative paths plus
  file bytes) so experiment-store, chunk-sampler, and Minecraft Lab can
  compare a saved snapshot with the pack that a session opened.

### Data models Minecraft Lab will display

**Pack readout on Start Session**

```text
{
  packFolder,
  minecraftVersion,
  readable,
  loadable,
  completeForLaunch,
  biomes: [{ name, label, source }],
  biomeName,                 // when known
  missingReferences,
  incompleteWrite,
  packContentHash,
  failure                    // named path / code / message when not ok
}
```

Idea text on Start Session comes from the Experiment, not from worldgen-files.
When the founder opened a bare pack folder, the readout uses biome labels and
the folder path.

**Failure object**

```text
{
  kind,                      // "permanent" | "transient"
  code,
  message,
  minecraftVersion,
  packFolder,
  biomeName,                 // when known
  path,                      // when a specific file failed
  missingReferences
}
```

Minecraft Lab maps that object onto Start Session copy. It will not show a
generic “pack error” with the folder omitted.

### Timing Minecraft Lab will assume

Please name the actual budgets in the producer response. Until then, lab will
treat these as the expected shape:

- Inspection of a normal pack folder returns promptly. A documented time bound
  is enough. Start Session shows the readout busy while the call runs. Start
  stays off until the result arrives.
- If a write to the same folder is in flight, worldgen-files waits or returns
  the last complete pack and says which. That wait is the producer’s job.
  After a documented bound, return a transient failure with the folder named.
  Do not ask Minecraft Lab to “retry once.”
- Transient filesystem busy is retried by worldgen-files with backoff bounded
  by time. After that bound, lab receives the transient failure, keeps the
  selected folder, and retries inspection with its own time-bounded backoff.
  Start stays off during that wait.
- Background sandbox cleanup in worldgen-files must not reject or drop an
  inspection of a caller-chosen folder, including an experiment-store snapshot
  folder.

Lab will not poll as a substitute for the inspection result object. Events
may update a secondary diagnostics line. The function return value is the
source of truth for enabling Start.

### Error behavior, retry, and undo

Minecraft Lab maps producer failures onto Start Session. Every mapped failure
still names the pack folder. Start stays off. The app does not invent a pack.

| Producer code (requested) | Class | Minecraft Lab behavior |
| --- | --- | --- |
| `pack-folder-missing` | permanent | Name the folder. Start off. If this was an Experiment snapshot path, also keep the Experiment id visible. |
| `version-mismatch` | permanent | Name requested version and pack format. Start off. |
| `unreadable-pack` / unreadable JSON | permanent | Name the folder and path when known. Start off. |
| `biome-not-found` | permanent | Only when the caller passed a biome name. Name that biome and the folder. |
| `missing-feature` / missing density or other id | permanent | `loadable` or `completeForLaunch` false. Name every missing id. Start off. The pack stays selected so the founder can return to Fast Preview Lab and fix it. |
| `write-incomplete` | permanent until the writer finishes or fails | Start off. Name files that landed and files that did not. |
| `vanilla-cache-missing` | permanent setup, only if inspection needed the cache | Name version and expected folder. Do not block a self-contained custom pack that does not need the cache. |
| `io-busy` | transient | Producer retries with time-bounded backoff. If still busy, lab retries inspection with time-bounded backoff, keeps the folder selected, and leaves Start off. |
| path outside pack / permission errors | permanent | Name the path. |

Undo: Minecraft Lab does not write packs, so it has no pack undo. A failed
inspection does not delete or rewrite the folder. After a crash, pack folder
and seed stay selected; Start again re-inspects, then starts a new session.
Reopen re-inspects the same folder.

Forbidden producer contracts, including copy lab would otherwise inherit:

- reject inspection and tell the founder to click again
- retry once then move on
- require Minecraft Lab to serialize pack reads with Fast Preview Lab writes
- drop an inspection because sandbox cleanup is running
- return success for a missing folder by substituting another pack

`loadable: false` on a complete snapshot is still a saved Experiment.
Minecraft Lab refuses to start that pack and keeps the missing ids visible.
It does not ask the store to delete the Experiment.

### Concurrency and customer-first rules Minecraft Lab requires

- Start Session may inspect a pack while experiment-store lists Experiments
  and while minecraft-session checks the runtime. Those are independent reads.
- Fast Preview Lab may still be writing a working pack folder. Minecraft Lab
  normally inspects the **store snapshot** after save, not the working folder.
  If the founder pastes the working folder, overlapping inspection and write
  must still be safe: worldgen-files owns the wait. Lab will not tell the
  founder to serialize.
- Concurrent inspections of the same completed snapshot folder are required.
  The founder UI and the agent CLI may both read it.
- Reads must see a complete pack or a named incomplete / missing failure.
- Sandbox cleanup never deletes an experiment snapshot folder or a
  founder-chosen folder Minecraft Lab is about to open.
- A finished inspection result stays available as a return value even if lab
  misses a `pack-explained` event.
- Background list refresh of Experiments never blocks inspection or Start.

### Events, snapshots, and telemetry

Minecraft Lab does not subscribe to worldgen-files events to decide that a
pack is ready. It inspects the folder it is about to open.

Useful producer events, if already emitted, remain notifications lab may log
on Runtime Setup secondary diagnostics:

- `pack-explained` with pack folder, biome name if any, loadable,
  completeForLaunch, packContentHash
- `biomes-listed` with pack folder and biome count
- `pack-file-read` with pack folder and relative path

Lab’s founder-visible events stay minecraft-session session events and
experiment-store saved / updated events.

State snapshot lab wants from a finished inspection, so Start Session and the
CLI can explain the pack without opening JSON:

```text
{
  packFolder,
  minecraftVersion,
  packContentHash,
  packSource,
  biomes,
  readable,
  loadable,
  completeForLaunch,
  missingReferences,
  inspectedAt
}
```

Internal worldgen-files telemetry can stay in that package. Minecraft Lab
will record, on Runtime Setup secondary diagnostics: inspection start/end,
duration, pack folder, version, whether the call waited for a write, last
permanent or transient error class. Telemetry does not replace the pack
readout, world path, or the Minecraft window.

### Testing hooks Minecraft Lab needs for Phase 06

Minecraft Lab’s validation has to cross the real package boundary. Isolated
fakes are not enough for the “do not invent a pack” claim. Please provide, as
package-local fixtures or documented sandbox outputs that do not include
Minecraft jars or vanilla dumps:

1. **Complete loadable fixture pack** — `pack.mcmeta` plus a small custom
   biome pack that inspection marks `completeForLaunch: true` and
   `loadable: true`.
2. **Complete unloadable fixture pack** — files present, `loadable: false`,
   at least one `missingReferences` id named.
3. **write-incomplete fixture or injectable state** — inspection returns
   `write-incomplete` and names the folder. Lab must keep Start off.
4. **Missing folder** — `pack-folder-missing` with the path named.
5. **Version / pack-format mismatch** — `version-mismatch`.
6. **Omitted biome name** — inspection of a pack folder with no `biomeName`
   still returns biomes, loadable, and missing references.
7. **Hash stability** — two inspections of the complete fixture return the
   same hash; a rewritten fixture returns a new hash.
8. **Concurrent inspection** — two callers inspect the same completed fixture
   at once; both succeed; neither is told to serialize.
9. **Inspection during write** — overlapping inspect and write of one folder
   proves the wait / complete-pack rule without caller serialization.
10. **Headless call** — inspection, list, and read-file run with no
    worldgen-files Isolation Demo and no browser.
11. **Snapshot folder re-read** — after experiment-store copies the fixture,
    inspection of that snapshot folder returns the same biomes, loadable
    flag, and hash as the source pack.

Cross-package validation Minecraft Lab will run in Phase 06:

- With a saved Experiment whose snapshot is the complete fixture, Start
  Session selects that Experiment, inspection succeeds, and Start can launch
  a client or server with that snapshot path.
- A handoff Experiment id that does not exist shows a named miss and never
  calls inspection on a substitute folder.
- The unloadable fixture keeps Start off and names the missing id.
- A missing pack folder names the path. Empty store asks for a pack folder
  and shows no fixture pack as saved work.
- Agent CLI inspects, refuses an unloadable pack, and can start a server only
  after a loadable inspection, with no browser.
- The same pack snapshot and seed later opened in Minecraft Lab match the
  pack Fast Preview Lab saved.

Please name the test entry points in the producer response (commands or
exported test helpers). Lab integration tests will call the public library,
not parse pack JSON through a private path.

### What Minecraft Lab will not ask this producer to do

- Write Biome Packs from ideas, or own the New Idea guess-and-check loop.
- Generate Block Volumes, sweep seeds, or draw Fast Preview.
- Prepare the Minecraft JDK / game-file cache / EULA, or start a session.
- Save Experiments or session-history pointers.
- Ship extracted vanilla dumps or game jars in git.
- Become Minecraft Lab’s first screen.

### Details Phase 05 should pin down

Please answer these in the producer response so Minecraft Lab Phase 06 can
implement the import without guessing:

1. Exact exported names and result shapes for launch inspection, including
   whether `biomeName` may be omitted.
2. Whether vanilla launch uses a materialized datapack folder, the game jar
   plus cache, or a documented token, and which `packFolder` value lab and
   minecraft-session should pass.
3. Required datapack files and `pack_format` for the targeted release, and
   whether a biome-file-only overlay is `completeForLaunch`.
4. Hash algorithm and whether `packContentHash` is on `PackExplanation`
   already.
5. Time bound and result fields for waiting on an in-flight write.
6. Full permanent / transient code list lab should map.
7. Whether a missing vanilla cache blocks inspection of a self-contained
   custom pack.
8. Import / package entry lab should depend on from `apps/minecraft-lab`.
9. Which testing fixtures worldgen-files will own, and where they live on
   disk during tests.
10. Whether `inspectPackForLaunch` should be the same function chunk-sampler
    asked for as generation preflight, or a lab-specific wrapper around one
    shared pack inspection. Minecraft Lab can call a shared inspect function
    if the launch fields above are present.

Until those answers exist, Minecraft Lab will treat a missing, unreadable, or
unloadable pack as a permanent Start refusal that names the pack folder, keep
Start off, and will not parse worldgen JSON as a second pack authority.

## 3. Producer response

This response is written from `packages/lib/worldgen-files` for `apps/minecraft-lab`. Minecraft Lab is accepted as an in-process library customer. Inspection is required before Start is enabled. This package never looks up an Experiment id and never invents a substitute pack.

### Accepted integration

Minecraft Lab imports `packages/lib/worldgen-files` into the local web app and the agent CLI, then calls:

```text
inspectPack(minecraftVersion, packFolder, biomeName?)
listVanillaBiomes(minecraftVersion, packFolder)
readPackFile(minecraftVersion, packFolder, relativePath)
getVanillaGenerationSource(minecraftVersion)
```

`inspectPackForLaunch` is a planning alias for `inspectPack`. This is the same shared inspection chunk-sampler and minecraft-session call. `biomeName` may be omitted.

`writeBiomePack` is not called on the main path. `readVanillaBiome` is not on the first required path.

Start Session keys on `completeForLaunch`. That flag shares the same completeness check as `completeForGenerator` and `completeForSession`: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims. A single readable biome file is not enough.

Launch fields on the inspection result: `ok`, `readable`, `loadable`, `completeForLaunch`, `minecraftVersion`, `packFolder`, `packFormat`, `packContentHash`, `generationSource` (lab may also treat this as `packSource`), `biomes`, `biomeName`, `files`, `missingReferences`, `incompleteWrite`, `waitedForWrite`, `hillsChangeGeneration`, `failure`.

### Pack folder kinds

1. **Experiment pack snapshot.** Inspect as an ordinary pack folder. If the store cannot find the Experiment, that miss belongs to the store or to Minecraft Lab. This package only explains a folder it is given.
2. **Founder-chosen pack folder.** Inspection reports completeness. Lab does not invent a replacement pack.
3. **Vanilla launch source.** Vanilla card cache is not a legal launch `packFolder`. Lab and minecraft-session pass token `vanilla:<minecraftVersion>` from `getVanillaGenerationSource`. Vanilla launch uses the game jar’s own data with no overlay.
4. **Not a silent default:** Isolation Demo sandbox packs, SAMPLE fixtures, or “latest folder in the vanilla cache.”

A self-contained custom pack does **not** require the vanilla card cache. Missing cache blocks inspection only when a referenced vanilla id must be checked and the cache is absent. In that case `loadable` is unknown or false with `vanilla-cache-missing` named. A missing cache does not block a custom pack whose referenced ids all live inside the pack.

### Layout, overlay, hash

Same frozen layout as the other pack-folder customers. Targeted release **26.4.1**, data pack format **129.0**. A biome-file-only overlay is `completeForLaunch` when it is a legal datapack Minecraft can enable. In-game hills change only when noise settings or density functions are overridden; `hillsChangeGeneration` reports that.

Hash algorithm matches the shared contract. Two inspections of an unchanged completed pack return the same hash. A rewrite returns a new hash. Reopen re-inspects and records the new hash, or refuses if the folder is gone.

Minecraft Lab still re-inspects the snapshot folder immediately before Start, even when the store recorded `loadable` at snapshot time.

### Timing, errors, concurrency

Inspection of a normal pack folder returns within 15 seconds. In-flight write wait is up to 30 seconds, then `write-wait-timeout`. `io-busy` is retried by this package with time-bounded backoff. Lab is not asked to “retry once.” Sandbox cleanup never rejects inspection of a caller-chosen folder, including an experiment-store snapshot folder.

Permanent codes: `pack-folder-missing`, `version-mismatch`, `unreadable-pack`, `unreadable-json`, `pack-mcmeta-missing`, `biome-not-found`, `missing-feature`, `missing-reference`, `write-incomplete`, `no-biome-files`, `not-a-datapack`, `requires-loader`, `vanilla-cache-missing` only when inspection needed the cache, `path-outside-pack`, `permission-denied`.

Transient codes: `io-busy`, `write-wait-timeout`.

`loadable: false` on a complete snapshot is still a saved Experiment. Lab refuses to start and keeps the missing ids visible.

Forbidden producer contracts stay forbidden: reject inspection and tell the founder to click again; retry once then move on; require serialization with Fast Preview Lab writes; drop inspection because sandbox cleanup is running; return success for a missing folder by substituting another pack.

### Testing hooks

Lab integration tests call the public library, not a private JSON parser. Entry points:

```sh
make -C packages/lib/worldgen-files demo-agent ARGS="inspect --version 26.4.1 --pack packages/lib/worldgen-files/fixtures/complete-hill-pack"
make -C packages/lib/worldgen-files demo-agent ARGS="inspect --version 26.4.1 --pack packages/lib/worldgen-files/fixtures/unloadable-missing-feature"
```

Fixtures owned here: `complete-hill-pack`, `unloadable-missing-feature`, `write-incomplete`, `version-mismatch`. Also: omitted biome name still returns biomes, loadable, and missing references; concurrent inspection; inspection during write; snapshot folder re-read after a byte-identical copy.

### Rejected

- Disk reads only, with Minecraft as the first report.
- Trusting store metadata without re-inspecting the snapshot folder.
- `writeBiomePack` on the Minecraft Lab main path.
- Vanilla Biome Card as Minecraft Lab’s first screen.
- Hidden default pack path.
- Blocking a self-contained custom pack on a missing vanilla card cache.

### Tradeoffs

One shared `inspectPack` serves launch, generation, session, and snapshot customers. Minecraft Lab can show the same completeness, hash, and missing ids minecraft-session will use at start.

`generationSource: experiment-snapshot` is returned when lab passes `sourceHint: "experiment-snapshot"`. Otherwise the snapshot folder inspects as `custom-pack`. Lab already knows when it loaded an Experiment.

### Open questions

None that block Phase 06.
