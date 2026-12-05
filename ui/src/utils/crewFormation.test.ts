import { describe, expect, it } from 'vitest';
import type { Board, SoldierObj, VertexNode } from 'common';
import { layoutCrewFormation } from './crewFormation';

const vertex: VertexNode = {
  id: 'v', position: { x: 0, y: 0 }, hexIds: [], settlementId: null, roadIds: [], port: null,
};
const mk = (id: string, type: SoldierObj['type'], stationed = false): SoldierObj => ({
  id, owner: 'A', injured: false, vertexId: 'v', type, stationed, aboardShipId: 'ship',
});
const boardWith = (soldiers: Record<string, SoldierObj>) =>
  ({
    hexes: {}, vertices: { v: vertex }, edges: {}, settlements: {}, roads: {},
    soldiers, ships: { ship: { id: 'ship', owner: 'A', vertexId: 'v' } },
    metadata: { id: 'b', version: 1, lastUpdated: 0, generator: 't' },
  }) as unknown as Board;

describe('layoutCrewFormation', () => {
  it('packs a mixed crew with the land slot grid, cannons leading', () => {
    // A stationed cannon (2 slots) + 2 infantry = 4 slots = one row of 4.
    const board = boardWith({
      c: mk('c', 'cannon', true), s1: mk('s1', 'infantry'), s2: mk('s2', 'infantry'),
    });
    const out = layoutCrewFormation(board, 'ship', { x: 0, y: 0 });
    expect(out).toHaveLength(3);

    // One row: every sprite's feet line up.
    const feet = new Set(out.map((fs) => Math.round(fs.y + fs.h / 2)));
    expect(feet.size, 'all crew share one feet line').toBe(1);

    // Cannons lead.
    const sorted = [...out].sort((a, b) => a.x - b.x);
    expect(sorted[0].soldier.id).toBe('c');
  });

  it('lays a full crew (4 slots) out in a single row', () => {
    // Capacity is 4 slots: 4 infantry = 4 slots = one row of 4 (FORMATION_COLS).
    const soldiers: Record<string, SoldierObj> = {};
    for (let i = 0; i < 4; i++) soldiers[`s${i}`] = mk(`s${i}`, 'infantry');
    const board = boardWith(soldiers);
    const out = layoutCrewFormation(board, 'ship', { x: 0, y: 0 });
    expect(out).toHaveLength(4);
    const feet = new Set(out.map((fs) => Math.round(fs.y + fs.h / 2)));
    expect(feet.size, 'a full crew fits one row').toBe(1);
  });

  it('lays a cannon + 2 infantry crew (4 slots) in a single row', () => {
    // The live-room case: cannon (2 slots) + 2 infantry = 4 slots = one row.
    const board = boardWith({
      c: mk('c', 'cannon', true), s1: mk('s1', 'infantry'), s2: mk('s2', 'infantry'),
    });
    const out = layoutCrewFormation(board, 'ship', { x: 0, y: 0 });
    expect(out).toHaveLength(3);
    const feet = new Set(out.map((fs) => Math.round(fs.y + fs.h / 2)));
    expect(feet.size, 'cannon + 2 infantry share one row').toBe(1);
  });

  it('stacks one rank stack per owner', () => {
    const board = boardWith({
      a: mk('a', 'infantry'), b: mk('b', 'infantry', true),
    });
    board.soldiers.a.owner = 'A';
    board.soldiers.b.owner = 'B';
    const out = layoutCrewFormation(board, 'ship', { x: 0, y: 0 });
    const feet = new Set(out.map((fs) => Math.round(fs.y + fs.h / 2)));
    expect(feet.size).toBe(2);
  });
});
