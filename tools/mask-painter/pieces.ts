/**
 * Pieces the mask painter can edit. Paths are repo-relative. The source is
 * never modified; the two layers are the re-editable paint (crop resolution,
 * alpha = strength); outArt/outMask are the files the game's tint bake
 * (ui/src/utils/tintedArt.ts) loads.
 */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PieceConfig {
  label: string;
  /** Unprocessed art (opaque, on its paper background). */
  source: string;
  /** Region of `source` this piece uses (whole image when omitted), so one
   *  sheet can hold several pieces. Layers are stored at this size. */
  crop?: CropRect;
  /** Painted tint region, alpha = mask strength. */
  maskLayer: string;
  /** Painted keep/remove cutout, alpha = keep. */
  silhouetteLayer: string;
  /** Color retouch layer composited over the source at bake (RGBA). */
  paintLayer: string;
  outArt: string;
  outMask: string;
  /** Output long side in px (never upscaled). */
  longSide: number;
  /** Extra shrink applied to the crop after the longSide fit, for pieces
   *  whose source figure is drawn bigger than its kin (e.g. injured soldier
   *  vs soldier). Content stays bottom-aligned inside the same box. */
  figureScale?: number;
}

function wallPiece(id: string, label: string): PieceConfig {
  return {
    label,
    source: `art-src/${id}.png`,
    maskLayer: `art-src/${id}.mask.png`,
    silhouetteLayer: `art-src/${id}.silhouette.png`,
    paintLayer: `art-src/${id}.paint.png`,
    outArt: `ui/public/art/pieces/${id}.png`,
    outMask: `ui/public/art/pieces/${id}_mask.png`,
    longSide: 640,
  };
}


