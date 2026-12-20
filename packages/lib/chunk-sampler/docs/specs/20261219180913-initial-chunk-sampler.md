Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/chunk-sampler

# Chunk Sampler — initial product spec

Phase 03 product spec, updated in Phase 05 with producer responses to the Isolation Demo, Fast Preview Lab, and experiment-store. Implementation waits until Phase 06. Leave `Spec Status: unresolved` until the package and its Isolation Demo are built and validated.

Phase 05 finalized the planned producer contract. It does not mark this implementation spec resolved.

## Names used in this spec

- **Biome Pack** — the Minecraft data pack that realizes a biome: biome file, placement, noise, density, material rules, features, and the rest of the generated land. `packages/lib/worldgen-files` writes the pack. This package reads it.
- **Block Volume** — a 3D box of generated blocks for one pack, one seed, and one region. The primary output of this package.
- **Seed Sweep** — the same pack generated on many seeds. The output is one Block Volume per seed.
- **Minecraft Runtime Harness** — the local tools that download game files, start a session, or generate chunks with no client window. This package is the no-window generation half.
- **JDK** — the Java Development Kit. Minecraft Java Edition runs on a matching JDK for the targeted release.
- **EULA** — Mojang’s Minecraft End User License Agreement. Generation cannot start until the local machine has accepted it.
- **Generation depth** — how far Minecraft generation is asked to run. The first value is `blocks`: Minecraft places the blocks, and this package returns that box. Lighting, structures past the first depth, and textures are later work.
- **Region** — the 3D box to generate, given as a world origin plus a size in blocks.
- **Block id** — the Minecraft name of one block, such as `minecraft:grass_block`.
- **Isolation Demo** — the package-local factory-floor UI that operates this package without Fast Preview Lab or Minecraft Lab. It is a customer and a runnable target inside the package. It is not another product.
- **Request id** — an identifier this package assigns when it accepts a generate or sweep request, so a later event or result can be matched to that request.
- **Sweep sequence number** — a rising integer `1..N` on each seed result inside one sweep, in `seedList` order, so a missing seed is visible.
- **Event sequence number** — a process-global rising integer on each `generationEvents` emission, starting at `1`, so a missed event is visible.
- **Seed** — a Minecraft world seed, carried as a decimal string so 64-bit values survive a JavaScript process.
- **`.chunkvol`** — the published Block Volume file. First `formatVersion` is `1`.

Planning operation names below are contracts for later implementation. They are not frozen syntax.

## Product kind and durable data

This product lives at `packages/lib/chunk-sampler`.

- `apps/` holds runnable products. This is not an app.
- `packages/ui/` holds reusable screens. This is not a UI package.
- `packages/lib/` holds behavior. This package owns generation behavior.
- `packages/datastore/` holds durable data. This is not a datastore.

**This package owns no durable production data.** A finished Block Volume is handed to the caller. Saved experiments, pack snapshots, seeds, and volume records belong to `packages/datastore/experiment-store`. Downloaded Minecraft jars and extracted vanilla data live in a local game-file cache that git ignores; that cache is a runtime dependency, not this package’s production store. Scratch world folders used while Minecraft generates are runtime artifacts. They are deleted or reused after the volume is copied out. They are not the experiment authority.

The selected slice-up headings are exactly:

- `packages/lib/worldgen-files`
- `packages/lib/chunk-sampler`
- `packages/lib/minecraft-session`
- `packages/datastore/experiment-store`
- `apps/fast-preview-lab`
- `apps/minecraft-lab`

This spec does not add another product, UI package, or app.

## Goals

This package turns a Biome Pack, a seed, and a region into the blocks Minecraft itself would place, with no Minecraft client window.

Goals for the first useful version:

1. Report whether the local machine can generate: matching JDK, downloaded game files, and accepted EULA.
2. `generateBlockVolume(...)` returns a Block Volume for that pack and seed.
3. `sweepSeeds(...)` returns one Block Volume per seed, each labeled with its seed id and a sweep sequence number.
4. A caller or an AI agent can inspect the Block Volume without a browser: block id at X/Y/Z, bulk grid, surface height, block counts, and a `.chunkvol` file.
5. The Isolation Demo lets a person run the same operations, see a top-down Block Map, and keep every seed result visible.
6. Customer-first delivery: a generate or sweep request is accepted, queued, and finished or failed with a named reason. Background cache work never drops that request.
7. experiment-store can `readVolumeFile` and `summarizeBlockVolume` a caller-supplied `.chunkvol` with no JDK, then copy those bytes.

The founder job this package serves: see the generated blocks quickly, without waiting for the Minecraft client, then try many seeds of the same idea.

## Boundaries

This package:

- prepares or checks the local Minecraft runtime used for no-window generation;
- reads a Biome Pack folder that the caller names, after a worldgen-files generation preflight;
- runs Minecraft’s own generator for that pack and seed;
- cuts the requested region out of that generated land;
- returns Block Volumes, seed-sweep results, generation events, and a `.chunkvol` file an agent can open.

This package does not:

