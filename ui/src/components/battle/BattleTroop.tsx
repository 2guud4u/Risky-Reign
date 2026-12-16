import React from 'react';
import { TroopSlot } from '../../types/battleModal';
import { FALLBACK_OWNER_COLOR } from '../../utils/battleModal';
import { TROOP_ART, TROOP_R, ROBBER_ART } from '../../constants';
import { TintedSprite } from '../TintedSprite';
import { TROOP_SPRITES } from '../../utils/tintedArt';
import { troopArtKind } from '../../utils/garrisonFormation';
import {
  DEAD_TROOP_OPACITY,
  SOLDIER_ICON_HEIGHT,
  SOLDIER_ICON_LIFT,
  TROOP_LABEL_OUTLINE,
  TROOP_LABEL_OUTLINE_WIDTH,
  TROOP_LABEL_SIZE,
} from './constants';
import { TroopDie, TroopDieSpot, troopDieCenter } from './TroopDie';
import { C } from '../../theme';

interface BattleTroopProps {
  slot: TroopSlot;
  /** The clash-line center x — troops left of it face the other way. */
  centerX: number;
  /** True while this troop is mine to roll (clickable). */
  mine: boolean;
  /** True while this troop's roll is in flight (its die is still in the air). */
  rolling: boolean;
  colors: Record<string, string>;
  onRoll: (soldierId: string) => void;
}

/** One troop, its rolled die lying beside it; clickable if it is mine to roll. */
export const BattleTroop: React.FC<BattleTroopProps> = ({
  slot,
  centerX,
  mine,
  rolling,
  colors,
  onRoll,
}) => {
  const { x, y, s } = slot;
  // During 'betweenRounds' the fight replay already showed the results, so
  // casualties display in place: dead troops keep their × at the fight spot,
  // injured troops their injured pose (both move to reserves on continue).
  const dead = s.dead;
  const injured = s.injured;
  const opacity = dead ? DEAD_TROOP_OPACITY : 1;
  const isRobber = s.soldier.owner === 'Robber';
  const color = colors[s.soldier.owner] ?? FALLBACK_OWNER_COLOR;
  const die = troopDieCenter(slot, centerX);
  // Both troops share one figure box, centered on (x, y): the soldier art's
  // drawn figure. The robber is scaled so its figure matches that height.
  const figH = TROOP_R * SOLDIER_ICON_HEIGHT;
  const figTop = y - TROOP_R * SOLDIER_ICON_LIFT;
  const feetY = figTop + figH;
  // Every troop sprite keeps the board's people-matched size ratio, scaled so
  // a healthy soldier fills the figure height; injured and cannon troops
  // stand on the same feet line.
  const art = troopArtKind({ ...s.soldier, injured });
  const artScale = figH / TROOP_ART.soldier.h;
  const artW = TROOP_ART[art].w * artScale;
  const artH = TROOP_ART[art].h * artScale;
  const figW = isRobber ? (figH * ROBBER_ART.w) / ROBBER_ART.h : artW;
  const boxTop = isRobber ? figTop : feetY - artH;
  const boxH = isRobber ? figH : artH;
  // The robber image is the whole canvas; place it so its figure lands in the box.
  const robberScale = figH / ROBBER_ART.h;
  return (
    <g
      opacity={opacity}
      style={{ cursor: mine ? 'pointer' : undefined }}
      onClick={mine ? () => onRoll(s.soldier.id) : undefined}
    >
      {/* Click target: the figure itself (plus a little margin), so a click
          anywhere on the troop rolls — not just its label or art strokes. */}
      {mine && (
        <rect
          x={x - figW / 2 - 4}
          y={boxTop - 4}
          width={figW + 8}
          height={boxH + 8}
          rx={6}
          fill="transparent"
          pointerEvents="all"
        />
      )}
      {isRobber ? (
        /* Robber icon (the full character art, untinted). */
        <image
          href="/art/robber.png"
          x={x - figW / 2 - ROBBER_ART.x * robberScale}
          y={figTop - ROBBER_ART.y * robberScale}
          width={ROBBER_ART.canvasW * robberScale}
          height={ROBBER_ART.canvasH * robberScale}
          pointerEvents="none"
        />
      ) : (
        /* Troop art (armor tinted to the owner's color), at the same
           people-matched ratio as the board: injured, cannon and soldier
           sprites stand on one ground line. */
        <TintedSprite
          art={TROOP_SPRITES[art]}
          color={color}
          x={x - artW / 2}
          y={feetY - artH}
          width={artW}
          height={artH}
          transform={x < centerX ? `translate(${2 * x}, 0) scale(-1, 1)` : undefined}
        />
      )}
      {dead && (
        <text
          x={x}
          y={y}
          textAnchor="middle"
          dominantBaseline="central"
          fill={C['white']}
          // Dark outline painted under the fill: legible on light or dark art.
          stroke={TROOP_LABEL_OUTLINE}
          strokeWidth={TROOP_LABEL_OUTLINE_WIDTH}
          strokeLinejoin="round"
          paintOrder="stroke"
          fontSize={TROOP_LABEL_SIZE}
          fontWeight="bold"
          // The click target above takes the clicks.
          pointerEvents="none"
        >
          ×
        </text>
      )}
      {/* Where this troop's die lands, and the die once it has. */}
      <TroopDieSpot soldierId={s.soldier.id} x={die.x} y={die.y} />
      {!rolling && s.rollNum !== null && <TroopDie x={die.x} y={die.y} value={s.rollNum} color={color} />}
    </g>
  );
};
