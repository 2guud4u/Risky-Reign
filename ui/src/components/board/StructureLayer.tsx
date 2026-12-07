import React from 'react';
import { BOARD_VERTEX_SIZE, WALL_SCALE } from '../../constants';
import { BoardEdgeRender, BoardVertexRender } from '../../types/board';
import { houseFrame, wallView } from '../../utils/boardPresentation';
import { CITY_ART, SETTLEMENT_ART, WALL_VIEWS } from '../../utils/tintedArt';
import { TintedSprite } from '../TintedSprite';
import { usePieceHidden } from './buildFx';
import { C } from '../../theme';
import { usePieceOutline } from './PieceOutline';

/** Each road direction has a painted view with its base on the road midpoint. */
const Wall: React.FC<{ edge: BoardEdgeRender; outline: string }> = ({ edge, outline }) => {
  const hidden = usePieceHidden(edge.id);
  if (hidden) return null;
  const { start, end } = edge;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const { art, width, height, footX, footY, boardWidth } = WALL_VIEWS[wallView(dx, dy)];
  const scale = (Math.hypot(dx, dy) * boardWidth * WALL_SCALE) / (100 * width);
  if (scale === 0) return null;
  return (
    <g filter={outline}>
      <TintedSprite
        art={art}
        color={edge.ownerColor ?? C['board.wood']}
        x={(start.x + end.x) / 2 - footX * scale}
        y={(start.y + end.y) / 2 - footY * scale}
        width={width * scale}
        height={height * scale}
        pointerEvents="none"
      />
    </g>
  );
};

/**
 * A settlement/city: whole-town art with the roofs tinted to the owner's
 * color. Clicking/hovering the art acts on its vertex, like the vertex dot.
 */
const Town: React.FC<{
  vertex: BoardVertexRender;
  outline: string;
  onClick: (vertexId: string) => void;
  onHover: (vertexId: string | null) => void;
}> = ({ vertex, outline, onClick, onHover }) => {
  const hidden = usePieceHidden(vertex.id);
  if (hidden) return null;
  const { id, position, isSelected, isSelectable } = vertex;
  const isCity = vertex.settlementLevel === 'city';
  const frame = houseFrame(isCity, position, BOARD_VERTEX_SIZE);
  return (
    <g
      onClick={isSelectable ? () => onClick(id) : undefined}
      onMouseEnter={isSelectable ? () => onHover(id) : undefined}
      onMouseLeave={() => onHover(null)}
      style={{ cursor: isSelectable ? 'pointer' : 'default' }}
    >
      <g filter={outline}>
        <TintedSprite
          art={isCity ? CITY_ART : SETTLEMENT_ART}
          color={vertex.ownerColor ?? C['board.ghost']}
          x={frame.x}
          y={frame.y}
          width={frame.w}
          height={frame.h}
        />
      </g>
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
  | { kind: 'wall'; groundY: number; edge: BoardEdgeRender }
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
  onVertexHover,
}: {
  vertices: BoardVertexRender[];
  edges: BoardEdgeRender[];
  onVertexClick: (vertexId: string) => void;
  onVertexHover: (vertexId: string | null) => void;
}) {
  const outline = usePieceOutline();
  const structures: Structure[] = [];
  for (const edge of edges) {
    if (edge.hasRoad && edge.isWall) {
      structures.push({ kind: 'wall', groundY: (edge.start.y + edge.end.y) / 2, edge });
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
          <Wall key={`w-${s.edge.id}`} edge={s.edge} outline={outline} />
        ) : (
          <Town key={`t-${s.vertex.id}`} vertex={s.vertex} outline={outline} onClick={onVertexClick} onHover={onVertexHover} />
        ),
      )}
    </>
  );
});
