import React from 'react';
import { PixelCoord, SoldierBattleState } from 'common';
import { TroopSlot } from '../../types/battleModal';
import { TROOP_ART, TROOP_R } from '../../constants';
import { troopArtKind } from '../../utils/garrisonFormation';
import { BattleTroop } from './BattleTroop';
import { TroopDie, troopDieCenter } from './TroopDie';
import { FALLBACK_OWNER_COLOR } from '../../utils/battleModal';
import { ROLL_FINGER_GAP, ROLL_FINGER_SIZE, SOLDIER_ICON_HEIGHT } from './constants';
import { C } from '../../theme';

interface BattleArmiesProps {
  /** The battle vertex's mini-map position. */
  center: PixelCoord;
  attackerSlots: TroopSlot[];
  defenderSlots: TroopSlot[];
  /** Pixel height of the dashed center clash line; 0 draws none. */
  troopSpread: number;
  canRoll: (s: SoldierBattleState) => boolean;
  /** The troop whose roll is in flight (clicked, awaiting the result). */
  rollingSoldierId: string | null;
  colors: Record<string, string>;
  onRoll: (soldierId: string) => void;
  /** Troops mid-replay in the map fight layer — hidden here so they don't double-draw. */
  hiddenIds?: ReadonlySet<string>;
  /** Dice still in the air: show every rolled troop as pending, not its value. */
  rollsHidden?: boolean;
  /** Troops whose die is in the air: pending, not their value. */
  rollsHiddenIds?: ReadonlySet<string>;
}

/**
 * The fighting view drawn over the battle mini-map: the dashed center clash
 * line plus the attacker's army (left) and the defender's army (right). A
 * single bobbing finger points at the next troop the viewer must click to
 * roll, from its outer side, hopping to the next one as each roll lands.
 */
export const BattleArmies: React.FC<BattleArmiesProps> = ({
  center,
  attackerSlots,
  defenderSlots,
  troopSpread,
  canRoll,
  rollingSoldierId,
  colors,
  onRoll,
  hiddenIds,
  rollsHidden = false,
  rollsHiddenIds,
}) => {
  const atkVisible = hiddenIds ? attackerSlots.filter((s) => !hiddenIds.has(s.s.soldier.id)) : attackerSlots;
  const defVisible = hiddenIds ? defenderSlots.filter((s) => !hiddenIds.has(s.s.soldier.id)) : defenderSlots;
  // canRoll covers dead/rolled troops and turn ownership; skip the in-flight one.
  const next = [...atkVisible, ...defVisible].find(
    (slot) => canRoll(slot.s) && slot.s.soldier.id !== rollingSoldierId
  );
  // Attackers stand left of the clash line, so their open side is the left.
  const fromLeft = !!next && next.x < center.x;
  // Half the next troop's drawn art width (same people-matched sizing as BattleTroop).
  const halfFigW = next
    ? (TROOP_ART[troopArtKind(next.s.soldier)].w * (TROOP_R * SOLDIER_ICON_HEIGHT)) / TROOP_ART.soldier.h / 2
    : 0;
  const pending = (s: SoldierBattleState) =>
    s.soldier.id === rollingSoldierId || !!rollsHiddenIds?.has(s.soldier.id) || (rollsHidden && s.rollNum !== null);
  return (
    <>
      {/* Center clash line. */}
      {troopSpread > 0 && (
        <line
          x1={center.x}
          y1={center.y - troopSpread / 2}
          x2={center.x}
          y2={center.y + troopSpread / 2}
          stroke={C['fight.line']}
          strokeWidth={2}
          strokeDasharray="6 5"
          opacity={0.6}
        />
      )}
      {/* Attacker's army (left) and defender's army (right). */}
      {atkVisible.map((slot, i) => (
        <BattleTroop
          key={`a-${i}`}
          slot={slot}
          centerX={center.x}
          mine={canRoll(slot.s)}
          rolling={pending(slot.s)}
          colors={colors}
          onRoll={onRoll}
        />
      ))}
      {defVisible.map((slot, i) => (
        <BattleTroop
          key={`d-${i}`}
          slot={slot}
          centerX={center.x}
          mine={canRoll(slot.s)}
          rolling={pending(slot.s)}
          colors={colors}
          onRoll={onRoll}
        />
      ))}
      {/* Troops away in the fight replay keep their dice on the ground. */}
      {hiddenIds &&
        [...attackerSlots, ...defenderSlots].map((slot) => {
          const { soldier, rollNum } = slot.s;
          if (!hiddenIds.has(soldier.id) || rollNum === null || pending(slot.s)) return null;
          const at = troopDieCenter(slot, center.x);
          return <TroopDie key={soldier.id} x={at.x} y={at.y} value={rollNum} color={colors[soldier.owner] ?? FALLBACK_OWNER_COLOR} />;
        })}
      {/* "Click here to roll": drawn last so it sits over every troop. Keyed
          by soldier so the bob restarts on each hop; ignores the mouse so the
          click still lands on the troop beside it. */}
      {next && (
        <text
          key={next.s.soldier.id}
          x={next.x + (fromLeft ? -1 : 1) * (halfFigW + ROLL_FINGER_GAP)}
          y={next.y}
          textAnchor={fromLeft ? 'end' : 'start'}
          dominantBaseline="central"
          fontSize={ROLL_FINGER_SIZE}
          pointerEvents="none"
          className={`pointer-finger-side select-none ${fromLeft ? '' : 'pointer-finger-side-left'}`}
          // An outline instead of a drop shadow: a filter on a looping
          // element is re-run every frame.
          fill={C['white']}
          stroke={C['fight.outline']}
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {fromLeft ? '▶' : '◀'}
        </text>
      )}
    </>
  );
};
