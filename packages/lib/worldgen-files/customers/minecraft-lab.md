# Customer: minecraft-lab

Placeholder customer document. `minecraft-lab` consumes `packages/lib/worldgen-files`.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

Written by `apps/minecraft-lab` in response to the producer top third.

The producer top third is still the Phase 02 placeholder (`Placeholder. Phase 03 fills this section.`). Minecraft Lab therefore cannot answer a filled producer understanding. This request states Minecraft Lab's actual needs so the later producer response can reconcile against them. The consumer spec is also still the Phase 02 stub, so the concrete plan below is taken from that stub, `apps/minecraft-lab/README.md`, the selected Alternative B slice-up, and the founder vision.

### Who this customer is

Minecraft Lab is the founder-facing runtime workplace. The founder opens it to start a local Minecraft client or dedicated server with a chosen pack and seed, then enter spectator and fly. The first useful loop is: invent and preview a biome in Fast Preview Lab, then open that same pack in Minecraft Lab and fly through it.

Minecraft Lab:

- owns the Start Session, Session Status, and Runtime Setup screens;
- consumes `packages/lib/minecraft-session` for launch, spectator, stop, and session events;
- consumes `packages/datastore/experiment-store` for saved experiments and pack snapshots;
- consumes pack folders that `worldgen-files` reads, explains, and previously helped write;
- does **not** author Biome Ideas and does **not** embed Fast Preview's 3D canvas.

The first screen is Start Session. When a saved experiment exists, that latest experiment is already selected. If Minecraft Lab cannot find the experiment, it says so and does not invent a different pack. The same rule applies to a missing or unreadable pack: name the problem and keep the chosen pack identity; do not silently substitute vanilla or another pack.

### Integration plan

**Preferred option: import `worldgen-files` as a library.** Minecraft Lab calls pack-read APIs in process, then hands the same pack folder path to `minecraft-session` for launch. Pack files stay the machine-readable output. Minecraft Lab draws its own Start Session UI from those API results.

Minecraft Lab will call the producer:

1. On Start Session, after the founder picks a saved experiment or a pack folder, and before Start.
2. On Session Status, to show which pack and which biomes that session was started with.
3. After a failed launch, to re-read the same pack folder and confirm whether the files the session named are still present.
4. From an agent path with the same inputs and outputs, without a browser.

Minecraft Lab will pass:

- Minecraft version (the version Runtime Setup / `minecraft-session` will actually run);
- pack folder path (experiment pack snapshot, founder-chosen folder, or empty/vanilla);
- biome name when inspecting one biome inside that pack.

Minecraft Lab will not call `writeBiomePack`. Authoring belongs to Fast Preview Lab. Minecraft Lab treats the pack folder as read-only.

**Alternatives considered**

| Option | Why it is not preferred |
| --- | --- |
| Pass the pack folder straight to `minecraft-session` and never call `worldgen-files` | Minecraft Lab would not be able to show which biomes the pack contains, or to stop a Start when the pack is missing files. The selected slice still lists Minecraft Lab as a `worldgen-files` customer. |
| Embed the `worldgen-files` Isolation Demo as a UI brick | The demo is a package-local factory floor. Minecraft Lab owns its own Start Session screen and does not want a second biome explorer. |
| Call `worldgen-files` as a separate service | There is no service boundary in this slice. A library import is enough, and pack reads must work without a browser. |
| Consume pack changes only through events | Pack folders are files on disk. Minecraft Lab needs a complete read of the chosen folder at Start, not a stream of authoring events. |

### Requested APIs

Keep the planning names from the slice-up. Minecraft Lab needs the existing biome operations plus a pack-level inspect, because Start Session launches a **pack**, which may contain one or more biomes.

#### `inspectPack(minecraftVersion, packFolder)` — requested, preferred entry point

Caller: Minecraft Lab Start Session, Session Status, agent loop.

Input:

- `minecraftVersion`: the targeted Java Edition version string Minecraft Lab will launch.
- `packFolder`: absolute or repo-relative folder. May be:
  - an experiment pack snapshot path from `experiment-store`;
  - a founder-chosen data pack folder;
  - empty or omitted when the founder is starting a vanilla session.

