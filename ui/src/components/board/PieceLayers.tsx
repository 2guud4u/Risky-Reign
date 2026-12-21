import React from 'react';
import { BoardEdge } from '../BoardEdge';
import { BoardVertex } from '../BoardVertex';
import { BOARD_VERTEX_SIZE } from '../../constants';
import { BoardEdgeRender, BoardVertexRender } from '../../types/board';
import { PIECE_OUTLINE_R } from './PieceOutline';
import { StructureLayer } from './StructureLayer';
import { usePieceHidden } from './buildFx';
import { TintedSprite } from '../TintedSprite';
import { ROAD_ART, ROAD_SPRITE_W, ROAD_SPRITE_H } from '../../utils/tintedArt';
import { roadTransform } from '../../utils/boardPresentation';
import { C } from '../../theme';

/**
 * Owner-tinted cobblestone road laid along its edge (no interactions; those
 * live on BoardEdge). Walled roads show it too — the wall sprite
 * (StructureLayer) stands on top of it. `outlineOnly` draws just the dark
 * border silhouette that goes under every road.
 */
const RoadSprite: React.FC<{ edge: BoardEdgeRender; outlineOnly?: boolean }> = ({ edge, outlineOnly }) => {
  // Hidden while a build animation stands in for the road (buildFx) — except
  // a wall pop: the wall stands ON the road, so the cobblestones stay put.
  const hidden = usePieceHidden(edge.id);
  const { start, end, hasRoad, ownerColor, isSelectable, isWall } = edge;
  if (!hasRoad || (hidden && !isWall)) return null;
  // The sprite is drawn in its own pixel units and scaled onto the edge.
  const scale = (Math.hypot(end.x - start.x, end.y - start.y) + 10) / ROAD_SPRITE_W;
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
        outline={outlineOnly ? PIECE_OUTLINE_R / scale : undefined}
        outlineOnly={outlineOnly}
        pointerEvents="none"
      />
    </g>
  );
};

/** Edges layer: road sprites outlined together, interactions unoutlined. */
export const EdgeLayer = React.memo(function EdgeLayer({
  edges,
  onClick,
}: {
  edges: BoardEdgeRender[];
  onClick: (edgeId: string) => void;
}) {
  return (
    <>
      {/* Pass 1: every road's border silhouette first, then the roads, so
          overlapping borders merge into one clean outline at junctions. */}
      {edges.map((edge) => (
        <RoadSprite key={`o-${edge.id}`} edge={edge} outlineOnly />
      ))}
      {edges.map((edge) => (
        <RoadSprite key={`r-${edge.id}`} edge={edge} />
      ))}
      {/* Pass 2: interactive elements (hit-lines, fallback strokes, selection)
          without the outline filter. */}
      {edges.map((edge) => (
        <BoardEdge key={edge.id} {...edge} onClick={onClick} />
      ))}
    </>
  );
});

/**
 * Vertices layer and the structures standing on it (walls, settlements,
 * cities) in one component. They are separate SVG passes — the dots draw
 * under the town art — but a hover on one must highlight the other's dot: a
 * town in a different pass still lights up its vertex. The hover id lives
 * here; the vertex pass re-renders with the new `isHovered`, and the
 * structures' arrays are unchanged, so StructureLayer skips it.
 */
export function VertexAndStructureLayer({
  vertices,
  edges,
  onClick,
}: {
  vertices: BoardVertexRender[];
  edges: BoardEdgeRender[];
  onClick: (vertexId: string) => void;
}) {
  const [hoveredVertexId, setHoveredVertexId] = React.useState<string | null>(null);
  return (
    <>
      {vertices.map((vertex) => (
        <BoardVertex
          key={vertex.id}
          {...vertex}
          isHovered={vertex.id === hoveredVertexId}
          onClick={onClick}
          onHover={setHoveredVertexId}
          size={BOARD_VERTEX_SIZE}
        />
      ))}
      <StructureLayer
        vertices={vertices}
        edges={edges}
        onVertexClick={onClick}
        onVertexHover={setHoveredVertexId}
      />
    </>
  );
}
