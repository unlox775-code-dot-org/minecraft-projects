Depends On: 01-runtime-cache-and-volume-format.md, 02-generate-block-volume.md, 03-sweep-queue-hold-cancel-events.md, 04-isolation-demo-and-demo-agent.md
Cross-Product Depends On: none
Spec Status: resolved
Spec Type: work-order
Created: 2026-12-20T05:01:48Z
Product: packages/lib/chunk-sampler

# 05 — Soak, and client/spectator checks this package owns

This work order proves the customer-first contract under a long run, with background cleanup, across the real package boundary. It depends on the library and Isolation Demo from specs `01-` through `04-`.

This package does not start a Minecraft client, open a dedicated-server play session, or enter spectator. Those jobs belong to `packages/lib/minecraft-session` and `apps/minecraft-lab`. This spec records that ownership and keeps only the checks this package actually owns.

## Goal of this spec

Prove that accepted generate and sweep work is delivered under load:

- every accepted request finishes as a Block Volume or a named failure;
- background cache cleanup never drops a request or an unreceived volume;
- sweep sequence gaps stay visible;
- the Block Volume is Minecraft’s generator output at generation depth `blocks`, so a later Minecraft Lab open can compare the same pack, seed, and region.

Isolated unit tests against fakes are not enough.

## What this package owns

- No-window generation through Minecraft’s generator.
- Delivery of every accepted generate or sweep request.
- Hold of finished volumes until the caller has received them.
- `.chunkvol` files the caller can reopen with no JDK.
- The Isolation Demo and `demo-agent` as the factory-floor proof.

## What this package does not own

- Starting a Minecraft client window.
- Entering spectator or capturing a spectator view.
- Starting a dedicated server session for play.
- Minecraft Lab screens, history, or Fast Preview handoff.

The split-instruction stages named Client and Spectator as possible later specs. This package’s product contract forbids those jobs here. Specs `01-` through `04-` already require generation with no client window. This spec does not add a client or spectator implementation.

## Later cross-product comparison this package must be ready for

Validation from the original product contract:

> The same pack and seed, opened later in Minecraft Lab, match the Block Volume for the same region at generation depth `blocks`. A mismatch is a failed validation.

That comparison needs Minecraft Lab and minecraft-session after those products exist. This package’s owned part is:

1. Produce the Block Volume with Minecraft’s generator, no client window, generation depth `blocks`.
2. Keep the volume identity: pack folder, `packContentHash`, seed as a decimal string, region, generation depth, and block ids.
3. If a later Minecraft Lab or minecraft-session comparison finds a mismatch for the same pack, seed, and region, this package’s generate is the failed side unless the other product loaded a different pack hash or seed.

Until those other numbered specs exist, this spec still requires a local proof that generation used Minecraft’s generator: the generator process ran, no client window opened, and the returned grid is the region cut from that generated land. Do not substitute a fake terrain generator for that proof when a ready runtime is available.

## Customer-first soak contract

- A generate or sweep request is accepted, queued, and finished or failed with a named reason.
- Callers do not serialize.
- Background cache cleanup, scratch-world deletion, and log rotation never reject a customer request and never discard a finished Block Volume the caller has not yet taken. They never delete or rewrite a caller-chosen `.chunkvol` file.
- Transient failures retry with backoff bounded by time, not by a count of one.
- Permanent loss of an accepted request is forbidden. If a request cannot finish, the named failure is the delivery.
- Sweep results keep seed ids and sequence numbers. A missing seed stays visible.
- Volume-file reads overlap with generation and with other reads.

## Soak run

Run a long sequence of real library calls, not fakes:

