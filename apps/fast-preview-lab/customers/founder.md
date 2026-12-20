# Customer: founder

Standing human customer for `apps/fast-preview-lab`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab understands the founder as the first user of this repository: a person sitting at a development machine who wants a short workbench loop, with Minecraft remaining the truth check in the other app.

The founder wants to:

- open a real vanilla biome, such as plains or windswept hills, and learn the whole place: hills, colors, textures, 3D block geometry, weather, features, and the generation that makes the land;
- describe a new biome in ordinary language, including the land itself, for example “hills a bit steeper and closer than vanilla hills, grass on top”;
- see a best-guess Biome Pack, then see the generated blocks quickly without waiting for the Minecraft client;
- try many seeds and see how the same idea looks in different places;
- save the Experiment so the same pack and seed can be reopened later;
- when a seed looks right, hand that Experiment to Minecraft Lab and fly through it in spectator.

The expected first screen is Vanilla Biomes, with real biome names. The ordinary actions are open a biome, type an idea, generate, preview, sweep seeds, save, and open in Minecraft Lab.

This app assumes the founder has, or can install, a matching JDK and local Minecraft game files. Missing JDK, missing jars, or an unaccepted EULA are setup problems the Setup screen names. Game files stay on the machine and out of git.

The founder also expects an AI helper to run the same loop: propose a pack, generate, inspect a Block Volume or PNG, and retry. A guess that fails the check stays on New Idea for the founder to edit. The helper does not silently replace a saved pack.

What this app will provide to that customer:

- the six screens named in the product spec;
- colored-block Fast Preview drawn in this app;
- durable saves only through `experiment-store`;
- a PNG export so the result can be inspected without the 3D canvas;
- an Experiment-id handoff to Minecraft Lab.

What this app will not ask the founder to do: serialize Generate clicks, retry a save “once and move on,” or launch Minecraft from this workbench.

## 2. Customer request

TODO: Phase 04 fills this section if a relationship agent is assigned. Apps have no Isolation Demo customer.

## 3. Producer response

This section is written from the perspective of `apps/fast-preview-lab`. It is the planned contract for the first useful version. Phase 06 still has to build and validate that version. The initial spec stays `Spec Status: unresolved` until then.

### How this response was written

Phase 04 assigned no founder-request agent. Section 2 of this document is still the Phase 03 placeholder. Apps have no Isolation Demo customer, and the founder is this app’s standing human customer rather than a package-to-package relationship.

Until the founder writes a separate request, this app treats the following as the customer request:

- `docs/FOUNDER-vision.md`
- selected Alternative B in `docs/SLICE-UP-plan.md`
- section 1 of this document
- this app’s Phase 03 product spec

Section 2 stays unchanged. If the founder later writes a different request into that section, this producer response is revised before Phase 06 implements a conflicting screen.

The same person working through an AI helper is the same customer on a second path. The helper uses the same operations, the same focus inputs, and the same named failures as the screens.

### Accepted requests

This app accepts the founder’s first-version loop: learn a vanilla biome as a whole place, invent a nearby biome in ordinary language, see generated blocks quickly, try many seeds, save the Experiment, and hand that Experiment to Minecraft Lab for the truth check.

