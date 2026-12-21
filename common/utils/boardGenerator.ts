/**
 * Board generation. Pure: given a hex layout (coords + terrain + tokens) it
 * produces a complete domain Board with canonical string ids.
 *
 * Golden reference (standard radius-2 board):
 *   19 hexes, 54 vertices, 72 edges.
 * Vertex hex-neighbour distribution: 18x1-hex (boundary), 12x2-hex, 24x3-hex.
 * Edge hex-neighbour distribution:   30x1-hex (boundary), 42x2-hex.
 */

import {
  Board,
  EdgeId,
  EdgeNode,
  HexId,
  HexNode,
  PortType,
  VertexId,
  VertexNode,
} from '../types/Board';
import { EdgeInfo, VertexInfo } from '../types/Adjacency';
import { BOARD_RADIUS, GAME_HEX_SIZE, RESOURCES } from '../Constant';
import { CubeCoord } from '../types/Coordinates';
import { DockSpec, HexLayout } from '../types/BoardGenerator';
import { canonicalEdgeId, hexId as toHexId, getNeighbors } from './coordinates';
import { assignStandardHexes, shuffle } from './hex';
import { computeAdjacency } from './adjacency';

/**
 * Wrap a land layout in one ring of Water hexes — every empty neighbor of
 * a land hex becomes water. Custom maps may stay ringless (coast = land +
 * empty is still legal); generated standard/expansion boards always ring.
 */
export function withWaterRing(layouts: HexLayout[]): HexLayout[] {
  const land = new Set(layouts.map((l) => `${l.coord.q},${l.coord.r},${l.coord.s}`));
  const water = new Map<string, CubeCoord>();
  for (const l of layouts) {
    for (const n of getNeighbors(l.coord)) {
      const key = `${n.q},${n.r},${n.s}`;
      if (!land.has(key) && !water.has(key)) water.set(key, n);
    }
  }
  return [...layouts, ...[...water.values()].map((coord) => ({ coord, terrain: 'Water' as const, rollNumber: null }))];
}

/**
 * The coast ring: vertices touching exactly one non-water hex (land or
 * desert), sorted by angle around the board origin — the stable order the
 * editor's coast indices and saved dock specs both address.
 */
export function coastRing<T extends VertexInfo>(
  vertices: T[],
  isWater: (hexId: string) => boolean
): T[] {
  return vertices
    .filter((v) => v.hexIds.filter((id) => !isWater(id)).length === 1)
    .sort((a, b) => Math.atan2(a.position.y, a.position.x) - Math.atan2(b.position.y, b.position.x));
}

/**
 * Compute which coast ring vertices can form a pair (adjacent via an edge).
 * Returns a boolean array where `pairStarts[i]` is true iff ring[i] and
 * ring[(i+1) % n] share a board edge with exactly one land hex.
 */
export function coastPairStarts(
  ring: readonly VertexInfo[],
  edgeById: (id: EdgeId) => EdgeInfo | undefined,
  isWater: (id: HexId) => boolean
): boolean[] {
  const n = ring.length;
  const starts: boolean[] = new Array(n).fill(false);
  if (n < 2) return starts;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (a.id === b.id) continue;
    const edgeId = canonicalEdgeId(a.id, b.id);
    const edge = edgeById(edgeId);
    if (!edge) continue;
    if (edge.vertexAId !== a.id || edge.vertexBId !== b.id) continue;
    // Edge must have exactly one non-water incident hex (land or desert).
    let landCount = 0;
    for (const hexId of edge.hexIds) {
      if (!isWater(hexId)) landCount++;
    }
    if (landCount === 1) starts[i] = true;
  }
  return starts;
}

/**
 * Roll a random dock layout for a coast ring: 9 docks (5 special 2:1 +
 * 4 generic 3:1), shuffled order/types. `pairStarts[i]` is true iff ring
 * vertex i and vertex (i+1) % n can form a pair (share an edge with exactly
 * one land hex). Spans are 1–2 vertices; shorter coasts drop extra docks.
 */
