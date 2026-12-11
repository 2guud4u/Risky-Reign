---
name: verify-riskyreign
description: Drive the RiskyReign (RiskOfCatan) web game end to end — launch an isolated production server, run scripted socket.io journeys (lobby, setup, bank trade, pause/resume) and capture evidence. Use when verifying game behavior, reproducing a reported bug against the real server, or proving a fix works through the user-facing protocol.
---

# verify-riskyreign

RiskOfCatan is a React UI + Express/Socket.io backend board game. The primary
surface is the web UI; this skill drives the **same socket.io protocol the
browser uses** (`common`'s `ClientToServerEvents`), which is the fastest
reliable harness for game-state proofs. For rendered-UI proof (visual regressions,
component behavior), use the browser recipe at the end.

## Layout

```
scripts/launch.sh    start ONE isolated production server (refuses a busy port)
scripts/doctor.sh    read-only "is this instance worth driving?" check
scripts/drive.mjs    headless protocol driver; one scenario per run
scripts/cleanup.sh   tear down exactly what launch.sh started
features/            the maintained feature map (one file per user-facing feature)
```

## Launch

Build first (the scripts refuse a stale/missing build):

```bash
npm run build            # repo root: common → backend → ui
```

Launch one isolated server (production mode, disposable data dir):

```bash
RR_PORT=39001 .cursor/skills/verify-riskyreign/scripts/launch.sh /tmp/rr-verify-run1
```

- Ready = the log shows `Server running on port`, the `[persistence] ok` boot
  check passed, and the socket.io handshake answers. The script waits for all
  three; exit 0 means usable.
- `STARTING_RESOURCES=20` is set by the launcher (the repo's documented
  override) so players join with a full hand — the bank-trade journey needs a
  hand to trade. Dev tools (`devSpawn`) stay OFF: `NODE_ENV=production`.
- The launcher refuses a port that already has a listener — never double-drive
  an instance you did not start. Pick another `RR_PORT` or clean up first.
- Teardown: `scripts/cleanup.sh /tmp/rr-verify-run1` (kills only the pid it
  recorded, verified to still be our node server).

**Isolation: one driver per server.** Every scenario starts with `quickPlay`,
which joins ANY open waiting room. Two drivers on one server collide (`Seat
taken`, wrong room). Run scenarios one at a time per server, or give each
parallel run its own server (`RR_PORT=<unique>` + its own workdir). The
launcher's port check keeps instances from stepping on each other.

**Rooms are released at exit.** The server keeps rooms in memory until a
4-hour idle sweep and `quickPlay` refuses new rooms at 500 (`Server is full`).
The driver's host sends `resetGame` before exiting (room goes back to
`waiting`, then disappears when its sockets close); `pauseResume` ends with
`closeResumeLobby`, which drops the room from memory. A
`(warning: room release not confirmed ...)` line in the transcript means the
release did not complete — relaunch the server before a long stress batch.

## Doctor

Run this first whenever anything looks off:

```bash
.cursor/skills/verify-riskyreign/scripts/doctor.sh /tmp/rr-verify-run1
```

One line per check: pid alive, pid is really our node server (not a recycled
pid), port owned by that pid, persistence boot check passed, UI served,
socket.io handshake answers. Exit 0 = worth driving.

## Drive

One scenario per invocation; exit 0 = every assertion passed:

```bash
node .cursor/skills/verify-riskyreign/scripts/drive.mjs \
  --port 39001 --scenario <lobby|setup|banktrade|pauseResume> \
  --repo /Users/jiahuajiang/Desktop/Code/RiskOfCatan \
  --evidence /tmp/rr-verify-run1/evidence-<scenario>
```

- `--repo` points at the checkout so `socket.io-client` resolves from the
  repo's node_modules; `--evidence` writes `transcript.log` (every emit and
  received event) and `result.json` (per-check PASS/FAIL with observed values).
