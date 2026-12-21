import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import React, { useEffect, useLayoutEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import type { BoardUIState, BoardEdge } from 'common';
import { MotionGlobalConfig } from 'motion/react';
import BuildAnimationLayer from './BuildAnimationLayer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
MotionGlobalConfig.skipAnimations = true;

// Record the ORDER of key events so we can tell whether the animation layer
// claimed the piece in the layout phase (before paint) or the passive phase
// (after paint). React runs every useLayoutEffect before the browser paints
// and every useEffect after it, so "claim before the reference passive effect"
// is a faithful proxy for "claim before paint" = no flash.
const events: string[] = [];

// Wrap the real buildFx so we can observe when a piece is claimed, without
// changing its behaviour (the other suites rely on the real semantics).
vi.mock('./buildFx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./buildFx')>();
  return {
    ...actual,
    hidePiece: (id: string) => {
      events.push('claim');
      return actual.hidePiece(id);
    },
  };
});

const edge = (id: string, over: Partial<BoardEdge> = {}): BoardEdge =>
  ({
    id,
    start: { x: 0, y: 0 },
    end: { x: 100, y: 50 },
    hasRoad: false,
    roadOwnerId: null,
    ...over,
  }) as BoardEdge;

const state = (edges: Record<string, BoardEdge>): BoardUIState =>
  ({ vertices: {}, edges, hexes: {} }) as BoardUIState;

const colorOf = () => '#e6194b';

/** Placed BEFORE the animation layer in the tree: its layout effect runs
 *  before the layer's, and its passive effect runs before the layer's passive
 *  effect, giving a fixed reference point for ordering. */
function PhaseProbe() {
  useLayoutEffect(() => {
    events.push('ref-layout');
  });
  useEffect(() => {
    events.push('ref-passive');
  });
  return null;
}

describe('BuildAnimationLayer flash (claim-before-paint)', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    events.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('claims the new road in the layout phase, before any passive effect (no paint flash)', () => {
    const harness = (base: BoardUIState) => (
      <svg>
        <PhaseProbe />
        <BuildAnimationLayer base={base} colorOf={colorOf} edges={Object.values(base.edges)} />
      </svg>
    );
    // Baseline: no road yet.
    act(() => root.render(harness(state({ E: edge('E') }))));
    events.length = 0;
    // Introduce the road: this commit must claim E before paint.
    act(() =>
      root.render(harness(state({ E: edge('E', { hasRoad: true, roadOwnerId: 'me' }) })))
    );

    const claim = events.indexOf('claim');
    const refPassive = events.indexOf('ref-passive');
    expect(claim, `events: ${events.join(', ')}`).toBeGreaterThanOrEqual(0);
    expect(refPassive, `events: ${events.join(', ')}`).toBeGreaterThanOrEqual(0);
    // A layout-phase claim lands before the reference passive effect; a
    // passive-phase (post-paint) claim lands after it — that one-frame gap is
    // the flash.
    expect(claim).toBeLessThan(refPassive);
  });
});
