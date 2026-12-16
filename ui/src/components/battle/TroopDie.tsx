import React from 'react';
import { PIPS } from '../../dice3d/pips';
import { dieLook } from '../../dice3d/DiceTray';
import { TroopSlot } from '../../types/battleModal';
import { TROOP_DIE_OFFSET, TROOP_DIE_SIZE } from './constants';
import { C } from '../../theme';

/** Where a troop's die rests: beside it, on the side away from the clash line. */
export const troopDieCenter = (slot: TroopSlot, centerX: number) => ({
  x: slot.x + (slot.x < centerX ? -1 : 1) * TROOP_DIE_OFFSET,
  y: slot.y,
});

/**
 * Screen position of a troop's die spot, read from the rendered battle layer
 * at call time (the 3D die aims its landing there). Null while not drawn.
 */
export const troopDieSpot = (soldierId: string) => (): { x: number; y: number } | null => {
  const r = document.querySelector(`[data-die-spot="${CSS.escape(soldierId)}"]`)?.getBoundingClientRect();
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
};

/** Invisible marker of a troop's die spot, so the 3D die can find it on screen. */
export const TroopDieSpot: React.FC<{ soldierId: string; x: number; y: number }> = ({ soldierId, x, y }) => (
  <rect
    data-die-spot={soldierId}
    x={x - TROOP_DIE_SIZE / 2}
    y={y - TROOP_DIE_SIZE / 2}
    width={TROOP_DIE_SIZE}
    height={TROOP_DIE_SIZE}
    fill="none"
    pointerEvents="none"
  />
);

/** A troop's rolled die, lying beside it in its owner's color. */
export const TroopDie: React.FC<{ x: number; y: number; value: number; color: string }> = ({ x, y, value, color }) => {
  const look = dieLook(color);
  const left = x - TROOP_DIE_SIZE / 2;
  const top = y - TROOP_DIE_SIZE / 2;
  return (
    <g pointerEvents="none">
      <rect
        x={left}
        y={top}
        width={TROOP_DIE_SIZE}
        height={TROOP_DIE_SIZE}
        rx={TROOP_DIE_SIZE * 0.2}
        fill={look.body}
        stroke={C['board.markerEdge']}
        strokeWidth={1.5}
      />
      {(PIPS[value] ?? []).map(([px, py], i) => (
        <circle key={i} cx={left + px * TROOP_DIE_SIZE} cy={top + py * TROOP_DIE_SIZE} r={TROOP_DIE_SIZE * 0.09} fill={look.pip} />
      ))}
    </g>
  );
};
