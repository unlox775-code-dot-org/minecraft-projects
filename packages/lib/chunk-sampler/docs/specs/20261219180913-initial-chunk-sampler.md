Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/chunk-sampler

# Chunk Sampler — initial product spec

Phase 03 product spec. Implementation waits until Phase 06. Leave `Spec Status: unresolved` until the package and its Isolation Demo are built and validated.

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
- **Sequence number** — a rising integer on each sweep result and each generation event, so a missing seed or a missed event is visible.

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
2. `generateBlockVolume(packFolder, seed, region, generationDepth)` returns a Block Volume for that pack and seed.
3. `sweepSeeds(packFolder, seedList, region)` returns one Block Volume per seed, each labeled with its seed id and a sequence number.
4. A caller or an AI agent can inspect the Block Volume without a browser: block id at X/Y/Z, surface height, block counts, and a volume file.
5. The Isolation Demo lets a person run the same operations, see a top-down Block Map, and keep every seed result visible.
6. Customer-first delivery: a generate or sweep request is accepted, queued, and finished or failed with a named reason. Background cache work never drops that request.

The founder job this package serves: see the generated blocks quickly, without waiting for the Minecraft client, then try many seeds of the same idea.

## Boundaries

This package:

- prepares or checks the local Minecraft runtime used for no-window generation;
- reads a Biome Pack folder that the caller names;
- runs Minecraft’s own generator for that pack and seed;
- cuts the requested region out of that generated land;
- returns Block Volumes, seed-sweep results, generation events, and a volume file an agent can open.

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
| `packages/lib/worldgen-files` | Reads vanilla biomes and writes the Biome Pack this package generates from. |
| `packages/lib/minecraft-session` | Starts a client or server with a pack and seed. Shares the same local game-file cache and the same readiness answers. Does not own Block Volume generation in this slice. |
| `packages/datastore/experiment-store` | Saves ideas, pack snapshots, seeds, and volume records. |
| `apps/fast-preview-lab` | Invents ideas, draws Block Volumes, sweeps seeds on screen, and saves experiments. |
| `apps/minecraft-lab` | Starts Minecraft with a saved pack. May ask this package to pre-generate a world, but its main path is opening the game. |

`minecraft-session` and this package must share one runtime-prep path and one cache layout. They must not download jars two different ways. This package still exposes its own `prepareRuntime` call so generation can be checked without starting a session.

## Customer-first rules

These rules are part of the public contract.

- A generate or sweep request is accepted when the inputs are well-formed. Acceptance returns a request id. The request then finishes or fails with a named reason.
- The package owns concurrency. Callers do not serialize generate calls. A new request is queued if generation is already running.
- The queue is bounded by time and by an explicit caller wait, not by dropping the request. When the queue is full, the call waits until a slot is free or until the caller’s time limit ends. A time-limit wait returns `busy` as a transient result and leaves already-accepted work running.
- Background cache cleanup, scratch-world deletion, and log rotation yield to generate, sweep, inspect, and result delivery. They never reject a customer request and never discard a finished Block Volume the caller has not yet taken.
- A finished Block Volume stays available to the caller until the caller has received it, or until a later `releaseVolume(requestId)` after that receipt. Silent drop is forbidden.
- Seed-sweep results carry seed ids and sequence numbers. A missing seed stays visible as a gap. The package does not skip a seed and continue as if the sweep were complete.
- Transient failures retry with backoff bounded by time, not by a count of one. Permanent failures name the pack folder, seed, and region.
- Permanent versus transient is explicit on every failure result.
- This package owns no durable experiment store. Durability of saved experiments is the store’s job. This package’s durability job is: accept the request, finish or fail it with a named reason, and deliver the volume or the named failure to the caller without silent loss.

## Library surface

Callers import this package as a library, or they call the same operations from the Isolation Demo’s agent path.

Two paths stay aligned:

- **Agent path:** an AI helper or another package calls the named operations with the same inputs the demo uses, then reads the Block Volume, the seed-sweep records, and the failure reason without a browser.
- **Human path:** the Isolation Demo calls those same public operations. The demo does not reimplement generation.

