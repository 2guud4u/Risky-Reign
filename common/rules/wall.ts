/**
 * Wall rules — the full rule, not just the check half.
 *
 * A wall is a flag on a `RoadObj` (`isWall`): the road still exists, but an
 * enemy soldier crossing that edge is held at the gate — `moveSoldier` does
 * not move; the action layer opens a `wallGate` pending instead (the crosser
 * guesses 1-6, the wall owner rolls a d6; match = cross, miss = stay — the
 * soldier's action is spent either way). The owner's own soldiers cross
 * freely.
 */
import type { Board, EdgeId, VertexId } from '../types/Board';
import type { BuildCheck } from '../types/Logic';
import type { Player } from '../types/Player';
import type { GameRoom } from '../types/Room';
import type { SoldierObj } from '../types/Pieces';
import { WallPrice, WALL_GATE_REVEAL_MS } from '../Constant';
import { canAfford } from '../utils/logic';
import { addPrice, subtractPrice } from '../utils/trade';
import { refundSoldierAction, type UndoRules } from './undo';

const pass: BuildCheck = { allowed: true, reason: null };
const fail = (reason: string): BuildCheck => ({ allowed: false, reason });

/**
 * Does moving `soldier` onto `targetVertexId` cross an enemy wall? Returns
 * the gate context for the pending (the edge and its owner) or null when the
 * crossing is free — own walls never gate. Pure geometry; the action layer
 * decides to open the pending instead of moving.
 */
export function moveCrossesWall(
  board: Board,
  soldier: SoldierObj,
  targetVertexId: VertexId
): { edgeId: EdgeId; wallOwnerName: string } | null {
  const target = board.vertices[targetVertexId];
  if (!target) return null;
  for (const edgeId of target.roadIds) {
    const edge = board.edges[edgeId];
    if (!edge || edge.roadId === null) continue;
    const other = edge.vertexAId === soldier.vertexId ? edge.vertexBId : edge.vertexAId;
    if (other !== targetVertexId) continue;
    const road = board.roads[edge.roadId];
    if (road?.isWall && road.ownerId !== soldier.owner) {
      return { edgeId, wallOwnerName: road.ownerId };
    }
  }
  return null;
}

/** Wall-upgrade check: Build phase, your turn, your plain road, 2 brick. */
export function canUpgradeRoadToWall(room: GameRoom, player: Player, edgeId: EdgeId): BuildCheck {
  if (!room.wallsEnabled) return fail('Walls are disabled in this game');
  const turn = room.turnState;
  if (turn.player !== player.name) return fail('Not your turn');
  if (turn.phase !== 'Build') return fail('Walls can only be built in the Build phase');
  const edge = room.board?.edges[edgeId];
  if (!edge) return fail('Edge not found');
  const road = edge.roadId ? room.board!.roads[edge.roadId] : undefined;
  if (!road) return fail('There is no road on that edge');
  if (road.ownerId !== player.name) return fail('You can only fortify your own roads');
  if (road.isWall) return fail('That road is already a wall');
  if (!canAfford(player.resources, WallPrice))
    return fail('Not enough resources for a wall (2 brick)');
  return pass;
}

export function applyUpgradeRoadToWall(room: GameRoom, player: Player, edgeId: EdgeId): void {
  const edge = room.board!.edges[edgeId];
  const road = room.board!.roads[edge.roadId!];
  player.resources = subtractPrice(player.resources, WallPrice);
  road.isWall = true;
  room.turnState.undoLog.push({ kind: 'upgradeRoadToWall', roadId: road.id });
}

/**
 * Guess check: the crosser owes a 1-6 guess per soldier on the pending wall gate.
 */
export function canWallGuess(room: GameRoom, player: Player, gateId: string, guesses: number[]): BuildCheck {
  if (!room.wallsEnabled) return fail('Walls are disabled in this game');
  const gate = room.wallGate;
  if (!gate) return fail('No wall gate is pending');
  if (gate.id !== gateId) return fail('This wall crossing is no longer active');
  if (gate.crosserName !== player.name) return fail('You are not the one crossing');
  if (gate.guesses !== null || gate.roll !== null) return fail('A guess is already in — the wall owner must roll');
  if (!Array.isArray(guesses)) return fail('Choose one number per soldier');
  if (guesses.length !== gate.soldierIds.length) return fail('Choose one number per soldier');
  for (const guess of guesses) {
    if (!Number.isInteger(guess) || guess < 1 || guess > 6)
      return fail('Guess must be a whole number from 1 to 6');
  }
  return pass;
}

export function applyWallGuess(room: GameRoom, _player: Player, guesses: number[]): void {
  room.wallGate!.guesses = guesses;
}

/**
 * Wall-owner roll check: once the guesses are in, the wall owner resolves the
 * gate (the server supplies the d6 roll to `applyRollWallGate`).
 */
export function canRollWallGate(room: GameRoom, player: Player, gateId: string): BuildCheck {
  if (!room.wallsEnabled) return fail('Walls are disabled in this game');
  const gate = room.wallGate;
  if (!gate) return fail('No wall gate is pending');
  if (gate.id !== gateId) return fail('This wall crossing is no longer active');
  if (gate.wallOwnerName !== player.name) return fail('Only the wall owner rolls the gate');
  if (gate.roll !== null) return fail('The gate already resolved');
  if (gate.guesses === null) return fail('Wait for the crosser to guess first');
  return pass;
}

/**
 * Apply the resolving roll: matches move soldiers onto the target vertex
 * (undoable crossing); misses leave them in place. Each soldier's action is
 * consumed either way. The gate keeps the roll on record briefly (cleared
 * server-side after WALL_GATE_REVEAL_MS) so every client can show the
 * outcome before it disappears.
 */
export function applyRollWallGate(
  room: GameRoom,
  _player: Player,
  roll: number
): void {
  const board = room.board!;
  const gate = room.wallGate!;
  
  // If any participant is missing at resolution, clear the gate without partial effects.
  for (const soldierId of gate.soldierIds) {
    if (!board.soldiers[soldierId]) {
      room.wallGate = null;
      return;
    }
  }
  
  gate.roll = roll;
  
  // Iterate in gate order, spend each action exactly once.
  for (let i = 0; i < gate.soldierIds.length; i++) {
    const soldierId = gate.soldierIds[i];
    const soldier = board.soldiers[soldierId];
    const crossed = gate.guesses![i] === roll;
    
    if (crossed) {
      room.turnState.undoLog.push({
        kind: 'wallGateCross',
        soldierId: soldier.id,
        originalVertexId: soldier.vertexId,
        wasStationed: soldier.stationed,
      });
      soldier.vertexId = gate.targetVertexId;
      soldier.stationed = false; // crossing out of a garrison clears the flag
    }
    
    room.turnState.soldiersActedThisTurn.push(soldierId);
  }
}

export const WALL_UNDO: Pick<UndoRules, 'upgradeRoadToWall' | 'wallGateCross'> = {
  upgradeRoadToWall: {
    phase: 'Build',
    reverse: (_room, board, player, entry) => {
      player.resources = addPrice(player.resources, WallPrice);
      const road = board.roads[entry.roadId];
      if (road) road.isWall = false;
    },
  },
  wallGateCross: {
    phase: 'Action',
    reverse: (room, board, _player, entry) => {
      const soldier = board.soldiers[entry.soldierId];
      if (soldier) {
        soldier.vertexId = entry.originalVertexId;
        soldier.stationed = entry.wasStationed;
      }
      refundSoldierAction(room.turnState, entry.soldierId);
    },
  },
};
