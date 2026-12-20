# Customer: minecraft-session

`packages/lib/minecraft-session` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

minecraft-session starts a local Minecraft client or dedicated server with a chosen pack and seed, then can put the player in spectator. It needs a pack folder Minecraft can load. This package writes and explains that pack. minecraft-session does not author biome ideas.

How this customer is expected to use worldgen-files:

- receive a pack folder path from Minecraft Lab or from its own Isolation Demo;
- optionally call `explainBiomePack` before `startMinecraftSession`, so a missing feature or biome is reported with the pack and biome named;
- load the pack from disk as ordinary Minecraft content. This package does not start the game.

Inputs this customer is expected to care about:

- `minecraftVersion` matching the session runtime
- `packFolder`
- `biomeName` of the custom or vanilla biome the session is meant to show

Outputs this customer needs:

- a loadable data pack on disk
- `loadable` and `missingReferences` from `explainBiomePack`
- failures that name pack folder and biome, so a session start can stop before launch

This customer may start sessions while other callers read the same pack folder. Reads must be safe to run concurrently. This package must not delete or rewrite a pack folder that a live session is using unless the caller asked `writeBiomePack` to write that same destination.

Assumed non-goals: minecraft-session does not need the Isolation Demo UI, does not generate packs, and does not save experiments.

## 2. Customer request

This section is written from `packages/lib/minecraft-session`. We start a local Minecraft Session: a client or dedicated server world loaded with a chosen pack folder and seed, then we can put a client player in spectator. We own no pack-authoring and no durable experiment data. World folders are runtime artifacts. Saved Experiments belong to `packages/datastore/experiment-store`.

We read the producer understanding above. That reading is close: Minecraft Lab or our Isolation Demo hands us a pack folder, we need a loadable datapack on disk, and an unloadable pack should fail with the pack and missing id named before launch. The details below are the contract we need before Phase 06 can start Minecraft from a real pack, an experiment snapshot, a vanilla generation source, or our labeled fixture pack.

### Who we are and where the producer is used

Callers of minecraft-session:

- `apps/minecraft-lab` reads an Experiment or a founder-chosen folder, may call worldgen-files itself on Start Session, then asks us to start that pack folder with a seed.
- Our Isolation Demo starts on a vanilla fixture pack labeled SAMPLE DATA, then lets the operator point Pack folder at a real Biome Pack.
- Our agent path (`make -C packages/lib/minecraft-session demo-agent`) takes the same pack folder with no browser.
- Later apps in this repository may import us to start Minecraft with custom content.

In every path, launch starts from a **pack folder on disk**. worldgen-files is the package that knows whether that folder is a complete, version-matched datapack Minecraft can enable. We will import worldgen-files as a library and call its public functions in-process. The worldgen-files Isolation Demo stays that package’s own factory floor. The first slice runs on one development machine, so these calls stay local library functions. Pack-written events stay notifications. The function result and a later folder read remain the source of truth.

Production composition is usually:

1. Fast Preview Lab calls `writeBiomePack`. experiment-store snapshots that pack. Minecraft Lab loads the Experiment and passes the snapshot folder, Minecraft version, and seed to `startMinecraftSession`.
2. minecraft-session preflights that folder through worldgen-files, copies a complete datapack into the world, then starts the client or server.

Isolation Demo composition is:

1. Operator leaves the fixture pack, or points Pack folder at a real pack worldgen-files wrote, at an experiment snapshot, or at another real datapack.
2. Start preflights through the same worldgen-files calls.
3. Status page Details show the preflight result: loadable, missing references, pack identity, files copied into the world, or the named failure.

Minecraft Lab may also explain a pack before calling us. We still preflight ourselves. Isolation Demo and `demo-agent` have no Minecraft Lab in front of them, and a later app may import this package directly. A missing or unloadable pack must fail inside minecraft-session with a named reason.

### Preferred integration and alternatives

**Preferred:** library import plus a required session preflight, then minecraft-session copies the completed datapack into the world’s datapacks directory and Minecraft loads that copy.

We request this shape because our public start API is:

```text
startMinecraftSession(packFolder, seed, clientOrServer, optionalWorldSavePath)
```

