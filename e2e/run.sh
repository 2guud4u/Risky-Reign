#!/usr/bin/env bash
set -eu

# Playwright owns the production server and its cleanup. Give each run a fresh
# database, including on a failed run, without touching the development data.
DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/riskyreign-browser.XXXXXX")"
export DATA_DIR
trap 'rm -rf -- "$DATA_DIR"' EXIT

# No exec: the EXIT trap must still run when Playwright exits.
npx playwright test "$@"
