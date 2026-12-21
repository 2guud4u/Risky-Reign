import { BoardEdge, BoardHex, BoardVertex, PixelCoord, PortType } from 'common';
import type { TroopArtKind } from '../utils/garrisonFormation';

/**
 * Types shared by the full-board renderer (BoardView) and its extracted
 * layer components under `components/board/`.
 */

/** A BoardVertex plus the ephemeral interaction/owner state layered on at render time. */
export interface BoardVertexRender extends BoardVertex {
  ownerColor?: string;
  /** The vertex is a hex's top tip (no tile below it): the settlement seats
   *  lower there so it doesn't float above the point (see `isHexTopTip`). */
  isHexTopTip?: boolean;
}

/** A BoardEdge plus the ephemeral interaction/owner state layered on at render time. */
export interface BoardEdgeRender extends BoardEdge {
  ownerColor?: string;
  /** Where the wall's foot sits along the edge (0 = start, 1 = end); set
   *  only for walls. A road with exactly one city seats its wall closer to
   *  the other vertex (see `wallFraction`); ordinary walls read 0.5. */
  wallFraction?: number;
}

/**
 * A trade-port dock: 1-2 adjacent coastal vertices served by one harbor icon
 * (see `groupPortVertices` in `utils/boardPresentation.ts`).
 */
export interface PortGroup {
  port: PortType;
  vertices: PixelCoord[];
}

/** The soldier and its origin; targets are read from the live room. */
export interface SoldierDragState {
  soldierId: string;
  ownerName: string;
  fromVertexId: string;
  /** The dragged troop's sprite kind, so the ghost matches its look. */
  art: TroopArtKind;
}

/**
 * Post-drop ghost animation: a drag that just ended keeps its ghost alive
 * briefly, springing to the drop point (a landed target) or snapping back to
 * the origin (an invalid drop). Rendered by DragOverlays; cleared when the
 * spring finishes (or instantly under reduced motion).
 */
export interface DragSettle {
  kind: 'soldier' | 'robber';
  /** Starting position (cursor at mouse-up), in SVG world coords. */
  from: PixelCoord;
  /** Landing position: the target for a hit, the origin for a miss. */
  to: PixelCoord;
  /** Ghost tint (soldier only). */
  color?: string;
  /** Ghost sprite kind (soldier only); defaults to a healthy soldier. */
  art?: TroopArtKind;
}

/**
 * Presentation board layered with interaction state, ready for the SVG
 * layer components (vertices/edges carry the selection flag and owner
 * colors; hexes render as-is). Hover flags stay false here — each hover is
 * owned by the smallest component that shows it (see `layerBoardInteraction`).
 */
export interface BoardRenderState {
  vertices: BoardVertexRender[];
  edges: BoardEdgeRender[];
  hexes: BoardHex[];
}
