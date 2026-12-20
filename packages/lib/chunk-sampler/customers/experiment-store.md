# Customer: experiment-store

Placeholder customer document. `experiment-store` consumes `packages/lib/chunk-sampler`.

## 1. Producer's initial understanding of the customer

Placeholder. Phase 03 fills this section.

## 2. Customer request

This section is written from the perspective of `packages/datastore/experiment-store`.

### Planning context this request is based on

Phase 03 left the producer-understanding section above as a placeholder, and both package specs are still Phase 02 stubs. This request therefore answers the producer contract that *is* on disk:

- `packages/lib/chunk-sampler/README.md` and the chunk-sampler stub spec: generate a Block Volume or seed sweep from a pack, with no client window; owns no durable production data; generated volumes are handed to the caller or saved through experiment-store. Expected operations: `prepareRuntime`, `generateBlockVolume`, `sweepSeeds`, `generationEvents` (`volume-ready`, `volume-failed`, `sweep-progress`).
- `packages/datastore/experiment-store/README.md` and the experiment-store stub spec: this store is the authority for experiments, pack snapshots, seed-sweep records, preview notes, and session history pointers. It does not own downloaded jars, live sessions, or vanilla game data. Expected operations: `saveExperiment`, `saveBlockVolume`, `getExperiment`, `listExperiments`, `watchExperiments`.
- Selected Alternative B in `docs/SLICE-UP-plan.md`: Fast Preview Lab generates volumes and saves experiment records; Minecraft Lab rereads the same experiment id; the store is the shared authority both apps trust.
- Customer-first durability rules in `AGENTS.md`: durable data is saved or held and retried until saved; permanent loss is named, never silent.

Please treat this middle third as the consumer contract to answer in Phase 05. If Phase 03 later fills the top third with a different producer understanding, reply to that understanding in the bottom third and keep the durable volume-record needs below.

### Who this customer is

`packages/datastore/experiment-store` is the durable authority for saved Biome Ideas, pack snapshots, seeds, Block Volume records, preview notes, and session history pointers.

It is a datastore package. It does not generate terrain, launch Minecraft, download game jars, or draw blocks.

Its production writers and readers are:

- `apps/fast-preview-lab`, which generates one seed or a seed sweep, saves the experiment, and later reopens those records;
- `apps/minecraft-lab`, which opens a saved experiment id and must find the same pack, seed, and generation facts Fast Preview Lab saved;
- this package’s own Isolation Demo store inspector, which lists experiments, opens a Seed Table, and in sandbox mode attaches a volume file.

The founder job this customer must protect is: an experiment that was generated, saved, and later reopened still shows the idea, the pack, every requested seed, and either the saved volume or a named failure for that seed. A missing seed stays visible as missing.

### Preferred integration

**Preferred option: import `chunk-sampler` as a library of types, codecs, and read/inspect helpers. Do not run Minecraft generation inside the store. Do not let `chunk-sampler` write into the experiment-store folder.**

The store consumes sampler output as durable data:

1. Fast Preview Lab, or the store Isolation Demo in sandbox mode, obtains a Block Volume, a failed-generation record, or a sampler-written volume file.
2. The store ingests that record through `saveBlockVolume`.
3. Later reads return a volume record the apps can hand back to preview, or a summary the Seed Table can show without decoding the full 3D box.

This is a library and data-source relationship, plus optional event-shaped records:

- library: import the sampler’s public Block Volume types, volume-file reader/writer, failure-record type, and `summarizeBlockVolume`;
- data source: ingest a volume file path the sampler wrote;
- events: accept the same `volume-ready` / `volume-failed` / `sweep-progress` payload shapes as save inputs, without requiring the store to stay subscribed while generation runs.

The store is **not** asking to embed a chunk-sampler UI brick. The store inspector stays a record inspector. Preview drawing stays in Fast Preview Lab.

### Alternatives considered

| Option | Why the store does not prefer it |
| --- | --- |
| Store calls `generateBlockVolume` / `sweepSeeds` itself | Generation is the sampler’s job and can take a long time. Mixing it into the store would make saves wait on Minecraft and would duplicate Fast Preview Lab’s generate path. |
| Store subscribes to live `generationEvents` and persists as volumes complete | A crash or missed subscription would drop durable data. The store must be able to save a volume that arrives later as a file or in-memory record. Apps may subscribe; the store saves what is handed to it. |
| Sampler writes directly into the experiment-store directory | The store is the single writer authority. A second writer would break sequence numbers, sandbox vs real-store isolation, and compaction-yields-to-saves. |
| Store keeps only a file path and never copies volume bytes | A later reopen must survive the caller deleting a temp folder. The store needs a durable copy of the volume record, or an ingest that copies the file into store-owned storage before returning success. |
| Store stores only a preview PNG | A PNG is an optional agent companion. The Block Volume remains the machine-readable record. |

