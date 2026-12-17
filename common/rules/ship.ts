/**
 * Ship rules — the full rule, not just the check half.
 *
 * Ships live on water vertices (coast = 1 land hex, sea = 0), possibly over a
 * settlement, and stack: up to MAX_SHIPS_PER_VERTEX of them share one vertex,
 * any mix of owners. They move stepwise along adjacent water vertices during
 * their owner's Action phase, spending `turnState.shipSteps[shipId]` — set by
 * the server whenever an Action phase opens to `shipStepsForTurn(roll)`.
 * Troops board and land only on the ship's own coast vertex and ride it
 * (`aboardShipId`). An empty ship belongs to whoever sails or boards it; a
 * crewed ship answers only to its owner and can't be boarded by others.
 */
import type { Board, EdgeId, VertexId } from '../types/Board';
import type { BuildCheck, RollResult } from '../types/Logic';
import type { Player } from '../types/Player';
import type { GameRoom } from '../types/Room';
import type { ShipObj } from '../types/Board';
import type { SoldierObj } from '../types/Pieces';
import { ShipPrice, ShipSettlePrice, MAX_SETTLEMENTS } from '../Constant';
import { canAfford } from '../utils/logic';
import { addPrice, subtractPrice } from '../utils/trade';
import { rollTotal } from '../utils/dice';
import { playerSettlementVertexIds } from '../utils/placement';
import {
  adjacentVertexIds,
  coastVertexReachable,
  isCoastVertex,
  isWaterVertex,
} from '../utils/water';
import { boardBusy } from './pending';
import { refundSoldierAction, type UndoRules } from './undo';

const pass: BuildCheck = { allowed: true, reason: null };
const fail = (reason: string): BuildCheck => ({ allowed: false, reason });

/** Steps a ship gets this Action phase: half the dice total, rounded up. */
export function shipStepsForTurn(roll: RollResult): number {
  return Math.ceil(rollTotal(roll.die1 ?? 0, roll.die2 ?? 0) / 2);
}

/**
 * Sailing allowance granted to `ship` when an Action phase opens: the dice
 * steps plus The Admiral's +1 per ship the holder owns. Undoing a sail
 * refunds against the same allowance, so a granted bonus step is never lost.
 */
export function sailAllowance(room: GameRoom, roll: RollResult, ship: { ownerId: string }): number {
  return shipStepsForTurn(roll) + (room.bonuses?.hasAdmiral?.[ship.ownerId] ? 1 : 0);
}

/** Soldiers embarked on the given ship. */
export function troopsAboard(board: Board, shipId: string): SoldierObj[] {
  return Object.values(board.soldiers).filter((s) => s.aboardShipId === shipId);
}

/**
 * Ship capacity in slots: a ship carries at most SHIP_CAPACITY slots of crew,
 * and a cannon occupies two slots (it is wider than a soldier). The check is
 * the only gate — existing over-capacity crews are grandfathered, they simply
 * cannot board more until the ship has room.
 */
export const SHIP_CAPACITY = 4;

/** Slots one soldier occupies aboard a ship: a cannon takes two. */
export const shipSlotCost = (soldier: SoldierObj): number => (soldier.type === 'cannon' ? 2 : 1);

/** Slots currently occupied by the crew of the given ship. */
export function slotsAboard(board: Board, shipId: string): number {
  return troopsAboard(board, shipId).reduce((sum, s) => sum + shipSlotCost(s), 0);
}

/** Can `soldier` board `shipId` without exceeding the ship's slot capacity? */
export function canBoardCapacity(board: Board, soldier: SoldierObj, shipId: string): BuildCheck {
  const used = slotsAboard(board, shipId);
  const cost = shipSlotCost(soldier);
  if (used + cost > SHIP_CAPACITY)
    return fail(`The ship is full (${used}/${SHIP_CAPACITY} slots; a cannon takes 2)`);
  return pass;
}

/** The ships standing on this vertex — stacked ships share it. */
export function shipsAt(board: Board, vertexId: VertexId): ShipObj[] {
  return Object.values(board.ships).filter((s) => s.vertexId === vertexId);
}

/**
 * How many ships may share one water vertex. Stacking is legal for any mix of
 * owners; the cap keeps the fan-out on the board readable (two per vertex:
 * each hull, badge, and crew panel still reads on its own).
 */
export const MAX_SHIPS_PER_VERTEX = 2;

/** BuildCheck for anchoring one more ship on `vertexId`'s stack. */
export function shipStackCheck(board: Board, vertexId: VertexId): BuildCheck {
  const count = shipsAt(board, vertexId).length;
  if (count >= MAX_SHIPS_PER_VERTEX)
    return fail(`That vertex is full (${MAX_SHIPS_PER_VERTEX} ships)`);
  return pass;
}