Visual companion for humans: the Isolation Demo’s Block Map.  
Agent-readable companion: the Block Volume itself, plus `summarizeBlockVolume` and `writeVolumeFile`. A PNG is optional. The volume file is required.

Primary operations, in plain function language:

- `prepareRuntime(minecraftVersion, cachePath)` returns ready, missing JDK, missing game files, or EULA needed.
- `generateBlockVolume(packFolder, seed, region, generationDepth)` returns a Block Volume for that pack, seed, and region.
- `sweepSeeds(packFolder, seedList, region)` returns a stream of Block Volumes, each with a seed id and a sequence number.
- `generationEvents(subscription)` delivers volume-ready, volume-failed, and sweep-progress events.

Supporting operations the first implementation still needs:

- `getGenerationRequest(requestId)` returns queued, running, finished, failed, or cancelled, plus the Block Volume when finished.
- `cancelGeneration(requestId)` stops that request and leaves already-finished sweep seeds intact.
- `readBlock(volume, x, y, z)` returns the block id at that coordinate.
- `surfaceHeight(volume, x, z)` returns the highest non-air Y in that column, or a named empty-column result.
- `summarizeBlockVolume(volume)` returns seed, region, block counts, generation time, and height range.
- `writeVolumeFile(volume, outputPath)` writes the Block Volume to a file the caller named.
- `readVolumeFile(volumePath)` loads that file back into a Block Volume.
- `writeSurfacePng(volume, outputPath)` writes an optional top-down colored-block PNG so an agent can look at the land without a browser. The Block Volume remains the primary output.
- `releaseVolume(requestId)` tells the package the caller has taken the finished volume.

### Block Volume shape

A Block Volume contains:

- pack folder used;
- Minecraft version used;
- seed;
- region: origin X/Y/Z and size X/Y/Z;
- generation depth;
- generation time;
- block ids in a regular 3D grid covering that region;
- a file path when the volume was written with `writeVolumeFile`.

Default first-demo region, used only when the caller names no region: a small box around the origin, size 32 by 64 by 32 blocks, origin at X=-16, Y=-32, Z=-16. The caller can name any other box the runtime can generate. First implementation may cap a single volume at a documented maximum size and return a named `region-too-large` failure rather than hanging.

Default seed when the caller names none in the Isolation Demo: `42`. Library callers must pass a seed.

Default generation depth: `blocks`.

### Region input

`region` is a concrete box:

```text
{ originX, originY, originZ, sizeX, sizeY, sizeZ }
```

`generateBlockVolume` returns the blocks inside that box after Minecraft generation for the named pack and seed.

## Interface inventory

Each row is a callable interface. Store column: this package owns no durable production store. Cache and scratch paths are named when they are read or written.

