import React from 'react';
import { BoardEdge } from '../BoardEdge';
import { BoardVertex } from '../BoardVertex';
import { BOARD_VERTEX_SIZE } from '../../constants';
import { BoardEdgeRender, BoardVertexRender } from '../../types/board';
import { usePieceOutline } from './PieceOutline';
import { TintedSprite } from '../TintedSprite';
import { ROAD_ART, ROAD_SPRITE_W, ROAD_SPRITE_H } from '../../utils/tintedArt';
import { C } from '../../theme';

/** Road sprite rendered inside the shared outline filter (no interactions). */
const RoadSprite: React.FC<{ edge: BoardEdgeRender }> = ({ edge }) => {
  const { start, end, hasRoad, ownerColor, isSelectable } = edge;
  if (!hasRoad) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.sqrt(dx * dx + dy * dy);
  return (
    <g opacity={isSelectable ? 1 : 0.5}>
      <TintedSprite
        art={ROAD_ART}
        color={ownerColor ?? C['board.wood']}
        x={-ROAD_SPRITE_W / 2}
        y={-ROAD_SPRITE_H / 2}
        width={ROAD_SPRITE_W}
        height={ROAD_SPRITE_H}
        transform={`translate(${(start.x + end.x) / 2},${(start.y + end.y) / 2}) rotate(${(Math.atan2(dy, dx) * 180) / Math.PI}) scale(${(length + 10) / ROAD_SPRITE_W})`}
        pointerEvents="none"
      />
    </g>
  );
};

/** Edges layer: road sprites outlined together, interactions unoutlined. */
export const EdgeLayer = React.memo(function EdgeLayer({
  edges,
  onClick,
  onHover,
}: {
  edges: BoardEdgeRender[];
  onClick: (edgeId: string) => void;
  onHover: (edgeId: string | null) => void;
}) {
  const outline = usePieceOutline();
  return (
    <>
      {/* Pass 1: all road sprites in one filtered group so overlapping
          silhouettes merge into a single clean outline at junctions. */}
      <g filter={outline}>
        {edges.map((edge) => (
          <RoadSprite key={`r-${edge.id}`} edge={edge} />
        ))}
      </g>
      {/* Pass 2: interactive elements (hit-lines, fallback strokes, selection)
          without the outline filter. */}
      {edges.map((edge) => (
        <BoardEdge key={edge.id} {...edge} onClick={onClick} onHover={onHover} />
      ))}
    </>
  );
});

/** Vertices layer: hit areas, dots and selection rings (town art is in StructureLayer). */
export const VertexLayer = React.memo(function VertexLayer({
  vertices,
  onClick,
  onHover,
}: {
  vertices: BoardVertexRender[];
  onClick: (vertexId: string) => void;
  onHover: (vertexId: string | null) => void;
}) {
  return (
    <>
      {vertices.map((vertex) => (
        <BoardVertex
          key={vertex.id}
          {...vertex}
          size={BOARD_VERTEX_SIZE}
          onClick={onClick}
          onHover={onHover}
        />
      ))}
    </>
  );
});
