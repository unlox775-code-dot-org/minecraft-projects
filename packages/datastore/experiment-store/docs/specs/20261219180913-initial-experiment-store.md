Spec Status: unresolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/datastore/experiment-store

# Initial stub: experiment-store

## Goal

Keep saved ideas, pack snapshots, seeds, and volume records for both apps.

## Boundary

This product lives at `packages/datastore/experiment-store`. Authority for experiments, pack snapshots, seed-sweep records, preview notes, and session history pointers. Does not own downloaded jars, live sessions, or vanilla game data.

## Expected interfaces

- `saveExperiment(storePath, idea, packSnapshot, notes)` returns an experiment id.
- `saveBlockVolume(storePath, experimentId, seed, volumeRecord)` returns a volume id.
- `getExperiment(storePath, experimentId)` returns the full record.
- `listExperiments(storePath, filter)` returns the experiment list.
- `watchExperiments(storePath)` emits saved / updated events with sequence numbers.

## Isolation Demo

Store inspector. Focus inputs: store path, filter, experiment id, idea, pack snapshot, notes, seed, volume record. Real-data mode defaults to read-only; writes use a marked sandbox. Launch planning command: `make -C packages/datastore/experiment-store demo`.

## TODO for Phase 03

Expand this stub into a complete product spec: goals, boundaries, interface inventory, screens, Isolation Demo details, customer assumptions, validation plan, and first implementation checklist. Leave `Spec Status: unresolved`.