export function randomDocks(pairStarts: readonly boolean[]): DockSpec[] {
  const n = pairStarts.length;
  if (n === 0) return [];

  const pool: PortType[] = shuffle([...RESOURCES, 'generic', 'generic', 'generic', 'generic']);
  const count = Math.min(9, n);

  // Shuffle the start indices for greedy pair selection.
  const startIndices = shuffle(Array.from({ length: n }, (_, i) => i));

  // Greedily take [i, (i+1)%n] pairs when both are unoccupied and pairStarts[i].
  const occupied = new Array(n).fill(false);
  const pairs: [number, number][] = [];
  const maxPairs = Math.min(count, Math.max(0, n - count - 2));
  let pairsFound = 0;

  for (const i of startIndices) {
    if (pairsFound >= maxPairs) break;
    if (!pairStarts[i] || occupied[i] || occupied[(i + 1) % n]) continue;
    occupied[i] = true;
    occupied[(i + 1) % n] = true;
    pairs.push([i, (i + 1) % n]);
    pairsFound++;
  }

  // Collect unoccupied indices in ring order for singles.
  const freeIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!occupied[i]) freeIndices.push(i);
  }

  // Choose k singles: k = count - pairs.length
  const k = count - pairs.length;
  const singles: number[] = [];
  if (k > 0 && freeIndices.length > 0) {
    // Spread singles evenly around the coast using a random offset.
    const offset = Math.floor(Math.random() * freeIndices.length);
    for (let j = 0; j < k; j++) {
      const idx = (offset + Math.floor((j * freeIndices.length) / k)) % freeIndices.length;
      singles.push(freeIndices[idx]);
    }
  }

  // Zip spans with the shuffled pool.
  const docks: DockSpec[] = [];
  for (let di = 0; di < count; di++) {
    const span: number[] = [];
    if (di < pairs.length) {
      span.push(...pairs[di]);
    } else {
      span.push(singles[di - pairs.length]);
    }
    docks.push({ port: pool[di], coast: span });
  }

  return docks;
}

/**
 * Write dock assignments onto coast vertices. Explicit `docks` place the
 * exact spans the editor saved; absent = a fresh shuffled coast.
 */
function assignPorts(
  vertices: Record<string, VertexNode>,
  hexes: Record<HexId, HexNode>,
  edges: ReadonlyMap<EdgeId, EdgeInfo>,
  docks?: DockSpec[]
): void {
  const ring = coastRing(Object.values(vertices), (id) => hexes[id]?.terrain === 'Water');
  const n = ring.length;
  if (n === 0) return;
  const pairStarts = coastPairStarts(ring, (id) => edges.get(id), (id) => hexes[id]?.terrain === 'Water');
  for (const d of docks ?? randomDocks(pairStarts)) {
    for (const i of d.coast.slice(0, 2)) {
      const v = ring[i % n];
      if (v) v.port = d.port;
    }
  }
}

/**
 * Read a board's ports back out as dock specs along with the coast ring:
 * walk the coast ring and merge consecutive vertices carrying the same port
 * into one span (max 2 — the merge closes across the ring seam only for a
 * genuine wraparound dock). Inverse of `assignPorts`' explicit-docks path;
 * used to seed the board editor and presets from a live board.
 */
export function boardDockLayout(board: Board): { ring: VertexNode[]; docks: DockSpec[] } {
  const ring = coastRing(Object.values(board.vertices), (id) => board.hexes[id]?.terrain === 'Water');
  const n = ring.length;
  if (n === 0) return { ring: [], docks: [] };

  const pairStarts = coastPairStarts(ring, (id) => board.edges[id], (id) => board.hexes[id]?.terrain === 'Water');
  const docks: DockSpec[] = [];
  let i = 0;

  while (i < n) {
    const port = ring[i].port;
    if (!port) {
      i++;
      continue;
    }

    // Check if we can form a pair [i, i+1]
    if (i + 1 < n && pairStarts[i] && ring[i + 1].port === port) {
      docks.push({ port, coast: [i, i + 1] });
      i += 2;
    } else {
      docks.push({ port, coast: [i] });
      i++;
    }
  }

  // Handle wraparound: if the last dock is a single and the first dock is a
  // single with the same port, and the seam pair flag is true, merge them.
  if (docks.length >= 2) {
    const last = docks[docks.length - 1];
    const first = docks[0];
    if (
      last.coast.length === 1 &&
      first.coast.length === 1 &&
      last.coast[0] === n - 1 &&
      first.coast[0] === 0 &&
      last.port === first.port &&
      pairStarts[n - 1]
    ) {
      // Merge: [n-1, 0] as a pair, removing the first entry and updating the last.
      last.coast = [n - 1, 0];
      docks.shift();
    }
  }

  return { ring, docks };
}

