# Customer: isolation demo

Standing human customer for `packages/lib/chunk-sampler`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the factory floor for chunk-sampler. The customer is a founder or developer sitting at a development machine who needs to see generation work without opening Fast Preview Lab, Minecraft Lab, or a Minecraft client window.

This customer is not another product. The demo lives inside this package, calls the same public operations production customers call, and is documented here so the package can be operated by itself.

What this customer needs from chunk-sampler:

- Check whether the local machine can generate: matching JDK, downloaded game files, and accepted EULA. `prepareRuntime(minecraftVersion, cachePath)` is the call that answers that.
- Point at a pack folder, a seed, and a region, then run `generateBlockVolume` and see the blocks Minecraft would place.
- Run `sweepSeeds` and keep every seed visible, including failures and sequence gaps.
- Inspect a finished volume without treating internal request ids as the product: block id at X/Y/Z, surface height, block counts, generation time.
- See a named failure when generation cannot finish, including pack folder, seed, and region.
- Operate the same work from an agent path with no browser, using a written volume file as the machine-readable output.

The producer will give this customer a package-local web page launched by `make -C packages/lib/chunk-sampler demo`, plus `demo-agent` commands for the no-browser path. The page has Generate, Seed Sweep, Runtime, and Details. The safe default is a fixture pack labeled SAMPLE DATA. A real pack folder is labeled REAL PACK. Optional volume and PNG export writes only to a sandbox folder labeled SANDBOX WRITE.

This customer does not ask the package to draw the Fast Preview 3D orbit view, start Minecraft, write a Biome Pack, or save experiments. Those jobs belong to other selected products. The demo may show a top-down Block Map so the volume is visible; that map is part of the factory floor, not a UI package.

Assumptions: the operator may start with missing runtime setup. The demo must name the missing JDK, game files, or EULA. Fixture data is a fallback so the page can open; the operator can point Pack folder at a real Biome Pack.

## 2. Customer request

I am the founder or developer operating `packages/lib/chunk-sampler` by itself. I need a package-local factory-floor UI I can launch, click through, and explain without opening Fast Preview Lab, Minecraft Lab, or a Minecraft client window. This demo is my standing customer of the package. It is a runnable target inside this package.

The producer understanding above matches the job I need. I want that understanding turned into a concrete demo I can operate: every primary public interface, representative inputs and outputs, intermediate state, named failures, and a plain-language explanation of why each result appeared.

### Launch, runtime, and independence

Launch the human path with:

```sh
make -C packages/lib/chunk-sampler demo
```

The first useful runtime is a local web page served from this package, opened in a desktop browser at about 1280×800 or wider, landscape. The launch command prints the URL. First implementation may use `http://127.0.0.1:8765/` unless that port is taken.

The demo lives under this package. It calls the same public operations Fast Preview Lab and experiment-store call. It stays usable when those apps are absent. Generation uses Minecraft’s own generator with no client window.

Also give me the no-browser agent path for the same operations:

```sh
make -C packages/lib/chunk-sampler demo-agent ARGS="prepare --version <ver> --cache <path>"
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
make -C packages/lib/chunk-sampler demo-agent ARGS="sweep --pack <folder> --seeds 42,43,44 --region default --out <folder>"
```

Those commands print readiness, request ids, volume summaries, seed sequence numbers, and failure reasons, and they write a volume file I can open without the page.

### Screens and tabs

Give the page four tabs. Generate is the default.

1. **Generate.** Question: given this pack, seed, and region, which blocks did `generateBlockVolume` return?
2. **Seed Sweep.** Question: for this pack, seed list, and region, which seeds finished, which failed, and is any sequence number missing?
3. **Runtime.** Question: can this machine generate right now, and if not, is the JDK, the game files, or the EULA missing?
4. **Details.** Secondary diagnostics: timings, retries, request ids, sequence numbers, scratch paths, raw event payloads, and log lines.

Keep Request ids and telemetry off the primary story. The primary story is pack, seed, region, blocks, and named failures.

### Focus inputs and safe defaults

These are the inputs the package calls actually take. I can change every one of them.

