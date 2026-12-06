/**
 * Where each ship of a stacked vertex is drawn. Ships sharing one water vertex
 * fan out around it at full sprite scale so every hull stays separately
 * clickable; a lone ship sits exactly on the vertex, unchanged.
 *
 * The fan is a horizontal row centered on the vertex: 1 ship dead center,
 * 2 ships one half-width either side, 3–4 spreading wider. Order follows the
 * board's ship insertion order, so the layout is stable across renders — a
 * ship keeps the same slot unless a hull leaves the stack.
 */
import { PixelCoord } from 'common';

/** Horizontal offset between two adjacent ships in the fan, in board units. */
export const SHIP_FAN_STEP = 30;

/**
 * The pixel anchor for each ship of one vertex, indexed by position in the
 * stack. `stack` is the ships on that vertex in board order.
 */
export function layoutShipStack(stack: ShipAnchorInput[], at: PixelCoord): PixelCoord[] {
  const n = stack.length;
  // Centered row: ship i sits (i - (n-1)/2) steps from the vertex, so a lone
  // ship lands exactly on it and a stack spreads symmetrically either side.
  return stack.map((_, i) => ({
    x: at.x + (i - (n - 1) / 2) * SHIP_FAN_STEP,
    y: at.y,
  }));
}

/** The minimal ship shape the layout needs. */
export interface ShipAnchorInput {
  id: string;
}
