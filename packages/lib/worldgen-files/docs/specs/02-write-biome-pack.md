Depends On: 01-vanilla-cache-list-read-explain-inspect.md

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:04Z
Product: packages/lib/worldgen-files

# 02 — Hill-idea writer (`writeBiomePack`)

This work order adds `writeBiomePack`: turn a Biome Idea into a Biome Pack the targeted game can load, with guess notes in ordinary language. It depends on the inspect/read surface from `01-vanilla-cache-list-read-explain-inspect.md`. After a write, this package runs `explainBiomePack` and `inspectPack` on the written folder.

The Isolation Demo, `demo-agent`, overlapping-write click-through, and live write-recovery proofs are specified in `03-isolation-demo-concurrency-write-recovery.md`. This spec still implements the write queue, complete-file writes, and named incomplete-write results so those later proofs have a real writer to exercise.

This package consumes no other package in the selected slice. Cross-product spec dependencies: none. Callers such as `apps/fast-preview-lab` import this library; they are not implementation dependencies of this spec.

## Goal

Let a caller turn a Biome Idea into a Biome Pack the current targeted game can load, with guess notes in ordinary language. Fast Preview Lab owns the founder-facing guess-and-check loop. This package owns the file write.

Targeted first-implementation release: Minecraft Java Edition **26.4.1**, data pack format **129.0**. `writeBiomePack` writes `pack.mcmeta` with `min_format` and `max_format` `[129, 0]`.

## Terms

| Name | Meaning |
| --- | --- |
| Biome Idea | A plain-language description of a whole place, such as “hills a bit steeper and closer than vanilla hills, grass on top.” |
| Biome Pack | The Minecraft data pack that realizes a biome: `pack.mcmeta` plus JSON under `data/<namespace>/` for the biome file, placement, noise settings, density functions, material rules, features, and the other files that generate the land. |
| Guess notes | Plain-language sentences that say how a Biome Idea was turned into pack files, what was copied from a base biome, and which wording could not be interpreted safely. |
| Sandbox pack folder | A package-local gitignored folder used for test writes. Isolated from vanilla cache and from the experiment store. |
| Namespace | Default `workshop` unless the caller supplies another namespace. |

## Library surface

Import path: `packages/lib/worldgen-files`.

```text
writeBiomePack({
  minecraftVersion,
  packFolder,          // destination working folder, not the vanilla cache
  biomeIdea,           // required, non-empty
  biomeName,           // optional; namespaced id or new name such as "steep_hills"
  namespace,           // optional; default "workshop"
  baseBiome            // optional; often the biome currently on the Vanilla Biome Card
})
```

If `biomeName` is omitted, this package derives a namespaced id from the idea or base biome and returns the id that was written.

The destination folder is created if the parent exists and the destination is writable. The vanilla cache is read-only and rejected as a destination with `destination-read-only`. The cache stays unchanged.

Completed writes return `namespace`, `packContentHash`, and `waitedBecause` when the write was queued behind an earlier write to the same folder. `packContentHash` uses the same hash rules as `inspectPack` in spec `01-vanilla-cache-list-read-explain-inspect.md`.

The caller owns the destination folder after the write returns. This package does not keep an experiment list. A failed write does not replace a previously saved Experiment. This package has no pack undo API. Clear does not delete the working folder or a saved snapshot.

### BiomePackResult

- `ok`: true or false
- `packFolder`
- `biomeName`: the biome id written
- `namespace`
- `files`: list of written `PackFileRef`
- `guessNotes`: list of plain-language sentences
- `uninterpretedPhrases`: idea wording that could not be applied safely
- `missingReferences`: ids the pack names that are not present
- `packContentHash` when the write completed
- `waitedBecause`: empty, or that this write was queued behind an earlier write to the same folder
- `failure`: empty on success; on failure, a named reason with kind `permanent` or `transient`

`PackFileRef` is the same shape as spec `01-vanilla-cache-list-read-explain-inspect.md`: `path`, `kind`, `role`.

### Failure codes this writer must return

Permanent: `idea-empty`, `destination-read-only`, `pack-folder-missing` when the parent cannot be used, `missing-feature`, `missing-reference`, `write-incomplete`, `version-mismatch`, `permission-denied`, `unreadable-json` when a copied base file cannot be read.

