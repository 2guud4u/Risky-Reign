import {
  Board,
  HexId,
  PixelCoord,
  PublicGameRoom,
  SoldierObj,
  TurnState,
  VertexId,
  boardBusy,
  canKnightSpawnAt,
  canMoveRobberAdjacent,
  canMoveSoldierTo,
  canPlaceRobberOn,
  moveCrossesWall,
  planShipSail,
} from 'common';

/**
 * The board's "who can do what right now" answers, derived once here so the
 * map layers, drag resolvers and action bubbles all agree. Pure functions
 * over the broadcast room/board — every rule delegates to the authoritative
 * `common` validators (or the same turn-state flags they read); nothing
 * re-derives game rules inline.
 *
 * Two soldier predicates, kept deliberately distinct:
 * - `soldierCanAct` — the soldier still has its one action this phase. A
 *   freshly healed soldier CAN still act (healing blocks moves, not
 *   actions — Rule 25 / canHealSoldierAt).
 * - `soldierMovable` — can act AND is allowed to move: not freshly healed
 *   and not a stationed cannon (Rule 49: unstation before moving). This is
 *   the eligibility half of `canMoveSoldierTo`; use it for drag/pick gates.
 */

/** Whether a soldier still has its one action to spend this phase. */
export function soldierCanAct(soldier: SoldierObj, turn: TurnState | undefined): boolean {
  if (!turn) return false;
  return (
    !turn.soldiersActedThisTurn.includes(soldier.id) &&
    !turn.soldiersCreatedThisTurn.includes(soldier.id)
  );
}

/** Whether a soldier may move this turn (the eligibility half of `canMoveSoldierTo`). */
export function soldierMovable(soldier: SoldierObj, room: PublicGameRoom): boolean {
  return (
    soldierCanAct(soldier, room.turnState) &&
    !room.turnState.soldiersHealedThisTurn.includes(soldier.id) &&
    !(soldier.type === 'cannon' && soldier.stationed) &&
    // Embarked troops ride the ship — they leave only via disembarkSoldier.
    soldier.aboardShipId === null
  );
}

/**
 * The player's soldiers that can be picked for an action right now: only on
 * their own Action phase with no battle running. Board-wide when `vertexId`
 * is omitted, restricted to a vertex when given. Drives the pickable
 * soldiers and the energy-bolt highlight on the map.
 */
export function actableSoldierIds(
  room: PublicGameRoom | null,
  playerName: string | undefined,
  vertexId?: string | null
): string[] {
  if (!room?.board || !playerName) return [];
  const turn = room.turnState;
  if (turn.phase !== 'Action' || turn.player !== playerName || room.battleState) return [];
  return Object.values(room.board.soldiers ?? {})
    .filter(
      (s) =>
        (vertexId === undefined || vertexId === null || s.vertexId === vertexId) &&
        s.owner === playerName &&
        soldierCanAct(s, turn)
    )
    .map((s) => s.id);
}

/**
 * The player's soldiers that may still move this Action phase: own turn,
 * `soldierMovable` each, and an unfrozen board. Freshly healed soldiers and
 * stationed cannons may still act but must not claim a drag.
 */
export function movableSoldierIds(
  room: PublicGameRoom | null,
  playerName: string | undefined
): string[] {
  if (!room?.board || !playerName || room.gameStatus !== 'playing' || boardBusy(room)) return [];
  const turn = room.turnState;
  if (turn.phase !== 'Action' || turn.player !== playerName) return [];
  return Object.values(room.board.soldiers ?? {})
    .filter(
      (s) =>
        s.owner === playerName &&
        soldierMovable(s, room)
    )
    .map((s) => s.id);
}

export type SoldierMoveTarget = { vertexId: VertexId } & (
  | { kind: 'blocked'; reason: string }
  | { kind: 'move' | 'wallGate'; soldierIds: string[] }
);