Callers are not required to pass a biome name. A Minecraft log line that only says the datapack failed to load is a weak customer-facing failure. The failure must name the pack folder, seed, world path, session id, and the missing id or file.

Copying the pack into the world at start is also requested. After copy, later edits to the source `packFolder` must leave the live world and a saved world on the files Minecraft actually loaded. Crash recovery and reopen can then name both the original pack folder and `packContentHash`.

**Acceptable alternative — disk reads only, Minecraft loads the source folder in place.** worldgen-files would still preflight. minecraft-session would point Minecraft at the caller’s folder. That keeps the start path smaller. It also means a Fast Preview Lab rewrite of that folder can change a live or reopened world. If Phase 05 chooses this alternative, say so explicitly and document the “source folder stays unchanged while a session or saved world uses it” rule.

**Acceptable alternative — keep current names.** If the producer prefers `explainBiomePack` and `listVanillaBiomes` over a new inspection function, those calls must accept an omitted biome name and return the session fields below, including a copy list and `packContentHash`.

**Rejected for this customer:**

- minecraft-session calls `writeBiomePack`. Authoring stays with worldgen-files and Fast Preview Lab. We load a folder that already exists.
- Waiting for `pack-written` before start. Events may appear in Isolation Demo Details. Start uses the inspection result.
- Embedding the worldgen-files Isolation Demo or Vanilla Biome Card UI in our status page.
- Treating Minecraft’s later “failed to load datapack” log as the first named failure, when worldgen-files can already say the pack is incomplete.

### Response to the producer’s assumptions

The producer understanding said preflight is optional, that we care about `biomeName`, that we load the pack from disk as ordinary Minecraft content, and that reads of a live session’s pack folder must stay concurrent and safe.

Our request:

- Preflight is **required** on every `startMinecraftSession`, including Isolation Demo fixture starts, agent starts, client starts, server starts, and reopen of an existing world save. A pack Minecraft cannot enable fails before the process launch, unless reopen is loading a world whose copied datapack already matches the requested pack (see reopen rules below).
- `biomeName` is **optional**. Minecraft Lab often knows the biome of a saved experiment. Our Isolation Demo Pack folder input and `startMinecraftSession` do not include a biome name. The producer must accept a pack-folder preflight with no biome name.
- We still load a datapack. We still do not author packs, write Experiments, or generate Block Volumes.
- We do not need a Vanilla Biome Card to start a session. A short pack summary (version, biomes present, loadable, file roles, hash) is enough for our Session Card and Details disclosure.
- We do not launch the worldgen-files Isolation Demo.
- Concurrent reads of the same pack folder are required. Minecraft Lab, chunk-sampler, experiment-store, and this package may inspect one finished folder at the same time. A live session may still be reading the source folder until our copy finishes. Callers will not serialize pack reads with start.
- worldgen-files must leave a pack folder alone while we are preflighting or copying it, unless the caller asked `writeBiomePack` to write that same destination. In that write case the producer owns the wait. We will not be told to serialize with that write.

### Requested import and operations

Planning names. Phase 05 may rename syntax if the shapes and guarantees stay.

Import path for planning: `packages/lib/worldgen-files`.

Every call returns a result object. Failures carry `kind` (`permanent` or `transient`), `code`, `message`, and the version / pack folder / biome name / path / missing ids when known. Thrown exceptions are outside the contract we will catch as the normal path.

#### 1. Required: pack-level session preflight

Preferred new or extended operation:

```text
inspectPackForSession(minecraftVersion, packFolder, optionalBiomeName)
```

If chunk-sampler’s `inspectPackForGeneration` (or an equivalent pack-folder inspection) already returns the fields below, we can call that same inspection. Session start and Block Volume generation both need a datapack Minecraft can load. Please freeze one inspection shape both packages can share, and add the session-only fields if generation inspection omits them.

If the producer keeps the current names, then:

```text
explainBiomePack(minecraftVersion, optionalBiomeName, packFolder)
listVanillaBiomes(minecraftVersion, packFolder)
```

must together produce the same inspection. `listVanillaBiomes` remains useful as a supporting read so we can name which biomes the pack contains when preflight fails or when Details is opened.