Transient: `io-busy`. This package retries transient IO with backoff bounded by time. Writes may take up to 30 seconds. After the bound, return the named transient failure. Do not ask the caller to “try once.”

Every function returns a result object. A thrown exception is not the customer contract. Failure fields remain `kind`, `code`, `message`, and `minecraftVersion`, `packFolder`, `biomeName`, `path`, and `missingReferences` when known. An incomplete write reports which files were written and which were not.

## writeBiomePack behavior

First implementation guess, in order:

1. Resolve `baseBiome`. If omitted, use `minecraft:windswept_hills` when the idea mentions hills, otherwise `minecraft:plains`. Record that choice in guess notes.
2. Copy the base biome’s contributing files into the destination under the chosen namespace, rewritten so ids point at the new files. Read those base files from the vanilla cache, or from the caller’s pack folder when the base biome lives there.
3. Apply interpreted idea phrases:
   - steeper / taller hills: raise the density or noise amplitude that controls hill height;
   - closer / tighter hills: shorten the horizontal noise scale so hills sit nearer each other;
   - grass on top: set material rules so the surface block is grass;
   - other phrases that this version cannot apply stay in `uninterpretedPhrases` and in guess notes.
4. Write `pack.mcmeta`, the biome file, placement, noise settings, density functions, material rules, and the features the base biome needs. Write 26.4.1 `pack.mcmeta` format 129.0.
5. Run `explainBiomePack` and `inspectPack` on the written folder. If a referenced feature or density function is missing, return `ok: false`, name the missing ids, and leave the destination files in place so a caller can inspect them. Do not report success for an unloadable pack.
6. Return guess notes that a founder can read without opening JSON.

A successful write leaves this layout complete, or returns `ok: false` with missing ids named and files left inspectable:

```text
<packFolder>/
  pack.mcmeta
  data/<namespace>/worldgen/biome/...
  data/<namespace>/worldgen/density_function/...
  data/<namespace>/worldgen/noise/...
  data/<namespace>/worldgen/noise_settings/...
  data/<namespace>/worldgen/placed_feature/...
  data/<namespace>/worldgen/configured_feature/...
```

A custom hill pack must override noise settings and density functions for generated hills to change. Phase 06 copies worldgen schemas from the 26.4.1 vanilla data generator. If a path differs from the list above, that generator is the authority.

The package writes files completely, then replaces any previous pack files for the same biome ids in that destination. If the process stops mid-write, the next call reports `write-incomplete` with the files that landed and finishes or fails with a named reason. The package owns that recovery. Callers do not serialize writes. Spec `03-isolation-demo-concurrency-write-recovery.md` proves recovery against a live interrupted write; this spec must implement the recovery path and the named `write-incomplete` result.

### Concrete operation sentence

`writeBiomePack` with version `26.4.1`, the sandbox folder, idea “hills a bit steeper and closer than vanilla hills, grass on top.”, and base `minecraft:windswept_hills` returns the written Biome Pack files and guess notes.

## AI-assisted judgment

Fast Preview Lab may propose a Biome Idea or ask this package to write a pack. `writeBiomePack` may apply a deterministic guess in the first version, or accept files proposed by a helper. A general natural-language model is not a required first-version dependency. The first write path may be a deterministic guesser with guess notes. A later spec may add a model-backed guesser if the deterministic path cannot carry the founder’s hill idea.

Independent checks owned here:

- referenced ids must exist in the written pack or in the vanilla files the pack is allowed to use;
- `explainBiomePack` must mark the pack loadable;
- uninterpreted idea wording must be listed.

If the pack is unloadable, `writeBiomePack` returns failure with the missing ids named. The helper does not silently replace a caller’s existing pack files in a real folder without writing the new files completely and returning the result. Generation and preview, owned by other products, remain the land check. Minecraft remains the truth check.

## Concurrency and customer-first rules for writes

