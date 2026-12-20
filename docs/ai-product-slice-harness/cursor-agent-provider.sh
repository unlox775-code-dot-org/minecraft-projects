#!/usr/bin/env bash

# Local Cursor provider for Phase 03+ harness jobs.
#
# Invokes the local `cursor-agent` binary against this worktree, the same way
# the Codex provider invokes `codex exec`. Cursor jobs edit files here. They do
# not call the Cloud Agents API and do not require CURSOR_API_KEY when
# `cursor-agent` is already logged in.
#
# Exact invocation (working directory is the repository root):
#   cd "$HARNESS_ROOT_DIR"
#   cursor-agent --print --force --trust --sandbox enabled \
#     --workspace "$HARNESS_ROOT_DIR" [--model MODEL] "$prompt"
#
# Binary lookup order:
#   1. CURSOR_AGENT_BIN
#   2. cursor-agent on PATH
#   3. $HOME/.local/bin/cursor-agent

_harness_agent_provider() {
  printf '%s' "${HARNESS_AGENT_PROVIDER:-codex}" | tr '[:upper:]' '[:lower:]'
}

_cursor_dry_run() {
  case "${HARNESS_CURSOR_DRY_RUN:-0}" in
    1|true|TRUE|yes|YES) return 0 ;;
    *) return 1 ;;
  esac
}

_cursor_wait_enabled() {
  # Local cursor-agent always waits for the process to exit, like Codex.
  return 0
}

_cursor_agent_bin() {
  if [[ -n "${CURSOR_AGENT_BIN:-}" ]]; then
    printf '%s' "$CURSOR_AGENT_BIN"
    return 0
  fi
  if command -v cursor-agent >/dev/null 2>&1; then
    command -v cursor-agent
    return 0
  fi
  if [[ -x "${HOME}/.local/bin/cursor-agent" ]]; then
    printf '%s' "${HOME}/.local/bin/cursor-agent"
    return 0
  fi
  return 1
}

_cursor_sandbox_mode() {
  local mode="${HARNESS_CURSOR_SANDBOX:-enabled}"
  case "$mode" in
    enabled|disabled) printf '%s' "$mode" ;;
    *) printf '%s' "enabled" ;;
  esac
}

_cursor_harness_secrets_file() {
  printf '%s' "${HARNESS_HELPER_DIR}/secrets.env"
}