Requested `SessionPackInspection` (or extended `PackExplanation`) fields:

| Field | Why minecraft-session needs it |
| --- | --- |
| `ok` | Preflight finished with a usable answer. |
| `loadable` | False means we refuse start. |
| `completeForSession` | True only when the folder is a datapack this Minecraft version can enable: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims to provide. `loadable` on one biome file is not enough if `pack.mcmeta` or a referenced density function is missing. |
| `minecraftVersion` | Echo of the version we asked about. Start must use the same version `prepareRuntime` checked. |
| `packFolder` | Absolute or caller-stable path of the source folder. |
| `packFormat` | Datapack format number from `pack.mcmeta`. |
| `packContentHash` | Stable hash of the completed pack files. Session snapshot, crash record, and reopen record this hash so two starts of the “same folder” after a rewrite are distinguishable. |
| `generationSource` | `custom-pack`, `vanilla-datapack`, `experiment-snapshot`, or `fixture-pack`. Isolation Demo uses this with SAMPLE DATA / REAL PACK banners. |
| `namespace` | Pack namespace, such as `workshop`. |
| `biomes` | Namespaced biome ids present in the pack. An empty list is a named failure for a custom pack. |
| `biomeName` | Filled when the caller passed one, or when the pack contains exactly one custom biome. |
| `files` | Authoritative copy list: `pack.mcmeta` and every file Minecraft needs to enable this pack. Each entry has relative `path`, `kind`, `role`, and preferably `sha256`. |
| `suggestedWorldDatapackName` | Folder name to use under the world’s datapacks directory. We will not invent a second name scheme. |
| `missingReferences` | Ids the pack names that are not present. |
| `incompleteWrite` | True when the folder is still `write-incomplete`. We do not start from that folder. |
| `waitedForWrite` | True when the producer waited for an in-flight write to the same folder to finish, then inspected the completed pack. |
| `failure` | Empty on success. |

`completeForSession` is the field our start path keys on. We will copy `files` into the world. We will treat a path that escapes the pack folder as a permanent inspection failure.

#### 2. Supporting reads we will call

```text
listVanillaBiomes(minecraftVersion, packFolder)
  -> { ok, biomes: BiomeListEntry[], failure }

readPackFile(minecraftVersion, packFolder, relativePath)
  -> PackFileContents
```

We call `listVanillaBiomes` during preflight and when Isolation Demo Details needs the biome list. We call `readPackFile` after a named start or preflight failure, to show the offending file in Details, and if a listed copy file disappeared between inspection and copy. We will use worldgen-files contents and roles when that package can return them.

`readVanillaBiome` stays off the start path. `writeBiomePack` stays off the start path.

#### 3. Pack folder kinds we will pass

The producer should document, and the session preflight should accept, these `packFolder` values:

1. **Custom Biome Pack** written by `writeBiomePack` into a caller-chosen folder.
2. **Experiment snapshot folder** kept by experiment-store. After save, Minecraft Lab passes that snapshot path. Inspection of the snapshot folder must return the same completeness, loadability, file list, and hash rules as inspection of the original working pack.
3. **Vanilla generation source.** The founder may want to fly through vanilla windswept hills, and our Isolation Demo fallback is described as a vanilla fixture pack. Preferred: worldgen-files names a session-ready vanilla pack folder or token (local, gitignored, never committed) plus `generationSource: vanilla-datapack`. If a vanilla world uses the game’s own data with no overlay pack, say so explicitly and still give us a stable `packFolder` token or path. We will use worldgen-files as the authority for that vanilla source.
4. **Fixture pack.** Our Isolation Demo keeps a small fixture pack and labels it SAMPLE DATA. That fixture must satisfy the same layout and preflight contract as a real pack for the targeted version, so inspection can return `completeForSession: true` and `generationSource: fixture-pack`. We request a documented example layout. We can keep the fixture files in our package if the producer publishes the layout and pack-format rules.
5. **Any other datapack folder the operator names.** Preflight reports whether Minecraft can enable it. We keep the founder’s folder as given.