- write or explain a Biome Pack (`packages/lib/worldgen-files`);
- start a Minecraft client or dedicated server, or enter spectator (`packages/lib/minecraft-session`);
- draw an interactive 3D orbit view (`apps/fast-preview-lab` owns that drawing in this slice);
- keep the long-term experiment list (`packages/datastore/experiment-store`);
- own Fast Preview Lab or Minecraft Lab screens;
- redistribute Minecraft jars, assets, or extracted vanilla data dumps. Download them locally when needed.

Neighboring pieces:

| Neighbor | What it does instead |
| --- | --- |
| `packages/lib/worldgen-files` | Reads vanilla biomes and writes the Biome Pack this package generates from. Also owns generation preflight of a pack folder. |
| `packages/lib/minecraft-session` | Starts a client or server with a pack and seed. Shares the same local game-file cache and the same readiness answers. Does not own Block Volume generation in this slice. |
| `packages/datastore/experiment-store` | Saves ideas, pack snapshots, seeds, and volume records. First implementation reads a caller-supplied volume file through this package; it does not generate. |
| `apps/fast-preview-lab` | Invents ideas, draws Block Volumes, sweeps seeds on screen, and saves experiments. Imports this package in-process. |
| `apps/minecraft-lab` | Starts Minecraft with a saved pack. May ask this package to pre-generate a world, but its main path is opening the game. |

`minecraft-session` and this package must share one runtime-prep path and one cache layout. They must not download jars two different ways. This package still exposes its own `prepareRuntime` and `getRuntimeStatus` calls so generation can be checked without starting a session.

## Customer-first rules

These rules are part of the public contract.

- A generate or sweep request is accepted when the inputs are well-formed. Acceptance returns a request id or sweep id. The request then finishes or fails with a named reason.
- The package owns concurrency. Callers do not serialize generate calls. Generate and Sweep share one generation queue. A new request is queued if generation is already running.
- First-version queue capacity is 32 queued-or-running requests. When the queue is full, the call waits until a slot is free or until the caller’s `waitTimeoutMs` (default 30 seconds). A time-limit wait returns transient `busy` and leaves already-accepted work running.
- Background cache cleanup, scratch-world deletion, and log rotation yield to generate, sweep, inspect, volume-file read, and result delivery. They never reject a customer request and never discard a finished Block Volume the caller has not yet taken. They never delete or rewrite a caller-chosen `.chunkvol` file.
- A finished Block Volume stays available to the caller until the caller has received it, or until a later `releaseVolume(requestId)` after that receipt. Silent drop is forbidden. A new generate does not discard a volume the caller is still holding.
- Seed-sweep results carry seed ids and sweep sequence numbers. A missing seed stays visible as a gap. The package does not skip a seed and continue as if the sweep were complete.
- Transient failures retry with backoff bounded by time, not by a count of one. Permanent failures name the pack folder, seed, and region.
- Permanent, transient, and setup classes are explicit on every failure result.
- This package owns no durable experiment store. Durability of saved experiments is the store’s job. This package’s durability job is: accept the request, finish or fail it with a named reason, and deliver the volume or the named failure to the caller without silent loss.
- Volume-file reads may overlap. Callers are not asked to serialize `readVolumeFile` with generation.

## Library surface

Callers import this package as an in-process library from `packages/lib/chunk-sampler`, or they call the same operations from the Isolation Demo’s agent path.

- **Fast Preview Lab** imports the full surface.
- **experiment-store** first implementation imports `readVolumeFile`, `readVolumeBytes`, and `summarizeBlockVolume` only. It does not call generate, sweep, or `generationEvents` on the save path.
- **Isolation Demo** calls the same public operations production customers call.

Two paths stay aligned:

- **Agent path:** an AI helper or another package calls the named operations with the same inputs the demo uses, then reads the Block Volume, the seed-sweep records, and the failure reason without a browser.
- **Human path:** the Isolation Demo calls those same public operations. The demo does not reimplement generation.

Visual companion for humans: the Isolation Demo’s Block Map.  
Agent-readable companion: the Block Volume itself, plus `summarizeBlockVolume`, `getBlockGrid`, and `writeVolumeFile`. A PNG is optional. The volume file is required.

Every call returns a structured result. Failures carry `class: "permanent" | "transient" | "setup"`, a stable `code`, `reason`, and pack folder, seed, region, or volume path when those exist. Thrown exceptions are not the contract.

Primary operations, in plain function language:

- `getRuntimeStatus({ minecraftVersion, cachePath })` returns a readiness snapshot and does not download.
- `prepareRuntime({ minecraftVersion, cachePath, downloadMissingGameFiles })` returns ready, missing JDK, missing game files, or EULA needed. Download runs only when the flag is true, and only into the cache.
- `generateBlockVolume({ minecraftVersion, cachePath, packFolder, seed, region, generationDepth, idempotencyKey?, waitTimeoutMs? })` accepts immediately and later returns a Block Volume.
- `sweepSeeds({ minecraftVersion, cachePath, packFolder, seedList, region, generationDepth, idempotencyKey?, waitTimeoutMs? })` accepts immediately and later returns one result per seed.
- `generationEvents({ lastSequenceNumber? })` delivers volume-ready, volume-failed, and sweep-progress events.

