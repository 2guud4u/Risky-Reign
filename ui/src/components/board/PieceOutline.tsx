import React, { createContext, useContext, useId } from 'react';
import { C } from '../../theme';

/**
 * Board-piece outline. Tinted pieces (walls, towns, roads, ships) bake the
 * dark border into their image (`TintedSprite outline`), `PIECE_OUTLINE_R`
 * thick. The one untinted piece, the robber, still uses the shared SVG
 * filter — a dilated silhouette flood-filled in the same color — which
 * `PieceOutlineProvider` registers once per board svg.
 */
export const PIECE_OUTLINE_R = 2;

const PieceOutlineContext = createContext<string>('');

export function PieceOutlineProvider({ children }: { children: React.ReactNode }) {
  const outlineId = useId();
  const url = `url(#${outlineId})`;
  return (
    <>
      <defs>
        <filter id={outlineId} x="-20%" y="-20%" width="140%" height="140%">
          <feMorphology in="SourceAlpha" operator="dilate" radius="2" result="silhouette" />
          <feFlood floodColor={C['board.markerEdge']} />
          <feComposite in2="silhouette" operator="in" />
          <feMerge>
            <feMergeNode />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <PieceOutlineContext.Provider value={url}>{children}</PieceOutlineContext.Provider>
    </>
  );
}

/** The `url(#…)` reference of the enclosing board's shared outline filter. */
export function usePieceOutline(): string {
  return useContext(PieceOutlineContext);
}
