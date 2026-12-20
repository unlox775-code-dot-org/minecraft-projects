#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"

PLAN_ONLY=0
PASSTHRU=()
for arg in "$@"; do
  case "$arg" in
    --plan) PLAN_ONLY=1 ;;
    *) PASSTHRU+=("$arg") ;;
  esac
done

if [[ "$PLAN_ONLY" == "1" ]]; then
  exec bash "$ROOT_DIR/docs/ai-product-slice-harness/run-phase-06-specs.sh" --plan
fi

start_phase "phase-06-first-implementation"
set_phase_context "${PASSTHRU[*]:-}"

require_phase_successes "phase-05-producer-responses" \
  "worldgen-files" \
  "chunk-sampler" \
  "minecraft-session" \
  "experiment-store" \
  "fast-preview-lab" \
  "minecraft-lab"

require_phase_ready "Phase 05 has succeeded. Phase 06 is intentionally gated for human review of the completed specs and producer responses before implementation starts."

export PHASE_CONTEXT="${PASSTHRU[*]:-}"
export HARNESS_PHASE_ALREADY_STARTED=1
exec bash "$ROOT_DIR/docs/ai-product-slice-harness/run-phase-06-specs.sh"
