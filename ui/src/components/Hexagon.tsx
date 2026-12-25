import React from 'react';
import { BoardHex } from 'common';
import { hexPointsAt } from '../utils/hex';
import TerrainBackground from './TerrainBackground';
import RollNumber from './RollNumber';
import { LIT_HEX_GOLD } from '../constants';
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
        <RollNumber x={x} y={y} value={hex.rollNumber} fontSize={size / 3} litUp={litUp} />
      )}
    </g>
  );
};

export default React.memo(Hexagon);