| Operation | Caller | Input | Output | Store read or changed | Failure result |
| --- | --- | --- | --- | --- | --- |
| `prepareRuntime` | Fast Preview Lab, Isolation Demo, later Minecraft Lab or minecraft-session | Minecraft version, local cache path | `ready`, or `missing-jdk`, `missing-game-files`, or `eula-needed`, plus the cache path checked | Reads the local game-file cache. May download missing game files into that cache when the caller asks to prepare, never into git | Permanent setup: missing JDK names the required version. Missing files names the cache path. EULA needed names the acceptance step. Transient: download interrupted, retry with time-bounded backoff |
| `generateBlockVolume` | Fast Preview Lab, Isolation Demo, experiment-store when it fills a volume itself, later Minecraft Lab for pre-generate | Pack folder, seed, region, generation depth | Accepted request id immediately; later a Block Volume with seed, region, blocks, and generation time | Reads the pack folder and the game-file cache. Writes only runtime scratch, then the in-memory or caller-held volume. Writes no experiment record | Permanent: pack missing, pack failed to load, region invalid, region too large, generation depth unknown. Transient: runtime not ready yet, worker crash, cache temporarily unreadable. Every failure names pack folder, seed, and region |
| `sweepSeeds` | Fast Preview Lab, Isolation Demo | Pack folder, seed list, region, generation depth | Accepted sweep id; then one result per seed with seed id, sequence number, and either a Block Volume or a named failure | Same reads as generate. Writes no experiment record | One seed failure does not cancel the other seeds. The failed seed names pack, seed, and region. A missing sequence number stays visible. Cancel stops remaining queued seeds and keeps finished ones |
| `generationEvents` | Fast Preview Lab, experiment-store, Isolation Demo | Subscription, optional last seen sequence number | Stream of `volume-ready`, `volume-failed`, `sweep-progress`, each with request id, seed, and sequence number | None | If the subscriber reconnects with the last sequence number, missed events are replayed from the in-process event log for the life of the process. A gap is reported with the missing sequence range |
| `getGenerationRequest` | Fast Preview Lab, Isolation Demo, agent path | Request id | Status plus Block Volume or named failure | Reads the in-process request table | Unknown request id is a permanent `unknown-request` naming that id |
| `cancelGeneration` | Fast Preview Lab, Isolation Demo | Request id | Cancelled, with finished sweep seeds listed | Changes in-process request state. Does not delete finished volumes the caller has not taken | Unknown request id is permanent. A request that already finished stays finished |
| `readBlock` | Fast Preview Lab, Isolation Demo, agent path | Block Volume, X, Y, Z | Block id | None | Coordinate outside the region is permanent `out-of-region` naming the coordinate and the region |
| `surfaceHeight` | Isolation Demo, agent path | Block Volume, X, Z | Highest non-air Y, or `empty-column` | None | X/Z outside the region is permanent `out-of-region` |
| `summarizeBlockVolume` | Fast Preview Lab, Isolation Demo, agent path | Block Volume | Seed, region, block counts, generation time, min/max surface height | None | Malformed volume is permanent `invalid-volume` |
| `writeVolumeFile` | Fast Preview Lab, Isolation Demo, agent path, experiment-store via the app | Block Volume, output path | Written file path | Writes the caller-chosen file. Not an experiment-store write | Unwritable path is permanent `cannot-write-volume` naming the path. A partial write is retried or reported with the path; the in-memory volume stays available |
| `readVolumeFile` | Fast Preview Lab, Isolation Demo, agent path | Volume file path | Block Volume | Reads the caller-chosen file | Missing or unreadable file is permanent `cannot-read-volume` naming the path |
| `writeSurfacePng` | Isolation Demo, agent path | Block Volume, output path | PNG path | Writes the caller-chosen PNG | Same write failures as `writeVolumeFile`. A PNG failure does not discard the Block Volume |
| `releaseVolume` | Any generate caller | Request id | Released | Drops the in-process hold on that finished volume after the caller has received it | Unknown request id is permanent. Release before the caller has received the volume is refused with `volume-not-delivered` |

### Readiness answers from `prepareRuntime`

| Result | Meaning | What the caller does next |
| --- | --- | --- |
| `ready` | Matching JDK, game files in the cache, EULA accepted | Call `generateBlockVolume` or `sweepSeeds` |
| `missing-jdk` | No JDK matching the targeted Minecraft release | Report the required JDK. Do not start generation |
| `missing-game-files` | Cache path lacks the jars or version files for that Minecraft version | Offer a local download into the cache. Never commit those files |
| `eula-needed` | Game files are present, EULA is not accepted | Stop and ask the human to accept the EULA. Generation stays refused until then |

### Failure classes

| Class | Examples | Delivery |
| --- | --- | --- |
| Permanent | Pack folder missing, pack failed to load, unknown generation depth, region invalid, EULA needed, unknown request id | Name pack, seed, region, and reason. Do not retry the same inputs as if they might succeed |
| Transient | Game-file download interrupted, generator process crash, cache file temporarily locked, queue wait timed out | Retry with backoff bounded by time. After the time budget, return the last transient reason and keep the request record |
| Setup | Missing JDK, missing game files | Same as `prepareRuntime`. A generate call while setup is incomplete is accepted, then fails with the setup name if readiness cannot be reached inside the time budget |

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
| Minecraft version | `prepareRuntime`, generate, sweep | Current targeted release |
| Cache path | `prepareRuntime` | The harness game-file cache |
| Pack folder | `generateBlockVolume`, `sweepSeeds` | Fixture pack, only until the user points at a real pack |
| Seed | `generateBlockVolume` | `42` |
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

