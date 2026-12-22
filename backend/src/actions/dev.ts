/**
 * Dev-tools actions (`devSpawn`): raw board/player mutation for testing.
 *
 * Gated twice: the room must carry `devMode` (set from the server's
 * DEV_PRESET env flag at creation/resume) AND the caller must hold a seat.
 * Nothing here runs the rule validators — spawning ignores distance, costs,
 * turn phase, feature toggles, and pending actions on purpose; the point is
 * to reach states the rules can't. Overwriting an occupied vertex/edge
 * replaces the piece there, and every removal cleans its back-references so
 * the board stays internally consistent (the one invariant raw mutation
 * must keep — rules downstream assume it).
 */
import {
  Board,
  DevelopmentCardType,
  GameRoom,
  MAX_SHIPS_PER_VERTEX,
  Player,
  RESOURCES,
  ResourceKey,
  SOLDIERS_DISABLED,
  SoldierObj,
} from 'common';
import type { ActionEntry } from '../dispatch';
import { fail } from './shared';
import type { DevSpawnPayload } from 'common';

let devId = 0;
const nextId = (prefix: string) => `dev_${prefix}_${++devId}`;

/** Remove a settlement and its vertex link (soldiers on it are untouched). */
function removeSettlement(board: Board, settlementId: string): void {
  const s = board.settlements[settlementId];
  if (!s) return;
  const vertex = board.vertices[s.vertexId];
  if (vertex?.settlementId === settlementId) vertex.settlementId = null;
  delete board.settlements[settlementId];
}

/** Remove a road and its edge/vertex links. */
function removeRoad(board: Board, roadId: string): void {
  const road = board.roads[roadId];
  if (!road) return;
  const edge = board.edges[road.edgeId];
  if (edge?.roadId === roadId) edge.roadId = null;
  for (const vid of [edge?.vertexAId, edge?.vertexBId]) {
    const v = vid ? board.vertices[vid] : undefined;
    if (v) v.roadIds = v.roadIds.filter((id) => id !== road.edgeId);
  }
  delete board.roads[roadId];
}

/**
 * Remove a soldier. Embarked soldiers disembark onto their ship's vertex
 * (aboardShipId cleared, stationed cleared — the applyDisembarkSoldier
 * end-state), matching what the rules leave behind.
 */
function removeSoldier(board: Board, soldierId: string): void {
  const s = board.soldiers[soldierId];
  if (!s) return;
  if (s.aboardShipId !== null) {
    const ship = board.ships[s.aboardShipId];
    if (ship) s.vertexId = ship.vertexId;
    s.aboardShipId = null;
    s.stationed = false;
  }
  delete board.soldiers[soldierId];
}

/** Remove a ship; troops aboard are left on foot at the ship's vertex. */
function removeShip(board: Board, shipId: string): void {
  const ship = board.ships[shipId];
  if (!ship) return;
  for (const s of Object.values(board.soldiers)) {
    if (s.aboardShipId === shipId) {
      s.vertexId = ship.vertexId;
      s.aboardShipId = null;
      s.stationed = false;
    }
  }
  delete board.ships[shipId];
}

function placeSettlement(
  board: Board,
  vertexId: string,
  owner: string,
  level: 'settlement' | 'city'
): string | null {
  const vertex = board.vertices[vertexId];
  if (!vertex) return 'Vertex not found';
  if (vertex.settlementId) removeSettlement(board, vertex.settlementId);
  const id = nextId('settlement');
  board.settlements[id] = { id, vertexId, ownerId: owner, originalOwner: owner, level, builtAt: Date.now() };
  vertex.settlementId = id;
  return null;
}

function placeRoad(board: Board, edgeId: string, owner: string): string | null {
  const edge = board.edges[edgeId];
  if (!edge) return 'Edge not found';
  if (edge.roadId) removeRoad(board, edge.roadId);
  const id = nextId('road');
  board.roads[id] = { id, edgeId, ownerId: owner, builtAt: Date.now(), isWall: false };
  edge.roadId = id;
  for (const vid of [edge.vertexAId, edge.vertexBId]) {
    const v = board.vertices[vid];
    if (v && !v.roadIds.includes(edgeId)) v.roadIds.push(edgeId);
  }
  return null;
}

function placeSoldier(
  board: Board,
  player: Player,
  vertexId: string,
  soldierType: 'infantry' | 'cannon',
  injured: boolean,
  stationed: boolean,
  aboardShipId: string | undefined
): string | null {
  const vertex = board.vertices[vertexId];
  if (!vertex) return 'Vertex not found';
  const ship = aboardShipId ? board.ships[aboardShipId] : undefined;
  if (aboardShipId && !ship) return 'Ship not found';
  if (ship && ship.vertexId !== vertexId) {
    return 'That ship is not on this vertex';
  }
  const id = nextId('soldier');
  const soldier: SoldierObj = {
    id,
    owner: player.name,
    injured,
    vertexId,
    type: soldierType,
    // Embarked troops ride unstationed (applyEmbarkSoldier clears it).
    stationed: ship ? false : stationed,
    aboardShipId: ship ? ship.id : null,
  };
  board.soldiers[id] = soldier;
  if (ship && (ship.ownerId === '' || ship.ownerId === player.name)) {
    // Boarding an unclaimed/own ship claims it, like applyEmbarkSoldier.
    ship.ownerId = player.name;
  }
  return null;
}