/**
 * Build check: Build phase, your turn, a coast vertex (touches exactly one
 * land hex) that one of your roads or settlements touches, with room on its
 * ship stack and no settlement, and you can pay 1 wood + 1 sheep.
 */
export function canBuildShip(room: GameRoom, player: Player, vertexId: VertexId): BuildCheck {
  if (!room.shipsEnabled) return fail('Ships are disabled in this game');
  const turn = room.turnState;
  if (turn.player !== player.name) return fail('Not your turn');
  if (turn.phase !== 'Build') return fail('Ships can only be built in the Build phase');
  const board = room.board;
  const vertex = board?.vertices[vertexId];
  if (!board || !vertex) return fail('Vertex not found');
  if (!isCoastVertex(board, vertexId)) return fail('Ships are built on coast vertices');
  if (vertex.settlementId !== null) return fail('A settlement already stands there');
  const stack = shipStackCheck(board, vertexId);
  if (!stack.allowed) return stack;
  if (!coastVertexReachable(board, vertexId, player.name))
    return fail('The coast vertex must touch one of your roads or settlements');
  if (!canAfford(player.resources, ShipPrice))
    return fail('Not enough resources for a ship (1 wood, 1 sheep)');
  return pass;
}

export function applyBuildShip(
  room: GameRoom,
  player: Player,
  vertexId: VertexId,
  shipId: string
): void {
  player.resources = subtractPrice(player.resources, ShipPrice);
  room.board!.ships[shipId] = { id: shipId, vertexId, ownerId: player.name };
  room.turnState.undoLog.push({ kind: 'buildShip', shipId });
}

type SailingRoom = Pick<GameRoom, 'shipsEnabled' | 'turnState' | 'board'>;

function sailingShip(room: SailingRoom, playerName: string, shipId: string):
  { board: Board; ship: ShipObj; steps: number } | { reason: string } {
  if (!room.shipsEnabled) return { reason: 'Ships are disabled in this game' };
  const turn = room.turnState;
  if (turn.player !== playerName) return { reason: 'Not your turn' };
  if (turn.phase !== 'Action') return { reason: 'Ships can only move in the Action phase' };
  const board = room.board;
  const ship = board?.ships[shipId];
  if (!board || !ship) return { reason: 'Ship not found' };
  if (ship.ownerId !== playerName && troopsAboard(board, shipId).length > 0)
    return { reason: 'Only the owner can move a crewed ship' };
  // A stationed cannon aboard blocks the whole ship: it is emplaced, so the
  // ship cannot sail (or settle) until the cannon unstations.
  const stationedAboard = troopsAboard(board, shipId).some(
    (s) => s.type === 'cannon' && s.stationed
  );
  if (stationedAboard)
    return { reason: 'Unstation the cannon aboard before moving the ship' };
  const steps = turn.shipSteps?.[shipId] ?? 0;
  if (steps <= 0) return { reason: 'This ship has no movement left this phase' };
  return { board, ship, steps };
}

function sailDestinationCheck(board: Board, vertexId: VertexId): BuildCheck {
  if (!board.vertices[vertexId]) return fail('Vertex not found');
  if (!isWaterVertex(board, vertexId)) return fail('Ships can only sail to sea or coast vertices');
  return shipStackCheck(board, vertexId);
}

/** Validate one hop — the ship must move to an adjacent water vertex with room on its stack. */
export function canMoveShip(room: SailingRoom, player: Pick<Player, 'name'>, shipId: string, vertexId: VertexId): BuildCheck {
  const start = sailingShip(room, player.name, shipId);
  if ('reason' in start) return fail(start.reason);
  if (!adjacentVertexIds(start.board, start.ship.vertexId).includes(vertexId))
    return fail('Ships move one adjacent vertex at a time');
  return sailDestinationCheck(start.board, vertexId);
}

