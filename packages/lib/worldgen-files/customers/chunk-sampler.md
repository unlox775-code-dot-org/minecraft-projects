# Customer: chunk-sampler

`packages/lib/chunk-sampler` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

chunk-sampler generates a Block Volume or a seed sweep from a pack, with no client window. It needs a pack folder that Minecraft’s own generator can load. This package is the author and explainer of that pack. chunk-sampler does not invent biome files.

How this customer is expected to use worldgen-files:

- receive a pack folder path that this package wrote, or a vanilla/custom pack folder the founder chose;
- optionally call `explainBiomePack(minecraftVersion, biomeName, packFolder)` before generation, so an unloadable pack fails with a named missing id instead of a later generator crash;
- optionally call `listVanillaBiomes` if it needs to confirm the pack contains biomes;
- read pack files from disk while Minecraft generates. This package does not stream blocks.

Inputs this customer is expected to care about:

- `minecraftVersion` matching the runtime it will generate with
- `packFolder` on disk
- `biomeName` when explaining a custom biome

Outputs this customer needs:

- a stable on-disk data pack layout: `pack.mcmeta` plus `data/<namespace>/worldgen/...`
- `PackExplanation.loadable` and `missingReferences`
- failure objects that name the pack folder

This customer owns no pack-authoring. It owns no durable volumes; those go to the caller or to experiment-store. Concurrent generation jobs may explain the same pack folder at the same time. This package must allow concurrent reads and must not require chunk-sampler to serialize with pack writes beyond waiting for a complete folder.

Assumed non-goals for this customer: it does not call `writeBiomePack`, does not need the Vanilla Biome Card for generation, and does not launch the Isolation Demo.

## 2. Customer request

This section is written from `packages/lib/chunk-sampler`. We generate a Block Volume or a Seed Sweep from a pack folder, seed, and region, with no Minecraft client window. We own no pack-authoring and no durable experiment data. Finished volumes go to the caller. Saved ideas, pack snapshots, and volume records belong to `packages/datastore/experiment-store`.

We read the producer understanding above. That reading is close: we are handed a pack folder, we need a stable on-disk layout Minecraft’s generator can load, and an unloadable pack should fail with a named missing id. The details below are the contract we need before Phase 06 can generate from a real or fixture pack.

### Who we are and where the producer is used

Callers of chunk-sampler:

- `apps/fast-preview-lab` writes a pack with worldgen-files, then asks us to generate or sweep that folder.
- Our Isolation Demo starts on a fixture pack labeled SAMPLE DATA, then lets the operator point Pack folder at a real Biome Pack.
- Our agent path (`demo-agent generate` / `demo-agent sweep`) takes the same pack folder with no browser.
- `packages/datastore/experiment-store` and later Minecraft Lab may call us after a pack already exists.

In every path, generation starts from a **pack folder on disk**. worldgen-files is the package that knows whether that folder is a complete, version-matched, loadable Biome Pack. We will import worldgen-files as a library and call its public functions in-process. We will not embed the worldgen-files Isolation Demo, we will not call worldgen-files over HTTP, and we will not treat pack-written events as the source of truth.

Production composition is usually:

1. Fast Preview Lab calls `writeBiomePack` (and may call `explainBiomePack`).
2. Fast Preview Lab passes the resulting `packFolder` and `minecraftVersion` to `generateBlockVolume` or `sweepSeeds`.
3. chunk-sampler preflights that folder through worldgen-files, then runs Minecraft’s generator against the folder on disk.

Isolation Demo composition is:

1. Operator leaves the fixture pack, or points Pack folder at a real pack worldgen-files wrote or at another real datapack.
2. Generate / Sweep preflights through the same worldgen-files calls.
3. Volume Panel and Details show the preflight result: loadable, missing references, pack identity, or the named failure.

### Preferred integration and alternatives

**Preferred:** library import plus a required generation preflight, then Minecraft reads the pack files from disk.

We request this shape because our public generate API is `generateBlockVolume(packFolder, seed, region, generationDepth)`. Callers are not required to pass a biome name. A generator crash that only says the world failed to load is not a customer-facing failure. The failure must name the pack folder, seed, region, and the missing id or file.