- Writes to one destination folder are queued by this package in arrival order.
- A second write to the same folder is queued, not rejected. `waitedBecause` says so.
- The package never drops a write to simplify its own work.
- Background cleanup of the sandbox yields to in-flight reads and writes, and never deletes a caller-chosen destination folder.
- Transient `io-busy` is retried with backoff bounded by the write time budget of 30 seconds.
- Callers are not told to serialize. “Callers must serialize with X” is a provider bug, not a contract.
- Durable destination files are saved, or held and retried until saved. Permanent loss happens only on a truly permanent error, and is reported precisely: which files landed, which did not, which folder, which biome.

Forbidden producer contracts: reject a write and let the caller retry once; retry once then move on; drop a write and emit an error; no backlog; require the caller to serialize writes.

## Events

| Event | When | Payload |
| --- | --- | --- |
| `pack-written` | `writeBiomePack` finished with `ok: true` | version, pack folder, biome name, file count |
| `pack-write-failed` | `writeBiomePack` finished with `ok: false` | version, pack folder, biome name, failure code, missing references |

Every event carries a sequence number starting at 1, continuing the process sequence from spec `01-vanilla-cache-list-read-explain-inspect.md`. Events are notifications. The function return value remains the source of truth. A missed event must not hide a completed write: the caller still has the result object, and a later `explainBiomePack` can re-read the folder.

Internal telemetry for later Diagnostics: operation name, duration, pack folder, version, biome name, files written, guess-note count, uninterpreted phrases, retry attempts for transient IO.

## Customer assumptions this spec must satisfy

- **fast-preview-lab** writes with optional biome name and namespace, then explains and inspects. Optional destination `biomeName` and `namespace` are accepted. Default namespace is `workshop`. If the founder leaves the name empty, this package derives a namespaced id and returns the id that was written. New Idea working pack folder is a caller-chosen folder, not the vanilla cache.
- **Isolation Demo** defaults writes to the sandbox. That demo is built in spec `03-isolation-demo-concurrency-write-recovery.md`. This spec must already accept the sandbox as a legal destination.
- **experiment-store**, **chunk-sampler**, **minecraft-session**, and **minecraft-lab** do not call `writeBiomePack` on their main paths. They inspect the folder this writer produced.

## Implementation checklist

- [x] Export `writeBiomePack` from the package entry created in spec `01-vanilla-cache-list-read-explain-inspect.md`.
- [x] Implement the first hill-idea phrases, optional biome name and namespace, guess notes, and uninterpreted wording.
- [x] Write 26.4.1 `pack.mcmeta` format 129.0.
- [x] Copy and rewrite the base biome’s contributing files under the chosen namespace.
- [x] After write, run `explainBiomePack` / `inspectPack`. Fail the write if a referenced id is missing. Leave files inspectable.
- [x] Reject the vanilla cache as a destination with `destination-read-only`.
- [x] Queue writes per destination folder; retry transient IO with time-bounded backoff.
- [x] Return `namespace`, `packContentHash`, and `waitedBecause` on the result.
- [x] Report `write-incomplete` with files that landed and files that did not. Own recovery on the next call.
- [x] Emit `pack-written` and `pack-write-failed` with sequence numbers.
- [x] Keep vanilla data, sandbox packs, and game files out of git.
- [x] Run the acceptance criteria and record results in this spec’s Resolution section when implementation is complete.
- [x] Leave `Spec Status: unresolved` until that validation is done.

## Acceptance criteria

This spec is complete only when all of the following are true.

