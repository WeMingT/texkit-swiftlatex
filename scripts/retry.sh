#!/usr/bin/env bash
# Retry transfers only; callers validate the resulting content separately.
retry_command() {
  local cleanup='' attempt status delay
  local -a delays
  if [[ "${1:-}" == --cleanup ]]; then
    (($# >= 2)) || { echo 'missing cleanup path' >&2; return 2; }
    cleanup=$2
    [[ -n "$cleanup" && ! -e "$cleanup" && ! -L "$cleanup" ]] || {
      echo 'retry cleanup path must be absent before the first attempt' >&2
      return 2
    }
    shift 2
  fi
  [[ "${1:-}" == -- && $# -ge 2 ]] || {
    echo 'usage: retry_command [--cleanup PATH] -- CMD...' >&2; return 2;
  }
  shift
  read -r -a delays <<< "${TEXKIT_RETRY_DELAYS:-5 15 30 60}"
  ((${#delays[@]} == 4)) || { echo 'expected four retry delays' >&2; return 2; }
  for delay in "${delays[@]}"; do
    [[ "$delay" =~ ^[0-9]+([.][0-9]+)?$ ]] || {
      echo 'retry delays must be nonnegative seconds' >&2; return 2;
    }
  done
  for attempt in 1 2 3 4 5; do
    if "$@"; then return 0; else status=$?; fi
    ((attempt < 5)) || return "$status"
    echo "Retrying transfer (attempt $attempt/5, exit $status)" >&2
    if [[ -n "$cleanup" ]]; then rm -rf -- "$cleanup" || return $?; fi
    sleep "${delays[attempt-1]}" || return $?
  done
}
