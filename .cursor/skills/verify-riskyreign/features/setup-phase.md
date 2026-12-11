# Setup phase: first settlements and roads

After the host starts, each player places a settlement and a connected road in a snake order (clockwise, then counter-clockwise over the shuffled seat order). When every placement is done the game enters the first Dice phase.

## Sub-features

- `settlement` — `buildSettlement` on a free vertex that is not adjacent to another settlement.
- `road` — `buildRoad` on a free edge touching the settlement placed this turn.
- `auto-advance` — the turn passes on by itself once both pieces are placed; there is no end-turn click in setup.
- `exit-to-dice` — after the last placement the phase becomes `Dice`.

## How to get to it (user POV)

- Start a two-player game from the waiting room. The board appears; the player whose turn it is places a settlement on a vertex, then a road next to it.

## Driving it with drive.mjs

Preconditions: baseline launch; two seats joined; host started the game (the `lobby` scenario does all of that).

- **Protocol journey.** `node scripts/drive.mjs --port 39001 --scenario setup --repo <repo> --evidence <dir>`.
  - For each of 4 setup turns: read the room state, pick the actor from `turnState.player`, choose a legal vertex from the board data, `buildSettlement`, wait for the actor's settlement COUNT to rise, then `buildRoad` on a free edge at that vertex and wait for the road COUNT to rise.
  - End state checks: phase left `SetUp`, phase is `Dice`, both players have settlements.
- **Proof.** `result.json` lists 8 placement PASS lines (settlement + road for 4 turns) plus the 3 end-state checks.

## Gotchas

- Wait on COUNTS rising, never on "actor owns a settlement": from round 1 the actor already owns one, so an ownership predicate is satisfied by stale updates and hides a rejected emit.
- The setup order is shuffled per game; for two players it is A,B,B,A or B,A,A,B. Always read `turnState.player` — never hard-code who goes first.
- `turnState.offset` runs 0..2n-1; the server flips `placedSettlement`/`placedRoad` and advances automatically.
