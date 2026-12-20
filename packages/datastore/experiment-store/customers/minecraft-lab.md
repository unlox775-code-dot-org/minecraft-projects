# Customer: minecraft-lab

Placeholder customer document. `minecraft-lab` consumes `packages/datastore/experiment-store`.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

This section is written by `apps/minecraft-lab`. It is Minecraft Lab’s own request to `packages/datastore/experiment-store`. It answers the producer document’s top third as it stands on this branch: that top third is still the Phase 02 placeholder, and both product specs are still stubs. The request therefore uses Minecraft Lab’s stub, the store stub, both READMEs, the founder vision, and Alternative B in `docs/SLICE-UP-plan.md`. If Phase 03 later fills the top third with a different understanding, Minecraft Lab will revise this request rather than silently change the launch path.

### Who this customer is

Minecraft Lab is the founder-facing runtime workplace. The founder opens it to start a local Minecraft client or server with a custom Biome Pack, watch session status and logs, enter spectator, and fly through the same world Fast Preview Lab already judged. Later Minecraft projects in this repository should be able to reuse the same launch path.

Minecraft Lab does **not** author biome ideas, write packs, generate Fast Preview volumes, or keep a second experiment catalog. Durable ideas, pack snapshots, seeds, volume records, preview notes, and session history pointers live in this store. Session screens, navigation, and the live Minecraft process belong to Minecraft Lab and `minecraft-session`.

The founder is also an agent user. The same store calls the Start Session screen uses must be callable without a browser, so an AI helper can open a saved experiment, start a session, and record the session pointer.

### Response to the producer’s initial understanding

The current top third does not yet state a producer understanding. Minecraft Lab still needs this store to be the shared authority that makes the two apps match:

- Fast Preview Lab saves an idea and pack; Minecraft Lab must open **that same saved pack**, not a later unsaved folder and not a guessed substitute.
- The Alternative B handoff is: founder clicks “Open in Minecraft Lab”; Minecraft Lab reads the same experiment id from the store; `minecraft-session` starts the client with that pack and seed.
- If Minecraft Lab cannot find the experiment, it says so and does **not** invent a different pack.
- The first screen is Start Session, with the latest saved experiment already selected when one exists.
- A second idea saved in the store appears in both apps.

Minecraft Lab asks the producer to treat those as customer requirements, not optional UI hints.

### Preferred integration

**Preferred:** import `experiment-store` as a local library / datastore API inside the Minecraft Lab process, pointed at a shared local store path. Minecraft Lab calls named operations, reads records, and subscribes to store events.

Minecraft Lab will **not**:

- embed the store Isolation Demo inspector as a UI brick (Lab owns its own screens);
- read or write store files behind the public API;
- treat Minecraft world folders, session logs, or live process state as store records;
- call a remote HTTP service in the first slice.

**Alternatives and tradeoffs:**

| Option | Why Lab rejects or postpones it |
| --- | --- |
| Direct filesystem reads of the store folder | Hides schema, sequence numbers, and durability from the customer. Two apps would drift. |
| Copy packs into a Lab-owned catalog | Creates a second authority. Fast Preview Lab and Minecraft Lab would open different packs. |
| Remote store service | Useful later if the apps run on different machines. First slice is one development machine. A library with a store path is enough. |
| Embed the store inspector UI | The inspector is the package Isolation Demo. Lab needs a compact experiment picker and a readable pack snapshot, not the full inspector. |

Fast Preview Lab is the other production writer. Minecraft Lab is mainly a **reader** of experiments and a **writer** of session history pointers. Lab must keep working while Fast Preview Lab is also saving. The store owns that concurrency.

### Store path and identity

Every call takes an explicit `storePath`.

- Default: the same local experiment store Fast Preview Lab uses. The founder must be able to point both apps at one real folder.
- Missing or unreadable store path is a named setup error. Lab shows it on Start Session and does not fall back to an empty in-memory catalog.
- An empty but valid store is success: Lab lists zero experiments and still allows a raw pack-folder launch.
- Records are durable across process restart, Lab crash, and store compaction.

Requested experiment identity:

- `experimentId`: stable string returned by the store, never reused.
- Optional `handoffExperimentId`: Lab accepts an id from Fast Preview Lab’s “Open in Minecraft Lab” action (query param, launch argument, or equivalent). Lab then calls `getExperiment`. It does not trust a pack path that arrived without that id unless the founder explicitly chose pack-folder mode.

### Requested APIs

Planning shapes, not frozen syntax. Names follow the slice-up lexicon.

#### Reads Lab must have on Start Session

`listExperiments(storePath, filter?) -> ExperimentSummary[]`

