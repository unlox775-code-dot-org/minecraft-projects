# Customer: fast-preview-lab

Placeholder customer document. `fast-preview-lab` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

This section is written from `apps/fast-preview-lab`. Fast Preview Lab is the founder’s everyday workbench: learn a vanilla biome as a whole place, invent a Biome Pack from a Biome Idea, generate and preview blocks, sweep seeds, and save the experiment. Drawing lives in this app. Durable experiments live in `packages/datastore/experiment-store`. The app does not open the Minecraft client.

### Response to the producer’s initial understanding

The top third of this document is still the Phase 02 placeholder. It does not yet describe Fast Preview Lab as a customer. This request therefore answers the producer’s advertised job in `packages/lib/worldgen-files/README.md` and the stub spec: read a vanilla biome as a whole place, write or explain a Biome Pack, own no durable production data, read the local vanilla cache, and write into a caller-chosen folder.

That job matches what this app needs. The rest of this request makes the Fast Preview Lab integration concrete so Phase 05 can fill a real contract instead of a generic “the app will call the library.”

### Who this customer is and how it will consume the package

Fast Preview Lab is a runnable app. The founder and, later, an AI helper are its users. This app will **import `worldgen-files` as an in-process library**. It will not embed the package Isolation Demo as a UI brick, will not call the package as a remote service, and will not treat it as a datastore.

The library is a **file and biome-card data source** for screens the app owns:

| App screen | How `worldgen-files` is used |
| --- | --- |
| Vanilla Biomes | List biomes from the real vanilla cache or a chosen pack folder. Open one biome as a Vanilla Biome Card. Inspect contributing files. Data mode: real, read-only. |
| New Idea | Turn a Biome Idea into a Biome Pack in a working folder. Show guess notes and written files. Explain and validate the pack before preview. Data mode: generated pack in a caller-chosen folder. |
| Preview | Does not author files. Passes the current pack folder to `chunk-sampler`. May re-read `explainBiomePack` / `validateBiomePack` if generation fails because the pack will not load. |
| Seed Sweep | Same pack folder as Preview. No extra `worldgen-files` write. |
| Experiments | Reopen a saved pack snapshot folder. List/read/explain that snapshot. Save of the snapshot itself goes through `experiment-store`, not through this package. |
| Setup / diagnostics | Show Minecraft version, vanilla cache path, last `worldgen-files` timings, and named file errors. Secondary screen. |

Preferred integration: the four planning operations from the slice-up (`listVanillaBiomes`, `readVanillaBiome`, `writeBiomePack`, `explainBiomePack`), plus the extra calls named below that the screens cannot do honestly without them.

Alternative considered: have the app parse biome JSON, density functions, and material rules itself, and use `worldgen-files` only as a folder helper. Rejected. The founder asked to see the whole biome in plain language next to the raw files. That reading belongs in this package so Minecraft Lab and later projects reuse the same card.

Alternative considered: embed the `worldgen-files` Isolation Demo inside Fast Preview Lab. Rejected. The app owns its own Vanilla Biomes and New Idea screens. The demo remains the package-local factory floor.

### Focus inputs the app will pass

These are the same focus inputs the package Isolation Demo already names. Fast Preview Lab will set them from its own UI and from agent calls. Vanilla cache and a working sandbox folder are fallbacks, not the only legal values.

| Input | App use | Fallback the app may use until the founder changes it |
| --- | --- | --- |
| `minecraftVersion` | Every call | Current targeted Java Edition release |
| `packFolder` | Reads of vanilla or a custom pack; writes of a new pack | Local vanilla cache for reads; app-owned working folder for writes |
| `biomeName` | Namespaced id such as `minecraft:windswept_hills` or the new biome id | None until chosen. Windswept hills is only a suggested first pick on the vanilla screen. |
| `biomeIdea` | New Idea write | Empty until typed |
| `baseBiome` | Optional start for the guess | None, or the biome currently on the card |
| `requestId` | Idempotent writes and retries | App-generated opaque string |

The app will never ask this package to write into the vanilla cache. Vanilla reads stay read-only. Writes go to a folder the app chooses, then the app snapshots that folder through `experiment-store`.