Vanilla cache used for biome cards is a read extract. Please say whether that cache path is a legal session `packFolder`. If it is a read extract rather than a datapack, name the folder or token we should pass for a vanilla session.

#### 4. On-disk layout Minecraft will enable

Please freeze a session-load layout we can copy into a world unchanged:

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

- the `pack.mcmeta` `pack_format` for the targeted Minecraft release, and the failure code when it does not match `minecraftVersion` (`version-mismatch`);
- whether a custom biome pack must override noise settings and placement, or only the biome file, for generated hills in the live world to change;
- the default namespace (`workshop` or caller-supplied) and how a vanilla overlay pack coexists with vanilla ids such as `minecraft:plains`;
- that a successful `writeBiomePack` leaves this layout complete, or returns `ok: false` with missing ids named and files left inspectable;
- whether the first session path is a folder datapack only. Our spec loads a data pack into the world. Fabric is added only if a chosen pack cannot load as a data pack. If a folder needs Fabric, preflight should say so with a named reason such as `requires-loader`, and we will report that permanent failure;
- the datapack folder name Minecraft should see inside the world (`suggestedWorldDatapackName`).

We will copy this folder into the world’s datapacks directory and enable it. We will leave ids as written and keep the vanilla cache as a separate read extract.

#### 5. Pack identity for session snapshots, crash recovery, and reopen

Each session snapshot already records pack folder, seed, mode, world path, and log path. We also need `packContentHash`, `minecraftVersion`, `generationSource`, and the copy-list identity from the preflight that happened immediately before copy.

Requested hash rules:

- Hash only a completed pack. Skip hashing a folder mid-write.
- Same files and same version produce the same hash.
- A later `writeBiomePack` into the same folder produces a new hash.
- Document the algorithm (for example SHA-256 of sorted relative paths plus file bytes) so experiment-store, chunk-sampler, Minecraft Lab, and this package can compare a saved snapshot, a generated Block Volume, and the pack a session loaded.

If two start calls overlap a write, the producer wait-or-last-complete-pack rule applies. The inspection result must say whether we received the pack after the write (`waitedForWrite`) or a named `write-incomplete` / busy failure. We start from a complete pack folder.

**Reopen rules we will implement, and the producer facts we need:**

- First start of a new world: inspect source `packFolder`, copy `files` into the world, record hash on the session snapshot.
- Reopen of an existing `worldSavePath`: inspect the requested `packFolder` again. If the world’s copied datapack hash matches, reopen that world. If the requested pack hash differs from the world’s copied pack, return a permanent failure that names both hashes, the pack folder, the world path, and the seed. The founder can then start a **new** world with the new pack. Silent replacement of a saved world’s datapack would make spectator flight disagree with the saved land.
- If the source pack folder is missing on reopen, we can still reopen when the world already contains a complete copied datapack, and the snapshot reports `sourcePackFolderMissing: true` plus the hash that was loaded. If the world copy is also missing, fail permanently and name the world path.

Please confirm those rules, or name the producer-supported alternative, in the Phase 05 response.

### When we call the producer

| minecraft-session step | worldgen-files call | On success | On failure |
| --- | --- | --- | --- |
| Accept `startMinecraftSession` | Inputs well-formed; request queued | session id returned immediately, state `queued` or `starting` | omitted pack folder stays a minecraft-session permanent failure; we keep the caller’s empty value |
| After queue, before process launch | session preflight (required) | record hash, version, biomes, copy list | permanent pack failure: start fails with pack folder, seed, session id, producer code, and missing ids named. `crashed` stays reserved for unexpected process exit. Log path is included once a log file exists |
| Copy into world | copy uses the inspection `files` list; `readPackFile` if a listed file vanished | telemetry: pack copy into the world | named path; start fails permanently if a required file cannot be copied |
| `startMinecraftSession` with existing world save | inspect requested pack; compare hash with the world’s copied pack | reopen | hash mismatch or unreadable world copy named |
| Isolation Demo Start | same preflight and copy | SAMPLE DATA or REAL PACK banner plus Session Card | Session Card names pack folder and missing ids |
| Details after failure | `readPackFile` for the named path, if any | file role and excerpt | file-missing named; start failure stays |
| Agent `demo-agent` | same preflight, no browser | prints inspection summary, then starts server or client | prints the same named failure |
| Spectator, stop, logs, capture | no further worldgen-files call required | session functions continue | pack identity stays on the snapshot |

