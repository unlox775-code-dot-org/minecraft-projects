# Customer: experiment-store

`packages/datastore/experiment-store` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

experiment-store is the durable authority for saved Biome Ideas, pack snapshots, seeds, Block Volume records, and notes. It copies pack files that this package wrote. It does not invent pack files and does not become a second worldgen reader for founder-facing biome cards, unless a later customer request asks for that.

How this customer is expected to use worldgen-files:

- receive a pack folder after Fast Preview Lab called `writeBiomePack`;
- snapshot those files into the store;
- optionally call `explainBiomePack` while saving, so the stored snapshot can record whether the pack was loadable and which files had which roles;
- optionally call `readPackFile` to copy or display one snapshot file by relative path.

Inputs this customer is expected to care about:

- `packFolder` of the pack to snapshot
- `minecraftVersion`
- `biomeName` of the biome the experiment is about
- relative file paths inside that pack

Outputs this customer needs:

- the list of pack files and their roles
- file contents for snapshot copy
- `loadable` and `missingReferences`
- failures that name the pack folder so a save can stop without storing a silent partial pack

Durability boundary: this package writes the caller’s pack folder and then returns. The store is responsible for keeping the snapshot until it is saved. This package does not keep the experiment list. If the store copies files, it should copy from a completed write result, not from a folder still marked `write-incomplete`.

The store may read pack explanations while apps save experiments. Concurrent reads are required. The store’s Isolation Demo may inspect snapshots; that demo is a customer of the store, not of this package’s UI.

Assumed non-goals: experiment-store does not call `writeBiomePack` as its primary job. Apps call write, then ask the store to save.

## 2. Customer request

`packages/datastore/experiment-store` is the durable authority for saved Experiments. Fast Preview Lab and Minecraft Lab both reopen the same idea, pack, seeds, and notes from this store. This request is written from that store’s side of the relationship.

The producer’s section 1 is accepted as the starting picture: Fast Preview Lab writes a pack, this store receives a pack folder, snapshots it, and keeps the snapshot until it is durable. This store does not author Biome Packs. `writeBiomePack` stays with Fast Preview Lab and the worldgen-files Isolation Demo.

What this store needs from worldgen-files is a **library import** used on the save path and, later, when a saved snapshot is reopened. The store copies pack bytes itself. worldgen-files tells the store which files make a complete pack, whether that pack is loadable, which files have which roles, and when a folder is still `write-incomplete`. The worldgen-files Isolation Demo UI is not embedded here. This store’s Isolation Demo remains a store inspector that calls store APIs; if a sandbox save internally inventories a pack, that is a store implementation detail, not a second worldgen workbench.

### Who is asking, and where the producer is used

Callers of this store already have a pack folder:

- Fast Preview Lab calls `writeBiomePack`, then `saveExperiment(storePath, idea, packSnapshotFolder, notes, idempotencyKey)`.
- The store Isolation Demo, in marked sandbox mode, points Pack snapshot at a real pack folder and clicks Save.
- Minecraft Lab later loads `getExperiment`, receives a **pack snapshot path inside the store**, and starts Minecraft from that path. Minecraft Lab may also call `explainBiomePack` itself. The snapshot folder this store kept must still be a pack Minecraft can load.

This store will import `packages/lib/worldgen-files` and call its public functions. It will not re-parse Minecraft JSON, guess file roles, or decide loadability with a private copy of pack rules.

Preferred save use:

1. Caller hands `packSnapshotFolder`.
2. This store inventories that folder through worldgen-files.
3. If the folder is a completed pack, this store copies the listed files into the store, keeps the inventory metadata with the experiment, and only then treats `saveExperiment` as durable.
4. If the folder is missing, unreadable, or `write-incomplete`, the save does not become a silent partial experiment. The permanent or in-progress reason names the pack folder.