Supporting operations the first implementation still needs:

- `getGenerationRequest(requestId)` returns queued, running, finished, failed, or cancelled, plus the Block Volume when finished and still held.
- `getGenerationSnapshot()` returns last event sequence number, in-flight requests, held volumes, and queue depth.
- `cancelGeneration(requestIdOrSweepId)` stops that request or remaining sweep seeds and leaves already-finished sweep seeds intact. `cancelSweep(sweepId)` is an alias.
- `readBlock(volume, x, y, z)` returns the block id at that coordinate.
- `getBlockGrid(volume)` returns the documented bulk layout for drawing and for the Isolation Demo Block Map.
- `surfaceHeight(volume, x, z)` returns the highest non-air Y in that column, or a named empty-column result.
- `summarizeBlockVolume(volume)` returns seed, region, block counts, generation time, pack identity, and height range.
- `writeVolumeFile(volume, outputPath)` writes a `.chunkvol` file the caller named.
- `readVolumeFile(volumePath)` loads that file back into a Block Volume.
- `readVolumeBytes(bytes, optionalSourcePath?)` loads the same format from bytes the caller already read.
- `writeSurfacePng(volume, outputPath)` writes an optional top-down colored-block PNG so an agent can look at the land without a browser. The Block Volume remains the primary output. Fast Preview Lab owns 3D `exportPreviewPng`.
- `releaseVolume(requestId)` tells the package the caller has taken the finished volume.

Seeds on every generate, sweep, event, volume, summary, and failure field are decimal strings.

Optional `idempotencyKey`: retrying the same key while the original request is still known in this process returns the original request id. A second founder Generate click without a reused key is a new request. After process restart, the in-process key table is gone.

Pack preflight is required on every generate and every sweep. This package imports worldgen-files for that preflight. Exact exported preflight names wait on the worldgen-files Phase 05 response. Until then, an unloadable or missing pack is still a named generate failure.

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
- `requestId`, and for sweeps `sweepId` and sweep `sequenceNumber`;
- a file path when the volume was written with `writeVolumeFile`;
- `contentHash` of the file bytes after a successful write.

Default first-demo region, used only when the Isolation Demo or `demo-agent --region default` names no other box: size 32 by 64 by 32 blocks, origin at X=-16, Y=-32, Z=-16. Library callers must pass a region. First-version maximum region is 64×128×64 blocks. A larger box returns permanent `region-too-large`.

Default seed in the Isolation Demo: `"42"`. Library callers must pass a seed.

Default generation depth: `blocks`.

Default worker bound: 2 concurrent Minecraft generators, configurable, never more than CPU count.

### Region input

`region` is a concrete box:

```text
{ originX, originY, originZ, sizeX, sizeY, sizeZ }
```

`generateBlockVolume` returns the blocks inside that box after Minecraft generation for the named pack and seed.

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

A store copy of the same bytes remains a legal `readVolumeFile` input and keeps the same `contentHash`. Reopen needs no JDK and no game files. A scratch world folder is `not-a-volume-file`.

## Interface inventory