/** Shortest legal hop list to each reachable destination, and why none are offered. */
export function planShipSail(
  room: SailingRoom & Pick<GameRoom, 'battleState' | 'wallGate' | 'cannonShot'>,
  playerName: string,
  shipId: string,
): {
  check: BuildCheck;
  paths: Map<VertexId, VertexId[]>;
} {
  const paths = new Map<VertexId, VertexId[]>();
  const busy = boardBusy(room);
  if (busy) return { check: fail(busy), paths };
  const start = sailingShip(room, playerName, shipId);
  if ('reason' in start) return { check: fail(start.reason), paths };

  const { board, ship, steps } = start;
  const queue: { at: VertexId; path: VertexId[] }[] = [{ at: ship.vertexId, path: [] }];
  for (let i = 0; i < queue.length; i++) {
    const { at, path } = queue[i];
    for (const next of adjacentVertexIds(board, at)) {
      if (next === ship.vertexId || paths.has(next) || !sailDestinationCheck(board, next).allowed) continue;
      const extended = [...path, next];
      paths.set(next, extended);
      if (extended.length < steps) queue.push({ at: next, path: extended });
    }
  }
  const check = paths.size > 0 ? pass : fail('No open water vertex next to this ship');
  return { check, paths };
}

/** Keep the crew on the ship's vertex (they ride it). */
export function moveCrewWithShip(board: Board, shipId: string): void {
  const ship = board.ships[shipId];
  for (const s of troopsAboard(board, shipId)) s.vertexId = ship.vertexId;
}

export function applyMoveShip(room: GameRoom, player: Player, shipId: string, vertexId: VertexId): void {
  const board = room.board!;
  const ship = board.ships[shipId];
  room.turnState.undoLog.push({
    kind: 'moveShip',
    shipId,
    originalVertexId: ship.vertexId,
    originalOwnerId: ship.ownerId,
  });
  ship.vertexId = vertexId;
  ship.ownerId = player.name; // an empty ship changes hands; the owner's stays
  moveCrewWithShip(board, shipId);
  room.turnState.shipSteps[shipId] = (room.turnState.shipSteps[shipId] ?? 0) - 1;
  // Record the sail so the crew cannot disembark this same turn.
  if (!room.turnState.shipsMoved.includes(shipId)) room.turnState.shipsMoved.push(shipId);
}

/**
 * Embark check: Action phase; one of your soldiers (action still free)
 * standing on the ship's own coast vertex boards it. The ship must be yours
 * or empty — boarding an empty ship claims it.
 */
export function canEmbarkSoldier(
  room: GameRoom,
  player: Player,
  soldierId: string,
  shipId: string
): BuildCheck {
  if (!room.shipsEnabled) return fail('Ships are disabled in this game');
  const turn = room.turnState;
  if (turn.player !== player.name) return fail('Not your turn');
  if (turn.phase !== 'Action') return fail('Soldiers can only act in the Action phase');
  const board = room.board;
  const soldier = board?.soldiers[soldierId];
  if (!board || !soldier) return fail('Soldier not found');
  if (soldier.owner !== player.name) return fail('You can only command your own soldiers');
  if (turn.soldiersActedThisTurn.includes(soldierId))
    return fail('This soldier already used its action this phase');
  if (turn.soldiersCreatedThisTurn.includes(soldierId))
    return fail('A freshly built soldier cannot act this turn');
  if (turn.soldiersHealedThisTurn.includes(soldierId))
    return fail('A freshly healed soldier cannot act this turn');
  if (soldier.aboardShipId !== null) return fail('This soldier is already aboard a ship');
  if (soldier.type === 'cannon' && soldier.stationed)
    return fail('A stationed cannon must be unstationed before moving');
  const ship = board.ships[shipId];
  if (!ship) return fail('Ship not found');
  if (ship.ownerId !== player.name && troopsAboard(board, shipId).length > 0)
    return fail('You can’t board another player’s crewed ship');
  if (soldier.vertexId !== ship.vertexId) return fail('Soldiers board from the ship’s own vertex');
  const capacity = canBoardCapacity(board, soldier, shipId);
  if (!capacity.allowed) return capacity;
  return pass;
}

export function applyEmbarkSoldier(
  room: GameRoom,
  _player: Player,
  soldierId: string,
  shipId: string
): void {
  const board = room.board!;
  const soldier = board.soldiers[soldierId];
  const ship = board.ships[shipId];
  room.turnState.undoLog.push({
    kind: 'embarkSoldier',
    soldierId,
    shipId,
    originalOwnerId: ship.ownerId,
    wasStationed: soldier.stationed,
  });
  soldier.aboardShipId = shipId;
  soldier.stationed = false; // leaving a garrison clears the flag
  ship.ownerId = soldier.owner; // boarding an empty ship claims it
  room.turnState.soldiersActedThisTurn.push(soldierId);
}

/**
 * Disembark check: Action phase; your aboard soldier lands on the ship's own
 * vertex, which must be a coast vertex (a ship in open sea can't unload).
 * Landing onto a settlement is fine — capturing it is a separate action.
 */
