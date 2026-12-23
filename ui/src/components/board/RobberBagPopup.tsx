import React from 'react';
import { BoardHex } from 'common';
import RobberBagView from '../../containers/game/RobberBagView';
import { useBoardFeedback, type BoardFeedback } from '../../board/feedback';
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
 * layer so it isn't covered by the hexes). Subscribes to the hovered hex id
 * (board-local feedback), so the board around it never re-renders on hover —
 * only this popup swaps. Shown only while the hovered id matches the hex.
 */
export const RobberBagPopup = React.memo(function RobberBagPopup({
  hex,
  hoveredId,
}: {
  hex: BoardHex | null;
  hoveredId: BoardFeedback<string | null>;
}) {
  const hoveredHexId = useBoardFeedback(hoveredId);
  if (!hex || hoveredHexId !== hex.id) return null;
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
