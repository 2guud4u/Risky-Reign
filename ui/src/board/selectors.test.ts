import { describe, expect, it } from 'vitest';
import { sailSnapTarget } from './selectors';
import type { Board, PublicGameRoom, PublicPlayer } from 'common';

/**
 * Coast board with a ship on S and two water vertices: C one edge away, D
 * two edges away (S–C–D).
 */
const board = {
  vertices: {
    S: { id: 'S', position: { x: 0, y: 0 }, roadIds: ['SC'], hexIds: ['H'], settlementId: null },
    C: { id: 'C', position: { x: 60, y: 0 }, roadIds: ['SC', 'CD'], hexIds: [], settlementId: null },
    D: { id: 'D', position: { x: 120, y: 0 }, roadIds: ['CD'], hexIds: ['H', 'L', 'W'], settlementId: null },
  },
  edges: {
    SC: { id: 'SC', vertexAId: 'S', vertexBId: 'C', hexIds: [], roadId: null },
    CD: { id: 'CD', vertexAId: 'C', vertexBId: 'D', hexIds: ['W'], roadId: null },
  },
  hexes: {
    H: { id: 'H', terrain: 'Hills', token: 6, robber: false },
    L: { id: 'L', terrain: 'Wood', token: 8, robber: false },
    W: { id: 'W', terrain: 'Water', token: null, robber: false },
  },
  soldiers: { mate: { id: 'mate', owner: 'me', injured: false, type: 'infantry', stationed: false, vertexId: 'S', aboardShipId: 'ship1' } },
  ships: { ship1: { id: 'ship1', vertexId: 'S', ownerId: 'me' } },
  settlements: {},
  roads: {},
} as unknown as Board;

const room = {
  board,
  shipsEnabled: true,
  turnState: {
    phase: 'Action',
    player: 'me',
    soldiersActedThisTurn: [],
    soldiersCreatedThisTurn: [],
    soldiersHealedThisTurn: [],
    robberFoughtThisPhase: [],
    shipSteps: { ship1: 2 },
    undoLog: [],
  },
} as unknown as PublicGameRoom;

const me = { name: 'me' } as unknown as PublicPlayer;

describe('sailSnapTarget', () => {
  it('snaps to the closest legal destination within the radius', () => {
    // Pointer between C and D, nearer C: C wins.
    const snap = sailSnapTarget(room, me.name, 'ship1', { x: 70, y: 5 }, 40);
    expect(snap?.vertexId).toBe('C');
    // D touches two land hexes and water, two hops from the ship.
    expect(sailSnapTarget(room, me.name, 'ship1', { x: 115, y: 0 }, 40)?.vertexId).toBe('D');
  });

  it('never snaps outside the radius or to illegal spots', () => {
    // Far from every destination.
    expect(sailSnapTarget(room, me.name, 'ship1', { x: 500, y: 500 }, 40)).toBeNull();
    // The ship's own vertex is not a destination.
    expect(sailSnapTarget(room, me.name, 'ship1', { x: 0, y: 0 }, 40)).toBeNull();
  });

  it('returns nothing without a ship, a player, or a room', () => {
    expect(sailSnapTarget(null, me.name, 'ship1', { x: 60, y: 0 }, 40)).toBeNull();
    expect(sailSnapTarget(room, undefined, 'ship1', { x: 60, y: 0 }, 40)).toBeNull();
    expect(sailSnapTarget(room, me.name, null, { x: 60, y: 0 }, 40)).toBeNull();
    expect(sailSnapTarget(room, me.name, 'ship1', null, 40)).toBeNull();
  });
});