import React from 'react';
import { BoardVertex as BoardVertexType } from 'common';
import { BOARD_VERTEX_SIZE, VERTEX_HIT_SCALE } from '../constants';
import { C } from '../theme';
interface BoardVertexProps extends BoardVertexType {
  onClick: (vertexId: string) => void;
  size?: number;
}

/**
 * A vertex's hit area, dot and (when empty) selection ring. Settlement and
 * city art draws in StructureLayer, depth-sorted with walls.
 */
const BoardVertexInner: React.FC<BoardVertexProps> = ({
  id,
  position,
  hasSettlement,
  isSelected,
  isSelectable,
  onClick,
  size = BOARD_VERTEX_SIZE,
}) => {
  const handleClick = () => {
    if (isSelectable) {
      onClick(id);
    }
  };

  // Selected gold and disabled dim always beat the CSS hover highlight.
  const getColor = () => {
    if (isSelected) return C['board.select'];
    if (!isSelectable) return C['board.dim'];
    return C['board.ghost'];
  };

  return (
    <g
      className={isSelectable && !isSelected ? 'board-vertex-hit' : undefined}
      data-vertex-id={id}
      onClick={handleClick}
      style={{ cursor: isSelectable ? 'pointer' : 'default' }}
    >
      {/* Fattened invisible hit ring: fingertip-sized taps land on the
          vertex even at board-fit zoom. */}
      <circle cx={position.x} cy={position.y} r={size * VERTEX_HIT_SCALE} fill="transparent" />
      {/* Vertex dot */}
      <circle
        className="board-vertex-dot"
        cx={position.x}
        cy={position.y}
        r={size}
        fill={getColor()}
        stroke={C['board.markerEdge']}
        strokeWidth={2}
        opacity={isSelectable ? 1 : 0.5}
      />
      {/* Selection ring (a town draws its own, above its art). */}
      {isSelected && !hasSettlement && (
        <circle
          cx={position.x}
          cy={position.y}
          r={size * 2.5}
          fill="none"
          stroke={C['board.danger']}
          strokeWidth={3}
          strokeDasharray="5,5"
          className="blink-circle"
        />
      )}
    </g>
  );
};
export const BoardVertex = React.memo(BoardVertexInner);