| Founder need | How Fast Preview Lab will meet it |
| --- | --- |
| Open on real vanilla biomes | First screen is **Vanilla Biomes**. It lists real biome names from the local vanilla cache or a chosen pack folder. Missing cache is named on screen and points at **Setup**. A fixture list is shown only as labeled sample data when the real cache is missing. |
| Learn one biome as a whole place | Opening `minecraft:plains` or `minecraft:windswept_hills` fills the Vanilla Biome Card with hills, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and generation. File chips open that file’s role and excerpt through `readPackFile`. |
| Describe a new biome in ordinary language | **New Idea** takes a Biome Idea such as “hills a bit steeper and closer than vanilla hills, grass on top,” an optional base biome, and an optional destination biome name. `writeBiomePack` or `proposeBiomePack` writes a working pack folder and shows guess notes plus uninterpreted phrases. |
| See a best-guess pack and stop when the guess cannot be checked | After every write, this app calls `explainBiomePack`. An unloadable pack stays on New Idea with every missing id named. Uninterpreted wording stays visible. Generate-and-preview is the land check. The founder still judges whether the hills look like the idea. |
| See generated blocks without the Minecraft client | **Preview** asks `chunk-sampler` for a Block Volume and draws colored 3D blocks. The founder can orbit, zoom, switch Surface only / Full box, Slice Y, and click a block for id, coordinates, and display color. |
| Try many seeds | **Seed Sweep** runs `sweepSeeds`, keeps every seed row with a sequence number, and shows queued, running, finished, failed, cancelled, or missing. A missing seed stays a visible gap. Clicking a finished seed redraws Preview. |
| Save and reopen the Experiment | Save asks `experiment-store` to keep the idea, pack snapshot, seeds, volumes, failures, and notes. The Experiment id appears only after the store has kept the record. Experiments lists saved ideas from the store. Reopen loads the store snapshot path; Preview draws the stored volume without regenerating. Kill the app and reopen; the Experiment is still there. |
| Hand a promising seed to Minecraft | **Open in Minecraft Lab** checks that the Experiment id is durable, then opens Minecraft Lab with that id and optional seed. Minecraft Lab reads the same store. A missing id is named. Minecraft Lab does not receive a working-folder pack in place of the saved snapshot. |
| Use the same loop as an AI helper, with no browser | An agent can set the same focus inputs, call the same operations, and inspect the Vanilla Biome Card, pack files, Block Volume, seed-sweep records, Experiment record, and a PNG. Planning agent command: `make -C apps/fast-preview-lab agent`. |
| Keep setup problems visible | **Setup / diagnostics** names missing JDK, missing game files, or EULA needed. Game files stay in a local gitignored cache. |
| Click again while work is already running | This app queues Generate, Sweep, and Save. The founder is never told to wait until another screen finishes. |

Default inputs when the founder names nothing else:

- Minecraft version: the targeted current Java Edition release recorded by the local vanilla cache
- Pack folder on Vanilla Biomes: the local vanilla cache, read-only
- Suggested first biome: windswept hills, shown as a suggestion rather than a silent default
- Working pack folder on New Idea: a local sandbox path; Save is the step that copies the pack into the store
- Preview seed `42`, generation depth `blocks`, origin box size 32×64×32 at X=-16, Y=-32, Z=-16
- Seed Sweep: eight sequential seeds starting at the current Preview seed
- Store path: the same gitignored local experiment store Minecraft Lab will read

Seeds are passed and shown as decimal strings so 64-bit Minecraft seeds survive a JavaScript process.

### What the founder will see on each screen

1. **Vanilla Biomes.** Real read-only list and whole-place card. Search filters names and labels on this app. Question answered: what does this vanilla biome actually contain as a whole place?
2. **New Idea.** Idea text, guessed files, guess notes, explain-this-file roles, and a not-yet-saved label until Save keeps the Experiment. Question answered: if I describe this biome in ordinary language, what pack files would create it, and did the check pass?
3. **Preview.** Generated colored blocks for one pack and seed, with volume summary, inspector, Export PNG, Save volume, and Open in Minecraft Lab. Question answered: what blocks does this pack actually generate for this seed?
4. **Seed Sweep.** Filmstrip or grid, current seed’s 3D view, and a seed table. Question answered: how does this same idea look on these other seeds?
5. **Experiments.** Real store list, reopen into the working screens, notes, seed table, and session-history pointers Minecraft Lab may have written. Question answered: which ideas have I actually saved, and can I reopen this one?
6. **Setup / diagnostics.** JDK, game files, EULA, cache path, store path, logs, timings, event feed. This screen stays secondary.

Sample versus real data stays unmistakable. Vanilla and Experiment screens use real local data. Generated screens name pack folder and seed. Any fixture pack or fixture volume carries a SAMPLE banner.

### Save, reopen, and Minecraft Lab handoff

The durable loop this app will run:

1. After a completed working pack, Save experiment calls `saveExperiment`. Generation is not required first. A later generate failure leaves the Experiment saved.
2. When a sweep starts on an already saved Experiment, `declareSeeds` records the requested seed list so seeds that have not arrived stay missing. A sweep on an unsaved working pack still keeps every seed row visible in this app; after Save, the same list is declared and finished or failed seeds are stored.
3. When a seed finishes and an Experiment id exists, this app writes a volume file, then `saveBlockVolume`. The store copies the bytes.
4. When a seed fails and an Experiment id exists, `saveSeedFailure` names pack, seed, and region. Other seeds keep saving.
5. Notes such as “seed 42 looks closest” go through `updateNotes`. Notes do not rewrite the idea or the pack snapshot.
6. Reopen loads the store snapshot path, saved pack files, notes, and seed table. Preview reopen draws the saved volume and regenerates only when the founder clicks Generate again.
7. A changed idea or a rewritten working pack after save becomes a new Experiment with a new idempotency key. The previous snapshot stays.