These commands call the same library operations. They print readiness, request ids, volume summaries, seed sequence numbers, and failure reasons. `writeVolumeFile` is the required agent artifact. `writeSurfacePng` is optional.

### Isolation Demo screens

#### Screen: Generate (primary, default tab)

**Question this screen answers:** Given this pack, seed, and region, which blocks did `generateBlockVolume` return?

**Data mode:** deliberate switch — fixture pack by default, real pack when the operator chooses a folder. Volume output is generated. Safe default: fixture pack, seed `42`, small origin region, generation depth `blocks`.

**What appears:**

- Top Focus Bar: Minecraft version, Cache path, Pack folder, Seed, Region, Generation depth.
- Runtime badge: ready, missing JDK, missing game files, or EULA needed.
- SAMPLE DATA / REAL PACK / SANDBOX WRITE banner.
- Left: Block Map. Empty grid until a generate finishes. After generate, a top-down view of the volume colored by block type.
- Right: Volume Panel. Empty at first. After generate: request status, seed, region, block counts, generation time, or a failure naming pack, seed, and region.
- Bottom event line: volume-ready, volume-failed, sweep-progress.

**Main controls:** Generate, Cancel, Runtime badge, Pack folder, Seed, Region, Generation depth, map-cell hover.

**After Generate:** the Volume Panel shows queued, then running. The event line prints progress. On success, the Block Map fills and the Volume Panel shows the summary. Hovering a cell shows block id, X/Y/Z, and surface height from `readBlock` and `surfaceHeight`.

#### Screen: Seed Sweep (tab)

**Question this screen answers:** For this pack, seed list, and region, which seeds finished, which failed, and is any seed missing?

**Data mode:** same pack switch as Generate. Sweep rows and volumes are generated. Safe default: eight sequential seeds from the current seed, fixture pack until a real pack is chosen.

**What appears:** Seed Sweep list. Each row is one seed with sequence number and queued, running, finished, or failed. A missing sequence number stays on the list as a gap. Selecting a finished row loads that seed’s Block Map and Volume Panel.

**Main controls:** Seed list, Sweep, Cancel, a finished seed row.

**After Sweep:** rows fill as each seed arrives. A failed row names pack, seed, and region. Other seeds keep going. Cancel stops remaining queued seeds and leaves finished seeds on the list with their maps intact.

#### Screen: Runtime (tab)

**Question this screen answers:** Can this machine generate right now, and if not, is the JDK, the game files, or the EULA missing?

**Data mode:** real read-only of the local JDK, cache path, and EULA marker. Safe default: the harness cache path and the targeted Minecraft version. No sample JDK story is shown as if it were the real machine.

**What appears:** Minecraft version, cache path, JDK found or missing, game files present or missing, EULA accepted or needed, last `prepareRuntime` result.

**Main controls:** Check runtime (`prepareRuntime`), optional Download game files into the cache, EULA instructions.

**After Check runtime:** the badge and this tab update to the real readiness answer. Download writes only into the local cache, never into git. EULA acceptance is a human step; the demo does not pretend acceptance.

#### Screen: Details (secondary tab)

**Question this screen answers:** What did the package do internally for this request: timings, retries, cache paths, event sequence numbers, and log lines?

**Data mode:** generated process telemetry for the current demo session. Not a production store. Safe default: collapsed or unselected so the primary screens stay about pack, seed, and blocks.

**What appears:** request ids, sequence numbers, retry attempts, scratch paths, generation timings, raw event payloads, log lines.

**Main controls:** select request id, copy log path, export last volume file to the sandbox folder.

