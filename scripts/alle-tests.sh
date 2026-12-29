#!/usr/bin/env bash
# Runs every test suite of the repo one after another, with a time limit per suite and low priority.
#
#   scripts/alle-tests.sh            all suites
#   scripts/alle-tests.sh --schnell  without the API suite
#
# Exits 0 only if every suite passes.
set -u
cd "$(dirname "$0")/.."

schnell=0
case "${1:-}" in
  "") ;;
  --schnell) schnell=1 ;;
  *) echo "Unknown option: $1 (allowed: --schnell)" >&2; exit 2 ;;
esac

fehler=()
lauf() {
  local name=$1 grenze=$2; shift 2
  echo "== $name"
  if ! timeout "$grenze" nice -n 19 "$@"; then
    fehler+=("$name")
  fi
}

lauf "Web (node)"         1500  node --test tests/*.test.mjs
lauf "Game gate"          2700  env MODEL_DIR=tests/regelmodell node --test tests/regelmodell/*.test.mjs tests/spiele-gate/*.test.mjs
[ "$schnell" = 1 ] || lauf "API"  1500 python3 -m unittest discover -s api
lauf "Erkennung-Emulator"  300  python3 -m unittest discover -s tools/erkennung-emulator
lauf "Scripts"           1800  python3 -m unittest discover -s scripts -p 'test_*.py'

status=0
if [ ${#fehler[@]} -eq 0 ]; then
  echo "ALL TESTS PASSED"
else
  echo "FAILED: ${fehler[*]}"
  status=1
fi
exit $status
