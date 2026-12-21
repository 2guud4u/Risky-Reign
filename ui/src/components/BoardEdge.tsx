import React from 'react';
import { BoardEdge as BoardEdgeType } from 'common';
import { ROAD_HIT_WIDTH } from '../constants';
import { usePieceHidden } from './board/buildFx';
import { C } from '../theme';

interface BoardEdgeProps extends BoardEdgeType {
  onClick: (edgeId: string) => void;
  ownerColor?: string;
};

const BoardEdgeInner: React.FC<BoardEdgeProps> = ({
  id,
  start,
  end,
  hasRoad,
  isSelected,
  isSelectable,
  onClick,
  isWall,
}) => {
  // Hover is local: the edge is the smallest owner that can show it, so
  // hovering one road re-renders just this component.
  const [isHovered, setIsHovered] = React.useState(false);
  const handleClick = () => {
    if (isSelectable) {
      onClick(id);
    }
  };

  const handleMouseEnter = () => {
    if (isSelectable) {
      setIsHovered(true);
    }
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
  };

  // Hidden while a build animation stands in for the road (buildFx) — except
  // a wall pop: the road stays drawn under the standing wall.
  const pieceHidden = usePieceHidden(id);
  const roadDrawn = hasRoad && (!pieceHidden || isWall);
  const getStrokeColor = () => {
    if (isHovered) return C['board.hover'];
    if (!isSelectable) return C['board.ghost'];
    return C['board.line'];
  };

  const getStrokeWidth = () => {
    if (roadDrawn) return isWall ? 10 : 8;
    return 4;
  };

  /*
   * Calculate a perpendicular unit vector to the road.
   *
   * Road direction:
   *   dx = end.x - start.x
   *   dy = end.y - start.y
   *
   * Perpendicular:
   *   (-dy, dx)
   */
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.sqrt(dx * dx + dy * dy);

  const nx = length > 0 ? -dy / length : 0;
  const ny = length > 0 ? dx / length : 0;

  // Distance from the center of the road.
  const roadWidth = getStrokeWidth();

  // Put the dots just outside the road.
  const offset = roadWidth / 2 + 3;

  const offsetX = nx * offset;
  const offsetY = ny * offset;

  return (
    <g
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      style={{
        cursor: isSelectable ? 'pointer' : 'default',
      }}
    >
      {/* Wide transparent hit-line: lets selection/hover target the road
       * well beyond its thin visible stroke. */}
      <line
        x1={start.x}
        y1={start.y}
        x2={end.x}
        y2={end.y}
        stroke="transparent"
        strokeWidth={ROAD_HIT_WIDTH}
        strokeLinecap="round"
      />
      {/* The road sprite itself is drawn by EdgeLayer (outlined as one
          group); without a road, this stroke marks the empty edge. */}
      {!roadDrawn && (
        <line
          x1={start.x}
          y1={start.y}
          x2={end.x}
          y2={end.y}
          stroke={getStrokeColor()}
          strokeWidth={getStrokeWidth()}
          strokeLinecap="round"
          opacity={isSelectable ? 1 : 0.5}
        />
      )}
      {/* Red dotted selection outline: one dashed line on each side of the
          road, the two blinks running in opposite directions. */}
      {isSelected && [1, -1].map((side) => (
        <line
          key={side}
          x1={start.x + side * offsetX}
          y1={start.y + side * offsetY}
          x2={end.x + side * offsetX}
          y2={end.y + side * offsetY}
          stroke={C['board.danger']}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="2 6"
          className={side > 0 ? 'blink-road' : 'blink-road-reverse'}
          pointerEvents="none"
        />
      ))}
    </g>
  );
};
export const BoardEdge = React.memo(BoardEdgeInner);