Depends On: none
Cross-Product Depends On: packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`
Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:48Z
Product: packages/lib/chunk-sampler

# 01 — Runtime status, cache layout, fixture pack, and `.chunkvol`

This is the first implementation work order for `packages/lib/chunk-sampler`. It publishes the runtime-readiness surface, the shared game-file cache layout, the fixture pack, the published Block Volume file format, and the inspect/read helpers that work with no Minecraft generator and no JDK.

Later specs add generation, the queue, the Isolation Demo, and soak. Do not implement those in this spec.

Planning operation names below are contracts for later implementation. They are not frozen syntax.

## Names used in this spec

- **Biome Pack** — the Minecraft data pack that realizes a biome. `packages/lib/worldgen-files` writes the pack. This package reads it.
- **Block Volume** — a 3D box of generated blocks for one pack, one seed, and one region.
- **JDK** — the Java Development Kit. Minecraft Java Edition runs on a matching JDK for the targeted release.
- **EULA** — Mojang’s Minecraft End User License Agreement. Generation cannot start until the local machine has accepted it.
- **Generation depth** — how far Minecraft generation is asked to run. The first value is `blocks`.
- **Region** — the 3D box, given as a world origin plus a size in blocks: `{ originX, originY, originZ, sizeX, sizeY, sizeZ }`.
- **Block id** — the Minecraft name of one block, such as `minecraft:grass_block`.
- **Seed** — a Minecraft world seed, carried as a decimal string so 64-bit values survive a JavaScript process.
- **`.chunkvol`** — the published Block Volume file. First `formatVersion` is `1`.
- **Game-file cache** — local downloaded Minecraft jars, libraries, assets, and EULA state. Git ignores this cache. It is a runtime dependency, not this package’s production store.

## Product kind and durable data

This product lives at `packages/lib/chunk-sampler`. It is a lib package. It owns generation behavior. It is not an app, a UI package, or a datastore.

**This package owns no durable production data.** A finished Block Volume is handed to the caller. Saved experiments, pack snapshots, seeds, and volume records belong to `packages/datastore/experiment-store`. Downloaded Minecraft jars and extracted vanilla data live in the local game-file cache. Scratch world folders used while Minecraft generates are runtime artifacts, not experiment authority.

This spec does not add another product, UI package, or app.

## Goal of this spec

Make the package importable and inspectable before Minecraft generation exists:

1. Report whether the local machine can generate: matching JDK, downloaded game files, and accepted EULA.
2. Share one cache layout and one readiness meaning with `packages/lib/minecraft-session`.
3. Publish fixture pack, fixture volume, truncated volume, scratch-world helper, and an example failure object, with no Minecraft jars and no vanilla dumps in git.
4. Publish `.chunkvol` `formatVersion` 1 and the read/write/inspect helpers experiment-store and Fast Preview Lab reopen need with no JDK.

## Boundaries

This spec:

- implements `getRuntimeStatus` and `prepareRuntime` against the local JDK, cache path, and EULA marker;
- downloads game files only into the local gitignored cache, and only when asked;
- publishes fixtures and the `.chunkvol` format;
- implements volume-file read/write and inspect helpers that operate on an in-memory Block Volume or a `.chunkvol` file.

This spec does not:

- run Minecraft’s generator or implement `generateBlockVolume` (spec `02-`);
- implement sweep, queue, hold, cancel, or `generationEvents` (spec `03-`);
- build the Isolation Demo or `demo-agent` (spec `04-`);
- run the customer-first soak (spec `05-`);
- write or explain a Biome Pack;
- start a Minecraft client or dedicated server, or enter spectator;
- draw an interactive 3D orbit view;
- keep the long-term experiment list;
- redistribute Minecraft jars, assets, or extracted vanilla data dumps.

## Customer-first rules that apply now

- `getRuntimeStatus` and `prepareRuntime` return structured results. Thrown exceptions are not the contract.
- `getRuntimeStatus` does not download.
- Download runs only when `downloadMissingGameFiles` is true, and only into the cache.
- Transient download interruption retries with backoff bounded by time, not by a count of one. After the time budget, return the last transient reason.
- Background cache cleanup and log rotation yield to `getRuntimeStatus`, `prepareRuntime`, volume-file read, and inspect. They never reject those calls. They never delete or rewrite a caller-chosen `.chunkvol` file.
- Volume-file reads may overlap. Callers are not asked to serialize `readVolumeFile` with other reads or with later generation.
- Permanent, transient, and setup classes are explicit on every failure result.

## Shared cache layout

`packages/lib/minecraft-session` and this package must share one runtime-prep path and one cache layout. They must not download jars two different ways. This package still exposes its own `prepareRuntime` and `getRuntimeStatus` so generation can be checked without starting a session.

Default cache path, matching the minecraft-session shared-cache target:

```text
~/.cache/minecraft-projects/game-files/     # default; override with cachePath or MINECRAFT_GAME_CACHE
  versions/<minecraftVersion>/client.jar
  versions/<minecraftVersion>/server.jar
  libraries/
  assets/
  eula-accepted.json
  worlds/
  sessions/