### Requested library surface

Planning names below are the contract the app wants. Exact language syntax can change in Phase 05; the inputs, outputs, and failure names should not.

#### `listVanillaBiomes`

Used on the Vanilla Biomes first screen and by an agent listing biomes without the UI.

```text
listVanillaBiomes({
  minecraftVersion,
  packFolder
}) -> {
  minecraftVersion,
  packFolder,
  biomes: [{
    id,            // namespaced, e.g. "minecraft:plains"
    namespace,
    path,          // path inside the pack
    label,         // short human label
    source         // "vanilla" | "pack"
  }]
}
```

The app owns search/filter in the list. The package should return the full biome list for that pack and version, stable order (id ascending is fine).

#### `readVanillaBiome`

Used when the founder clicks a biome row or types a biome name. The card must describe the **whole place**, not only the biome JSON id.

```text
readVanillaBiome({
  minecraftVersion,
  biomeName,
  packFolder
}) -> VanillaBiomeCard
```

Requested `VanillaBiomeCard` fields:

- `id`, `label`, `minecraftVersion`, `packFolder`
- Plain-language sections: `hillsAndValleys`, `colors`, `weather`, `surface`, `vegetation`, `features`, `carvers`, `spawnAndEnvironment`, `geometry3d`, `generation`
- Climate / placement values that decide where the biome appears, when the pack has them: temperature, humidity, continentalness, erosion, depth, weirdness
- `contributingFiles`: `[{ path, role, contributes, excerpt }]` where `role` is one of `biome`, `placement`, `noise`, `density`, `material-rule`, `feature`, `carver`, `other`, and `contributes` is a list such as hills, colors, placement, surface, features, geometry
- `unknowns`: wording or files the package could not interpret safely
- `readable`: boolean

Clicking a file chip on the Vanilla Biomes screen must highlight the matching card section. The app will use `contributingFiles[].contributes` for that highlight. Please do not make the app infer roles from file paths.

#### `readPackFile`

Requested extra call. The Vanilla Biomes and New Idea screens open a side panel with a file’s role and contents. Putting every file body on the card would make the card too large for the list-and-card screen.

```text
readPackFile({
  packFolder,
  relativePath
}) -> {
  packFolder,
  relativePath,
  text,            // UTF-8 pack file body
  role?,
  contributes?
}
```

If Phase 05 prefers to include full text on `explainBiomePack` instead, the app can live with that for small packs. A dedicated read is preferred so a large density function does not have to travel with every card load.

#### `writeBiomePack`

Used on New Idea when the founder (or the app’s helper) asks to turn an idea into files.

```text
writeBiomePack({
  requestId,
  minecraftVersion,
  biomeName,
  packFolder,
  biomeIdea,
  baseBiome?,
  overwrite?       // default false
}) -> {
  requestId,
  packFolder,
  biomeName,
  files: [{ path, role, sha256 }],
  guessNotes,      // plain language: how the idea became these files
  referencedIds,
  missingReferences,
  complete
}
```

Requirements from this app:

- Write a data pack the targeted Minecraft release can load: biome file, placement, noise, density, material rules, features, and the rest of the generated land the idea needs.
- Copy schemas from that release’s vanilla data generator. Do not invent a private schema.
- Return guess notes the New Idea screen can show above the file list.
- If a referenced feature, biome, or other id is missing, fail the write, name that id, and leave `complete: false`. Do not return a pack the Preview screen would then send to `chunk-sampler` as if it were loadable.
- Write only under `packFolder`. Create the folder if needed. Do not delete unrelated packs in other folders.
- Same `requestId` plus same inputs must be safe to retry. A completed write with that id should return the same pack identity rather than a second divergent pack.
- If `overwrite` is false and `packFolder` already holds a different pack, fail permanently with that folder named. The app will choose a new working folder or pass `overwrite: true` after the founder confirms.
- Partial failure: if some files were written and the write then fails, name the folder, the files written, and the file that failed. Do not report success.