If the producer cannot ship the full 3D payload in-process and can only write files, the file path plus `readBlockVolumeFile` is acceptable, provided ingest copies the bytes into the store before `saveBlockVolume` returns success.

### Where the producer is used

**Production save path, mediated by Fast Preview Lab**

1. Fast Preview Lab calls `chunk-sampler.generateBlockVolume` or `sweepSeeds`.
2. Fast Preview Lab calls `experiment-store.saveBlockVolume` with the experiment id, seed, and the sampler record.
3. Fast Preview Lab later calls `getExperiment` / `listExperiments` and shows finished, failed, and missing seeds.
4. Minecraft Lab opens the same experiment id and must see the same pack snapshot, seeds, and generation identity, even though it does not draw the volume.

**Store Isolation Demo save path**

The inspector’s sandbox form “Save volume” takes an experiment id, a seed, and a volume file. That file must be a documented sampler volume file, or a documented failed-seed record file. The demo should not invent a second volume schema.

**Read path**

`getExperiment` returns seed rows with:

- `finished`: volume id, summary, and a way to load the full Block Volume;
- `failed`: named permanent or exhausted-transient failure, pack identity, seed, and region;
- `missing`: the seed was part of the sweep and no durable finished or failed record exists.

### Requested library surface

These names are planning shapes. Please freeze equivalent public names in the producer response.

#### Types the store must import

**`BlockVolume`** (finished generation):

```text
{
  recordKind: "block-volume",
  schemaVersion: string,              // volume file / record version
  minecraftVersion: string,
  packIdentity: {
    packName: string | null,
    packHash: string,                 // content hash of the pack actually generated
    minecraftVersion: string
  },
  seed: string,                       // decimal string; Minecraft seeds are 64-bit
  region: {
    originX: number,
    originY: number,
    originZ: number,
    sizeX: number,
    sizeY: number,
    sizeZ: number
  },
  generationDepth: "blocks",          // first slice; later depths must be additive
  blocks: encoded 3D payload,         // documented encoding, not an opaque sampler-private object
  blockCounts: { [blockId: string]: number },
  bounds: { minY: number, maxY: number },
  surfaceHeights: optional documented grid,
  timings: {
    queuedAt: ISO-8601,
    startedAt: ISO-8601,
    finishedAt: ISO-8601,
    generationMs: number
  },
  contentHash: string,                // hash of the generated block payload
  requestId: string,                  // sampler request id
  sweepId: string | null,
  sequenceNumber: number | null,      // position in the sweep, if any
  expectedSeedCount: number | null
}
```

**`BlockVolumeFailure`** (generation that will not produce a volume):

```text
{
  recordKind: "block-volume-failure",
  schemaVersion: string,
  minecraftVersion: string,
  packIdentity: { packName, packHash, minecraftVersion },
  seed: string,
  region: same shape as BlockVolume.region,
  generationDepth: "blocks",
  errorClass: "permanent" | "transient-exhausted",
  reasonCode: string,                 // stable machine code
  reason: string,                     // human-readable, names pack, seed, and region
  requestId: string,
  sweepId: string | null,
  sequenceNumber: number | null,
  failedAt: ISO-8601,
  retryable: false                    // once handed to the store, this attempt is terminal
}
```

**`SeedSweepManifest`** (the store needs this to show missing seeds):

```text
{
  recordKind: "seed-sweep-manifest",
  sweepId: string,
  packIdentity: { packName, packHash, minecraftVersion },
  region: same shape as BlockVolume.region,
  generationDepth: "blocks",
  seeds: string[],                    // requested order
  startedAt: ISO-8601
}
```

A seed that is in `seeds` and has no finished or failed durable record is `missing`. The store will not invent success from silence.

#### Functions the store wants to call

```text
readBlockVolumeFile(path) -> BlockVolume | BlockVolumeFailure
writeBlockVolumeFile(record, path) -> { path, contentHash, schemaVersion }
summarizeBlockVolume(volume) -> {
  seed, region, generationDepth, blockCounts, bounds,
  surfaceHeightSample?, contentHash, generationMs, finishedAt
}
validateBlockVolumeRecord(record) -> { ok: true } | { ok: false, reasonCode, reason }
packIdentityFromFolder(packFolder, minecraftVersion) -> packIdentity
```

`summarizeBlockVolume` is required so the Seed Table, list view, and agent-readable experiment record can show a seed without loading the full 3D box.

