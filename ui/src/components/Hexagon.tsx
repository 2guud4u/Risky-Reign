import React from 'react';
import { BoardHex } from 'common';
import { hexPointsAt } from '../utils/hex';
import TerrainBackground from './TerrainBackground';
import {
  ROLL_NUMBER_STROKE_W,
  LIT_HEX_GOLD,
} from '../constants';
import { C } from '../theme';

interface HexagonProps {
  hex: BoardHex;
  size: number;
  /** Whether this hex's number matches the current roll (light it up). */
  litUp?: boolean;
}

/**
 * Renders a single hex tile. The center position is pre-computed by the
 * adapter (BoardHex.position), so this component only projects the six
 * corners around that center — no cube-coord math here.
 */
const Hexagon: React.FC<HexagonProps> = ({ hex, size, litUp }) => {
  const { x, y } = hex.position;

  const hexPoints = hexPointsAt(x, y, size);

  return (
    <g>
      {/* Terrain background (artwork, or flat-color fallback). */}
      <TerrainBackground x={x} y={y} size={size} terrain={hex.terrain} points={hexPoints} />
      {/* Hex border. */}
      <polygon points={hexPoints} fill="none" stroke={litUp ? LIT_HEX_GOLD : C['black']} strokeWidth={litUp ? 3 : 2} />

      {hex.rollNumber !== null && (
        <text
          x={x}
          y={y}
          textAnchor="middle"
          dominantBaseline="central"
          fill={litUp ? LIT_HEX_GOLD : C['white']}
          fontSize={size / 3}
          fontWeight="bold"
          paintOrder="stroke"
          stroke={C['black']}
          strokeWidth={ROLL_NUMBER_STROKE_W}
          className="select-none"
          style={litUp ? { filter: `drop-shadow(0 0 5px ${LIT_HEX_GOLD})` } : undefined}
        >
          {hex.rollNumber}
        </text>
      )}
    </g>
  );
};

export default React.memo(Hexagon);
