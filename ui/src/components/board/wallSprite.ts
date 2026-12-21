import { WALL_SCALE } from '../../constants';
import { wallPoint, wallView } from '../../utils/boardPresentation';
import { WALL_VIEWS } from '../../utils/tintedArt';
import { BoardEdgeRender } from '../../types/board';

/** One wall sprite's placement: art, scaled box, the top-left that seats the
 *  painted foot on the road, and `groundY` — the foot's y, the depth the
 *  structure layer sorts by. */
export interface WallGeometry {
  art: (typeof WALL_VIEWS)['vertical']['art'];
  width: number;
  height: number;
  x: number;
  y: number;
  groundY: number;
}

/**
 * Geometry for a wall sprite standing on an edge: its art, scaled size, the
 * top-left position that seats the sprite's painted foot on the road, and
 * `groundY` — the foot's y, the depth the structure layer sorts by. The foot
 * sits at `edge.wallFraction` along the edge (see `wallFraction`): a road
 * with exactly one city places its wall closer to the other vertex, leaving
 * a strip of cobblestone between the city platform and the wall. Returns
 * null when the edge has no length (nothing to draw).
 */
export function wallSpriteGeometry(edge: BoardEdgeRender): WallGeometry | null {
  const { start, end } = edge;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const { art, width, height, footX, footY, boardWidth } = WALL_VIEWS[wallView(dx, dy)];
  const scale = (Math.hypot(dx, dy) * boardWidth * WALL_SCALE) / (100 * width);
  if (scale === 0) return null;
  const point = wallPoint(start, end, edge.wallFraction ?? 0.5);
  return {
    art,
    width: width * scale,
    height: height * scale,
    x: point.x - footX * scale,
    y: point.y - footY * scale,
    groundY: point.y,
  };
}
