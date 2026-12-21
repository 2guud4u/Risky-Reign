/**
 * Soldier actions: moving a garrisoned soldier, healing one, capturing a
 * settlement/city, and fighting the robber 1v1. The check half
 * comes from common's validators; the apply half (per-turn tracking, undo
 * entries, road transfers, heal payment, battle creation) lives here.
 * fightRobber only creates the robber-fight BattleState — its outcome is
 * applied later by the battle domain (see rollBattleDie).
 */
import {
  canMoveSoldierTo,
  canHealSoldierAt,
  canCaptureSettlementAt,
  captureRoadTransfers,
  canFightRobber,
  createRobberBattleState,
  rollDie,
  subtractPrice,
  healPriceFor,
  ResourceKey,
  refundSoldierAction,
  moveCrossesWall,
  GameRoom,
  Player,
  type UndoRules,
} from 'common';
import type { ActionEntry } from '../dispatch';
import { fail, newId } from './shared';
import { freezeWhileBusy } from './boardFreeze';

export const SOLDIER_ACTIONS: Record<string, ActionEntry> = freezeWhileBusy({
  moveSoldier: {
    run: (
      room: GameRoom,
      currentPlayer: Player,
      { soldierId, targetVertexId }: { roomId: string; soldierId: string; targetVertexId: string }
    ) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      const check = canMoveSoldierTo(board, turnState, currentPlayer.name, soldierId, targetVertexId);
      if (!check.allowed) return fail(check.reason ?? 'Cannot move soldier there');

      // Crossing an enemy wall doesn't move: it opens a wall gate — the
      // crosser owes a guess, then the wall owner rolls. No action is
      // consumed yet; the gate's roll consumes it either way.
      const soldier = board.soldiers[soldierId];
      if (soldier && room.wallsEnabled) {
        const gate = moveCrossesWall(board, soldier, targetVertexId);
        if (gate) {
          openWallGate(room, currentPlayer, [soldierId], targetVertexId, gate);
          return;
        }
      }

      // Move the soldier to the new vertex.
      if (soldier) {
        const originalVertexId = soldier.vertexId;
        soldier.vertexId = targetVertexId;

        // Record the move so it can be undone (returns the soldier to its
        // original vertex and refunds its action for this phase).
        turnState.undoLog.push({
          kind: 'moveSoldier',
          soldierId,
          originalVertexId,
        });
      }

      // Each soldier gets one action per Action phase (Rules.md "One action per
      // action phase").
      turnState.soldiersActedThisTurn.push(soldierId);
    },
  },

  crossWall: {
    run: (
      room: GameRoom,
      currentPlayer: Player,
      { soldierIds, targetVertexId }: { roomId: string; soldierIds: string[]; targetVertexId: string }
    ) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      if (!Array.isArray(soldierIds) || soldierIds.length < 2) return fail('Pick at least two different soldiers');
      const uniqueIds = [...new Set(soldierIds)];
      if (uniqueIds.length !== soldierIds.length) return fail('Pick at least two different soldiers');

      // Validate all soldiers can move to the target and check they share an origin.
      const originIds = new Set<string>();
      for (const soldierId of uniqueIds) {
        const soldier = board.soldiers[soldierId];
        if (!soldier) return fail('Choose soldiers crossing the same enemy wall');
        if (soldier.type !== 'infantry') return fail('Choose soldiers crossing the same enemy wall');
        originIds.add(soldier.vertexId);

        const check = canMoveSoldierTo(board, room.turnState, currentPlayer.name, soldierId, targetVertexId);
        if (!check.allowed) return fail(check.reason ?? 'Cannot move soldier there');
      }

      if (originIds.size !== 1) return fail('Choose soldiers crossing the same enemy wall');
      const originId = [...originIds][0];
      if (originId === targetVertexId) return fail('Choose soldiers crossing the same enemy wall');

      // Check that the move crosses an enemy wall.
      const soldier = board.soldiers[uniqueIds[0]];
      if (!room.wallsEnabled) return fail('Walls are disabled in this game');
      const gate = moveCrossesWall(board, soldier, targetVertexId);
      if (!gate) return fail('Choose soldiers crossing the same enemy wall');

      openWallGate(room, currentPlayer, uniqueIds, targetVertexId, gate);
    },
  },

  captureSettlement: {
    run: (
      room: GameRoom,
      currentPlayer: Player,
      { soldierId, vertexId }: { roomId: string; soldierId: string; vertexId: string }
    ) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      // A capture is done by exactly one soldier (own, on the vertex, no
      // enemy or other troops there, action still available).
      if (typeof soldierId !== 'string') return fail('Pick one soldier to capture with');
      const check = canCaptureSettlementAt(board, turnState, currentPlayer.name, soldierId, vertexId);
      if (!check.allowed) return fail(check.reason ?? 'Cannot capture this settlement');

      const settlement = board.settlements[board.vertices[vertexId].settlementId!];
      const roads = captureRoadTransfers(board, currentPlayer.name, vertexId);
      settlement.ownerId = currentPlayer.name;
      for (const road of roads) road.ownerId = currentPlayer.name;

      // Count the capture toward Conqueror when the building was built by
      // someone else (Rules.md "Conqueror": capturing an enemy building).
      // `originalOwner` is set at creation and never updated by captures; a
      // missing value means a legacy building — treat it as the owner's own.
      const originalOwner = settlement.originalOwner ?? settlement.ownerId;
      if (originalOwner !== currentPlayer.name) {
        room.capturesCounted[currentPlayer.name] = (room.capturesCounted[currentPlayer.name] ?? 0) + 1;
      }

      // A capture is final, like a battle or cannon shot.
      turnState.undoLog.length = 0;
      turnState.soldiersActedThisTurn.push(soldierId);
    },
  },

  healSoldier: {
    run: (
      room: GameRoom,
      currentPlayer: Player,
      data: { roomId: string; soldierId: string; payWith?: ResourceKey }
    ) => {
      const { soldierId } = data;
      const payWith = data.payWith;
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      // The heal payment choice is part of the check: 1 card of either Wheat or Sheep.
      const check = canHealSoldierAt(board, turnState, currentPlayer.name, soldierId, currentPlayer.resources, payWith);
      if (!check.allowed) return fail(check.reason ?? 'Cannot heal this soldier');

      // Deduct the chosen heal resource (default to Wheat if unspecified) and
      // restore the soldier (Rules.md "Soldier" — heal: 1 card of Wheat or Sheep).
      const cost = healPriceFor(payWith ?? (currentPlayer.resources.Wheat > 0 ? 'Wheat' : 'Sheep'));
      currentPlayer.resources = subtractPrice(currentPlayer.resources, cost);
      const soldier = board.soldiers[soldierId];
      if (soldier) {
        soldier.injured = false;
      }

      // Track this soldier so it cannot move this turn (Rules.md "Healed
      // soldiers can not move on the same turn").
      turnState.soldiersHealedThisTurn.push(soldierId);

      // Healing consumes the soldier's action for this phase.
      turnState.soldiersActedThisTurn.push(soldierId);
    },
  },

  fightRobber: {
    run: (
      room: GameRoom,
      currentPlayer: Player,
      { soldierId, vertexId }: { roomId: string; soldierId: string; vertexId: string }
    ) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      const check = canFightRobber(room, currentPlayer.name, soldierId, vertexId);
      if (!check.allowed) return fail(check.reason ?? 'Cannot fight the robber here');

      // Start a 1v1 battle against the robber: the HUD is shown, the player
      // rolls their soldier, and the robber's die is auto-rolled. The outcome
      // is applied when the round resolves (see the rollBattleDie handler).
      room.battleState = createRobberBattleState(room, currentPlayer.name, soldierId, vertexId);
      turnState.undoLog.length = 0;
      // Auto-roll the robber's die.
      room.battleState.states['Robber'].soldiers[0].rollNum = rollDie();
      // The fight consumes the soldier's action for this phase.
      turnState.soldiersActedThisTurn.push(soldierId);
    },
  },
}, ['moveSoldier', 'crossWall', 'captureSettlement', 'healSoldier', 'fightRobber']);

export const SOLDIER_UNDO: Pick<UndoRules, 'moveSoldier'> = {
  moveSoldier: {
    phase: 'Action',
    reverse: (room, board, _player, entry) => {
      const soldier = board.soldiers[entry.soldierId];
      if (soldier) soldier.vertexId = entry.originalVertexId;
      refundSoldierAction(room.turnState, entry.soldierId);
    },
  },
};

/**
 * Open a wall gate for the specified soldiers crossing the enemy wall.
 * Initializes both guesses and roll to null. Generates a unique ID for this
 * encounter. No action is spent or move made on open.
 */
export function openWallGate(
  room: GameRoom,
  player: Player,
  soldierIds: string[],
  targetVertexId: string,
  gate: NonNullable<ReturnType<typeof moveCrossesWall>>
): void {
  room.wallGate = {
    id: newId('gate'),
    soldierIds,
    edgeId: gate.edgeId,
    targetVertexId,
    guesses: null,
    roll: null,
    crosserName: player.name,
    wallOwnerName: gate.wallOwnerName,
  };
}
