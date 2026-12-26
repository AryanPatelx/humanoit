#!/usr/bin/env bash
# Run from the repository root. Emit reproducible raw and compact samples on request.
set -eo pipefail
sample() {
  for i in {1..100}; do printf '✔ synthetic check %s (0.1ms)\n' "$i"; done
  printf '﹣ optional test (0.1ms) # fixture missing\n'
  printf 'ℹ tests 101\nℹ suites 0\nℹ pass 100\nℹ fail 0\nℹ cancelled 0\nℹ skipped 1\nℹ todo 0\nℹ duration_ms 11.25\n'
}
summary() {
  awk -v suite=public -f scripts/qa/test-totals.awk
}
reject() {
  local result
  result=$(summary)
  [[ "$result" == *'Incomplete report.'* ]] || { echo "Accepted $1" >&2; exit 1; }
}
expected=' tests=101 pass=100 fail=0 cancelled=0 skipped=1 todo=0'
[[ "$(sample | summary)" == $'### public test totals\n'"$expected" ]]
sample | sed '/ℹ skipped/d' | reject missing
sample | sed 's/tests 101/tests 99/' | reject inconsistent
sample | sed '/duration_ms/d' | reject truncated
{ sample; echo 'ℹ pass 100'; } | reject duplicate
case "${1:-}" in
  raw) sample ;;
  compact) sample | summary ;;
  *) echo 'Valid totals and four malformed reports passed.' ;;
esac
