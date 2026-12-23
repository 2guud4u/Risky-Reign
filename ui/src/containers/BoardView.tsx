import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { BOARD_RADIUS, domainToPresentation, BoardUIState, planShipSail, troopsAboard } from 'common';
import { Focus, Map as MapIcon } from 'lucide-react';
import { useGameActions, useGameState, usePlayers, useSelection } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Button from '../components/ui/Button';
import { useOnEffect } from '../effects';
import { SoldierBadges } from '../components/SoldierBadges';
import { BoardSoldiers } from '../components/board/BoardSoldiers';
import { playerColorMap } from '../utils/soldierPlacement';
import { actableSoldierIds, knightSpawnTargets, sailSnapTarget } from '../board/selectors';
import { HexLayer } from '../components/board/HexLayer';
import { EdgeLayer, VertexAndStructureLayer } from '../components/board/PieceLayers';
import { PieceOutlineProvider } from '../components/board/PieceOutline';
import BuildAnimationLayer from '../components/board/BuildAnimationLayer';
import { ShipLayer } from '../components/board/ShipLayer';
import { PortLayer } from '../components/board/PortLayer';
import { RobberBagPopup } from '../components/board/RobberBagPopup';
import { DragOverlays } from '../components/board/DragOverlays';
import { SpawnTargetLayer } from '../components/board/SpawnTargetLayer';
import { PointerFinger } from '../components/board/PointerFinger';
import { useSetupCoach } from '../hooks/useSetupCoach';
import { BattleBoardLayer, useBattleFocus } from './battle/BattleScene';
import { CannonBoardLayer, useCannonFocus } from './battle/CannonScene';
import { useWallGateFocus } from './WallGatePrompt';
import { useFocusBarInset } from './focus/FocusBar';
import { useBoardGestures } from '../hooks/useBoardGestures';
import {
  BOARD_MAX_SCALE,
  BOARD_MIN_SCALE,
  BOARD_RENDER_MARGIN,
  BOARD_VIEWBOX_MARGIN,
  BOARD_VERTEX_SIZE,
  PROJ_SIZE,
  SAIL_FIT_PADDING,
  SAIL_SNAP_RADIUS,
  SELECT_FOCUS_ZOOM,
  DETAIL_ZOOM_IN,
} from '../constants';
import { mouseToSvgPoint } from '../utils/boardInteraction';
import { createBoardFeedback, useBoardFeedback, type BoardFeedback } from '../board/feedback';
import { robberSpriteBox } from '../utils/hex';
import type { BoardPendingActions } from './game/pendingPresentation';
import type { BoardRenderState } from '../types/board';
import type { DevArmed } from '../components/DevPanel';
import {
  countSoldiersByVertexAndOwner,
  groupPortVertices,
  layerBoardInteraction,
} from '../utils/boardPresentation';
import { C } from '../theme';

/**
 * The Reset button: the only consumer of the viewport's dirty flag. It
 * subscribes to the board-local feedback scalar, so the first camera move
 * re-renders this button — never the board.
 */
const ResetControl: React.FC<{ dirty: BoardFeedback<boolean>; reset: () => void }> = ({ dirty, reset }) => {
  const isDirty = useBoardFeedback(dirty);
  if (!isDirty) return null;
  return (
    <Button
      size="sm"
      onClick={reset}
      className="absolute top-2 right-2 z-10"
      title="Reset zoom and position"
    >
      Reset
    </Button>
  );
};

/**
 * The detail zoom's two consumers: the ship layer and the soldier sprites
 * (or badges). Subscribes to the detail flag so only this subtree swaps
 * when the camera crosses the threshold — the board around it stays put.
 * `children` receives the flag; its JSX is rebuilt per render, never cached.
 */
const DetailLayers: React.FC<{
  detail: BoardFeedback<boolean>;
  children: (detailed: boolean) => React.ReactNode;
}> = ({ detail, children }) => children(useBoardFeedback(detail));

/**
 * Renders the board as an SVG of hexes / edges / vertices.
 *
 * The domain Board's vertex+edge positions are pre-projected by the backend
 * at GAME_HEX_SIZE, so we always convert at that size (PROJ_SIZE) to keep hex
 * and vertex coordinates consistent; the SVG viewBox/width scale the result
 * to the requested render size.
 *
 * The board is an inspect/interact surface: clicking a vertex or edge selects
 * it (its build actions then appear as bubbles on the map). It also supports
 * dragging your own soldiers between adjacent vertices during the Action
 * phase, panning (drag empty space) and zooming (wheel / double-click).
 * Escape clears the selection and cancels any in-progress drag.
 */
