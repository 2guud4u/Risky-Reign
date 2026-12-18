import React, { useEffect } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { VertexNode } from 'common';
import {
  BOARD_SOLDIER_SCALE,
  DROP_TARGET_RING_R,
  DROP_TARGET_STROKE_W,
  DRAG_GHOST_OPACITY,
  PROJ_SIZE,
  ROBBER_GHOST_OPACITY,
  TROOP_ART,
} from '../../constants';
import type { TroopArtKind } from '../../utils/garrisonFormation';
import { TROOP_SPRITES } from '../../utils/tintedArt';
import { TintedSprite } from '../TintedSprite';
import { hexPointsAt, robberFigureImage } from '../../utils/hex';
import { DragSettle, SoldierDragState } from '../../types/board';
import type { CrewDragState, DropCandidate } from '../../hooks/useBoardGestures';
import type { SoldierMoveTarget } from '../../board/selectors';
import { C } from '../../theme';

/** On-board size of the dragged troop sprite (matches the board formation scale). */
const ghostSize = (art: TroopArtKind) => ({
  w: TROOP_ART[art].w * BOARD_SOLDIER_SCALE,
  h: TROOP_ART[art].h * BOARD_SOLDIER_SCALE,
});

/** Settle spring: quick, slightly under-damped — lands with a soft pop. */
const SETTLE_SPRING = { type: 'spring' as const, stiffness: 320, damping: 22 };

/**
 * The post-drop ghost: while a `DragSettle` is live it springs from the
 * drop point to the landing (target on a hit, origin on a miss), then
 * reports completion so the hook clears it. Under reduced motion the caller
 * never creates a settle.
 */
const SettleGhost: React.FC<{ settle: DragSettle; onDone: () => void }> = ({ settle, onDone }) => {
  useEffect(() => {
    // Safety: if the animation is ever interrupted (rare), don't leak.
    const t = window.setTimeout(onDone, 900);
    return () => window.clearTimeout(t);
  }, [onDone]);

  if (settle.kind === 'soldier') {
    const { w, h } = ghostSize(settle.art ?? 'soldier');
    return (
      <motion.g
        initial={{ x: settle.from.x, y: settle.from.y, opacity: DRAG_GHOST_OPACITY }}
        animate={{ x: settle.to.x, y: settle.to.y, opacity: 0.9 }}
        transition={{ ...SETTLE_SPRING, opacity: { duration: 0.35 } }}
        onAnimationComplete={onDone}
        style={{ pointerEvents: 'none' }}
      >
        <TintedSprite
          art={TROOP_SPRITES[settle.art ?? 'soldier']}
          color={settle.color ?? C['board.fallback']}
          x={-w / 2}
          y={-h / 2}
          width={w}
          height={h}
          pointerEvents="none"
        />
      </motion.g>
    );
  }
  const from = robberFigureImage(settle.from.x, settle.from.y, PROJ_SIZE);
  const to = robberFigureImage(settle.to.x, settle.to.y, PROJ_SIZE);
  return (
    <motion.image
      href="/art/robber.png"
      initial={{ x: from.x, y: from.y, opacity: ROBBER_GHOST_OPACITY }}
      animate={{ x: to.x, y: to.y, opacity: 0.9 }}
      transition={{ ...SETTLE_SPRING, opacity: { duration: 0.35 } }}
      onAnimationComplete={onDone}
      width={from.width}
      height={from.height}
      preserveAspectRatio="xMidYMid meet"
      pointerEvents="none"
    />
  );
};

const ActiveDropMarker = ({ drop }: { drop: DropCandidate }) => {
  const { x, y } = drop.position;
  const Shape = drop.kind === 'robber' ? 'polygon' : 'circle';
  const geometry = drop.kind === 'robber'
    ? { points: hexPointsAt(x, y, PROJ_SIZE), strokeLinejoin: 'round' as const }
    : { cx: x, cy: y, r: DROP_TARGET_RING_R };
  return (
    <g aria-hidden="true" pointerEvents="none" data-active-drop-id={drop.id} fill="none">
      <Shape {...geometry} stroke={C['ink']} strokeWidth={10} />
      <Shape {...geometry} stroke={drop.kind === 'wallGate' ? C['gold.soft'] : C['board.checkSoft']} strokeWidth={6} />
    </g>
  );
};