**Alternative A — disk reads only.** chunk-sampler would open `pack.mcmeta` itself and let Minecraft fail later. That keeps the import graph smaller and leaves generation dependent on opaque generator logs. We reject this for the first contract.

**Alternative B — `listVanillaBiomes` plus `explainBiomePack` per biome.** This reuses the producer’s current function list. It still needs a biome name, and it does not by itself prove the pack has the worldgen files the generator needs (noise settings, density functions, material rules, placement). We can use this as a fallback if the producer extends the existing functions to cover a whole pack.

**Alternative C — wait for `pack-written`, then generate.** Events are useful as notifications. The function return value and a later folder read remain the source of truth. We will not block generation on an event subscription.

**Alternative D — chunk-sampler calls `writeBiomePack`.** Rejected. Authoring stays with worldgen-files and Fast Preview Lab. We only consume a folder that already exists.

### Response to the producer’s assumptions

The producer understanding said preflight and biome listing are optional, that we care about `biomeName` when explaining, that we do not need the Vanilla Biome Card, and that we do not call `writeBiomePack`.

Our request:

- Preflight is **required** on every generate and every sweep, including Isolation Demo fixture generates and agent generates. A pack that cannot load fails before Minecraft starts.
- `biomeName` is **optional**. Fast Preview Lab often knows the biome it just wrote. The Isolation Demo Pack folder input does not include a biome name. The producer must accept a pack-folder preflight with no biome name.
- We still do not call `writeBiomePack` on the generate path.
- We still do not need a Vanilla Biome Card to generate blocks. A short pack summary (version, biomes present, loadable, file roles) is enough for our Volume Panel and Details tab.
- We do not launch the worldgen-files Isolation Demo.
- Concurrent reads of the same pack folder are required. A seed sweep and several generate jobs may inspect the same folder at once. Callers will not serialize pack reads with generation.

### Requested import and operations

Planning names. Phase 05 may rename syntax if the shapes and guarantees stay.

Import path for planning: `packages/lib/worldgen-files`.

Every call returns a result object. Failures carry `kind` (`permanent` or `transient`), `code`, `message`, and the version / pack folder / biome name / path / missing ids when known. Thrown exceptions are not the contract we will catch as the normal path.

#### 1. Required: pack-level generation preflight

Preferred new or extended operation:

```text
inspectPackForGeneration(minecraftVersion, packFolder, optionalBiomeName)
```

If the producer prefers to keep the current names, then:

```text
explainBiomePack(minecraftVersion, optionalBiomeName, packFolder)
```

must accept an omitted biome name and return the generation fields below. `listVanillaBiomes(minecraftVersion, packFolder)` remains useful as a supporting read so we can name which biomes the pack contains when preflight fails or when Details is opened.

Requested `GenerationPackInspection` (or extended `PackExplanation`) fields:

| Field | Why chunk-sampler needs it |
| --- | --- |
| `ok` | Preflight finished with a usable answer. |
| `loadable` | False means we refuse generation. |
| `completeForGenerator` | True only when the folder is a datapack Minecraft’s generator can load for this version: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims to override. |
| `minecraftVersion` | Echo of the version we asked about, so a volume can record it. |
| `packFolder` | Absolute or caller-stable path we will pass to the generator. |
| `packFormat` | Datapack format number from `pack.mcmeta`. |
| `packContentHash` | Stable hash of the completed pack files. Block Volume and sweep results record this so two generates of the “same folder” after a rewrite are distinguishable. |
| `generationSource` | `custom-pack`, `vanilla-datapack`, or `fixture-pack`. Isolation Demo uses this with SAMPLE DATA / REAL PACK banners. |
| `biomes` | Namespaced biome ids present in the pack. Empty is a named failure for a custom pack. |
| `biomeName` | Filled when the caller passed one, or when the pack contains exactly one custom biome. |
| `files` | Contributing `PackFileRef` list with `kind` and `role` (`hills`, `geometry`, `surface`, `placement`, `features`, and the rest of the producer card). Details can show why a pack was refused. |
| `missingReferences` | Ids the pack names that are not present. |
| `incompleteWrite` | True when the folder is still `write-incomplete`. We do not generate from that folder. |
| `waitedForWrite` | True when the producer waited for an in-flight write to the same folder to finish, then inspected the completed pack. |
| `failure` | Empty on success. |