export function canDisembarkSoldier(
  room: GameRoom,
  player: Player,
  soldierId: string,
  vertexId: VertexId
): BuildCheck {
  if (!room.shipsEnabled) return fail('Ships are disabled in this game');
  const turn = room.turnState;
  if (turn.player !== player.name) return fail('Not your turn');
  if (turn.phase !== 'Action') return fail('Soldiers can only act in the Action phase');
  const board = room.board;
  const soldier = board?.soldiers[soldierId];
  if (!board || !soldier) return fail('Soldier not found');
  if (soldier.owner !== player.name) return fail('You can only command your own soldiers');
  if (turn.soldiersActedThisTurn.includes(soldierId))
    return fail('This soldier already used its action this phase');
  if (soldier.aboardShipId === null) return fail('This soldier is not aboard a ship');
  if (soldier.type === 'cannon' && soldier.stationed)
    return fail('A stationed cannon must be unstationed before moving');
  const ship = board.ships[soldier.aboardShipId];
  if (!ship) return fail('Ship not found');
  if (!board.vertices[vertexId]) return fail('Vertex not found');
  if (vertexId !== ship.vertexId) return fail('Soldiers land on the ship’s own vertex');
  if (!isCoastVertex(board, vertexId)) return fail('The ship must be at the coast to unload');
  // A ship that sailed this turn keeps its crew aboard: disembarking on the
  // same turn it moved is not allowed.
  if ((turn.shipsMoved ?? []).includes(ship.id))
    return fail('The ship must wait a turn before disembarking');
  return pass;
}

export function applyDisembarkSoldier(
  room: GameRoom,
  _player: Player,
  soldierId: string,
  vertexId: VertexId
): void {
  const soldier = room.board!.soldiers[soldierId];
  const shipId = soldier.aboardShipId!;
  room.turnState.undoLog.push({ kind: 'disembarkSoldier', soldierId, shipId });
  soldier.vertexId = vertexId;
  soldier.aboardShipId = null;
  soldier.stationed = false;
  room.turnState.soldiersActedThisTurn.push(soldierId);
}

/**
 * Convert check: Action phase, your turn, your crewed ship settles on its own
 * coast vertex (touching exactly one land hex) for 1 brick + 1 wheat — no
 * road, no garrison. The ship must carry at least one troop (a stationed
 * cannon aboard blocks settling until unstationed); an enemy soldier standing
 * on the coast vertex blocks it, while friendly troops and other hulls stacked
 * there do not.
 */
export function canConvertShipToSettlement(
  room: GameRoom,
  player: Player,
  shipId: string,
  vertexId: VertexId
): BuildCheck {
  if (!room.shipsEnabled) return fail('Ships are disabled in this game');
  const turn = room.turnState;
  if (turn.player !== player.name) return fail('Not your turn');
  if (turn.phase !== 'Action') return fail('Ships can only settle in the Action phase');
  const board = room.board;
  const ship = board?.ships[shipId];
  if (!board || !ship) return fail('Ship not found');
  if (ship.ownerId !== player.name) return fail('You can only settle your own ship');
  const vertex = board.vertices[vertexId];
  if (!vertex) return fail('Vertex not found');
  if (vertexId !== ship.vertexId) return fail('A ship can only settle on its own vertex');
  if (!isCoastVertex(board, vertexId)) return fail('Ships settle on coast vertices');
  const crew = troopsAboard(board, shipId);
  if (crew.length === 0) return fail('At least one troop must be aboard to settle the ship');
  // A stationed cannon aboard blocks settling too: the cannon is emplaced and
  // must unstation before the ship is spent.
  if (crew.some((s) => s.type === 'cannon' && s.stationed))
    return fail('Unstation the cannon aboard before settling the ship');
  if (vertex.settlementId !== null) return fail('Vertex already occupied');
  if (playerSettlementVertexIds(board, player.name).length >= MAX_SETTLEMENTS)
    return fail(`You already have the maximum ${MAX_SETTLEMENTS} settlements (including cities)`);
  const hasAdjacentSettlement = vertex.roadIds.some((edgeId: EdgeId) => {
    const edge = board.edges[edgeId];
    if (!edge) return false;
    const other = edge.vertexAId === vertexId ? edge.vertexBId : edge.vertexAId;
    return board.vertices[other]?.settlementId !== null;
  });
  if (hasAdjacentSettlement) return fail('Too close to an existing settlement');
  // Enemy troops standing on the coast vertex block founding; a stacked hull
  // and its crew do not — the converting ship is spent and any other hull
  // there simply stays anchored.
  const enemyOnFoot = Object.values(board.soldiers).some(
    (s) => s.vertexId === vertexId && s.owner !== player.name && s.aboardShipId === null,
  );
  if (enemyOnFoot) return fail('Enemy troops occupy this coast vertex');
  if (!canAfford(player.resources, ShipSettlePrice))
    return fail('Not enough resources (1 brick, 1 wheat)');
  return pass;
}