| Focus input | Used by | Safe default |
| --- | --- | --- |
| Minecraft version | `prepareRuntime`, generate, sweep | current targeted release |
| Cache path | `prepareRuntime` | the harness game-file cache |
| Pack folder | `generateBlockVolume`, `sweepSeeds` | fixture pack inside this package, until I point at a real pack |
| Seed | `generateBlockVolume` | `42` |
| Seed list | `sweepSeeds` | eight sequential seeds starting at the chosen seed |
| Region | generate and sweep | small origin box: origin `X=-16, Y=-32, Z=-16`, size `32×64×32` |
| Generation depth | generate and sweep | `blocks` |

The fixture pack is a fallback so the page can open. I can point Pack folder at a real Biome Pack, change version, cache path, seed, seed list, region, and generation depth.

### Data modes and labels

Make the data mode unmistakable on every primary screen.

- **Fixture pack:** yellow **SAMPLE DATA** banner, with the word FIXTURE on the pack name. Generated volumes inherit that banner.
- **Real pack folder:** green **REAL PACK** banner and the actual folder path. Pack files are real read-only. The Block Volume is generated.
- **Minecraft version and cache path:** real read-only checks of this machine. Runtime never shows a sample JDK story as if it were this machine.
- **Generate and Sweep results:** generated.
- **Sandbox export:** optional volume-file and PNG writes go only to a sandbox output folder I choose, under an orange **SANDBOX WRITE** banner. Export stays off until I choose a path. The demo never writes the experiment store.

### Controls

Put these controls on the page, with the action each one performs:

- **Minecraft version, Cache path, Pack folder, Seed, Seed list, Region, Generation depth** set the next call’s inputs.
- **Runtime badge** shows ready, missing JDK, missing game files, or EULA needed. Clicking it opens Runtime.
- **Check runtime** calls `prepareRuntime` and refreshes the badge and Runtime tab.
- **Download game files** writes missing jars only into the local gitignored cache. EULA acceptance stays a human step; the demo names the missing acceptance.
- **Generate** calls `generateBlockVolume`. The request is accepted even if a previous volume is still finishing. The Volume Panel shows queued, then running, then finished or failed.
- **Sweep** calls `sweepSeeds` and fills one row per seed as results arrive.
- **Cancel** calls `cancelGeneration` for the current request. Finished sweep seeds stay on the list with their volumes intact.
- **A finished seed row** loads that seed’s Block Map and Volume Panel through the same inspect helpers production callers use.
- **A Block Map cell** calls `readBlock` and `surfaceHeight` and shows block id, X/Y/Z, and surface height.
- **Load volume file** calls `readVolumeFile` so I can reopen a volume the agent path or an earlier export wrote.
- **Export volume** calls `writeVolumeFile` to the sandbox folder. **Export PNG** may call `writeSurfacePng`; a PNG failure leaves the Block Volume available.
- **Reset** restores the safe defaults and clears the current session’s maps, panels, sweep rows, and event feed. Reset leaves the local game-file cache, EULA marker, and any real pack folder on disk untouched. If generation is running, Reset cancels that request first and keeps already-finished volumes until I have taken them.
- **Failure simulations** on Details, labeled **SIMULATION**, so I can prove failure behavior without damaging the real cache.

### Primary interfaces the demo must operate

Expose every public operation production customers are promised, by calling that operation:

| Operation | How I use it in the demo |
| --- | --- |
| `prepareRuntime` | Runtime tab and badge |
| `generateBlockVolume` | Generate |
| `sweepSeeds` | Seed Sweep |
| `generationEvents` | live event feed |
| `getGenerationRequest` | Volume Panel status while a request is queued or running |
| `cancelGeneration` | Cancel, and Reset while work is running |
| `readBlock` | Block Map cell inspect |
| `surfaceHeight` | Block Map cell inspect |
| `summarizeBlockVolume` | Volume Panel summary |
| `writeVolumeFile` / `readVolumeFile` | sandbox export and Load volume file |
| `writeSurfacePng` | optional sandbox PNG export |
| `releaseVolume` | after the demo has received and displayed a finished volume |

The demo calls these operations. It does not generate terrain, invent block ids, or keep a second copy of package behavior.

### Outputs, intermediate state, and explanations

On Generate, put the input on the left as the Block Map and the result on the right as the Volume Panel.

