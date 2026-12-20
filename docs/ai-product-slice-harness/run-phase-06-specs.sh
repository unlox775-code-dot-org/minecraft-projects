#!/usr/bin/env bash
# Phase 06 automatic runner: dependency waves of numbered specs.
# Does not start unless the caller already cleared the Phase 06 gate,
# except for --plan which only prints the graph.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HELPER_DIR="$ROOT_DIR/docs/ai-product-slice-harness"
GRAPH_PY="$HELPER_DIR/phase-06-spec-graph.py"
LAUNCH_SH="$HELPER_DIR/cursor-agent-launch.sh"
DONE_DIR="$HELPER_DIR/phase-06-done"
PLAN_ONLY=0

if [[ "${1:-}" == "--plan" ]]; then
  PLAN_ONLY=1
  shift
fi

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  cat <<'EOF'
Usage:
  bash docs/ai-product-slice-harness/run-phase-06-specs.sh --plan
  PHASE_CONFIRMED=1 bash docs/ai-product-slice-harness/run-phase-06-specs.sh

Parses Depends On declarations, refuses cycles, then runs numbered specs in
waves. Specs in the same wave have no mutual dependency and run in parallel.
Successful specs write a durable done marker under
docs/ai-product-slice-harness/phase-06-done/. A later run skips those specs
and launches only outstanding or newly added numbered specs.
EOF
  exit 0
fi

cd "$ROOT_DIR"

echo "Checking numbered-spec dependency graph..."
if ! PLAN_JSON="$(python3 "$GRAPH_PY" --root "$ROOT_DIR" --done-dir "$DONE_DIR" --json)"; then
  echo "Phase 06 refused to launch because the spec dependency graph is not runnable." >&2
  exit 2
fi

python3 "$GRAPH_PY" --root "$ROOT_DIR" --done-dir "$DONE_DIR"

if [[ "$PLAN_ONLY" == "1" ]]; then
  echo
  echo "Plan only. No Phase 06 implementation jobs were launched."
  exit 0
fi

# shellcheck source=/dev/null
source "$HELPER_DIR/subagent-runner.sh"
HARNESS_AGENT_PROVIDER=cursor
PHASE_RUN_ID="${PHASE_RUN_ID:-$(date '+%Y%m%d%H%M%S')}"
HARNESS_RUN_ID="$PHASE_RUN_ID"
export PHASE_RUN_ID HARNESS_RUN_ID HARNESS_AGENT_PROVIDER

if ! _cursor_export_api_key_from_harness_secrets; then
  echo "Phase 06 needs CURSOR_API_KEY from docs/ai-product-slice-harness/secrets.env" >&2
  exit 2
fi
export CURSOR_API_KEY

if [[ "${HARNESS_PHASE_ALREADY_STARTED:-0}" != "1" ]]; then
  start_phase "phase-06-first-implementation"
  set_phase_context "${PHASE_CONTEXT:-}"
fi

PROMPT_DIR="$HARNESS_LOG_DIR/phase-06-prompts-${PHASE_RUN_ID}"
mkdir -p "$PROMPT_DIR" "$HARNESS_STATUS_DIR" "$HARNESS_RESULT_DIR" "$HARNESS_LOG_DIR" "$DONE_DIR"

write_queued_for_plan() {
  python3 - "$PLAN_JSON" "$HARNESS_STATUS_DIR" "$HARNESS_LOG_DIR" "$HARNESS_RESULT_DIR" "$PHASE_RUN_ID" <<'PY'
import json, os, sys
plan = json.loads(sys.argv[1])
status_dir, log_dir, result_dir, run_id = sys.argv[2:6]
phase = "phase-06-first-implementation"
for wave in plan["resume_waves"]:
    for spec in wave["specs"]:
        label = spec["label"]
        artifact = f"{phase}-{run_id}-{label}"
        status_file = os.path.join(status_dir, artifact + ".status")
        log_file = os.path.join(log_dir, artifact + ".log")
        result_file = os.path.join(result_dir, artifact + ".result")
        with open(status_file, "w") as fh:
            fh.write("queued\n")
            fh.write(spec["id"] + "\n")
            fh.write(f"log: {log_file}\n")
            fh.write(f"result: {result_file}\n")
            fh.write(f"summary: Queued Phase 06 spec {spec['id']}\n")
        open(log_file, "w").write(f"Queued Phase 06 spec {spec['id']}\n")
        open(result_file, "w").close()
PY
}

