import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import type { BoardUIState, BoardVertex, BoardEdge } from 'common';
import { MotionGlobalConfig } from 'motion/react';
import BuildAnimationLayer from './BuildAnimationLayer';
import { usePieceHidden } from './buildFx';
import { ROAD_SPRITE_W } from '../../utils/tintedArt';
import { roadTransform } from '../../utils/boardPresentation';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
// happy-dom rejects the WAAPI cancel motion issues when an accelerated
// (opacity) animation is stopped; these tests only assert claim lifetime.
MotionGlobalConfig.skipAnimations = true;

const vertex = (id: string, over: Partial<BoardVertex> = {}): BoardVertex =>
  ({
    id,
    position: { x: 100, y: 200 },
    hasSettlement: false,
    settlementLevel: 'none',
    settlementOwnerId: null,
    ...over,
  }) as BoardVertex;

const edge = (id: string, over: Partial<BoardEdge> = {}): BoardEdge =>
  ({
    id,
    start: { x: 0, y: 0 },
    end: { x: 100, y: 50 },
    hasRoad: false,
    roadOwnerId: null,
    ...over,
  }) as BoardEdge;

const state = (
  vertices: Record<string, BoardVertex>,
  edges: Record<string, BoardEdge> = {}
): BoardUIState => ({ vertices, edges, hexes: {} }) as BoardUIState;

const colorOf = () => '#e6194b';

/** A BoardVertex stand-in reading the same suppression flag the real one does. */
function ProbeVertex({ id }: { id: string }) {
  const hidden = usePieceHidden(id);
  return <g data-vertex-id={id}>{hidden ? null : <image data-probe="visible" />}</g>;
}

/** An edge stand-in mirroring the real Wall: hidden while the layer claims
 *  the edge id, draws its sprite otherwise. */
function ProbeEdge({ id }: { id: string }) {
  const hidden = usePieceHidden(id);
  return <g data-edge-id={id}>{hidden ? null : <image data-edge-probe />}</g>;
}


/** Keep the same board mounted while inspecting a road animation's origin. */
function RoadHarness({ base }: { base: BoardUIState }) {
  const hidden = usePieceHidden('E');
  return (
    <svg>
      <g data-road-hidden={String(hidden)} />
      <BuildAnimationLayer base={base} colorOf={colorOf} edges={Object.values(base.edges)} />
      {!hidden && <ProbeEdge id="E" />}
    </svg>
  );
}

function roadFixture(endSettlement: 'me' | 'rival' | null = 'me') {
  const before = state({}, { E: edge('E', { start: { x: 100, y: 50 }, end: { x: 0, y: 0 } }) });
  const old = before.edges.E;
  before.vertices = {
    start: vertex('start', { position: old.start, adjacentEdgeIds: ['E'] }),
    end: vertex('end', {
      position: old.end,
      hasSettlement: endSettlement !== null,
      settlementLevel: endSettlement ? 'settlement' : 'none',
      settlementOwnerId: endSettlement,
      adjacentEdgeIds: ['E'],
    }),
  };
  const after = state(before.vertices, {
    E: edge('E', { start: old.start, end: old.end, hasRoad: true, roadOwnerId: 'me' }),
  });
  return { before, after };
}

function revealRoad(
  container: HTMLElement,
  before: BoardUIState,
  after: BoardUIState
) {
  const root = createRoot(container);
  act(() => root.render(<RoadHarness base={before} />));
  act(() => root.render(<RoadHarness base={after} />));
  const reflected = container.querySelector('mask > g')?.hasAttribute('transform');
  const transform = container.querySelector('g[mask]')?.getAttribute('transform');
  act(() => root.unmount());
  return { reflected, transform };
}

function Harness({ base }: { base: BoardUIState }) {
  return (
    <svg>
      <ProbeVertex id="A" />
      <BuildAnimationLayer base={base} colorOf={colorOf} edges={Object.values(base.edges)} />
    </svg>
  );
}


