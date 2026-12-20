Spec Status: resolved
Spec Type: initial-product-spec
Created: 2026-12-20T02:09:13Z
Product: packages/lib/minecraft-session

# minecraft-session initial spec index

The combined initial product spec was split before implementation. It is not an implementation work order. Build the numbered specs below in filename order.

## Numbered specs

1. [01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md](01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md) — shared cache, `prepareRuntime`, EULA, and server start/stop/logs. Depends On: none. Cross-product Depends On: `packages/lib/chunk-sampler` `01-runtime-cache-and-volume-format.md`.
2. [02-pack-preflight-copy-seed-hash-reopen.md](02-pack-preflight-copy-seed-hash-reopen.md) — pack preflight/copy and seed/hash reopen checks. Depends On: `01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md`. Cross-product Depends On: `packages/lib/worldgen-files` `01-vanilla-cache-list-read-explain-inspect.md`.
3. [03-client-window.md](03-client-window.md) — client window. Depends On: `01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md`, `02-pack-preflight-copy-seed-hash-reopen.md`.
4. [04-spectator-and-capture-session-view.md](04-spectator-and-capture-session-view.md) — spectator and `captureSessionView`. Depends On: `03-client-window.md`.
5. [05-supervisor-reattach-fault-injection-isolation-demo-soak.md](05-supervisor-reattach-fault-injection-isolation-demo-soak.md) — supervisor reattach, fault injection, Isolation Demo, and soak. Depends On: `01-shared-cache-prepare-runtime-eula-server-start-stop-logs.md`, `02-pack-preflight-copy-seed-hash-reopen.md`, `03-client-window.md`, `04-spectator-and-capture-session-view.md`.

## Resolution

Split completed. Each numbered spec is `Spec Status: unresolved` and is the implementation work order for its slice. This index stays resolved so the combined document is not built as-is.