const BoardView: React.FC<{
  hexSize: number;
  pending?: BoardPendingActions;
  followBattles?: boolean;
  /** Dev panel's armed action — when set, vertex/edge clicks fire it. */
  devArmed?: DevArmed;
  onDevTarget?: (target: { vertexId?: string; edgeId?: string }) => void;
}> = ({ hexSize, pending, followBattles = false, devArmed, onDevTarget }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { selectedObject, selectedSoldierIds, sailingShipId } = useSelection();
  const { setSelectedObject, setSelectedSoldierIds } = useGameActions();
  const { moveShip } = useSocket();

  // The hex whose robber is hovered (drives the robber-bag popup): a
  // board-local feedback scalar — only the popup subscribes to it, so a
  // robber enter/leave never re-renders the board.
  const [hoveredRobberHex] = useState(() => createBoardFeedback<string | null>(null));
  const svgRef = useRef<SVGSVGElement>(null);

  // Responsive sizing: track the available container size so the board can
  // scale with panel resizes (clamped to BOARD_MIN/MAX_SCALE).
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number } | null>(null);
  const board = gameRoom?.board ?? null;

  useEffect(() => {
    if (!containerEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerSize({ w: entry.contentRect.width, h: entry.contentRect.height });
      }
    });
    observer.observe(containerEl);
    return () => observer.disconnect();
  }, [containerEl]);

  // The current roll total (both dice rolled) — used to light up the hexes
  // whose token matches, so players can see which tiles produced.
  const roll = gameRoom?.roll;
  const rollTotal = roll && roll.die1 !== null && roll.die2 !== null ? roll.die1 + roll.die2 : null;

  // Presentation state: projected vertices/edges/hexes. The board is always
  // fully selectable — build actions are gated in the on-map bubbles, so
  // nothing is gated here.
  const base = useMemo<BoardUIState | null>(() => {
    if (!board) return null;
    const state = domainToPresentation(board, PROJ_SIZE);
    for (const v of Object.values(state.vertices)) v.isSelectable = true;
    for (const e of Object.values(state.edges)) e.isSelectable = true;
    return state;
  }, [board]);

  // Trade ports grouped into docks of 1-2 adjacent coastal vertices.
  const portGroups = useMemo(() => groupPortVertices(board), [board]);

  // Watching one encounter does not change the preference for later ones.
  const battleFocus = useBattleFocus();
  const cannonFocus = useCannonFocus();
  const wallGateFocus = useWallGateFocus();
  const focusOnBoard = gameRoom?.gameStatus === 'playing' || gameRoom?.gameStatus === 'finished';
  const encounter = focusOnBoard ? battleFocus ?? cannonFocus ?? wallGateFocus : null;
  const optional = encounter && !encounter.participant;
  const [override, setOverride] = useState<{ eventId: string; following: boolean } | null>(null);
  if (override && (override.eventId !== encounter?.eventId || override.following === followBattles)) {
    setOverride(null);
  }
  const following = override?.following ?? followBattles;
  const focus = optional && !following ? null : encounter;
  const shownSoldierIds = focus?.shownSoldierIds ?? null;

  // Soldiers grouped by vertex, then by owner (for count badges).
  const soldierGroups = useMemo(
    () => countSoldiersByVertexAndOwner(board, shownSoldierIds),
    [board, shownSoldierIds]
  );

  // Pan/zoom over the board's coordinate space (viewBox-based).
  const span = (BOARD_RADIUS * 2 + 1) * Math.sqrt(3);
  // The margin leaves room past the hex ring so the trade ports (which sit in
  // the water beyond the board edge) are not clipped by the viewBox.
  const baseSize = BOARD_VIEWBOX_MARGIN * PROJ_SIZE * span;
  // Once the game has started the map fills its container (no letterboxing) —
  // including after it ends, so the victory modal sits over the same board the
  // players were playing on. The waiting-room preview stays a fixed square.
  const liveBoard = gameRoom?.gameStatus === 'playing' || gameRoom?.gameStatus === 'finished';
  const {
    viewport,
    onPointerDown,
    onPointerLeave,
    onClickCapture,
    onSoldierPress,
    onCrewPress,
    onRobberPress,
    canDragBadge,
    draggableSoldierIds,
    robberTargetIds,
    selectRobberTarget,
    dragFeedback,
  } = useBoardGestures(svgRef, baseSize, liveBoard ? containerSize : null, base, sailingShipId ? null : pending?.robberMove ?? null);

  const { focusOn, restoreView, reset, zoomToFit, forgetView, lockOn, unlock, locked, setHomeCenter } = viewport;

  // Reset must return to the current map's center, not the origin: the
  // standard board is symmetric around (0,0), a customized map is not.
  useLayoutEffect(() => setHomeCenter(base), [setHomeCenter, base]);

  // The focus bar covers the bottom of the board: frame the focus in the area
  // above it. Only changes past a few pixels re-frame the camera (or the bar
  // going away), so small bar resizes don't jitter the lock.
  const measuredInset = useFocusBarInset(containerEl);
  const [barInset, setBarInset] = useState(0);
  if (measuredInset !== barInset && (measuredInset === 0 || Math.abs(measuredInset - barInset) > 8)) {
    setBarInset(measuredInset);
  }

  // Frame the encounter above the bar before paint; a viewer who stays
  // on the map retains their own camera and all the normal board pieces.
  const battleX = focus?.point.x;
  const battleY = focus?.point.y;
  // At zoom 1 the container's shorter side spans `baseSize`; zoom so the
  // focus's view size spans the shorter side of the area above the bar.
  const screenW = containerSize?.w ?? 0;
  const screenH = containerSize?.h ?? 0;
  const screenMin = Math.min(screenW, screenH);
  const fitPx = screenMin > 0 ? Math.max(1, Math.min(screenW, screenH - barInset)) : 1;
  // Never below the detail zoom: the board must draw its soldiers as
  // figures, at the same size as the focus layer's troops, not as badges.
  const battleZoom = Math.max(
    DETAIL_ZOOM_IN,
    (baseSize / (focus?.viewSize ?? baseSize)) * (screenMin > 0 ? fitPx / screenMin : 1)
  );
  useLayoutEffect(() => {
    if (battleX === undefined || battleY === undefined) {
      unlock();
      return;
    }
    lockOn({ x: battleX, y: battleY }, battleZoom, barInset);
    // A selection's bubbles would sit over the battle; lockOn already took
    // the pre-focus view as the one to return to, and restoreView is a
    // no-op while locked.
    setSelectedObject(null);
  }, [battleX, battleY, battleZoom, barInset, lockOn, unlock, setSelectedObject]);

  // Sail pick-mode: the reachable water vertices (within the ship's wind)
  // and the snap destination under the pointer — the closest legal vertex to
  // the cursor. One click commits the whole sail; there are no hop rings.
  const sailTargetPaths = useMemo(
    () => gameRoom && currentPlayer && sailingShipId && !currentPlayer.eliminated && liveBoard
      ? planShipSail(gameRoom, currentPlayer.name, sailingShipId).paths
      : null,
    [gameRoom, currentPlayer, sailingShipId, liveBoard],
  );
  // The pointer is not stored: only the snapped destination is, so a move
  // across empty water re-renders nothing. The planner runs once per pick
  // mode (above); the move handler just searches the prepared paths.
  const [snappedId, setSnappedId] = useState<string | null>(null);
  // A room update can outdate the snap before the pointer moves again.
  const snappedVertexId =
    snappedId && sailTargetPaths?.has(snappedId) && board?.vertices[snappedId] ? snappedId : null;
  /** While a ship is in pick mode, the pointer's board coordinates drive the
   *  snap: the closest legal destination within SAIL_SNAP_RADIUS. State only
   *  changes when the snapped vertex does, not on every pointer move. */
  const handleSailPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!sailingShipId || !board || !sailTargetPaths?.size) return;
      const next = sailSnapTarget(board, sailTargetPaths, mouseToSvgPoint(e, svgRef.current), SAIL_SNAP_RADIUS);
      setSnappedId((cur) => (cur === next ? cur : next));
    },
    [sailingShipId, board, sailTargetPaths]
  );
  // Entering pick mode zooms out to frame the ship with every reachable
  // vertex (once per ship — later room updates don't re-frame).
  const sailFittedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sailingShipId || !board) {
      sailFittedRef.current = null;
      setSnappedId(null);
      return;
    }
    if (!sailTargetPaths?.size) {
      setSelectedObject(null);
      return;
    }
    // A locked camera can't frame the sail; fit once the lock lifts.
    if (sailFittedRef.current === sailingShipId || locked) return;
    sailFittedRef.current = sailingShipId;
    const ship = board.ships[sailingShipId];
    const points = [...sailTargetPaths.keys()]
      .map((id) => board.vertices[id]?.position)
      .filter((p): p is { x: number; y: number } => !!p);
    if (ship) points.unshift(board.vertices[ship.vertexId]?.position ?? { x: 0, y: 0 });
    zoomToFit(points, SAIL_FIT_PADDING);
  }, [sailingShipId, board, sailTargetPaths, zoomToFit, setSelectedObject, locked]);

  /** Only the snapped destination commits the sail — one move, whole wind. */
  const commitSail = useCallback(
    (targetId: string) => {
      if (snappedVertexId !== targetId || !sailingShipId) return;
      // The server validates the whole path in one move; the client only
      // names the destination.
      moveShip(sailingShipId, targetId);
      forgetView(); // Keep the destination framed after a sail, not after a cancel.
      setSelectedObject(null);
    },
    [sailingShipId, snappedVertexId, moveShip, forgetView, setSelectedObject]
  );
  const handleBoardContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!sailingShipId) return;
      e.preventDefault();
      setSelectedObject(null);
    },
    [sailingShipId, setSelectedObject]
  );

  // Dismissing a selection or canceling a route restores the pre-focus view.
  useLayoutEffect(() => {
    if (!selectedObject) restoreView();
  }, [selectedObject, restoreView]);
  useOnEffect('boardFit', reset);

  // Inspect the spot unless the board is asking for a sail destination. While
  // a battle locks the camera the board selects nothing (its troops still
  // take their own clicks).
  const handleVertexClick = useCallback(
    (vertexId: string) => {
      if (sailingShipId) return;
      if (devArmed && onDevTarget) {
        onDevTarget({ vertexId });
        return;
      }
      if (locked) return;
      setSelectedObject({ type: 'vertex', id: vertexId });
      const v = base?.vertices[vertexId];
      if (v && liveBoard && soldierGroups.has(vertexId)) {
        focusOn(v.position, SELECT_FOCUS_ZOOM, PROJ_SIZE / 2);
      }
    },
    [setSelectedObject, base, liveBoard, soldierGroups, focusOn, sailingShipId, devArmed, onDevTarget, locked]
  );

  // Clicking a ship selects it (its bubbles offer Sail / Settle / Disembark).
  const handleShipClick = useCallback(
    (shipId: string) => {
      if (sailingShipId || locked) return;
      setSelectedObject({ type: 'ship', id: shipId });
      const ship = board?.ships[shipId];
      const v = ship ? base?.vertices[ship.vertexId] : null;
      if (v && liveBoard && board && troopsAboard(board, shipId).length) {
        focusOn(v.position, SELECT_FOCUS_ZOOM, PROJ_SIZE);
      }
    },
    [setSelectedObject, board, base, liveBoard, focusOn, sailingShipId, locked]
  );

  // A soldier badge opens the same troop view as its vertex.
  const handleSoldierSelect = useCallback(
    (obj: { type: 'vertex'; id: string }) => handleVertexClick(obj.id),
    [handleVertexClick]
  );

  // Map owner name -> chosen color so settlements/roads render in the
  // player's color. Memoized so the layer components (React.memo) get a
  // stable function reference and don't re-render on pan/zoom. Null-safe so it
  // can run before the early return below.
  const { colorOf } = usePlayers();

  // Owner -> color as a plain map, for the zoomed-in soldier sprites.
  const playerColors = useMemo(() => playerColorMap(gameRoom), [gameRoom]);

  // Soldier picking on the selected vertex (for the soldier action bubbles):
  // which of my soldiers there can be picked, and which are picked now.
  const selectedVertexId = selectedObject?.type === 'vertex' ? selectedObject.id : null;
  const pickableSoldierIds = useMemo(
    () => new Set(actableSoldierIds(gameRoom, currentPlayer?.name, selectedVertexId)),
    [gameRoom, currentPlayer?.name, selectedVertexId]
  );
  // Crew picking on the selected ship: which of my troops aboard that ship can
  // be picked (tapped on the crew panel), mirroring vertex soldier picking.
  const selectedShipId = selectedObject?.type === 'ship' ? selectedObject.id : null;
  const pickableCrewIds = useMemo(() => {
    if (!selectedShipId || !gameRoom?.board) return new Set<string>();
    const ship = gameRoom.board.ships[selectedShipId];
    if (!ship) return new Set<string>();
    return new Set(
      actableSoldierIds(gameRoom, currentPlayer?.name, ship.vertexId).filter(
        (id) => gameRoom.board?.soldiers[id]?.aboardShipId === selectedShipId
      )
    );
  }, [gameRoom, currentPlayer?.name, selectedShipId]);
  // Energy bolts on every soldier sprite that still has its action (my Action
  // phase only) — no vertex selection needed. Board-wide variant of
  // `actableSoldierIds`, so the selected vertex's pickable soldiers are
  // automatically included.
  const boltedSoldierIds = useMemo(
    () => new Set(actableSoldierIds(gameRoom, currentPlayer?.name)),
    [gameRoom, currentPlayer?.name]
  );
  const pickedSoldierIds = useMemo(() => new Set(selectedSoldierIds), [selectedSoldierIds]);
  const togglePickedSoldier = useCallback(
    (soldierId: string) =>
      setSelectedSoldierIds((prev) =>
        prev.includes(soldierId) ? prev.filter((id) => id !== soldierId) : [...prev, soldierId]
      ),
    [setSelectedSoldierIds]
  );

  // Layer the selection and owner colors onto the presentation. Memoized,
  // and unchanged nodes keep their identity across runs. Hover is paint-only
  // CSS (see index.css), so a hover never re-runs this projection.
  const layeredRef = useRef<BoardRenderState | null>(null);
  const layered = useMemo(() => {
    layeredRef.current =
      base && board
        ? layerBoardInteraction(base, board, selectedObject, colorOf, layeredRef.current ?? undefined)
        : null;
    return layeredRef.current;
  }, [base, board, selectedObject, colorOf]);

  const handleEdgeClick = useCallback(
    (edgeId: string) => {
      if (sailingShipId) return;
      if (devArmed && onDevTarget) {
        onDevTarget({ edgeId });
        return;
      }
      if (locked) return;
      setSelectedObject({ type: 'edge', id: edgeId });
    },
    [setSelectedObject, sailingShipId, devArmed, onDevTarget, locked]
  );

  const onRobberHover = useCallback(
    (hexId: string, hovering: boolean) => {
      if (hovering) hoveredRobberHex.set(hexId);
      // Ignore a stale leave: another hex may already be the current one.
      else if (hoveredRobberHex.getSnapshot() === hexId) hoveredRobberHex.set(null);
    },
    [hoveredRobberHex]
  );
  // Clicking the robber selects it: its Attack / Move bubbles open.
  const onRobberClick = useCallback(() => {
    if (sailingShipId || locked) return;
    const robberHex = board && Object.values(board.hexes).find((h) => h.robber);
    if (robberHex) setSelectedObject({ type: 'robber', id: robberHex.id });
  }, [board, setSelectedObject, sailingShipId, locked]);
  // Presentation assigns the Knight handoff to the board; selectors own
  // which vertices are legal targets.
  const spawnPending = !!pending?.knightSpawn;
  const spawnTargets = useMemo(() => {
    if (!board || !spawnPending || !currentPlayer) return [];
    return knightSpawnTargets(board, currentPlayer.name).map((id) => ({
      id,
      position: board.vertices[id].position,
    }));
  }, [board, spawnPending, currentPlayer]);

  // Setup coach: a suggested spot for my next settlement/road (null when off).
  const coach = useSetupCoach(board);
  // Drop the previous placement's selection when the coach advances.
  const coachTarget = coach?.targetId;
  useEffect(() => {
    if (coachTarget) setSelectedObject(null);
  }, [coachTarget, setSelectedObject]);

  // `board` is non-null whenever `base` is (the memo derives from it). This
  // early return must stay below every hook call above.
  if (!base || !gameRoom || !board || !layered) {
    return <div className="text-center text-ink-muted">Loading board...</div>;
  }
  const { vertices, edges, hexes } = layered;
  const robberHex = hexes.find((h) => h.hasRobber);

  // Waiting-room preview: a fixed-size square board (as before).
  // In-game: the svg fills its whole container and the view extends on the
  // longer side (see useBoardViewport), so the map is never letterboxed or
  // clipped top/bottom, and overlays sit directly on top of it.
  const naturalSize = BOARD_RENDER_MARGIN * hexSize * span;
  let renderSize = naturalSize;
  if (!liveBoard && containerSize && containerSize.w > 0 && containerSize.h > 0) {
    const scale = Math.min(containerSize.w / naturalSize, containerSize.h / naturalSize);
    const clampedScale = Math.max(BOARD_MIN_SCALE, Math.min(scale, BOARD_MAX_SCALE));
    renderSize = naturalSize * clampedScale;
  }

  return (
    <div className="w-full h-full flex flex-col">
      <div
        ref={setContainerEl}
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-starry-night starry-night-clipped"
      >
        {encounter && optional && (
          <Button
            size="sm"
            className="absolute right-3 z-30 min-h-11 min-w-[8.5rem]"
            style={{ bottom: barInset + 8 }}
            icon={following ? <MapIcon size={16} /> : <Focus size={16} />}
            onClick={() => setOverride({ eventId: encounter.eventId, following: !following })}
          >
            {following ? 'Return to map' : battleFocus ? 'View battle' : cannonFocus ? 'View shot' : 'View wall gate'}
          </Button>
        )}
        {!locked && <ResetControl dirty={viewport.dirty} reset={viewport.reset} />}
        <svg
          ref={svgRef}
          data-board-svg="true"
          width={liveBoard ? '100%' : renderSize}
          height={liveBoard ? '100%' : renderSize}
          viewBox={viewport.viewBox}
          style={{ touchAction: 'none', cursor: sailingShipId ? 'crosshair' : undefined }}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={onPointerDown}
          onPointerMove={sailingShipId ? handleSailPointerMove : undefined}
          onPointerLeave={onPointerLeave}
          onClickCapture={onClickCapture}
          onContextMenu={handleBoardContextMenu}
          onDoubleClick={viewport.onDoubleClick}
        >
          <PieceOutlineProvider>
            {/* Hex tiles layer (robber clickable; targets clickable while a
                robber move is pending) */}
            <HexLayer
              hexes={hexes}
              robberTargetIds={robberTargetIds}
              rollTotal={rollTotal}
              onRobberPointerDown={onRobberPress}
              onRobberClick={onRobberClick}
              onHexClick={selectRobberTarget}
              onRobberHover={onRobberHover}
            />

            {/* Edges layer */}
            <EdgeLayer edges={edges} onClick={handleEdgeClick} />
            {/* Trade ports (harbors): one icon per dock, with a little road
                to each of the 1-2 vertices it serves. */}
            <PortLayer portGroups={portGroups} />

            {/* Vertices (hit areas, dots) and the structures standing on
                them — walls, settlements and cities, depth-sorted together
                so the piece standing nearer the viewer draws on top. One
                component owns the vertex hover so a town highlights its
                dot across the two SVG passes. */}
            <VertexAndStructureLayer vertices={vertices} edges={edges} onClick={handleVertexClick} />

            {/* Build animations: piece pops/grow/smoke replayed from board
                diffs; cosmetic only, claims the real piece while playing. */}
            <BuildAnimationLayer base={base} colorOf={colorOf} edges={edges} />

            {/* Ships on their water vertices (above the vertex layer so a
                click reaches the ship first) and the soldier sprites/badges,
                the two detail-zoom consumers: subscribed to the detail flag,
                only this subtree swaps when the camera crosses the threshold.
                The hull covering a vertex is how the vertex's own options
                reach the player: the ship's bubble list carries them (see
                boardActions). */}
            <DetailLayers detail={viewport.detail}>
              {(detailed) => (
                <>
                  <ShipLayer
                    board={board}
                    selectedShipId={selectedObject?.type === 'ship' ? selectedObject.id : null}
                    colorOf={colorOf}
                    playerColors={playerColors}
                    detailed={detailed}
                    pickableSoldierIds={pickableCrewIds}
                    pickedSoldierIds={pickedSoldierIds}
                    boltedSoldierIds={boltedSoldierIds}
                    shownSoldierIds={shownSoldierIds}
                    onCrewClick={togglePickedSoldier}
                    onCrewDragStart={onCrewPress}
                    onClick={handleShipClick}
                  />

                  {/* Soldiers: count badges below DETAIL_ZOOM_IN; individual
                      soldier SVGs at or above that zoom. */}
                  {detailed ? (
                    <BoardSoldiers
                      board={board}
                      playerColors={playerColors}
                      onSelect={handleSoldierSelect}
                      selectedVertexId={selectedVertexId}
                      shownSoldierIds={shownSoldierIds}
                      pickableSoldierIds={pickableSoldierIds}
                      boltedSoldierIds={boltedSoldierIds}
                      draggableSoldierIds={draggableSoldierIds}
                      pickedSoldierIds={pickedSoldierIds}
                      onSoldierClick={togglePickedSoldier}
                      onSoldierDragStart={onSoldierPress}
                    />
                  ) : (
                    <SoldierBadges
                      soldierGroups={soldierGroups}
                      vertices={board.vertices}
                      colorOf={colorOf}
                      canDragSoldier={canDragBadge}
                      onDragStart={onSoldierPress}
                      onSelect={handleSoldierSelect}
                    />
                  )}
                </>
              )}
            </DetailLayers>

            {/* Drag feedback: drop-target rings and the cursor-following ghost */}
            <DragOverlays
              {...dragFeedback}
              vertices={board.vertices}
              colorOf={colorOf}
            />

            {/* Keep replay completion callbacks mounted even for viewers
                who stay on the map: the verdict waits for them. */}
            <g visibility={focus ? 'visible' : 'hidden'}>
              <BattleBoardLayer />
              <CannonBoardLayer />
            </g>

            {/* Knight spawn targets (pulsing rings), above the soldiers. */}
            {!sailingShipId && spawnTargets.length > 0 && <SpawnTargetLayer targets={spawnTargets} onSelect={handleVertexClick} />}

            {/* Sail pick-mode: a green tint on the vertex the pointer snaps
                to (the closest legal destination); clicking it commits the
                sail. No rings, no route preview — illegal spots never snap. */}
            {sailingShipId && snappedVertexId && (
              <>
                <circle
                  cx={board.vertices[snappedVertexId].position.x}
                  cy={board.vertices[snappedVertexId].position.y}
                  r={BOARD_VERTEX_SIZE * 3}
                  fill={C['board.checkSoft']}
                  fillOpacity={0.35}
                  stroke={C['board.check']}
                  strokeWidth={3}
                  pointerEvents="none"
                />
                {/* Invisible click target over the snapped vertex — the ship's
                    own sprite does not cover it, so the click lands here. */}
                <circle
                  cx={board.vertices[snappedVertexId].position.x}
                  cy={board.vertices[snappedVertexId].position.y}
                  r={BOARD_VERTEX_SIZE * 3}
                  fill="transparent"
                  role="button"
                  aria-label="Sail here"
                  style={{ cursor: 'pointer' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitSail(snappedVertexId);
                  }}
                />
              </>
            )}

            {/* "Move me" hint: the finger's tip sits on the drawn robber sprite
                (its box top), so the hint follows the robber wherever it stands
                and mid-drag it hides. */}
            {robberTargetIds && !dragFeedback.robberDrag && robberHex && (
              <PointerFinger
                at={{
                  x: robberHex.position.x,
                  y: robberSpriteBox(
                    robberHex.position.x,
                    robberHex.position.y,
                    PROJ_SIZE
                  ).y,
                }}
              />
            )}

            {/* Setup coach: a clickable ring + finger on a suggested spot, until
                its build bubble is open (the bubble then gets the finger). */}
            {coach && !coach.bubbleOpen && (
              <PointerFinger
                at={coach.at}
                label={coach.caption}
                onTargetClick={() =>
                  coach.key === 'settlement' ? handleVertexClick(coach.targetId) : handleEdgeClick(coach.targetId)
                }
              />
            )}

            {/* Robber's bag: dialog popup over the hovered robber (top layer so
                it isn't covered by the hexes). */}
            <RobberBagPopup hex={hexes.find((h) => h.id === robberHex?.id) ?? null} hoveredId={hoveredRobberHex} />
          </PieceOutlineProvider>
        </svg>
      </div>
    </div>
  );
};

export default BoardView;