/**
 * Drag feedback overlays: valid drop-target rings for a soldier drag, and the
 * ghost (soldier sprite or robber image) that follows the cursor, plus
 * the post-drop settle ghost.
 */
export const DragOverlays: React.FC<{
  /** Active soldier drag (drives the target rings and ghost). */
  drag: SoldierDragState | null;
  /** Active crew drag (drives the ghost; the drop target is the ship's vertex). */
  crewDrag: CrewDragState | null;
  targets: readonly SoldierMoveTarget[];
  activeDrop: DropCandidate | null;
  /** True while the robber is being dragged. */
  robberDrag: boolean;
  /** Receives the cursor-following ghost: the gesture moves it directly,
   *  outside React, so a drag doesn't re-render the board per pointer event. */
  ghostRef: (el: SVGGElement | null) => void;
  /** Post-drop settle ghost (landing / snap-back), if any. */
  settle: DragSettle | null;
  /** Called when the settle spring finishes (or, under reduced motion, immediately). */
  onSettleDone: () => void;
  /** vertexId -> vertex (for drop-target positions). */
  vertices: Record<string, VertexNode>;
  /** Owner name -> chosen color (tints the soldier ghost). */
  colorOf: (ownerName: string) => string | undefined;
}> = ({ drag, crewDrag, targets, activeDrop, robberDrag, ghostRef, settle, onSettleDone, vertices, colorOf }) => {
  const reduce = useReducedMotion();
  // The robber ghost: the figure's center follows the cursor, at the standing
  // robber's drawn size — so the ghost sits exactly under the finger that
  // grabbed it instead of floating above it.
  const ghostImage = robberFigureImage(0, 0, PROJ_SIZE);
  const troop = drag ?? crewDrag;
  // Reduced motion: skip the settle entirely — the drop resolves instantly.
  useEffect(() => {
    if (reduce && settle) onSettleDone();
  }, [reduce, settle, onSettleDone]);

  return (
    <>
      {targets.map(({ vertexId, kind }) => {
        const v = vertices[vertexId];
        if (!v || kind === 'blocked') return null;
        const { x, y } = v.position;
        const gate = kind === 'wallGate';
        return (
          <g key={vertexId} pointerEvents="none">
            <circle
              cx={x}
              cy={y}
              r={DROP_TARGET_RING_R}
              fill="none"
              stroke={gate ? C['gold.deep'] : C['board.checkSoft']}
              strokeWidth={DROP_TARGET_STROKE_W}
              strokeDasharray="4,3"
            />
            {gate && (
              <text x={x} y={y - DROP_TARGET_RING_R - 5} textAnchor="middle" fontSize={14} fontWeight={700}
                fill={C['ink']} stroke={C['canvas']} strokeWidth={3} paintOrder="stroke">
                Wall gate
              </text>
            )}
          </g>
        );
      })}

      {activeDrop && <ActiveDropMarker drop={activeDrop} />}

      {/* Drag ghost following the cursor: the dragged troop's own sprite, or
          the robber. Its position is written by the gesture, not by React. */}
      {(troop || robberDrag) && (
        <g ref={ghostRef} pointerEvents="none">
          {troop && (() => {
            const { w, h } = ghostSize(troop.art);
            return (
              <g opacity={DRAG_GHOST_OPACITY}>
                <TintedSprite
                  art={TROOP_SPRITES[troop.art]}
                  color={colorOf(troop.ownerName) ?? C['board.fallback']}
                  x={-w / 2}
                  y={-h / 2}
                  width={w}
                  height={h}
                  pointerEvents="none"
                />
              </g>
            );
          })()}
          {robberDrag && (
            <image
              href="/art/robber.png"
              x={ghostImage.x}
              y={ghostImage.y}
              width={ghostImage.width}
              height={ghostImage.height}
              preserveAspectRatio="xMidYMid meet"
              opacity={ROBBER_GHOST_OPACITY}
              pointerEvents="none"
            />
          )}
        </g>
      )}
      {/* Post-drop settle: springs to the landing or snaps back home. */}
      {settle && !reduce && <SettleGhost settle={settle} onDone={onSettleDone} />}
    </>
  );
};
