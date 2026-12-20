#!/usr/bin/env bash
# Report local cursor-agent harness status files.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=/dev/null
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"

usage() {
  cat <<'EOF'
Usage:
  cursor-agent-status.sh [--wait] [--phase PHASE] [status-file...]

Local cursor-agent jobs write their own status files when the process exits.
This command prints those files. --wait re-reads until no matching job is
still running.

  --wait         Re-read until matching jobs are terminal
  --phase NAME   Limit to status files for one phase

Environment:
  HARNESS_CURSOR_POLL_SECONDS   default 15
  HARNESS_CURSOR_WAIT_TIMEOUT   seconds; 0 means no limit
EOF
}

WAIT=0
PHASE=""
FILES=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --wait)
      WAIT=1
      shift
      ;;
    --phase)
      PHASE="$2"
      shift 2
      ;;
    --agent-id)
      echo "Local cursor-agent jobs have no Cloud Agents id. Omit --agent-id." >&2
      exit 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      FILES+=("$1")
      shift
      ;;
  esac
done

collect_cursor_status_files() {
  local file provider current
  HARNESS_CURSOR_STATUS_FILES=()
  shopt -s nullglob
  local candidates=()
  if [[ "${#FILES[@]}" -gt 0 ]]; then
    candidates=("${FILES[@]}")
  elif [[ -n "$PHASE" ]]; then
    candidates=("$HARNESS_STATUS_DIR/${PHASE}-"*.status)
  else
    candidates=("$HARNESS_STATUS_DIR/"*.status)
  fi

  for file in "${candidates[@]}"; do
    if [[ ! -f "$file" ]]; then
      echo "missing status file: $file" >&2
      continue
    fi
    provider="$(_cursor_read_status_field "$file" "provider")"
    current="$(sed -n '1p' "$file")"
    if [[ "$provider" != "cursor" ]]; then
      continue
    fi
    case "$current" in
      running|launched)
        HARNESS_CURSOR_STATUS_FILES+=("$file")
        ;;
    esac
  done
}

print_all() {
  local file provider current
  local found=0
  shopt -s nullglob
  local candidates=()
  if [[ "${#FILES[@]}" -gt 0 ]]; then
    candidates=("${FILES[@]}")
  elif [[ -n "$PHASE" ]]; then
    candidates=("$HARNESS_STATUS_DIR/${PHASE}-"*.status)
  else
    candidates=("$HARNESS_STATUS_DIR/"*.status)
  fi

  for file in "${candidates[@]}"; do
    if [[ ! -f "$file" ]]; then
      echo "missing status file: $file" >&2
      continue
    fi
    provider="$(_cursor_read_status_field "$file" "provider")"
    if [[ "$provider" != "cursor" ]]; then
      continue
    fi
    found=1
    current="$(sed -n '1p' "$file")"
    echo "$file: $current"
  done

  if [[ "$found" == "0" ]]; then
    echo "No Cursor harness jobs found."
  fi
}

if [[ "$WAIT" != "1" ]]; then
  print_all
  exit 0
fi

interval="${HARNESS_CURSOR_POLL_SECONDS:-15}"
timeout="${HARNESS_CURSOR_WAIT_TIMEOUT:-0}"
start="$(date +%s)"

while true; do
  collect_cursor_status_files
  if [[ "${#HARNESS_CURSOR_STATUS_FILES[@]}" -eq 0 ]]; then
    echo "All known local Cursor harness jobs are terminal."
    exit 0
  fi
  now="$(date +%s)"
  elapsed=$((now - start))
  if [[ "$timeout" -gt 0 && "$elapsed" -ge "$timeout" ]]; then
    echo "Timed out after ${elapsed}s with ${#HARNESS_CURSOR_STATUS_FILES[@]} Cursor job(s) still running." >&2
    exit 1
  fi
  echo "Waiting ${interval}s for ${#HARNESS_CURSOR_STATUS_FILES[@]} Cursor job(s)..."
  sleep "$interval"
done