Output, always a complete snapshot (not a partial stream):

```text
{
  packFolder,
  minecraftVersion,
  packKind: "vanilla" | "custom" | "missing",
  packFormat,                 // from pack.mcmeta when custom
  packFormatMatchesVersion,   // boolean
  contentIdentity,            // stable hash or equivalent of pack files
  biomes: [{ biomeName, shortLabel }],
  files: [{ path, role }],    // role: biome | placement | noise | density | material | feature | other
  issues: [{ severity, code, path, biomeName, missingId, message }],
  readable: boolean
}
```

`contentIdentity` must stay the same for the same files so Minecraft Lab can show that the launched pack is the pack Fast Preview Lab saved.

If `packFolder` is empty, return `packKind: "vanilla"` and the vanilla biome list for that version, without requiring a custom folder.

This call is read-only. It must not write, migrate, or rewrite pack files.

#### `listVanillaBiomes(minecraftVersion, packFolder)`

Minecraft Lab uses this when `inspectPack` is not yet available, and as the biome picker source after a pack is chosen.

- On a custom pack: return biome names and short labels **defined in that pack**, not only unmodified vanilla names.
- On vanilla: return the vanilla list for `minecraftVersion`.
- Minecraft Lab needs names it can display on Start Session so the founder can confirm the intended biome, for example `minecraft:windswept_hills` or the custom hill biome Fast Preview Lab just saved.

#### `readVanillaBiome(minecraftVersion, biomeName, packFolder)`

Minecraft Lab uses this as a compact confirmation, not as the full Fast Preview Lab explorer.

Needed Vanilla Biome Card fields for Start Session / Session Status:

- biome name and short label;
- one-paragraph plain-language description of the whole place (hills, colors, surface, generation);
- list of contributing files with roles.

The full card (weather, features, carvers, spawn settings, geometry notes) should still be available if the founder opens a details disclosure. Minecraft Lab will not make biome learning the main job of this app.

#### `explainBiomePack(minecraftVersion, biomeName, packFolder)`

Minecraft Lab uses this before Start and after a launch failure.

Needed output:

- for each contributing file: path, role (`hills` | `colors` | `placement` | `surface` | `features` | `geometry` | other named role), and a short plain-language note;
- missing referenced ids, each named exactly (feature, density function, noise, biome);
- whether the pack is launchable for that biome: yes, or no with the issues listed.

If a referenced feature id is missing, the explain/inspect result must fail closed for launch: Minecraft Lab will refuse Start and keep the pack on screen with that id named.

#### `writeBiomePack(...)`

Not requested by Minecraft Lab. If the producer exposes it, Minecraft Lab will not call it. Please do not require a Biome Idea, base biome, or write destination as a precondition for inspect/list/read/explain.

### Data Minecraft Lab will show

On Start Session, from the inspect snapshot:

- selected experiment id, if any;
- pack folder path;
- Minecraft version;
- pack kind (vanilla or custom);
- pack format and whether it matches the launch version;
- biome names in the pack;
- content identity, in secondary diagnostics;
- issues, each with path or missing id.

On Session Status:

- the same pack folder, content identity, and biome names the session was started with;
- a re-inspect result if launch failed with a pack-related error.

Runtime Setup stays about JDK, game files, and EULA. If pack inspect also needs the local vanilla data cache, report that the same way setup reports a missing JDK: name what is missing and where Minecraft Lab should point. Do not hide a missing cache behind an empty biome list.

### Events, snapshots, and telemetry

Primary interface is request/response. Minecraft Lab needs a complete snapshot back from inspect/list/read/explain.

If a read can take longer than a short interactive wait, also provide:

- a state snapshot: `{ requestId, packFolder, minecraftVersion, biomeName, status: queued|running|finished|failed, startedAt, finishedAt }`;
- events Minecraft Lab can subscribe to:
  - `pack-inspect-started` `{ requestId, packFolder, minecraftVersion }`
  - `pack-inspect-finished` `{ requestId, snapshot }`
  - `pack-inspect-failed` `{ requestId, packFolder, errorClass, code, message }`
  - `biome-read-finished` / `biome-read-failed` with `biomeName` and `packFolder`
  - `pack-explain-finished` / `pack-explain-failed` with `biomeName` and `packFolder`

