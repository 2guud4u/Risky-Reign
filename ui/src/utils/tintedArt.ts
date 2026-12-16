import { useEffect, useState } from 'react';
import { TROOP_ART } from '../constants';

/**
 * Player-colored piece art. Each piece ships as two PNGs: the art with its
 * colorable region turned into a black shading overlay, and a mask that is
 * white where the player's color shows. They are baked together once per
 * (art, color) into a cached image URL, so a piece on screen is one plain
 * <image>/<img> — far cheaper to repaint while panning/zooming than an
 * SVG mask or a re-rasterized vector <use> per piece.
 */
export interface TintArt {
  href: string;
  /** Player-color tint region. Omit for sprites that never tint (robber, effects). */
  maskHref?: string;
}

export const SOLDIER_ART: TintArt = { href: '/art/soldier.png', maskHref: '/art/soldier_mask.png' };
export const INJURED_SOLDIER_ART: TintArt = {
  href: '/art/injuredSoldier.png',
  maskHref: '/art/injuredSoldier_mask.png',
};
export const SHIP_ART: TintArt = { href: '/art/pieces/ship.png', maskHref: '/art/pieces/ship_mask.png' };
/** Unclaimed ship: sail pre-baked white, only the pennant takes the tint. */
export const SHIP_UNCLAIMED_ART: TintArt = { href: '/art/pieces/ship_unclaimed.png', maskHref: '/art/pieces/ship_flag_mask.png' };
export const SETTLEMENT_ART: TintArt = { href: '/art/settlement.png', maskHref: '/art/settlement_mask.png' };
/** One straight cobblestone road segment; the band fills the whole image. */
export const ROAD_ART: TintArt = { href: '/art/road.png', maskHref: '/art/road_mask.png' };
/** road.png source size: the band is top-to-bottom, so w:h scales directly. */
export const ROAD_SPRITE_W = 1024;
export const ROAD_SPRITE_H = 172;
export const CITY_ART: TintArt = { href: '/art/city.png', maskHref: '/art/city_mask.png' };
export const CANNON_STATIONED_ART: TintArt = {
  href: '/art/pieces/cannon_stationed.png',
  maskHref: '/art/pieces/cannon_stationed_mask.png',
};
export const CANNON_UNSTATIONED_ART: TintArt = {
  href: '/art/pieces/cannon_unstationed.png',
  maskHref: '/art/pieces/cannon_unstationed_mask.png',
};

/** Battle-choreography poses (see components/battle/FightStage): one file per
 *  strike, reaction and effect frame, all in `ui/public/art/battle/`. */
export const BATTLE_ART = {
  thrust: { href: '/art/battle/thrust.png', maskHref: '/art/battle/thrust_mask.png' },
  slash: { href: '/art/battle/slash.png', maskHref: '/art/battle/slash_mask.png' },
  stabbed: { href: '/art/battle/stabbed.png', maskHref: '/art/battle/stabbed_mask.png' },
  injuredStabbed: { href: '/art/battle/injuredStabbed.png', maskHref: '/art/battle/injuredStabbed_mask.png' },
  stunned: { href: '/art/battle/stunned.png', maskHref: '/art/battle/stunned_mask.png' },
  cannonFire: { href: '/art/battle/cannonFire.png', maskHref: '/art/battle/cannonFire_mask.png' },
  cannonWreck: { href: '/art/battle/cannonWreck.png', maskHref: '/art/battle/cannonWreck_mask.png' },
  robberStrike: { href: '/art/battle/robberStrike.png' },
  robberStabbed: { href: '/art/battle/robberStabbed.png' },
  poof: { href: '/art/battle/poof.png' },
  sack: { href: '/art/battle/sack.png' },
} satisfies Record<string, TintArt>;

function wallAsset(id: string, width: number, height: number, footX: number, footY: number, boardWidth: number) {
  return {
    art: { href: `/art/pieces/${id}.png`, maskHref: `/art/pieces/${id}_mask.png` },
    width,
    height,
    footX,
    footY,
    boardWidth,
  };
}

/** Independently drawn wall views, anchored at the center of the base. */
export const WALL_VIEWS = {
  vertical: wallAsset('wall', 411, 166, 206, 156, 388 / 11.2),
  rising: wallAsset('wall-rising', 448, 375, 217, 247, (315 / 11.2) * (274 / 278)),
  falling: wallAsset('wall-falling', 452, 357, 230, 239, (314 / 11.2) * (273 / 275)),
};
/** The sprite each troop kind draws with (sizes: `TROOP_ART` in constants). */
export const TROOP_SPRITES: Record<keyof typeof TROOP_ART, TintArt> = {
  soldier: SOLDIER_ART,
  injured: INJURED_SOLDIER_ART,
  cannonStationed: CANNON_STATIONED_ART,
  cannonUnstationed: CANNON_UNSTATIONED_ART,
};