**After export:** the sandbox path is shown under the SANDBOX WRITE banner. The Block Volume in memory stays the source of the export.

### Isolation Demo click-through tour

1. `make -C packages/lib/chunk-sampler demo` opens Generate. Fallback version, cache path, fixture pack, seed `42`, and the small origin region are filled in. SAMPLE DATA is visible. Block Map and Volume Panel are empty. Runtime badge says ready, or names what is missing.
2. Point Pack folder at a real pack, or leave the fixture fallback. Confirm Minecraft version, Seed, and Region. Click Generate.
3. Volume Panel shows queued, then running. The event line prints sweep-progress or volume-ready.
4. Block Map fills with colored blocks. Move the pointer across a hill. Volume Panel shows grass or stone, the coordinates, and the height at that cell.
5. Change Seed to `43` and click Generate again. The new volume replaces the map.
6. Open Seed Sweep. Keep eight seeds and click Sweep. Rows appear with sequence numbers. Finished rows turn ready one by one. If one seed fails, that row names pack, seed, and region, and the other seeds keep going.
7. Click a finished seed row. Block Map and Volume Panel switch to that seed.
8. Click Cancel during a running sweep. Remaining queued seeds stop. Finished seeds stay on the list.
9. Point Pack folder at a different real pack, keep the same seed, and click Generate. The map shows the blocks that pack produces. The banner switches from SAMPLE DATA to REAL PACK.
10. Open Runtime if the badge is not ready. The tab names JDK, game files, or EULA. Generation stays blocked until readiness is real.
11. Open Details only to confirm timings, retries, and sequence numbers. The primary question remains the blocks.

### Walkthrough value

A founder or developer should leave the demo knowing:

- whether the local runtime can generate;
- which blocks a chosen pack and seed produce in the chosen region;
- that a seed sweep keeps every seed visible, including failures and gaps;
- that the same Block Volume is available as a file without the demo page.

## Customer assumptions

### Isolation Demo

The founder or developer will operate this package alone. They have a development machine. They may not yet have a JDK, game files, or an accepted EULA. The demo must name those setup gaps. They will start with the fixture pack, then point at a real pack. They need the Block Map and the volume summary more than request ids.

### `apps/fast-preview-lab`

This is the main production customer. It invents a pack with `worldgen-files`, then calls `generateBlockVolume` and `sweepSeeds`, draws the returned blocks, and saves volume records through experiment-store. It assumes:

- a Block Volume includes block ids over a named region, the seed, and the pack folder;
- generate and sweep can be called without launching Minecraft;
- events report progress so the Preview and Seed Sweep screens can update;
- a failure names pack, seed, and region so the app can show that error without inventing blocks;
- the app, not this package, owns 3D drawing and experiment saves.

### `packages/datastore/experiment-store`

The store is the authority for saved volume records. It consumes Block Volumes after they exist. Usual path: Fast Preview Lab generates, then saves. The store may also call this package when it must fill a volume record itself. It assumes:

- each volume record can name pack, seed, region, generation outcome, and a volume file or embedded block summary;
- sweep results keep seed ids and sequence numbers so a missing seed stays visible after save;
- this package does not write the store and does not treat scratch worlds as saved experiments.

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
| `sweep-progress` | A request is queued, starts, or a sweep seed advances | request id, sweep id if any, seed, sequence number, status |
| `volume-ready` | A Block Volume finished and is held for the caller | request id, seed, region, sequence number, volume summary |
| `volume-failed` | A request failed permanently or exhausted transient retries | request id, seed, region, sequence number, failure class, named reason |

Events use sequence numbers. A subscriber that reconnects with the last seen number can ask for replay of the in-process log. A gap names the missing sequence range.

### Internal telemetry

Visible in the Isolation Demo Details tab and in process logs:

- request accepted, queued, started, finished, failed, cancelled;
- `prepareRuntime` answers;
- generator process start and exit;
- retry attempts and backoff delay;
- scratch world path and whether it was cleaned;
- cache download progress;
- time spent generating each seed.

Telemetry explains what the package did. It is not a substitute for the Block Volume.

