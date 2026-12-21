import { Board, EdgeNode } from '../types/Board';
import { PixelCoord } from '../types/Coordinates';

/**
 * Where a wall stands on a road: independent of the road's wall flag (a
 * breach can clear the flag before the wall falls) and of any presentation
 * state. Shape-agnostic domain geometry, shared by the UI's placement
 * (wall sprite, structure depth, cannon aim).
 */

/** On a road with exactly one city at one end, the wall foot sits this far
 *  along the edge (0 = start/A vertex, 1 = end/B vertex), leaving a strip of
 *  cobblestone between the raised city platform and the wall base. */
const CITY_WALL_FRACTION = 0.75;

/** The city at the edge's endpoint this fraction (0 = A, 1 = B), or null
 *  when neither endpoint is a city. Settlements, missing building records
 *  and two cities all read as "no city" → the ordinary midpoint. */
export function wallFraction(board: Board, edge: EdgeNode): number | null {
  const isCity = (vertexId: string): boolean => {
    const vertex = board.vertices[vertexId];
    const settlement = vertex?.settlementId ? board.settlements[vertex.settlementId] : undefined;
    return settlement?.level === 'city';
  };
  const a = isCity(edge.vertexAId);
  const b = isCity(edge.vertexBId);
  if (a === b) return null;
  return a ? CITY_WALL_FRACTION : 1 - CITY_WALL_FRACTION;
}

/** A point along the segment start→end at `fraction` (0 = start, 1 = end). */
export function wallPoint(start: PixelCoord, end: PixelCoord, fraction: number): PixelCoord {
  return {
    x: start.x + (end.x - start.x) * fraction,
    y: start.y + (end.y - start.y) * fraction,
  };
}
