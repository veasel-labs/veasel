#!/usr/bin/env bash
set -euo pipefail

# Veasel Architecture Size-Budget & Hygiene Linter (#1047)
# - Enforces a strict 1200-line cap on all new non-test .v modules.
# - Applies a ratchet ceiling (baseline + 50) to legacy large monoliths so
#   existing files pass today while preventing unchecked sprawl.
# - Rejects forbidden Unicode em-dashes and en-dashes in newly added/modified
#   V source code (or all .v files when scanning an isolated directory).
# - Verifies every top-level .v file declares a V module header.

NEW_MODULE_CAP=1200

if [ -n "${VEASEL_LINT_ARCH_ROOT:-}" ]; then
  ROOT="${VEASEL_LINT_ARCH_ROOT}"
else
  ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
fi

ceiling_for_file() {
  case "$1" in
    api.v) echo 6994 ;;
    store.v) echo 5517 ;;
    assistant_tools.v) echo 4358 ;;
    agent_runtime.v) echo 3277 ;;
    turn_outcome.v) echo 3241 ;;
    provider.v) echo 3138 ;;
    teamwork.v) echo 2625 ;;
    autopilots.v) echo 2630 ;;
    enterprise_store.v) echo 2246 ;;
    company_blueprint.v) echo 2124 ;;
    social_campaigns.v) echo 1966 ;;
    api_auth.v) echo 1886 ;;
    enterprise_api.v) echo 1884 ;;
    extension_host.v) echo 1829 ;;
    bot_gateways.v) echo 1703 ;;
    people.v) echo 1682 ;;
    mobile_pairing.v) echo 1665 ;;
    kanban_board.v) echo 1630 ;;
    projects.v) echo 1644 ;;
    repository_map.v) echo 1577 ;;
    workspace_tools.v) echo 1570 ;;
    governance_breaker.v) echo 1494 ;;
    enterprise_cli.v) echo 1474 ;;
    plugin_mcp_transport.v) echo 1455 ;;
    teamwork_store.v) echo 1411 ;;
    structural_search.v) echo 1406 ;;
    goal_task_state.v) echo 1351 ;;
    provider_cli_session.v) echo 1360 ;;
    plugins.v) echo 1250 ;;
    *) echo "${NEW_MODULE_CAP}" ;;
  esac
}

violations=0
checked_files=0

shopt -s nullglob
for path in "${ROOT}"/*.v; do
  base="$(basename "${path}")"
  checked_files=$((checked_files + 1))

  # 1. Basic structural sanity: every .v file must declare a module header.
  if ! grep -Eq '^[[:space:]]*module[[:space:]]+[a-zA-Z_][a-zA-Z0-9_]*' "${path}"; then
    echo "FAIL [module-header] ${base}: missing 'module <name>' declaration" >&2
    violations=$((violations + 1))
  fi

  # Skip test files for the production line-count budget.
  case "${base}" in
    *_test.v) continue ;;
  esac

  lines="$(wc -l < "${path}" | tr -d '[:space:]')"
  cap="$(ceiling_for_file "${base}")"
  if [ "${lines}" -gt "${cap}" ]; then
    echo "FAIL [size-budget] ${base}: ${lines} lines exceeds ceiling ${cap}" >&2
    violations=$((violations + 1))
  fi
done
shopt -u nullglob

# 2. Forbidden Unicode em-dash (U+2014) and en-dash (U+2013) check.
EM_DASH="$(printf '\342\200\224')"
EN_DASH="$(printf '\342\200\223')"

check_text_for_dashes() {
  local label="$1"
  local file_path="$2"
  if grep -nE "(${EM_DASH}|${EN_DASH})" "${file_path}" >/dev/null 2>&1; then
    echo "FAIL [forbidden-dash] ${label}: contains forbidden Unicode em-dash or en-dash" >&2
    grep -nE "(${EM_DASH}|${EN_DASH})" "${file_path}" | head -n 5 >&2
    violations=$((violations + 1))
  fi
}

check_diff_for_dashes() {
  local label="$1"
  shift
  local added
  added="$(git -C "${ROOT}" diff --unified=0 "$@" -- '*.v' 2>/dev/null | grep -E '^\+[^+]' || true)"
  if [ -n "${added}" ] && printf '%s\n' "${added}" | grep -E "(${EM_DASH}|${EN_DASH})" >/dev/null 2>&1; then
    echo "FAIL [forbidden-dash] ${label}: added lines contain forbidden Unicode em-dash or en-dash" >&2
    printf '%s\n' "${added}" | grep -nE "(${EM_DASH}|${EN_DASH})" | head -n 5 >&2
    violations=$((violations + 1))
  fi
}

if [ "${VEASEL_LINT_ARCH_SCAN_ALL:-0}" = "1" ] || ! git -C "${ROOT}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  shopt -s nullglob
  for path in "${ROOT}"/*.v; do
    base="$(basename "${path}")"
    check_text_for_dashes "${base}" "${path}"
  done
  shopt -u nullglob
else
  # Check uncommitted working-tree additions and staged additions.
  check_diff_for_dashes "working-tree"
  check_diff_for_dashes "staged" --cached
  # Check branch commits relative to origin/main when present.
  if git -C "${ROOT}" rev-parse --verify origin/main >/dev/null 2>&1; then
    check_diff_for_dashes "branch-vs-origin/main" "origin/main...HEAD"
  fi
  # Check untracked .v files.
  while IFS= read -r rel; do
    [ -n "${rel}" ] || continue
    if [ -f "${ROOT}/${rel}" ]; then
      check_text_for_dashes "${rel}" "${ROOT}/${rel}"
    fi
  done < <(git -C "${ROOT}" ls-files --others --exclude-standard -- '*.v')
fi

if [ "${violations}" -gt 0 ]; then
  echo "lint-arch: failed with ${violations} violation(s) across ${checked_files} .v files." >&2
  exit 1
fi

echo "lint-arch: OK (${checked_files} .v files checked, new-module cap=${NEW_MODULE_CAP})."
