/**
 * Where each ship of a stacked vertex is drawn. Ships sharing one water vertex
 * fan out around it at full sprite scale so every hull stays separately
 * clickable and the crew panels above them never overlap; a lone ship sits
 * exactly on the vertex, unchanged.
 *
 * The fan is a horizontal row centered on the vertex. Empty hulls sit
 * `SHIP_FAN_STEP` apart; once a ship carries a crew panel (`crewWidth` wide,
 * at detail zoom) the row widens so the panels keep `SHIP_PANEL_GAP` between
 * their edges and never cover the neighbor's sail. Order follows the board's
 * ship insertion order, so the layout is stable across renders — a ship keeps
 * the same slot unless a hull leaves the stack.
 */
import { PixelCoord } from 'common';

/**
 * Horizontal offset between two adjacent ships in the fan, in board units.
 * Must clear the hull sprite width (BOARD_VERTEX_SIZE * SHIP_SCALE ≈ 51.2)
 * so stacked ships never overlap at any zoom.
 */
export const SHIP_FAN_STEP = 56;
/**
 * Horizontal gap between the nearest edges of two adjacent crew panels, so a
 * stack of crewed ships never has its panels overlap. Board units.
 */
export const SHIP_PANEL_GAP = 4;

/**
 * The pixel anchor for each ship of one vertex, indexed by position in the
 * stack. `stack` is the ships on that vertex in board order; `crewWidth` is
 * how wide one ship's crew panel is (0 when the view is below detail zoom),
 * in board units.
 */
export function layoutShipStack(
  stack: ShipAnchorInput[],
  at: PixelCoord,
  crewWidth = 0
): PixelCoord[] {
  const n = stack.length;
  if (n <= 1) return stack.map(() => ({ ...at }));
  // The gap keeps panels clear; the step is the floor that keeps hulls clear.
  // With two hulls anchored `step` apart, the panels (each `crewWidth` wide,
  // centered on their hull) keep `step - crewWidth` between their edges.
  const step = Math.max(SHIP_FAN_STEP, crewWidth + SHIP_PANEL_GAP);
  // Centered pair straddling the vertex: ship i sits (i - (n-1)/2) steps out.
  return stack.map((_, i) => ({
    x: at.x + (i - (n - 1) / 2) * step,
    y: at.y,
  }));
}

/** The minimal ship shape the layout needs. */
export interface ShipAnchorInput {
  id: string;
}