`getPackSnapshotFile(storePath, experimentId, relativePath)` returns the **copied** file bytes already inside the store, plus the role hint stored at snapshot time. Re-reading the original working folder is not the contract: later edits to that folder must not change a saved experiment.

`getExperiment` returns the snapshot file list, stored roles, `minecraftVersion`, biome name or names, `loadable`, `missingReferences`, and the on-disk snapshot folder path Minecraft Lab can pass to `minecraft-session`.

### Preferred integration option, and the alternatives

**Preferred:** add one pack-folder inventory function, planning name `inventoryPackForSnapshot`, that this store can call with a pack folder even when the operator did not type a biome name. Isolation Demo sandbox Save currently has Idea, Pack snapshot path, and Notes. Fast Preview Lab knows the biome after `writeBiomePack`. Both callers must still be able to snapshot a folder.

Requested shape, planning names not frozen syntax:

```text
inventoryPackForSnapshot({
  minecraftVersion,          // required; targeted release string, e.g. "1.21.x"
  packFolder,                // required; caller-chosen folder to snapshot
  biomeName                  // optional; if omitted, inventory the pack as a folder
})
```

Success result:

```text
{
  ok: true,
  packFolder,
  minecraftVersion,
  writeState: "complete",          // or see failure
  packMcmetaPresent: true,
  namespace,                       // e.g. "workshop"
  biomeNames: ["workshop:steep_hills"],
  files: [
    {
      path: "pack.mcmeta",
      kind: "other",
      role: "other",
      byteLength,
      sha256
    },
    {
      path: "data/workshop/worldgen/biome/steep_hills.json",
      kind: "biome",
      role: "colors",
      byteLength,
      sha256
    }
    // every other file that belongs in this pack snapshot, including
    // noise settings, density functions, material rules, features, placement
  ],
  loadable: true | false,
  missingReferences: [],
  failure: null
}
```

`files` is the **authoritative copy list**. It includes `pack.mcmeta` and every file under the pack that Minecraft needs to load the saved biome as a whole place. It excludes editor droppings, temp write files, and anything outside the pack folder. Paths are relative, use `/`, and stay inside `packFolder`.

`sha256` lets this store record snapshot identity and later prove the copied bytes match the inventoried source. If hashing is expensive, return it; do not omit identity and ask the store to invent a pack fingerprint.

**Acceptable alternative:** keep the current functions and document a call sequence this store can run without a new name:

1. `listVanillaBiomes(minecraftVersion, packFolder)` to learn biome ids in the folder.
2. `explainBiomePack(minecraftVersion, biomeName, packFolder)` for the custom biome, or for each custom biome if the pack has more than one.
3. `readPackFile` only if this store needs one file’s contents during inventory. Byte copy of the snapshot may use the filesystem after the inventory lists paths.

If that alternative is chosen, `explainBiomePack` must still work when `biomeName` is omitted for a pack folder, or `listVanillaBiomes` plus explain must produce the same copy list, `loadable`, `missingReferences`, roles, and `write-incomplete` detection as `inventoryPackForSnapshot`. This store will not invent biome names by scanning JSON itself.

**Rejected for this customer:**

- Asking this store to call `writeBiomePack`. Apps write packs; this store snapshots them.
- Asking this store to own Vanilla Biome Cards. Founder-facing whole-place reading stays in Fast Preview Lab and the worldgen-files Isolation Demo.
- Treating `pack-written` / `pack-explained` events as the save trigger. Function results are the source of truth. A missed event must not hide a completed pack.
- Blind recursive folder copy with no inventory. Temp files and incomplete writes would become durable experiments.
- Copying from a folder still marked `write-incomplete`.

**Tradeoff:** inventory-plus-copy is a little slower than a raw folder copy. A Biome Pack in this slice is JSON and `pack.mcmeta`, so the extra read is acceptable. A durable experiment with the wrong file set is not.

### Requested APIs and function behavior

This store needs these worldgen-files behaviors, whether they live on a new inventory function or on the existing reads.