The slice-up puts the AI-assisted idea loop on this app’s New Idea screen: the helper proposes a pack, `explainBiomePack` plus generate-and-preview check it, and a bad guess stays on screen for edit or retry. This app therefore also requests a second write path for an already specified pack tree:

```text
writePackFiles({
  requestId,
  minecraftVersion,
  packFolder,
  files: [{ relativePath, text }],
  overwrite?
}) -> { requestId, packFolder, files: [{ path, sha256 }], complete }
```

Preferred first version: keep `writeBiomePack(idea)` as the main New Idea action so the app does not reimplement pack schema writing, and still provide `writePackFiles` so the founder or helper can save edited files without re-running the idea interpreter. If Phase 05 can only ship one write in the first implementation, ship `writeBiomePack` and say so; the app will keep edited JSON in the working folder itself only as a temporary bridge.

The helper that proposes the idea may live in the app. `worldgen-files` still owns turning a Biome Idea, or a specified file tree, into valid pack files on disk.

#### `explainBiomePack`

Used after Write pack, when reopening an experiment snapshot, and when Preview generation fails because a pack may be incomplete.

```text
explainBiomePack({
  minecraftVersion,
  biomeName,
  packFolder
}) -> {
  biomeName,
  packFolder,
  files: [{ path, roles, plainLanguage }],
  missingReferences: [{ id, referencedBy }],
  loadable
}
```

Each written file should get a role label the New Idea Pack Result can show: hills, colors, placement, surface, features, or geometry. If a referenced feature is missing, the explain result names that id.

#### `validateBiomePack`

Requested extra call, or an explicit part of `explainBiomePack` if the producer prefers one function. Before Fast Preview Lab calls `chunk-sampler`, it needs a yes/no that the pack is structurally loadable for this Minecraft version, with permanent errors listed.

```text
validateBiomePack({
  minecraftVersion,
  packFolder
}) -> {
  ok,
  errors: [{ class: "permanent" | "transient", path?, id?, message }],
  warnings: [{ path?, message }]
}
```

#### Telemetry snapshot

The Setup / diagnostics screen needs timings without scraping logs. Either attach `{ operation, durationMs, filesRead, filesWritten }` on every result, or provide:

```text
getWorldgenFilesStatus() -> {
  lastOperation,
  lastDurationMs,
  lastPackFolder,
  lastError?
}
```

Per-call timing on the result is preferred.

### Agent-callable path

The founder vision says an AI helper must try a guess, generate it, and look at the result, and the founder must be able to do the same by hand. Every call above must work with no browser. Vanilla Biome Cards, pack file lists, guess notes, explain results, and validation results are the machine-readable outputs. This package does not need to emit a PNG.

The app will call the same functions from its screens and from an agent loop. Please do not require the Isolation Demo process to be running.

### Events, state, and snapshots

This package owns no durable experiment list. Fast Preview Lab still wants observable write progress if `writeBiomePack` can take more than a short interactive wait, because the New Idea screen must show queued / writing / finished / failed.

Preferred: optional subscription or callback the app can attach:

| Event | Payload |
| --- | --- |
| `pack-write-started` | `{ requestId, packFolder, biomeName, minecraftVersion }` |
| `pack-write-progress` | `{ requestId, stage, message }` |
| `pack-write-finished` | `{ requestId, packFolder, biomeName, fileCount, complete }` |
| `pack-write-failed` | `{ requestId, packFolder, class, message, missingReferences? }` |

`stage` values the app can show: `resolving-base`, `writing-files`, `checking-references`.

If every operation is synchronous and short, returning the full result is enough and events can wait. In that case, say so in the producer response so the app does not invent a fake progress model.

The app does not need a long-lived package session. After a call returns, the pack folder on disk is the state. The app will persist the durable copy through `experiment-store`.

### Timing

This is the speed path. Vanilla list and card reads are local disk after the cache exists.