`completeForGenerator` is the field our generate path keys on. `loadable` on a single biome file is not enough if noise settings or a referenced density function are missing.

#### 2. Supporting reads we will call

```text
listVanillaBiomes(minecraftVersion, packFolder)
  -> { ok, biomes: BiomeListEntry[], failure }

readPackFile(minecraftVersion, packFolder, relativePath)
  -> PackFileContents
```

We call `listVanillaBiomes` during preflight and when Isolation Demo Details needs the biome list. We call `readPackFile` only after a named generation or preflight failure, to show the offending file in Details. We do not re-parse pack JSON ourselves when worldgen-files can return contents and role.

We do not call `readVanillaBiome` on the generate path.

#### 3. Pack folder kinds we will pass

The producer should document, and `inspectPackForGeneration` should accept, these `packFolder` values:

1. **Custom Biome Pack** written by `writeBiomePack` into a caller-chosen folder. This is the main Fast Preview Lab path.
2. **Vanilla generation source.** Founder flow “learn windswept hills, then see the blocks” needs vanilla land for a chosen version. Preferred: worldgen-files names a generation-ready vanilla pack folder (local, gitignored, never committed) or a documented vanilla datapack extract the generator can load. If vanilla generation uses the game jar with no overlay, say so explicitly and still give us a stable `packFolder` token or path plus `generationSource: vanilla-datapack`.
3. **Fixture pack.** Our Isolation Demo keeps a small fixture pack inside chunk-sampler and labels it SAMPLE DATA. That fixture must satisfy the same layout and preflight contract as a real pack for the targeted version, so `inspectPackForGeneration` can return `loadable: true` and `generationSource: fixture-pack`. We request a documented example layout, and we can keep the fixture files in our package if the producer publishes the layout and pack-format rules.
4. **Any other datapack folder the operator names.** Preflight reports whether it is complete for the generator. We do not invent a replacement pack.

Vanilla cache used for biome cards is a read extract. We need the producer to say whether that cache path is a legal generation `packFolder`. If it is not, say which folder or token we should pass for vanilla generation. chunk-sampler will not convert a vanilla dump into a datapack on its own.

#### 4. On-disk layout Minecraft will load

Please freeze a generation layout note we can hand to Minecraft unchanged:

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
- whether a custom biome pack must override noise settings and placement, or only the biome file, for generated hills to change;
- the default namespace (`workshop` or caller-supplied) and how a vanilla overlay pack coexists with vanilla ids such as `minecraft:plains`;
- that a successful `writeBiomePack` leaves this layout complete, or returns `ok: false` with missing ids named and files left inspectable.

We will pass this folder to Minecraft’s generator as a datapack. We will not rewrite ids or copy files into the vanilla cache.

#### 5. Pack identity for Block Volumes and sweeps

Each Block Volume already records pack folder, Minecraft version, seed, region, generation depth, and generation time. We also need `packContentHash` (and `generationSource`) from the preflight that happened immediately before generation.

Requested hash rules:

- Hash only a completed pack. Do not hash a folder mid-write.
- Same files and same version produce the same hash.
- A later `writeBiomePack` into the same folder produces a new hash.
- Document the algorithm (for example SHA-256 of sorted relative paths plus file bytes) so experiment-store and Minecraft Lab can compare a saved snapshot with the pack that generated a volume.

If two generate calls overlap a write, the producer wait-or-last-complete-pack rule applies. The inspection result must say whether we received the pack after the write (`waitedForWrite`) or a named `write-incomplete` / busy failure. We will not generate from a half-written folder.

### When we call the producer