#### Inventory / explain for snapshot

Inputs this store will pass:

- `minecraftVersion` — the release the pack was written for. If the caller omitted it, this store will use the version recorded by the local vanilla cache and say so in store telemetry. The producer should still require an explicit version on the function.
- `packFolder` — Fast Preview Lab’s working pack folder, an Isolation Demo sandbox pack, a founder-chosen pack folder, or later this store’s own snapshot folder when re-checking a copy.
- `biomeName` when known, such as `workshop:steep_hills`.

Outputs this store will persist with the experiment:

- relative file list with `kind`, `role`, `byteLength`, and `sha256`
- `biomeNames`
- `namespace`
- `loadable`
- `missingReferences`
- `writeState`
- producer `failure` object when inventory cannot complete

Role labels this store will show on the Isolation Demo pack-file list and return from `getPackSnapshotFile`: `hills`, `colors`, `placement`, `surface`, `features`, `geometry`, `weather`, `carvers`, `spawns`, `other`. Kind labels from the producer spec (`biome`, `noise_settings`, `density_function`, `noise`, `material_rule`, `placed_feature`, `configured_feature`, `dimension`, `biome_source`, `other`) should be stored as given.

#### `readPackFile`

Optional on the copy path if inventory already listed paths and hashes. Still requested for:

- confirming one inventoried path is readable before copy
- Isolation Demo or agent inspection of a **source** folder before save
- failure shape when a listed file disappeared between inventory and copy: `path` named, `packFolder` named

`readPackFile` must refuse a path outside the pack folder. This store will treat that as a permanent snapshot failure.

#### `listVanillaBiomes`

Needed when `biomeName` was omitted, so inventory can discover ids in the pack. For a custom pack this store expects custom ids such as `workshop:steep_hills`, with `source: pack`. An empty list is not success for a snapshot: a folder with no biome files is not a Biome Pack this store should save as an experiment pack.

#### `readVanillaBiome`

Not required on the store save path. This store does not keep Vanilla Biome Cards.

#### `writeBiomePack`

Not called by this store on the first implementation. The producer understanding that apps write, then the store saves, matches this store’s spec.

### Data this store will keep from the producer

On a successful `saveExperiment`, the experiment record keeps:

- original `packSnapshotFolder` the caller named
- store-owned snapshot folder path, valid as a Minecraft data-pack directory (`pack.mcmeta` + `data/<namespace>/...`)
- `minecraftVersion`
- `biomeNames` and the biome the idea is about when known
- copied file list with roles
- `loadable` and `missingReferences` at snapshot time
- guess notes only if the **caller** passed them in `notes` or an agreed save field. This store does not call `writeBiomePack` to fetch guess notes.

This store does not keep vanilla cache extracts, downloaded jars, or the caller’s working folder as the authority. After save, Minecraft Lab and Fast Preview Lab read the store snapshot.

A complete but unloadable pack (`loadable: false`, missing references named, files fully written) may still be saved if the files are complete. The record must keep `loadable: false` and the missing ids so Minecraft Lab can refuse to start and so the founder can reopen the failed guess. An incomplete write is not saved as a finished pack snapshot.

### Timing, concurrency, and customer-first rules

- Inventory and `readPackFile` are reads. They must run concurrently with other reads of the same completed pack. Fast Preview Lab, chunk-sampler, Minecraft Lab, and this store may all inspect one finished folder at once.
- If `writeBiomePack` is still writing that folder, inventory returns `write-incomplete` (or waits until the write finishes and says that it waited). Callers of worldgen-files, including this store, are not asked to serialize with pack writes. The producer owns that wait.
- This store will hold `saveExperiment` until inventory and copy are done. A busy worldgen-files read is backpressure on the save, not a dropped experiment.
- Transient inventory failures (`io-busy` and similar) should already have been retried by worldgen-files with backoff bounded by time. If a transient failure still returns, this store will retry the **same** `saveExperiment` idempotency key. worldgen-files does not need an undo API for reads.
- Background sandbox cleanup in worldgen-files must not delete or rewrite a caller-chosen pack folder this store is inventorying or copying, and must not reject the inventory call.
- Re-running inventory on this store’s snapshot folder after copy must be allowed. The snapshot path is just another pack folder. Vanilla reference checks may still read the local vanilla cache for that `minecraftVersion`. The snapshot folder is not the vanilla cache and must not be written by worldgen-files.