Before Generate, the Block Map is an empty grid and the Volume Panel says to generate. After acceptance, show the request id in Details and the human status on the Volume Panel: queued, running, finished, failed, or cancelled. On success, fill the Block Map with a top-down view colored by block type, and show seed, region, block counts, generation time, and height range from `summarizeBlockVolume`. Beside that summary, write one plain sentence such as: “Minecraft placed these blocks for this pack, seed, and region in this many seconds.”

On failure, name the pack folder, seed, region, failure class (permanent, transient, or setup), and the reason. An empty volume is never shown as success.

On Seed Sweep, each row shows seed id, sequence number, and queued, running, finished, or failed. A missing sequence number stays visible as a gap. Selecting a finished row switches the Block Map and Volume Panel to that seed. One failed seed leaves the other seeds running.

Hover or click a map cell and show the block id, coordinates, and surface height. That inspect result is the explanation of the colored cell.

### Event feed

Keep a live event feed visible on Generate and Seed Sweep. It shows the events another package can subscribe to:

- `sweep-progress` — request queued, started, or a sweep seed advanced
- `volume-ready` — a Block Volume finished and is held for the caller
- `volume-failed` — a request failed permanently or exhausted transient retries

Each line shows sequence number, request id, seed, and status. A gap names the missing sequence range. The feed is the external contract. Details holds the internal telemetry.

### Failure simulations

On Details, give me labeled simulations I can turn on for one run, then turn off:

- missing pack folder
- pack failed to load
- one seed in a sweep fails while the others finish
- generator process crash, so I can watch time-bounded retry and then success or a named transient-exhausted failure
- queue wait / busy, so a second Generate or Sweep stays accepted
- region too large
- event-sequence gap, so the feed shows the missing range
- background cache cleanup during generate, so I can see the request still finish and the volume stay available

Simulations stay labeled SIMULATION. Runtime readiness remains the real machine answer.

### Reset behavior

Reset returns the page to the safe defaults: fixture pack, seed `42`, eight-seed list, default origin region, generation depth `blocks`, targeted Minecraft version, harness cache path. Clear Block Map, Volume Panel, sweep list, and the current event feed. Leave downloaded game files, EULA state, and real pack folders as they are. After Reset, SAMPLE DATA is visible again until I point at a real pack.

### Secondary diagnostics

Details is the secondary screen. It shows request ids, sequence numbers, retry attempts and backoff delay, scratch world paths, generation timings, `prepareRuntime` answers, raw event payloads, and log lines. I can select a request id, copy a log path, and export the last volume to the sandbox folder. Details explains what the package did. The Block Volume remains the product.

### Customer-first behavior I will try

I will click Generate twice in a row and expect both requests accepted, the second queued, and neither dropped. I will start a sweep, cancel it, and expect finished seeds to remain. I will watch a sweep with one failed seed and expect the other seeds to finish, with pack, seed, and region named on the failed row. I will generate while cleanup is running and expect the volume to stay available until the demo has received it.

### What this demo leaves to other products

This factory floor generates and inspects Block Volumes. Fast Preview Lab draws the interactive 3D orbit view. Minecraft Lab starts the game. worldgen-files writes the Biome Pack. experiment-store saves experiments. The top-down Block Map is enough for me to see the generated land on this page.

### Click-through I will run

1. Launch `make -C packages/lib/chunk-sampler demo`. Generate opens with the safe defaults and a SAMPLE DATA banner. Runtime badge says ready, or names what is missing.
2. Confirm version, cache, seed, region, and depth. Click Generate. Volume Panel shows queued, then running. The event feed prints progress.
3. Block Map fills. I inspect a cell and see block id, coordinates, and height, plus the summary and the one-sentence explanation.
4. Change seed to `43` and Generate again. The new volume replaces the map. The previous request remains inspectable from Seed Sweep or Details if it belonged to a sweep.
5. Open Seed Sweep, keep eight seeds, and Sweep. Rows appear with sequence numbers. A failed seed names pack, seed, and region. Other seeds keep going.
6. Click a finished seed row. The map and panel switch to that seed. Cancel a running sweep. Finished seeds stay.
7. Point Pack folder at a real pack and Generate. The banner switches to REAL PACK and the map shows that pack’s blocks.
8. Open Runtime if the badge is not ready. The tab names JDK, game files, or EULA. Generation stays blocked until readiness is real.
9. Open Details to confirm timings, retries, sequence numbers, and a simulation. Export a volume file under SANDBOX WRITE, then Load volume file and see the same blocks.
10. Click Reset. Safe defaults and SAMPLE DATA return. The cache and real packs on disk stay as they were.

