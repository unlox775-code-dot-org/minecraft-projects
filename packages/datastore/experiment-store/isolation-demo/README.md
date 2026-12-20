# Isolation Demo: experiment-store

This is the package-local runnable target for `packages/datastore/experiment-store`. It is not another product or Phase 03 agent.

The demo is a store inspector. It lists saved experiments, opens one record, shows pack snapshot files, shows which seeds finished, failed, or are missing, and shows write history with sequence numbers.

## Runtime

- Local web page in a desktop browser, about 1280×800 or larger, landscape
- Package-local target under this package, not an `apps/` workspace
- Headless callable entry uses the same store functions, so an agent can inspect records with no browser
- Not an iPhone, SwiftUI, or Xcode target

## Launch

```sh
make -C packages/datastore/experiment-store demo
```

## Data mode

Safe default: **REAL STORE — READ ONLY** on the local experiment store path.

Sandbox write is a deliberate switch. The banner becomes **SANDBOX — TEST WRITES**. Sandbox rows are labeled. Sandbox writes use a separate store path and must not change the real store.

## Focus inputs

Store path, filter, experiment id, idea, pack snapshot, notes, seed list, seed, volume record.

## Screens

1. **Experiments** — list and record inspector. Answers: which experiments are saved, and what does one contain?
2. **Write History** — durable save order. Answers: in what order were records saved, and is any sequence number missing?
3. **Diagnostics** — secondary queue, retry, event, and telemetry view.

Phase 06 builds the runnable demo from the completed spec.
