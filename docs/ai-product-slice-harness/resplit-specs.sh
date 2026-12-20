#!/usr/bin/env bash
# Split the six annotated Alternative B specs into numbered smaller specs.
# Launches one local cursor-agent job per product, in parallel, with file-level
# isolation. Does not start Phase 06.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=/dev/null
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"

HARNESS_AGENT_PROVIDER=cursor
PHASE_RUN_ID="${PHASE_RUN_ID:-$(date '+%Y%m%d%H%M%S')}"
HARNESS_RUN_ID="$PHASE_RUN_ID"
export PHASE_RUN_ID HARNESS_RUN_ID

if ! _cursor_export_api_key_from_harness_secrets; then
  echo "resplit-specs needs CURSOR_API_KEY from docs/ai-product-slice-harness/secrets.env" >&2
  exit 2
fi

PRODUCTS=(
  "packages/lib/worldgen-files|20261219180913-initial-worldgen-files.md|worldgen-files"
  "packages/lib/chunk-sampler|20261219180913-initial-chunk-sampler.md|chunk-sampler"
  "packages/lib/minecraft-session|20261219180913-initial-minecraft-session.md|minecraft-session"
  "packages/datastore/experiment-store|20261219180913-initial-experiment-store.md|experiment-store"
  "apps/fast-preview-lab|20261219180913-initial-fast-preview-lab.md|fast-preview-lab"
  "apps/minecraft-lab|20261219180913-initial-minecraft-lab.md|minecraft-lab"
)