- Scenarios:
  - `lobby` — quickPlay → joinRoom → seat → second player → startGame.
  - `setup` — lobby, then both players place a settlement + road per setup
    turn through the real action events; asserts setup completes into Dice.
  - `banktrade` — setup, roll to the first Build phase (resolving a 7's
    discards / robber move / steal along the way), then a real `bankTrade`;
    asserts resources moved.
  - `pauseResume` — setup, host `pauseGame` with passwords, a fresh client
    sees `pausedGameInfo`, host `openResumeLobby`, seat claims back with the
    lobby password.
- Every assertion prints `PASS`/`FAIL` with the observed value; `result.json`
  is the machine-readable copy.

### Wait discipline (do not regress this)

The driver's `until()` only accepts events received **after the last emit**
(`emitLog` marks the inbox before emitting). This is what makes a wait never
satisfiable by a pre-existing update. Two corollaries learned the hard way:

1. **Never wait on a predicate that pre-existing state can satisfy.** "Actor
   owns a settlement" is true from round 1 onward; a rejected emit would still
   "pass" on a stale update. Waits count *increases* (settlement/road counts,
   resource deltas), never ownership snapshots.
2. **Read state only after a completed wait** (`roomState()` after `until`).
   The update the wait matched is the one the server just sent, so turn and
   board are always consistent.

### Protocol facts the driver relies on

- `quickPlay` → `quickPlayFound{roomId}` → `joinRoom{roomId, playerName}` →
  `joined{token}` + `roomUpdate`. Host = `players[0]`; only the host may
  `startGame`.
- Setup runs two rounds (clockwise then counter-clockwise) over the shuffled
  `playerOrder`; the server auto-advances when both pieces are placed.
- A 7 roll holds the Dice phase behind discards (exactly
  `min(stored, floor(currentHand/2))` cards — the server caps at half the
  CURRENT hand), then `moveRobber`, then a possible `chooseSteal`.
- The server rejects a bank trade whose `giveCount` is not a multiple of the
  port ratio (4:1 generic, 2:1/3:1 special). The driver tries the hand size
  down and lets the server's accept/reject decide.
- `sanitizeRoomFor` hides other players' resources: each client only sees its
  own hand. Read a player's hand from that player's own socket.
- `openResumeLobby` answers with `pausedGameInfo{status:"resuming"}` — no
  `roomUpdate` goes out until a seat claims.

## Evidence

- `--evidence <dir>` writes `transcript.log` + `result.json` there.
- Proof standard: exercise the real user path (the same events the browser
  sends), capture the action AND the resulting state, and verify side effects
  (resource deltas, phase transitions) alongside what's visible.
- Evidence survives cleanup: `cleanup.sh` never touches evidence dirs.

## Cleanup

```bash
.cursor/skills/verify-riskyreign/scripts/cleanup.sh /tmp/rr-verify-run1
```

Kills only the pid `launch.sh` recorded (verifying it is still our node
server — never kills by process name), removes the pid/env files, keeps
`logs/`, `data/` and any evidence dirs. Delete the workdir yourself when done.

## Browser recipe (rendered-UI proof)

When the proof must show the rendered UI (not just protocol state):

1. `launch.sh` serves the built UI at `http://127.0.0.1:<port>/` (backend
   serves `ui/build` statically in production).
2. Open that URL in a real browser (the agent's browser tool or Playwright).
3. Drive by visible controls: the lobby's name input + `Join Game`, the
   waiting room's `Start Game`, board clicks for settlements/roads.
4. Capture a screenshot + the room's visible state (player list, phase label)
   as evidence; the protocol driver's `result.json` complements it.

The protocol driver is the default for game-state proofs; the browser path is
for UI-surface proofs only.

## Maintenance

Keep `features/` honest as the app changes: when a feature's journey or
preconditions change, update its feature file in the same change. The map is
the repo's maintained verification source — a proof that drives one convenient
entry point is incomplete when the map lists others.