/**
 * Read a board's ports back out as dock specs: walk the coast ring and merge
 * consecutive vertices carrying the same port into one span (max 2 — the
 * merge closes across the ring seam only for a genuine wraparound dock).
 * Inverse of `assignPorts`' explicit-docks path; used to seed the board
 * editor and presets from a live board.
 */
export function extractDocks(board: Board): DockSpec[] {
  return boardDockLayout(board).docks;
}

export function generateBoard(
  layouts: HexLayout[],
  options: { id?: string; generator?: string; hexSize?: number; docks?: DockSpec[] } = {}
): Board {
  const hexSize = options.hexSize ?? GAME_HEX_SIZE;
  const coords = layouts.map((l) => l.coord);

  const hexes: Record<HexId, HexNode> = {};
  for (const l of layouts) {
    const id = toHexId(l.coord);
    hexes[id] = {
      id,
      coord: l.coord,
      terrain: l.terrain,
      rollNumber: l.rollNumber,
      robber: false,
    };
  }
  // The robber's home: the first Desert, or the first hex if there is none.
  // Exactly one hex is the robber's starting position.
  const homeLayout = layouts.find((l) => l.terrain === 'Desert') ?? layouts[0];
  if (homeLayout) {
    hexes[toHexId(homeLayout.coord)].robber = true;
  }

  const g = computeAdjacency(coords, hexSize);

  const vertices: Record<VertexId, VertexNode> = {};
  for (const v of g.vertices.values()) {
    vertices[v.id] = {
      id: v.id,
      position: v.position,
      hexIds: v.hexIds,
      settlementId: null,
      roadIds: Array.from(g.vertexEdges.get(v.id) ?? []),
      port: null,
    };
  }

  const edges: Record<EdgeId, EdgeNode> = {};
  for (const e of g.edges.values()) {
    edges[e.id] = {
      id: e.id,
      vertexAId: e.vertexAId,
      vertexBId: e.vertexBId,
      hexIds: e.hexIds,
      roadId: null,
    };
  }

  // Assign trade ports (harbors): explicit docks when the caller supplied
  // them (editor save), else a shuffled coast layout.
  assignPorts(vertices, hexes, g.edges, options.docks);

  return {
    hexes,
    vertices,
    edges,
    settlements: {},
    roads: {},
    soldiers: {},
    ships: {},
    metadata: {
      id: options.id ?? `board-${Date.now()}`,
      version: 1,
      lastUpdated: Date.now(),
      generator: options.generator ?? 'custom',
    },
  };
}

/**
 * Standard 19-hex Catan board (radius 2) with shuffled terrain/tokens,
 * ringed by water so every coast dock sits at a land–sea vertex.
 * The desert is always the center hex.
 */
export function generateStandardBoard(hexSize: number = GAME_HEX_SIZE): Board {
  const layouts: HexLayout[] = withWaterRing(
    assignStandardHexes(BOARD_RADIUS).map((h) => ({
      coord: h.coord,
      terrain: h.terrain,
      rollNumber: h.rollNumber,
    }))
  );
  return generateBoard(layouts, { generator: 'standard', hexSize });
}

/**
 * Small non-standard (L-shaped, 5-hex) layout used as the custom-map fixture
 * in the rebuild plan.
 */
export function generateCustomBoard(hexSize: number = 50): Board {
  const layouts: HexLayout[] = [
    { coord: { q: 0, r: 0, s: 0 }, terrain: 'Wood', rollNumber: 4 },
    { coord: { q: 1, r: 0, s: -1 }, terrain: 'Brick', rollNumber: 5 },
    { coord: { q: 0, r: 1, s: -1 }, terrain: 'Sheep', rollNumber: 6 },
    { coord: { q: 1, r: 1, s: -2 }, terrain: 'Wheat', rollNumber: 8 },
    { coord: { q: 2, r: 0, s: -2 }, terrain: 'Ore', rollNumber: 9 },
  ];
  return generateBoard(layouts, { generator: 'custom-l5', hexSize });
}