export const PIECES: Record<string, PieceConfig> = {
  settlement: {
    label: 'Settlement (village)',
    source: 'art-src/settlement.jpg',
    maskLayer: 'art-src/settlement.mask.png',
    silhouetteLayer: 'art-src/settlement.silhouette.png',
    paintLayer: 'art-src/settlement.paint.png',
    outArt: 'ui/public/art/settlement.png',
    outMask: 'ui/public/art/settlement_mask.png',
    longSide: 512,
  },
  wall: wallPiece('wall', 'Wall — vertical road'),
  'wall-rising': wallPiece('wall-rising', 'Wall — rising road'),
  'wall-falling': wallPiece('wall-falling', 'Wall — falling road'),
  ship: {
    label: 'Ship',
    source: 'ui/public/art/pieces/ship.png',
    maskLayer: 'art-src/ship.mask.png',
    silhouetteLayer: 'art-src/ship.silhouette.png',
    paintLayer: 'art-src/ship.paint.png',
    outArt: 'ui/public/art/pieces/ship.png',
    outMask: 'ui/public/art/pieces/ship_mask.png',
    longSide: 512,
  },
  road: {
    label: 'Road (cobble segment)',
    source: 'ui/public/art/road.png',
    maskLayer: 'art-src/road.mask.png',
    silhouetteLayer: 'art-src/road.silhouette.png',
    paintLayer: 'art-src/road.paint.png',
    outArt: 'ui/public/art/road.png',
    outMask: 'ui/public/art/road_mask.png',
    longSide: 1024,
  },
  city: {
    label: 'City',
    source: 'ui/public/art/city.png',
    maskLayer: 'art-src/city.mask.png',
    silhouetteLayer: 'art-src/city.silhouette.png',
    paintLayer: 'art-src/city.paint.png',
    outArt: 'ui/public/art/city.png',
    outMask: 'ui/public/art/city_mask.png',
    longSide: 512,
  },
  // Untinted figures: the game draws these as plain <image>. Empty mask +
  // full silhouette bakes through bakePiece as an identity transform.
  robber: {
    label: 'Robber',
    source: 'ui/public/art/robber.png',
    // The game places robber.png by fixed canvas coordinates
    // (constants/board.ts ROBBER_ART), so export the full canvas, not a crop.
    crop: { x: 0, y: 0, w: 1408, h: 768 },
    maskLayer: 'art-src/robber.mask.png',
    silhouetteLayer: 'art-src/robber.silhouette.png',
    paintLayer: 'art-src/robber.paint.png',
    outArt: 'ui/public/art/robber.png',
    outMask: 'ui/public/art/robber_mask.png',
    longSide: 1408,
  },
  poof: {
    label: 'Battle — poof',
    source: 'ui/public/art/battle/poof.png',
    // Scaled as a whole image in FightStage; keep the full canvas.
    crop: { x: 0, y: 0, w: 256, h: 205 },
    maskLayer: 'art-src/poof.mask.png',
    silhouetteLayer: 'art-src/poof.silhouette.png',
    paintLayer: 'art-src/poof.paint.png',
    outArt: 'ui/public/art/battle/poof.png',
    outMask: 'ui/public/art/battle/poof_mask.png',
    longSide: 256,
  },
  sack: {
    label: 'Battle — sack',
    source: 'ui/public/art/battle/sack.png',
    crop: { x: 0, y: 0, w: 202, h: 256 },
    maskLayer: 'art-src/sack.mask.png',
    silhouetteLayer: 'art-src/sack.silhouette.png',
    paintLayer: 'art-src/sack.paint.png',
    outArt: 'ui/public/art/battle/sack.png',
    outMask: 'ui/public/art/battle/sack_mask.png',
    longSide: 256,
  },
  soldier: {
    label: 'Soldier — standing',
    source: 'art-src/soldier.png',
    maskLayer: 'art-src/soldier.mask.png',
    silhouetteLayer: 'art-src/soldier.silhouette.png',
    paintLayer: 'art-src/soldier.paint.png',
    outArt: 'ui/public/art/soldier.png',
    outMask: 'ui/public/art/soldier_mask.png',
    longSide: 682,
  },
  injured: {
    label: 'Soldier — injured standing',
    source: 'art-src/injured.png',
    maskLayer: 'art-src/injured.mask.png',
    silhouetteLayer: 'art-src/injured.silhouette.png',
    paintLayer: 'art-src/injured.paint.png',
    outArt: 'ui/public/art/injuredSoldier.png',
    outMask: 'ui/public/art/injuredSoldier_mask.png',
    longSide: 682,
    // The source figure is drawn ~14% bigger than the soldier's; shrink it
    // back so injured and healthy troops match in-game.
    figureScale: 0.88,
  },
  cannonStationed: {
    label: 'Cannon — stationed',
    source: 'art-src/cannonStationed.png',
    maskLayer: 'art-src/cannonStationed.mask.png',
    silhouetteLayer: 'art-src/cannonStationed.silhouette.png',
    paintLayer: 'art-src/cannonStationed.paint.png',
    outArt: 'ui/public/art/pieces/cannon_stationed.png',
    outMask: 'ui/public/art/pieces/cannon_stationed_mask.png',
    longSide: 512,
  },
  cannonUnstationed: {
    label: 'Cannon — unstationed',
    source: 'art-src/cannonUnstationed.png',
    maskLayer: 'art-src/cannonUnstationed.mask.png',
    silhouetteLayer: 'art-src/cannonUnstationed.silhouette.png',
    paintLayer: 'art-src/cannonUnstationed.paint.png',
    outArt: 'ui/public/art/pieces/cannon_unstationed.png',
    outMask: 'ui/public/art/pieces/cannon_unstationed_mask.png',
    longSide: 512,
  },
  slash: {
    label: 'Battle — slash',
    source: 'art-src/slash.png',
    maskLayer: 'art-src/slash.mask.png',
    silhouetteLayer: 'art-src/slash.silhouette.png',
    paintLayer: 'art-src/slash.paint.png',
    outArt: 'ui/public/art/battle/slash.png',
    outMask: 'ui/public/art/battle/slash_mask.png',
    longSide: 816,
  },
  stabbed: {
    label: 'Battle — stabbed death',
    source: 'art-src/stabbed.png',
    maskLayer: 'art-src/stabbed.mask.png',
    silhouetteLayer: 'art-src/stabbed.silhouette.png',
    paintLayer: 'art-src/stabbed.paint.png',
    outArt: 'ui/public/art/battle/stabbed.png',
    outMask: 'ui/public/art/battle/stabbed_mask.png',
    longSide: 623,
  },
  stunned: {
    label: 'Battle — stunned',
    source: 'art-src/stunned.png',
    maskLayer: 'art-src/stunned.mask.png',
    silhouetteLayer: 'art-src/stunned.silhouette.png',
    paintLayer: 'art-src/stunned.paint.png',
    outArt: 'ui/public/art/battle/stunned.png',
    outMask: 'ui/public/art/battle/stunned_mask.png',
    longSide: 678,
  },
  thrust: {
    label: 'Battle — spear thrust',
    source: 'art-src/thrust.png',
    maskLayer: 'art-src/thrust.mask.png',
    silhouetteLayer: 'art-src/thrust.silhouette.png',
    paintLayer: 'art-src/thrust.paint.png',
    outArt: 'ui/public/art/battle/thrust.png',
    outMask: 'ui/public/art/battle/thrust_mask.png',
    longSide: 843,
  },
  injuredStabbed: {
    label: 'Battle — injured death',
    source: 'art-src/injuredStabbed.png',
    maskLayer: 'art-src/injuredStabbed.mask.png',
    silhouetteLayer: 'art-src/injuredStabbed.silhouette.png',
    paintLayer: 'art-src/injuredStabbed.paint.png',
    outArt: 'ui/public/art/battle/injuredStabbed.png',
    outMask: 'ui/public/art/battle/injuredStabbed_mask.png',
    longSide: 640,
  },
  cannonFire: {
    label: 'Battle — cannon firing',
    source: 'art-src/cannonFire.png',
    maskLayer: 'art-src/cannonFire.mask.png',
    silhouetteLayer: 'art-src/cannonFire.silhouette.png',
    paintLayer: 'art-src/cannonFire.paint.png',
    outArt: 'ui/public/art/battle/cannonFire.png',
    outMask: 'ui/public/art/battle/cannonFire_mask.png',
    longSide: 638,
  },
  cannonWreck: {
    label: 'Battle — cannon wreck',
    source: 'art-src/cannonWreck.png',
    maskLayer: 'art-src/cannonWreck.mask.png',
    silhouetteLayer: 'art-src/cannonWreck.silhouette.png',
    paintLayer: 'art-src/cannonWreck.paint.png',
    outArt: 'ui/public/art/battle/cannonWreck.png',
    outMask: 'ui/public/art/battle/cannonWreck_mask.png',
    longSide: 486,
  },
};
