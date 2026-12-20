# 009 — Give wall fortification the springy build pop

- **Status**: DONE (implemented against fe61046; see commit note below)
- **Commit**: fe61046
- **Severity**: MEDIUM
- **Category**: Missed opportunity (cohesion with existing build motion)
- **Estimated scope**: 4 files (~60 lines), 1 optional test addition

## Problem

Settlements and cities animate with a springy pop when built
(`ui/src/components/board/BuildAnimationLayer.tsx`, `POP_EASE` / `POP_TO`),
but upgrading a road into a wall renders **instantly** — one frame the edge
is a road, the next it is a wall sprite, no transition. Fortifying feels like
a state flip, not a build.

Why it is currently silent: `diffBuilds` only detects new settlements,
settlement→city upgrades, and new roads. A fortification is an existing road
whose underlying `Road.isWall` flips from `false` to `true`
(`common/rules/wall.ts:67-73`), and `BoardUIState.edges` does not carry the
wall flag (it is computed at render time in
`ui/src/utils/boardPresentation.ts:162`), so the diff never sees it.

## Target

When a road becomes a wall, play the same springy pop the settlement uses —
same `POP_EASE` overshoot curve, same 0.85→1.1→0.97→1 scale keyframes, same
bottom-of-sprite origin — applied to the wall sprite at the edge midpoint.
Duration uses the existing settlement timing (`BUILD_SETTLE_MS`, 450 ms).
Reduced-motion still skips everything (handled by the existing layer gate).

## Repo conventions to follow

- All build animation lives in `BuildAnimationLayer.tsx`; kinds are declared
  in `utils/buildDiff.ts` (`BuildChange.kind`).
- Pop choreography constants (`POP_EASE`, `POP_TIMES`, `POP_FROM`, `POP_TO`)
  already exist in `BuildAnimationLayer.tsx:36-42` — reuse them, do not
  invent new values.
- Timing constants live in `ui/src/constants/timing.ts`
  (`BUILD_SETTLE_MS = 450` at line 12). Reuse it; add nothing new.
- Wall sprite geometry is computed inline in the `Wall` component
  (`StructureLayer.tsx:12-32`) via `WALL_VIEWS[wallView(dx, dy)]`,
  `WALL_SCALE`, and `TintedSprite`. Extract it verbatim into a shared helper
  rather than duplicating the math.
- Real-piece hiding during animation uses the token store in `buildFx.ts`
  (`hidePiece`/`showPiece`). The `Wall` component already subscribes via
  `usePieceHidden(edge.id)` (`StructureLayer.tsx:14`) — hiding works for
  free once the diff emits a change for that edge id.

## Steps

1. **Extract the wall sprite geometry** — new file
   `ui/src/components/board/wallSprite.ts`:

   ```ts
   import { BOARD_VERTEX_SIZE, WALL_SCALE } from '../../constants';
   import { wallView } from '../../utils/boardPresentation';
   import { WALL_VIEWS } from '../../utils/tintedArt';

   /** Geometry for a wall sprite standing on an edge: art, size, and the
    *  top-left position that puts its base at the edge midpoint. Null when
    *  the edge has no length (nothing to draw). */
   export function wallSpriteGeometry(start: { x: number; y: number }, end: { x: number; y: number }) {
     const dx = end.x - start.x;
     const dy = end.y - start.y;
     const { art, width, height, footX, footY, boardWidth } = WALL_VIEWS[wallView(dx, dy)];
     const scale = (Math.hypot(dx, dy) * boardWidth * WALL_SCALE) / (100 * width);
     if (scale === 0) return null;
     return {
       art,
       width: width * scale,
       height: height * scale,
       x: (start.x + end.x) / 2 - footX * scale,
       y: (start.y + end.y) / 2 - footY * scale,
     };
   }
   ```

   Then rewrite `Wall` in `ui/src/components/board/StructureLayer.tsx:12-32`
   to use it (same render output — `outline={PIECE_OUTLINE_R}`,
   `pointerEvents="none"`, `color={edge.ownerColor ?? C['board.wood']}` stay
   exactly as they are; only the geometry math moves).

