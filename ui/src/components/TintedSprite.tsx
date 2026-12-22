import React from 'react';
import { TintArt, useBakedArt, useTintedArt } from '../utils/tintedArt';
import { C } from '../theme';

/**
 * A player-colored raster piece inside an SVG: one <image> of the art
 * pre-baked with `color` (see utils/tintedArt). Fitted into its box like the
 * old `<use>` of a symbol (aspect kept, centered). Draws nothing until the
 * bake for a new color settles, normally within the first frame.
 */
export const TintedSprite: React.FC<{
  art: TintArt;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  transform?: string;
  /** Dark border around the piece, this thick in the box's own units. It is
   *  baked into the image: an SVG filter would re-run on every repaint. */
  outline?: number;
  /** Draw only the outline's filled silhouette (roads lay theirs down first,
   *  so borders merge at junctions instead of crossing the neighbor). */
  outlineOnly?: boolean;
  /** Decorative sprites that must not catch clicks pass 'none'. */
  pointerEvents?: 'visiblePainted' | 'none';
}> = ({ art, color, x, y, width, height, transform, outline, outlineOnly, pointerEvents = 'visiblePainted' }) => {
  const baked = useBakedArt(
    art,
    color,
    outline ? { radius: outline, width, height, color: C['board.markerEdge'], silhouette: outlineOnly } : undefined
  );
  if (!baked) return null;
  // The outline padded the image: grow the box by the same share so the art
  // itself stays exactly where the caller put it.
  const padX = width * baked.padX;
  const padY = height * baked.padY;
  return (
    <image
      href={baked.url}
      x={x - padX}
      y={y - padY}
      width={width + 2 * padX}
      height={height + 2 * padY}
      transform={transform}
      pointerEvents={pointerEvents}
      // Never let the browser's native image-drag ghost start: it swallows
      // pointer events and breaks custom drag.
      // `draggable` isn't a typed SVG prop; the attr + -webkit-user-drag both apply.
      {...({ draggable: false } as object)}
      style={{ WebkitUserDrag: 'none' } as React.CSSProperties}
    />
  );
};

/** The same baked art as an HTML <img> (modals, lobby previews). */
export const TintedImg: React.FC<{
  art: TintArt;
  color: string;
  width: number;
  height: number;
  className?: string;
}> = ({ art, color, width, height, className }) => {
  const src = useTintedArt(art, color);
  // Keep the box while the bake settles so the layout doesn't jump.
  if (!src)
    return <span className={className} style={{ display: 'inline-block', width, height }} aria-hidden />;
  return (
    <img
      src={src}
      width={width}
      height={height}
      alt=""
      aria-hidden
      className={className}
      style={{ objectFit: 'contain', WebkitUserDrag: 'none' } as React.CSSProperties}
      draggable={false}
    />
  );
};