After that tour I should know whether this machine can generate, which blocks a pack and seed produce in the chosen region, that a sweep keeps every seed visible, and that the same Block Volume is available as a file without the page.

### Acceptance

This request is met when I can launch the package-local demo, operate every public operation above with representative inputs, see outputs, intermediate state, failures, and explanations, and do that work with Fast Preview Lab and Minecraft Lab closed.

## 3. Producer response

This section is written from `packages/lib/chunk-sampler`. Phase 05 pins the Isolation Demo contract. Implementation waits until Phase 06. The initial spec stays `Spec Status: unresolved`.

The customer request is the factory-floor job this package will build: a package-local page that operates every public operation, plus the same operations on a no-browser agent path. Fast Preview Lab and Minecraft Lab stay closed.

### Accepted requests

**Launch, runtime, and independence.** Accepted.

- Human path: `make -C packages/lib/chunk-sampler demo`.
- Runtime: local web page from `packages/lib/chunk-sampler/isolation-demo/`, desktop browser, about 1280×800 or wider, landscape.
- First implementation URL: `http://127.0.0.1:8765/` unless that port is taken. The launch command prints the URL.
- The demo calls the same public library operations production customers call. It does not generate terrain itself, invent block ids, or keep a second copy of package behavior.
- Generation uses Minecraft’s own generator and opens no client window.
- Agent path accepted as requested:

```sh
make -C packages/lib/chunk-sampler demo-agent ARGS="prepare --version <ver> --cache <path>"
make -C packages/lib/chunk-sampler demo-agent ARGS="generate --pack <folder> --seed 42 --region default --out <volume-file>"
make -C packages/lib/chunk-sampler demo-agent ARGS="sweep --pack <folder> --seeds 42,43,44 --region default --out <folder>"
```

Those commands print readiness, request ids, volume summaries, seed sequence numbers, and failure reasons, and they write volume files. `--region default` expands to origin `X=-16, Y=-32, Z=-16`, size `32×64×32`. Seeds on the agent path are decimal strings so 64-bit values survive.

**Screens.** Accepted. Generate is the default tab. Seed Sweep, Runtime, and Details follow the requested questions. Request ids stay on Details and on the event feed. The primary story is pack, seed, region, blocks, and named failures.

**Focus inputs and safe defaults.** Accepted exactly as requested: current targeted Minecraft release, harness game-file cache, fixture pack, seed `42`, eight sequential seeds, default origin box, generation depth `blocks`. The fixture pack lives at `packages/lib/chunk-sampler/fixtures/packs/sample-hills/` and is labeled SAMPLE DATA until Pack folder points at a real pack.

**Data modes.** Accepted. Yellow SAMPLE DATA with FIXTURE on the pack name; green REAL PACK with the actual folder path; Runtime is a real read-only check of this machine; Generate and Sweep results are generated; sandbox volume and PNG export write only to a chosen folder under orange SANDBOX WRITE. Export stays off until a path is chosen. The demo never writes the experiment store.

**Controls.** Accepted: focus inputs, Runtime badge, Check runtime, Download game files into the gitignored cache only, Generate, Sweep, Cancel, finished seed row, Block Map cell inspect, Load volume file, Export volume, Export PNG, Reset, and labeled SIMULATION failure controls on Details. EULA acceptance stays a human step. The demo names the missing acceptance.

**Public operations the demo calls.** Accepted. The demo operates `prepareRuntime`, `getRuntimeStatus`, `generateBlockVolume`, `sweepSeeds`, `generationEvents`, `getGenerationRequest`, `getGenerationSnapshot`, `cancelGeneration`, `readBlock`, `surfaceHeight`, `summarizeBlockVolume`, `getBlockGrid`, `writeVolumeFile`, `readVolumeFile`, `writeSurfacePng`, and `releaseVolume`. Block Map drawing uses `getBlockGrid` so the page does not call `readBlock` once per cell. Cell hover still uses `readBlock` and `surfaceHeight`.