Open in Minecraft Lab:

- Requires a saved Experiment id.
- Calls `getExperiment` to confirm the id is durable.
- Passes `experimentId` and optional `seed` to Minecraft Lab. The id is the contract. Query string or CLI argument is an implementation detail.
- Leaves pack files, idea text, and volume bytes in the store. Minecraft Lab reads them there.
- If Minecraft Lab cannot be started, names that failure and keeps the pack and seed on this app’s screen.

This app writes no session-history pointers. It reads those pointers on `getExperiment` after Minecraft Lab has recorded a session.

### Agent path and PNG

The founder vision asks for an AI helper that can try a guess, generate it, and look at the result. This app exposes:

- the same callable operations the screens use
- a planning agent command `make -C apps/fast-preview-lab agent` that prints cards, pack files, volume summaries, seed tables, Experiment records, PNG paths, and named failures
- `exportPreviewPng` for the current volume and for a seed-sweep grid

The interactive 3D view is the human companion. The Block Volume, Experiment record, and PNG are the browser-free companions. A PNG write failure names the path and leaves the Block Volume available.

`proposeBiomePack` is app-owned. First version: take the typed idea, optionally let a helper reword it, call `writeBiomePack`, then `explainBiomePack`, then generate-and-preview. `worldgen-files` owns the file write and the phrase-to-pack guess. This app owns the check-and-stop loop. An external model is optional in the first version. Rule-based pack writing plus explain plus generate is enough to start.

### Rejected or deferred requests

These stay outside the first useful version of this workplace:

| Request | Producer decision |
| --- | --- |
| Start the Minecraft client or enter spectator from this app | Deferred to `apps/minecraft-lab`. This app hands an Experiment id. |
| Real Minecraft block textures | Later Texture Preview work. First Preview draws colored blocks. Textures remain part of the biome. |
| Underground fly-through, caves, and overhangs as the main view | Later Underground View. First Preview is Surface only / Full box / Slice Y on the generated box. |
| Distant Horizons-style far terrain | Later Far Terrain Lab. |
| A reusable 3D preview package | Drawing stays inside this app until colored-block preview is real. |
| An Isolation Demo for this app | Apps are already runnable. Package Isolation Demos remain the factory floor for files, generation, sessions, and the store. |
| iPhone, iOS, or portrait-phone layout | First version is a desktop browser, landscape, about 1280×800 or larger, usable down to 1024 px wide. |
| Committing or redistributing Minecraft jars, assets, or vanilla dumps | Game files stay on the machine, downloaded locally when needed. |
| A second long-term experiment list inside this app | The store is the authority. Working copies may exist in the process. After a crash, reopen from the store. |
| Automatic silent replacement of a saved pack by the AI helper | Rejected. A failed or unmatched guess stays on New Idea. |
| Telling the founder to serialize Generate, Sweep, or Save clicks | Rejected. This app owns its queues. |
| “Retry once then move on” for a save or generate | Rejected. Transient failures retry with backoff bounded by time. Permanent failures name what failed. |
| Mixing fixture Experiments into the real Experiments list | Rejected. A sample store, if used for tests, is a separate labeled path. |
| Bedrock, Paper, a general modding SDK, or phone launch | Out of this slice. |

### Tradeoffs

- **Colored blocks first.** Speed is the goal. Geometry is readable as colored blocks. Real textures wait until this loop works.
- **Two apps.** Fast Preview Lab stays window-light. Minecraft Lab remains the truth check. The cost is a handoff by Experiment id.
- **Drawing stays in this app.** Only this workplace needs the interactive viewer in this slice. A later split can extract preview after the first version is real.
- **The founder still judges the land.** This app can say the pack loaded, generation finished, and a PNG was written. It cannot yet automatically prove that “steeper hills” looks right. Uninterpreted phrases, unloadable packs, and generate failures stop on New Idea. Visual match stays a human or helper look at the blocks or PNG.
- **Rule-based pack guess first.** `worldgen-files` already plans a first guess from hill, spacing, and grass phrases. An optional helper may reword the idea. The file write and the stop rules stay the same.
- **Save is explicit.** Generate and preview can run on an unsaved working pack. The Experiment id appears only after the store keeps the snapshot. That keeps Minecraft Lab from opening a draft folder.
- **Working copies are process-local.** Camera pose, unsaved idea text, and an unsaved PNG may vanish on crash. Saved Experiments, pack snapshots, and volume records do not.
- **Package contracts may still tighten.** Phase 05 package responses run in parallel with this app. This app will import the package surfaces those producers confirm. Fallbacks are named under open questions.