usage() {
  cat <<'EOF'
Usage:
  bash docs/ai-product-slice-harness/resplit-specs.sh

Launches six local cursor-agent jobs in parallel, one per annotated spec.
Each job may edit only that product's docs/specs/ folder, plus its own
harness result file. Waits for all six jobs and prints per-spec success
or failure. Does not start Phase 06.
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

start_phase "resplit-specs"

# Write queued status files before the parallel launches so make watch can
# see the six jobs immediately. Local cursor-agent jobs then overwrite these
# files with running / succeeded / failed as each process starts and exits.
for entry in "${PRODUCTS[@]}"; do
  IFS='|' read -r product_path spec_name label <<<"$entry"
  _write_queued_status "$label" "$product_path" "Queued local cursor-agent resplit for $product_path."
done

ALLOWED_PREFIXES=()
for entry in "${PRODUCTS[@]}"; do
  IFS='|' read -r product_path _spec_name _label <<<"$entry"
  ALLOWED_PREFIXES+=("$product_path/docs/specs/")
done

snapshot_paths() {
  git -C "$ROOT_DIR" status --porcelain=v1 -uall | awk '{ print substr($0, 4) }' | sed 's/.* -> //'
}

path_fingerprint() {
  local path="$1"
  local full="$ROOT_DIR/$path"
  if [[ -f "$full" ]]; then
    shasum -a 256 "$full" | awk '{ print $1 }'
  elif [[ -L "$full" ]]; then
    printf 'symlink:%s' "$(readlink "$full")"
  elif [[ -d "$full" ]]; then
    printf 'dir'
  else
    printf 'missing'
  fi
}

is_allowed_change() {
  local path="$1"
  local prefix
  case "$path" in
    subagents/logs/*|subagents/status/*|subagents/results/*) return 0 ;;
  esac
  for prefix in "${ALLOWED_PREFIXES[@]}"; do
    case "$path" in
      "$prefix"*) return 0 ;;
    esac
  done
  return 1
}

write_job_prompt() {
  local product_path="$1"
  local spec_name="$2"
  local result_file="$3"
  local spec_rel="$product_path/docs/specs/$spec_name"
  local specs_rel="$product_path/docs/specs"

  cat <<EOF
You are the spec-resplit agent for ${product_path}.

Read:
- ${spec_rel}
- ${product_path}/README.md
- ${product_path}/customers/*.md
- docs/AI-PRODUCT-SLICE-HARNESS.md
- AGENTS.md

The file ${spec_rel} is annotated at the top with a split-instruction block.
That combined spec will not be built as-is.

Your job:
1. Rewrite ${spec_rel} into the set of numbered smaller specs declared in its split-instruction block.
2. Create new files in ${specs_rel}/ whose names start with a numeric prefix such as 01-, 02-, 03-, so sorting by filename gives build order.
3. At the top of each new spec, declare dependencies on other specs by filename. Use a line such as:
   Depends On: none
   or
   Depends On: 01-example.md, 02-example.md
   Cross-product dependencies must also name the other product path and the depended-on spec filename when that filename is known. If the other product has not been split yet, name the product and the stage, and say the filename will be the numbered spec from that product.
4. Each new spec must be small enough for one confident implementation run and must include explicit acceptance criteria.
5. Copy the relevant contract details from the combined spec into the numbered specs. Do not drop required behavior; split it.
6. Keep each new spec's metadata:
   Spec Status: unresolved
   Spec Type: work-order
   Created: <ISO timestamp>
   Product: ${product_path}
7. After the numbered specs exist, replace ${spec_rel} with a short resolved index that lists the new numbered filenames. Set that index file to Spec Status: resolved. Do not leave the combined document as an unresolved implementation work order.
8. Edit only files under ${specs_rel}/, plus this result file:
   ${result_file}
9. Do not edit any other product, package, app, Makefile, harness script, or customer document.
10. Do not implement product code. Do not run make phase-6 or any Phase 06 build.
11. Before finishing, write the result file in this exact format:
STATUS: succeeded|blocked|failed
SUMMARY: <one-line summary>
DETAILS:
<list the numbered spec files you wrote, their Depends On lines, and anything left undone>

If you cannot finish, leave STATUS: blocked or STATUS: failed and explain why.
EOF
}

run_one_job() {
  local product_path="$1"
  local spec_name="$2"
  local label="$3"
  local spec_rel="$product_path/docs/specs/$spec_name"
  local prompt result_file artifact_name

  if [[ ! -f "$ROOT_DIR/$spec_rel" ]]; then
    echo "missing spec: $spec_rel" >&2
    return 1
  fi

  artifact_name="$(_artifact_name "$label")"
  result_file="$HARNESS_RESULT_DIR/${artifact_name}.result"
  prompt="$(write_job_prompt "$product_path" "$spec_name" "$result_file")"
  if ! _cursor_export_api_key_from_harness_secrets; then
    echo "missing CURSOR_API_KEY for $label" >&2
    return 1
  fi
  export CURSOR_API_KEY
  _run_cursor_agent "$label" "$product_path" "$prompt"
}

validate_product_split() {
  local product_path="$1"
  local spec_name="$2"
  local specs_dir="$ROOT_DIR/$product_path/docs/specs"
  local original="$specs_dir/$spec_name"
  local numbered=()
  local spec_file status depends
  local failed=0

  shopt -s nullglob
  numbered=("$specs_dir"/[0-9][0-9]-*.md)
  if [[ "${#numbered[@]}" -eq 0 ]]; then
    echo "  no numbered specs found in $product_path/docs/specs"
    return 1
  fi

  for spec_file in "${numbered[@]}"; do
    depends="$(awk 'BEGIN { found=0 } tolower($0) ~ /^depends on:/ { print; found=1; exit }' "$spec_file")"
    if [[ -z "$depends" ]]; then
      echo "  missing Depends On line: ${spec_file#$ROOT_DIR/}"
      failed=1
    fi
    status="$(awk -F: 'tolower($1) == "spec status" { gsub(/^[ \t]+|[ \t]+$/, "", $2); print tolower($2); exit }' "$spec_file")"
    if [[ "$status" != "unresolved" ]]; then
      echo "  numbered spec is not unresolved: ${spec_file#$ROOT_DIR/} ($status)"
      failed=1
    fi
  done

  if [[ -f "$original" ]]; then
    status="$(awk -F: 'tolower($1) == "spec status" { gsub(/^[ \t]+|[ \t]+$/, "", $2); print tolower($2); exit }' "$original")"
    if [[ "$status" == "unresolved" ]]; then
      echo "  original combined spec is still unresolved: $product_path/docs/specs/$spec_name"
      failed=1
    fi
  fi

  [[ "$failed" == "0" ]]
}

echo "Resplit specs: six local cursor-agent jobs, parallel, file-isolated."
echo "This target does not start Phase 06."
echo

before_paths="$(snapshot_paths || true)"
before_fingerprints=""
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  if ! is_allowed_change "$path"; then
    before_fingerprints+="$path"$'\t'"$(path_fingerprint "$path")"$'\n'
  fi
done <<<"$before_paths"

pids=()
labels=()
for entry in "${PRODUCTS[@]}"; do
  IFS='|' read -r product_path spec_name label <<<"$entry"
  echo "launching $label"
  run_one_job "$product_path" "$spec_name" "$label" &
  pids+=("$!")
  labels+=("$label")
done

job_failed=0
index=0
for pid in "${pids[@]}"; do
  if ! wait "$pid"; then
    job_failed=1
  fi
  index=$((index + 1))
done

echo
echo "All six resplit jobs have finished. Checking isolation and numbered specs."
echo

after_paths="$(snapshot_paths || true)"
isolation_failed=0
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  if printf '%s\n' "$before_paths" | grep -Fxq "$path"; then
    continue
  fi
  if ! is_allowed_change "$path"; then
    echo "isolation violation: $path"
    isolation_failed=1
  fi
done <<<"$after_paths"

# Catch modifications to files that were already dirty before the run.
# Pre-existing dirty harness files are allowed to stay dirty; only a content
# change during this run is an isolation violation.
while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  if ! is_allowed_change "$path"; then
    before_fp="$(printf '%s' "$before_fingerprints" | awk -F '\t' -v wanted="$path" '$1 == wanted { print $2; exit }')"
    after_fp="$(path_fingerprint "$path")"
    if [[ -n "$before_fp" && "$before_fp" != "$after_fp" ]]; then
      echo "isolation violation: modified $path"
      isolation_failed=1
    elif [[ -z "$before_fp" ]] && ! git -C "$ROOT_DIR" diff --quiet -- "$path" 2>/dev/null; then
      echo "isolation violation: modified $path"
      isolation_failed=1
    fi
  fi
done < <(git -C "$ROOT_DIR" diff --name-only; git -C "$ROOT_DIR" diff --name-only --cached)

overall=0
echo "Per-spec results:"
for entry in "${PRODUCTS[@]}"; do
  IFS='|' read -r product_path spec_name label <<<"$entry"
  artifact_name="$(_artifact_name "$label")"
  status_file="$HARNESS_STATUS_DIR/${artifact_name}.status"
  result_file="$HARNESS_RESULT_DIR/${artifact_name}.result"
  agent_status="missing"
  if [[ -f "$status_file" ]]; then
    agent_status="$(sed -n '1p' "$status_file")"
  fi

  split_ok=0
  if validate_product_split "$product_path" "$spec_name"; then
    split_ok=1
  fi

  if [[ "$agent_status" == "succeeded" && "$split_ok" == "1" && "$isolation_failed" == "0" ]]; then
    echo "  $label: succeeded"
  else
    echo "  $label: failed (agent=$agent_status, split_ok=$split_ok, isolation_ok=$([[ "$isolation_failed" == "0" ]] && echo 1 || echo 0))"
    if [[ -f "$result_file" ]]; then
      echo "    result: ${result_file#$ROOT_DIR/}"
    fi
    overall=1
  fi
done

if [[ "$isolation_failed" != "0" ]]; then
  echo
  echo "File isolation failed: a job edited a path outside its product docs/specs folder."
  overall=1
fi

if [[ "$job_failed" != "0" ]]; then
  overall=1
fi

echo
if [[ "$overall" == "0" ]]; then
  echo "resplit-specs succeeded for all six products."
else
  echo "resplit-specs finished with one or more failures."
fi

exit "$overall"
