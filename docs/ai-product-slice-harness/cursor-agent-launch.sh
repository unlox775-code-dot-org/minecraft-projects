#!/usr/bin/env bash
# Launch one local cursor-agent job with a prompt file or stdin.
# Intended for Grok Bot / humans. Phase scripts use the same provider via make phase-*.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=/dev/null
source "$ROOT_DIR/docs/ai-product-slice-harness/subagent-runner.sh"
HARNESS_AGENT_PROVIDER=cursor

usage() {
  cat <<'EOF'
Usage:
  cursor-agent-launch.sh --prompt-file PATH [--label RUN-LABEL] [--status-label TEXT]
  cursor-agent-launch.sh --label RUN-LABEL < prompt.txt

Runs one local cursor-agent job against this worktree.
Does not invoke Codex. Does not call the Cloud Agents API.
Reads CURSOR_API_KEY from docs/ai-product-slice-harness/secrets.env and
exports it for the local cursor-agent process.

Working directory: repository root.
Invocation:
  cursor-agent --print --force --trust --sandbox enabled --workspace <repo-root> [--model MODEL] <prompt>

Environment:
  CURSOR_AGENT_BIN            optional override for the cursor-agent executable
  HARNESS_CURSOR_MODEL        optional model; omitted or default uses the account default
  HARNESS_CURSOR_SANDBOX      enabled (default) or disabled
  HARNESS_CURSOR_DRY_RUN      1=write status locally, do not invoke cursor-agent
  CURSOR_API_KEY              exported from docs/ai-product-slice-harness/secrets.env
  HARNESS_SKIP_START_PHASE    1=do not rewrite current-phase; caller already started it
EOF
}

LABEL="ad-hoc"
STATUS_LABEL="cursor-ad-hoc"
PROMPT_FILE=""
PHASE_NAME="${HARNESS_PHASE:-cursor-ad-hoc}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prompt-file)
      PROMPT_FILE="$2"
      shift 2
      ;;
    --label)
      LABEL="$2"
      shift 2
      ;;
    --status-label)
      STATUS_LABEL="$2"
      shift 2
      ;;
    --phase)
      PHASE_NAME="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -n "$PROMPT_FILE" ]]; then
  prompt="$(cat "$PROMPT_FILE")"
elif [[ ! -t 0 ]]; then
  prompt="$(cat)"
else
  echo "Pass --prompt-file PATH or pipe a prompt on stdin." >&2
  usage >&2
  exit 2
fi

if ! _cursor_export_api_key_from_harness_secrets; then
  echo "cursor-agent-launch.sh needs CURSOR_API_KEY from docs/ai-product-slice-harness/secrets.env" >&2
  exit 2
fi
export CURSOR_API_KEY

# subagent-runner.sh clears HARNESS_PHASE on source. Restore the launch phase
# so status, log, and result files keep the phase-06 artifact names.
HARNESS_PHASE="$PHASE_NAME"
export HARNESS_PHASE

if [[ "${HARNESS_SKIP_START_PHASE:-0}" != "1" ]]; then
  start_phase "$PHASE_NAME"
fi
_run_cursor_agent "$LABEL" "$STATUS_LABEL" "$prompt"