Each row is a callable interface. Store column: this package owns no durable production store. Cache and scratch paths are named when they are read or written.

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `getRuntimeStatus` | Fast Preview Lab, Isolation Demo | Minecraft version, local cache path | readiness snapshot, no download | Reads the local game-file cache | Same named setup answers as `prepareRuntime` |
| `prepareRuntime` | Fast Preview Lab, Isolation Demo, later Minecraft Lab or minecraft-session | Minecraft version, cache path, `downloadMissingGameFiles` | `ready`, or `missing-jdk`, `missing-game-files`, or `eula-needed`, plus the cache path checked | Reads the cache. May download into that cache when asked, never into git | Setup: missing JDK names the required version. Missing files names the cache path. EULA needed names the acceptance step. Transient: download interrupted, retry with time-bounded backoff |
| `generateBlockVolume` | Fast Preview Lab, Isolation Demo, later Minecraft Lab for pre-generate | Pack folder, seed string, region, generation depth, optional idempotency key and wait timeout | Accepted request id immediately; later a Block Volume | Reads the pack folder and the game-file cache. Writes only runtime scratch, then the in-memory or caller-held volume. Writes no experiment record | Permanent: pack missing, pack failed to load, pack incomplete, version mismatch, region invalid, region too large, generation depth unknown. Transient: runtime not ready yet, worker crash, cache temporarily unreadable, `busy`. Setup: missing JDK, missing game files, EULA needed. Every failure names pack folder, seed, and region |
| `sweepSeeds` | Fast Preview Lab, Isolation Demo | Pack folder, seed list of decimal strings, region, generation depth | Accepted sweep id; seeds with sweep sequence `1..N`; then one result per seed | Same reads as generate. Writes no experiment record | One seed failure does not cancel the other seeds. The failed seed names pack, seed, and region. A missing sequence number stays visible. Cancel stops remaining queued seeds and keeps finished ones |
| `generationEvents` | Fast Preview Lab, Isolation Demo | Subscription, optional last seen event sequence number | Stream of `volume-ready`, `volume-failed`, `sweep-progress`, each with event sequence number, request id, and seed | None | Reconnect with the last sequence number replays the in-process log. A gap names the missing sequence range. First event sequence number is `1` |
| `getGenerationRequest` | Fast Preview Lab, Isolation Demo, agent path | Request id | Status plus Block Volume or named failure | Reads the in-process request table | Unknown request id is permanent `unknown-request` |
| `getGenerationSnapshot` | Fast Preview Lab, Isolation Demo, agent path | none | last event sequence, in-flight requests, held volumes, queue depth | Reads in-process state | none beyond process failure |
| `cancelGeneration` | Fast Preview Lab, Isolation Demo | Request id or sweep id | Cancelled, with finished sweep seeds listed | Changes in-process request state. Does not delete finished volumes the caller has not taken | Unknown id is permanent. A request that already finished stays finished |
| `readBlock` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, X, Y, Z | Block id | None | Coordinate outside the region is permanent `out-of-region` |
| `getBlockGrid` | Fast Preview Lab, Isolation Demo, agent path | Block Volume | palette, indices, axis order, region | None | Malformed volume is permanent `invalid-volume` |
| `surfaceHeight` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, X, Z | Highest non-air Y, or `empty-column` | None | X/Z outside the region is permanent `out-of-region` |
| `summarizeBlockVolume` | Fast Preview Lab, Isolation Demo, experiment-store, agent path | Block Volume | Seed, pack folder, pack hash, version, region, depth, block counts including air, generation time, min/max surface height | None | Malformed volume is permanent `invalid-volume` |
| `writeVolumeFile` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, output path | Written `.chunkvol` path and content hash | Writes the caller-chosen file. Not an experiment-store write | Unwritable path is permanent `cannot-write-volume`. A partial write is never returned as success; the in-memory volume stays available |
| `readVolumeFile` | Fast Preview Lab, Isolation Demo, experiment-store, agent path | Volume file path | Block Volume plus format version, content hash, and identity fields | Reads the caller-chosen file | Missing path `cannot-read-volume`. Truncated or unknown file `invalid-volume`. Scratch world `not-a-volume-file`. Unknown version `unknown-format-version` |
| `readVolumeBytes` | experiment-store, agent path | bytes, optional source path | Same as `readVolumeFile` | None | Same refusal codes as `readVolumeFile` |
| `writeSurfacePng` | Isolation Demo, agent path | Block Volume, output path | PNG path | Writes the caller-chosen PNG | Same write failures as `writeVolumeFile`. A PNG failure does not discard the Block Volume |
| `releaseVolume` | Any generate caller | Request id | Released | Drops the in-process hold on that finished volume after the caller has received it | Unknown request id is permanent. Release before the caller has received the volume is refused with `volume-not-delivered` |

### Readiness answers

| Result | Meaning | What the caller does next |
| --- | --- | --- |
| `ready` | Matching JDK, game files in the cache, EULA accepted | Call `generateBlockVolume` or `sweepSeeds` |
| `missing-jdk` | No JDK matching the targeted Minecraft release | Report the required JDK. Do not start generation |
| `missing-game-files` | Cache path lacks the jars or version files for that Minecraft version | Offer a local download into the cache. Never commit those files |
| `eula-needed` | Game files are present, EULA is not accepted | Stop and ask the human to accept the EULA. Generation stays refused until then |

### Failure classes and codes

| Class | Codes | Delivery |
| --- | --- | --- |
| Permanent | `pack-missing`, `pack-failed-to-load`, `pack-incomplete`, `version-mismatch`, `pack-changed`, `region-invalid`, `region-too-large`, `generation-depth-unknown`, `unknown-request`, `out-of-region`, `cannot-write-volume`, `cannot-read-volume`, `invalid-volume`, `not-a-volume-file`, `unknown-format-version`, `volume-not-delivered`, `volume-changed` | Name pack, seed, region, or path, and reason. Do not retry the same inputs as if they might succeed |
| Transient | generator crash, cache temporarily unreadable, download interrupted, `busy`, `io-busy` | Retry with backoff bounded by time. After the time budget, return the last transient reason and keep the request record |
| Setup | `missing-jdk`, `missing-game-files`, `eula-needed` | Same as readiness. A generate call while setup is incomplete is accepted, then fails with the setup name if readiness cannot be reached inside the time budget |

## Normal product screens

This package is a library. It has no production app screens.

Fast Preview Lab owns Preview and Seed Sweep screens. Minecraft Lab owns Start Session. Those screens are specified in those apps, not here.

The only screens this package owns are the Isolation Demo screens below.

## Isolation Demo

### Runtime and launch

This project is Minecraft Java on a development machine. It is not iOS-first. There is no iPhone app, SwiftUI example, or Xcode target.

