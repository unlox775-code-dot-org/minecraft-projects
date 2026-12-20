#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"

start_phase "phase-04-customer-requests"
set_phase_context "$*"

require_phase_successes "phase-03-product-specs" \
  "worldgen-files" \
  "chunk-sampler" \
  "minecraft-session" \
  "experiment-store" \
  "fast-preview-lab" \
  "minecraft-lab"

enqueue_customer_request_agent "packages/lib/chunk-sampler" "packages/lib/worldgen-files" "chunk-sampler"
enqueue_customer_request_agent "packages/lib/minecraft-session" "packages/lib/worldgen-files" "minecraft-session"
enqueue_customer_request_agent "packages/datastore/experiment-store" "packages/lib/worldgen-files" "experiment-store"
enqueue_customer_request_agent "apps/fast-preview-lab" "packages/lib/worldgen-files" "fast-preview-lab"
enqueue_customer_request_agent "apps/minecraft-lab" "packages/lib/worldgen-files" "minecraft-lab"
enqueue_customer_request_agent "packages/datastore/experiment-store" "packages/lib/chunk-sampler" "experiment-store"
enqueue_customer_request_agent "apps/fast-preview-lab" "packages/lib/chunk-sampler" "fast-preview-lab"
enqueue_customer_request_agent "apps/minecraft-lab" "packages/lib/minecraft-session" "minecraft-lab"
enqueue_customer_request_agent "apps/fast-preview-lab" "packages/datastore/experiment-store" "fast-preview-lab"
enqueue_customer_request_agent "apps/minecraft-lab" "packages/datastore/experiment-store" "minecraft-lab"
enqueue_isolation_demo_request_agent "packages/lib/worldgen-files"
enqueue_isolation_demo_request_agent "packages/lib/chunk-sampler"
enqueue_isolation_demo_request_agent "packages/lib/minecraft-session"
enqueue_isolation_demo_request_agent "packages/datastore/experiment-store"

run_enqueued_agents_in_parallel
# run_enqueued_agents_one_at_a_time
