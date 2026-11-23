import React from 'react';
import { BoardHex } from 'common';
import Hexagon from '../Hexagon';
import { PROJ_SIZE, ROBBER_H_FRACTION, ROBBER_W_FRACTION, ROBBER_Y_OFFSET_FRACTION } from '../../constants';
import { hexPointsAt } from '../../utils/hex';
import { C } from '../../theme';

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
  const robber = hexes.find((hex) => hex.hasRobber);
  return (
    <>
      {hexes.map((hex) => {
        const litUp =
          rollTotal !== null &&
          hex.rollNumber === rollTotal &&
          hex.terrain !== 'Desert' &&
          hex.terrain !== 'Water';
        return (
          <Hexagon key={hex.id} hex={hex} size={PROJ_SIZE} litUp={litUp} />
        );
      })}
      {/* Art has square hit boxes, even where it's transparent. Put the
          exact hex targets and the robber above all terrain artwork. */}
      {robberTargetIds && hexes.map((hex) => robberTargetIds.has(hex.id) && (
        <polygon
          key={hex.id}
          points={hexPointsAt(hex.position.x, hex.position.y, PROJ_SIZE)}
          fill="transparent"
          stroke={C['board.checkSoft']}
          strokeWidth={4}
          strokeDasharray="6,4"
          style={{ cursor: 'pointer' }}
          onClick={() => onHexClick(hex.id)}
        />
      ))}
      {robber && (
        <image
          href="/art/robber.png"
          x={robber.position.x - (PROJ_SIZE * ROBBER_W_FRACTION) / 2}
          y={robber.position.y - PROJ_SIZE * ROBBER_Y_OFFSET_FRACTION}
          width={PROJ_SIZE * ROBBER_W_FRACTION}
          height={PROJ_SIZE * ROBBER_H_FRACTION}
          preserveAspectRatio="xMidYMax meet"
          role="button"
          aria-label="Robber actions"
          tabIndex={0}
          onPointerDown={robberDraggable ? onRobberPointerDown : undefined}
          onClick={onRobberClick}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            onRobberClick();
          }}
          onMouseEnter={() => onRobberHover(robber.id, true)}
          onMouseLeave={() => onRobberHover(robber.id, false)}
          style={{ cursor: robberDraggable ? 'grab' : 'pointer' }}
        />
      )}
    </>
  );
});