| chunk-sampler step | worldgen-files call | On success | On failure |
| --- | --- | --- | --- |
| Accept `generateBlockVolume` | Inputs well-formed; request queued | request id returned immediately | malformed region / depth still fail in chunk-sampler |
| Before generator start | `inspectPackForGeneration` (required) | record hash, version, biomes; start Minecraft generator | permanent pack failure: emit `volume-failed` with pack, seed, region, and producer code / missing ids. No empty volume as success |
| `sweepSeeds` | one inspection per sweep, reused while `packContentHash` stays the same | each seed generates against that inspected pack | pack failure fails the sweep before seeds run, or fails remaining seeds with the same named pack reason. A mid-sweep hash change is a named `pack-changed` failure for seeds that have not started |
| Isolation Demo Generate / Sweep | same preflight | SAMPLE DATA or REAL PACK banner plus volume | Volume Panel names pack folder and missing ids |
| Details after failure | `readPackFile` for the named path, if any | file role and excerpt | file-missing named; volume failure stays |
| Agent `demo-agent generate` | same preflight, no browser | prints inspection summary, then writes the volume file | prints the same named failure |

We inspect once per accepted generate, and once per sweep unless the folder’s hash must be rechecked. Rechecking on every seed is acceptable if it is a cheap read. A write that lands during a sweep must not silently mix two pack versions in one sweep result.

### Events, snapshots, telemetry, and timing

Producer events `pack-explained`, `pack-written`, `pack-write-failed`, and `biomes-listed` may be subscribed to for Isolation Demo Details. They are notifications. Our generate path uses the inspection result object.

Requested event payloads if we subscribe:

- `pack-explained`: version, pack folder, biome name if any, loadable, completeForGenerator, packContentHash
- `pack-written`: version, pack folder, biome name, file count, packContentHash
- `pack-write-failed`: version, pack folder, failure code, missing references

We also request a **state snapshot** we can store on the Block Volume:

```text
{
  packFolder,
  minecraftVersion,
  packContentHash,
  generationSource,
  biomes,
  loadable,
  completeForGenerator,
  inspectedAt
}
```

Internal telemetry we want available when we call worldgen-files (process-local, not durable):

- operation name, duration, pack folder, version
- files read
- retry attempts and backoff delay for transient IO
- whether the call waited for an in-flight write
- vanilla cache or vanilla datapack present or missing

Timing:

- Preflight should return promptly for a normal pack folder. A documented time bound is enough; we will not invent one.
- If a write to the same folder is in flight, worldgen-files waits or returns the last complete pack and says which. That wait is the producer’s job. After a documented bound, return a transient failure with the folder named. Do not ask chunk-sampler to “retry once.”
- Transient filesystem busy is retried by worldgen-files with backoff bounded by time. After that bound, we receive the transient failure and map it onto our generate retry policy. The generate request record stays readable.
- A generate already accepted stays accepted while preflight runs. Background sandbox cleanup in worldgen-files must not reject or drop that read.

### Error behavior, retry, and undo

We map producer failures onto chunk-sampler permanent / transient generate failures. Every mapped failure still names pack folder, seed, and region.

| Producer code (requested) | Class | chunk-sampler behavior |
| --- | --- | --- |
| `pack-folder-missing` | permanent | `volume-failed` / sweep pack failure. Name the folder. |
| `version-mismatch` | permanent | Name requested version and pack format. Do not generate. |
| `unreadable-pack` / unreadable JSON | permanent | Name the path. |
| `biome-not-found` | permanent | Only when the caller passed a biome name. Name that biome and the folder. |
| `missing-feature` / missing density or other id | permanent | `loadable` or `completeForGenerator` false. Name every missing id. |
| `write-incomplete` | permanent until the writer finishes or fails | Do not generate. Name files that landed and files that did not. |
| `vanilla-cache-missing` / vanilla generation source missing | permanent setup | Name version and expected folder. Isolation Demo Runtime / Volume Panel shows this as a setup gap. |
| `io-busy` | transient | Producer retries with time-bounded backoff. If still busy, we retry generate with our time-bounded backoff, then return transient-exhausted with the folder named. |
| destination or permission errors | permanent | Name the path. |