Sequence numbers on those events would let Minecraft Lab detect a dropped update if inspect becomes asynchronous.

Telemetry Minecraft Lab wants available for Runtime Setup / diagnostics, not as the main Start Session content:

- pack folder, version, biome name, duration;
- files read;
- issues found;
- whether vanilla cache was used;
- error class and code.

Agent-readable companions are the inspect snapshot, biome card, explain result, and pack files. No PNG is required from this producer.

### Timing

- Pack inspect before Start should complete quickly enough for an interactive click. Target: a typical custom pack inspect returns in well under a few seconds on the development machine.
- Minecraft Lab will inspect on pack selection and again immediately before Start, so a pack edited on disk after selection is not launched stale.
- Reads must not wait on Isolation Demo activity, cache compaction, or other background work.
- Minecraft Lab may inspect one pack while listing experiments. The producer owns that concurrency. Minecraft Lab will not serialize its own UI around producer internals.

### Error behavior, retry, and undo

Minecraft Lab needs explicit **permanent vs transient** errors.

Permanent, report and stop Start:

- pack folder missing or not a directory: name the path;
- `pack.mcmeta` missing or unreadable on a custom pack: name the file;
- pack format incompatible with `minecraftVersion`: name both formats/versions;
- biome name not in the pack: name the biome and pack folder;
- referenced file or id missing: name the id and the file that referenced it;
- pack unreadable: name the file and the reason.

Transient:

- temporary IO failure reading a pack file or vanilla cache;
- vanilla cache still being prepared by setup.

For transient failures, the producer retries with backoff bounded by time and returns either a finished snapshot or a timed-out transient error that still names pack folder, version, and biome. Minecraft Lab will not be told to “retry once” or to serialize callers.

Minecraft Lab undo/retry on its side is: the founder changes the pack folder or experiment, or clicks Start again after a failed inspect. Inspect/list/read/explain must be idempotent and read-only, so repeating them is safe. There is no pack write to undo from Minecraft Lab.

Background work in `worldgen-files` (cache cleanup, indexing, logging) must never reject a pack inspect or discard a successful read. If the vanilla cache is incomplete, say so; do not invent a substitute biome card.

If Minecraft Lab cannot find the experiment’s pack snapshot, it will say so. `worldgen-files` should likewise report a missing folder rather than falling back to a different pack.

### What Minecraft Lab will not ask this producer to do

- Author or rewrite packs from a Biome Idea.
- Generate blocks, start Minecraft, or open spectator.
- Persist experiments. Snapshots live in `experiment-store`; Minecraft Lab passes the snapshot path in.
- Draw 3D blocks or a Fast Preview.
- Redistribute Minecraft game files. Vanilla data stays in a local cache.

### Testing hooks Minecraft Lab needs

Provide fixtures or clearly labeled sample pack folders Minecraft Lab integration tests can pass without the Isolation Demo UI:

1. **Vanilla / empty pack folder** for the targeted version: inspect returns vanilla, biome list non-empty, no custom `pack.mcmeta` required.
2. **Known-good custom pack** with at least one biome, including a hill-style biome: inspect lists that biome; explain names hills/geometry/surface files; `readable: true`.
3. **Pack missing a referenced feature id**: inspect or explain fails closed and names that id.
4. **Pack with incompatible pack format**: inspect names the format and the requested Minecraft version.
5. **Missing folder path**: permanent error naming the path.
6. **Same files, two inspects**: identical `contentIdentity`.

Minecraft Lab will run these against the real library, not only a fake, including a concurrent inspect of two pack folders and a re-inspect after a simulated transient read failure.

Please also document the public import path, the snapshot/error types, and whether inspect is synchronous or returns a request id, so Minecraft Lab Phase 06 can call the same functions an agent would call.

## 3. Producer response

Placeholder. Phase 05 fills this section.
