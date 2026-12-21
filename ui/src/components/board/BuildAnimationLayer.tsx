import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { BoardEdge, BoardUIState } from 'common';
import {
  BOARD_VERTEX_SIZE,
  BUILD_CITY_POP_MS,
  BUILD_CITY_REVEAL_MS,
  BUILD_PUFF_MS,
  BUILD_ROAD_MS,
  BUILD_SETTLE_MS,
} from '../../constants';
import { houseFrame, isHexTopTip, roadTransform } from '../../utils/boardPresentation';
import { diffBuilds } from '../../utils/buildDiff';
import { hidePiece, showPiece, clearHiddenPieces } from './buildFx';
import { TintedSprite } from '../TintedSprite';
import { CITY_ART, ROAD_ART, ROAD_SPRITE_H, ROAD_SPRITE_W, SETTLEMENT_ART } from '../../utils/tintedArt';
import { BoardEdgeRender, BoardVertexRender } from '../../types/board';
import { wallSpriteGeometry } from './wallSprite';
import { C } from '../../theme';

/**
 * Cosmetic layer for builds: diffs consecutive presentation board states and
 * plays a piece animation at the changed location — settlement pop, road
 * wipe-in, city smoke-then-pop. All clients play the same animation from the
 * same room broadcast; gameplay never waits on it (non-blocking).
 *
 * Design notes:
 * - Animations run on framer-motion (its own rAF interpolation), not WAAPI:
 *   element.animate() doesn't interpolate SVG properties like
 *   stroke-dashoffset, and transform support on SVG elements is spotty
 *   across engines — both failure modes silently drop the animation while
 *   the piece stays hidden.
 * - The claim on the real piece lives HERE, on a plain timer created with
 *   the anim — not inside PieceAnim. A child effect's cleanup would fire on
 *   StrictMode's mount probe and release the claim instantly (no visible
 *   animation); timers in the parent survive it.
 * - Reduced-motion OS setting skips animations entirely; the layer's own
 *   unmount clears all timers and claims.
 */

let nextAnimKey = 0;

interface ActiveAnim {
  key: number;
  kind: 'settlement' | 'city' | 'road' | 'wall';
  id: string;
  token: symbol;
  vertex?: BoardVertexRender;
  edge?: BoardEdgeRender;
  /** Chosen once from the previous board; the wipe grows away from this end. */
  roadFromEnd?: boolean;
}

/** Rank the previous endpoint connections that let the new road's owner build.
 *  Buildings outrank road-only connections. Equal or absent connections keep
 *  the existing start-to-end wipe; the new road cannot qualify itself. */
function roadGrowsFromEnd(prev: BoardUIState, edge: BoardEdge): boolean {
  if (!edge.roadOwnerId || !edge.hasRoad) return false;
  const old = prev.edges[edge.id];
  if (!old) return false;
  let startRank = 0;
  let endRank = 0;
  for (const v of Object.values(prev.vertices)) {
    if (v.position.x === old.start.x && v.position.y === old.start.y) {
      if (v.hasSettlement && v.settlementOwnerId === edge.roadOwnerId) startRank = 2;
      else if (v.adjacentEdgeIds?.some((id) => {
        const connected = prev.edges[id];
        return connected?.hasRoad && connected.roadOwnerId === edge.roadOwnerId;
      })) startRank = Math.max(startRank, 1);
    } else if (v.position.x === old.end.x && v.position.y === old.end.y) {
      if (v.hasSettlement && v.settlementOwnerId === edge.roadOwnerId) endRank = 2;
      else if (v.adjacentEdgeIds?.some((id) => {
        const connected = prev.edges[id];
        return connected?.hasRoad && connected.roadOwnerId === edge.roadOwnerId;
      })) endRank = Math.max(endRank, 1);
    }
    if (startRank === 2 && endRank === 2) return false;
  }
  return endRank > startRank;
}

/* Smoke puff choreography for the city upgrade: deterministic scatter around
 * the settlement's roofline, blooming upward. Offsets are SVG user units. */
const PUFFS: { x: number; y: number; r: number; dx: number; delay: number }[] = [
  { x: 0, y: -24, r: 13, dx: -14, delay: 60 },
  { x: -10, y: -30, r: 10, dx: -24, delay: 140 },
  { x: 10, y: -30, r: 11, dx: 20, delay: 220 },
  { x: 0, y: -38, r: 9, dx: 6, delay: 300 },
  { x: -18, y: -20, r: 8, dx: -30, delay: 180 },
];

const PUFF_FILL = C['board.puff'];

const POP_EASE = [0.34, 1.56, 0.64, 1] as const;
const POP_TIMES = [0, 0.55, 0.78, 1];
/** Pieces settle in from a near-full-size, faded state (never scale 0, which
 *  flattens the sprite), overshoot a little and land. */
const POP_FROM = { scaleX: 0.85, scaleY: 0.85, opacity: 0 };
const POP_TO = { scaleX: [0.85, 1.1, 0.97, 1], scaleY: [0.85, 0.94, 1.02, 1], opacity: [0, 1, 1, 1] };

