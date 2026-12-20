Depends On: 01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md
Cross-product Depends On: packages/lib/worldgen-files `01-vanilla-cache-list-read-explain-inspect.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:05Z
Product: packages/lib/minecraft-session

# 02 — Pack preflight, copy, and seed/hash reopen checks

This work order extends `startMinecraftSession` from spec 01. It preflights a caller-chosen pack folder through `packages/lib/worldgen-files` `inspectPack`, copies the inspected file list into the world, records `packContentHash`, and refuses reopen when seed or copied pack hash does not match.

Do not implement the client window, spectator, Isolation Demo, or soak in this run. Server start, runtime, EULA, queue, stop, logs, and events already exist from spec 01.

## Job

Start preflights the pack folder, copies the inspected file list into the world’s datapacks directory, and records `packContentHash`. A missing or unloadable pack fails permanently with the pack folder named, before Minecraft’s datapack log is the only evidence.

This package consumes the pack folder `worldgen-files` produced, or any other pack folder the caller names. Writing the pack is the job of `packages/lib/worldgen-files`. This package does not author packs.

## Boundaries

**This spec does:**

- Call `inspectPack(minecraftVersion, packFolder, biomeName?)` before start. `biomeName` may be omitted.
- For vanilla start, use token `vanilla` / `vanilla:<minecraftVersion>`. The vanilla card cache is not a legal session `packFolder`. Vanilla start may call `getVanillaGenerationSource(minecraftVersion)` and then start with `generationSource: vanilla-datapack`. Minecraft loads its own vanilla data with no overlay.
- Copy `inspectPack.files` into the world’s datapacks directory under `suggestedWorldDatapackName`.
- Record `packContentHash`, `generationSource`, `worldDatapackName`, and `sourcePackFolderMissing` on the session snapshot.
- On reopen, compare seed and copied pack hash. Refuse silent replacement of a saved world’s datapack.
- Keep the fixture pack layout compatible with inspection: marker file `.worldgen-files-fixture` yields `generationSource: fixture-pack`. The fixture files themselves may be added here so spec 05’s Isolation Demo can label SAMPLE DATA. The library still never substitutes that fixture when `packFolder` is omitted.

**This spec does not:**

- Launch a client window (spec 03)
- Enter spectator or capture a PNG (spec 04)
- Build the Isolation Demo or soak (spec 05)
- Write Experiments or look up an Experiment id
- Call `writeBiomePack` or `readVanillaBiome` on the start path
- Add Fabric unless inspection returns `requires-loader`

## Frozen start rules added by this spec

`startMinecraftSession({ packFolder, seed, mode, worldSavePath?, minecraftVersion?, cachePath?, requestId? })` keeps the spec 01 input and immediate-output contract. This spec adds pack preflight and reopen checks for both `server` and, once spec 03 exists, `client`. Until spec 03 lands, prove these checks on `mode: "server"`.

### Pack folder kinds

1. Custom Biome Pack from `writeBiomePack`.
2. Experiment snapshot folder: inspect as an ordinary pack folder. Same completeness, file list, and hash as the original completed pack after a byte-identical copy.
3. Vanilla session source: token `vanilla:<minecraftVersion>` with `generationSource: vanilla-datapack`.
4. Fixture pack: marker file `.worldgen-files-fixture` yields `generationSource: fixture-pack`. SAMPLE DATA files may live at `packages/lib/minecraft-session/fixtures/vanilla-fixture-pack/` if they follow the frozen layout. Targeted release **26.4.1**, data pack format **129.0**, `min_format` / `max_format` `[129, 0]`. Default namespace `workshop`.
5. Any other datapack folder the operator names.

`generationSource` on the snapshot is `custom-pack | vanilla-datapack | experiment-snapshot | fixture-pack | vanilla-token`. A caller `sourceHint` such as `experiment-snapshot` is preserved when inspection returns it.

### Preflight

- Start keys on `completeForSession`. That flag is the same completeness check as `completeForGenerator`: `pack.mcmeta`, matching pack format, and the worldgen files the pack claims.
- `inspectPack.files` is the authoritative copy list, including `pack.mcmeta`, each with `path`, `kind`, `role`, `byteLength`, `sha256`. A path that escapes the pack folder is a permanent inspection failure (`path-outside-pack` from the producer).
- `suggestedWorldDatapackName` is `workshop-<biomePath>` when one custom biome is present, for example `workshop-steep_hills`. Otherwise `workshop-pack`, or `<namespace>-pack`. Use this name under the world’s datapacks directory.
- If a write is still in flight when inspection starts, the accepted start stays accepted. Inspection waits rather than failing immediately with `write-incomplete`. After the writer finishes, inspection runs on the completed folder. Record `waitedForWrite` on diagnostics.
- Pack preflight and copy budget: 30 seconds, including wait for an in-flight pack write. After that, transient `pack-inspect-timeout` or the producer’s permanent pack code. The start record stays readable.
- Producer transient codes `io-busy` and `write-wait-timeout` are retried with time-bounded backoff. A start already accepted stays accepted during that wait.
- If inspection returns `completeForSession: false`, fail permanently with `pack-incomplete` and name every missing id.
- If pack format does not match `minecraftVersion`, fail permanently with `version-mismatch`.
- If a pack cannot load as a data pack, inspection returns permanent `requires-loader` and names the loader. Fabric is out of this first slice unless a later spec adds it.
- If Minecraft rejects the datapack after launch, fail permanently with `pack-rejected-by-minecraft` and name the log path.

Start calls `inspectPack` from `packages/lib/worldgen-files` `01-vanilla-cache-list-read-explain-inspect.md`. A missing or unloadable pack folder still fails permanently with the path named.

### Copy

- Copy `inspectPack.files` into the world’s datapacks directory. Do not copy paths outside the pack folder.
- After copy finishes, later edits to the source `packFolder` must leave the live world and a saved world on the files Minecraft actually loaded.
- This package does not delete or rewrite a caller-chosen pack folder.

### Reopen

If `worldSavePath` already exists, this is reopen.

- The requested seed must match the world’s seed. A mismatch is permanent `world-seed-mismatch` and names both seeds.
- Inspect the requested `packFolder` again. If the world’s copied datapack hash matches, reopen. If the requested pack hash differs, return permanent `world-pack-mismatch` and name both hashes, the pack folder, the world path, and the seed. Silent replacement of a saved world’s datapack is refused.
- If the source pack folder is missing on reopen and the world still contains a complete copied datapack, reopen may proceed with `sourcePackFolderMissing: true`. If the world copy is also missing, fail permanently and name the world path.
- If the world save exists and cannot be opened, permanent `world-unreadable`.

First start of a new world: inspect source `packFolder`, copy `files`, record hash.

### Snapshot and events

`getMinecraftSession` now fills:

- `packContentHash`
- `generationSource`
- `worldDatapackName`
- `sourcePackFolderMissing`

`world-ready` payload now includes `packContentHash`:

| Event | Payload |
| --- | --- |
| `world-ready` | sessionId, worldPath, ports, mode, packContentHash |

`getSessionDiagnostics` now includes pack inspection duration, pack hash, copy file count, and `waitedForWrite`.

### Customer-first rules that still apply

- A start request is accepted and queued. Pack inspection wait does not reject the start.
- Background work yields to start and stop.
- Callers do not serialize starts.
- Permanent failures name pack folder, seed, world path, and session id when those exist.
- This package never substitutes a fixture pack when `packFolder` is omitted.
- Forbidden contracts: reject and let the caller retry once; retry once then move on; callers serialize; drop it and emit an error; no backlog.

## Error codes this spec adds

| Code | Class | Meaning |
| --- | --- | --- |
| `pack-rejected-by-minecraft` | permanent | Datapack failed to load after launch; names log path |
| `pack-incomplete` | permanent | Preflight `completeForSession` false; names missing ids |
| `version-mismatch` | permanent | Pack format does not match `minecraftVersion` |
| `requires-loader` | permanent | Pack cannot load as a data pack |
| `world-seed-mismatch` | permanent | Existing world seed differs; names both seeds |
| `world-pack-mismatch` | permanent | Existing world pack hash differs; names both hashes |
| `pack-inspect-timeout` | transient | Preflight wait ended; start record stays readable |

Producer inspection failures that are permanent for this start path include `pack-folder-missing`, `version-mismatch`, `unreadable-pack`, `not-a-datapack`, `requires-loader`, `path-outside-pack`, and `write-incomplete` after the wait bound. Map them onto this package’s public codes when a matching code exists; otherwise return the producer code with `error.class` preserved and the pack folder named.

## Main operations

| Input | Action | Output |
| --- | --- | --- |
| custom pack folder + seed `"42"` + `server` | inspect, copy, start dedicated server | session id, world path, ports, `packContentHash` |
| existing world save + same pack and seed | reopen | same world path, world-ready |
| existing world save + different seed | refuse | permanent `world-seed-mismatch`, both seeds named |
| existing world save + rewritten pack | refuse | permanent `world-pack-mismatch`, both hashes named |
| incomplete pack folder | refuse before launch | permanent `pack-incomplete`, missing ids named |

Example: `startMinecraftSession({ packFolder: "/packs/steeper-hills", seed: "42", mode: "server" })` inspects that folder, copies it into the new world, and records the hash.

## Implementation checklist

1. Import `packages/lib/worldgen-files` and call frozen `inspectPack` (and vanilla generation source when needed).
2. Preflight every start. Copy the inspected file list into the world datapacks directory.
3. Record hash, generation source, world datapack name, and source-missing on the snapshot.
4. Implement seed and pack-hash reopen checks.
5. Keep a package-local fixture pack that inspection can mark `fixture-pack` and `completeForSession: true`. Do not let the library load it when `packFolder` is omitted.
6. Extend `make -C packages/lib/minecraft-session test` with this spec’s acceptance criteria.
7. Only after validation, mark this spec resolved and add a Resolution section.

## Acceptance criteria

Prove these across the real package boundary, including a real pack folder and the real `inspectPack` producer once that producer spec is built. Isolated unit tests against fakes are not enough for hash and reopen claims.

1. Start with a loadable custom pack folder, seed `"42"`, `mode: "server"`: world-ready, world path exists, snapshot and `world-ready` include `packContentHash`, world’s datapacks directory contains the copied files.
2. Custom pack folder generates that pack’s land on the dedicated server (world files exist and the copied datapack is enabled).
3. Incomplete pack folder fails permanently with `pack-incomplete` and names missing ids, before Minecraft’s datapack log is the only evidence.
4. Pack format mismatch fails permanently with `version-mismatch`.
5. A pack that cannot load as a data pack fails permanently with `requires-loader`.
6. Existing world save with a mismatched seed fails permanently with `world-seed-mismatch` and names both seeds.
7. Reopen with a rewritten pack against the same world path fails with `world-pack-mismatch` and both hashes named.
8. Reopen with the same pack folder, seed, and world path succeeds and keeps the same `packContentHash`.
9. If the source pack folder is missing on reopen and the world still contains a complete copied datapack, reopen proceeds with `sourcePackFolderMissing: true`.
10. Omitting `packFolder` still fails with `pack-folder-required` and does not load the fixture.
11. Vanilla token start still works and records `generationSource` as `vanilla-datapack` or `vanilla-token`.
12. Fixture pack at `fixtures/vanilla-fixture-pack/`, when the caller passes that absolute path, inspects as `generationSource: fixture-pack` and `completeForSession: true`.
13. An in-flight pack write does not reject an already accepted start; inspection waits, then copies the completed pack or names `write-incomplete`.
14. After copy, editing the source pack folder does not change the files Minecraft loaded in the live or saved world.
15. Seed `"9223372036854775807"` survives start, snapshot, events, and reopen with the same pack hash.
16. Start while Stop is saving still queues; pack preflight does not drop the queued start.

Planning test command: `make -C packages/lib/minecraft-session test`.

## Open questions carried forward

- Call the frozen `inspectPack` names from `packages/lib/worldgen-files` `01-vanilla-cache-list-read-explain-inspect.md`.
- Exact Minecraft release id: worldgen-files currently names **26.4.1**.

## Resolution

Resolved on 2026-12-20 after implementing pack preflight, copy, and seed/hash reopen checks in `packages/lib/minecraft-session`.

Every accepted start now preflights through `packages/lib/worldgen-files` `inspectPack`. Vanilla start calls `getVanillaGenerationSource` and inspects token `vanilla:<minecraftVersion>`. Custom, fixture, and other datapack folders copy `inspectPack.files` into `world/datapacks/<suggestedWorldDatapackName>/` before launch. The snapshot and `world-ready` record `packContentHash`, `generationSource`, `worldDatapackName`, and `sourcePackFolderMissing`. `getSessionDiagnostics` records pack inspection duration, pack hash, copy file count, and `waitedForWrite`.

Reopen reads the 26.4.1 world seed from `data/minecraft/world_gen_settings.dat` (and older `level.dat` seed fields when present). A seed mismatch is permanent `world-seed-mismatch` and names both seeds. A rewritten source pack is permanent `world-pack-mismatch` and names both hashes, the pack folder, the world path, and the seed. If the source folder is missing and the world still has a complete copied datapack, reopen proceeds with `sourcePackFolderMissing: true`. Omitting `packFolder` still fails with `pack-folder-required` and does not load the fixture.

The package-local SAMPLE DATA pack lives at `fixtures/vanilla-fixture-pack/` with marker `.worldgen-files-fixture`, format 129.0, and Minecraft-loadable 26.4.1 worldgen files. Inspection returns `generationSource: fixture-pack` and `completeForSession: true`. The library never substitutes that fixture when `packFolder` is omitted.

Validation: `make -C packages/lib/minecraft-session test` — 32 tests, 32 passed, 0 skipped. Spec 01 tests still pass. Spec 02 proofs used real `inspectPack`, real pack folders, and a real 26.4.1 dedicated server.

1. Custom pack start reached world-ready; snapshot and `world-ready` included `packContentHash`; the world’s datapacks directory contained the copied files.
2. The copied datapack was enabled (`file/workshop-steep_hills`) and world files existed.
3. Incomplete pack failed permanently with `pack-incomplete` and named `workshop:missing_hill_feature` before launch.
4. Pack format mismatch failed permanently with `version-mismatch`.
5. A Fabric marker pack failed permanently with `requires-loader`.
6. Reopen with seed `99` against world seed `42` failed with `world-seed-mismatch` and named both seeds.
7. Reopen with a rewritten pack failed with `world-pack-mismatch` and named both hashes.
8. Reopen with the same pack, seed, and world path kept the same `packContentHash`.
9. Reopen after deleting the source pack proceeded with `sourcePackFolderMissing: true`.
10. Omitting `packFolder` failed with `pack-folder-required` and did not load the fixture.
11. Vanilla token start recorded `generationSource` `vanilla-datapack`.
12. Fixture pack at `fixtures/vanilla-fixture-pack/` inspected as `fixture-pack` and `completeForSession: true`, and started when the caller passed that absolute path.
13. An in-flight `beginPackWrite` left the accepted start queued/starting; inspection waited (`waitedForWrite: true`) and then copied the completed pack.
14. Editing the source pack after copy left the live and saved world datapack bytes unchanged.
15. Seed `"9223372036854775807"` survived start, snapshot, events, and reopen with the same pack hash.
16. Start while stop was saving was queued; pack preflight did not drop the queued start.

Left for later numbered specs: client window (`03-`), spectator and capture (`04-`), supervisor reattach, Isolation Demo, fault injection, and soak (`05-`).
