#!/usr/bin/env bash
# verify-riskyreign cleanup — tear down exactly the instance launch.sh started.
#
#   scripts/cleanup.sh <workdir>
#
# Kills the pid recorded in <workdir>/server.pid (verifying it is still our
# node server first — never kills by process name), removes the pid/env files,
# and leaves <workdir>/logs and any evidence dirs in place. The workdir's
# data/ (games.db) is kept so a follow-up run can inspect persisted state;
# delete the workdir yourself when done with it.
set -uo pipefail

WORKDIR="${1:?usage: cleanup.sh <workdir>}"
PID="$(cat "$WORKDIR/server.pid" 2>/dev/null || echo)"

if [ -z "$PID" ]; then
  echo "cleanup: no server.pid in $WORKDIR — nothing started by this workdir"
  exit 0
fi

CMD="$(ps -p "$PID" -o command= 2>/dev/null || true)"
case "$CMD" in
  *"node dist/index.js"*)
    kill "$PID" 2>/dev/null
    for _ in $(seq 1 50); do
      kill -0 "$PID" 2>/dev/null || break
      sleep 0.1
    done
    if kill -0 "$PID" 2>/dev/null; then
      kill -9 "$PID" 2>/dev/null
      echo "cleanup: force-killed $PID"
    else
      echo "cleanup: stopped $PID"
    fi
    ;;
  "")
    echo "cleanup: pid $PID is not running anymore"
    ;;
  *)
    echo "cleanup: pid $PID is no longer our server ($CMD) — refusing to kill it" >&2
    exit 1
    ;;
esac

rm -f "$WORKDIR/server.pid" "$WORKDIR/server.env"
echo "cleanup: done (logs and data kept under $WORKDIR)"