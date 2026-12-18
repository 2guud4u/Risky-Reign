import type { Board, EdgeId, HexId, VertexId } from '../types/Board';
import { playerRoadEdgeIds, playerSettlementVertexIds } from './placement';

/**
 * Vertex water/land classification. Shape-agnostic: a vertex's land count is
 * the number of adjacent hexes that exist and are not 'Water' — missing hexes
 * count as water (ringless custom maps are sea beyond their edge).
 *
 * - land vertex: >= 1 land hex (any vertex troops can stand on)
 * - coast vertex: exactly 1 land hex (eligible for trade docks)
 * - sea vertex: 0 land hexes (water only)
 * - shore vertex: 1 or 2 land hexes (ships and troops can both occupy it)
 * Ships live on shore or sea vertices; soldiers live on land vertices.
 */

function countLandHexes(board: Board, hexIds: readonly HexId[]): number {
  let count = 0;
  for (const id of hexIds) {
    const hex = board.hexes[id];
    if (hex && hex.terrain !== 'Water') count++;
  }
  return count;
}

/** Number of existing non-water hexes touching the vertex (0-3). */
export function landHexCount(board: Board, vertexId: VertexId): number {
  const v = board.vertices[vertexId];
  if (!v) return 0;
  return countLandHexes(board, v.hexIds);
}

/** True when the vertex touches at least one land hex (troops/buildings live here). */
export function isLandVertex(board: Board, vertexId: VertexId): boolean {
  return landHexCount(board, vertexId) >= 1;
}

/** True when the vertex touches exactly one land hex, as required by trade docks. */
export function isCoastVertex(board: Board, vertexId: VertexId): boolean {
  return landHexCount(board, vertexId) === 1;
}

/** True when every adjacent hex is water or missing (open sea). */
export function isSeaVertex(board: Board, vertexId: VertexId): boolean {
  return landHexCount(board, vertexId) === 0;
}

/** True when a ship may occupy the vertex: anything but fully inland. */
export function isWaterVertex(board: Board, vertexId: VertexId): boolean {
  const vertex = board.vertices[vertexId];
  return !!vertex && countLandHexes(board, vertex.hexIds) < 3;
}

/** True when ships and troops can transfer at the same vertex. */
export function isShoreVertex(board: Board, vertexId: VertexId): boolean {
  const land = landHexCount(board, vertexId);
  return land > 0 && land < 3;
}

/** True when at least one side of the edge is water, including off-map sea. */
export function isWaterEdge(board: Board, edgeId: EdgeId): boolean {
  const edge = board.edges[edgeId];
  return !!edge && countLandHexes(board, edge.hexIds) < 2;
}

/** Vertices adjacent to `vertexId` via any board edge (road or not). */
export function adjacentVertexIds(board: Board, vertexId: VertexId): VertexId[] {
  const vertex = board.vertices[vertexId];
  if (!vertex) return [];
  const out: VertexId[] = [];
  for (const edgeId of vertex.roadIds) {
    const edge = board.edges[edgeId];
    if (!edge) continue;
    out.push(edge.vertexAId === vertexId ? edge.vertexBId : edge.vertexAId);
  }
  return out;
}

/** True when `b` is one edge away from `a`. */
export function verticesAdjacent(board: Board, a: VertexId, b: VertexId): boolean {
  return adjacentVertexIds(board, a).includes(b);
}

/**
 * May `playerName` anchor a ship build on this coast vertex? The vertex must
 * either hold one of their settlements/cities or be an endpoint of one of
 * their road edges (a road "touches" the coast there).
 */
export function coastVertexReachable(board: Board, vertexId: VertexId, playerName: string): boolean {
  const vertex = board.vertices[vertexId];
  if (!vertex) return false;
  const myRoads = new Set(playerRoadEdgeIds(board, playerName));
  if (vertex.roadIds.some((edgeId) => myRoads.has(edgeId))) return true;
  return playerSettlementVertexIds(board, playerName).includes(vertexId);
}