/** Total claim duration per kind (small buffer over the visual length so the
 *  real piece doesn't flicker back in mid-tween). */
const DURATION_MS: Record<ActiveAnim['kind'], number> = {
  settlement: BUILD_SETTLE_MS + 50,
  road: BUILD_ROAD_MS + 50,
  city: BUILD_CITY_REVEAL_MS + BUILD_CITY_POP_MS + 50,
  wall: BUILD_SETTLE_MS + 50,
};

/** Pure renderer: draws the stand-in piece for one anim. No effects, no
 *  timers — its lifecycle is owned by the layer (StrictMode-safe). */
const PieceAnim: React.FC<{ anim: ActiveAnim }> = ({ anim }) => {
  // Fortification: the wall sprite pops up at its foot on the edge (see
  // `wallFraction`) with the same springy settle a settlement gets (no
  // smoke — it replaces a road).
  if (anim.kind === 'wall' && anim.edge) {
    const g = wallSpriteGeometry(anim.edge);
    if (!g) return null;
    return (
      <g pointerEvents="none">
        <motion.g
          style={{ transformBox: 'fill-box', transformOrigin: '50% 100%' }}
          initial={POP_FROM}
          animate={POP_TO}
          transition={{ duration: BUILD_SETTLE_MS / 1000, times: POP_TIMES, ease: POP_EASE }}
        >
          <TintedSprite
            art={g.art}
            color={anim.edge.ownerColor ?? C['board.wood']}
            x={g.x}
            y={g.y}
            width={g.width}
            height={g.height}
          />
        </motion.g>
      </g>
    );
  }

  if (anim.kind === 'road' && anim.edge) {
    const { start, end } = anim.edge;
    // Grow from the connected vertex, not a screen direction. Reflecting only
    // the mask reverses the wipe without rotating the sprite: its local start
    // and end vertices, and its final handoff, stay exactly where they are.
    // The mask lives in the sprite's local system (post-transform).
    return (
      <g pointerEvents="none">
        <mask
          id={`road-wipe-${anim.key}`}
          maskUnits="userSpaceOnUse"
          x={-ROAD_SPRITE_W}
          y={-ROAD_SPRITE_H}
          width={ROAD_SPRITE_W * 3}
          height={ROAD_SPRITE_H * 3}
        >
          <g transform={anim.roadFromEnd ? 'scale(-1 1)' : undefined}>
            <motion.rect
              x={-ROAD_SPRITE_W / 2}
              y={-ROAD_SPRITE_H}
              width={0}
              height={ROAD_SPRITE_H * 2}
              fill="#fff"
              initial={{ width: 0 }}
              animate={{ width: ROAD_SPRITE_W }}
              transition={{ duration: BUILD_ROAD_MS / 1000, ease: 'easeOut' }}
            />
          </g>
        </mask>
        <g transform={roadTransform(start, end, ROAD_SPRITE_W)} mask={`url(#road-wipe-${anim.key})`}>
          <TintedSprite
            art={ROAD_ART}
            color={anim.edge.ownerColor ?? C['board.wood']}
            x={-ROAD_SPRITE_W / 2}
            y={-ROAD_SPRITE_H / 2}
            width={ROAD_SPRITE_W}
            height={ROAD_SPRITE_H}
            pointerEvents="none"
          />
        </g>
      </g>
    );
  }

  if (!anim.vertex) return null;
  const v = anim.vertex;
  const color = v.ownerColor ?? C['board.ghost'];
  const cityFrame = houseFrame(true, v.position, BOARD_VERTEX_SIZE, v.isHexTopTip);
  const settleFrame = houseFrame(false, v.position, BOARD_VERTEX_SIZE, v.isHexTopTip);

  return (
    <g pointerEvents="none">
      {anim.kind === 'settlement' && (
        <motion.g
          style={{ transformBox: 'fill-box', transformOrigin: '50% 100%' }}
          initial={POP_FROM}
          animate={POP_TO}
          transition={{ duration: BUILD_SETTLE_MS / 1000, times: POP_TIMES, ease: POP_EASE }}
        >
          <TintedSprite
            art={SETTLEMENT_ART}
            color={color}
            x={settleFrame.x}
            y={settleFrame.y}
            width={settleFrame.w}
            height={settleFrame.h}
          />
        </motion.g>
      )}
      {anim.kind === 'city' && (
        <>
          {/* The outgoing settlement crumples as the smoke builds (the diff
              only emits 'city' for settlement→city, so it always existed). */}
          <motion.g
            style={{ transformBox: 'fill-box', transformOrigin: '50% 100%' }}
            initial={{ scaleX: 1, scaleY: 1, opacity: 1 }}
            animate={{ scaleX: 0.85, scaleY: 0.4, opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeIn' }}
          >
            <TintedSprite
              art={SETTLEMENT_ART}
              color={color}
              x={settleFrame.x}
              y={settleFrame.y}
              width={settleFrame.w}
              height={settleFrame.h}
            />
          </motion.g>
          {PUFFS.map((p, i) => (
            <motion.circle
              key={i}
              cx={v.position.x + p.x}
              cy={v.position.y + p.y}
              r={p.r}
              fill={PUFF_FILL}
              initial={{ x: 0, y: 0, scale: 0.3, opacity: 0 }}
              animate={{
                x: [0, p.dx * 0.4, p.dx],
                y: [0, -18, -46],
                scale: [0.3, 0.9, 1.35],
                opacity: [0, 0.85, 0],
              }}
              transition={{ duration: BUILD_PUFF_MS / 1000, delay: p.delay / 1000, ease: 'easeOut' }}
            />
          ))}
          <motion.g
            style={{ transformBox: 'fill-box', transformOrigin: '50% 100%' }}
            initial={POP_FROM}
            animate={POP_TO}
            transition={{
              duration: BUILD_CITY_POP_MS / 1000,
              delay: BUILD_CITY_REVEAL_MS / 1000,
              times: POP_TIMES,
              ease: POP_EASE,
            }}
          >
            <TintedSprite
              art={CITY_ART}
              color={color}
              x={cityFrame.x}
              y={cityFrame.y}
              width={cityFrame.w}
              height={cityFrame.h}
            />
          </motion.g>
        </>
      )}
    </g>
  );
};

/**
 * Mount inside the board SVG (after VertexLayer). Diffs `base` snapshots and
 * replays each build's animation; never blocks input.
 */
const BuildAnimationLayer: React.FC<{
  base: BoardUIState;
  colorOf: (ownerId: string | null) => string | undefined;
  /** The projected edges the board currently renders: a fresh wall's
   *  placement (wallFraction) is read from here, the same source the real
   *  StructureLayer draws from. */
  edges: readonly BoardEdgeRender[];
}> = ({ base, colorOf, edges }) => {
  const reduce = useReducedMotion();
  const [anims, setAnims] = useState<ActiveAnim[]>([]);
  const prevRef = useRef<BoardUIState | null>(null);
  // One release timer per live anim, owned here so child remounts (StrictMode,
  // re-renders) can't release a claim early — and an unmount clears them all.
  const timersRef = useRef<Map<number, number>>(new Map());

  const removeAnim = useCallback((a: ActiveAnim) => {
    const t = timersRef.current.get(a.key);
    if (t !== undefined) {
      clearTimeout(t);
      timersRef.current.delete(a.key);
    }
    showPiece(a.id, a.token);
    setAnims((list) => list.filter((x) => x !== a));
  }, []);

  // Claim in a LAYOUT effect, not a passive one: the real piece must be
  // hidden before the browser paints the commit that introduces it. A passive
  // effect runs after paint, so the new road/settlement/city/wall was visible
  // for one frame ("flashes a completely built piece, then it disappears")
  // before this effect claimed it. useLayoutEffect runs synchronously after
  // DOM mutation and before paint, closing that window.
  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = base;
    // No baseline (first snapshot / rejoin) or reduced motion: adopt the
    // board as-is, animate nothing.
    if (!prev || reduce) return;
    const changes = diffBuilds(prev, base);
    if (changes.length === 0) return;
    // Claim the pieces BEFORE queueing state: hidePiece inside the updater
    // would run per updater invocation (React may replay updaters), letting
    // the committed token and the map's token diverge — the exact 'piece
    // never shows again' failure.
    const hexes = Object.values(base.hexes);
    const fresh: ActiveAnim[] = changes.map((c) => {
      const token = hidePiece(c.id);
      const a: ActiveAnim = { key: nextAnimKey++, kind: c.kind, id: c.id, token };
      if (c.kind === 'road' || c.kind === 'wall') {
        if (c.kind === 'wall') {
          // A fresh wall's foot placement lives on the rendered edge
          // (wallFraction); the presentation snapshot alone lacks it.
          const edge = edges.find((e) => e.id === c.id);
          if (edge) a.edge = { ...edge, ownerColor: colorOf(edge.roadOwnerId) };
        } else {
          const edge = base.edges[c.id];
          if (edge) {
            a.edge = { ...edge, ownerColor: colorOf(edge.roadOwnerId) };
            a.roadFromEnd = roadGrowsFromEnd(prev, edge);
          }
        }
      } else {
        const vertex = base.vertices[c.id];
        if (vertex)
          a.vertex = {
            ...vertex,
            ownerColor: colorOf(vertex.settlementOwnerId),
            isHexTopTip: isHexTopTip(vertex, hexes),
          };
      }
      return a;
    });
    // One self-releasing timer per anim: deterministic lifetime regardless
    // of what the child component does.
    fresh.forEach((a) =>
      timersRef.current.set(a.key, window.setTimeout(() => removeAnim(a), DURATION_MS[a.kind]))
    );
    setAnims((list) => [...list, ...fresh]);
  }, [base, reduce, colorOf, edges, removeAnim]);

  // Layer unmount: release every claim and timer so nothing stays hidden.
  useEffect(
    () => () => {
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current.clear();
      clearHiddenPieces();
    },
    []
  );

  return (
    <g data-build-anims={anims.length}>
      {anims.map((a) => (
        <PieceAnim key={a.key} anim={a} />
      ))}
    </g>
  );
};

export default BuildAnimationLayer;
