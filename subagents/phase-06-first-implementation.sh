#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"

start_phase "phase-06-first-implementation"
set_phase_context "$*"

require_phase_successes "phase-05-producer-responses" \
  "worldgen-files" \
  "chunk-sampler" \
  "minecraft-session" \
  "experiment-store" \
  "fast-preview-lab" \
  "minecraft-lab"

require_phase_ready "Phase 05 has succeeded. Phase 06 is intentionally gated for human review of the completed specs and producer responses before implementation starts."

enqueue_first_implementation_agent "packages/lib/worldgen-files"
enqueue_first_implementation_agent "packages/lib/chunk-sampler"
enqueue_first_implementation_agent "packages/lib/minecraft-session"
enqueue_first_implementation_agent "packages/datastore/experiment-store"
enqueue_first_implementation_agent "apps/fast-preview-lab"
enqueue_first_implementation_agent "apps/minecraft-lab"

# Phase 06 defaults to dependency order so downstream products can use upstream outputs.
# run_enqueued_agents_in_parallel
run_enqueued_agents_one_at_a_time
