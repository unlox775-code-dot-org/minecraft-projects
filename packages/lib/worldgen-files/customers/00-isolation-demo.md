# Customer: isolation demo

Standing human customer for `packages/lib/worldgen-files`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

I am the standing founder/developer customer for `packages/lib/worldgen-files`. I want to operate this package alone, on a development machine, without launching Fast Preview Lab, Minecraft Lab, or any other production app. The Isolation Demo is the package factory floor: one package-local runnable UI that proves the public interfaces work with real inputs, visible outputs, intermediate state, failures, and explanations. It is not another product, team, or app.

The Phase 03 producer-understanding section, package README, and initial spec are still stubs. This request is written against the selected Alternative B slice-up, the founder vision, the stub interfaces, and the harness Isolation Demo standard.

### Who I am and how I operate the package

I sit at a development machine and want a short loop: pick a real biome, read the whole place, inspect the files that make it, write a Biome Pack from an ordinary-language idea, and explain what each written file contributes. Minecraft remains the later truth check. This demo is the fast way to judge whether `worldgen-files` itself is working.

I import and run the package as a local library. The demo UI is a thin operator surface around that library. It must call the same public interfaces promised to production customers: `listVanillaBiomes`, `readVanillaBiome`, `writeBiomePack`, and `explainBiomePack`. It must not reimplement biome reading, pack writing, or pack explaining. It must not require Fast Preview Lab, Minecraft Lab, `chunk-sampler`, `minecraft-session`, or `experiment-store`.

Pack files and Vanilla Biome Cards must remain inspectable without a browser. No PNG is required. The demo page is for a human; an agent must still be able to call the same operations with the same focus inputs and read the same outputs.

### Launch, runtime, and safe defaults

- **Launch command:** `make -C packages/lib/worldgen-files demo`
- **Runtime:** package-local local web server, opened in a desktop browser. This is a runnable target inside `packages/lib/worldgen-files`, not a separate app workspace.
- **Viewport:** desktop laptop, usable at about 1280px wide and still operable on a narrower laptop window. Landscape/desktop layout. No phone-first product UI.
- **Safe default data mode:** real vanilla-cache reads, read-only. Writes go to a labeled sandbox folder unless I explicitly point Pack folder at a writable custom pack.
- **Fallback defaults, all overridable:**
  - Minecraft version: the current targeted Java Edition release
  - Pack folder for reads: the local vanilla data cache
  - Pack folder for writes: the demo sandbox folder
  - Biome name: empty until I pick or type one; `minecraft:windswept_hills` is only a suggested first pick
  - Biome Idea: empty until I type one
  - Base biome: none, or the biome currently on the card
- The vanilla cache and sandbox folder are fallbacks. I must be able to point Pack folder at another extracted vanilla tree or at a real custom pack, change Minecraft version, and choose any biome name in that pack.

The demo must never commit or redistribute Minecraft jars, assets, or extracted vanilla dumps. Fixture mode may use a small synthetic pack that is not a vanilla dump. Real vanilla reading requires the local cache that the machine already downloaded.

### Screens and layout

Keep this proportional: one main workbench page plus one secondary diagnostics disclosure. Do not build a second explorer product.

**Main workbench page**

Across the top, a **Focus Bar**: Minecraft version, Pack folder, Biome name, data-mode badge, and a Reset control.

On the left, **Vanilla Biomes**: a searchable list of real biome names and short labels from the current Pack folder and Minecraft version.

In the center, the **Biome Card**. Until a biome is chosen, it says to pick a biome or type an idea. After a read, it shows the whole place in plain language: hills and valleys, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, and the generation that produces the land. Under the card, a **Files** strip. Each chip is one contributing file. Clicking a chip opens a side panel with that file’s role, a short excerpt, and the part of the biome it contributes.

On the right, the **Idea Bench**: a text box labeled “Describe the biome,” an optional Base biome picker, Write pack, Explain pack, and Clear. Below that, **Pack Result**, which starts empty.

A thin status line at the bottom shows the active Minecraft version, pack folder, biome name, current data mode, and the in-flight operation.

A live **event feed** sits under the status line or in a collapsible strip on the same page. It shows only events a caller can rely on.

**Secondary diagnostics**