## Validation steps

Phase 06 must prove these, across the real package boundary, not only against fakes.

1. **Readiness.** `prepareRuntime` on a machine missing JDK, missing game files, or missing EULA returns the matching name. A ready machine returns `ready`.
2. **One volume.** With a real or fixture pack, seed `42`, and the default region, `generateBlockVolume` returns a Block Volume whose `readBlock` answers match the region size. `writeVolumeFile` then `readVolumeFile` round-trips the same blocks.
3. **No client window.** Generation does not open a Minecraft client window.
4. **Minecraft’s generator.** The same pack and seed, opened later in Minecraft Lab, match the Block Volume for the same region at generation depth `blocks`. A mismatch is a failed validation.
5. **Queue.** Two generate calls in a row are both accepted. The second waits and then finishes. Neither is dropped.
6. **Sweep completeness.** `sweepSeeds` for eight seeds returns eight sequence numbers. Killing one seed’s generator marks that seed failed with pack, seed, and region named. The other seeds still finish.
7. **Cancel.** Cancel during a sweep leaves finished seeds available and stops queued seeds.
8. **Background yield.** Cache cleanup or scratch deletion running during generate does not reject the generate call and does not discard the finished volume.
9. **Transient retry.** A forced generator crash retries with time-bounded backoff, then either succeeds or returns a named transient-exhausted failure. The request record remains readable.
10. **Permanent failure.** A missing pack folder returns a permanent failure naming that folder, the seed, and the region. No empty volume is returned as success.
11. **Agent path.** The demo-agent generate command writes a volume file and prints a summary without opening a browser.
12. **Isolation Demo.** The launch command opens Generate. SAMPLE DATA is visible on the fixture pack. Generate fills the Block Map. Sweep shows sequence numbers. Runtime names a real setup gap when one exists.
13. **Event gap.** A subscriber that skips a sequence number can detect the gap from the next event or from replay.
14. **Customer-first soak.** A long run of generate and sweep calls, with cache cleanup in the background, delivers every accepted request as a volume or a named failure. No accepted request disappears.

## First implementation checklist

Phase 06. Keep `Spec Status: unresolved` until this checklist is done and validation has passed.

1. Create the package library with the operations in the interface inventory.
2. Implement `prepareRuntime` against the local JDK, cache path, and EULA marker. Share the cache layout with `minecraft-session`.
3. Download game files only into the local gitignored cache. Never commit jars.
4. Run Minecraft’s generator with no client window for a named pack, seed, and region.
5. Return a Block Volume with block ids, seed, region, and generation time.
6. Implement `sweepSeeds` with seed ids, sequence numbers, per-seed failure, and cancel.
7. Hold finished volumes until the caller receives them. Queue new requests. Yield background cleanup.
8. Emit `generationEvents` with sequence numbers and in-process replay.
9. Implement inspect helpers: `readBlock`, `surfaceHeight`, `summarizeBlockVolume`, `writeVolumeFile`, `readVolumeFile`.
10. Add optional `writeSurfacePng` for the agent companion.
11. Build the Isolation Demo page: Generate, Seed Sweep, Runtime, Details. Launch with `make -C packages/lib/chunk-sampler demo`.
12. Build the agent commands behind `make -C packages/lib/chunk-sampler demo-agent`.
13. Label SAMPLE DATA, REAL PACK, and SANDBOX WRITE on the demo.
14. Add a fixture pack inside the package for the safe default. Keep it secondary to a real Pack folder.
15. Run the validation steps above, including the soak with background cleanup.
16. Update this package README with the implemented interface and launch commands.
17. Leave customer-request and producer-response work to Phases 04 and 05. Do not mark this spec resolved in those planning phases.

## Out of scope for this first spec

- Interactive 3D orbit, slice, and filmstrip drawing.
- Real block textures, lighting, and Distant Horizons-style far terrain.
- Starting the Minecraft client or entering spectator.
- Saving experiments.
- Bedrock, Paper, or multi-loader support.
- Redistributing Minecraft game files.