/**
 * Apply the conversion: the ship becomes a settlement on the coast vertex and
 * its embarked troops disembark onto it for free (no garrison spawns).
 */
export function applyConvertShipToSettlement(
  room: GameRoom,
  player: Player,
  shipId: string,
  vertexId: VertexId,
  settlementId: string
): void {
  const board = room.board!;
  player.resources = subtractPrice(player.resources, ShipSettlePrice);
  const shipVertexId = board.ships[shipId].vertexId;
  const troopIds = troopsAboard(board, shipId).map((s) => s.id);
  const stationedTroopIds = troopIds.filter((id) => board.soldiers[id].stationed);
  for (const id of troopIds) {
    const s = board.soldiers[id];
    s.vertexId = vertexId;
    s.aboardShipId = null;
    s.stationed = false;
  }
  delete board.ships[shipId];
  board.settlements[settlementId] = {
    id: settlementId,
    vertexId,
    ownerId: player.name,
    level: 'settlement',
    builtAt: Date.now(),
  };
  board.vertices[vertexId].settlementId = settlementId;
  room.turnState.undoLog.push({
    kind: 'convertShipToSettlement',
    shipId,
    settlementId,
    vertexId,
    troopIds,
    stationedTroopIds,
    shipVertexId,
    paidPrice: ShipSettlePrice,
    phase: 'Action',
  });
}

export const SHIP_UNDO: Pick<UndoRules, 'buildShip' | 'moveShip' | 'embarkSoldier' | 'disembarkSoldier' | 'convertShipToSettlement'> = {
  buildShip: {
    phase: 'Build',
    reverse: (_room, board, player, entry) => {
      player.resources = addPrice(player.resources, ShipPrice);
      delete board.ships[entry.shipId];
    },
  },
  moveShip: {
    phase: 'Action',
    reverse: (room, board, _player, entry) => {
      const ship = board.ships[entry.shipId];
      if (!ship) return;
      ship.vertexId = entry.originalVertexId;
      ship.ownerId = entry.originalOwnerId;
      // Anyone who has left the ship since the move stays where they are.
      moveCrewWithShip(board, entry.shipId);
      const { shipSteps } = room.turnState;
      shipSteps[entry.shipId] = Math.min(
        sailAllowance(room, room.roll, ship),
        (shipSteps[entry.shipId] ?? 0) + 1,
      );
      // Undoing the sail restores the crew's ability to disembark.
      room.turnState.shipsMoved = room.turnState.shipsMoved.filter((id) => id !== entry.shipId);
    },
  },
  embarkSoldier: {
    phase: 'Action',
    reverse: (room, board, _player, entry) => {
      const soldier = board.soldiers[entry.soldierId];
      if (soldier) {
        soldier.aboardShipId = null;
        soldier.stationed = entry.wasStationed;
      }
      const ship = board.ships[entry.shipId];
      if (ship) ship.ownerId = entry.originalOwnerId;
      refundSoldierAction(room.turnState, entry.soldierId);
    },
  },
  disembarkSoldier: {
    phase: 'Action',
    reverse: (room, board, _player, entry) => {
      const soldier = board.soldiers[entry.soldierId];
      if (soldier) {
        soldier.aboardShipId = entry.shipId;
        // The ship may have moved since the soldier landed.
        const ship = board.ships[entry.shipId];
        if (ship) soldier.vertexId = ship.vertexId;
      }
      refundSoldierAction(room.turnState, entry.soldierId);
    },
  },
  convertShipToSettlement: {
    phase: (entry) => entry.phase,
    reverse: (_room, board, player, entry) => {
      player.resources = addPrice(player.resources, entry.paidPrice ?? ShipSettlePrice);
      delete board.settlements[entry.settlementId];
      const vertex = board.vertices[entry.vertexId];
      if (vertex?.settlementId === entry.settlementId) vertex.settlementId = null;

      const shipVertexId = entry.shipVertexId ?? entry.vertexId;
      board.ships[entry.shipId] = {
        id: entry.shipId,
        vertexId: shipVertexId,
        ownerId: player.name,
      };
      const stationed = new Set(entry.stationedTroopIds);
      for (const id of entry.troopIds) {
        const troop = board.soldiers[id];
        if (!troop) continue;
        troop.vertexId = shipVertexId;
        troop.aboardShipId = entry.shipId;
        troop.stationed = stationed.has(id);
      }
    },
  },
};
