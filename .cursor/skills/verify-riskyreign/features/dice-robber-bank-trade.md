# Dice, the 7 and bank trade

The dice player rolls two dice. A non-7 pays out resources and moves on to the Build phase. A 7 holds the turn behind discards, a robber move and possibly a steal. In Build a player can trade with the bank at the port ratio.

## Sub-features

- `roll` — two separate `rollDice` clicks (die 1, then die 2); the roll is public in `roll.die1/die2`.
- `seven-discard` — every player holding 8+ cards must `resolveDiscard` exactly `floor(hand/2)` cards (capped at half the CURRENT hand).
- `robber` — the dice player `moveRobber` to another land hex; a `steal` may follow with `chooseSteal`.
- `bank-trade` — `bankTrade{giveResource, wantResource, giveCount}`; `giveCount` must be a multiple of the port ratio (4:1 default, 3:1 generic port, 2:1 special port).

## How to get to it (user POV)

- Dice phase: the active player clicks the dice twice. Build phase: the trade panel offers the bank trade.

## Driving it with drive.mjs

Preconditions: baseline launch with `STARTING_RESOURCES=20` (set by `launch.sh`) so every player holds a hand.

- **Protocol journey.** `node scripts/drive.mjs --port 39001 --scenario banktrade --repo <repo> --evidence <dir>`.
  - Runs `setup` first, then the dice player rolls twice. On a 7 it resolves each pending discard from that player's OWN client (keeping Wood), moves the robber, resolves any steal, and rolls again (up to 10 tries) until a non-7 reaches Build.
  - Then it sends `bankTrade` giving Wood for Brick, trying the Wood count down from the hand size until the server accepts (ratio errors like `Wood trades at 4:1 — give a multiple of 4` are expected on the way down).
  - Checks: Build phase reached, Wood dropped, Brick rose.
- **Proof.** `result.json` shows `bank trade drained Wood` and `bank trade granted Brick` with before/after counts.

## Gotchas

- Hands are viewer-masked: read a player's resources only from that player's own socket.
- The discard rule is the server's, not the 7-roll snapshot's: required = `min(stored, floor(currentHand/2))`.
- Discard non-Wood first: a 7 can otherwise drain the trade resource to 0 and the trade has nothing legal to emit.
- Dev tools (`devSpawn`) are disabled under `NODE_ENV=production`; the journey must not depend on them.
- `roll` lives in the room update (`gameUpdate`); die 1 and die 2 arrive in separate updates.
