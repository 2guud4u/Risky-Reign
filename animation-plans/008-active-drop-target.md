# 008 — Outline the active drag destination

- **Status**: DONE
- **Commit**: `55950bb`
- **Severity**: MEDIUM
- **Category**: Purpose & frequency — direct manipulation feedback
- **Estimated scope**: 3 files; gesture hook, SVG overlay, and board gesture tests

## Problem

A robber drag shows a ghost and dashed outlines on **all** legal hexes. A soldier drag shows dashed rings on **all** legal destination vertices. Neither shows which destination releasing now would select. A ship's crew drag shows only the ghost. These are recurring in-game actions, and the candidate can change repeatedly within one gesture. The user needs immediate feedback, not an entrance animation.

`ui/src/components/board/HexLayer.tsx:54–64` draws eligible robber hexes independently of pointer position:

```tsx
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
```

`ui/src/hooks/useBoardGestures.ts:221–230` tracks the ghost in SVG coordinates while moving:

```ts
      if (active.kind !== 'piece' || (!active.moved && !consumedClick.current)) return;
      const at = mouseToSvgPoint(e, svgRef.current);
      if (!at) return;
      dragAt.current = at;
      if (active.moved) {
        placeGhost();
      } else {
        active.moved = true;
        setDrag({ piece: active.piece });
      }
```

The actual robber hit is calculated only on release (`ui/src/hooks/useBoardGestures.ts:248–255`); the crew and soldier branches do the same at lines 258–290:

```ts
      if (piece.kind === 'robber') {
        if (piece.mode !== robber?.mode || piece.fromHexId !== robber.fromHexId || !base) return;
        const id = nearestWithin(robber.ids, from, DROP_RADIUS, (hexId) => base.hexes[hexId]?.position ?? null);
        if (id) selectRobberTarget(id);
        // The ghost is figure-centered, so it must land on the standing robber's
        // figure center (not the hex center) — no pop when the real robber takes over.
        const landing = base.hexes[id ?? robber.fromHexId]?.position;
        if (landing) setSettle({ kind: 'robber', from, to: robberFigureCenter(landing.x, landing.y, PROJ_SIZE) });
```

## Target

- Once the existing movement threshold is crossed, show **one solid outline** at the legal destination that would be picked at the current pointer position. Robber: trace the candidate hex's perimeter. Soldier and ship crew: ring the destination vertex. Preserve the dashed hints and the Wall gate label; solid amber indicates the gate **attempt**, not a successful crossing.
- No active outline on press alone, an invalid target, the robber's current hex, or outside the current snap radius. Keep the existing `DROP_RADIUS = PROJ_SIZE * DROP_THRESHOLD_FRACTION` (`100 * 0.45 = 45` SVG units, inclusive), nearest-target order, and tap/click behavior. The outline represents the accepted drop, not merely the tile under the pointer.
- Use two unfilled strokes on the same geometry: rounded dark backing `C['ink']` at **10 SVG units**, then a solid `C['board.checkSoft']` front at **6 SVG units** (`C['gold.soft']` for a Wall gate). Use round joins on the hex polygon and `r={DROP_TARGET_RING_R}` (16 SVG units) on circles. The solid stroke and backing distinguish the active target from dashed hints and busy terrain without relying on hue alone.
- **0 ms** to appear, switch, or clear; no easing, opacity transition, pulse, or motion library for this marker. Identical feedback with reduced motion. Clear on release or cancel; never include it in the settle ghost.

## Repo conventions to follow

- `ui/src/utils/boardInteraction.ts:13–48` owns screen-to-SVG conversion and nearest-target hit testing. Use `mouseToSvgPoint` once per pointer event and preserve `nearestWithin`'s inclusive radius and first-on-tie ordering.
- `ui/src/components/board/DragOverlays.tsx:117–143` draws non-interactive SVG vertex rings from `ui/src/constants/board.ts` and `ui/src/theme.js`. `ui/src/components/board/HexLayer.tsx:57` uses `hexPointsAt(x, y, PROJ_SIZE)` for the exact tile perimeter. Reuse that helper for the active hex. The tactile board already uses Motion for post-drop settles; keep those separate.

## Steps

1. In `ui/src/hooks/useBoardGestures.ts`, add a `DropCandidate` discriminated by `kind: 'robber' | 'soldier' | 'wallGate' | 'crew'`, with `id: string` (hex or vertex by kind) and `position: PixelCoord`. Export the type only for `DragOverlays.tsx`. Extract preparation of candidates and resolution so the move and release handlers both call the same `nearestWithin(candidates, at, DROP_RADIUS, (candidate) => candidate.position)`. Prepare from the current snapshot once per active piece and relevant room/board data, not on every move: memoize the prepared candidates and dashed soldier choices by `drag?.piece` plus their rule inputs. Use the same preparation function synchronously when the first qualifying move or an immediate release arrives before the active drag render commits. Build candidates in existing iteration order; skip missing positions without changing that order.
   - **Robber:** require the active piece's mode and origin to match the current `robber` value, then use its existing `ids` and `base.hexes[id].position`. Do not use the ghost's sprite bounds or `event.target`.
   - **Soldier:** preserve the existing `movable`, original vertex, and room/player guards. Build candidates from the same `soldierMovesFrom` result as the dashed rings: omit `blocked`, preserve `wallGate`, and use `board.vertices[id].position`.
   - **Crew:** verify the soldier is still aboard the same ship at the original landing vertex. Use the existing shared `canDisembarkSoldier` rule from `common` with `asDomain` from `ui/src/board/actions/types.ts:103` (the same adapter used by `ui/src/board/actions/rules.ts:114–115`). Prepare one candidate at the ship's vertex only when allowed. Preserve the release toast on a rejected landing attempt by carrying the rule's reason and checking proximity to that vertex **on release only**; never show a marker for a rejected landing. This includes a ship at sea or a ship that just sailed. Do not change backend rules or add a client-only eligibility predicate.