const images = new Map<string, Promise<HTMLImageElement>>();
const baked = new Map<string, Promise<BakedArt>>();
/** Settled bake results, readable synchronously so remounts don't flash. */
const ready = new Map<string, BakedArt>();

/** A baked image. An outline pads the canvas: `padX`/`padY` are that
 *  padding as fractions of the art's own width/height. */
export interface BakedArt {
  url: string;
  padX: number;
  padY: number;
}

/** A dark border baked around the art's silhouette. */
export interface ArtOutline {
  /** Border thickness, in the units of the box the art is fitted into. */
  radius: number;
  width: number;
  height: number;
  color: string;
  /** Bake the border's filled silhouette alone, without the art over it. */
  silhouette?: boolean;
}

/** Offsets the silhouette is stamped at to dilate it (a ring of this many). */
const OUTLINE_STAMPS = 16;

function loadImage(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    const { promise, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
    p = promise;
  }
  return p;
}

async function bake(art: TintArt, color: string, outline?: ArtOutline): Promise<BakedArt> {
  if (!art.maskHref && !outline) return { url: art.href, padX: 0, padY: 0 };
  const [base, mask] = await Promise.all([
    loadImage(art.href),
    art.maskHref ? loadImage(art.maskHref) : null,
  ]);
  const w = base.naturalWidth;
  const h = base.naturalHeight;
  let canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  let ctx = canvas.getContext('2d')!;
  if (mask) {
    // Color the mask's white area, then lay the shaded art over it.
    ctx.drawImage(mask, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(base, 0, 0);
  let pad = 0;
  if (outline) {
    // Dilate the silhouette by stamping it around a ring, flood it with the
    // border color, then lay the art back over the middle.
    const art0 = canvas;
    pad = Math.max(1, Math.round(outline.radius / Math.min(outline.width / w, outline.height / h)));
    canvas = document.createElement('canvas');
    canvas.width = w + 2 * pad;
    canvas.height = h + 2 * pad;
    ctx = canvas.getContext('2d')!;
    ctx.drawImage(art0, pad, pad);
    for (let i = 0; i < OUTLINE_STAMPS; i++) {
      const a = (2 * Math.PI * i) / OUTLINE_STAMPS;
      ctx.drawImage(art0, pad + Math.cos(a) * pad, pad + Math.sin(a) * pad);
    }
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = outline.color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    if (!outline.silhouette) ctx.drawImage(art0, pad, pad);
  }
  const { promise, resolve } = Promise.withResolvers<Blob | null>();
  canvas.toBlob(resolve);
  const blob = await promise;
  if (!blob) throw new Error(`Failed to tint ${art.href}`);
  return { url: URL.createObjectURL(blob), padX: pad / w, padY: pad / h };
}

/**
 * `art` tinted with `color` (and outlined, when asked), or null on the first
 * render while the bake runs (callers draw nothing for that frame). Every
 * caller with the same art, color and outline shares one bake and one URL.
 */
export function useBakedArt(art: TintArt, color: string, outline?: ArtOutline): BakedArt | null {
  const key = outline
    ? `${art.href}|${color}|${outline.color}|${(outline.radius / outline.width).toFixed(4)}|${(outline.radius / outline.height).toFixed(4)}|${outline.silhouette ? 's' : 'o'}`
    : `${art.href}|${color}`;
  const [result, setResult] = useState<BakedArt | null>(() => ready.get(key) ?? null);
  useEffect(() => {
    const cached = ready.get(key);
    if (cached) {
      setResult(cached);
      return;
    }
    setResult(null);
    let p = baked.get(key);
    if (!p) {
      p = bake(art, color, outline).then((b) => {
        ready.set(key, b);
        return b;
      });
      // A failed bake must not stay cached forever.
      p.catch(() => baked.delete(key));
      baked.set(key, p);
    }
    let live = true;
    p.then((b) => live && setResult(b)).catch(() => {});
    return () => {
      live = false;
    };
    // `key` covers art.href, color and the outline; maskHref is fixed per art.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return result;
}

/** URL of `art` tinted with `color`, or null while the bake runs. */
export function useTintedArt(art: TintArt, color: string): string | null {
  return useBakedArt(art, color)?.url ?? null;
}
