import React, { useLayoutEffect, useRef } from 'react';
import { BOARD_VERTEX_SIZE } from '../../constants';
import { BoardEdgeRender, BoardVertexRender } from '../../types/board';
import { houseFrame } from '../../utils/boardPresentation';
import { CITY_ART, SETTLEMENT_ART } from '../../utils/tintedArt';
import { TintedSprite } from '../TintedSprite';
import { usePieceHidden } from './buildFx';
import { WallGeometry, wallSpriteGeometry } from './wallSprite';
import { C } from '../../theme';
import { PIECE_OUTLINE_R } from './PieceOutline';

/** Each road direction has a painted view; its base sits on the road at the
 *  edge's wallFraction (beside a raised city: see `wallFraction`). */
const Wall: React.FC<{ edge: BoardEdgeRender; geometry: WallGeometry }> = ({ edge, geometry: g }) => {
  const hidden = usePieceHidden(edge.id);
  if (hidden) return null;
  return (
    <TintedSprite
      art={g.art}
      color={edge.ownerColor ?? C['board.wood']}
      x={g.x}
      y={g.y}
      width={g.width}
      height={g.height}
      outline={PIECE_OUTLINE_R}
      pointerEvents="none"
    />
  );
};

/**
 * A settlement/city: whole-town art with the roofs tinted to the owner's
 * color. Clicking the art acts on its vertex, like the vertex dot.
 *
 * Hover: a town is not a DOM child of its dot, so on pointer enter the
 * town writes `data-town-hover` directly on its own vertex group (found
 * by `[data-vertex-id]`), which lights the dot through the CSS rule in
 * index.css — no React state, no board-wide re-render. The attribute and
 * the retained element are cleared on leave/cancel and whenever id,
 * hidden state or selectability changes.
 */
const Town: React.FC<{
  vertex: BoardVertexRender;
  onClick: (vertexId: string) => void;
}> = ({ vertex, onClick }) => {
  const hidden = usePieceHidden(vertex.id);
  const { id, position, isSelected, isSelectable } = vertex;
  // The dot group this town's hover is currently marking, so leave/cleanup
  // can remove the attribute without a board scan.
  const hoveredDotRef = useRef<SVGGElement | null>(null);
  const clearHover = () => {
    hoveredDotRef.current?.removeAttribute('data-town-hover');
    hoveredDotRef.current = null;
  };
  useLayoutEffect(() => clearHover, [id, hidden, isSelectable]);
  if (hidden) return null;
  const isCity = vertex.settlementLevel === 'city';
  const frame = houseFrame(isCity, position, BOARD_VERTEX_SIZE, vertex.isHexTopTip);
  const handlePointerEnter = (e: React.PointerEvent<SVGGElement>) => {
    if (e.pointerType === 'touch') return;
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const dot = svg.querySelector<SVGGElement>(`[data-vertex-id="${CSS.escape(id)}"]`);
    if (!dot) return; // Missing dot: no highlight.
    clearHover();
    dot.setAttribute('data-town-hover', '');
    hoveredDotRef.current = dot;
  };
  return (
    <g
      onClick={isSelectable ? () => onClick(id) : undefined}
      onPointerEnter={isSelectable ? handlePointerEnter : undefined}
      onPointerLeave={clearHover}
      onPointerCancel={clearHover}
      style={{ cursor: isSelectable ? 'pointer' : 'default' }}
    >
      <TintedSprite
        art={isCity ? CITY_ART : SETTLEMENT_ART}
        color={vertex.ownerColor ?? C['board.ghost']}
        x={frame.x}
        y={frame.y}
        width={frame.w}
        height={frame.h}
        outline={PIECE_OUTLINE_R}
      />
      {isSelected && (
        <circle
          cx={position.x}
          cy={position.y}
          r={BOARD_VERTEX_SIZE * 2.5}
          fill="none"
          stroke={C['board.danger']}
          strokeWidth={3}
          strokeDasharray="5,5"
          className="blink-circle"
          pointerEvents="none"
        />
      )}
    </g>
  );
};

type Structure =
  | { kind: 'wall'; groundY: number; edge: BoardEdgeRender; geometry: WallGeometry }
  | { kind: 'town'; groundY: number; vertex: BoardVertexRender };

/**
 * Tall board structures (walls, settlements, cities) in one layer, drawn
 * back to front by where they stand: the lower a piece's footing sits on
 * screen, the nearer the viewer, so it draws over pieces standing behind it.
 * A wall whose footing is above a city is overlapped by the city; a wall in
 * front of a city overlaps it.
 */
export const StructureLayer = React.memo(function StructureLayer({
  vertices,
  edges,
  onVertexClick,
}: {
  vertices: BoardVertexRender[];
  edges: BoardEdgeRender[];
  onVertexClick: (vertexId: string) => void;
}) {
  const structures: Structure[] = [];
  for (const edge of edges) {
    if (edge.hasRoad && edge.isWall) {
      const g = wallSpriteGeometry(edge);
      if (g) structures.push({ kind: 'wall', groundY: g.groundY, edge, geometry: g });
    }
  }
  for (const vertex of vertices) {
    if (vertex.hasSettlement) structures.push({ kind: 'town', groundY: vertex.position.y, vertex });
  }
  structures.sort((a, b) => a.groundY - b.groundY);
  return (
    <>
      {structures.map((s) =>
        s.kind === 'wall' ? (
          <Wall key={`w-${s.edge.id}`} edge={s.edge} geometry={s.geometry} />
        ) : (
          <Town key={`t-${s.vertex.id}`} vertex={s.vertex} onClick={onVertexClick} />
        ),
      )}
    </>
  );
});