1. `writeBiomePack` is exported and returns a `BiomePackResult` object. Thrown exceptions are not the customer contract.
2. `writeBiomePack` with the hill idea “hills a bit steeper and closer than vanilla hills, grass on top.”, base `minecraft:windswept_hills`, version `26.4.1`, and a sandbox destination writes a pack folder containing `pack.mcmeta` with format 129.0 and a biome file, and returns guess notes, `biomeName`, `namespace`, and `packContentHash`.
3. `explainBiomePack` on that folder labels hills or geometry, surface, and features. `inspectPack` on that folder with no biome name returns `completeForGenerator: true`, a copy list that includes `pack.mcmeta`, and a `packContentHash` equal to the hash returned by the completed write.
4. A rewrite of the same folder returns a new hash. Two inspections of the completed rewritten folder return the same new hash.
5. An empty idea fails with `idea-empty` and writes no pack.
6. `writeBiomePack` into the vanilla cache folder fails with `destination-read-only`. The cache stays unchanged.
7. A pack that references a missing feature fails with that id named, `ok: false`, and destination files left inspectable.
8. If `biomeName` is omitted, the result returns the namespaced id that was written. Optional `namespace` is honored; omitted namespace defaults to `workshop`.
9. Uninterpreted idea wording stays in `uninterpretedPhrases` and in guess notes.
10. Writes to one destination folder are queued in arrival order. A second write is accepted and queued. Callers are not required to serialize. Spec `03-isolation-demo-concurrency-write-recovery.md` proves two overlapping writes both complete and the later idea wins; this spec must already implement that queue.
11. Tests against fakes are not enough for items 2 and 3. Those use real local vanilla data when the cache exists, or record a setup skip that names the missing cache. The write itself must land real files on disk.
12. No Minecraft jar, asset, or extracted vanilla dump is committed.

## Out of scope for this spec

- Rebuilding the read surface already specified in `01-vanilla-cache-list-read-explain-inspect.md`, except as needed to call it after a write.
- Isolation Demo page, `demo-agent`, and the live overlapping-write / write-recovery proofs (`03-isolation-demo-concurrency-write-recovery.md`).
- Generating Block Volumes, drawing Fast Preview, launching Minecraft, or saving experiments.
- A required model-backed guesser.

## Resolution

Resolved on 2026-12-20 after implementing `writeBiomePack` in `packages/lib/worldgen-files`.

The package entry `index.js` exports async `writeBiomePack`. Every call returns a `BiomePackResult` object. Failures carry `kind`, `code`, `message`, and version / folder / biome / path / missing ids when known. Thrown exceptions are not the customer contract.

First-version write path is a deterministic guesser. It copies the base biome’s contributing files from the vanilla cache, or from the destination folder when the base biome lives there, rewrites copied ids into the chosen namespace, and applies steeper / closer / grass-on-top phrases. 26.4.1 configured features stay in `data/<namespace>/worldgen/feature/`. Writes land complete files through a staging folder, then replace previous pack files for the same biome. Writes to one destination folder are queued. Transient IO retries with backoff bounded by 30 seconds. An interrupted write leaves `.worldgen-files-write-incomplete`; the next `writeBiomePack` recovers from the journal and staging files or returns `write-incomplete` with landed and missing files named.

Validation: `make -C packages/lib/worldgen-files test` — 30 tests, 30 passed, 0 skipped.

1. `writeBiomePack` is exported and returns a result object for bad input.
2. Hill idea write against the real vanilla cache wrote `pack.mcmeta` format 129.0, a biome file, guess notes, `biomeName`, `namespace`, and `packContentHash`.
3. `explainBiomePack` on that folder labeled hills or geometry, surface, and features. `inspectPack` with no biome name returned `completeForGenerator: true`, a copy list including `pack.mcmeta`, and the same `packContentHash`.
4. A rewrite of the same folder returned a new hash. Two inspections of the rewritten folder returned that same new hash.
5. An empty idea failed with `idea-empty` and wrote no pack.
6. Writing into the vanilla cache failed with `destination-read-only`. The cache stayed unchanged.
7. A write whose base biome referenced `workshop:missing_hill_feature` returned `ok: false` with that id named. Destination files stayed inspectable.
8. An omitted `biomeName` returned the derived namespaced id. Optional namespace `meadow` was honored. Omitted namespace defaulted to `workshop`.
9. Uninterpreted wording such as “Paint the sky purple.” stayed in `uninterpretedPhrases` and guess notes.
10. Two writes to one folder were queued. The second result had `waitedBecause`. Callers did not serialize. Spec 03 still owns the later-idea-wins overlapping-write proof.
11. Items 2 and 3 ran against the real local vanilla cache at `~/.cache/minecraft-projects/vanilla-cache/26.4.1`. The write landed real files on disk.
12. No Minecraft jar, asset, or extracted vanilla dump is committed. Sandbox packs stay gitignored.

Left for later numbered specs: Isolation Demo / `demo-agent` / live overlapping-write and write-recovery proofs (`03-`).