| Item | First concrete choice |
| --- | --- |
| Runtime | Local web page served from this package |
| Project / target shape | Package-local demo server plus static page inside `packages/lib/chunk-sampler/isolation-demo/` |
| Device / viewport | Desktop browser, about 1280×800 or wider |
| Orientation | Landscape desktop. The page may reflow on a narrower window. Portrait phone layout is out of scope |
| Launch command | `make -C packages/lib/chunk-sampler demo` |
| URL after launch | Printed by the launch command; first implementation uses `http://127.0.0.1:8765/` unless that port is taken |
| Data the demo centers on | Pack folder + seed + region in; Block Volume and seed-sweep results out |

The demo calls the same public operations production customers call. It does not launch Fast Preview Lab or Minecraft Lab.

### Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime`, `getRuntimeStatus`, generate, sweep | Current targeted release |
| Cache path | `prepareRuntime`, `getRuntimeStatus` | The harness game-file cache |
| Pack folder | `generateBlockVolume`, `sweepSeeds` | Fixture pack at `fixtures/packs/sample-hills/`, only until the user points at a real pack |
| Seed | `generateBlockVolume` | `42` as a decimal string |
| Seed list | `sweepSeeds` | Eight sequential seeds starting at the chosen seed |
| Region | generate and sweep | Small box around the origin, as defined above |
| Generation depth | generate and sweep | `blocks` |

The fixture pack is a fallback. The user can point Pack folder at a real Biome Pack, change version, cache path, seed, seed list, region, and generation depth.

### Data modes and visual labels

Safe default for Pack folder: **fixture** pack, with a large **SAMPLE DATA** banner.

When Pack folder points at a real pack on disk: **real read-only** for the pack files, **generated** for the Block Volume. Banner: **REAL PACK**.

Minecraft version and cache path are **real read-only** checks of the local machine.

Generate and Sweep results are **generated**.

The demo never writes the experiment store. Optional volume-file and PNG export write only to a clearly marked **sandbox output folder** under the demo. That is a **real write** to the sandbox, labeled **SANDBOX WRITE**, and it is off until the operator chooses an output path.

Real versus sample data must be unmistakable: SAMPLE DATA uses a yellow banner and the word FIXTURE on the pack name. REAL PACK uses a green banner and the actual folder path. SANDBOX WRITE uses an orange banner. Generated volumes inherit the pack banner so a fixture-pack volume cannot be mistaken for a real-pack volume.

### Agent path for the same demo

An agent can run the demo without a browser:

```text
make -C packages/lib/chunk-sampler demo-agent ARGS="prepare --version <ver> --cache <path>"
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
make -C packages/lib/chunk-sampler demo-agent ARGS="sweep --pack <folder> --seeds 42,43,44 --region default --out <folder>"
```

These commands call the same library operations. They print readiness, request ids, volume summaries, seed sequence numbers, and failure reasons. `writeVolumeFile` is the required agent artifact. `writeSurfacePng` is optional. `--region default` is the documented origin box.

### Isolation Demo screens

#### Screen: Generate (primary, default tab)

**Question this screen answers:** Given this pack, seed, and region, which blocks did `generateBlockVolume` return?

**Data mode:** deliberate switch — fixture pack by default, real pack when the operator chooses a folder. Volume output is generated. Safe default: fixture pack, seed `42`, small origin region, generation depth `blocks`.

**What appears:**

- Top Focus Bar: Minecraft version, Cache path, Pack folder, Seed, Region, Generation depth.
- Runtime badge: ready, missing JDK, missing game files, or EULA needed. Clicking it opens Runtime.
- SAMPLE DATA / REAL PACK / SANDBOX WRITE banner.
- Left: Block Map. Empty grid until a generate finishes. After generate, a top-down view of the volume colored by block type, drawn from `getBlockGrid`.
- Right: Volume Panel. Empty at first. After generate: human status queued / running / finished / failed / cancelled, seed, region, block counts, generation time, height range, and the one-sentence explanation, or a failure naming pack, seed, region, class, and reason.
- Live event feed: volume-ready, volume-failed, sweep-progress, with sequence numbers. A gap names the missing range.

**Main controls:** Generate, Cancel, Reset, Load volume file, Runtime badge, Pack folder, Seed, Region, Generation depth, map-cell hover.

**After Generate:** the Volume Panel shows queued, then running. The event feed prints progress. On success, the Block Map fills and the Volume Panel shows the summary. Hovering a cell shows block id, X/Y/Z, and surface height from `readBlock` and `surfaceHeight`. A second Generate while the first is still finishing is accepted and queued.

#### Screen: Seed Sweep (tab)

**Question this screen answers:** For this pack, seed list, and region, which seeds finished, which failed, and is any seed missing?

**Data mode:** same pack switch as Generate. Sweep rows and volumes are generated. Safe default: eight sequential seeds from the current seed, fixture pack until a real pack is chosen.