```

If minecraft-session’s numbered `01-` spec publishes a compatible tree first, match that tree. If this package freezes a compatible tree first, minecraft-session matches it. One machine cache serves both workplaces. Never commit jars.

Readiness code mapping: this package’s public missing-files code is `missing-game-files`. minecraft-session currently plans the same cache inspection as `missing-jars`. Both packages inspect the same files.

Targeted first-implementation Minecraft release is pinned in this spec’s implementation run. `packages/lib/worldgen-files` currently names Minecraft Java Edition **26.4.1** and data pack format **129.0**. Use that pin unless a later producer document names a different targeted release. The matching JDK version is the JDK that release requires.

## Library surface for this spec

Callers import this package as an in-process library from `packages/lib/chunk-sampler`.

- **experiment-store** first implementation imports `readVolumeFile`, `readVolumeBytes`, and `summarizeBlockVolume` only. It does not call generate, sweep, or `generationEvents` on the save path. This spec is the volume-format contract that store depends on.
- **Fast Preview Lab** later imports the full surface. Reopen of a saved volume uses `readVolumeFile` from this spec.
- Every call returns a structured result. Failures carry `class: "permanent" | "transient" | "setup"`, a stable `code`, `reason`, and pack folder, seed, region, or volume path when those exist.

Seeds on every volume, summary, and failure field are decimal strings.

### Runtime

```text
getRuntimeStatus({ minecraftVersion, cachePath })
  -> { status: "ready" | "missing-jdk" | "missing-game-files" | "eula-needed",
       minecraftVersion, cachePath, requiredJdk?, missingPaths?, eulaStep? }

prepareRuntime({ minecraftVersion, cachePath, downloadMissingGameFiles })
  -> same status fields, plus download progress when a download ran
```

- `getRuntimeStatus` is the cheap badge snapshot. It does not start a download.
- `prepareRuntime` is read-only unless `downloadMissingGameFiles` is `true`.
- Download writes only `cachePath`, never git.
- This package does not write EULA acceptance. EULA acceptance is a human step. The result names the acceptance step.

| Result | Meaning | What the caller does next |
| --- | --- | --- |
| `ready` | Matching JDK, game files in the cache, EULA accepted | Later specs may call generate or sweep |
| `missing-jdk` | No JDK matching the targeted Minecraft release | Report the required JDK. Do not start generation |
| `missing-game-files` | Cache path lacks the jars or version files for that Minecraft version | Offer a local download into the cache. Never commit those files |
| `eula-needed` | Game files are present, EULA is not accepted | Stop and ask the human to accept the EULA |

Setup failures: missing JDK names the required version. Missing files names the cache path. EULA needed names the acceptance step. Transient: download interrupted, retry with time-bounded backoff.

### Block Volume shape

A Block Volume contains:

- pack folder used;
- `packContentHash` (`sha256:` of sorted relative paths plus file bytes of the completed pack at generation time, unless worldgen-files publishes a different algorithm that this package then records);
- `generationSource` when known (`custom-pack`, `vanilla-datapack`, or `fixture-pack`);
- Minecraft version used;
- seed as a decimal string;
- region: origin X/Y/Z and size X/Y/Z;
- generation depth;
- generation time in milliseconds;
- block ids in a regular 3D grid covering that region, exposed as `palette` plus `indices`;
- `requestId`, and for sweeps `sweepId` and sweep `sequenceNumber` when those exist;
- a file path when the volume was written with `writeVolumeFile`;
- `contentHash` of the file bytes after a successful write.

A volume file missing `packContentHash` is permanent `invalid-volume`.

### Bulk grid

```text
getBlockGrid(volume)
  -> {
    region,
    axisOrder: "x-then-z-then-y",
    palette: ["minecraft:air", ...],
    indices: Uint16Array or equivalent, length sizeX * sizeY * sizeZ
  }
