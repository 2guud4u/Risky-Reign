import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Board, SoldierObj, VertexNode } from 'common';
import SoldierGroup from './SoldierGroup';
import { layoutGarrisonArmies } from '../utils/garrisonFormation';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const vertex: VertexNode = {
  id: 'v',
  position: { x: 0, y: 0 },
  hexIds: [],
  settlementId: null,
  roadIds: [],
  port: null,
};

function soldier(id: string): SoldierObj {
  return { id, owner: 'me', injured: false, vertexId: vertex.id, type: 'infantry', stationed: false, aboardShipId: null };
}

function armyWithStackedRanks(count = 8) {
  const soldiers = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`s${i}`, soldier(`s${i}`)])
  );
  const board = {
    hexes: {},
    vertices: { [vertex.id]: vertex },
    edges: {},
    settlements: {},
    roads: {},
    soldiers,
    ships: {},
    metadata: { id: 'board', version: 1, lastUpdated: 0, generator: 'test' },
  } as Board;
  return layoutGarrisonArmies(board, vertex)[0];
}

describe('SoldierGroup stacked-rank hit areas', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('gives soldiers occluded by the front rank a clickable strip above it', () => {
    const army = armyWithStackedRanks(8);
    // army.soldiers is back rank first: s4-s7 stand behind s0-s3.
    const backIds = army.soldiers.slice(0, 4).map((s) => s.soldier.id);
    const frontIds = army.soldiers.slice(4).map((s) => s.soldier.id);
    const onSoldierClick = vi.fn();
    const onSoldierDragStart = vi.fn();

    act(() => root.render(
      <svg>
        <SoldierGroup
          army={army}
          playerColors={{ me: '#227766' }}
          selectableSoldierIds={new Set(army.group.map((s) => s.id))}
          onSoldierClick={onSoldierClick}
          draggableSoldierIds={new Set(army.group.map((s) => s.id))}
          onSoldierDragStart={onSoldierDragStart}
        />
      </svg>
    ));

    const hits = [...container.querySelectorAll<SVGRectElement>('rect[data-soldier-hit]')];
    expect(hits.map((r) => r.dataset.soldierHit).sort()).toEqual([...backIds].sort());
    expect(hits.some((r) => frontIds.includes(r.dataset.soldierHit!))).toBe(false);

    act(() => hits[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(onSoldierClick).toHaveBeenCalledWith(backIds[0]);

    act(() => hits[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse' })));
    expect(onSoldierDragStart).toHaveBeenCalledWith(expect.anything(), 'me', backIds[0]);
  });
});