write_prompt() {
  local spec_id="$1"
  local spec_path="$2"
  local product_path="$3"
  local result_file="$4"
  local prompt_file="$5"
  cat >"$prompt_file" <<EOF
You are the Phase 06 implementation agent for one numbered spec.

Product: ${product_path}
Spec: ${spec_path}

Read:
- ${spec_path}
- ${product_path}/README.md
- ${product_path}/customers/*.md
- docs/AI-PRODUCT-SLICE-HARNESS.md
- AGENTS.md

Your job:
1. Implement only ${spec_path}. Do not start later numbered specs in this product.
2. Work inside ${product_path} unless that spec explicitly requires a scoped integration edit.
3. Do not edit unrelated packages or apps.
4. Prove the spec acceptance criteria with the tests and checks the spec names.
5. Leave the spec unresolved if the work is blocked or incomplete. If the acceptance criteria pass, set Spec Status: resolved and add a Resolution section.
6. Before finishing, write this result file:
   ${result_file}

Result file format:
STATUS: succeeded|blocked|failed
SUMMARY: <one-line summary>
DETAILS:
<what you built, tests you ran, and anything left undone>
EOF
}

status_of_label() {
  local label="$1"
  local status_file="$HARNESS_STATUS_DIR/phase-06-first-implementation-${PHASE_RUN_ID}-${label}.status"
  if [[ -f "$status_file" ]]; then
    sed -n '1p' "$status_file"
  else
    echo "missing"
  fi
}

spec_already_done() {
  local spec_id="$1"
  python3 "$GRAPH_PY" --root "$ROOT_DIR" --done-dir "$DONE_DIR" --is-done "$spec_id"
}

write_done_marker() {
  local spec_id="$1"
  local label="$2"
  local marker_status="$3"
  python3 "$GRAPH_PY" --root "$ROOT_DIR" --done-dir "$DONE_DIR" \
    --write-marker "$spec_id" --marker-status "$marker_status" \
    --run-id "$PHASE_RUN_ID" --label "$label" >/dev/null
}

label_for_spec() {
  local spec_id="$1"
  python3 -c 'import json,sys; specs=json.loads(sys.argv[1]);
print(next(s["label"] for w in specs["waves"] for s in w["specs"] if s["id"]==sys.argv[2]))' "$PLAN_JSON" "$spec_id"
}

dependency_satisfied() {
  local dep_id="$1"
  if spec_already_done "$dep_id"; then
    return 0
  fi
  local dep_label
  dep_label="$(label_for_spec "$dep_id")"
  [[ "$(status_of_label "$dep_label")" == "succeeded" ]]
}

mark_skipped() {
  local spec_id="$1"
  local label="$2"
  local reason="$3"
  local artifact="phase-06-first-implementation-${PHASE_RUN_ID}-${label}"
  local status_file="$HARNESS_STATUS_DIR/${artifact}.status"
  local log_file="$HARNESS_LOG_DIR/${artifact}.log"
  local result_file="$HARNESS_RESULT_DIR/${artifact}.result"
  {
    echo "blocked"
    echo "$spec_id"
    echo "log: $log_file"
    echo "result: $result_file"
    echo "summary: $reason"
  } >"$status_file"
  echo "$reason" >>"$log_file"
  {
    echo "STATUS: blocked"
    echo "SUMMARY: $reason"
    echo "DETAILS:"
    echo "$reason"
  } >"$result_file"
  write_done_marker "$spec_id" "$label" "failed"
  echo "  $spec_id: blocked ($reason)"
}

outstanding_count="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["outstanding_count"])' "$PLAN_JSON")"
done_count="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["done_count"])' "$PLAN_JSON")"
echo "Resume filter: skip $done_count done spec(s); launch $outstanding_count outstanding spec(s)."

if [[ "$outstanding_count" == "0" ]]; then
  echo
  echo "Phase 06 per-spec results:"
  python3 - "$PLAN_JSON" <<'PY'
import json, sys
plan = json.loads(sys.argv[1])
for sid in plan["done"]:
    print(f"  {sid}: already done")
PY
  echo
  echo "Phase 06 succeeded for every numbered spec."
  exit 0
fi

write_queued_for_plan

failed=0
wave_count="$(python3 -c 'import json,sys; print(len(json.loads(sys.argv[1])["resume_waves"]))' "$PLAN_JSON")"
wave_index=1
while [[ "$wave_index" -le "$wave_count" ]]; do
  echo
  echo "Starting resume wave $wave_index of $wave_count"
  wave_specs="$(python3 -c 'import json,sys; wave=json.loads(sys.argv[1])["resume_waves"][int(sys.argv[2])-1];
print("\n".join("%s\t%s\t%s\t%s" % (s["id"], s["label"], s["path"], ",".join(s["depends_on"])) for s in wave["specs"]))' "$PLAN_JSON" "$wave_index")"

  pids=""
  labels=""
  ids=""
  while IFS=$'\t' read -r spec_id label spec_path depends; do
    [[ -z "$spec_id" ]] && continue
    if spec_already_done "$spec_id"; then
      echo "  $spec_id: already done"
      continue
    fi
    product_path="${spec_id%/*}"
    skip_reason=""
    if [[ -n "$depends" ]]; then
      IFS=',' read -r -a dep_ids <<<"$depends"
      for dep_id in "${dep_ids[@]}"; do
        if ! dependency_satisfied "$dep_id"; then
          dep_label="$(label_for_spec "$dep_id")"
          dep_status="$(status_of_label "$dep_label")"
          if spec_already_done "$dep_id"; then
            dep_status="succeeded"
          fi
          skip_reason="dependency $dep_id is $dep_status"
          break
        fi
      done
    fi
    if [[ -n "$skip_reason" ]]; then
      mark_skipped "$spec_id" "$label" "$skip_reason"
      failed=1
      continue
    fi

    artifact="phase-06-first-implementation-${PHASE_RUN_ID}-${label}"
    result_file="$HARNESS_RESULT_DIR/${artifact}.result"
    prompt_file="$PROMPT_DIR/${label}.prompt"
    write_prompt "$spec_id" "$spec_path" "$product_path" "$result_file" "$prompt_file"
    echo "launching $spec_id"
    (
      export HARNESS_SKIP_START_PHASE=1
      export HARNESS_PHASE="phase-06-first-implementation"
      export PHASE_RUN_ID HARNESS_RUN_ID CURSOR_API_KEY HARNESS_AGENT_PROVIDER
      bash "$LAUNCH_SH" \
        --phase "phase-06-first-implementation" \
        --label "$label" \
        --status-label "$spec_id" \
        --prompt-file "$prompt_file"
    ) &
    pids="$pids $!"
    labels="$labels $label"
    ids="$ids $spec_id"
  done <<<"$wave_specs"

  # Wait for the wave, reporting each spec as its process exits.
  # bash 3.2 has no wait -n, so poll finished children.
  remaining_pids="$pids"
  remaining_labels="$labels"
  remaining_ids="$ids"
  while [[ -n "${remaining_pids// /}" ]]; do
    new_pids=""
    new_labels=""
    new_ids=""
    set -- $remaining_pids
    pid_list=("$@")
    set -- $remaining_labels
    label_list=("$@")
    set -- $remaining_ids
    id_list=("$@")
    idx=0
    while [[ "$idx" -lt "${#pid_list[@]}" ]]; do
      pid="${pid_list[$idx]}"
      label="${label_list[$idx]}"
      spec_id="${id_list[$idx]}"
      if kill -0 "$pid" 2>/dev/null; then
        new_pids="$new_pids $pid"
        new_labels="$new_labels $label"
        new_ids="$new_ids $spec_id"
      else
        wait "$pid" || true
        spec_status="$(status_of_label "$label")"
        result_file="$HARNESS_RESULT_DIR/phase-06-first-implementation-${PHASE_RUN_ID}-${label}.result"
        if [[ "$spec_status" != "succeeded" && -f "$result_file" ]]; then
          result_status="$(sed -n '1p' "$result_file" | tr -d '\r')"
          if [[ "$result_status" == "STATUS: succeeded" ]]; then
            spec_status="succeeded"
          fi
        fi
        echo "  $spec_id: $spec_status"
        if [[ "$spec_status" == "succeeded" ]]; then
          write_done_marker "$spec_id" "$label" "succeeded"
        else
          write_done_marker "$spec_id" "$label" "failed"
          failed=1
        fi
      fi
      idx=$((idx + 1))
    done
    remaining_pids="$new_pids"
    remaining_labels="$new_labels"
    remaining_ids="$new_ids"
    if [[ -n "${remaining_pids// /}" ]]; then
      sleep 1
    fi
  done

  wave_index=$((wave_index + 1))
done

echo
echo "Phase 06 per-spec results:"
python3 - "$PLAN_JSON" "$HARNESS_STATUS_DIR" "$PHASE_RUN_ID" "$DONE_DIR" "$GRAPH_PY" "$ROOT_DIR" <<'PY'
import json, os, subprocess, sys
plan = json.loads(sys.argv[1])
status_dir, run_id, done_dir, graph_py, root = sys.argv[2:7]
phase = "phase-06-first-implementation"
done = set(plan["done"])
for wave in plan["waves"]:
    for spec in wave["specs"]:
        sid = spec["id"]
        already = subprocess.call(
            [sys.executable, graph_py, "--root", root, "--done-dir", done_dir, "--is-done", sid],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ) == 0
        if sid in done:
            print(f"  {sid}: already done")
            continue
        path = os.path.join(status_dir, f"{phase}-{run_id}-{spec['label']}.status")
        status = "missing"
        if os.path.exists(path):
            with open(path) as fh:
                status = fh.readline().strip() or "missing"
        if already and status == "succeeded":
            print(f"  {sid}: succeeded")
        else:
            print(f"  {sid}: {status}")
PY

echo
if [[ "$failed" == "0" ]]; then
  echo "Phase 06 succeeded for every numbered spec."
  exit 0
fi
echo "Phase 06 finished with one or more failed, blocked, or skipped specs."
exit 1