`validateBlockVolumeRecord` is required so `saveBlockVolume` can refuse a corrupt or incomplete record as a permanent ingest error **before** the store claims the volume was saved.

#### Volume file format the store will ingest

Please document one on-disk format the Isolation Demo and Fast Preview Lab can point at:

- file extension and magic/header;
- `schemaVersion`;
- UTF-8 JSON or another explicitly named encoding for metadata;
- documented block-payload encoding, including axis order and block-id strings such as `minecraft:grass_block`;
- checksum covering metadata plus payload;
- the same format for a failed-seed record, distinguishable by `recordKind`;
- compatibility rule: a store built against schema N can read N, and a newer unknown `schemaVersion` is a permanent ingest error that names the version, path, and experiment id.

The store will copy ingested bytes into store-owned storage. After a successful save, deleting the caller’s temp file must not remove the experiment’s volume.

### How `saveBlockVolume` will use the sampler record

Consumer planning shape, for the producer to match:

```text
saveBlockVolume(storePath, experimentId, seed, volumeRecord) -> volumeId
```

`volumeRecord` may be:

- an in-memory `BlockVolume`;
- an in-memory `BlockVolumeFailure`;
- a path to a sampler volume file or failure file.

Required identity on every save:

- `experimentId`
- `seed` matching the record’s seed
- pack identity matching the experiment’s saved pack snapshot hash
- region and generationDepth
- `contentHash` for finished volumes
- `requestId` from the sampler

Idempotency key the store will use:

```text
(experimentId, packHash, seed, region, generationDepth, contentHash or failure requestId)
```

The same finished volume saved twice returns the same volume id. A new generation of the same seed with a different `contentHash` is a new volume version. The experiment keeps every durable version and exposes the latest pointer per `(seed, region, generationDepth)`. A regenerate must not silently erase the previous saved volume.

If Fast Preview Lab starts a sweep, it should be able to save the `SeedSweepManifest` first, then save each finished or failed seed as it arrives. Please provide the manifest type even if `sweepSeeds` is stream-only, so the store can mark unarrived seeds missing.

### Events and payloads

The store does not need a live subscription to generate or to stay consistent. It does need event **payloads** that are complete save inputs, so an app can persist without a second private sampler call.

**`volume-ready`**

```text
{
  event: "volume-ready",
  requestId,
  sweepId,
  sequenceNumber,
  expectedSeedCount,
  volume: BlockVolume
}
```

**`volume-failed`**

```text
{
  event: "volume-failed",
  requestId,
  sweepId,
  sequenceNumber,
  expectedSeedCount,
  failure: BlockVolumeFailure
}
```

**`sweep-progress`**

```text
{
  event: "sweep-progress",
  sweepId,
  sequenceNumber,
  seed,
  state: "queued" | "running" | "finished" | "failed" | "cancelled",
  finishedCount,
  failedCount,
  remainingCount,
  expectedSeedCount
}
```

Sequence numbers must be dense per sweep. A gap is visible. The store will not treat a later sequence number as proof that an earlier seed succeeded.

Cancel: finished and failed seeds already handed off remain persistable. Cancelled queued seeds stay missing unless a later retry produces a new record. Please do not emit a fake finished volume for a cancelled seed.

### State snapshots and telemetry the store wants

For each saved volume or failure, the durable experiment record should be able to show:

- seed, region, generationDepth, packHash, minecraftVersion;
- finished / failed / missing;
- contentHash and volumeId when finished;
- reasonCode and reason when failed;
- generationMs when the sampler provided it;
- requestId, sweepId, sequenceNumber;
- store sequence number of the save that made the record durable.

Sampler telemetry the store wants copied onto the record, not left only in a demo log:

- pack folder that was read;
- runtime readiness at generate time if generation never started (`missing JDK`, `missing jars`, `EULA needed`);
- whether Minecraft’s generator or a fallback was used. The store will persist the truth the sampler reports and will not guess.

The store does not need a PNG from the sampler for the first slice. If an optional surface PNG is added later, persist it as a derived companion next to the volume, never as a replacement for the Block Volume.

### Timing

- Generation can take much longer than a store write. The store will accept a volume whenever it is handed in, including after the generating process has exited, as long as the record or file is complete.
- `saveBlockVolume` returns success only after the volume record is durable. The store retries its own write until saved or until a permanent store error names the experiment id and volume.
- The sampler must not require the store to be up during generation. Volumes are handed to the caller; the store persists them.
- The store will not time out and discard a volume that is still being written by the caller. Incomplete files fail validation and are not saved as finished.

