import { describe, expect, it } from 'vitest';
import { planShipSail } from 'common';
import type { Board, PublicGameRoom, PublicPlayer } from 'common';
import { sailSnapTarget } from './selectors';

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

/** The legal destinations prepared once, exactly as the board memoizes them. */
const paths = planShipSail(room, me.name, 'ship1').paths;

/** The same room with the ship's wind reduced to one step (S–C only). */
const lowWindRoom = {
  ...room,
  turnState: { ...room.turnState, shipSteps: { ship1: 1 } },
} as unknown as PublicGameRoom;

describe('sailSnapTarget', () => {
  it('snaps to the closest legal destination within the radius', () => {
    // Pointer between C and D, nearer C: C wins.
    expect(sailSnapTarget(board, paths, { x: 70, y: 5 }, 40)).toBe('C');
    // D touches two land hexes and water, two hops from the ship.
    expect(sailSnapTarget(board, paths, { x: 115, y: 0 }, 40)).toBe('D');
  });

  it('breaks an exact tie by first destination and honors the inclusive radius', () => {
    // (90,0) is exactly 30 from C and D: the first iteration order wins.
    expect([...paths.keys()]).toEqual(['C', 'D']);
    expect(sailSnapTarget(board, paths, { x: 90, y: 0 }, 30)).toBe('C');
    // One unit short of the radius: nothing snaps.
    expect(sailSnapTarget(board, paths, { x: 90, y: 0 }, 29)).toBeNull();
  });

  it('never snaps outside the radius or to illegal spots', () => {
    // Far from every destination.
    expect(sailSnapTarget(board, paths, { x: 500, y: 500 }, 40)).toBeNull();
    // The ship's own vertex is not a destination.
    expect(sailSnapTarget(board, paths, { x: 0, y: 0 }, 40)).toBeNull();
  });

  it('snaps only within the prepared wind', () => {
    // With one step, D is not a legal destination: (115,0) snaps to nothing.
    const lowWindPaths = planShipSail(lowWindRoom, me.name, 'ship1').paths;
    expect([...lowWindPaths.keys()]).toEqual(['C']);
    expect(sailSnapTarget(board, lowWindPaths, { x: 115, y: 0 }, 40)).toBeNull();
    // C is still reachable.
    expect(sailSnapTarget(board, lowWindPaths, { x: 70, y: 5 }, 40)).toBe('C');
  });

  it('returns nothing without prepared destinations or a pointer', () => {
    // Nothing planned (no ship, no player or a busy board all plan to {}).
    expect(sailSnapTarget(board, new Map(), { x: 60, y: 0 }, 40)).toBeNull();
    expect(sailSnapTarget(board, paths, null, 40)).toBeNull();
  });
});
