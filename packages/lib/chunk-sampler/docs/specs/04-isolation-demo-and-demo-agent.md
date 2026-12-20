Depends On: 01-runtime-cache-and-volume-format.md, 02-generate-block-volume.md, 03-sweep-queue-hold-cancel-events.md
Cross-Product Depends On: none
Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:48Z
Product: packages/lib/chunk-sampler

# 04 — Isolation Demo and `demo-agent`

This work order builds the package-local Isolation Demo and the no-browser agent path. It depends on the public library surface from specs `01-`, `02-`, and `03-`. The demo calls those same public operations. It does not reimplement generation.

Soak belongs to `05-soak-and-owned-checks.md`.

## Goal of this spec

A founder or developer can operate this package alone, without Fast Preview Lab, Minecraft Lab, or a Minecraft client window:

- check whether the local machine can generate;
- generate one Block Volume and inspect the blocks;
- sweep seeds and keep every seed visible, including failures and gaps;
- run the same operations from `demo-agent` and open the written `.chunkvol` without the page.

The Isolation Demo is a customer and a runnable target inside this package. It is not another product.

## Runtime and launch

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

The demo calls the same public operations production customers call. It does not launch Fast Preview Lab or Minecraft Lab. Generation uses Minecraft’s own generator and opens no client window.

Two paths stay aligned:

- **Agent path:** an AI helper or another package calls the named operations with the same inputs the demo uses, then reads the Block Volume, the seed-sweep records, and the failure reason without a browser.
- **Human path:** the Isolation Demo calls those same public operations. The demo does not reimplement generation.

Visual companion for humans: the Isolation Demo’s Block Map.  
Agent-readable companion: the Block Volume itself, plus `summarizeBlockVolume`, `getBlockGrid`, and `writeVolumeFile`. A PNG is optional. The volume file is required.

## Focus inputs