**Outputs, intermediate state, and explanations.** Accepted. Generate shows Block Map on the left and Volume Panel on the right. After acceptance the Volume Panel shows queued, running, finished, failed, or cancelled. Success fills a top-down Block Map colored by block type and shows seed, region, block counts, generation time, and height range, plus the one-sentence explanation. Failure names pack folder, seed, region, failure class, and reason. An empty volume is never shown as success. Sweep rows show seed id, sequence number, and status. A missing sequence stays visible as a gap. One failed seed leaves the others running.

**Event feed.** Accepted on Generate and Seed Sweep. Events are `sweep-progress`, `volume-ready`, and `volume-failed`, each with sequence number, request id, seed, and status. A gap names the missing sequence range. Details holds internal telemetry.

**Failure simulations.** Accepted, labeled SIMULATION, for one run, then off: missing pack folder, pack failed to load, one seed fails while others finish, generator process crash with time-bounded retry, queue wait / busy, region too large, event-sequence gap, and background cache cleanup during generate. Runtime readiness remains the real machine answer. Simulations do not delete the real cache, rewrite a real pack, or change EULA state.

**Reset.** Accepted. Reset restores the safe defaults, clears maps, panels, sweep rows, and the current event feed, and leaves downloaded game files, EULA state, and real pack folders untouched. If generation is running, Reset cancels that request first and keeps already-finished volumes until the demo has received them. After Reset, SAMPLE DATA is visible again.

**Customer-first checks.** Accepted. Two Generate clicks in a row are both accepted; the second queues; neither is dropped. Cancel during a sweep leaves finished seeds. A failed seed names pack, seed, and region while other seeds finish. Generate during cache cleanup still finishes, and the volume stays available until the demo has received it.

**What the demo leaves to other products.** Accepted. Fast Preview Lab draws the 3D orbit view. Minecraft Lab starts the game. worldgen-files writes the Biome Pack. experiment-store saves experiments. The top-down Block Map is the factory-floor view of generated land.

### Rejected requests

- Embedding Fast Preview Lab’s orbit, zoom, Slice Y, or seed filmstrip. Those belong to the app.
- Writing or explaining a Biome Pack from this demo. The demo may show pack preflight results; authoring stays with worldgen-files.
- Saving experiments or opening Minecraft.
- Treating a sample JDK story as this machine’s Runtime answer.
- A second generation implementation inside the demo page.

### Tradeoffs

- The Block Map is top-down colored blocks. That is enough to operate generation alone. Interactive 3D stays in Fast Preview Lab.
- `writeSurfacePng` is a cheap top-down companion for the agent path and sandbox export. It is not the Fast Preview 3D export.
- Failure simulations are demo controls over the real library, not a second generator. A simulation that cannot be injected safely is refused with a named reason rather than damaging the local cache.
- Reset clears the demo session. It does not call `releaseVolume` on a finished volume the operator has not yet displayed or exported; those volumes stay held until receipt.

### Open questions

- The exact targeted Minecraft release string and matching JDK version are pinned in Phase 06 from the current Java Edition release line. The demo Runtime tab shows whatever that pin is.
- Fixture pack files must satisfy the generation layout worldgen-files publishes. If that Phase 05 response names a different `pack_format`, Phase 06 updates the fixture to match. The SAMPLE DATA contract stays.
- Queue wait `busy` needs a documented caller time limit in Phase 06. Default wait is 30 seconds when the demo names none.

The click-through tour and acceptance criteria in section 2 are the Phase 06 demo validation for this customer.

### Phase 06 implementation pin

Spec `01-` publishes Runtime readiness, the shared cache, fixture pack `fixtures/packs/sample-hills/`, and fixture volume `fixtures/volumes/fixture-default.chunkvol`. Spec `02-` publishes `generateBlockVolume` through Minecraft’s generator with no client window. Spec `03-` publishes `sweepSeeds`, the shared queue, hold/`releaseVolume`, cancel, snapshots, and `generationEvents`. Targeted release is Minecraft `26.4.1` with JDK 25. Spec `04-` publishes the Isolation Demo page at `make -C packages/lib/chunk-sampler demo` and the no-browser `demo-agent` commands. Spec `05-` proves the customer-first soak and records that this package does not start a Minecraft client or enter spectator. After that soak, `demo-agent generate` still writes a `.chunkvol` and prints a summary.