/** Read one movement decision per road from the current room, in board order. */
export function soldierMovesFrom(
  room: PublicGameRoom,
  playerName: string,
  from: VertexId,
  soldierIds: readonly string[],
): SoldierMoveTarget[] {
  const board = room.board;
  const vertex = board?.vertices[from];
  if (!board || !vertex) return [];
  const busy = room.gameStatus === 'playing' ? boardBusy(room) : 'The game is not active';
  const targets: SoldierMoveTarget[] = [];
  for (const edgeId of vertex.roadIds) {
    const edge = board.edges[edgeId];
    if (!edge?.roadId) continue;
    const vertexId = edge.vertexAId === from ? edge.vertexBId : edge.vertexAId;
    if (!board.vertices[vertexId]) continue;
    if (busy) {
      targets.push({ vertexId, kind: 'blocked', reason: busy });
      continue;
    }
    const movers: string[] = [];
    let reason: string | null = null;
    let kind: 'move' | 'wallGate' = 'move';
    for (const id of soldierIds) {
      const soldier = board.soldiers[id];
      if (soldier?.vertexId !== from) continue;
      const check = canMoveSoldierTo(board, room.turnState, playerName, id, vertexId);
      if (!check.allowed) {
        reason ??= check.reason;
        continue;
      }
      movers.push(id);
      // All eligible movers here share an owner and origin. A gate can take only the first.
      if (movers.length === 1 && room.wallsEnabled && moveCrossesWall(board, soldier, vertexId)) {
        kind = 'wallGate';
        break;
      }
    }
    targets.push(movers.length ? { vertexId, kind, soldierIds: movers }
      : { vertexId, kind: 'blocked', reason: reason ?? 'No picked soldier can move this way' });
  }
  return targets;
}

/**
 * Hexes the robber may be moved to after it is defeated in a fight:
 * adjacent to `fromHexId` and not the desert (`canMoveRobberAdjacent` is the
 * authoritative rule the backend applies to `moveRobberAfterWin`).
 */
export function robberTargets(board: Board, fromHexId: HexId): HexId[] {
  return Object.keys(board.hexes).filter(
    (hexId) => canMoveRobberAdjacent(board, fromHexId, hexId).allowed
  );
}

/**
 * Hexes a pending robber placement (a 7 roll or a played knight) may land
 * on: anything that isn't the desert or the hex it already sits on
 * (`canPlaceRobberOn` is the authoritative rule).
 */
export function robberPlacementTargets(board: Board): HexId[] {
  return Object.keys(board.hexes).filter((hexId) => canPlaceRobberOn(board, hexId).allowed);
}

/**
 * Vertices a played knight card may spawn a soldier on: wherever the player
 * already has a soldier (`canKnightSpawnAt` is the authoritative rule).
 */
export function knightSpawnTargets(board: Board, playerName: string): VertexId[] {
  return Object.keys(board.vertices).filter(
    (vertexId) => canKnightSpawnAt(board, playerName, vertexId).allowed
  );
}

/** A sail destination and the hops that reach it. */
export interface SailSnap {
  vertexId: VertexId;
  path: VertexId[];
}

/**
 * The sail destination the cursor snaps to while a ship is in pick mode: the
 * closest *legal* destination (within the ship's wind) to the pointer, or
 * null when the pointer is nowhere near one. Illegal spots never snap — the
 * board shows no red, a click outside the snap simply does nothing.
 */
export function sailSnapTarget(
  room: PublicGameRoom | null,
  playerName: string | undefined,
  shipId: string | null,
  pointer: PixelCoord | null,
  maxDist: number
): SailSnap | null {
  if (!room || !playerName || !shipId || !pointer) return null;
  const { paths } = planShipSail(room, playerName, shipId);
  let best: { vertexId: VertexId; path: VertexId[]; d: number } | null = null;
  for (const [vertexId, path] of paths) {
    const p = room.board?.vertices[vertexId]?.position;
    if (!p) continue;
    const d = Math.hypot(p.x - pointer.x, p.y - pointer.y);
    if (d <= maxDist && (!best || d < best.d)) best = { vertexId, path, d };
  }
  return best ? { vertexId: best.vertexId, path: best.path } : null;
}
