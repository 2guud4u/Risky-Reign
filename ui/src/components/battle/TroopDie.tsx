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