Undo: generation does not write the pack. There is no pack undo on our side. If Fast Preview Lab rewrites a pack, the next generate inspects again and records the new hash. Cancel of a generate or sweep does not ask worldgen-files to roll back files.

We will not return a successful empty Block Volume when preflight fails.

### Concurrency and customer-first rules we need kept

- Many generate and sweep jobs may inspect and then read the same pack folder at the same time.
- A Fast Preview Lab write to that folder may overlap those reads. worldgen-files owns the wait. chunk-sampler will not tell its callers to serialize with pack writes.
- Reads must see a complete pack or a named incomplete / missing failure.
- Sandbox cleanup never deletes a caller-chosen pack folder we are generating from, and never rejects the inspection call.
- A finished inspection result stays available to us as a return value even if we miss the `pack-explained` event.

### UI surfaces

worldgen-files does not supply a UI brick for this customer.

Our Isolation Demo Generate and Seed Sweep screens show:

- Pack folder path
- SAMPLE DATA vs REAL PACK from our demo mode, confirmed by `generationSource` when the producer returns it
- preflight loadable / completeForGenerator
- missing references when generation is refused

Details shows inspection duration, pack hash, biome list, waitedForWrite, and the last producer failure object.

Fast Preview Lab owns founder screens. Those screens call us with a pack folder; they do not need worldgen-files UI from us.

### Testing hooks we need from the producer

Please provide, or document how Phase 06 can create, these real fixtures (no committed vanilla dumps or jars):

1. A loadable custom pack folder for the targeted version, produced by `writeBiomePack` with the hill idea, that `inspectPackForGeneration` marks `completeForGenerator: true`.
2. A pack that references a missing feature or density function, with that id in `missingReferences`.
3. A missing pack folder path, returning `pack-folder-missing`.
4. A version / pack-format mismatch folder, returning `version-mismatch`.
5. A folder left `write-incomplete`, so we can prove generate refuses it and names the files.
6. Two overlapping inspections of one folder while a write to that folder runs, proving the wait / complete-pack rule without caller serialization.
7. Vanilla generation source present vs missing, each with a named result.
8. Our Isolation Demo fixture pack, once we place it, accepted as `generationSource: fixture-pack` and `loadable: true`.
9. A headless call of the preflight operations with no browser, printing the inspection JSON.

Cross-package validation we will run in Phase 06:

- Generate seed `42` from a worldgen-files hill pack and from the vanilla generation source.
- Same pack and seed later opened in Minecraft Lab match the Block Volume at depth `blocks`.
- Unloadable pack fails in chunk-sampler with the missing id named, before a generator crash log is the only evidence.
- Sweep of eight seeds records one pack hash; rewriting the pack between sweeps changes the hash on the later volumes.

### What we will not ask this producer to do

- Generate Block Volumes, sweep seeds, or prepare the Minecraft JDK / EULA runtime.
- Draw Fast Preview or start a Minecraft session.
- Save experiments.
- Author packs because chunk-sampler asked.
- Ship extracted vanilla dumps or game jars in git.

### Details Phase 05 should pin down

Please answer these in the producer response so Phase 06 can implement the import without guessing:

1. Exact exported names and result shapes for the generation preflight, including whether `biomeName` may be omitted.
2. Whether vanilla generation uses a materialized datapack folder, the game jar plus cache, or a documented token, and which `packFolder` value we pass.
3. Required datapack files and `pack_format` for the targeted release.
4. Hash algorithm and whether `packContentHash` is on `PackExplanation` already.
5. Time bound and result fields for waiting on an in-flight write.
6. Full permanent / transient code list we should map.
7. Fixture-pack layout we can ship inside chunk-sampler for SAMPLE DATA.
8. Import / package entry we should depend on from `packages/lib/chunk-sampler`.
9. Which testing fixtures worldgen-files will own, and where they live on disk during tests.

Until those answers exist, chunk-sampler will treat a missing or unloadable pack as a permanent generate failure that names the pack folder, seed, and region, and will not parse worldgen JSON as a second pack authority.

## 3. Producer response