2. **Detect the fortification in the diff** —
   `ui/src/utils/buildDiff.ts`:
   - Add `'wall'` to the `BuildChange` kind union.
   - In the edges loop, after the existing `hasRoad` check, add:

     ```ts
     else if (e.isWall && !pe.isWall && e.hasRoad)
       out.push({ kind: 'wall', id });
     ```

     This requires the incoming `BoardEdge` to carry `isWall`. It already
     does at runtime: `BoardEdgeRender.isWall` is set in
     `ui/src/utils/boardPresentation.ts:162` and the layer receives the
     rendered state. Update the `diffBuilds` parameter type accordingly if
     the signature says `BoardEdge` — accept the render shape
     (`BoardEdgeRender` or an intersection with `{ isWall?: boolean }`).
   - Update the file's doc comment: walls (road→wall upgrades) now animate.

3. **Animate the wall pop** —
   `ui/src/components/board/BuildAnimationLayer.tsx`:
   - `ActiveAnim.kind` union: add `'wall'`; add optional
     `edge?: BoardEdgeRender` — already optional on the interface, reuse it
     (the `road` branch already populates `a.edge` with `ownerColor`).
   - In the diff-consumer effect (`changes.map(...)`), add a `wall` branch
     beside the `road` one:

     ```ts
     if (c.kind === 'road' || c.kind === 'wall') {
       const edge = base.edges[c.id];
       if (edge) a.edge = { ...edge, ownerColor: colorOf(edge.roadOwnerId) };
     }
     ```

   - `DURATION_MS`: add `wall: BUILD_SETTLE_MS + 50`.
   - In `PieceAnim`, before the road branch's early structure, add the wall
     render (the wall sprite stands on the edge midpoint, so transform origin
     is bottom-centre of its own box, exactly like the settlement pop):

     ```tsx
     if (anim.kind === 'wall' && anim.edge) {
       const g = wallSpriteGeometry(anim.edge.start, anim.edge.end);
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
               x={g.x} y={g.y} width={g.width} height={g.height}
             />
           </motion.g>
         </g>
       );
     }
     ```

   Import `wallSpriteGeometry` from `./wallSprite`.

   Notes for the executor:
   - Do NOT add `outline` to the animated stand-in sprite — the settlement
     pop stand-in also omits it (`POP_FROM.opacity: 0` fades the whole group
     in). Match the settlement pop, not the resting `Wall`.
   - The real `Wall` is hidden for free: it already reads
     `usePieceHidden(edge.id)` and the layer claims the edge id via
     `hidePiece` for every change kind.

4. **Optional test** (only if the existing test file makes it natural) —
   `BuildAnimationLayer.test.tsx`: render a baseline where edge `SC` has a
   road (`hasRoad: true`), then a second state with `isWall: true` on that
   edge; assert `data-build-anims` goes to 1 and the claim releases after
   advancing timers past `BUILD_SETTLE_MS + 50`. Mirror the existing
   "plays the settlement pop … releases the claim" test. Note the file sets
   `MotionGlobalConfig.skipAnimations = true` — keep asserting claim
   lifetime, not keyframes.

## Boundaries

- Do NOT touch the road grow animation, settlement/city pops, puffs, or
  `buildFx.ts` token semantics.
- Do NOT change wall breach visuals (`FightStage.tsx`) or cannon logic.
- Do NOT add dependencies or new timing constants.
- Do NOT animate walls on join/rejoin — the `prev == null` baseline guard in
  the layer effect already covers this; do not weaken it.
- If any step's code excerpt doesn't match the file at execution time
  (drift since commit fe61046), STOP and report instead of improvising.

## Verification

- **Mechanical**: from `ui/`: `npx tsc --noEmit`, scoped `npx eslint` over the
  four touched files with `--max-warnings 0`, and
  `npx vitest run src/components/board/BuildAnimationLayer.test.tsx` — all
  must pass.
- **Feel check**: run the UI with `wallsEnabled` on, build a road, then
  fortify it. At 10% speed in DevTools' Animations panel confirm:
  - the road line disappears and the wall sprite pops up from its base with
    the same overshoot a settlement gets (grows past full size, settles back);
  - the sprite does not appear twice (real wall hidden while the stand-in
    plays, real one visible after the claim releases — no flicker at the
    handoff);
  - fortifying twice in a row (undo + rebuild, or two adjacent roads) plays
    both pops independently;
  - with `prefers-reduced-motion` emulated, the wall simply appears.
- **Done when**: typecheck/lint/tests green and the feel check passes —
  fortifying a road reads as a build, matching the settlement's springiness.
