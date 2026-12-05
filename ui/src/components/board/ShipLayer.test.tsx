import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import type { Board } from 'common';
import { ShipLayer } from './ShipLayer';
import { layoutCrewFormation } from '../../utils/crewFormation';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

/** A minimal board holding one ship on a water vertex, with a crew aboard. */
function shipBoard(crewCount: number): Board {
  const vertex = {
    id: 'v0',
    position: { x: 0, y: 0 },
    hexIds: [],
    settlementId: null,
    roadIds: [],
    port: null,
  };
  const soldiers = Object.fromEntries(
    Array.from({ length: crewCount }, (_, i) => [
      `s${i}`,
      {
        id: `s${i}`,
        owner: 'me',
        injured: false,
        vertexId: 'v0',
        type: 'infantry' as const,
        stationed: false,
        aboardShipId: 'ship0',
      },
    ])
  );
  return {
    hexes: {},
    vertices: { v0: vertex },
    edges: {},
    settlements: {},
    roads: {},
    soldiers,
    ships: { ship0: { id: 'ship0', vertexId: 'v0', ownerId: 'me' } },
    metadata: { id: 'b', version: 1, lastUpdated: 0, generator: 'test' },
  } as Board;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
});

function renderShipLayer(board: Board) {
  const crew = layoutCrewFormation(board, 'ship0', { x: 0, y: -100 });
  root.render(
    <svg width={600} height={600}>
      <ShipLayer
        board={board}
        selectedShipId={null}
        colorOf={() => '#8b5a2b'}
        playerColors={{ me: '#c0392b' }}
        detailed
        pickableSoldierIds={new Set()}
        pickedSoldierIds={new Set()}
        boltedSoldierIds={new Set()}
        onCrewClick={() => {}}
        onClick={() => {}}
      />
      <g data-testid="crew">{crew.length}</g>
    </svg>
  );
}

describe('ShipLayer crew panel', () => {
  it('draws each plank as a jagged path with its own non-flush ends', async () => {
    await act(async () => {
      renderShipLayer(shipBoard(5));
    });
    // One sawtooth path per board row.
    const planks = container.querySelectorAll('path');
    expect(planks.length).toBeGreaterThanOrEqual(4);
    // Every path has a jagged end: more than 4 points (a plain rect has 4).
    for (const p of planks) {
      const d = p.getAttribute('d') ?? '';
      expect(d.split('L').length).toBeGreaterThanOrEqual(6);
    }
    // No two boards end flush: the first board's left edge differs from the
    // second's (per-board jitter, deterministic).
    const lefts = [...planks].map((p) => Number((p.getAttribute('d') ?? '').split(' ')[1]));
    expect(new Set(lefts).size).toBe(lefts.length);
    // Each board carries a lit top edge.
    const joints = container.querySelectorAll('line');
    expect(joints.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps the plate non-interactive so clicks fall through to the ship', async () => {
    await act(async () => {
      renderShipLayer(shipBoard(3));
    });
    const plate = container.querySelector('g[pointer-events="none"]');
    expect(plate).not.toBeNull();
  });
});