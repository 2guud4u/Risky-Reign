/**
 * Presentation geometry shared by the board SVG renderers (Hexagon, MiniView).
 *
 * These are pure, side-effect-free helpers that only produce SVG output, so
 * they belong in the UI layer rather than `common/` (domain projection lives
 * in `common/adapters/boardAdapter.ts`).
 */
import { ROBBER_ART, ROBBER_H_FRACTION, ROBBER_W_FRACTION, ROBBER_Y_OFFSET_FRACTION } from '../constants';

/** Unit-offset corners of a hexagon (radius 1), top vertex first, clockwise. */
export const HEX_CORNER_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [Math.sqrt(3) / 2, -0.5],
  [Math.sqrt(3) / 2, 0.5],
  [0, 1],
  [-Math.sqrt(3) / 2, 0.5],
  [-Math.sqrt(3) / 2, -0.5],
];

/**
 * SVG `points` string for a hexagon centered at (x, y) with the given radius,
 * rounded to one decimal place.
 */
export const hexPointsAt = (x: number, y: number, size: number): string =>
  HEX_CORNER_OFFSETS.map(
    ([px, py]) => `${(px * size + x).toFixed(1)},${(py * size + y).toFixed(1)}`
  ).join(' ');

/**
 * The robber's drawn sprite box for a hex centered at (x, y) at the given hex
 * size: width, height, and the image top-left (`x`/`y`). The robber art is
 * anchored at its bottom (`xMidYMax`), so the sprite box — not the hex center
 * or the top offset — is what overlays (the "move me" finger, the drag ghost)
 * must line up with.
 */
export const robberSpriteBox = (
  x: number,
  y: number,
  size: number
): { x: number; y: number; width: number; height: number } => ({
  x: x - (size * ROBBER_W_FRACTION) / 2,
  y: y - size * ROBBER_Y_OFFSET_FRACTION,
  width: size * ROBBER_W_FRACTION,
  height: size * ROBBER_H_FRACTION,
});

/**
 * The board robber's figure center for a hex centered at (x, y) at the given
 * hex size. The standing robber is bottom-anchored in its sprite box, so its
 * figure sits above the hex center — this is where the figure actually is,
 * which is what cursor-following overlays (the drag ghost, the settle spring)
 * must anchor to.
 */
export const robberFigureCenter = (
  x: number,
  y: number,
  size: number
): { x: number; y: number } => {
  // Drawn scale: the sprite box is ROBBER_W_FRACTION*size wide, fitted from the
  // canvas width (the canvas is wider than the box, so width-constrained).
  const scale = (size * ROBBER_W_FRACTION) / ROBBER_ART.canvasW;
  // Figure center within the drawn art, then the art's placement: the art is
  // bottom-anchored (xMidYMax), so its bottom sits at the hex center.
  return {
    x: x - (size * ROBBER_W_FRACTION) / 2 + (ROBBER_ART.x + ROBBER_ART.w / 2) * scale,
    y: y - ROBBER_ART.canvasH * scale + (ROBBER_ART.y + ROBBER_ART.h / 2) * scale,
  };
};

/**
 * The robber image placement that puts the figure's center exactly at (x, y)
 * (a cursor-following ghost), at the same drawn figure size as the standing
 * board robber. Returns the `<image>` top-left and size.
 */
export const robberFigureImage = (
  x: number,
  y: number,
  size: number
): { x: number; y: number; width: number; height: number } => {
  const scale = (size * ROBBER_W_FRACTION) / ROBBER_ART.canvasW;
  return {
    x: x - (ROBBER_ART.x + ROBBER_ART.w / 2) * scale,
    y: y - (ROBBER_ART.y + ROBBER_ART.h / 2) * scale,
    width: ROBBER_ART.canvasW * scale,
    height: ROBBER_ART.canvasH * scale,
  };
};
