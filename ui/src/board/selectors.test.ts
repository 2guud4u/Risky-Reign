import { expect, it } from 'vitest';
import { soldierMovesFrom } from './selectors';
import type { Board, PublicGameRoom, SoldierObj } from 'common';

/** Minimal board: three vertices in a row, edges A-B (road) and B-C (no road). */
const board = {
  vertices: {
    A: { id: 'A', position: { x: 0, y: 0 }, roadIds: ['AB'], hexIds: [] },
    B: { id: 'B', position: { x: 60, y: 0 }, roadIds: ['AB', 'BC'], hexIds: [] },
    C: { id: 'C', position: { x: 120, y: 0 }, roadIds: ['BC'], hexIds: [] },
  },
  edges: {
    AB: { id: 'AB', vertexAId: 'A', vertexBId: 'B', roadId: 'r1' },
    BC: { id: 'BC', vertexAId: 'B', vertexBId: 'C', roadId: null },
  },
  hexes: {},
  soldiers: {},
} as unknown as Board;

it('offers an existing road in both directions but never an unbuilt edge', () => {
  for (const [from, expected] of [['A', ['B']], ['B', ['A']], ['C', []]] as const) {
    const troop: SoldierObj = {
      id: 'mine', owner: 'me', vertexId: from, injured: false, type: 'infantry', stationed: false, aboardShipId: null,
    };
    const room = {
      board: { ...board, soldiers: { mine: troop } },
      gameStatus: 'playing',
      turnState: {
        player: 'me', phase: 'Action', soldiersActedThisTurn: [], soldiersCreatedThisTurn: [], soldiersHealedThisTurn: [],
      },
    } as unknown as PublicGameRoom;
    const targets = soldierMovesFrom(room, 'me', from, ['mine']).filter((target) => target.kind !== 'blocked');
    expect(targets.map((target) => target.vertexId)).toEqual(expected);
  }
});