- Returns every saved experiment, newest durable update first.
- `filter` may match idea text, biome name, or experiment id. Empty filter lists all.
- Each summary must be enough to draw one picker row **without** loading pack file bytes or volume payloads:
  - `experimentId`
  - `idea` (plain text; may be empty only if the record is otherwise identified)
  - `biomeName` if the pack snapshot recorded one
  - `minecraftVersion`
  - `updatedAt` (durable timestamp of the latest successful write)
  - `latestSequence`
  - `packSnapshotId` and `packFileCount`
  - `seedSummary` such as `{ requested: 8, finished: 6, failed: 1, missing: 1 }`
  - `lastSuccessfulSeed` if one exists
  - `lastSession` pointer summary if one exists: seed, client/server, world path, state (`starting` / `world-ready` / `crashed` / `stopped`), `stoppedAt` or `crashedAt`
- Listing while Fast Preview Lab is saving must succeed. Compaction, indexing, or the other app’s write must not reject Lab’s list.

`getLatestExperiment(storePath) -> ExperimentSummary | empty`

- Returns the experiment with the newest durable `updatedAt`, or an explicit empty result.
- Lab uses this only to preselect Start Session when no handoff id and no founder selection exist.
- If the store is empty, Lab leaves the picker unselected. It does not invent an experiment.

`getExperiment(storePath, experimentId) -> ExperimentRecord`

Lab needs the full record for the selected experiment:

```text
ExperimentRecord {
  experimentId
  idea
  notes[]                    // preview / founder notes; Lab displays, does not author biome ideas
  minecraftVersion
  createdAt
  updatedAt
  latestSequence
  packSnapshot: PackSnapshot
  seeds: SeedRecord[]        // requested seeds, including missing ones
  lastSuccessfulSeed?
  sessions: SessionPointer[] // newest first
}

SeedRecord {
  seed
  status: "queued" | "running" | "finished" | "failed" | "missing"
  volumeId?
  failureReason?             // names pack, seed, and region when generation failed
  savedAt?
  sequence?
}
```

`PackSnapshot` must be launchable, not only displayable:

```text
PackSnapshot {
  packSnapshotId
  sourcePackFolder?          // original folder, informational
  minecraftVersion
  biomeName?
  fileList: { relativePath, role?, byteLength, contentHash }[]
  packFolder                 // readable folder Lab can pass to minecraft-session.startMinecraftSession
  savedAt
  sequence
}
```

Lab requires:

- `packFolder` remains valid for the life of the snapshot. The store owns snapshot files. Lab does not mutate them.
- If `minecraft-session` or the game needs a writable datapack copy, Lab or the session package copies **out** of `packFolder`. The snapshot itself stays the authority for that experiment.
- A snapshot missing a listed file is a permanent error naming `experimentId`, `packSnapshotId`, and the missing `relativePath`. Lab refuses to start that experiment. It does not substitute vanilla files or another experiment’s pack.
- `getExperiment` of an unknown id returns a permanent not-found error naming the id. Lab shows that on Start Session. It does not pick “the closest” experiment.

`getPackSnapshotFile(storePath, experimentId, relativePath) -> file bytes or text`

- Lets Lab show a pack file on Start Session or Session Status when the founder wants to confirm what will load.
- Same missing-file error as above.

`listSessionPointers(storePath, experimentId?) -> SessionPointer[]`

- Needed so Session Status can offer reopen of a previous world for the current experiment, and so Lab can find the last session after a Lab restart.
- If `experimentId` is omitted, return session pointers for pack-folder launches that were not tied to an experiment, newest first.

#### Writes Lab must have after launch

Minecraft Lab writes **session history pointers only**. It does not call `saveExperiment` to change idea text or pack snapshots. Editing an idea stays in Fast Preview Lab.

`saveSessionPointer(storePath, pointer) -> { sessionPointerId, sequence }`

```text
SessionPointer {
  sessionPointerId?          // assigned by the store on first save
  experimentId?              // present when launch used a saved experiment
  packSnapshotId?            // present with experimentId; pins the exact snapshot that was launched
  packFolder                 // folder actually passed to minecraft-session
  minecraftVersion
  seed
  mode: "client" | "server"
  sessionId                  // id from minecraft-session
  worldPath
  ports?
  logPath
  state: "starting" | "world-ready" | "crashed" | "stopped"
  startedAt
  worldReadyAt?
  stoppedAt?
  crashedAt?
  crashReason?
  unsavedWorldDetail?        // if stop could not save the world, name what was not saved
}
```

Rules Lab requires:

- First save on `starting` creates the pointer. Later saves update the **same** `sessionPointerId` as state changes (`world-ready`, `crashed`, `stopped`).
- A save is accepted, kept, or retried by the store until durable. Lab will wait on the store’s promise. Lab will not “retry once then move on.”
- Transient failure (store busy, disk wait, compaction in progress) is retryable and named. Permanent failure names `sessionPointerId` or the attempted pointer fields, including experiment id, seed, and world path.
- Updating a session pointer must not rewrite or drop the experiment’s pack snapshot, seeds, or notes.
- If launch used a pack folder **without** an experiment id, Lab still saves a session pointer so reopen works. The store must not require Lab to invent a biome-idea experiment for that launch.
- Stopping a session waits for the world save in `minecraft-session`. Lab then writes the pointer with `stopped` or with `unsavedWorldDetail`. The experiment and pack snapshot stay saved either way.

Lab does **not** need `saveBlockVolume` on the main path. Volume generation stays in Fast Preview Lab / `chunk-sampler`. If a later Lab version pre-generates a world, volume writes would be a separate request.

#### Events

`watchExperiments(storePath, subscription) -> event stream`

Lab subscribes while Start Session or Session Status is open, so a pack saved in Fast Preview Lab appears without restarting Lab.

Required event names and payloads:

| Event | When | Payload Lab needs |
| --- | --- | --- |
| `experiment.saved` | New experiment became durable | `sequence`, `experimentId`, `ExperimentSummary` |
| `experiment.updated` | Idea, notes, pack snapshot, or seed table changed | `sequence`, `experimentId`, `ExperimentSummary`, `changed: ("idea" \| "notes" \| "packSnapshot" \| "seeds")[]` |
| `session.pointer.saved` | Lab’s or another writer’s session pointer became durable | `sequence`, `sessionPointerId`, `experimentId?`, `SessionPointer` |
| `store.gap` | Subscriber missed a sequence | `expectedSequence`, `gotSequence` |

Sequence rules:

- Sequence numbers are monotonic per store.
- A gap is reported, never silently skipped.
- On `store.gap`, or after a Lab restart, Lab reloads with `listExperiments` / `getExperiment` / `listSessionPointers` rather than reconstructing state from a partial stream.
- At-least-once delivery is acceptable if events carry `sequence` and Lab can ignore a duplicate sequence it already applied.
- Background compaction must not pause the event stream in a way that drops durable saves. If a subscriber falls behind, the store applies backpressure or requires a resnapshot; it does not drop the customer’s durable history.

Lab does not need volume-ready events from this store on the first path.

### Data models Lab will show

**Start Session experiment picker** uses `ExperimentSummary`. Default selection order:

1. Handoff `experimentId` from Fast Preview Lab, if present and found.
2. Else the founder’s current selection, if still present.
3. Else `getLatestExperiment`.
4. Else unselected, with pack-folder mode available.

**Start Session experiment detail** uses `ExperimentRecord`:

- Idea text, read-only.
- Minecraft version.
- Pack snapshot id, file count, and file list.
- Seed table: each requested seed as finished, failed, or missing. A missing seed stays visible.
- Notes, read-only.
- Last session pointer, if any.

**Seed default** when an experiment is selected:

1. Founder’s typed seed, if they changed it.
2. Else `lastSuccessfulSeed` from the store.
3. Else a seed the founder typed even if the experiment has no seed records yet.
4. Lab may offer `42` only as an empty-field fallback when the experiment has no seeds **and** the founder has not typed one. That fallback is a Lab UI default, not a store-invented experiment.

**Pack-folder mode:** the founder can start from a real pack folder without an experiment. Lab then passes that folder to `minecraft-session` directly. Lab still asks `worldgen-files` to read/explain the pack. Lab does **not** ask the store to invent an experiment from that folder on Start. After launch, Lab still writes a session pointer with `experimentId` omitted.

**Session Status** uses the live `minecraft-session` state plus the durable `SessionPointer`. After Lab restart, Session Status reloads the pointer from the store so the world path and log path remain available even though the process is gone.

### UI surfaces Lab owns

Lab draws these itself. The store supplies records and events only.

1. **Start Session** — experiment picker, pack-folder picker, seed, client/server, Start. Data: real store + real pack folders.
2. **Session Status** — world path, logs, stop, reopen. Data: live session + session pointer from the store.
3. **Runtime Setup** — JDK, game files, EULA. Does not read the experiment store except to keep the configured `storePath` visible as a diagnostic.

Lab will not show store hashes, sequence internals, or write history on the main screens. Those belong in secondary diagnostics. Lab **does** need to show a missing experiment, an incomplete pack snapshot, and a failed session-pointer save in plain language on the screen the founder is using.

### Timing