We inspect once per accepted start. A queued start inspects when its turn arrives, so it sees the pack that exists then, and the snapshot records that hash. Background cache cleanup in minecraft-session and sandbox cleanup in worldgen-files both yield to that accepted start.

### Events, snapshots, telemetry, and timing

Producer events `pack-explained`, `pack-written`, `pack-write-failed`, and `biomes-listed` may be subscribed to for Isolation Demo Details. They are notifications. Our start path uses the inspection result object.

Requested event payloads if we subscribe:

- `pack-explained`: version, pack folder, biome name if any, loadable, completeForSession, packContentHash
- `pack-written`: version, pack folder, biome name, file count, packContentHash
- `pack-write-failed`: version, pack folder, failure code, missing references

Our customer-facing events stay `sessionEvents`: `queued`, `starting`, `world-ready`, `spectator-ready`, `stopping`, `crashed`, `stopped`. worldgen-files does not need to emit session events.

We also request a **state snapshot** we can store on `getMinecraftSession`:

```text
{
  packFolder,
  minecraftVersion,
  packContentHash,
  generationSource,
  biomes,
  loadable,
  completeForSession,
  worldDatapackName,
  inspectedAt,
  waitedForWrite,
  sourcePackFolderMissing
}
```

Internal telemetry we want available when we call worldgen-files (process-local, kept secondary):

- operation name, duration, pack folder, version
- files read and files copied
- retry attempts and backoff delay for transient IO
- whether the call waited for an in-flight write
- vanilla cache or vanilla datapack present or missing

Our Isolation Demo already lists “pack copy into the world” as telemetry. The inspection duration, hash, and `waitedForWrite` belong in that same disclosure.

Timing:

- Preflight should return promptly for a normal pack folder. A documented time bound is enough.
- If a write to the same folder is in flight, worldgen-files waits or returns the last complete pack and says which. That wait is the producer’s job. After a documented bound, return a transient failure with the folder named. A queued or accepted start stays accepted during that wait.
- Transient filesystem busy is retried by worldgen-files with backoff bounded by time. After that bound, we receive the transient failure and map it onto our start retry policy. The session record stays readable.
- A start already accepted stays accepted while preflight and copy run. Background sandbox cleanup in worldgen-files must leave that read and the caller-chosen pack folder in place.
- World-ready may still take minutes after a successful preflight, while Minecraft generates the world. That wait is ours. Preflight itself stays a pack read.

### Error behavior, retry, and undo

We map producer failures onto minecraft-session permanent / transient start failures. Every mapped failure still names pack folder, seed, session id, and world path when those exist.

| Producer code (requested) | Class | minecraft-session behavior |
| --- | --- | --- |
| `pack-folder-missing` | permanent | Start fails. Name the folder. Isolation Demo Session Card shows the path. |
| `version-mismatch` | permanent | Name requested version and pack format. Start stays refused. |
| `unreadable-pack` / unreadable JSON / missing `pack.mcmeta` | permanent | Name the path. |
| `biome-not-found` | permanent | Only when the caller passed a biome name. Name that biome and the folder. |
| `missing-feature` / missing density or other id | permanent | `loadable` or `completeForSession` false. Name every missing id. |
| `write-incomplete` | wait until the writer finishes or fails | Start stays accepted. Inspect again after the producer wait. If still incomplete after the named bound, fail and name files that landed and files that did not. |
| empty biome list on a custom pack | permanent | Name the folder. |
| `requires-loader` | permanent | Name the loader the pack needs. First path remains a data pack. |
| `vanilla-cache-missing` / vanilla session source missing | permanent setup | Name version and expected folder. Isolation Demo Runtime / Session Card shows this as a setup gap. |
| `io-busy` | transient | Producer retries with time-bounded backoff. If still busy, we retry start with our time-bounded backoff, then return transient-exhausted with the folder named. |
| path escape / permission errors | permanent | Name the path. |
| reopen pack-hash mismatch | permanent (ours, using producer hash) | Name both hashes, pack folder, world path, and seed. |