### Error behavior this store needs

Every inventory, explain, list, or read-file call returns a result object. This store maps that result into its own save failure. Thrown exceptions are not a usable contract.

Permanent failures this store will treat as “do not save a finished pack snapshot”:

| Producer code | Store save result |
| --- | --- |
| `pack-folder-missing` | permanent; name store path, idea, and pack folder |
| `write-incomplete` | do not mark the experiment saved; name the pack folder and which files landed if the producer reports them. Caller may retry after the write finishes |
| `version-mismatch` | permanent; name version and pack folder |
| `destination-read-only` | not expected on inventory; if a read somehow returns it, treat as permanent and name the folder |
| path outside pack / file missing / unreadable file | permanent; name pack folder and relative path |
| no `pack.mcmeta` / no biome files | permanent; name pack folder |
| unreadable JSON | permanent; name pack folder and path |

`loadable: false` with named `missingReferences` is **not** by itself a reason to drop a complete file snapshot. This store will save the complete files and keep `loadable: false` plus the missing ids on the experiment. Minecraft Lab then refuses to start and does not invent a pack.

`vanilla-cache-missing`: if loadability cannot be decided without the cache, inventory should still return the copy list when the pack files themselves are readable, set `loadable` unknown or false with a named reason, and name the missing cache. This store can still copy a complete pack the founder already has. It must not pretend the pack was checked.

Transient failure after the producer’s time-bounded retry: this store keeps the save in its write queue and retries with the same idempotency key. The producer message must still name `minecraftVersion`, `packFolder`, and `biomeName` when known.

### Undo, retry, and idempotency

worldgen-files reads have no undo. Snapshot copy, store write queue, sequence numbers, and idempotency keys are this store’s job.

What this store asks of the producer:

- The same inventory inputs against an unchanged completed pack return the same file list and the same hashes.
- A retry after a transient failure is safe: inventory does not mutate the pack folder.
- `write-incomplete` remains visible until the folder is complete or permanently failed. This store will not copy that folder, and a later successful inventory of the completed folder is the retry.

If copy fails after inventory, this store retries copy from the inventoried list. If a listed file’s hash no longer matches, that is a permanent snapshot failure naming the path: the source folder changed during save.

### Events, state, and telemetry

This store does not subscribe to worldgen-files events to decide that a save happened. Apps call `saveExperiment`.

Useful producer events, if already emitted, remain notifications this store may log:

- `pack-explained` with pack folder, biome name, loadable
- `pack-file-read` with pack folder and relative path

This store’s own `watchExperiments` events stay store events (`experiment-saved`, and so on) after the snapshot is durable.

State snapshot this store wants from a finished inventory, so Diagnostics can explain a save without opening JSON:

- pack folder, version, biome names, file count, total bytes
- writeState, loadable, missingReferences
- duration of the inventory call
- last failure object

Internal worldgen-files telemetry can stay in that package. This store will record, in its own secondary diagnostics: inventory start/end, retry, file count copied, bytes copied, and whether loadable was true, false, or unchecked because the vanilla cache was missing.

### Testing hooks this store needs for Phase 06

Unit tests against a fake pack reader are not enough for the snapshot boundary. Please provide, as package-local fixtures or documented sandbox outputs that do not include Minecraft jars or vanilla dumps:

1. **Complete loadable fixture pack** — `pack.mcmeta` plus a small custom biome pack this store can inventory and copy. No game files.
2. **Complete unloadable fixture pack** — files present, `loadable: false`, at least one `missingReferences` id named.
3. **write-incomplete fixture or injectable state** — inventory returns `write-incomplete` and names the folder. This store’s test must show the experiment is not marked saved.
4. **Missing folder** — `pack-folder-missing` with the path named.
5. **Path escape** — `readPackFile` or inventory refuses `../` outside the pack.
6. **Hash stability** — two inventories of the complete fixture return the same paths and sha256 values.
7. **Concurrent inventory** — two callers inventory the same completed fixture at once; both succeed; neither is told to serialize.
8. **Re-inventory of a copied snapshot** — after this store copies the fixture into a store snapshot folder, inventory of that snapshot folder returns the same file list and loadable flag.
9. **Headless call** — inventory, list, explain, and read-file run with no worldgen-files Isolation Demo and no browser.

Cross-package validation this store will run in Phase 06:

- `saveExperiment` with the complete fixture pack, close and reopen the store, `getExperiment` returns the same file list and roles, `getPackSnapshotFile` returns the copied bytes, and the snapshot folder still contains `pack.mcmeta`.
- Save against the write-incomplete fixture does not create a durable experiment with a partial pack file list.
- Save of the unloadable fixture keeps the experiment and records `loadable: false` with the missing id.
- Editing the original fixture folder after save does not change `getPackSnapshotFile` output.

### What this store will do in its own later spec work

This request does not edit the experiment-store spec. For Phase 05/06 planning, the producer should assume this store will:

- import worldgen-files as a library on `saveExperiment`
- copy inventoried files into the store
- persist roles, hashes, loadable, missingReferences, version, and biome names
- return a snapshot folder path from `getExperiment` for Minecraft Lab
- keep `getPackSnapshotFile` as a read of stored bytes
- leave pack authoring, Vanilla Biome Cards, generation, preview, and Minecraft launch to their owning products

If the producer cannot offer a folder inventory without `biomeName`, say so in the producer response and name the exact call sequence, including how Isolation Demo sandbox Save, which only has a pack folder path, is supposed to snapshot that folder.

## 3. Producer response

This response is written from `packages/lib/worldgen-files` for `packages/datastore/experiment-store`. The store remains the durable authority. This package writes a caller-chosen pack folder and returns. The store copies bytes, keeps the snapshot, and owns save retries and idempotency.

### Accepted integration

experiment-store imports `packages/lib/worldgen-files` on `saveExperiment` and calls public reads. It does not call `writeBiomePack`. It does not own Vanilla Biome Cards.

Frozen inventory name:

```text
inspectPack(minecraftVersion, packFolder, biomeName?)
```

`inventoryPackForSnapshot` is a planning alias for this same function. `biomeName` may be omitted. Isolation Demo sandbox Save, which only has a pack folder path, inventories that folder with no biome name.

`minecraftVersion` is required on the function. The store may choose the version recorded by the local vanilla cache when its caller omitted one, and should say so in store telemetry.

On success, `inspectPack` returns:

- `ok: true`
- `packFolder`, `minecraftVersion`
- `writeState: "complete"`
- `packMcmetaPresent: true`
- `namespace`
- `biomeNames` / `biomes`
- `files`: authoritative copy list including `pack.mcmeta`, each with `path`, `kind`, `role`, `byteLength`, `sha256`
- `loadable`
- `missingReferences`
- `packContentHash`
- `failure: null`

`files` excludes editor droppings, temp write files, and anything outside the pack folder. Paths are relative, use `/`, and stay inside `packFolder`.

If the folder is `write-incomplete`, inspection returns that named state. The store does not copy that folder as a finished pack snapshot.

### Supporting reads

