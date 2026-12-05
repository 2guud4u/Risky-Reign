import React from 'react';
import { BoardHex } from 'common';
import RobberBagView from '../../containers/game/RobberBagView';
import {
  PROJ_SIZE,
  ROBBER_BAG_HEIGHT,
  ROBBER_BAG_WIDTH,
  ROBBER_BAG_X_OFFSET,
  ROBBER_BAG_Y_OFFSET,
} from '../../constants';
import { robberSpriteBox } from '../../utils/hex';

/**
 * The robber's bag: dialog popup over the hovered robber (rendered on the top
 * layer so it isn't covered by the hexes). Memoized so it only re-renders when
 * the hovered hex changes.
 */
export const RobberBagPopup = React.memo(function RobberBagPopup({
  hex,
}: {
  hex: BoardHex | null;
}) {
  if (!hex) return null;
  const { x, y } = hex.position;
  // The popup sits just above the drawn robber sprite, not the hex center.
  const box = robberSpriteBox(x, y, PROJ_SIZE);
  return (
    <foreignObject
      x={x + ROBBER_BAG_X_OFFSET}
      y={box.y - ROBBER_BAG_Y_OFFSET}
      width={ROBBER_BAG_WIDTH}
      height={ROBBER_BAG_HEIGHT}
      style={{ pointerEvents: 'none', overflow: 'visible' }}
    >
      <RobberBagView />
    </foreignObject>
  );
});
