#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"

start_phase "phase-05-producer-responses"
set_phase_context "$*"

require_phase_successes "phase-04-customer-requests" \
  "chunk-sampler-uses-worldgen-files" \
  "minecraft-session-uses-worldgen-files" \
  "experiment-store-uses-worldgen-files" \
  "fast-preview-lab-uses-worldgen-files" \
  "minecraft-lab-uses-worldgen-files" \
  "experiment-store-uses-chunk-sampler" \
  "fast-preview-lab-uses-chunk-sampler" \
  "minecraft-lab-uses-minecraft-session" \
  "fast-preview-lab-uses-experiment-store" \
  "minecraft-lab-uses-experiment-store" \
  "worldgen-files-isolation-demo" \
  "chunk-sampler-isolation-demo" \
  "minecraft-session-isolation-demo" \
  "experiment-store-isolation-demo"

enqueue_producer_response_agent "packages/lib/worldgen-files"
enqueue_producer_response_agent "packages/lib/chunk-sampler"
enqueue_producer_response_agent "packages/lib/minecraft-session"
enqueue_producer_response_agent "packages/datastore/experiment-store"
enqueue_producer_response_agent "apps/fast-preview-lab"
enqueue_producer_response_agent "apps/minecraft-lab"

run_enqueued_agents_in_parallel
# run_enqueued_agents_one_at_a_time
