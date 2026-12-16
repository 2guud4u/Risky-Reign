import React from 'react';
import { PixelCoord } from 'common';
import { BOARD_VERTEX_SIZE, PROJ_SIZE } from '../../constants';
import { GAME_ICONS } from '../ui/GameIcon';
import { C } from '../../theme';

/** Finger glyph size, as a fraction of the hex size (board units, so it
 *  scales with zoom like every other piece). */
const FINGER_SIZE_FRACTION = 0.55;
/** Target ring radius, in multiples of the vertex dot. */
const RING_SCALE = 2.6;

/** Down-pointing hand — the lucide Pointer glyph rotated 180° (it points up). */
const PointerIcon = GAME_ICONS.pointer;

/**
 * Giant bobbing 👇 drawn on the board, its fingertip just above `at`, with an
 * optional caption above it. The finger itself ignores the mouse so presses
 * still reach whatever is underneath. With `onTargetClick`, a pulsing ring is
 * drawn on `at` too — a big, unambiguous click target (the setup coach).
 * Used for the pending robber move and the setup coach.
 */
export const PointerFinger: React.FC<{ at: PixelCoord; label?: string; onTargetClick?: () => void }> = ({
  at,
  label,
  onTargetClick,
}) => {
  const size = PROJ_SIZE * FINGER_SIZE_FRACTION;
  const ringR = BOARD_VERTEX_SIZE * RING_SCALE;
  // The fingertip rests on top of the ring when there is one.
  const tipY = at.y - (onTargetClick ? ringR : 0);
  return (
    <>
      {onTargetClick && (
        <g
          role="button"
          aria-label={label ?? 'Click here'}
          style={{ cursor: 'pointer' }}
          onClick={(e) => {
            e.stopPropagation();
            onTargetClick();
          }}
        >
          <circle cx={at.x} cy={at.y} r={ringR} fill={C['board.pointer']} fillOpacity={0.3} stroke={C['white']} strokeWidth={5} />
          <circle cx={at.x} cy={at.y} r={ringR} fill="none" stroke={C['board.pointerRing']} strokeWidth={3} />
          <circle cx={at.x} cy={at.y} r={ringR * 1.35} fill="none" stroke={C['board.pointer']} strokeWidth={3} className="blink-circle" />
        </g>
      )}
      <g pointerEvents="none" className="select-none">
        {/* The bob animation lives on an inner group: a CSS `transform`
            animation overrides the positioning `transform` attribute on the
            same element, which would detach the finger from `at` (it would
            render at the board origin instead of on the robber). */}
        <g transform={`translate(${at.x} ${tipY - size / 2}) scale(1 -1)`}>
          <g className="pointer-finger">
            {/* A dark offset copy stands in for a drop shadow: a filter on a
                looping element is re-run every frame. */}
            <PointerIcon x={-size / 2} y={-size / 2 - 3} width={size} height={size} color="rgba(0,0,0,0.45)" />
            <PointerIcon x={-size / 2} y={-size / 2} width={size} height={size} color={C['white']} />
          </g>
        </g>
        {label && (
          <text
            x={at.x}
            y={tipY - size * 1.25}
            textAnchor="middle"
            fontSize={size * 0.32}
            fontWeight="bold"
            fill={C['white']}
            stroke={C['panel.dark']}
            strokeWidth={size * 0.06}
            paintOrder="stroke"
          >
            {label}
          </text>
        )}
      </g>
    </>
  );
};