### Durability the founder can rely on

- A generate, sweep, or save is accepted and finished or failed with a named reason. Preview drawing, PNG export, list refresh, and thumbnail work yield to that founder work.
- Seed Sweep results keep seed ids and sequence numbers. A missing seed stays visible.
- Transient save and generate failures retry with backoff bounded by time. After the time budget, the last named reason stays on screen, and the previous saved Experiment stays.
- Permanent failure names the Experiment, pack, seed, region, and path when those exist.
- The UI shows saved only after `experiment-store` keeps the record.
- A second Generate queues. A save during a sweep stays queued until kept.
- Cancel on Seed Sweep stops remaining queued seeds, keeps finished seeds, and labels cancelled seeds as cancelled.
- Preview keeps showing the current volume until the replacement volume is ready.
- The AI helper never silently replaces a saved pack.

### Open questions

These do not block writing this producer contract. They do need a confirmed answer before or during Phase 06:

1. **Founder-written request.** Section 2 is still a placeholder. This response used the founder vision and section 1. A later founder request should be reconciled here if it changes a screen or a durability rule.
2. **Package producer responses.** `worldgen-files`, `chunk-sampler`, and `experiment-store` still had Phase 05 TODO responses when this app wrote its founder contract. This app’s Phase 04 requests already asked those packages to confirm bulk block-grid access, 64-bit-safe seeds, `packContentHash`, reopenable `packSnapshotPath`, immutable snapshots, and queued overlapping writes. If a package refuses one of those points, Phase 06 of this app uses the fallback named in the spec and keeps the founder-facing screen honest.
3. **Targeted Minecraft version string.** The first useful version targets the current Java Edition release line. The exact version id is the id the local vanilla cache and game-file cache record.
4. **Minecraft Lab launch shape.** The contract is the Experiment id plus optional seed. The exact local URL or CLI argument is an implementation detail of the two apps.
5. **Optional helper model.** First version can run without an external model. If a later helper is configured, it may reword the idea; it still cannot replace a saved pack.

### What this app will not ask the founder to do

- Serialize Generate, Sweep, or Save clicks.
- Retry a save once and then move on.
- Launch Minecraft from this workbench.
- Commit game files.
- Hunt for jars in git.
- Guess which Experiment failed to load. A missing id is named.
- Treat an unsaved guess as saved.

Phase 06 implements this contract. Spec `01-app-shell-vanilla-biomes-setup.md` built the app shell, Vanilla Biomes first screen, and Setup / diagnostics. Spec `02-new-idea-write-explain-save.md` built New Idea write, explain, propose, and durable save. Spec `03-preview-generate-3d-png.md` built Preview generate, colored 3D blocks, block inspect, PNG export, single-seed volume save, and the `proposeBiomePack` generate-and-preview land check. Spec `04-seed-sweep.md` built Seed Sweep: eight sequential seeds by default, every seed row with a sequence number, cancel, declare/save of finished and failed seeds, and seed-sweep PNG export. Spec `05-experiments-reopen-agent-path.md` built Experiments: the real store list, open record, reopen into New Idea / Preview / Seed Sweep from the store snapshot, notes update, watch events with sequence numbers, and the browser-free agent path `make -C apps/fast-preview-lab agent`. Reopen draws the stored volume without regenerating. A labeled sample store stays separate from the founder list. A generate failure stays on New Idea. Fixture volumes carry a SAMPLE banner. Spec `06-minecraft-lab-handoff.md` built Open in Minecraft Lab on Preview, Seed Sweep, and Experiments. `handOffToMinecraftLab` requires a saved Experiment id, confirms it with `getExperiment`, and opens Minecraft Lab with that id and optional seed. An unsaved working pack is refused. A missing id is named. This app does not start the Minecraft client and does not copy pack files into Minecraft Lab.