A clearly secondary Diagnostics disclosure or tab. It holds timings, file paths, hashes or sizes of written files, raw card JSON, raw pack-write and explain results, last error objects, and the demo’s internal log. It must not replace the Biome Card or Pack Result as the main output.

### Controls and what each primary interface does

Every control maps to a public package call. The page must show the input, the in-flight state, the output, and the explanation of that output.

| Control | Public call | Representative input | What I should see |
| --- | --- | --- | --- |
| Change Minecraft version or Pack folder, or open the page | `listVanillaBiomes` | current version + pack folder | biome names and short labels, or a named read failure |
| Search | demo filter over the last list result | `"hill"` | the list narrowed; the package is not asked to search |
| Click a biome row, or type a biome name | `readVanillaBiome` | version + biome name + pack folder | Vanilla Biome Card for the whole biome, plus the Files strip |
| Click a file chip | demo inspection of the last card / explain result | the chosen contributing file | side panel role, excerpt, and highlighted card section |
| Write pack | `writeBiomePack` | version + biome name + destination folder + Biome Idea + optional base biome | written pack files, guess notes, and destination path |
| Explain pack | `explainBiomePack` | version + biome name + pack folder of the written or chosen pack | each file labeled hills, colors, placement, surface, features, or geometry |
| Clear | demo reset of the Idea Bench | none | Idea Bench and Pack Result empty; the vanilla card stays |
| Reset | demo restore of safe defaults | none | version, vanilla cache, sandbox, empty biome selection, empty idea, empty Pack Result |

**What the workbench must show for each call**

- **Inputs:** the exact focus values sent to the package, including fallback versus user-chosen paths.
- **Intermediate state:** list loading, card loading, write in progress, explain in progress, selected file chip, current idea text, current base biome, and destination folder.
- **Outputs:** biome list, Vanilla Biome Card, written pack files, guess notes, and explain labels.
- **Explanations:** plain-language guess notes after a write; file-role labels after explain; why a file chip belongs to hills, colors, surface, features, or geometry.
- **Failures:** the named reason, the inputs that failed, and whether the failure is permanent or transient.

### Fixture, generated, and real modes

Label the active mode on the Focus Bar. Never leave it unclear whether the page is showing synthetic files, a generated pack, or the real local cache.

- **Real read-only (safe default for reads):** list and read from the local vanilla cache or another extracted vanilla tree. Writes to that cache are refused.
- **Real write (explicit):** I point Pack folder at a writable custom pack. The badge must say real write. The destination path stays visible before and after Write pack.
- **Generated:** after Write pack, Pack Result is the generated Biome Pack. Explain pack then reads that generated folder.
- **Fixture:** a small synthetic pack shipped with the demo for list/read/explain when I want a repeatable tour without the vanilla cache. It must be labeled fixture. It must not be a redistributed vanilla dump. Fixture mode is a fallback for a missing cache, not the default when the real cache is present.
- **Sandbox write (safe default for writes):** Write pack targets a labeled sandbox folder. Sandbox files are demo artifacts, not durable production data.

I must be able to switch modes without restarting the production apps. Changing Pack folder or mode reloads the current subject through the public list and read calls.

### Click-through tour the demo must support

1. The page opens on the fallback Minecraft version and vanilla cache, real read-only. The biome list fills. The Biome Card and Pack Result are empty.
2. I type `hill` in Search. The list narrows. I click windswept hills, or type that biome name. `readVanillaBiome` fills the Biome Card with the whole place and fills the Files strip.
3. I click the density-function chip. The side panel says this file contributes the 3D block geometry of the hills, and the hills section of the card highlights.
4. I click the material-rule chip. The side panel explains the surface blocks, and the surface section highlights.
5. I type `hills a bit steeper and closer than vanilla hills, grass on top.` Base biome stays windswept hills. Destination is the sandbox unless I chose a real writable pack.
6. Write pack calls `writeBiomePack`. Pack Result fills with the biome file, placement, noise, density, material rules, and features. Guess notes sit above the file list and say how the idea became those files.
7. I click one written file. The side panel shows that file’s contents and the part of the new biome it is meant to create.
8. Explain pack calls `explainBiomePack`. Each written file gets a role label. If a referenced feature is missing, Pack Result names that id and the write stays marked failed.
9. Clear empties the Idea Bench and Pack Result. The windswept hills card stays so I can still compare the vanilla biome with the invented pack by pointing Pack folder at the sandbox and calling Explain pack.
10. Reset returns the page to safe defaults without deleting the local vanilla cache.