Undo: start copies a pack; it leaves the source pack folder as worldgen-files wrote it. There is no pack undo on our side. If Fast Preview Lab rewrites a pack, the next **new** world inspects again and records the new hash. Reopen of an old world keeps the old copied pack unless the hashes match. Stop and crash leave the world folder in place. Cancel of a queued start, if we later offer it, leaves source pack files in place.

A successful world-ready result requires Minecraft to enable the inspected pack. We keep a failed start as a named failure on the session snapshot.

Permanent versus transient stays visible. Transient cases show retrying. Permanent cases name pack folder, seed, world path, and session id when those exist.

### Concurrency and customer-first rules we need kept

- Minecraft Lab, Isolation Demo, chunk-sampler, and experiment-store may inspect the same completed pack folder while we start.
- A Fast Preview Lab write to that folder may overlap those reads. worldgen-files owns the wait. minecraft-session will keep start accepted and queued as needed.
- Reads must see a complete pack or a named incomplete / missing failure.
- After we copy the pack into the world, the live session no longer depends on later source-folder edits. Until that copy finishes, worldgen-files must keep the source folder readable.
- Sandbox cleanup leaves a caller-chosen pack folder we are starting from in place, and the inspection call stays accepted.
- A finished inspection result stays available to us as a return value even if we miss the `pack-explained` event.
- One live Minecraft Session at a time remains our rule. Pack inspection of other folders may still run. We own session concurrency. Pack-write concurrency stays with worldgen-files.

### UI surfaces

worldgen-files supplies the library functions for this customer. Our status page stays the minecraft-session Isolation Demo.

Our Isolation Demo Status page and Details disclosure show:

- Pack folder path
- SAMPLE DATA vs REAL PACK from our demo mode, confirmed by `generationSource` when the producer returns it
- preflight `loadable` / `completeForSession`
- missing references when start is refused
- pack hash and world datapack name after copy

Details shows inspection duration, biome list, `waitedForWrite`, copy file count, and the last producer failure object.

Minecraft Lab owns founder screens. Those screens pass us a pack folder. Vanilla Biome Card reading stays in Fast Preview Lab and the worldgen-files Isolation Demo.

### Testing hooks we need from the producer

Please provide, or document how Phase 06 can create, these real fixtures (Minecraft jars and vanilla dumps stay out of git):

1. A loadable custom pack folder for the targeted version, produced by `writeBiomePack` with the hill idea, that session preflight marks `completeForSession: true`.
2. A pack that references a missing feature or density function, with that id in `missingReferences`.
3. A missing pack folder path, returning `pack-folder-missing`.
4. A version / pack-format mismatch folder, returning `version-mismatch`.
5. A folder left `write-incomplete`, so we can prove start waits or refuses it and names the files.
6. Two overlapping inspections of one folder while a write to that folder runs, proving the wait / complete-pack rule with callers left free of serialization.
7. Vanilla session source present vs missing, each with a named result.
8. Our Isolation Demo fixture pack, once we place it, accepted as `generationSource: fixture-pack` and `completeForSession: true`.
9. An experiment-snapshot folder copy of fixture 1, inspecting to the same hash and file list.
10. A headless call of the preflight operations with no browser, printing the inspection JSON.
11. A pack whose `files` list includes `pack.mcmeta` and every worldgen file needed for copy into a world.

Cross-package validation we will run in Phase 06:

- Start seed `42` as client and as server from a worldgen-files hill pack, and from the vanilla session source.
- Same pack and seed later generate a Block Volume in chunk-sampler; spectator flight shows that land.
- Unloadable pack fails in minecraft-session with the missing id named, before a Minecraft datapack log is the only evidence.
- Reopen the saved world with the same pack hash. A rewritten pack against that same world path fails with both hashes named, and a new world path loads the rewritten pack.
- Isolation Demo fixture start shows SAMPLE DATA; a chosen worldgen-files folder shows REAL PACK.
- Agent `demo-agent` starts a server session from the hill pack and prints snapshot, world path, log path, and pack hash with no browser.

### Jobs that stay with their owning products