**What appears:** Seed Sweep list. Each row is one seed with sweep sequence number and queued, running, finished, or failed. A missing sequence number stays on the list as a gap. Selecting a finished row loads that seed’s Block Map and Volume Panel. The same event feed stays visible.

**Main controls:** Seed list, Sweep, Cancel, a finished seed row.

**After Sweep:** rows fill as each seed arrives. A failed row names pack, seed, and region. Other seeds keep going. Cancel stops remaining queued seeds and leaves finished seeds on the list with their maps intact.

#### Screen: Runtime (tab)

**Question this screen answers:** Can this machine generate right now, and if not, is the JDK, the game files, or the EULA missing?

**Data mode:** real read-only of the local JDK, cache path, and EULA marker. Safe default: the harness cache path and the targeted Minecraft version. No sample JDK story is shown as if it were the real machine.

**What appears:** Minecraft version, cache path, JDK found or missing, game files present or missing, EULA accepted or needed, last `getRuntimeStatus` / `prepareRuntime` result.

**Main controls:** Check runtime (`prepareRuntime` without download, or `getRuntimeStatus`), optional Download game files into the cache, EULA instructions.

**After Check runtime:** the badge and this tab update to the real readiness answer. Download writes only into the local cache, never into git. EULA acceptance is a human step; the demo does not pretend acceptance.

#### Screen: Details (secondary tab)

**Question this screen answers:** What did the package do internally for this request: timings, retries, cache paths, event sequence numbers, and log lines?

**Data mode:** generated process telemetry for the current demo session. Not a production store. Safe default: collapsed or unselected so the primary screens stay about pack, seed, and blocks.

**What appears:** request ids, sequence numbers, retry attempts, scratch paths, generation timings, pack preflight hash and missing ids, raw event payloads, log lines.

**Main controls:** select request id, copy log path, Export volume and Export PNG to the sandbox folder, labeled SIMULATION failure controls.

**Simulations, labeled SIMULATION, one run at a time:** missing pack folder; pack failed to load; one seed in a sweep fails while the others finish; generator process crash with time-bounded retry; queue wait / busy; region too large; event-sequence gap; background cache cleanup during generate. Simulations do not damage the real cache, real packs, or EULA state. Runtime readiness stays the real machine answer.

**After export:** the sandbox path is shown under the SANDBOX WRITE banner. The Block Volume in memory stays the source of the export. Load volume file reopens a `.chunkvol` through `readVolumeFile`.

**Reset:** restores safe defaults, clears maps, panels, sweep rows, and the current event feed, and leaves cache, EULA, and real packs untouched. If generation is running, Reset cancels first and keeps already-finished volumes until they have been received.

### Isolation Demo click-through tour

1. `make -C packages/lib/chunk-sampler demo` opens Generate. Fallback version, cache path, fixture pack, seed `42`, and the small origin region are filled in. SAMPLE DATA is visible. Block Map and Volume Panel are empty. Runtime badge says ready, or names what is missing.
2. Point Pack folder at a real pack, or leave the fixture fallback. Confirm Minecraft version, Seed, and Region. Click Generate.
3. Volume Panel shows queued, then running. The event feed prints sweep-progress or volume-ready.
4. Block Map fills with colored blocks. Move the pointer across a hill. Volume Panel shows grass or stone, the coordinates, and the height at that cell, plus the summary and the one-sentence explanation.
5. Change Seed to `43` and click Generate again. The new volume replaces the map after it is ready. The previous held volume stays available until receipt.
6. Open Seed Sweep. Keep eight seeds and click Sweep. Rows appear with sequence numbers. Finished rows turn ready one by one. If one seed fails, that row names pack, seed, and region, and the other seeds keep going.
7. Click a finished seed row. Block Map and Volume Panel switch to that seed.
8. Click Cancel during a running sweep. Remaining queued seeds stop. Finished seeds stay on the list.
9. Point Pack folder at a different real pack, keep the same seed, and click Generate. The map shows the blocks that pack produces. The banner switches from SAMPLE DATA to REAL PACK.
10. Open Runtime if the badge is not ready. The tab names JDK, game files, or EULA. Generation stays blocked until readiness is real.
11. Open Details only to confirm timings, retries, sequence numbers, and a simulation. Export a volume file under SANDBOX WRITE, then Load volume file and see the same blocks.
12. Click Reset. Safe defaults and SAMPLE DATA return. The cache and real packs on disk stay as they were.

### Walkthrough value

A founder or developer should leave the demo knowing:

- whether the local runtime can generate;
- which blocks a chosen pack and seed produce in the chosen region;
- that a seed sweep keeps every seed visible, including failures and gaps;
- that the same Block Volume is available as a `.chunkvol` file without the demo page.

## Customer assumptions

Producer responses in `customers/*.md` are the Phase 05 contract. Summaries:

### Isolation Demo

The founder or developer will operate this package alone. They have a development machine. They may not yet have a JDK, game files, or an accepted EULA. The demo must name those setup gaps. They will start with the fixture pack, then point at a real pack. They need the Block Map and the volume summary more than request ids. Accepted demo controls include Load volume file, sandbox export, Reset, and labeled simulations.