1. Ready runtime, fixture pack and at least one real pack when a real pack folder is available.
2. Repeated `generateBlockVolume` and `sweepSeeds` with overlapping callers. Callers do not serialize.
3. Cache cleanup and scratch-world deletion running in the background during generate and sweep.
4. Concurrent `readVolumeFile` of caller-chosen `.chunkvol` files, including the fixture volume and files written during the run.
5. Hold: leave some finished volumes unreleased while later generates run. Those volumes stay available.
6. Cancel some sweeps mid-run. Finished seeds stay available. Cancelled remaining seeds stay labeled cancelled.
7. Force at least one generator crash and one transient cache-busy condition. Time-bounded retry either succeeds or returns a named transient-exhausted failure. The request record remains readable.
8. Include seed `"9007199254740993"` in at least one generate or sweep so the decimal-string contract survives the long run.
9. Subscribe to `generationEvents`. Confirm sequence numbers start at `1` and increase by one. Inject or observe a gap and confirm the missing range is named.
10. After the run, every accepted request id is readable through `getGenerationRequest` as finished, failed, or cancelled. No accepted request disappears.

Duration: long enough to cover many queue cycles, at least one full eight-seed sweep repeated, and background cleanup overlapping customer work. Record request counts, delivered volumes, named failures, and any gap. A dropped accepted request fails the soak.

The Isolation Demo and `demo-agent` are not required as the soak driver. The soak calls the public library. After the soak, `demo-agent generate` still writes a `.chunkvol` and prints a summary.

## Store read path under soak

experiment-store’s first save path still needs:

- `readVolumeFile` of the fixture volume with no JDK;
- truncated file `invalid-volume`;
- scratch world `not-a-volume-file`;
- two concurrent reads succeed;
- a copied fixture keeps the same summary and `contentHash`.

Those checks first appear in spec `01-`. This soak repeats them while generate, sweep, and cache cleanup are running.

## Acceptance criteria

1. **Depends on 01–04.** Runtime, generate, sweep/queue/hold/events, and Isolation Demo / `demo-agent` still pass.
2. **Customer-first soak.** A long run of generate and sweep calls, with cache cleanup in the background, delivers every accepted request as a volume or a named failure. No accepted request disappears.
3. **Background yield under soak.** Cleanup during generate does not reject the generate call and does not discard a finished volume the caller has not taken. Concurrent `readVolumeFile` of a caller-chosen `.chunkvol` still succeeds.
4. **Hold under soak.** Unreleased finished volumes stay available while later generates run. Release before delivery still returns `volume-not-delivered`.
5. **Sweep completeness under soak.** Sweep sequence numbers stay `1..N`. A failed seed names pack, seed, and region. Other seeds still finish. Cancel leaves finished seeds available.
6. **Transient retry under soak.** A forced generator crash retries with time-bounded backoff, then either succeeds or returns a named transient-exhausted failure. The request record remains readable.
7. **Event gap under soak.** A subscriber that skips a sequence number can detect the gap. The first event sequence number is `1`.
8. **64-bit seed under soak.** Seed `"9007199254740993"` survives generate or sweep, `readVolumeFile`, and `summarizeBlockVolume` unchanged as a decimal string.
9. **Store read path under soak.** Fixture read with no JDK, truncated `invalid-volume`, scratch-world `not-a-volume-file`, concurrent reads, and copied-fixture hash stability all succeed while generation is running.
10. **No client window.** Soak generation does not open a Minecraft client window.
11. **Minecraft’s generator.** When the runtime is ready, soak volumes come from Minecraft’s generator at depth `blocks`. A fake terrain substitute fails this spec.
12. **Client and spectator.** This package does not implement client start or spectator. Those checks belong to `packages/lib/minecraft-session` `03-client-window.md` and `04-spectator-and-capture-session-view.md`, and to `apps/minecraft-lab` `02-client-spectator-reopen-handoff.md`. This spec’s owned check is that the Block Volume identity is complete enough for that later comparison.
13. **Agent path after soak.** `demo-agent generate` still writes a `.chunkvol` file and prints a summary without opening a browser.
14. Leave this spec `Spec Status: unresolved` until implementation and the acceptance criteria above have passed. Then mark it resolved and add a Resolution section.

## Out of scope for this spec

