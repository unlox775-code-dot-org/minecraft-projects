# Isolation Demo: experiment-store

This is the package-local runnable target for `packages/datastore/experiment-store`. It is not another product or Phase 03 agent.

The demo is a store inspector. It lists saved experiments, opens one record, shows pack snapshot files, shows which seeds finished, failed, or are missing, and shows write history and live events with sequence numbers.

## Runtime

- Local web page in a desktop browser, about 1280×800 or larger, landscape
- Package-local target under this package, not an `apps/` workspace
- `demo-agent` uses the same store functions, so an agent can inspect records with no browser
- Not an iPhone, SwiftUI, or Xcode target

## Launch

```sh
make -C packages/datastore/experiment-store demo
make -C packages/datastore/experiment-store demo-agent
```

`demo` prints the inspector URL. First implementation uses `http://127.0.0.1:8766/` unless that port is taken.

## Data mode

Safe default: **REAL STORE — READ ONLY** on `<repository-root>/.local/experiment-store`.

Sandbox write is a deliberate switch to `<repository-root>/.local/experiment-store-sandbox`. The banner becomes **SANDBOX — TEST WRITES**. Sandbox rows are labeled. Sandbox writes must not change the real store.

**Reset** restores the read-only real-store view and leaves store files on disk. **Reset sandbox** clears only the sandbox path after confirmation.

## Focus inputs

Store path, filter, experiment id, idea, pack snapshot, notes, seed list, seed, volume record, failure reason, session pointer, idempotency key, last-seen sequence.

## Screens

1. **Experiments** — list and record inspector. Answers: which experiments are saved, and what does one contain?
2. **Write History** — durable save order. Answers: in what order were records saved, and is any sequence number missing?
3. **Event Feed** — live `watchExperiments` events. Answers: which events would another package receive, in which order, and is any sequence number missing?
4. **Diagnostics** — secondary queue, retry, telemetry, and labeled failure simulations.

The inspector and `demo-agent` call the public store library. They keep no second private database.

`demo` prints the inspector URL. First URL is `http://127.0.0.1:8766/` unless that port is taken.