This response is written from `packages/lib/worldgen-files` for `packages/lib/chunk-sampler`. Import is an in-process library. Events stay notifications. The function result and a later folder read remain the source of truth.

### Accepted integration

chunk-sampler imports `packages/lib/worldgen-files` and calls public functions in-process. Generation preflight is **required** on every generate and every sweep, including Isolation Demo fixture generates and agent generates.

Exported preflight name, frozen for Phase 06:

```text
inspectPack(minecraftVersion, packFolder, biomeName?)
```

`inspectPackForGeneration` is a planning alias for this same function. `biomeName` may be omitted. When omitted, inspection covers the pack folder. When the pack contains exactly one custom biome, `biomeName` is filled on the result.

`listVanillaBiomes` and `readPackFile` remain supporting reads. `writeBiomePack` and `readVanillaBiome` stay off the generate path.

### `inspectPack` fields chunk-sampler keys on

| Field | Producer answer |
| --- | --- |
| `ok` | Inspection finished with a usable answer. |
| `loadable` | False when referenced ids are missing or files do not parse for this version. |
| `completeForGenerator` | True only when the folder is a datapack Minecraft’s generator can load for this version: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims. A single readable biome file is not enough. |
| `minecraftVersion`, `packFolder` | Echo of the inputs. Vanilla generation echoes the token below. |
| `packFormat` | `{ major, minor }` from `pack.mcmeta`. For the targeted release `26.4.1` that is `{ major: 129, minor: 0 }`. |
| `packContentHash` | Hex SHA-256 of a completed pack. See hash rules. |
| `generationSource` | `custom-pack`, `vanilla-datapack`, `fixture-pack`, or caller `sourceHint` such as `experiment-snapshot`. |
| `biomes` | Namespaced ids present. Empty on a custom pack is `no-biome-files`. |
| `biomeName` | Filled when the caller passed one, or when the pack contains exactly one custom biome. |
| `files` | Authoritative copy list: `pack.mcmeta` plus every file Minecraft needs, each with `path`, `kind`, `role`, `byteLength`, `sha256`. |
| `missingReferences` | Ids the pack names that are not present. |
| `incompleteWrite` | True when the folder is still `write-incomplete`. |
| `waitedForWrite` | True when this call waited for an in-flight write to the same folder, then inspected the completed pack. |
| `hillsChangeGeneration` | True when the pack overrides noise settings or density functions. A biome-file-only overlay can still be `completeForGenerator: true` and leave vanilla hills. |
| `failure` | Empty on success. |

`completeForGenerator`, `completeForSession`, and `completeForLaunch` share one completeness check in this slice. chunk-sampler keys on `completeForGenerator`.

### Pack folder kinds

1. **Custom Biome Pack** written by `writeBiomePack`. Main Fast Preview Lab path.
2. **Vanilla generation source.** The vanilla card cache is a read extract and is **not** a legal generation `packFolder`. Call `getVanillaGenerationSource(minecraftVersion)`. On success it returns `packFolder: "vanilla:<minecraftVersion>"` and `generationSource: "vanilla-datapack"`. Pass that token to `inspectPack` and to `generateBlockVolume`. Generation uses the game’s own vanilla data with no overlay pack. Missing game files or cache: `vanilla-generation-source-missing`, naming version and expected folder.
3. **Fixture pack.** A folder datapack that includes the marker file `.worldgen-files-fixture` inspects as `generationSource: "fixture-pack"`. chunk-sampler may keep its SAMPLE DATA files in its own package if they follow the layout below.
4. **Any other datapack folder the operator names.** Inspection reports completeness. This package does not invent a replacement pack.

### Frozen generation layout

```text
<packFolder>/
  pack.mcmeta
  data/<namespace>/worldgen/biome/...
  data/<namespace>/worldgen/density_function/...
  data/<namespace>/worldgen/noise/...
  data/<namespace>/worldgen/noise_settings/...
  data/<namespace>/worldgen/placed_feature/...
  data/<namespace>/worldgen/configured_feature/...
  data/<namespace>/worldgen/world_preset/ or dimension / biome_source files the targeted release needs
```