- Implementing a Minecraft client window.
- Implementing spectator or `captureSessionView`.
- Minecraft Lab UI, session history, or Fast Preview handoff screens.
- Saving experiments.
- Interactive 3D orbit drawing.
- Redistributing Minecraft game files.

## Resolution

Resolved on 2026-12-20 after proving the customer-first soak and the generator-output checks this package owns in `packages/lib/chunk-sampler`.

The soak calls the public library, not fakes. `test/soak-acceptance.js` runs overlapping `generateBlockVolume` and `sweepSeeds` against a ready Minecraft 26.4.1 runtime, the fixture pack, a real pack folder copied onto disk, and vanilla token `vanilla:26.4.1`. Cache cleanup and scratch-world deletion run in the background. Concurrent `readVolumeFile` of caller-chosen `.chunkvol` files continues during that cleanup. Finished volumes stay held until receipt. Release before delivery still returns `volume-not-delivered`. Sweep sequence numbers stay `1..N`. A failed seed names pack, seed, and region. Cancel leaves finished seeds available. A forced generator crash and a forced cache-busy condition retry with time-bounded backoff, then succeed or return a named transient-exhausted failure, and the request record stays readable. Seed `"9007199254740993"` survives generate, `readVolumeFile`, and `summarizeBlockVolume`. Event sequence numbers start at `1` and a skipped number names the missing range. After the run, every accepted request id is readable as finished, failed, or cancelled.

The soak found two cleanup races and closed them: background cleanup now skips a scratch world that still belongs to an in-flight generate, including a generate in another process on the same cache, and `yieldToCustomerOps` re-checks customer work after a wakeup. This package still does not start a Minecraft client, open spectator, or implement `captureSessionView`. Soak volumes carry pack folder, `packContentHash`, decimal-string seed, region, generation depth `blocks`, and block ids for the later Minecraft Lab comparison.

Validation: `make -C packages/lib/chunk-sampler soak` — 2 tests, 2 passed. Soak report: 36 accepted requests, 24 delivered volumes, 6 named failures, event gap `2`. `make -C packages/lib/chunk-sampler test` — 45 tests, 45 passed, 0 skipped. After the soak, `demo-agent generate` wrote a `.chunkvol` file and printed a summary with no browser. Generator telemetry recorded `server.jar` with `nogui`. No Minecraft client window was opened by this package.

1. Specs `01-` through `04-` runtime, generate, sweep/queue/hold/events, and Isolation Demo / `demo-agent` still passed.
2. The long generate/sweep run delivered every accepted request as a volume or a named failure. No accepted request disappeared.
3. Background cleanup during generate did not reject the call, did not discard an unreceived volume, and concurrent `readVolumeFile` of a caller-chosen `.chunkvol` succeeded.
4. Unreleased finished volumes stayed available while later generates ran. Release before delivery returned `volume-not-delivered`.
5. Sweep sequence numbers stayed `1..N`. A failed seed named pack, seed, and region. Other seeds finished. Cancel left finished seeds available.
6. A forced generator crash retried with time-bounded backoff and then succeeded. A crash that exhausted the time budget returned transient `generator-crash`. A forced cache-busy condition retried, then succeeded or returned transient `io-busy`. Request records stayed readable.
7. The first event sequence number was `1`. A skipped sequence named the missing range.
8. Seed `"9007199254740993"` survived generate, `readVolumeFile`, and `summarizeBlockVolume` as a decimal string.
9. Store read path checks succeeded while generation was running: fixture read with no JDK, truncated `invalid-volume`, scratch-world `not-a-volume-file`, concurrent reads, and copied-fixture hash stability.
10. Soak generation did not open a Minecraft client window.
11. Soak volumes came from Minecraft’s generator at depth `blocks`.
12. This package does not implement client start or spectator. Block Volume identity is complete enough for the later Minecraft Lab comparison.
13. `demo-agent generate` after the soak wrote a `.chunkvol` file and printed a summary without opening a browser.
