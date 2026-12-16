# ADR 0003: Battles play on the main board

## Status

Accepted (2026-12-15)

## Context

Battles opened a full-screen modal (`BattleModal`) that re-drew the
fight in its own arena. The board behind it was hidden, so the battle
lost its place on the map, and troops were rendered twice — once on the
board, once in the arena.

## Decision

1. **No battle modal.** `BattleModal` is removed; a battle is drawn on
   the main board.
2. **Battle focus.** While `gameRoom.battleState` exists, every
   player's board camera (fighters and watchers alike) animates to the
   battle vertex and locks there: no pan, zoom, wheel, pinch,
   double-click or reset. When the battle ends each camera returns to
   the view it had before. With reduced motion the camera snaps instead
   of animating.
3. **Board-space rendering.** Troops, the clash line and the round
   replay draw inside the board `<svg>` in world coordinates, scaled
   about the battle vertex (`BATTLE_BOARD_SCALE`) so the arena layout
   fits between 100-unit hexes.
4. **Battle bar.** A slim bottom bar over the board carries one status
   line and the between-rounds choice to fight on or stop. Dice and
   duels stay on the board. The verdict clears automatically; any
   post-win robber move is available on the board.
5. **Dice unchanged.** The 3D dice tray keeps working as before and
   lands over the zoomed board.

## Consequences

- No duplicate arena rendering: the battle is the board.
- Watchers can't pan or zoom while a battle runs; the whole table sees
  the same fight.
- Cannon shots and the Wall gate still use modals for now.