Targeted release for first implementation: Minecraft Java Edition **26.4.1**. Data pack format **129.0**. `writeBiomePack` writes:

```json
{
  "pack": {
    "description": "Workshop biome pack",
    "min_format": [129, 0],
    "max_format": [129, 0]
  }
}
```

A mismatch with `minecraftVersion` returns `version-mismatch`. Default namespace is `workshop`. A custom pack may also override vanilla ids under `minecraft` when the idea needs that overlay. Generated hills change only when noise settings or density functions are overridden. A successful `writeBiomePack` leaves this layout complete, or returns `ok: false` with missing ids named and files left inspectable.

Phase 06 copies worldgen schemas and any renamed folders from the 26.4.1 vanilla data generator. If a path differs from the list above, that generator is the authority.

### Hash rules

Hash only a completed pack.

Algorithm: SHA-256 over UTF-8 `minecraftVersion`, a newline, then for each file in the copy list sorted by relative path with `/`: the path, a NUL byte, the lowercase hex SHA-256 of the file bytes, and a newline. The result is lowercase hex.

Same files and same version produce the same hash. A later `writeBiomePack` into the same folder produces a new hash. `packContentHash` is on `inspectPack`, on a completed `writeBiomePack`, and on `explainBiomePack`.

### Timing, concurrency, errors

- Ordinary inspection of a normal pack folder returns within **15 seconds**, including time-bounded IO retries. Typical packs return much sooner.
- If a write to the same folder is in flight, this package waits up to **30 seconds**, then inspects the completed pack and sets `waitedForWrite: true`. After that bound it returns transient `write-wait-timeout` with the folder named.
- Transient `io-busy` is retried by this package with backoff bounded by those same times. After the bound, chunk-sampler receives the named transient failure.
- Concurrent reads of one completed folder are required. Callers do not serialize.
- Sandbox cleanup never rejects inspection and never deletes a caller-chosen pack folder.
- Reads see a complete pack or a named incomplete / missing failure.

Permanent codes chunk-sampler should map: `pack-folder-missing`, `version-mismatch`, `unreadable-pack`, `unreadable-json`, `pack-mcmeta-missing`, `biome-not-found` (only when a biome name was passed), `missing-feature`, `missing-reference`, `write-incomplete`, `no-biome-files`, `not-a-datapack`, `vanilla-cache-missing`, `vanilla-generation-source-missing`, `path-outside-pack`, `permission-denied`, `requires-loader`.

Transient codes: `io-busy`, `write-wait-timeout`.

Generate from a folder whose `completeForGenerator` is false is refused. This package does not generate blocks.

### Testing hooks worldgen-files owns

Package-local fixtures, JSON and `pack.mcmeta` only, never vanilla dumps or jars:

- `packages/lib/worldgen-files/fixtures/complete-hill-pack/`
- `packages/lib/worldgen-files/fixtures/unloadable-missing-feature/`
- `packages/lib/worldgen-files/fixtures/write-incomplete/`
- `packages/lib/worldgen-files/fixtures/version-mismatch/`

Headless:

```sh
make -C packages/lib/worldgen-files demo-agent ARGS="inspect --version 26.4.1 --pack <folder>"
```

A hill-idea `writeBiomePack` into a sandbox is also a loadable custom pack fixture Phase 06 can create at test time.

### Rejected

- Disk-only generation with Minecraft as the first named failure.
- Waiting for `pack-written` before generate.
- chunk-sampler calling `writeBiomePack`.
- Treating the vanilla card cache path as a generation pack folder.
- Asking callers to serialize with pack writes.

### Tradeoffs

One shared `inspectPack` replaces four customer-specific inspection names. Completeness flags stay on that one result so chunk-sampler, minecraft-session, and Minecraft Lab do not drift.

A biome-file-only overlay is accepted as complete when it is a legal datapack. Hills then stay vanilla. `hillsChangeGeneration` reports that fact.

### Open questions for later slices

Worldgen folder names follow the 26.4.1 data generator. If Mojang renamed a folder in that release, Phase 06 uses the generator path and records it in the spec Resolution. That is an implementation lookup, not a customer-contract change.