| Focus input | Used by | Fallback default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime`, `getRuntimeStatus`, generate, sweep | Current targeted release |
| Cache path | `prepareRuntime`, `getRuntimeStatus` | The harness game-file cache |
| Pack folder | `generateBlockVolume`, `sweepSeeds` | Fixture pack at `fixtures/packs/sample-hills/`, only until the user points at a real pack |
| Seed | `generateBlockVolume` | `42` as a decimal string |
| Seed list | `sweepSeeds` | Eight sequential seeds starting at the chosen seed |
| Region | generate and sweep | Small box around the origin: origin `X=-16, Y=-32, Z=-16`, size `32×64×32` |
| Generation depth | generate and sweep | `blocks` |

The fixture pack is a fallback. The user can point Pack folder at a real Biome Pack, change version, cache path, seed, seed list, region, and generation depth.

`--region default` on the agent path expands to that origin box.

## Data modes and visual labels

Safe default for Pack folder: **fixture** pack, with a large **SAMPLE DATA** banner.

When Pack folder points at a real pack on disk: **real read-only** for the pack files, **generated** for the Block Volume. Banner: **REAL PACK**.

Minecraft version and cache path are **real read-only** checks of the local machine.

Generate and Sweep results are **generated**.

The demo never writes the experiment store. Optional volume-file and PNG export write only to a clearly marked **sandbox output folder** under the demo. That is a **real write** to the sandbox, labeled **SANDBOX WRITE**, and it is off until the operator chooses an output path.

Real versus sample data must be unmistakable: SAMPLE DATA uses a yellow banner and the word FIXTURE on the pack name. REAL PACK uses a green banner and the actual folder path. SANDBOX WRITE uses an orange banner. Generated volumes inherit the pack banner so a fixture-pack volume cannot be mistaken for a real-pack volume.

Runtime never shows a sample JDK story as if it were this machine.

## Agent path

An agent can run the demo without a browser:

```text
make -C packages/lib/chunk-sampler demo-agent ARGS="prepare --version <ver> --cache <path>"
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
make -C packages/lib/chunk-sampler demo-agent ARGS="sweep --pack <folder> --seeds 42,43,44 --region default --out <folder>"
```

These commands call the same library operations. They print readiness, request ids, volume summaries, seed sequence numbers, and failure reasons. `writeVolumeFile` is the required agent artifact. `writeSurfacePng` is optional. Seeds on the agent path are decimal strings so 64-bit values survive.

## Public operations the demo calls

The demo operates `prepareRuntime`, `getRuntimeStatus`, `generateBlockVolume`, `sweepSeeds`, `generationEvents`, `getGenerationRequest`, `getGenerationSnapshot`, `cancelGeneration`, `readBlock`, `surfaceHeight`, `summarizeBlockVolume`, `getBlockGrid`, `writeVolumeFile`, `readVolumeFile`, `writeSurfacePng`, and `releaseVolume`.

Block Map drawing uses `getBlockGrid` so the page does not call `readBlock` once per cell. Cell hover still uses `readBlock` and `surfaceHeight`.

The demo calls these operations. It does not generate terrain, invent block ids, or keep a second copy of package behavior.

## Isolation Demo screens

Keep request ids and telemetry off the primary story. The primary story is pack, seed, region, blocks, and named failures.

### Screen: Generate (primary, default tab)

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

**After Generate:** the Volume Panel shows queued, then running. The event feed prints progress. On success, the Block Map fills and the Volume Panel shows the summary. Hovering a cell shows block id, X/Y/Z, and surface height from `readBlock` and `surfaceHeight`. Beside the summary, write one plain sentence such as: “Minecraft placed these blocks for this pack, seed, and region in this many seconds.” A second Generate while the first is still finishing is accepted and queued. An empty volume is never shown as success.

### Screen: Seed Sweep (tab)

**Question this screen answers:** For this pack, seed list, and region, which seeds finished, which failed, and is any seed missing?

**Data mode:** same pack switch as Generate. Sweep rows and volumes are generated. Safe default: eight sequential seeds from the current seed, fixture pack until a real pack is chosen.

**What appears:** Seed Sweep list. Each row is one seed with sweep sequence number and queued, running, finished, or failed. A missing sequence number stays on the list as a gap. Selecting a finished row loads that seed’s Block Map and Volume Panel. The same event feed stays visible.

**Main controls:** Seed list, Sweep, Cancel, a finished seed row.

**After Sweep:** rows fill as each seed arrives. A failed row names pack, seed, and region. Other seeds keep going. Cancel stops remaining queued seeds and leaves finished seeds on the list with their maps intact.

### Screen: Runtime (tab)

**Question this screen answers:** Can this machine generate right now, and if not, is the JDK, the game files, or the EULA missing?

**Data mode:** real read-only of the local JDK, cache path, and EULA marker. Safe default: the harness cache path and the targeted Minecraft version. No sample JDK story is shown as if it were the real machine.

**What appears:** Minecraft version, cache path, JDK found or missing, game files present or missing, EULA accepted or needed, last `getRuntimeStatus` / `prepareRuntime` result.

**Main controls:** Check runtime (`prepareRuntime` without download, or `getRuntimeStatus`), optional Download game files into the cache, EULA instructions.

**After Check runtime:** the badge and this tab update to the real readiness answer. Download writes only into the local cache, never into git. EULA acceptance is a human step; the demo does not pretend acceptance. Generation stays blocked until readiness is real.

### Screen: Details (secondary tab)

**Question this screen answers:** What did the package do internally for this request: timings, retries, cache paths, event sequence numbers, and log lines?

**Data mode:** generated process telemetry for the current demo session. Not a production store. Safe default: collapsed or unselected so the primary screens stay about pack, seed, and blocks.

**What appears:** request ids, sequence numbers, retry attempts, scratch paths, generation timings, pack preflight hash and missing ids, raw event payloads, log lines.

**Main controls:** select request id, copy log path, Export volume and Export PNG to the sandbox folder, labeled SIMULATION failure controls.

**Simulations, labeled SIMULATION, one run at a time:** missing pack folder; pack failed to load; one seed in a sweep fails while the others finish; generator process crash with time-bounded retry; queue wait / busy; region too large; event-sequence gap; background cache cleanup during generate. Simulations do not damage the real cache, real packs, or EULA state. Runtime readiness stays the real machine answer. A simulation that cannot be injected safely is refused with a named reason rather than damaging the local cache.

**After export:** the sandbox path is shown under the SANDBOX WRITE banner. The Block Volume in memory stays the source of the export. Load volume file reopens a `.chunkvol` through `readVolumeFile`. A PNG failure leaves the Block Volume available.

**Reset:** restores safe defaults, clears maps, panels, sweep rows, and the current event feed, and leaves cache, EULA, and real packs untouched. If generation is running, Reset cancels first and keeps already-finished volumes until they have been received. Reset does not call `releaseVolume` on a finished volume the operator has not yet displayed or exported; those volumes stay held until receipt. After Reset, SAMPLE DATA is visible again until Pack folder points at a real pack.

## Controls

- **Minecraft version, Cache path, Pack folder, Seed, Seed list, Region, Generation depth** set the next call’s inputs.
- **Runtime badge** shows ready, missing JDK, missing game files, or EULA needed. Clicking it opens Runtime.
- **Check runtime** calls `prepareRuntime` or `getRuntimeStatus` and refreshes the badge and Runtime tab.
- **Download game files** writes missing jars only into the local gitignored cache.
- **Generate** calls `generateBlockVolume`. The request is accepted even if a previous volume is still finishing.
- **Sweep** calls `sweepSeeds` and fills one row per seed as results arrive.
- **Cancel** calls `cancelGeneration` for the current request. Finished sweep seeds stay on the list with their volumes intact.
- **A finished seed row** loads that seed’s Block Map and Volume Panel through the same inspect helpers production callers use.
- **A Block Map cell** calls `readBlock` and `surfaceHeight` and shows block id, X/Y/Z, and surface height.
- **Load volume file** calls `readVolumeFile`.
- **Export volume** calls `writeVolumeFile` to the sandbox folder. **Export PNG** may call `writeSurfacePng`.
- **Reset** restores the safe defaults.
- **Failure simulations** on Details, labeled **SIMULATION**.
- After the demo has received and displayed a finished volume, it calls `releaseVolume`.

## Event feed

Keep a live event feed visible on Generate and Seed Sweep. It shows the events another package can subscribe to:

- `sweep-progress` — request queued, started, or a sweep seed advanced
- `volume-ready` — a Block Volume finished and is held for the caller
- `volume-failed` — a request failed permanently or exhausted transient retries

Each line shows sequence number, request id, seed, and status. A gap names the missing sequence range. The feed is the external contract. Details holds the internal telemetry.

## Isolation Demo click-through tour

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

## Walkthrough value

A founder or developer should leave the demo knowing:

- whether the local runtime can generate;
- which blocks a chosen pack and seed produce in the chosen region;
- that a seed sweep keeps every seed visible, including failures and gaps;
- that the same Block Volume is available as a `.chunkvol` file without the demo page.

## What the demo leaves to other products

This factory floor generates and inspects Block Volumes. Fast Preview Lab draws the interactive 3D orbit view. Minecraft Lab starts the game. worldgen-files writes the Biome Pack. experiment-store saves experiments. The top-down Block Map is enough to see the generated land on this page.

Rejected for this demo: embedding Fast Preview Lab’s orbit, zoom, Slice Y, or seed filmstrip; writing or explaining a Biome Pack; saving experiments or opening Minecraft; treating a sample JDK story as this machine’s Runtime answer; a second generation implementation inside the demo page.

## Customer-first behavior the demo must show

- Two Generate clicks in a row are both accepted; the second queues; neither is dropped.
- Cancel during a sweep leaves finished seeds.
- A failed seed names pack, seed, and region while other seeds finish.
- Generate during cache cleanup still finishes, and the volume stays available until the demo has received it.

## README update owned by this spec

Update `packages/lib/chunk-sampler/README.md` with the Isolation Demo launch command, `demo-agent` commands, and the pointer to this numbered spec set. This resplit job does not edit the README; the implementation run for this spec does.

Also update `packages/lib/chunk-sampler/isolation-demo/README.md` so it points at these numbered specs rather than the replaced combined work order.

## Acceptance criteria

1. **Launch.** `make -C packages/lib/chunk-sampler demo` opens Generate. SAMPLE DATA is visible on the fixture pack. Runtime badge says ready, or names a real setup gap when one exists.
2. **Generate fills the map.** Generate fills the Block Map from `getBlockGrid`. Cell hover shows block id, coordinates, and surface height. Volume Panel shows the summary and the one-sentence explanation.
3. **Queue on the page.** A second Generate while the first is still finishing is accepted and queued. Neither request is dropped.
4. **Sweep.** Sweep shows sequence numbers. A failed seed names pack, seed, and region. Other seeds keep going. Cancel leaves finished seeds on the list.
5. **Runtime.** Runtime names JDK, game files, or EULA when one is missing. Check runtime does not download unless asked. Download writes only into the cache. EULA acceptance stays a human step.
6. **Load and export.** Load volume file reopens the fixture volume. Sandbox export is labeled SANDBOX WRITE and stays off until a path is chosen. The demo never writes the experiment store.
7. **Reset.** Reset restores defaults and SAMPLE DATA. Cache, EULA, and real packs stay untouched. Running generation is cancelled first; already-finished volumes stay held until receipt.
8. **Simulation.** A labeled SIMULATION names its failure. Runtime readiness remains the real machine answer. Simulations do not damage the real cache, real packs, or EULA state.
9. **Agent path.** The demo-agent generate command writes a `.chunkvol` file and prints a summary without opening a browser. Prepare and sweep agent commands print readiness, request ids, sequence numbers, and failure reasons.
10. **Same operations.** The demo and `demo-agent` call the public library operations from specs `01-`–`03-`. They do not reimplement generation.
11. **Independence.** The tour above can be run with Fast Preview Lab and Minecraft Lab closed.
12. **README.** Package README and Isolation Demo README name the launch commands.
13. Leave this spec `Spec Status: unresolved` until implementation and the acceptance criteria above have passed. Then mark it resolved and add a Resolution section.

## Out of scope for this spec

- Customer-first soak long run (spec `05-`).
- Interactive 3D orbit, slice, and filmstrip drawing.
- Starting the Minecraft client or entering spectator.
- Saving experiments.
- Authoring a Biome Pack.

## Resolution

Resolved on 2026-12-20 after building the package-local Isolation Demo and `demo-agent` in `packages/lib/chunk-sampler`.

`make -C packages/lib/chunk-sampler demo` serves the factory-floor page from `isolation-demo/` and prints `http://127.0.0.1:8765/` unless that port is taken. Generate is the default tab. The fixture pack shows **SAMPLE DATA**. Runtime reports this machine’s real readiness; on this run that answer was `eula-needed`, and Generate stayed blocked until a ready cache path was used. The page and `demo-agent` call the public library operations from specs `01-`–`03-`. They do not reimplement generation, write experiment-store, or open Fast Preview Lab or Minecraft Lab.