This tour is the package capability demo: list biomes, read one as a whole place, inspect the files that make it, write a pack from an idea, and explain what each written file contributes.

### Reset behavior

- **Clear** empties the Idea Bench and Pack Result only.
- **Reset** restores fallback version, vanilla-cache reads, sandbox writes, empty biome selection, empty idea, empty Pack Result, empty event feed, and empty diagnostics for this demo session.
- Reset must not delete or rewrite the local vanilla cache.
- Reset may wipe the labeled sandbox after confirming that the destination is the sandbox, not a real custom pack.
- A failed write or explain must leave the last successful card and the last named failure visible until I clear or reset.

### Failure simulations

Provide labeled failure simulations that do not damage the real vanilla cache. Each simulation should drive the same public call a real failure would take, and the page should show the same named error a production customer would receive.

Required simulations:

- Missing local vanilla cache or unreadable Pack folder: `listVanillaBiomes` and `readVanillaBiome` fail with the path named.
- Unknown biome name: `readVanillaBiome` fails with the biome name and pack folder named.
- Empty Biome Idea: `writeBiomePack` refuses and names the missing idea.
- Write to a read-only vanilla cache: `writeBiomePack` refuses and keeps the cache unchanged.
- Unwritable destination folder: `writeBiomePack` fails with the destination named and reports whether any file was written.
- Missing referenced feature or other required file: write or explain fails with that id or path named; the pack is not reported as successful.
- Malformed pack JSON in the chosen folder: read or explain fails with the file named.
- Transient filesystem error, if the package distinguishes transient from permanent: the demo shows retrying with time-bounded backoff, then the eventual success or the permanent report.

A failed operation must stay visible. The demo must not drop the error, invent a biome card, or mark a partial pack as written.

### Event feed

The event feed shows what another package or caller can rely on. It is not the debug log.

Show at least:

- `biome-list-ready` with Minecraft version, pack folder, and biome count
- `biome-read-ready` with version, pack folder, and biome name
- `pack-written` with destination folder, biome name, and written file count
- `pack-explained` with pack folder, biome name, and explained file count
- `operation-failed` with operation name, inputs, permanent or transient class, and the named reason

If the production package does not yet publish these as a subscription API, the demo may display the same facts from the public call results, labeled as call results. It must not invent a richer private event stream that production customers cannot observe.

### Secondary diagnostics

Diagnostics stay behind the secondary disclosure. Include:

- exact paths used for vanilla cache, sandbox, and Pack folder
- call start and finish times
- sizes or hashes of written files
- raw Vanilla Biome Card payload
- raw `writeBiomePack` and `explainBiomePack` results
- last error object with permanent versus transient class
- demo log lines for list, read, write, explain, reset, and failure simulation

Hashes, timings, and raw JSON are for me when a card or pack looks wrong. The ordinary job remains the Biome Card, Files strip, guess notes, and Pack Result.

### Failure, durability, and customer-first rules I need the demo to prove

- A list, read, write, or explain request is accepted and finished or failed with a named reason.
- Background work inside the package, if any, must not reject my demo request or discard a written pack.
- Writes go only to the destination I chose or to the labeled sandbox. A write is kept, or the failure names the folder and the file.
- Permanent failure names the Minecraft version, pack folder, biome name, and missing or invalid file. Transient failure stays visible while the package retries with backoff bounded by time.
- Vanilla cache reads stay read-only unless I explicitly leave that mode.
- The demo owns its own page state. I should not have to serialize clicks or “retry once” by hand.

### What this request does not ask for

- Generating Block Volumes, drawing 3D blocks, launching Minecraft, or saving Experiments
- A second biome-explorer product inside this package
- Textures, underground fly-through, or Distant Horizons-scale views
- Redistributing Minecraft game files as fixtures
- Demo-only package behavior that production customers cannot call

If the demo can complete the click-through tour, survive the failure simulations, reset to safe defaults, and do all of that through the same public interfaces the production customers will call, I can operate `worldgen-files` by itself and trust it as the factory floor for this package.

## 3. Producer response

Placeholder. Phase 05 fills this section.