- `listExperiments` and `getLatestExperiment` should return quickly enough that Start Session can render the picker without waiting on pack file bytes. Target: local-store list in well under a second for the first dozens of experiments. If the store is slower, Lab shows “loading experiments” and does not enable Start on a half-loaded selection.
- `getExperiment` must return the `packFolder` before Lab calls `startMinecraftSession`.
- `watchExperiments` should deliver `experiment.saved` promptly after Fast Preview Lab’s save is durable, so the handoff “Open in Minecraft Lab” can succeed even if Lab was already open.
- `saveSessionPointer` must not block the Minecraft window from opening longer than the durable write itself. Lab may start the session and persist `starting` immediately; `world-ready` is a second write. If the `starting` write is still retrying, Lab keeps the live session and keeps retrying the pointer. It does not kill the game because the pointer is not yet durable, and it does not pretend the pointer was saved.

### Error behavior

Errors are explicit, named, and classed as **permanent** or **transient**.

| Situation | Class | Lab behavior |
| --- | --- | --- |
| Unknown `experimentId` | Permanent | Show “experiment `<id>` was not found.” Do not launch. Do not pick another pack. |
| Store path missing / not a store | Permanent until setup changes | Show the path. Offer Runtime Setup / store-path fix. |
| Pack snapshot file missing | Permanent | Name experiment, snapshot id, and file. Do not launch. |
| Experiment has no pack snapshot | Permanent | Name the experiment. Do not launch. |
| Seed record failed or missing | Not a store read error | Lab may still start Minecraft with that seed if the founder chooses it; the truth check is the game. Lab shows the stored seed status. |
| Transient disk / busy / compaction | Transient | Store retries writes until durable. Reads wait or retry with backoff bounded by time. Lab shows “store busy, still trying.” |
| Session pointer permanent write failure | Permanent for that write | Live session may still be running. Lab shows that the session pointer was not saved, with experiment id / seed / world path. The pack snapshot remains saved. |
| Sequence gap | Recoverable | Lab resnapshots from list/get. |

Forbidden from Lab’s point of view: “callers must serialize with Fast Preview Lab,” “retry once,” “drop the session pointer and emit an error,” or rejecting a Lab read because the store is compacting.

### Undo, retry, and reopen

- Lab does not undo Fast Preview Lab’s experiment saves.
- If `saveSessionPointer` is transiently failing, Lab retries until the store reports durable or a permanent error. Retry timing belongs to the store if the store accepted the write; Lab waits on that result.
- Reopen: Lab reads the last session pointer, then asks `minecraft-session` to start with the same `packFolder` (or rematerialized snapshot folder), seed, mode, and world path. If the snapshot is gone, reopen fails with the missing snapshot named.
- After a crash, Lab writes `state: "crashed"` with `logPath` and `crashReason`. The experiment remains. The founder can start again from the same experiment and seed.
- There is no store-level undo of a session pointer in the first slice. A later pointer update replaces state on the same `sessionPointerId`.

### Testing hooks Lab needs

Lab’s integration tests, including tests that cross the real store boundary, need:

- A real temporary `storePath`, not only an in-memory fake.
- A fixture experiment with a complete pack snapshot folder, at least two seeds (one finished, one missing), and notes.
- `getExperiment` of a missing id.
- A snapshot with one listed file deleted, to prove launch is refused and the missing file is named.
- Concurrent `saveExperiment` from a second writer while Lab lists, gets, and watches.
- Compaction or retention running while Lab reads and while Lab writes a session pointer.
- Crash/restart of Lab after `world-ready` to prove the session pointer reloads.
- Watch-stream gap injection, then Lab resnapshot.
- Empty store, then latest-experiment empty result.
- Pack-folder launch with no experiment id, then `listSessionPointers` returning that pointer.
- Fault injection that makes the first session-pointer write transiently fail, then succeed, with the same `sessionPointerId`.

Isolated unit tests against fakes are not enough for the durability promises above.

### What Lab is asking the producer to confirm in the response

1. Exact function names and TypeScript-or-equivalent shapes for the operations above, including `getLatestExperiment`, pack-snapshot `packFolder`, and `saveSessionPointer`.
2. Default shared `storePath` both apps should use on a development machine.
3. Whether `packFolder` on a snapshot is a stable store-owned directory Lab can pass straight to `minecraft-session`.
4. Event names, payload fields, and sequence/gap behavior.
5. Permanent versus transient error types and the fields they carry.
6. How session pointers are stored when `experimentId` is absent.
7. Concurrency guarantee when Fast Preview Lab saves and Minecraft Lab reads or writes at the same time.
8. Testing hooks for a real store path, concurrent writers, compaction, and gap detection.

Minecraft Lab will implement Start Session against those confirmed shapes. It will not keep a private experiment list if the store remains the authority.

## 3. Producer response

Placeholder. Phase 05 fills this section.
