import React from 'react';
import { BoardHex } from 'common';
import Hexagon from '../Hexagon';
import { PROJ_SIZE } from '../../constants';

/**
 * Hex tiles layer: terrain, number tokens and the robber — clickable while a
 * robber move is pending, lit up when their token matches the roll. Memoized so
 * pan/zoom, hover elsewhere, and drag ghost updates don't re-render every tile.
 */
export const HexLayer = React.memo(function HexLayer({
  hexes,
  robberTargetIds,
  rollTotal,
  onRobberPointerDown,
  onRobberClick,
  onHexClick,
  onRobberHover,
}: {
  hexes: BoardHex[];
  /** The hex ids the robber may currently be moved to (adjacent non-desert
      after a win; any non-desert empty hex for a pending placement). */
  robberTargetIds: ReadonlySet<string> | null;
  /** Current roll total (both dice), or null before both dice are rolled. */
  rollTotal: number | null;
  onRobberPointerDown: (e: React.PointerEvent) => void;
  /** Clicking the robber opens its action bubbles (attack / move). */
  onRobberClick: () => void;
  /** Clicking a highlighted hex while a robber move is pending places it. */
  onHexClick: (hexId: string) => void;
  onRobberHover: (hexId: string, hovering: boolean) => void;
}) {
  const robberDraggable = robberTargetIds !== null;
  return (
    <>
      {hexes.map((hex) => {
        const isRobberTarget = robberTargetIds?.has(hex.id) ?? false;
        const litUp =
          rollTotal !== null &&
          hex.rollNumber === rollTotal &&
          hex.terrain !== 'Desert' &&
          hex.terrain !== 'Water';
        return (
          <Hexagon
            key={hex.id}
            hex={hex}
            size={PROJ_SIZE}
            highlight={isRobberTarget}
            onClick={isRobberTarget ? onHexClick : undefined}
            onRobberPointerDown={robberDraggable ? onRobberPointerDown : undefined}
            onRobberClick={onRobberClick}
            robberDraggable={robberDraggable}
            litUp={litUp}
            onRobberHover={onRobberHover}
          />
        );
      })}
    </>
  );
});