_cursor_read_api_key_from_secrets_file() {
  local secrets_file="$1"
  local line name value raw

  [[ -e "$secrets_file" ]] || return 1

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    if [[ "$line" == export[[:space:]]* ]]; then
      line="${line#export}"
      line="${line#"${line%%[![:space:]]*}"}"
    fi
    [[ "$line" == *=* ]] || continue
    name="${line%%=*}"
    name="${name%"${name##*[![:space:]]}"}"
    value="${line#*=}"
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"
    if [[ "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi
    if [[ "$name" == "CURSOR_API_KEY" && -n "$value" ]]; then
      printf '%s' "$value"
      return 0
    fi
  done <"$secrets_file"

  raw="$(tr -d '\r\n' <"$secrets_file")"
  raw="${raw#"${raw%%[![:space:]]*}"}"
  raw="${raw%"${raw##*[![:space:]]}"}"
  if [[ -n "$raw" && "$raw" != *=* ]]; then
    printf '%s' "$raw"
    return 0
  fi
  return 1
}

_cursor_export_api_key_from_harness_secrets() {
  local secrets_file key
  secrets_file="$(_cursor_harness_secrets_file)"
  if ! key="$(_cursor_read_api_key_from_secrets_file "$secrets_file")"; then
    echo "CURSOR_API_KEY could not be read from docs/ai-product-slice-harness/secrets.env" >&2
    return 1
  fi
  export CURSOR_API_KEY="$key"
}

_cursor_read_status_field() {
  local status_file="$1"
  local key="$2"
  awk -F': ' -v wanted="$key" '
    $1 == wanted {
      sub(/^[^:]+: /, "")
      print
      exit
    }
  ' "$status_file"
}

_cursor_write_job_files() {
  local status="$1"
  local status_label="$2"
  local log_file="$3"
  local result_file="$4"
  local status_file="$5"
  local summary="$6"
  local details="${7:-}"

  {
    echo "$status"
    echo "$status_label"
    echo "log: $log_file"
    echo "result: $result_file"
    echo "summary: $summary"
    echo "provider: cursor"
    echo "runtime: local-cursor-agent"
    if [[ -n "${HARNESS_CURSOR_BIN_RESOLVED:-}" ]]; then
      echo "cursor_agent_bin: ${HARNESS_CURSOR_BIN_RESOLVED}"
    fi
  } >"$status_file"

  local result_status="$status"
  case "$status" in
    succeeded|blocked|failed) ;;
    *) result_status="running" ;;
  esac

  {
    echo "STATUS: $result_status"
    echo "SUMMARY: $summary"
    echo "DETAILS:"
    if [[ -n "$details" ]]; then
      printf '%s\n' "$details"
    fi
    echo "Local cursor-agent edits this worktree."
  } >"$result_file"
}

_cursor_prepare_prompt() {
  local prompt="$1"
  local result_file="$2"

  if [[ -n "${HARNESS_EXTRA_CONTEXT:-}" ]]; then
    prompt="$(cat <<PROMPT
${prompt}

Additional human context for this phase run:
${HARNESS_EXTRA_CONTEXT}

If this is a rerun, update the existing files in place. Keep prior correct work, but revise anything that conflicts with the additional context above.
PROMPT
)"
  fi

  prompt="${prompt//__HARNESS_RESULT_FILE__/$result_file}"
  cat <<PROMPT
You are running as a local Cursor agent in this repository worktree.

Important:
- Edit files in this local worktree, the same way a Codex harness job does.
- Do not open a pull request and do not assume a remote Cloud Agent branch.
- Working directory is the repository root: ${HARNESS_ROOT_DIR}

Before finishing, write your phase result to this file:
${result_file}

${prompt}
PROMPT
}

_run_cursor_agent() {
  local run_label="$1"
  local status_label="$2"
  local prompt="$3"
  local artifact_name
  artifact_name="$(_artifact_name "$run_label")"
  local log_file="$HARNESS_LOG_DIR/${artifact_name}.log"
  local status_file="$HARNESS_STATUS_DIR/${artifact_name}.status"
  local result_file="$HARNESS_RESULT_DIR/${artifact_name}.result"
  local cursor_bin exit_code final_status final_summary
  local cursor_args model sandbox

  mkdir -p "$HARNESS_LOG_DIR" "$HARNESS_STATUS_DIR" "$HARNESS_RESULT_DIR"
  : >"$result_file"
  prompt="$(_cursor_prepare_prompt "$prompt" "$result_file")"

  HARNESS_CURSOR_BIN_RESOLVED=""
  _cursor_write_job_files "running" "$status_label" "$log_file" "$result_file" "$status_file" \
    "Running local cursor-agent"
  echo "running $run_label (cursor local)"

  sandbox="$(_cursor_sandbox_mode)"
  model="${HARNESS_CURSOR_MODEL:-}"

  {
    echo "provider: cursor"
    echo "runtime: local-cursor-agent"
    echo "cwd: $HARNESS_ROOT_DIR"
    echo "workspace: $HARNESS_ROOT_DIR"
    echo "sandbox: $sandbox"
    echo "model: ${model:-account-default}"
    echo "dry_run: ${HARNESS_CURSOR_DRY_RUN:-0}"
    echo "invocation: cursor-agent --print --force --trust --sandbox ${sandbox} --workspace ${HARNESS_ROOT_DIR}${model:+ --model ${model}} <prompt>"
  } >"$log_file"

  if _cursor_dry_run; then
    HARNESS_CURSOR_BIN_RESOLVED="$(_cursor_agent_bin || true)"
    final_summary="Dry-run: local cursor-agent skipped (HARNESS_CURSOR_DRY_RUN=1). No Codex and no Cloud Agents API call."
    {
      echo
      echo "$final_summary"
      echo "resolved_bin: ${HARNESS_CURSOR_BIN_RESOLVED:-not-found}"
    } >>"$log_file"
    _cursor_write_job_files "succeeded" "$status_label" "$log_file" "$result_file" "$status_file" "$final_summary"
    return 0
  fi

  if ! cursor_bin="$(_cursor_agent_bin)"; then
    final_summary="cursor-agent executable not found."
    {
      echo "blocked"
      echo "$status_label"
      echo "log: $log_file"
      echo "result: $result_file"
      echo "summary: $final_summary"
      echo "provider: cursor"
      echo "runtime: local-cursor-agent"
    } >"$status_file"
    {
      echo "STATUS: blocked"
      echo "SUMMARY: $final_summary"
      echo "DETAILS:"
      echo "Install Cursor Agent or set CURSOR_AGENT_BIN. Looked on PATH and at \$HOME/.local/bin/cursor-agent."
    } >"$result_file"
    echo "$final_summary" >>"$log_file"
    echo "Install Cursor Agent or set CURSOR_AGENT_BIN to the executable path." >>"$log_file"
    return 1
  fi
  HARNESS_CURSOR_BIN_RESOLVED="$cursor_bin"
  echo "cursor_agent_bin: $cursor_bin" >>"$log_file"

  cursor_args=(--print --force --trust --sandbox "$sandbox" --workspace "$HARNESS_ROOT_DIR")
  if [[ -n "$model" && "$model" != "default" ]]; then
    cursor_args+=(--model "$model")
  fi

  {
    echo
    echo "starting local cursor-agent"
  } >>"$log_file"

  set +e
  (
    cd "$HARNESS_ROOT_DIR"
    if [[ -n "${CURSOR_API_KEY:-}" ]]; then
      export CURSOR_API_KEY
    fi
    "$cursor_bin" "${cursor_args[@]}" "$prompt"
  ) >>"$log_file" 2>&1
  exit_code="$?"
  set -e

  if [[ "$exit_code" != "0" ]]; then
    final_status="failed"
    final_summary="cursor-agent exited with code $exit_code. See log."
  elif _load_result_file "$result_file"; then
    final_status="$HARNESS_RESULT_STATUS"
    final_summary="$HARNESS_RESULT_SUMMARY"
  else
    final_status="failed"
    final_summary="$HARNESS_RESULT_ERROR"
  fi

  {
    echo "$final_status"
    echo "$status_label"
    echo "log: $log_file"
    echo "result: $result_file"
    echo "summary: $final_summary"
    echo "provider: cursor"
    echo "runtime: local-cursor-agent"
    echo "cursor_agent_bin: $cursor_bin"
    if [[ -n "${HARNESS_RESULT_DETAILS:-}" ]]; then
      echo "details:"
      printf '%s\n' "$HARNESS_RESULT_DETAILS"
    fi
  } >"$status_file"

  [[ "$final_status" == "succeeded" ]]
}

_cursor_refresh_status_file() {
  local status_file="$1"
  local current summary

  if [[ ! -f "$status_file" ]]; then
    echo "status file not found: $status_file" >&2
    return 1
  fi

  current="$(sed -n '1p' "$status_file")"
  summary="$(_cursor_read_status_field "$status_file" "summary")"
  echo "$status_file: ${current}${summary:+ ($summary)}"
  return 0
}
