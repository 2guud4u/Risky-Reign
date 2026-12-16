/**
 * Battle actions: starting an attack, rolling battle dice, driving the
 * battle (continue/end), dismissing the battle window, and the post-win
 * robber move. Check + commit halves live
 * in common (`utils/battle` decides, `rules/battle` commits) — the
 * robber-fight result is returned as a GameEffect the dispatch adapter
 * performs.
 */
import {
  canStartBattle,
  createBattleState,
  canRollBattleDie,
  rollBattleDie,
  resolveBattleRoundIfComplete,
  battleSideDown,
  applyRobberFightOutcome,
  canDriveBattle,
  applyContinueBattle,
  applyEndBattle,
  canMoveRobberAfterWin,
  applyMoveRobberAfterWin,
  GameEffect,
  GameRoom,
  Player,
} from 'common';
import { passKnockedOutTurn } from '../turn';
import type { ActionEntry } from '../dispatch';
import { freezeWhileBusy } from './boardFreeze';

const fail = (error: string) => ({ error });

export const BATTLE_ACTIONS: Record<string, ActionEntry> = freezeWhileBusy({
  // Begin an attack on a vertex (or a robber fight): creates the battle
  // state and moves the room into battle.
  startAttack: {
    run: (
      room: GameRoom,
      currentPlayer: Player,
      { soldierIds, targetVertexId, defenderName }: {
        roomId: string;
        soldierIds: string[];
        targetVertexId: string;
        defenderName?: string;
      }
    ) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;
      // A battle can only be started during the Action phase, on your turn.
      if (turnState.phase !== 'Action' || turnState.player !== currentPlayer.name) {
        return fail('You can only start a battle on your turn in the Action phase');
      }
      // Only one battle at a time: the board freeze (battle / open wall
      // gate) is enforced by freezeWhileBusy around this table.

      // Authoritative rules live in common (shared with the UI).
      const check = canStartBattle(room, currentPlayer.name, soldierIds, targetVertexId, defenderName);
      if (!check.allowed) return fail(check.reason ?? 'Cannot start a battle here');

      // Create the battle state and move to the battle phase.
      room.battleState = createBattleState(room, currentPlayer.name, soldierIds, targetVertexId, defenderName);

      // Track the soldiers as having acted (Rules.md line 30).
      for (const sid of soldierIds) {
        turnState.soldiersActedThisTurn.push(sid);
      }
    },
  },

  // Roll the die for one soldier during the rolling phase; once every
  // soldier on both sides has rolled, the round resolves.
  rollBattleDie: {
    run: (room: GameRoom, currentPlayer: Player, { soldierId }: { roomId: string; soldierId: string }) => {
      const board = room.board;
      if (!board || !room.battleState) return fail('No battle in progress');
      if (room.battleState.phase !== 'rolling') {
        return fail('The battle is not in the rolling phase');
      }
      const battle = room.battleState;
      if (!canRollBattleDie(battle, currentPlayer.name, soldierId)) {
        return fail('Cannot roll for this soldier');
      }

      // Roll the die and record the result.
      rollBattleDie(battle, currentPlayer.name, soldierId);

      let effects: GameEffect[] | undefined;
      const resolved = resolveBattleRoundIfComplete(battle);
      if (resolved !== battle) {
        room.battleState = resolved;
        // The robber's payoff is immediate, but uses the same recorded verdict.
        if (resolved.robberFight) {
          effects = applyRobberFightOutcome(room, resolved);
          resolved.phase = 'finished';
        } else if (battleSideDown(resolved)) {
          applyContinueBattle(room);
        }
      }
      return effects ? { effects } : undefined;
    },
  },

  // Dismiss the battle window once the outcome has been seen. Open: any
  // socket may dismiss it — spectators watching the battle need the window
  // to close too — including after the battle's own win ended the game, and
  // for a defender the battle just knocked out (hence allowFinished, which
  // skips both the game-over and the knocked-out gates). A pending post-win
  // robber move (robberDefeatedBy) survives the dismissal — it is resolved
  // by `moveRobberAfterWin`, or expires when the Action phase advances.
  // Only the battle state clears.
  exitBattle: {
    allowFinished: true,
    open: (room: GameRoom) => {
      if (!room.battleState || room.battleState.phase !== 'finished') {
        return { broadcast: false };
      }
      room.battleState = null;
      passKnockedOutTurn(room);
    },
  },

  // Continue the battle to the next round: applies the resolved round's
  // casualties to the board, then either ends the battle (if a side has no
  // living troops left) or resets all rolls and
  // starts the next round.
  continueBattle: {
    run: (room: GameRoom, currentPlayer: Player) => {
      // Only the attacker can continue a battle (Rules.md line 7), and only
      // once the round has been resolved (betweenRounds).
      const check = canDriveBattle(room, currentPlayer.name);
      if (!check.allowed) return fail(check.reason ?? 'Cannot continue this battle');
      applyContinueBattle(room);
    },
  },

  // The attacker may end the battle after any resolved round — even while
  // both sides still have troops. Ending while undecided is a forfeit: the
  // attacker is marked as having fled and the defender is credited the win.
  endBattle: {
    run: (room: GameRoom, currentPlayer: Player) => {
      const check = canDriveBattle(room, currentPlayer.name);
      if (!check.allowed) {
        return fail(
          check.reason === 'Only the attacker can continue this battle'
            ? 'Only the attacker can end this battle'
            : check.reason ?? 'Cannot end this battle'
        );
      }
      applyEndBattle(room);
    },
  },

  // The winner of a robber fight moves the robber to a hex adjacent to its
  // current position (Rules.md: "after the robber is defeated, the winner
  // can move the robber to any adjacent hex").
  moveRobberAfterWin: {
    run: (room: GameRoom, player: Player, { hexId }: { roomId: string; hexId: string }) => {
      const check = canMoveRobberAfterWin(room, player.name, hexId);
      if (!check.allowed) return fail(check.reason ?? 'Cannot move the robber there');
      applyMoveRobberAfterWin(room, hexId);
    },
  },
}, ['startAttack']);