- Prepare the Minecraft JDK / EULA runtime, start the client or server, enter spectator, save the world, and capture a still image stay in minecraft-session.
- Generate Block Volumes and sweep seeds stay in chunk-sampler.
- Fast Preview drawing and Minecraft Lab screens stay in those apps.
- Experiment saving stays in experiment-store.
- Pack authoring stays with worldgen-files when Fast Preview Lab or the worldgen-files Isolation Demo asks for a write.
- Extracted vanilla dumps and game jars stay in the local gitignored cache, outside git.

### Details Phase 05 should pin down

Please answer these in the producer response so Phase 06 can implement the import without guessing:

1. Exact exported names and result shapes for the session preflight, including whether `biomeName` may be omitted, and whether this is the same inspection chunk-sampler will call.
2. Whether vanilla session load uses a materialized datapack folder, the game jar plus cache, or a documented token, and which `packFolder` value we pass.
3. Required datapack files and `pack_format` for the targeted release, plus `suggestedWorldDatapackName`.
4. Hash algorithm and whether `packContentHash` is already on `PackExplanation`.
5. Time bound and result fields for waiting on an in-flight write.
6. Full permanent / transient code list we should map, including `requires-loader` if a pack cannot load as a data pack.
7. Fixture-pack layout we can ship inside minecraft-session for SAMPLE DATA.
8. Import / package entry we should depend on from `packages/lib/minecraft-session`.
9. Which testing fixtures worldgen-files will own, and where they live on disk during tests.
10. Confirmation of the reopen rule: copied pack hash in the world versus a later rewritten source folder.

Until those answers exist, minecraft-session will treat a missing or unloadable pack as a permanent start failure that names the pack folder, seed, and session id. Completeness and loadability stay with worldgen-files.

## 3. Producer response

This response is written from `packages/lib/worldgen-files` for `packages/lib/minecraft-session`. Import is an in-process library. Preflight is required on every start. This package does not launch Minecraft and does not copy files into a world; it returns the copy list and hash minecraft-session uses.

### Accepted integration

minecraft-session imports `packages/lib/worldgen-files` and calls:

```text
inspectPack(minecraftVersion, packFolder, biomeName?)
listVanillaBiomes(minecraftVersion, packFolder)
readPackFile(minecraftVersion, packFolder, relativePath)
getVanillaGenerationSource(minecraftVersion)
```

`inspectPackForSession` is a planning alias for `inspectPack`. This is the same inspection chunk-sampler calls. `biomeName` may be omitted.

`writeBiomePack` and `readVanillaBiome` stay off the start path.

Preferred copy path is accepted: minecraft-session copies `inspectPack.files` into the world’s datapacks directory. The first session path is a **folder datapack**. If a pack cannot load as a data pack, inspection returns permanent `requires-loader` and names the loader. Fabric is out of this first slice unless a later spec adds it.

### Session fields on `inspectPack`

All generation fields from the shared inspection are present. Session start also uses:

| Field | Producer answer |
| --- | --- |
| `completeForSession` | Same completeness check as `completeForGenerator`. `pack.mcmeta`, matching format, and claimed worldgen files. |
| `namespace` | Pack namespace, default `workshop`. |
| `files` | Authoritative copy list, including `pack.mcmeta`, each with `path`, `kind`, `role`, `byteLength`, `sha256`. A path that escapes the pack folder is permanent `path-outside-pack`. |
| `suggestedWorldDatapackName` | `workshop-<biomePath>` when one custom biome is present, for example `workshop-steep_hills`. Otherwise `workshop-pack`, or `<namespace>-pack`. minecraft-session should use this name under the world’s datapacks directory. |
| `packContentHash` | Same hash rules as generation. |
| `incompleteWrite`, `waitedForWrite` | Same wait-or-complete-pack rule. |

`completeForSession` is the field start keys on.

### Pack folder kinds

