import { Board, BoardHex, BoardUIState, BoardVertex, GAME_HEX_SIZE, PortType } from 'common';
import { PORT_DOCK_MAX_VERTICES } from '../constants';
import { BoardRenderState, PortGroup } from '../types/board';
import { SelectableObject } from '../types';

/**
 * Pure helpers that derive the board's SVG presentation from domain state —
 * no JSX and no interaction handling here.
 */

/** Sprite box (top-left x/y + w/h) for a settlement/city at a vertex position.
 *  The art is cropped to the visible piece and the sprite is contained in the
 *  box (aspect kept), so the center offset positions it slightly above the
 *  vertex. The numbers match the pre-crop board look; the village
 *  (settlement) is larger than a single house but clearly smaller than a
 *  city. Shared by BoardVertex and the build-animation layer so a piece and
 *  its animated stand-in draw the same frame.
 *
 *  On a hex's top tip (see `isHexTopTip`) the shared offset leaves the piece
 *  floating — its base sits below the vertex with no tile under it — so
 *  `onTip` seats it lower instead. */
export function houseFrame(
  isCity: boolean,
  position: { x: number; y: number },
  size: number,
  onTip = false
): { x: number; y: number; w: number; h: number } {
  const w = size * (isCity ? 12.9 : 8.0);
  const h = size * (isCity ? 13.61 : 8.14);
  const cx = position.x + size * (isCity ? 0.31 : 0);
  const cy = position.y - size * (isCity ? 2.41 : 2.5) + (onTip ? size * TIP_SEAT : 0);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** How far (× BOARD_VERTEX_SIZE) a top-tip piece drops so its base seats on
 *  the vertex line instead of floating above it. */
const TIP_SEAT = 0.75;

/** True when the vertex is the TOP corner of one of its hexes — the tile's
 *  single highest point, with no hex below it. Exact test: the vertex
 *  coincides with a hex's top corner (center + (0, -hex size)); a plain
 *  "hexes below" check would miss boundary tips whose only hex is above. */
export function isHexTopTip(vertex: BoardVertex, hexes: BoardHex[]): boolean {
  return hexes.some(
    (h) =>
      Math.abs(h.position.x - vertex.position.x) < 1e-6 &&
      Math.abs(h.position.y - GAME_HEX_SIZE - vertex.position.y) < 1e-6
  );
}

/** Screen axes of the three hex edges. Reversing the endpoints preserves the view. */
export function wallView(dx: number, dy: number): 'vertical' | 'rising' | 'falling' {
  if (Math.abs(dx) < Math.abs(dy)) return 'vertical';
  return dx * dy < 0 ? 'rising' : 'falling';
}

/** SVG transform laying a `spriteW`-wide road sprite (centered on the origin)
 *  along the edge start→end, slightly overlong so neighbors meet at vertices. */
export function roadTransform(
  start: { x: number; y: number },
  end: { x: number; y: number },
  spriteW: number
): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return `translate(${(start.x + end.x) / 2},${(start.y + end.y) / 2}) rotate(${angle}) scale(${(Math.hypot(dx, dy) + 10) / spriteW})`;
}



/**
 * Group boundary port vertices into docks. A dock serves 1-2 adjacent coastal
 * vertices and renders as a single PortDock (one icon, with a little road to
 * each vertex it serves). Vertices are grouped by port type in angular order,
 * capped at PORT_DOCK_MAX_VERTICES per group: the board stores only the port
 * type per vertex (not dock identity), so adjacent same-type docks (e.g. two
 * generic harbors) can merge into one long run — the cap keeps each rendered
 * port to 1-2 vertices, matching a single harbor.
 */
export function groupPortVertices(base: BoardUIState | null): PortGroup[] {
  if (!base) return [];
  const withPort = Object.values(base.vertices).filter((v) => v.port !== null);
  const sorted = withPort.slice().sort(
    (a, b) => Math.atan2(a.position.y, a.position.x) - Math.atan2(b.position.y, b.position.x)
  );
  const groups: PortGroup[] = [];
  for (const v of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.port === v.port && last.vertices.length < PORT_DOCK_MAX_VERTICES)
      last.vertices.push(v.position);
    else groups.push({ port: v.port as PortType, vertices: [v.position] });
  }
  return groups;
}

/** Group soldiers by vertex, then by owner (for count badges). Troops aboard
 *  a ship ride it — they count on the ship, not on a land vertex. With `only`,
 *  just those soldiers count. */
export function countSoldiersByVertexAndOwner(
  board: Board | null,
  only: ReadonlySet<string> | null = null
): Map<string, Map<string, number>> {
  const map = new Map<string, Map<string, number>>();
  if (!board) return map;
  for (const s of Object.values(board.soldiers)) {
    if (s.aboardShipId !== null || (only && !only.has(s.id))) continue;
    let byOwner = map.get(s.vertexId);
    if (!byOwner) {
      byOwner = new Map();
      map.set(s.vertexId, byOwner);
    }
    byOwner.set(s.owner, (byOwner.get(s.owner) ?? 0) + 1);
  }
  return map;
}

/** `next`, with every item that shallow-equals its `prev` namesake swapped
 *  for that object — and `prev` itself when nothing changed at all. */
function reuseItems<T extends { id: string }>(next: T[], prev: T[] | undefined): T[] {
  if (!prev) return next;
  const byId = new Map(prev.map((item) => [item.id, item]));
  let same = next.length === prev.length;
  const out = next.map((item, i) => {
    const old = byId.get(item.id);
    const keep =
      old && (Object.keys(item) as (keyof T)[]).every((k) => old[k] === item[k]) ? old : item;
    if (keep !== prev[i]) same = false;
    return keep;
  });
  return same ? prev : out;
}

/**
 * Layer the selection and owner colors onto the projected presentation
 * state, producing the lists the layer components map over. Hover is NOT
 * layered here: each hover lives on the smallest component that shows it
 * (a BoardEdge's own state; VertexAndStructureLayer's hovered id), so a
 * pointer move never re-runs this projection. Given the previous result,
 * unchanged items and lists keep their identity across room updates.
 */
export function layerBoardInteraction(
  base: BoardUIState,
  board: Board,
  selectedObject: SelectableObject | null,
  colorOf: (ownerId: string | null) => string | undefined,
  prev?: BoardRenderState
): BoardRenderState {
  const hexes = Object.values(base.hexes);
  const vertices = Object.values(base.vertices).map((v) => ({
    ...v,
    isSelected: v.id === (selectedObject?.type === 'vertex' ? selectedObject.id : null),
    isHovered: false,
    ownerColor: colorOf(v.settlementOwnerId),
    isHexTopTip: isHexTopTip(v, hexes),
  }));
  const edges = Object.values(base.edges).map((e) => ({
    ...e,
    isSelected: e.id === (selectedObject?.type === 'edge' ? selectedObject.id : null),
    isHovered: false,
    ownerColor: colorOf(e.roadOwnerId),
    isWall: !!(board.edges[e.id]?.roadId && board.roads[board.edges[e.id].roadId!]?.isWall),
  }));
  return {
    vertices: reuseItems(vertices, prev?.vertices),
    edges: reuseItems(edges, prev?.edges),
    hexes: reuseItems(hexes, prev?.hexes),
  };
}