```

```text
index = ((x - originX) * sizeZ + (z - originZ)) * sizeY + (y - originY)
```

`readBlock` agrees with `getBlockGrid` for every coordinate. Air is a palette entry. Indices are local to the region origin. The volume object also exposes `palette` and `indices`.

### Inspect helpers

- `readBlock(volume, x, y, z)` returns the block id at that coordinate. Coordinate outside the region is permanent `out-of-region`.
- `getBlockGrid(volume)` returns the documented bulk layout. Malformed volume is permanent `invalid-volume`.
- `surfaceHeight(volume, x, z)` returns the highest non-air Y in that column, or a named `empty-column` result. X/Z outside the region is permanent `out-of-region`.
- `summarizeBlockVolume(volume)` returns `{ seed, packFolder, packContentHash, minecraftVersion, region, generationDepth, generationTimeMs, blockCounts, minSurfaceHeight, maxSurfaceHeight }`. `blockCounts` includes air. Malformed volume is permanent `invalid-volume`. The same completed volume returns the same summary. The read does not mutate the file.

### Published volume-file format

One format serves Fast Preview Lab, experiment-store, and the Isolation Demo.

| Item | First published value |
| --- | --- |
| Extension | `.chunkvol` |
| `formatVersion` | `1` |
| Encoding | UTF-8 JSON, one stable serialization from `writeVolumeFile` |
| Identity fields | `formatVersion`, `minecraftVersion`, `packFolder`, `packContentHash`, `generationSource`, `seed`, `region`, `generationDepth`, `generationTimeMs`, optional `requestId` / `sweepId` / `sequenceNumber`, `palette`, `axisOrder`, `indices` |
| `contentHash` | SHA-256 of the exact file bytes, lowercase hex, prefixed `sha256:` |
| Partial write | write a temporary sibling, then rename. A truncated file is `invalid-volume` |
| Fixture volume | `packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol` |
| Fixture pack | `packages/lib/chunk-sampler/fixtures/packs/sample-hills/` |
| Invalid fixtures | `fixtures/volumes/truncated.chunkvol` and a documented scratch-world directory helper |

```text
readVolumeFile(volumePath)
  -> {
    ok: true,
    volume,
    volumePath,
    formatVersion,
    contentHash,
    seed,
    packFolder,
    packContentHash,
    minecraftVersion,
    region,
    generationDepth,
    generationTimeMs,
    requestId?,
    sweepId?,
    sequenceNumber?,
    generationSource?,
    failure: null
  }

readVolumeBytes(bytes, optionalSourcePath?)
  -> same success shape; volumePath is optionalSourcePath when the caller names one
