#!/usr/bin/env bash
# verify-riskyreign launch — start ONE isolated production server for driving.
#
#   scripts/launch.sh <workdir>
#
# Creates <workdir>/{data,logs}, builds nothing (run `npm run build` at the
# repo root first — this script refuses a stale/missing build), starts
# backend/dist/index.js with NODE_ENV=production, DATA_DIR=<workdir>/data and
# PORT=$RR_PORT (default 39001), waits for the ready log line, writes
# <workdir>/server.pid + <workdir>/server.env, and exits 0.
#
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
WORKDIR="${1:?usage: launch.sh <workdir>}"
PORT="${RR_PORT:-39001}"

mkdir -p "$WORKDIR/data" "$WORKDIR/logs"

if [ ! -f "$REPO_ROOT/backend/dist/index.js" ]; then
  echo "launch: backend/dist/index.js missing — run 'npm run build' at the repo root first" >&2
  exit 1
fi
if [ ! -f "$REPO_ROOT/ui/build/index.html" ]; then
  echo "launch: ui/build/index.html missing — run 'npm run build' at the repo root first" >&2
  exit 1
fi

# Refuse to double-drive a port we did not start.
if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  echo "launch: port $PORT already has a listener — pick another RR_PORT or clean it up first" >&2
  exit 1
fi

cd "$REPO_ROOT/backend"
# STARTING_RESOURCES=20 gives each player a full hand at join (the repo's own
# documented override — production defaults to 0, which leaves the bank-trade
# journey without a hand to trade). Dev tools stay off: NODE_ENV=production.
 NODE_ENV=production DATA_DIR="$WORKDIR/data" PORT="$PORT" STARTING_RESOURCES=20 \
   nohup node dist/index.js >"$WORKDIR/logs/server.log" 2>&1 &
echo $! > "$WORKDIR/server.pid"

# Ready = the process is up AND the persistence boot check passed AND the
# port answers. "Server running on port" alone is not enough: a broken DB
# logs DISABLED but still serves.
for _ in $(seq 1 100); do
  if grep -q "Server running on port $PORT" "$WORKDIR/logs/server.log" 2>/dev/null; then
    break
  fi
  if ! kill -0 "$(cat "$WORKDIR/server.pid")" 2>/dev/null; then
    echo "launch: server died during boot; log:" >&2
    cat "$WORKDIR/logs/server.log" >&2
    exit 1
  fi
  sleep 0.1
done

if ! grep -q "\[persistence\] ok" "$WORKDIR/logs/server.log" 2>/dev/null; then
  echo "launch: persistence boot check did not pass — log:" >&2
  cat "$WORKDIR/logs/server.log" >&2
  exit 1
fi
if ! curl -sf -o /dev/null "http://127.0.0.1:$PORT/socket.io/?EIO=4&transport=polling"; then
  echo "launch: socket.io endpoint not answering on $PORT" >&2
  exit 1
fi

cat > "$WORKDIR/server.env" <<EOF
RR_PORT=$PORT
RR_WORKDIR=$WORKDIR
RR_REPO_ROOT=$REPO_ROOT
EOF
echo "launch: ready on port $PORT (pid $(cat "$WORKDIR/server.pid"), data $WORKDIR/data)"