2. In the same hook, keep candidate preview state separate from the drag/ghost state. On the first qualifying move and subsequent moves, resolve at the same converted coordinate as the ghost; update preview state only when kind, ID, or position changes (track the previous value in a ref). Re-resolve at `dragAt.current` if the prepared candidates change during an active drag, even if the pointer is stationary. Do not tie the listener or ghost callback to the preview state. In `release`, resolve again from the **pointer-up** coordinates and the latest candidates, not the previous highlight. Preserve the existing per-piece dispatch, click suppression, miss toasts, and settle behavior. A `wallGate` still emits `moveSoldier` without an optimistic settle. Clear preview along with drag state on release and through the existing `cancel` path (Escape, pointer cancel, pointer leave, blur, viewport lock); reset the last drag coordinate. Another contact must not change the preview. Return `activeDrop` in `dragFeedback`; `BoardView.tsx:550–554` already spreads it into `DragOverlays`.
3. In `ui/src/components/board/DragOverlays.tsx`, accept `activeDrop: DropCandidate | null`. Insert the active marker after the dashed soldier hints and before the cursor-following ghost. Render one `<g aria-hidden="true" pointerEvents="none" data-active-drop-id={activeDrop.id}>` when non-null. For `robber`, draw the two polygons with `hexPointsAt(position.x, position.y, PROJ_SIZE)`; otherwise draw the two circles at `position.x/y` with `DROP_TARGET_RING_R`. Apply the exact widths/colors under Target. Do not pass the active ID through `HexLayer`, change click hit areas, or attach pointer handlers to the outline.
4. In `ui/src/containers/BoardView.gestures.test.tsx`, use the existing `pointer`, socket capture, and identity SVG-coordinate harness. Assert the marker ID and shape along with the action emitted on release. Use the existing soldier badge and Wall gate fixtures. Give the robber fixture real cube coordinates and derive test pointer positions with `domainToPresentation(board, PROJ_SIZE)`; pass `{ knightSpawn: false, robberMove }` to `BoardView` via the harness. For crew, add an owned ship with an embarked infantry and a vertex touching exactly one land hex; select the ship to open its crew panel. Include an open-water or already-sailed fixture to cover denied disembark. Assert no move emitted during preview.

## Boundaries

- Do not change the snap radius, robber click-to-place, soldier badge/sprite selection, pan/pinch, Wall gate semantics, spring parameters, socket contracts, or game rules. No dependencies, tokens, animations, or unrelated visual changes.
- If the stamped gesture paths have drifted, stop and report what changed before adapting the plan.

## Verification

- **Mechanical** (from repo root): `npm run typecheck -w ui`; `npm exec -w ui -- eslint src/hooks/useBoardGestures.ts src/components/board/DragOverlays.tsx src/containers/BoardView.gestures.test.tsx --max-warnings 0`; `npm run test -w ui -- src/containers/BoardView.gestures.test.tsx src/board/selectors.test.ts`. All must pass.
- **Gesture cases:** no solid ring on press; first threshold-crossing move can show it. For fixture vertex `b = (220, 120)`, test `x = 175` (45 units, hit) and `x = 174` (46 units, miss) at `y = 120`. Preview at one destination, then release at a different legal destination with no intervening move: only the release destination is sent. Also release off-target after a valid preview: no move. Test two valid robber destinations plus current/desert hex rejection; in after-win mode only an eligible adjacent hex previews and emits `moveRobberAfterWin`. Confirm a Wall gate highlights and requests crossing without a landing settle. Confirm crew previews at a legal coast and emits `disembarkSoldier`, but does not preview or emit for a denied landing. Confirm the ring clears on cancellation and a room update invalidating the hovered target; a second touch cannot move or clear it.
- **Feel check:** `npm run dev`; open `http://localhost:3000`. In a playable room, move back and forth across candidate boundaries, then leave the board or press Escape. Repeat zoomed out (badge) and zoomed in (sprite), with a robber on contrasting terrain, and on a real phone by touch. Scrub a screen recording frame by frame: no overlapping solid outlines or lingering frame after release/cancel, no ghost lag, terrain visible through the ring. Emulate `prefers-reduced-motion: reduce`: the marker still appears and clears instantly. Check that clicking a dashed robber hex still works.
- **Done when:** one solid marker shows the destination release would select at that position, and no marker implies no accepted destination at that position.
