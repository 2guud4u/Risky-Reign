import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { BoardUIState, PixelCoord } from 'common';
import { isCoastVertex } from 'common';
import { movableSoldierIds, robberPlacementTargets, robberTargets, soldierMovesFrom } from '../board/selectors';
import type { TroopArtKind } from '../utils/garrisonFormation';
import { DROP_THRESHOLD_FRACTION, PAN_THRESHOLD, PROJ_SIZE } from '../constants';
import { useGameActions, useGameState, useSelection } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import type { DragSettle, SoldierDragState } from '../types/board';
import { mouseToSvgPoint, nearestWithin } from '../utils/boardInteraction';
import { robberFigureCenter } from '../utils/hex';
import { troopArtKind } from '../utils/garrisonFormation';
import type { GestureTouch, PanGesture, PinchGesture } from '../utils/viewportGestures';
import { useBoardViewport } from './useBoardViewport';

const DROP_RADIUS = PROJ_SIZE * DROP_THRESHOLD_FRACTION;

type RobberMove = 'place' | 'afterWin';
type Piece =
  | { kind: 'soldier'; soldier: SoldierDragState }
  | { kind: 'crew'; crew: CrewDragState }
  | { kind: 'robber'; mode: RobberMove; fromHexId: string };

/** A crew member dragged off a ship: the ship it rides and its landing vertex. */
export interface CrewDragState {
  soldierId: string;
  ownerName: string;
  shipId: string;
  /** The ship's own vertex — the only legal landing spot (a coast vertex). */
  landingVertexId: string;
  /** The dragged crew member's sprite kind, so the ghost matches its look. */
  art: TroopArtKind;
}
type Contact = GestureTouch & { id: number; type: string };
type Gesture =
  | { kind: 'piece'; contact: Contact; piece: Piece; moved: boolean }
  | { kind: 'board'; contact: Contact; pan: PanGesture | null }
  | { kind: 'pinch'; first: Contact; second: Contact; pinch: PinchGesture };

/** A press belongs to either a piece or the camera. Renderers supply hit
 * identity, not eligibility or event precedence; both zoom levels use the
 * same soldier choices. A completed gesture consumes its compatibility click. */