`demo-agent` prepare, generate, and sweep print readiness, request ids, sequence numbers, summaries, and failure reasons. Generate writes a `.chunkvol` file. `--region default` expands to origin `X=-16, Y=-32, Z=-16`, size `32×64×32`. Seeds stay decimal strings.

Validation: `make -C packages/lib/chunk-sampler test` — 43 tests, 43 passed, 0 skipped. Isolation Demo checks live in `test/isolation-demo-acceptance.js`. `make -C packages/lib/chunk-sampler demo` printed the URL, and the Generate page served SAMPLE DATA.

1. Launch opened Generate with SAMPLE DATA. Runtime named the real setup gap `eula-needed`.
2. Generate filled the Block Map from `getBlockGrid`. Cell inspect returned block id, coordinates, and surface height. The Volume Panel summary and one-sentence explanation were present.
3. A second Generate while the first was finishing was accepted and queued. Neither request was dropped.
4. Sweep showed sequence numbers. A failed seed named pack, seed, and region while the other seeds finished. Cancel left finished seeds on the list.
5. Runtime named the missing EULA. Check runtime did not download. Download remains an explicit Runtime action into the cache. EULA acceptance stayed a human step.
6. Load volume file reopened the fixture volume. Sandbox export stayed off until a path was chosen and was labeled SANDBOX WRITE. The demo never wrote the experiment store.
7. Reset restored defaults and SAMPLE DATA. Cache, EULA, and real packs stayed untouched.
8. Labeled SIMULATION runs named missing pack, pack failed to load, region too large, queue busy, and one failed sweep seed. Runtime readiness stayed the real machine answer.
9. `demo-agent generate` wrote a `.chunkvol` file and printed a summary with no browser. Prepare and sweep printed readiness, request ids, sequence numbers, and failure reasons.
10. The demo and `demo-agent` call the public library operations and do not reimplement generation.
11. The tour ran with Fast Preview Lab and Minecraft Lab closed.
12. Package README and Isolation Demo README name the launch commands.

Left for later numbered specs: soak (`05-`).
