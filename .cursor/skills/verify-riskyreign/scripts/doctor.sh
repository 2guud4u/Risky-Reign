#!/usr/bin/env bash
# verify-riskyreign doctor — one read-only check: "is this instance worth driving?"
#
#   scripts/doctor.sh <workdir>
#
# Checks, in order: pid alive, the pid is really our node server (not a
# recycled pid), the port is owned by that pid, the persistence boot check
# passed, the UI is served, and the socket.io handshake answers. Exits 0 only
# when every check passes; prints one line per check.
set -uo pipefail

WORKDIR="${1:?usage: doctor.sh <workdir>}"
PORT="$(grep -s '^RR_PORT=' "$WORKDIR/server.env" | cut -d= -f2)"
PORT="${PORT:-39001}"
FAIL=0

check() { # check <label> <ok 0/1>
  if [ "$2" -eq 0 ]; then echo "doctor: OK   $1"; else echo "doctor: FAIL $1"; FAIL=1; fi
}

PID="$(cat "$WORKDIR/server.pid" 2>/dev/null || echo)"
[ -n "$PID" ] && kill -0 "$PID" 2>/dev/null
check "server pid $PID alive" $?

CMD="$(ps -p "$PID" -o command= 2>/dev/null || true)"
case "$CMD" in *"node dist/index.js"*) ok=0;; *) ok=1;; esac
check "pid is our node server ($CMD)" $ok

OWNER="$(lsof -nP -iTCP:$PORT -sTCP:LISTEN -t 2>/dev/null | head -1)"
[ "$OWNER" = "$PID" ]
check "port $PORT owned by pid $PID (owner: ${OWNER:-none})" $?

grep -q "\[persistence\] ok" "$WORKDIR/logs/server.log" 2>/dev/null
check "persistence boot check passed (DATA_DIR=$WORKDIR/data)" $?

CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" || echo 000)"
[ "$CODE" = "200" ]
check "UI served at / (http $CODE)" $?

curl -sf -o /dev/null "http://127.0.0.1:$PORT/socket.io/?EIO=4&transport=polling"
check "socket.io handshake answers" $?

exit $FAIL