```

`readVolumeFile` refuses:

- missing or unreadable path: permanent `cannot-read-volume`, path named;
- truncated, unknown, or incomplete file: permanent `invalid-volume`, path named;
- unknown `formatVersion`: permanent `unknown-format-version`, version and path named;
- scratch Minecraft world folder presented as a volume: permanent `not-a-volume-file`, path named;
- missing seed, region, or generation depth inside the file: permanent `invalid-volume`, path named.

`writeVolumeFile(volume, outputPath)` writes a caller-chosen `.chunkvol` path and returns the written path and `contentHash`. Unwritable path is permanent `cannot-write-volume`. A partial write is never returned as success; the in-memory volume stays available. Rewriting the same volume with different JSON whitespace would change the hash; `writeVolumeFile` emits one stable serialization.

A store copy of the same bytes remains a legal `readVolumeFile` input and keeps the same `contentHash`. Reopen needs no JDK and no game files. A scratch world folder is `not-a-volume-file`.

If a listed `contentHash` no longer matches the file bytes, return permanent `volume-changed`.

`writeSurfacePng(volume, outputPath)` writes an optional top-down colored-block PNG so an agent can look at the land without a browser. The Block Volume remains the primary output. Fast Preview Lab owns 3D `exportPreviewPng`. Same write failures as `writeVolumeFile`. A PNG failure does not discard the Block Volume.

### Fixtures this spec publishes

Package-local fixtures include no Minecraft jars and no vanilla dumps:

1. Fixture pack at `fixtures/packs/sample-hills/`. It must satisfy the generation layout worldgen-files publishes, including `pack.mcmeta` for the targeted pack format. Include marker file `.worldgen-files-fixture` so later `inspectPack` can return `generationSource: fixture-pack`. If worldgen-files later names a different `pack_format`, update the fixture to match. The SAMPLE DATA contract stays.
2. Fixture volume at `fixtures/volumes/fixture-default.chunkvol`: small complete volume, loadable with no JDK, known seed, region, block counts, and `contentHash`. Default fixture seed may be `"42"`. Also publish a fixture whose seed is `"9007199254740993"` or document that the default fixture uses a 64-bit seed above `Number.MAX_SAFE_INTEGER` so the decimal-string contract is proven here.
3. Truncated file `fixtures/volumes/truncated.chunkvol` → `invalid-volume`.
4. Documented scratch-world directory helper → `not-a-volume-file`.
5. Documented example failure object with pack, seed, region, `class`, and `code`, so experiment-store `saveSeedFailure` can persist a real reason string.

Fixture volume seed is readable so a store can prove seed `"42"` handed to `saveBlockVolume` with seed `"43"` fails.

## Failure classes and codes owned by this spec

| Class | Codes | Delivery |
| --- | --- | --- |
| Permanent | `out-of-region`, `cannot-write-volume`, `cannot-read-volume`, `invalid-volume`, `not-a-volume-file`, `unknown-format-version`, `volume-changed` | Name the path or coordinate and the reason. Do not retry the same inputs as if they might succeed |
| Transient | cache temporarily unreadable, download interrupted, `io-busy` | Retry with backoff bounded by time. After the time budget, return the last transient reason |
| Setup | `missing-jdk`, `missing-game-files`, `eula-needed` | Same as readiness |

## Interface inventory for this spec

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `getRuntimeStatus` | Fast Preview Lab, Isolation Demo | Minecraft version, local cache path | readiness snapshot, no download | Reads the local game-file cache | Same named setup answers as `prepareRuntime` |
| `prepareRuntime` | Fast Preview Lab, Isolation Demo, later Minecraft Lab or minecraft-session | Minecraft version, cache path, `downloadMissingGameFiles` | `ready`, or `missing-jdk`, `missing-game-files`, or `eula-needed`, plus the cache path checked | Reads the cache. May download into that cache when asked, never into git | Setup as above. Transient: download interrupted |
| `readBlock` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, X, Y, Z | Block id | None | `out-of-region` |
| `getBlockGrid` | Fast Preview Lab, Isolation Demo, agent path | Block Volume | palette, indices, axis order, region | None | `invalid-volume` |
| `surfaceHeight` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, X, Z | Highest non-air Y, or `empty-column` | None | `out-of-region` |
| `summarizeBlockVolume` | Fast Preview Lab, Isolation Demo, experiment-store, agent path | Block Volume | Seed, pack folder, pack hash, version, region, depth, block counts including air, generation time, min/max surface height | None | `invalid-volume` |
| `writeVolumeFile` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, output path | Written `.chunkvol` path and content hash | Writes the caller-chosen file. Not an experiment-store write | `cannot-write-volume`. Partial write is never success |
| `readVolumeFile` | Fast Preview Lab, Isolation Demo, experiment-store, agent path | Volume file path | Block Volume plus format version, content hash, and identity fields | Reads the caller-chosen file | `cannot-read-volume`, `invalid-volume`, `not-a-volume-file`, `unknown-format-version` |
| `readVolumeBytes` | experiment-store, agent path | bytes, optional source path | Same as `readVolumeFile` | None | Same refusal codes as `readVolumeFile` |
| `writeSurfacePng` | Isolation Demo, agent path | Block Volume, output path | PNG path | Writes the caller-chosen PNG | Same write failures as `writeVolumeFile`. PNG failure does not discard the volume |

## Acceptance criteria

Prove these across the real package boundary, not only against fakes. Headless calls need no Isolation Demo and no browser.

1. **Readiness.** `getRuntimeStatus` and `prepareRuntime` on a machine missing JDK, missing game files, or missing EULA return the matching name. A ready machine returns `ready`. `getRuntimeStatus` does not download. `prepareRuntime` with `downloadMissingGameFiles: false` does not download.
2. **Download.** When asked, download writes only into the local gitignored cache. Interrupted download retries with time-bounded backoff, then either succeeds or returns the last transient reason.
3. **Shared cache.** The cache tree matches the shared layout above, or the compatible tree minecraft-session’s numbered `01-` spec published. Jars are not committed.
4. **Fixture volume, no JDK.** `readVolumeFile` of `fixtures/volumes/fixture-default.chunkvol` succeeds with no JDK and no game files. `summarizeBlockVolume` returns seed, region, block counts, and height range. `readBlock` answers match the region size and `getBlockGrid`.
5. **Round-trip.** `writeVolumeFile` then `readVolumeFile` of a fixture or in-memory volume preserves the same blocks and the same `contentHash`. A copied fixture keeps the same summary and `contentHash`.
6. **Refusal codes.** Missing path is `cannot-read-volume`. Truncated file is `invalid-volume`. Scratch world is `not-a-volume-file`. Unknown format version is `unknown-format-version`. Each refusal names the path.
7. **Concurrent reads.** Two concurrent `readVolumeFile` calls of the same completed fixture succeed. Callers are not told to serialize.
8. **Background yield on reads.** Cache cleanup running during `readVolumeFile` of a caller-chosen `.chunkvol` does not reject the read and does not delete or rewrite that file.
9. **64-bit seed.** Seed `"9007199254740993"` round-trips through fixture write or fixture file, `readVolumeFile`, and `summarizeBlockVolume` unchanged as a decimal string.
10. **PNG companion.** `writeSurfacePng` of the fixture volume writes a PNG, or a named write failure. A PNG failure leaves the Block Volume available.
11. **Structured results.** Failures return `class`, `code`, and `reason`. Thrown exceptions are not the contract.
12. Leave this spec `Spec Status: unresolved` until implementation and the acceptance criteria above have passed. Then mark it resolved and add a Resolution section.

## Out of scope for this spec

- `generateBlockVolume`, Minecraft’s generator, pack preflight at generate time.
- `sweepSeeds`, the generation queue, hold, cancel, `releaseVolume`, `generationEvents`.
- Isolation Demo page and `demo-agent`.
- Customer-first soak.
- Interactive 3D orbit, slice, and filmstrip drawing.
- Real block textures, lighting, and Distant Horizons-style far terrain.
- Starting the Minecraft client or entering spectator.
- Saving experiments.
- Bedrock, Paper, or multi-loader support.
- Redistributing Minecraft game files.

## Resolution

Resolved on 2026-12-20 after implementing the spec 01 runtime, cache, fixture, and `.chunkvol` surface in `packages/lib/chunk-sampler`.

The package entry `index.js` exports async `getRuntimeStatus`, `prepareRuntime`, `readBlock`, `getBlockGrid`, `surfaceHeight`, `summarizeBlockVolume`, `writeVolumeFile`, `readVolumeFile`, `readVolumeBytes`, and `writeSurfacePng`. `generateBlockVolume` and `sweepSeeds` are not exported. Every call returns a result object. Failures carry `class`, `code`, `reason`, and pack folder / seed / region / volume path when those exist.

Targeted release: Minecraft Java Edition **26.4.1**, JDK **25**, data pack format **129.0**. Default cache path `~/.cache/minecraft-projects/game-files`, override `cachePath` or `MINECRAFT_GAME_CACHE`. Shared layout matches the minecraft-session numbered `01-` spec. This package does not write EULA acceptance.

`packContentHash` records the worldgen-files pack hash, prefixed `sha256:`. `.chunkvol` `formatVersion` 1 is UTF-8 JSON with one stable serialization. `contentHash` is SHA-256 of the exact file bytes, prefixed `sha256:`.

Published fixtures:

- pack `fixtures/packs/sample-hills/`
- volume `fixtures/volumes/fixture-default.chunkvol`, seed `"42"`, `contentHash` `sha256:a37423884f2153fd88973d8d42829a0cd8c8a4ec89c2a7b48644f68338c6deba`
- 64-bit seed volume `fixtures/volumes/fixture-64bit-seed.chunkvol`, seed `"9007199254740993"`
- truncated `fixtures/volumes/truncated.chunkvol`
- scratch-world helper `fixtures/scratch-world/`
- example failure `fixtures/failures/example-seed-failure.json`

Validation: `make -C packages/lib/chunk-sampler test` — 13 tests, 13 passed, 0 skipped.

1. Readiness named `missing-jdk`, `missing-game-files`, `eula-needed`, and `ready`. `getRuntimeStatus` and `prepareRuntime` with `downloadMissingGameFiles: false` did not download.
2. Download wrote only into the cache. Interrupted download retried with time-bounded backoff, then succeeded or returned transient `download-interrupted`. A real `prepareRuntime` download of Minecraft 26.4.1 wrote jars, libraries, and assets into `~/.cache/minecraft-projects/game-files` and left the machine at `eula-needed`.
3. Cache tree matched the shared layout. No jars were committed.
4. Fixture volume loaded with no JDK. Summary, `readBlock`, and `getBlockGrid` agreed.
5. Round-trip and copied fixture kept the same blocks, summary, and `contentHash`.
6. Missing path, truncated file, scratch world, and unknown format version returned the named refusal codes with the path.
7. Concurrent `readVolumeFile` calls succeeded.
8. Cache cleanup during `readVolumeFile` did not reject the read or rewrite the fixture file.
9. Seed `"9007199254740993"` round-tripped as a decimal string.
10. `writeSurfacePng` wrote a PNG; a PNG write failure left the volume available.
11. Failures returned structured `class`, `code`, and `reason`.

Left for later numbered specs: `generateBlockVolume` (`02-`), sweep/queue/hold/cancel/events (`03-`), Isolation Demo / `demo-agent` (`04-`), soak (`05-`).