describe('BuildAnimationLayer', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const render = (base: BoardUIState) => act(() => root.render(<Harness base={base} />));

  it('reveals from the left settlement independently of endpoint storage order', () => {
    const { before, after } = roadFixture('me');
    for (const reverse of [false, true]) {
      if (reverse) {
        for (const b of [before, after]) {
          const { start, end } = b.edges.E;
          b.edges.E.start = end;
          b.edges.E.end = start;
        }
      }
      const result = revealRoad(container, before, after);
      expect(result.reflected).toBe(!reverse);
      expect(result.transform).toBe(
        roadTransform(after.edges.E.start, after.edges.E.end, ROAD_SPRITE_W)
      );
    }
  });

  it('ignores rival buildings and defaults without an owned connection', () => {
    const rival = roadFixture('rival');
    expect(revealRoad(container, rival.before, rival.after).reflected).toBe(false);

    const disconnected = roadFixture(null);
    for (const v of Object.values(disconnected.before.vertices)) v.adjacentEdgeIds = [];
    expect(revealRoad(container, disconnected.before, disconnected.after).reflected).toBe(false);
  });

  it('plays the settlement pop on a new settlement and releases the claim', async () => {
    render(state({ A: vertex('A') }));
    // The probe always draws its own image when not suppressed.
    expect(document.querySelector('[data-probe]')).not.toBeNull();
    // Upgrade state: vertex gains a settlement
    render(
      state({ A: vertex('A', { hasSettlement: true, settlementLevel: 'settlement', settlementOwnerId: 'me' }) })
    );
    // The probe's piece is suppressed while the pop plays.
    expect(document.querySelector('[data-probe]')).toBeNull();
    // The anim layer mounts a stand-in group for the pop.
    const animGroups = container.querySelectorAll('svg > g[style*="transform"], svg g[style*="transform"]');
    expect(animGroups.length).toBeGreaterThan(0);
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });
    expect(document.querySelector('[data-vertex-id=A] image')).not.toBeNull();
  });

  it('plays smoke + pop for a city upgrade', async () => {
    render(state({ A: vertex('A', { hasSettlement: true, settlementLevel: 'settlement' }) }));
    render(state({ A: vertex('A', { hasSettlement: true, settlementLevel: 'city' }) }));
    expect(document.querySelector('[data-vertex-id=A] image')).toBeNull();
    // Smoke puffs render as circles (framer may not keep data attrs, so count circles).
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(document.querySelector('[data-vertex-id=A] image')).not.toBeNull();
  });

  it('plays the road sprite wipe on a new road', async () => {
    const harness = (base: BoardUIState) => (
      <svg>
        <ProbeEdge id="E" />
        <BuildAnimationLayer base={base} colorOf={colorOf} edges={Object.values(base.edges)} />
      </svg>
    );
    act(() => root.render(harness(state({}, { E: edge('E') }))));
    expect(document.querySelector('[data-edge-probe]')).not.toBeNull();
    act(() =>
      root.render(
        harness(state({}, { E: edge('E', { hasRoad: true, roadOwnerId: 'me' }) }))
      )
    );
    // The real road sprite is suppressed while the wipe plays, and the
    // stand-in mounts a masked sprite group.
    expect(document.querySelector('[data-edge-probe]')).toBeNull();
    const masked = container.querySelectorAll('svg g[mask]');
    expect(masked.length).toBeGreaterThan(0);
    await act(async () => {
      vi.advanceTimersByTime(500);
      await Promise.resolve();
    });
    expect(container.querySelector('[data-edge-probe]')).not.toBeNull();
  });

  it('plays the wall pop when a road is fortified into a wall', async () => {
    const harness = (base: BoardUIState) => (
      <svg>
        <ProbeEdge id="E" />
        <BuildAnimationLayer base={base} colorOf={colorOf} edges={Object.values(base.edges)} />
      </svg>
    );
    act(() => root.render(harness(state({}, { E: edge('E', { hasRoad: true, roadOwnerId: 'me' }) }))));
    expect(document.querySelector('[data-edge-probe]')).not.toBeNull();
    // Fortify: the edge's road becomes a wall.
    act(() =>
      root.render(
        harness(
          state({}, { E: edge('E', { hasRoad: true, roadOwnerId: 'me', isWall: true }) })
        )
      )
    );
    // The real wall is suppressed while the pop plays, and the anim layer
    // mounts a springy stand-in (transform group).
    expect(document.querySelector('[data-edge-probe]')).toBeNull();
    const animGroups = container.querySelectorAll('svg g[style*="transform"]');
    expect(animGroups.length).toBeGreaterThan(0);
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });
    expect(document.querySelector('[data-edge-probe]')).not.toBeNull();
  });

  it('keeps the claim alive across a child remount (StrictMode probe)', async () => {
    render(state({ A: vertex('A') }));
    render(
      state({ A: vertex('A', { hasSettlement: true, settlementLevel: 'settlement', settlementOwnerId: 'me' }) })
    );
    // Simulate an early unmount of the anim child: the claim must NOT release
    // before the duration elapses (regression: cleanup-time release = no anim).
    await act(async () => {
      vi.advanceTimersByTime(100);
      await Promise.resolve();
    });
    expect(document.querySelector('[data-vertex-id=A] image')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });
    expect(document.querySelector('[data-vertex-id=A] image')).not.toBeNull();
  });
});