1. Custom Biome Pack from `writeBiomePack`.
2. Experiment snapshot folder: inspect as an ordinary pack folder. Same completeness, file list, and hash as the original completed pack after a byte-identical copy.
3. Vanilla session source: vanilla card cache is **not** a legal session `packFolder`. Call `getVanillaGenerationSource(minecraftVersion)` and pass token `vanilla:<minecraftVersion>` with `generationSource: vanilla-datapack`. Minecraft loads its own vanilla data with no overlay.
4. Fixture pack: marker file `.worldgen-files-fixture` yields `generationSource: fixture-pack`. minecraft-session may keep SAMPLE DATA files in its package if they follow the frozen layout.
5. Any other datapack folder the operator names.

### Layout, format, hills

Same frozen layout as chunk-sampler. Targeted release **26.4.1**, data pack format **129.0**, `min_format` / `max_format` `[129, 0]`. Default namespace `workshop`. A custom hill pack must override noise settings and density functions for generated hills to change. A biome-file-only overlay can still be `completeForSession: true`; `hillsChangeGeneration` is then false.

Successful `writeBiomePack` leaves the layout complete, or returns `ok: false` with missing ids named.

### Hash and reopen rules

Hash rules match chunk-sampler: completed packs only; SHA-256 over version plus sorted path and file hashes; rewrite produces a new hash.

The requested reopen rules are confirmed:

- First start of a new world: inspect source `packFolder`, copy `files`, record hash.
- Reopen: inspect the requested `packFolder` again. If the world’s copied datapack hash matches, reopen. If the requested pack hash differs, minecraft-session returns a permanent failure naming both hashes, pack folder, world path, and seed. Silent replacement of a saved world’s datapack is refused.
- If the source pack folder is missing on reopen and the world still contains a complete copied datapack, reopen may proceed with `sourcePackFolderMissing: true`. If the world copy is also missing, fail permanently and name the world path.

This package supplies the hash and copy list. minecraft-session owns the world-copy comparison.

Until copy finishes, this package keeps the source folder readable. After copy, later source-folder edits do not change the live world. This package does not delete or rewrite a pack folder unless the caller asked `writeBiomePack` to write that same destination, in which case this package owns the wait.

### Timing, concurrency, errors

Same bounds as other readers: inspection within 15 seconds; in-flight write wait up to 30 seconds then `write-wait-timeout`; `io-busy` retried with time-bounded backoff. A start already accepted stays accepted during that wait. Sandbox cleanup never deletes a caller-chosen pack folder and never rejects inspection.

Permanent codes: `pack-folder-missing`, `version-mismatch`, `unreadable-pack`, `unreadable-json`, `pack-mcmeta-missing`, `biome-not-found`, `missing-feature`, `missing-reference`, `write-incomplete` after the wait bound, `no-biome-files`, `not-a-datapack`, `requires-loader`, `vanilla-generation-source-missing`, `path-outside-pack`, `permission-denied`.

Transient codes: `io-busy`, `write-wait-timeout`. If a write is still in flight when inspection starts, start stays accepted; inspection waits rather than failing immediately with `write-incomplete`. After the writer finishes, inspection runs on the completed folder. If the write ends incomplete, `write-incomplete` names files that landed and files that did not.

### Testing hooks

Same fixtures and headless `demo-agent inspect` as chunk-sampler, plus:

- inspect of a byte-identical copy of `complete-hill-pack` returns the same hash and file list;
- inspect of `vanilla:26.4.1` when the local game files exist;
- copy list includes `pack.mcmeta` and every worldgen file needed to enable the pack.

### Rejected

- minecraft-session calling `writeBiomePack`.
- Waiting for `pack-written` before start.
- Embedding this package’s Isolation Demo or Vanilla Biome Card.
- Treating Minecraft’s later datapack log as the first named failure.
- Disk-load of the source folder in place as the first path. Copy-into-world is the accepted path so a later rewrite cannot silently change a saved world.

### Tradeoffs

Copy-into-world is a little more work at start. It keeps reopen, crash recovery, and spectator flight on the files Minecraft actually loaded.

`generationSource: experiment-snapshot` is returned when the caller passes `sourceHint: "experiment-snapshot"`. Otherwise a snapshot folder inspects as `custom-pack`. minecraft-session or Minecraft Lab already knows when the path came from the store.

### Open questions

None that block Phase 06. Exact worldgen paths follow the 26.4.1 data generator.