### `apps/fast-preview-lab`

This is the main production customer. It imports this package in-process, invents a pack with `worldgen-files`, then calls `generateBlockVolume` and `sweepSeeds`, draws the returned blocks with `getBlockGrid`, and saves volume records through experiment-store. It assumes:

- a Block Volume includes block ids over a named region, the seed as a decimal string, pack folder, and pack content hash;
- generate and sweep can be called without launching Minecraft;
- events report progress so the Preview and Seed Sweep screens can update;
- a failure names pack, seed, and region so the app can show that error without inventing blocks;
- the app, not this package, owns 3D drawing, `exportPreviewPng`, and experiment saves;
- previous held volumes stay available until `releaseVolume`;
- Generate during Sweep shares one queue.

### `packages/datastore/experiment-store`

The store is the authority for saved volume records. Usual path: Fast Preview Lab generates, writes a `.chunkvol`, then saves. First store implementation imports this package only to `readVolumeFile` / `readVolumeBytes` and `summarizeBlockVolume`, then copies verified bytes. It does not generate. It assumes:

- each volume record can name pack, seed, region, generation outcome, format version, content hash, and summary fields;
- sweep results keep seed ids and sequence numbers so a missing seed stays visible after save;
- this package does not write the store and does not treat scratch worlds as saved experiments;
- `generationEvents` are not the store’s save trigger.

### Other callers, not first-slice customer documents

- `apps/minecraft-lab` may pre-generate with this package. Its main path is opening Minecraft through `minecraft-session`. No customer document is scaffolded for that optional call.
- `packages/lib/minecraft-session` shares runtime prep and the game-file cache. It does not consume Block Volumes in Alternative B.
- `packages/lib/worldgen-files` is a producer this package reads. It is not a customer of this package.

### Runtime and legal assumptions

- The development machine can hold a matching JDK and local Minecraft game files.
- Game files are downloaded locally and stay out of git.
- Generation uses Minecraft’s own generator, because vanilla seed maps load vanilla rules only.
- First generation depth is `blocks`. Textures, lighting, and far terrain are later work.

## Events and telemetry

### External events (`generationEvents`)

Another package can subscribe and rely on:

| Event | When | Payload |
| --- | --- | --- |
| `sweep-progress` | A request is queued, starts, or a sweep seed advances | event sequence number, request id, sweep id if any, seed, sweep sequence number, status, pack folder, region |
| `volume-ready` | A Block Volume finished and is held for the caller | event sequence number, request id, seed, region, sweep sequence number, volume summary; held volume via `getGenerationRequest` |
| `volume-failed` | A request failed permanently or exhausted transient retries | event sequence number, request id, seed, region, sweep sequence number, pack folder, failure class, code, and named reason |

Event sequence numbers are process-global, start at `1`, and increase by one. A subscriber that reconnects with the last seen number can ask for replay of the in-process log. A gap names the missing sequence range.

### Internal telemetry

Visible in the Isolation Demo Details tab and in process logs:

- request accepted, queued, started, finished, failed, cancelled;
- `getRuntimeStatus` / `prepareRuntime` answers;
- pack preflight hash, loadable result, and missing ids;
- generator process start and exit;
- retry attempts and backoff delay;
- scratch world path and whether it was cleaned;
- cache download progress;
- time spent generating each seed;
- queue depth.

Telemetry explains what the package did. It is not a substitute for the Block Volume.

## Validation steps

Phase 06 must prove these, across the real package boundary, not only against fakes.

1. **Readiness.** `getRuntimeStatus` and `prepareRuntime` on a machine missing JDK, missing game files, or missing EULA return the matching name. A ready machine returns `ready`. `getRuntimeStatus` does not download.
2. **One volume.** With a real or fixture pack, seed `"42"`, and the default region, `generateBlockVolume` returns a Block Volume whose `readBlock` answers match the region size and `getBlockGrid`. `writeVolumeFile` then `readVolumeFile` round-trips the same blocks and the same `contentHash`.
3. **No client window.** Generation does not open a Minecraft client window.
4. **Minecraft’s generator.** The same pack and seed, opened later in Minecraft Lab, match the Block Volume for the same region at generation depth `blocks`. A mismatch is a failed validation.
5. **Queue.** Two generate calls in a row are both accepted. The second waits and then finishes. Neither is dropped. A Generate issued during a sweep is queued on the same queue.
6. **Sweep completeness.** `sweepSeeds` for eight seeds returns eight sweep sequence numbers `1..8`. Killing one seed’s generator marks that seed failed with pack, seed, and region named. The other seeds still finish.
7. **Cancel.** Cancel during a sweep leaves finished seeds available and stops queued seeds.
8. **Background yield.** Cache cleanup or scratch deletion running during generate does not reject the generate call and does not discard the finished volume. A concurrent `readVolumeFile` of a caller-chosen `.chunkvol` still succeeds.
9. **Transient retry.** A forced generator crash retries with time-bounded backoff, then either succeeds or returns a named transient-exhausted failure. The request record remains readable.
10. **Permanent failure.** A missing pack folder returns a permanent failure naming that folder, the seed, and the region. No empty volume is returned as success. A region larger than 64×128×64 returns `region-too-large`.
11. **Agent path.** The demo-agent generate command writes a `.chunkvol` file and prints a summary without opening a browser.
12. **Isolation Demo.** The launch command opens Generate. SAMPLE DATA is visible on the fixture pack. Generate fills the Block Map. Sweep shows sequence numbers. Runtime names a real setup gap when one exists. Reset restores defaults. Load volume file reopens the fixture volume. A labeled simulation names its failure.
13. **Event gap.** A subscriber that skips a sequence number can detect the gap from the next event or from replay. The first event sequence number is `1`.
14. **Customer-first soak.** A long run of generate and sweep calls, with cache cleanup in the background, delivers every accepted request as a volume or a named failure. No accepted request disappears.
15. **Store read path.** `readVolumeFile` of the fixture volume succeeds with no JDK. Truncated file is `invalid-volume`. Scratch world is `not-a-volume-file`. Two concurrent reads succeed. A copied fixture keeps the same summary and `contentHash`.
16. **64-bit seed.** Seed `"9007199254740993"` round-trips through generate or fixture write, `readVolumeFile`, and `summarizeBlockVolume` unchanged as a decimal string.
17. **Hold.** A second generate does not discard the previous finished volume until `releaseVolume`. Release before delivery returns `volume-not-delivered`.

