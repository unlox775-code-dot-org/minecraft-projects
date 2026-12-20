# Customer: isolation demo

Standing human customer for `packages/datastore/experiment-store`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the factory floor for this store. The person using it wants to see which experiments are actually saved, open one record, and watch a write stay until it is durable. They do not want to launch either production app to do that.

This producer understands the customer as:

- A human operator and, on the same interfaces, an AI helper that inspects records without a browser.
- A reader of a real store path first. The safe default is real read-only.
- A test writer only after switching to a marked sandbox. Sandbox rows are labeled. The real store stays unchanged.
- A caller of the same public functions production apps use: `listExperiments`, `getExperiment`, `getPackSnapshotFile`, `getBlockVolume`, `listWriteHistory`, `watchExperiments`, and the sandbox write functions.

What this customer needs to see:

- Experiment List from the chosen store path, filterable by idea text
- Experiment Record with idea, pack snapshot, notes, Seed Table, and session history pointers
- Finished, failed, and missing seeds, with a gap left visible
- Write History with sequence numbers and visible gaps
- REAL STORE — READ ONLY versus SANDBOX — TEST WRITES, unmistakable on screen

Launch expectation: `make -C packages/datastore/experiment-store demo`, desktop browser, landscape. Store records are already inspectable without a browser.

This customer does not ask this package to generate blocks, draw a 3D preview, author a Biome Pack, or start Minecraft.

## 2. Customer request

TODO: Phase 04 fills this section from the isolation-demo perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
