import React, { createContext, useContext, useId } from 'react';
import { C } from '../../theme';

/**
 * Board-piece outline: one shared SVG filter — a dilated silhouette flood-
 * filled in the marker-edge color, merged under the source graphic — that
 * gives tall pieces (walls, towns, roads, ships) the same dark border.
 *
 * `PieceOutlineProvider` registers the `<filter>` def once per board svg and
 * hands the `url(#id)` reference to its subtree; layers apply it by wrapping
 * their sprite in `<g filter={usePieceOutline()}>`.
 */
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
