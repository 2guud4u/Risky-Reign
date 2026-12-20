import { WALL_SCALE } from '../../constants';
import { wallView } from '../../utils/boardPresentation';
import { WALL_VIEWS } from '../../utils/tintedArt';

/**
 * Geometry for a wall sprite standing on an edge: its art, scaled size, and
 * the top-left position that puts the sprite's base at the edge midpoint.
 * Returns null when the edge has no length (nothing to draw).
 */
export function wallSpriteGeometry(
  start: { x: number; y: number },
  end: { x: number; y: number }
) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const { art, width, height, footX, footY, boardWidth } = WALL_VIEWS[wallView(dx, dy)];
  const scale = (Math.hypot(dx, dy) * boardWidth * WALL_SCALE) / (100 * width);
  if (scale === 0) return null;
  return {
    art,
    width: width * scale,
    height: height * scale,
    x: (start.x + end.x) / 2 - footX * scale,
    y: (start.y + end.y) / 2 - footY * scale,
  };
}