- `listVanillaBiomes` and `readVanillaBiome` should feel interactive on a development machine. Target: list under 500 ms and a card under 1 s for a typical vanilla biome after the cache is present. If a cold cache extract is required, return a named setup error instead of blocking the first screen with no explanation.
- `writeBiomePack` may take longer if interpretation is involved. The New Idea screen will stay busy until the call finishes or fails. Do not time out the caller and continue writing in the background without a `requestId` the app can poll.
- The package owns its own concurrency. The app will list biomes while a write is in progress, and may issue two reads at once. The package must not require the app to serialize those calls. Writes that target the same `packFolder` should be serialized inside the package. A second write to a different folder should not be rejected because another write is running.
- Background work inside the package, if any (cache indexing, temp cleanup), must not reject a list, read, explain, or write, and must not delete a pack folder the app is still using.

### Error behavior, retry, and undo

Classify every failure as **permanent** or **transient**.

Permanent, name the inputs:

- vanilla cache missing or not extracted for `minecraftVersion`
- `packFolder` missing on a read
- `biomeName` not in that pack
- pack is not a readable data pack for that version
- missing referenced id on write or explain, with the id named
- `overwrite: false` and destination already occupied
- schema the targeted release cannot load

Transient:

- temporary filesystem errors
- a cache extract still in progress, if the package owns that extract

Transient failures: the package retries with backoff bounded by time, then returns transient if still failing. Do not use “retry once then give up” as the contract. The app may retry a transient write with the same `requestId`.

Permanent failures: return immediately with a message the New Idea or Vanilla Biomes screen can show. Keep the previous successful pack folder intact. Do not replace a good working folder with a half-written pack unless `overwrite` was requested, and even then report exactly which files landed.

Undo is owned by the app and by `experiment-store`. This package should not keep an undo stack. The app will keep the previous working folder or the saved snapshot and can point `packFolder` back at it. Please make writes folder-scoped so that undo is “use the previous folder,” not “ask worldgen-files to reverse history.”

The app will not silently replace a saved pack. A failed guess stays on the New Idea screen.

### What this app will not ask `worldgen-files` to do

- Generate a Block Volume or sweep seeds (`chunk-sampler`)
- Draw the 3D Fast Preview (this app)
- Save experiments, seed rows, or notes (`experiment-store`)
- Start Minecraft or enter spectator (`minecraft-lab` / `minecraft-session`)
- Redistribute or commit Minecraft jars, assets, or extracted vanilla dumps

After a successful write, Fast Preview Lab will pass `packFolder` to `chunk-sampler`. The pack folder path and biome id must be enough for that handoff. Please document the on-disk pack layout the writer produces so the app, sampler, store snapshot, and Minecraft Lab all point at the same folder shape.

### Testing hooks the app needs before Phase 06 integration

- Read `minecraft:plains` and `minecraft:windswept_hills` from a real local vanilla cache or a clearly labeled extracted fixture pack. Do not commit Mojang files.
- Write a hill-idea pack into a temp folder and `explainBiomePack` it.
- A fixture or injected fault where a referenced feature id is missing, so the app can test the New Idea failure path.
- Faults for missing pack folder, unknown biome name, and version mismatch.
- Idempotent retry of `writeBiomePack` with the same `requestId`.
- Two overlapping reads, and a read during a write to a different folder, without the caller serializing.
- No Minecraft client required for these checks.

### Details that will make later app implementation easier

Please freeze, in the producer response and spec:

1. Exact result shapes for the Vanilla Biome Card sections and `contributingFiles`.
2. The namespaced biome id format the writer expects and returns.
3. Default pack layout under `packFolder` (`pack.mcmeta` location, `data/<namespace>/worldgen/...`).
4. Whether `writeBiomePack` interprets the Biome Idea inside this package or expects a structured guess from the app.
5. Whether `validateBiomePack` is separate from `explainBiomePack`.
6. Whether writes are synchronous in v1, and if not, the event names and how to poll by `requestId`.
7. The permanent vs transient error type the app should branch on.
8. How a missing vanilla cache is reported so Setup / diagnostics can tell the founder to download game files locally.

Fast Preview Lab will treat that response as the import contract for Vanilla Biomes, New Idea, and the pack-folder handoff to preview.

## 3. Producer response

Placeholder. Phase 05 fills this section.