- `listVanillaBiomes` when the store wants biome ids and labels. Custom ids such as `workshop:steep_hills` return `source: pack`. An empty list on a custom pack is not success: `no-biome-files`.
- `readPackFile` to confirm one inventoried path is readable before copy, or to inspect a source folder. A path outside the pack is permanent. A listed file that disappeared between inventory and copy names `path` and `packFolder`.
- `explainBiomePack` remains available; `inspectPack` is the save-path inventory.
- `readVanillaBiome` is not required on the save path.

### Loadable false vs incomplete write

A complete but unloadable pack (`loadable: false`, missing references named, files fully written) **may** be saved. The store keeps `loadable: false` and the missing ids. Minecraft Lab then refuses to start.

An incomplete write is **not** saved as a finished pack snapshot.

`vanilla-cache-missing`: if loadability cannot be decided without the cache, inspection still returns the copy list when the pack files themselves are readable, sets `loadable` unknown with a named reason, and names the missing cache. The store can still copy a complete pack the founder already has. A self-contained custom pack whose referenced ids all live inside the pack does not need the vanilla cache to decide loadability.

### Concurrency and durability boundary

Inventory and `readPackFile` are reads. They run concurrently with other reads of the same completed pack. If `writeBiomePack` is still writing that folder, inspection waits up to 30 seconds, then inventories the completed pack and sets `waitedForWrite: true`. Callers are not asked to serialize.

This package does not keep the experiment list. After `writeBiomePack` returns, the caller owns the working folder. The store copies from a completed inspection, not from a folder still marked `write-incomplete`.

Background sandbox cleanup never deletes or rewrites a caller-chosen pack folder the store is inventorying or copying, and never rejects the inventory call. Re-inventory of the store’s snapshot folder after copy is allowed. The snapshot path is just another pack folder. This package does not write the snapshot folder.

The same inventory inputs against an unchanged completed pack return the same file list and the same hashes. Inventory does not mutate the pack folder.

### Errors the store should map

Permanent, do not save a finished pack snapshot: `pack-folder-missing`, `write-incomplete`, `version-mismatch`, `path-outside-pack`, file missing, unreadable file, `pack-mcmeta-missing`, `no-biome-files`, `unreadable-json`, `unreadable-pack`.

`loadable: false` with named `missingReferences` is not by itself a reason to drop a complete file snapshot.

Transient after this package’s time-bounded retry: `io-busy`, `write-wait-timeout`. The store keeps the save in its write queue and retries the same idempotency key.

### Events

The store does not subscribe to worldgen-files events to decide that a save happened. `pack-explained` and `pack-file-read` remain notifications the store may log. Sequence numbers start at 1.

### Testing hooks

Same fixtures as other customers, owned by this package:

1. `fixtures/complete-hill-pack/` — loadable, inspect and copy.
2. `fixtures/unloadable-missing-feature/` — complete files, `loadable: false`, missing id named.
3. `fixtures/write-incomplete/` — inspection returns `write-incomplete`.
4. Missing folder — `pack-folder-missing`.
5. Path escape — `readPackFile` or inspect refuses `../`.
6. Two inventories of the complete fixture return the same paths and sha256 values.
7. Concurrent inventory of the completed fixture.
8. Re-inventory of a copied snapshot folder returns the same file list and loadable flag.
9. Headless `demo-agent inspect` / `list` / `explain` / `read-file` with no browser.

### Rejected

- Asking the store to call `writeBiomePack`.
- Asking the store to own Vanilla Biome Cards.
- Treating pack events as the save trigger.
- Blind recursive folder copy with no inventory.
- Copying from a folder still marked `write-incomplete`.
- Requiring `biomeName` for snapshot inventory.

### Tradeoffs

Inventory-plus-copy is slower than a raw folder copy. A Biome Pack in this slice is JSON and `pack.mcmeta`, so the extra read is accepted. A durable experiment with the wrong file set is not.

Guess notes are not fetched by the store. The caller passes them in notes if they should be saved.

### Open questions

None that block Phase 06.