function placeShip(board: Board, vertexId: string, owner: string): string | null {
  const vertex = board.vertices[vertexId];
  if (!vertex) return 'Vertex not found';
  // Ships stack on a vertex in this game, up to the cap — spawning adds
  // another, but never a third hull on the same vertex.
  const count = Object.values(board.ships).filter((s) => s.vertexId === vertexId).length;
  if (count >= MAX_SHIPS_PER_VERTEX) return `That vertex is full (${MAX_SHIPS_PER_VERTEX} ships)`;
  const id = nextId('ship');
  board.ships[id] = { id, vertexId, ownerId: owner };
  return null;
}

const DEV_CARDS: DevelopmentCardType[] = [
  'knight',
  'road_building',
  'year_of_plenty',
  'monopoly',
  'victory_point',
];

function grant(
  room: GameRoom,
  player: Player,
  payload: Extract<DevSpawnPayload, { kind: 'grant' }>
): string | null {
  const count = payload.count ?? 1;
  if (!Number.isInteger(count) || count <= 0) return 'Count must be a positive integer';
  switch (payload.what) {
    case 'resource': {
      const key = payload.key as ResourceKey | undefined;
      if (!key || !(RESOURCES as readonly string[]).includes(key)) return 'Invalid resource';
      if (room.bankSupply[key] < count) return `Not enough ${key} in the bank`;
      player.resources[key] += count;
      room.bankSupply[key] -= count;
      return null;
    }
    case 'devCard': {
      const card = payload.card as DevelopmentCardType | undefined;
      if (!card || !DEV_CARDS.includes(card)) return 'Invalid development card';
      for (let i = 0; i < count; i++) player.developmentCards.push(card);
      return null;
    }
    case 'victoryPoint':
      player.victoryPoints += count;
      return null;
  }
}

export const DEV_ACTIONS: Record<string, ActionEntry> = {
  devSpawn: {
    run: (room: GameRoom, player: Player, payload: DevSpawnPayload & { roomId?: string }) => {
      if (!room.devMode) return fail('Dev tools are disabled on this server');
      if (!room.board) return fail('Game board is not available');
      const board = room.board;

      switch (payload.kind) {
        case 'place': {
          if (payload.what === 'road') {
            const err = placeRoad(board, payload.edgeId, player.name);
            return err ? fail(err) : undefined;
          }
          if (payload.what === 'ship') {
            const err = placeShip(board, payload.vertexId, player.name);
            return err ? fail(err) : undefined;
          }
          if (payload.what === 'soldier') {
            // A disabled game refuses the injection too: the toggle is the
            // rule, dev tools included.
            if (!room.soldiersEnabled) return fail(SOLDIERS_DISABLED);
            const err = placeSoldier(
              board,
              player,
              payload.vertexId,
              payload.soldierType ?? 'infantry',
              payload.injured ?? false,
              payload.stationed ?? true,
              payload.aboardShipId
            );
            return err ? fail(err) : undefined;
          }
          const err = placeSettlement(
            board,
            payload.vertexId,
            player.name,
            payload.what === 'city' ? 'city' : 'settlement'
          );
          return err ? fail(err) : undefined;
        }
        case 'remove': {
          if (payload.what === 'soldier') {
            const vertex = board.vertices[payload.vertexId];
            if (!vertex) return fail('Vertex not found');
            const targets = Object.values(board.soldiers).filter(
              (s) =>
                s.vertexId === payload.vertexId &&
                s.owner === player.name &&
                (!payload.soldierId || s.id === payload.soldierId)
            );
            if (targets.length === 0) return fail('No soldier of yours on that vertex');
            for (const s of targets) removeSoldier(board, s.id);
            return undefined;
          }
          const piece =
            payload.what === 'settlement'
              ? board.settlements[payload.id]
              : payload.what === 'road'
                ? board.roads[payload.id]
                : board.ships[payload.id];
          if (!piece) return fail('Piece not found');
          if ('ownerId' in piece && piece.ownerId !== player.name) {
            return fail("You can only remove your own pieces");
          }
          if (payload.what === 'settlement') removeSettlement(board, payload.id);
          else if (payload.what === 'road') removeRoad(board, payload.id);
          else removeShip(board, payload.id);
          return undefined;
        }
        case 'grant': {
          const target = payload.playerName
            ? room.players.find((p) => p.name === payload.playerName)
            : player;
          if (!target) return fail('Player not found');
          const err = grant(room, target, payload);
          return err ? fail(err) : undefined;
        }
      }
    },
  },
};
