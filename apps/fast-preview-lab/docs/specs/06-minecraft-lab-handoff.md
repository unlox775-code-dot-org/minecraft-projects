Depends On: 03-preview-generate-3d-png.md, 04-seed-sweep.md, 05-experiments-reopen-agent-path.md
Cross-Product Depends On:
- packages/datastore/experiment-store `01-store-library-save-get-list.md`
- apps/minecraft-lab `02-client-spectator-reopen-handoff.md`

Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:02:00Z
Product: apps/fast-preview-lab

# 06 — Minecraft Lab handoff

This run adds Open in Minecraft Lab. Fast Preview Lab confirms a saved Experiment id is durable, then hands that id and an optional seed to Minecraft Lab. This app does not start the Minecraft client.

This spec runs after Minecraft Lab exists. Minecraft Lab reads the same store. If the id is missing, Minecraft Lab says so and does not invent a different pack.

Planning names below are planning contracts, not frozen implementation APIs. Seeds are decimal strings.

## Goal

Hand the current Experiment id to Minecraft Lab so the founder can open the same world in the other app.

## Boundaries

This spec owns `handOffToMinecraftLab` and the Open in Minecraft Lab controls on Preview, Seed Sweep, and Experiments.

Neighboring products:

- `packages/datastore/experiment-store` is the authority both apps read. This app copies no pack files into Minecraft Lab.
- `apps/minecraft-lab` starts Minecraft with a saved Experiment or pack and puts the player in spectator.
- `packages/lib/minecraft-session` is Minecraft Lab’s launch package. Fast Preview Lab may deep-link into Minecraft Lab; it does not call `startMinecraftSession` on the main path.

Minecraft Lab is a neighboring app, not a library customer of Fast Preview Lab. The handoff is an Experiment id. Query string or CLI argument is an implementation detail. The id is the contract.

This app writes no session-history pointers. It reads those pointers on `getExperiment` after Minecraft Lab has recorded a session.

## Controls this spec adds

- Preview: Open in Minecraft Lab. Requires a saved Experiment id.
- Seed Sweep: Open in Minecraft Lab on the selected seed.
- Experiments: Open in Minecraft Lab hands that Experiment id to Minecraft Lab.
- Agent path: `handOffToMinecraftLab` with experiment id and optional seed.

## Operation this spec implements

| Operation | Input | Action | Output |
| --- | --- | --- | --- |
| `handOffToMinecraftLab` | experiment id, optional seed | confirm the id is durable, then give Minecraft Lab that id | Minecraft Lab open on that Experiment, or a named missing-experiment result |

Handoff contract:

1. Requires a saved Experiment id. An unsaved working pack is refused with a named “no saved Experiment yet” result. Minecraft Lab does not receive a working-folder pack in place of the saved snapshot.
2. Calls `getExperiment` to confirm the id is durable.
3. Passes `experimentId` and optional decimal-string `seed` to Minecraft Lab. Planning shape: open Minecraft Lab with `experimentId=<id>` and optional `seed=<decimal string>`.
4. Leaves pack files, idea text, and volume bytes in the store. Minecraft Lab reads them there.
5. If the id is unknown, names that id and does not invent a pack.
6. If Minecraft Lab cannot be started, names that failure and keeps the pack and seed on this app’s screen.

External event:

- `handoff-requested` — the founder asked to open an Experiment id in Minecraft Lab.

## Customer-first rules for this spec

- Handoff is accepted and finished or failed with a named reason.
- A missing id is named. This app does not invent a pack or a seed.
- The founder is never asked to launch Minecraft from this workbench.
- Background work never drops a handoff request.

## Out of scope for this spec

- Starting the Minecraft client or entering spectator from this app
- Copying pack files into Minecraft Lab
- Writing session-history pointers
- Changing Minecraft Lab itself

## Acceptance criteria

1. Open in Minecraft Lab appears on Preview, Seed Sweep, and Experiments after specs `03-`, `04-`, and `05-` exist.
2. Handoff without a saved Experiment id is refused with a named result. The working pack stays on this app’s screen.
3. Handoff with a saved Experiment id calls `getExperiment`, then opens or instructs Minecraft Lab with that id and optional seed.
4. Minecraft Lab opens the same pack snapshot and seed from the store, or names a missing id without inventing a pack.
5. If Minecraft Lab cannot be started, the failure is named and the pack and seed stay on this app’s screen.
6. This app does not call `startMinecraftSession` and does not copy pack files into Minecraft Lab.
7. The agent path can call `handOffToMinecraftLab` with no browser and prints the handed id or the named failure.
8. `handoff-requested` is emitted with the Experiment id.

## Validation

Save an Experiment, hand the id to Minecraft Lab, and confirm Minecraft Lab opens that same pack and seed, or names a missing id without inventing a pack. This spec waits until Minecraft Lab’s Fast Preview handoff stage exists.

## Resolution

Resolved on 2026-12-20. Fast Preview Lab now has Open in Minecraft Lab on Preview, Seed Sweep, and Experiments. `handOffToMinecraftLab` requires a saved Experiment id. An unsaved working pack is refused with the named result “no saved Experiment yet,” and the working pack stays on this app’s screen. A saved id is confirmed with `getExperiment`, then Minecraft Lab is opened or instructed with `experimentId=<id>` and optional decimal-string `seed`. Minecraft Lab reads the same store and loads that pack snapshot and seed. A missing id is named. This app does not invent a pack, does not copy pack files into Minecraft Lab, and does not call `startMinecraftSession`. If Minecraft Lab cannot be started, the failure is named and the pack and seed stay on this app’s screen. `handoff-requested` is emitted with the Experiment id. The agent path `make -C apps/fast-preview-lab agent ARGS="handoff --id <experimentId> --seed 42"` prints the handed id or the named failure with no browser. Overlapping handoff requests are queued. Background list refresh does not drop a handoff.

Validation: `make -C apps/fast-preview-lab test` passed 66 checks, including 8 handoff checks against the real `experiment-store` and a real Minecraft Lab process. A saved Experiment was handed to Minecraft Lab, which opened the same pack snapshot and seed `42`, including a live Chrome click of Open in Minecraft Lab on Preview, Seed Sweep, and Experiments. A missing id was named by Fast Preview Lab, and Minecraft Lab named the same miss without substituting another pack.