export function useBoardGestures(
  svgRef: RefObject<SVGSVGElement>,
  baseSize: number,
  screen: { w: number; h: number } | null,
  base: BoardUIState | null,
  robberMove: RobberMove | null
) {
  const { gameRoom, currentPlayer } = useGameState();
  const { sailingShipId } = useSelection();
  const { setSelectedObject, showToast } = useGameActions();
  const { moveSoldier, moveRobber, moveRobberAfterWin, disembarkSoldier } = useSocket();
  const board = gameRoom?.board;
  const playerName = currentPlayer?.eliminated ? undefined : currentPlayer?.name;
  const { startPan, panTo, startPinch, pinchTo, ...viewport } = useBoardViewport(svgRef, baseSize, screen, !!base);

  const { movable, badgeChoices } = useMemo(() => {
    const ids = sailingShipId ? [] : movableSoldierIds(gameRoom, playerName);
    const choices = new Map<string, string>();
    if (board) {
      for (const id of ids) {
        const { vertexId } = board.soldiers[id];
        if (!choices.has(vertexId)) choices.set(vertexId, id);
      }
    }
    return { movable: new Set(ids), badgeChoices: choices };
  }, [board, gameRoom, playerName, sailingShipId]);

  const robber = useMemo(() => {
    if (!robberMove || !board || !base) return null;
    const fromHexId = robberMove === 'afterWin'
      ? gameRoom?.robberDefeatedBy?.fromHexId
      : Object.values(base.hexes).find((hex) => hex.hasRobber)?.id;
    const ids = robberMove === 'afterWin'
      ? (fromHexId ? robberTargets(board, fromHexId) : [])
      : robberPlacementTargets(board);
    return { mode: robberMove, fromHexId, ids: new Set(ids) };
  }, [base, board, gameRoom?.robberDefeatedBy?.fromHexId, robberMove]);

  const selectRobberTarget = useCallback((id: string) => {
    if (!robber?.ids.has(id)) return;
    if (robber.mode === 'afterWin') moveRobberAfterWin(id);
    else moveRobber(id);
    setSelectedObject(null);
  }, [robber, moveRobber, moveRobberAfterWin, setSelectedObject]);

  const gesture = useRef<Gesture | null>(null);
  const consumedClick = useRef(false);
  const [drag, setDrag] = useState<{ piece: Piece } | null>(null);
  // The dragged piece's ghost follows the pointer outside React: the gesture
  // writes its position straight onto the element.
  const ghostEl = useRef<SVGGElement | null>(null);
  const dragAt = useRef<PixelCoord | null>(null);
  const placeGhost = useCallback(() => {
    const at = dragAt.current;
    if (at) ghostEl.current?.setAttribute('transform', `translate(${at.x} ${at.y})`);
  }, []);
  const ghostRef = useCallback((el: SVGGElement | null) => {
    ghostEl.current = el;
    placeGhost();
  }, [placeGhost]);
  const [settle, setSettle] = useState<DragSettle | null>(null);
  const soldierDrag = drag?.piece.kind === 'soldier' ? drag.piece.soldier : null;
  const crewDrag = drag?.piece.kind === 'crew' ? drag.piece.crew : null;
  const targets = useMemo(() => soldierDrag && gameRoom && playerName
    ? soldierMovesFrom(gameRoom, playerName, soldierDrag.fromVertexId, [soldierDrag.soldierId])
    : [], [gameRoom, playerName, soldierDrag]);
  const clearSettle = useCallback(() => setSettle(null), []);

  const { locked } = viewport;
  const begin = useCallback((e: ReactPointerEvent, piece?: Piece) => {
    if (e.button !== 0) return;
    if (locked) {
      // The camera is pinned (a battle): no pan, pinch or piece drag, and a
      // stale consumed flag must not swallow the click on battle troops.
      consumedClick.current = false;
      return;
    }
    const previous = gesture.current;
    if (previous) {
      // A second touch can promote a pan, but never take over a piece.
      if (previous.kind === 'board' && previous.contact.type === 'touch' &&
          e.pointerType === 'touch' && previous.contact.id !== e.pointerId) {
        const second = { id: e.pointerId, type: e.pointerType, clientX: e.clientX, clientY: e.clientY };
        gesture.current = { kind: 'pinch', first: previous.contact, second, pinch: startPinch(previous.contact, second) };
        consumedClick.current = true;
      }
      return;
    }
    if (e.isPrimary === false) return;
    consumedClick.current = false;
    const contact = { id: e.pointerId, type: e.pointerType, clientX: e.clientX, clientY: e.clientY };
    if (piece) {
      gesture.current = { kind: 'piece', contact, piece, moved: false };
    } else {
      // Map controls such as a Dock or sail ring are mouse click targets.
      // A touch can still pan off them, as it can off any other board art.
      const tapOnly = e.pointerType !== 'touch' && e.target instanceof Element && e.target.closest('[role="button"]');
      gesture.current = { kind: 'board', contact, pan: tapOnly ? null : startPan(e) };
    }
  }, [locked, startPan, startPinch]);

  const onPointerDown = useCallback((e: ReactPointerEvent) => begin(e), [begin]);
  const canDragBadge = useCallback((ownerName: string, vertexId: string) => (
    ownerName === playerName && badgeChoices.has(vertexId)
  ), [playerName, badgeChoices]);

  const onSoldierPress = useCallback((e: ReactPointerEvent, ownerName: string, vertexId: string, soldierId?: string) => {
    if (gesture.current || !board || ownerName !== playerName) return;
    const id = soldierId ?? badgeChoices.get(vertexId);
    if (!id || !movable.has(id) || board.soldiers[id]?.vertexId !== vertexId) return;
    begin(e, { kind: 'soldier', soldier: { soldierId: id, ownerName, fromVertexId: vertexId, art: troopArtKind(board.soldiers[id]) } });
  }, [begin, board, playerName, badgeChoices, movable]);

  /** Press a crew sprite on the ship's crew panel: drag it off onto the
   *  ship's own coast vertex to disembark. */
  const onCrewPress = useCallback((e: ReactPointerEvent, ownerName: string, soldierId: string) => {
    if (gesture.current || !board || ownerName !== playerName) return;
    const soldier = board.soldiers[soldierId];
    if (!soldier || soldier.aboardShipId === null) return;
    const ship = board.ships[soldier.aboardShipId];
    if (!ship) return;
    begin(e, {
      kind: 'crew',
      crew: { soldierId, ownerName, shipId: ship.id, landingVertexId: ship.vertexId, art: troopArtKind(soldier) },
    });
  }, [begin, board, playerName]);

  const onRobberPress = useCallback((e: ReactPointerEvent) => {
    if (robber?.fromHexId && !gesture.current) begin(e, { kind: 'robber', mode: robber.mode, fromHexId: robber.fromHexId });
  }, [begin, robber]);

  const cancel = useCallback(() => {
    if (!gesture.current) return;
    gesture.current = null;
    consumedClick.current = true;
    setDrag(null);
  }, []);
  // A lock landing mid-gesture ends that gesture.
  useEffect(() => {
    if (locked) cancel();
  }, [locked, cancel]);

  const onPointerLeave = useCallback((e: ReactPointerEvent) => {
    const active = gesture.current;
    if (active?.kind === 'piece' && active.contact.id === e.pointerId) cancel();
  }, [cancel]);

  const onClickCapture = useCallback((e: ReactMouseEvent) => {
    if (e.detail > 0 && consumedClick.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const active = gesture.current;
      if (!active) return;
      if (active.kind === 'pinch') {
        const contact = active.first.id === e.pointerId ? active.first : active.second.id === e.pointerId ? active.second : null;
        if (!contact) return;
        contact.clientX = e.clientX;
        contact.clientY = e.clientY;
        active.pinch = pinchTo(active.pinch, active.first, active.second);
        return;
      }
      if (active.contact.id !== e.pointerId) return;
      if (active.kind === 'board' && active.pan) {
        active.pan = panTo(active.pan, e);
        active.contact.clientX = e.clientX;
        active.contact.clientY = e.clientY;
        if (active.pan.active) consumedClick.current = true;
        return;
      }
      if (Math.hypot(e.clientX - active.contact.clientX, e.clientY - active.contact.clientY) >= PAN_THRESHOLD) {
        consumedClick.current = true;
      }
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
    };

    const release = (e: PointerEvent) => {
      const active = gesture.current;
      if (!active) return;
      if (active.kind === 'pinch') {
        const remaining = active.first.id === e.pointerId ? active.second : active.second.id === e.pointerId ? active.first : null;
        if (remaining) gesture.current = { kind: 'board', contact: remaining, pan: startPan(remaining) };
        return;
      }
      if (active.contact.id !== e.pointerId) return;
      gesture.current = null;
      if (active.kind !== 'piece' || !active.moved) return;
      setDrag(null);
      const from = mouseToSvgPoint(e, svgRef.current);
      if (!from || !board) return;
      const piece = active.piece;
      if (piece.kind === 'robber') {
        if (piece.mode !== robber?.mode || piece.fromHexId !== robber.fromHexId || !base) return;
        const id = nearestWithin(robber.ids, from, DROP_RADIUS, (hexId) => base.hexes[hexId]?.position ?? null);
        if (id) selectRobberTarget(id);
        // The ghost is figure-centered, so it must land on the standing robber's
        // figure center (not the hex center) — no pop when the real robber takes over.
        const landing = base.hexes[id ?? robber.fromHexId]?.position;
        if (landing) setSettle({ kind: 'robber', from, to: robberFigureCenter(landing.x, landing.y, PROJ_SIZE) });
        return;
      }
      if (piece.kind === 'crew') {
        const { soldierId, shipId, landingVertexId, ownerName } = piece.crew;
        const soldier = board.soldiers[soldierId];
        if (!soldier || soldier.aboardShipId !== shipId) return;
        // The only legal drop is the ship's own coast vertex; anywhere else
        // (open water, another vertex) is refused with the rule's reason.
        const ship = board.ships[shipId];
        const at = nearestWithin([landingVertexId], from, DROP_RADIUS, (id) => board.vertices[id]?.position ?? null);
        if (at === landingVertexId && ship && isCoastVertex(board, ship.vertexId)) {
          disembarkSoldier(soldierId, landingVertexId);
        } else if (at) {
          showToast('The ship must be at the coast to unload');
        }
        const to = board.vertices[landingVertexId]?.position;
        if (to) setSettle({ kind: 'soldier', from, to, color: currentPlayer?.name === ownerName ? currentPlayer.color : undefined, art: troopArtKind(soldier) });
        return;
      }
      const { soldierId, fromVertexId, ownerName } = piece.soldier;
      if (!gameRoom || !playerName || !movable.has(soldierId) || board.soldiers[soldierId]?.vertexId !== fromVertexId) return;
      const vertexAt = (id: string) => board.vertices[id]?.position ?? null;
      const target = nearestWithin(
        soldierMovesFrom(gameRoom, playerName, fromVertexId, [soldierId]),
        from, DROP_RADIUS, (choice) => choice.kind === 'blocked' ? null : vertexAt(choice.vertexId),
      );
      if (target) {
        moveSoldier(soldierId, target.vertexId);
        // Crossing is pending, so don't show an optimistic landing.
        if (target.kind === 'wallGate') return;
      } else if (nearestWithin(Object.keys(board.vertices), from, DROP_RADIUS, vertexAt)) {
        showToast('Soldiers can only move along a road');
      }
      const to = vertexAt(target?.vertexId ?? fromVertexId);
      if (to) setSettle({ kind: 'soldier', from, to, color: currentPlayer?.name === ownerName ? currentPlayer.color : undefined, art: piece.soldier.art });
    };

    const cancelContact = (e: PointerEvent) => {
      const active = gesture.current;
      if (!active) return;
      if (active.kind === 'pinch' ? active.first.id === e.pointerId || active.second.id === e.pointerId : active.contact.id === e.pointerId) cancel();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      cancel();
      setSelectedObject(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancelContact);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancelContact);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape);
    };
  }, [base, board, cancel, currentPlayer, disembarkSoldier, gameRoom, movable, moveSoldier, panTo, pinchTo, placeGhost, playerName, robber, selectRobberTarget, setSelectedObject, showToast, startPan, svgRef]);

  return {
    viewport,
    onPointerDown,
    onPointerLeave,
    onClickCapture,
    onSoldierPress,
    onCrewPress,
    onRobberPress,
    canDragBadge,
    draggableSoldierIds: movable,
    robberTargetIds: robber?.ids ?? null,
    selectRobberTarget,
    dragFeedback: {
      drag: soldierDrag,
      crewDrag,
      targets,
      robberDrag: drag?.piece.kind === 'robber',
      ghostRef,
      settle,
      onSettleDone: clearSettle,
    },
  };
}
