import { describe, expect, it } from 'vitest';
import type { Board, SettlementObj } from 'common';
import { domainToPresentation } from 'common';
import { PROJ_SIZE } from '../../constants';
import { layerBoardInteraction } from '../../utils/boardPresentation';
import { wallSpriteGeometry } from './wallSprite';
import { WALL_VIEWS } from '../../utils/tintedArt';
import { BoardEdgeRender } from '../../types/board';

/**
 * Wall placement: the painted foot sits at the edge midpoint, except on a
 * road with exactly one city, where it shifts toward the OTHER vertex so a
 * strip of cobblestone separates the raised city platform from the wall.
 * The foot is recovered from the geometry as x + width * footX / sourceWidth
 * (TintedSprite's padding compensation keeps the art exactly in the box).
 */

/** The two-vertex board of the gestures test, with `a` carrying `settlement`
 *  and edge ab's road fortified into a wall. */
function cityBoard(settlement: SettlementObj | null): Board {
  return {
    hexes: {}, ships: {},
    vertices: {
      a: { id: 'a', position: { x: 0, y: 0 }, hexIds: [], roadIds: ['ab'], settlementId: settlement?.id ?? null, port: null },
      b: { id: 'b', position: { x: 50 * Math.sqrt(3), y: 50 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
    },
    edges: { ab: { id: 'ab', vertexAId: 'a', vertexBId: 'b', hexIds: [], roadId: 'road' } },
    roads: { road: { id: 'road', edgeId: 'ab', builtAt: 0, ownerId: 'me', isWall: true } },
    settlements: settlement ? { [settlement.id]: settlement } : {},
    soldiers: {},
    metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
  };
}

const city: SettlementObj = { id: 'city', vertexId: 'a', ownerId: 'me', level: 'city', builtAt: 0 };
const settlement: SettlementObj = { id: 'town', vertexId: 'a', ownerId: 'me', level: 'settlement', builtAt: 0 };

/** Layer the projection the way BoardView does, then return the wall edge. */
function wallEdge(board: Board): BoardEdgeRender {
  const base = domainToPresentation(board, PROJ_SIZE);
  const { edges } = layerBoardInteraction(base, board, null, () => '#e6194b');
  const edge = edges.find((e) => e.id === 'ab');
  if (!edge) throw new Error('edge ab missing');
  return edge;
}

/** Recover the painted foot's board coordinates from the geometry, using
 *  the expected view's foot coordinates. */
function foot(g: NonNullable<ReturnType<typeof wallSpriteGeometry>>, view: 'vertical' | 'rising' | 'falling') {
  const src = WALL_VIEWS[view];
  return {
    x: g.x + (g.width * src.footX) / src.width,
    y: g.y + (g.height * src.footY) / src.height,
  };
}

const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(Math.abs(a.x - b.x)).toBeLessThan(1e-9);
  expect(Math.abs(a.y - b.y)).toBeLessThan(1e-9);
};

describe('wallSpriteGeometry', () => {
  it('seats the foot three quarters along when the A end is a city', () => {
    const g = wallSpriteGeometry(wallEdge(cityBoard(city)));
    expect(g).not.toBeNull();
    const f = foot(g!, 'falling');
    // City at (0,0), road to (50√3, 50): the foot moves 3/4 of the way.
    near(f, { x: 37.5 * Math.sqrt(3), y: 37.5 });
    // The structure layer sorts walls by where they stand: the foot's y.
    expect(g!.groundY).toBe(37.5);
  });

  it('mirrors the shift when the B end is a city', () => {
    const board = cityBoard(city);
    board.vertices.a.settlementId = null;
    board.vertices.b.settlementId = city.id;
    const g = wallSpriteGeometry(wallEdge(board));
    expect(g).not.toBeNull();
    // Reversing the endpoints preserves the view: still the falling art.
    const f = foot(g!, 'falling');
    near(f, { x: 12.5 * Math.sqrt(3), y: 12.5 });
    expect(g!.groundY).toBe(12.5);
  });

  it('shifts along the edge for a vertical road', () => {
    const board = cityBoard(city);
    board.vertices.b.position = { x: 0, y: -100 };
    const g = wallSpriteGeometry(wallEdge(board));
    expect(g).not.toBeNull();
    const f = foot(g!, 'vertical');
    near(f, { x: 0, y: -75 });
    expect(g!.groundY).toBe(-75);
  });

  it('keeps the same foot, view and dimensions when the endpoint ids reverse', () => {
    const board = cityBoard(city);
    board.edges.ab.vertexAId = 'b';
    board.edges.ab.vertexBId = 'a';
    const g = wallSpriteGeometry(wallEdge(board));
    expect(g).not.toBeNull();
    // B is still the city end: the foot stays 3/4 from A, now the far end.
    const f = foot(g!, 'falling');
    near(f, { x: 37.5 * Math.sqrt(3), y: 37.5 });
    expect(g!.groundY).toBe(37.5);
    // Reversing the endpoints preserves the view and the sprite size.
    const plain = wallSpriteGeometry(wallEdge(cityBoard(null)))!;
    expect(g!.width).toBe(plain.width);
    expect(g!.height).toBe(plain.height);
    expect(g!.art).toBe(plain.art);
  });

  it('uses the midpoint for a settlement, and after removing it', () => {
    const withSettlement = wallSpriteGeometry(wallEdge(cityBoard(settlement)))!;
    const without = wallSpriteGeometry(wallEdge(cityBoard(null)))!;
    // Midpoint of (0,0)→(50√3,50).
    near(foot(withSettlement, 'falling'), { x: 25 * Math.sqrt(3), y: 25 });
    near(foot(without, 'falling'), { x: 25 * Math.sqrt(3), y: 25 });
    expect(withSettlement.width).toBe(without.width);
    expect(withSettlement.height).toBe(without.height);
    expect(withSettlement.groundY).toBe(25);
  });

  it('returns null for a zero-length edge', () => {
    const board = cityBoard(city);
    board.vertices.b.position = { x: 0, y: 0 };
    expect(wallSpriteGeometry(wallEdge(board))).toBeNull();
  });
});