### Error behavior

Please classify sampler and ingest errors so the store can persist the right seed state.

**Permanent generation failures** (save as `failed`, do not leave the seed looking merely missing if the app hands the failure in):

- pack folder missing or unreadable;
- pack hash does not match the experiment’s pack snapshot;
- region or generationDepth unsupported;
- Minecraft generation rejected the pack, with the pack, seed, and region named;
- unknown volume `schemaVersion` on ingest;
- checksum mismatch;
- seed in the save call does not match the record.

**Setup failures that are not volume records until generation was actually requested:**

- missing JDK, missing jars, EULA needed. These belong on runtime readiness. If a generate was accepted and then failed for setup, emit `volume-failed` with a named reason so the seed is failed rather than silently absent.

**Transient generation failures:**

- the sampler retries with backoff bounded by time;
- the store is not the retry loop for generation;
- only after the sampler gives up does it emit `volume-failed` with `errorClass: "transient-exhausted"`.

**Store-side ingest rules the producer must make possible:**

- a corrupt file is a permanent ingest error; the experiment stays saved; the seed is not marked finished;
- a failed seed save is durable too: the failure record is kept or retried until saved;
- background store compaction never rejects `saveBlockVolume`;
- the sampler must not drop a finished volume because a previous seed failed. Other seeds keep going, and each result is independently persistable.

Permanent store errors name the experiment id, seed, and which record failed. They do not delete the experiment.

### Undo and retry

- The store does not undo a durable volume by deleting it quietly. A later regenerate creates a new volume version.
- Retrying generation is a new sampler `requestId`. If the new volume matches the previous `contentHash`, the store treats the save as idempotent. If the hash differs, both versions remain.
- Retrying `saveBlockVolume` with the same idempotency key is safe.
- The store will not ask the sampler to “retry once and move on.” If generation is retried, every requested seed still ends as finished, failed, cancelled-and-missing, or still missing with a visible gap.

### UI surfaces

The store has no sampler UI to embed. The consumer UI that depends on this contract is the experiment Seed Table and write history:

- finished seed: saved volume summary;
- failed seed: named reason;
- missing seed: still listed;
- write history: sequence numbers with gaps visible.

Please keep Block Volume records readable without the chunk-sampler Isolation Demo page, so the store inspector and agents can open a saved experiment without a browser-only sampler state.

### Testing hooks requested

Please ship fixtures and helpers the store can use in its own tests, without launching Minecraft:

1. `fixtureFinishedVolume` — small region, one seed, documented block ids, stable `contentHash`.
2. `fixtureFailedVolume` — permanent failure naming pack, seed, and region.
3. `fixtureSweep` — at least four seeds, with one failed seed and one deliberately omitted seed so missing-vs-failed can be tested.
4. `fixtureCorruptVolumeFile` — checksum or schema failure.
5. `fixtureUnknownSchemaVersion`.
6. `writeBlockVolumeFile` / `readBlockVolumeFile` round trip for finished and failed records.
7. A documented way to produce the same fixture bytes in CI with no game files.

Store-side tests that this contract must support:

- save finished volume, reopen experiment, bytes and summary match;
- save failed seed, Seed Table shows failed, not missing;
- sweep manifest saved, one seed never arrives, that seed shows missing;
- ingest copies the file; deleting the source path does not remove the saved volume;
- duplicate save of the same hash is idempotent;
- regenerate with a new hash keeps the previous volume version;
- packHash mismatch against the experiment snapshot is rejected and named;
- concurrent saves of different seeds on one experiment all become durable;
- a store write during compaction still accepts the volume.

### What will make Phase 06 easier for this customer

Please answer these in the producer response and then in the chunk-sampler spec:

1. Exact public type names and language/module export path the store should import.
2. Exact volume-file extension, schemaVersion string, and block-payload encoding.
3. Whether `generateBlockVolume` returns an in-memory volume, a file path, or both.
4. How 64-bit seeds are represented.
5. How `packHash` is computed, so the store can compare it to the saved pack snapshot.
6. Default first-slice region box around the origin, with numeric origin and size.
7. Whether `sweepSeeds` yields volumes, file paths, or events, and how the manifest is obtained.
8. Stable `reasonCode` list for permanent and transient-exhausted failures.
9. Fixture file locations or factory functions.
10. Confirmation that `chunk-sampler` will not write into `experiment-store` directories.

Until those answers exist, the store will plan against the shapes in this request. The durable rule stays the same: every handed-off finished or failed seed is saved or retried until saved, and a seed that never arrived stays visible as missing.

## 3. Producer response

Placeholder. Phase 05 fills this section.