## First implementation checklist

Phase 06. Keep `Spec Status: unresolved` until this checklist is done and validation has passed.

1. Create the package library with the operations in the interface inventory, returning structured results.
2. Implement `getRuntimeStatus` and `prepareRuntime` against the local JDK, cache path, and EULA marker. Share the cache layout with `minecraft-session`. Download only when asked.
3. Download game files only into the local gitignored cache. Never commit jars.
4. Preflight the pack folder through worldgen-files, then run Minecraft’s generator with no client window for a named pack, seed, and region.
5. Return a Block Volume with block ids, seed string, region, pack hash, and generation time.
6. Implement `sweepSeeds` with seed ids, sweep sequence numbers `1..N`, per-seed failure, and cancel. Share one queue with generate.
7. Hold finished volumes until the caller receives them. Queue new requests. Yield background cleanup. Honor `releaseVolume`.
8. Emit `generationEvents` with process-global sequence numbers starting at `1` and in-process replay.
9. Implement inspect helpers: `readBlock`, `getBlockGrid`, `surfaceHeight`, `summarizeBlockVolume`, `writeVolumeFile`, `readVolumeFile`, `readVolumeBytes`.
10. Publish the `.chunkvol` formatVersion 1 document, fixture volume, fixture pack, truncated fixture, and example failure object.
11. Add optional `writeSurfacePng` for the agent companion.
12. Build the Isolation Demo page: Generate, Seed Sweep, Runtime, Details, including Load volume file, Reset, sandbox export, and labeled simulations. Launch with `make -C packages/lib/chunk-sampler demo`.
13. Build the agent commands behind `make -C packages/lib/chunk-sampler demo-agent`.
14. Label SAMPLE DATA, REAL PACK, SANDBOX WRITE, and SIMULATION on the demo.
15. Keep the fixture pack secondary to a real Pack folder.
16. Run the validation steps above, including the soak with background cleanup and the store read-path fixtures.
17. Update this package README with the implemented interface and launch commands.
18. Leave `Spec Status: unresolved` until implementation and validation complete. Do not mark this spec resolved in planning phases.

## Phase 05 producer-response notes

Accepted for all three customers: in-process library import; structured results; 64-bit decimal-string seeds; published `.chunkvol` format; named failure codes.

Accepted for Fast Preview Lab: `getRuntimeStatus`; `getBlockGrid`; shared generate/sweep queue; hold previous volumes; `getGenerationSnapshot`; idempotency keys that do not coalesce unkeyed founder clicks.

Accepted for experiment-store: first save path is read and summarize only; `contentHash` is SHA-256 of file bytes; store is not required to generate or to subscribe to `generationEvents`.

Accepted for the Isolation Demo: four tabs, data-mode banners, Load volume file, Reset, labeled simulations, and the demo-agent commands.

Rejected: store-initiated generation in the first implementation; events as the store save trigger; Fast Preview 3D drawing inside this package; JavaScript numbers as the seed contract; silent drop of accepted requests or unreceived volumes.

Open for Phase 06, not blocking this contract: exact targeted Minecraft version and JDK pin; worldgen-files preflight export names and vanilla `packFolder` token; fixture pack_format once worldgen-files publishes it.

## Out of scope for this first spec

- Interactive 3D orbit, slice, and filmstrip drawing.
- Real block textures, lighting, and Distant Horizons-style far terrain.
- Starting the Minecraft client or entering spectator.
- Saving experiments.
- Bedrock, Paper, or multi-loader support.
- Redistributing Minecraft game files.
- experiment-store generating missing seeds.
