import React from 'react';
import { BoardEdge } from '../BoardEdge';
import { BoardVertex } from '../BoardVertex';
import { BOARD_VERTEX_SIZE } from '../../constants';
import { BoardEdgeRender, BoardVertexRender } from '../../types/board';
import { usePieceOutline } from './PieceOutline';
import { usePieceHidden } from './buildFx';
import { TintedSprite } from '../TintedSprite';
import { ROAD_ART, ROAD_SPRITE_W, ROAD_SPRITE_H } from '../../utils/tintedArt';
import { roadTransform } from '../../utils/boardPresentation';
import { C } from '../../theme';

/**
 * Owner-tinted cobblestone road laid along its edge (no interactions; those
 * live on BoardEdge). Walled roads show it too — the wall sprite
 * (StructureLayer) stands on top of it.
 */
const RoadSprite: React.FC<{ edge: BoardEdgeRender }> = ({ edge }) => {
  // Hidden while a build animation stands in for the road (buildFx).
  const hidden = usePieceHidden(edge.id);
  const { start, end, hasRoad, ownerColor, isSelectable } = edge;
  if (!hasRoad || hidden) return null;
  return (
    <g opacity={isSelectable ? 1 : 0.5}>
      <TintedSprite
        art={ROAD_ART}
        color={ownerColor ?? C['board.wood']}
        x={-ROAD_SPRITE_W / 2}
        y={-ROAD_SPRITE_H / 2}
        width={ROAD_SPRITE_W}
        height={ROAD_SPRITE_H}
        transform={roadTransform(start, end, ROAD_SPRITE_W)}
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
