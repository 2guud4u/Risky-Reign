import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { BoardUIState, PixelCoord } from 'common';
import { canDisembarkSoldier } from 'common';
import { asDomain } from '../board/actions/types';
import { movableSoldierIds, robberPlacementTargets, robberTargets, soldierMovesFrom } from '../board/selectors';
import type { SoldierMoveTarget } from '../board/selectors';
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

export type DropCandidate = {
  kind: 'robber' | 'soldier' | 'wallGate' | 'crew';
  id: string;
  position: PixelCoord;
};

type PreparedDrop = { candidates: readonly DropCandidate[] } & (
  | { kind: 'robber'; origin: PixelCoord | undefined }
  | ({ kind: 'soldier'; targets: SoldierMoveTarget[] } & SoldierDragState)
  | ({ kind: 'crew'; landing: PixelCoord; denial: string | null } & CrewDragState)
);
type Drag = {
  piece: Piece;
  prepare: (piece: Piece) => PreparedDrop | null;
  prepared: PreparedDrop | null;
};
const NO_SOLDIER_TARGETS: readonly SoldierMoveTarget[] = [];
const candidatePosition = (candidate: DropCandidate) => candidate.position;
const resolveDrop = (drop: PreparedDrop | null, at: PixelCoord) =>
  drop ? nearestWithin(drop.candidates, at, DROP_RADIUS, candidatePosition) : null;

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
  | { kind: 'piece'; contact: Contact; piece: Piece; drag: Drag | null }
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
  const { startPan, panTo, endMousePan, startPinch, pinchTo, ...viewport } = useBoardViewport(svgRef, baseSize, screen, !!base);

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

  const prepareDrop = useCallback((piece: Piece): PreparedDrop | null => {
    if (!board) return null;
    if (piece.kind === 'robber') {
      if (!base || piece.mode !== robber?.mode || piece.fromHexId !== robber.fromHexId) return null;
      const candidates: DropCandidate[] = [];
      for (const id of robber.ids) {
        const position = base.hexes[id]?.position;
        if (position) candidates.push({ kind: 'robber', id, position });
      }
      return { kind: 'robber', candidates, origin: base.hexes[piece.fromHexId]?.position };
    }
    if (!gameRoom || !currentPlayer || currentPlayer.eliminated) return null;
    if (piece.kind === 'crew') {
      const { soldierId, shipId, landingVertexId } = piece.crew;
      const soldier = board.soldiers[soldierId];
      const ship = board.ships[shipId];
      const landing = board.vertices[landingVertexId]?.position;
      if (soldier?.aboardShipId !== shipId || ship?.vertexId !== landingVertexId || !landing) return null;
      const { asRoom, asMe } = asDomain(gameRoom, currentPlayer);
      const check = canDisembarkSoldier(asRoom, asMe, soldierId, landingVertexId);
      return {
        kind: 'crew', ...piece.crew, art: troopArtKind(soldier), landing,
        candidates: check.allowed ? [{ kind: 'crew', id: landingVertexId, position: landing }] : [],
        denial: check.reason,
      };
    }
    const { soldierId, fromVertexId } = piece.soldier;
    if (!movable.has(soldierId) || board.soldiers[soldierId]?.vertexId !== fromVertexId) return null;
    const targets = soldierMovesFrom(gameRoom, currentPlayer.name, fromVertexId, [soldierId]);
    const candidates: DropCandidate[] = [];
    for (const { vertexId: id, kind } of targets) {
      const position = board.vertices[id]?.position;
      if (kind !== 'blocked' && position) candidates.push({ kind: kind === 'wallGate' ? kind : 'soldier', id, position });
    }
    return { kind: 'soldier', ...piece.soldier, candidates, targets };
  }, [base, board, currentPlayer, gameRoom, movable, robber]);

  const gesture = useRef<Gesture | null>(null);
  const consumedClick = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [activeDrop, setActiveDrop] = useState<DropCandidate | null>(null);
  const lastDrop = useRef<DropCandidate | null>(null);
  const updateActiveDrop = useCallback((next: DropCandidate | null) => {
    const previous = lastDrop.current;
    if (next === previous || (next && previous && next.kind === previous.kind && next.id === previous.id &&
        next.position.x === previous.position.x && next.position.y === previous.position.y)) return;
    lastDrop.current = next;
    setActiveDrop(next);
  }, []);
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
  // Reuse the synchronous preparation from the first move until the rule inputs change.
  const preparedDrop = useMemo(() => {
    if (!drag) return null;
    return drag.prepare === prepareDrop ? drag.prepared : prepareDrop(drag.piece);
  }, [drag, prepareDrop]);
  const targets = preparedDrop?.kind === 'soldier' ? preparedDrop.targets : NO_SOLDIER_TARGETS;
  const clearDrag = useCallback(() => {
    dragAt.current = null;
    setDrag(null);
    updateActiveDrop(null);
  }, [updateActiveDrop]);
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
      gesture.current = { kind: 'piece', contact, piece, drag: null };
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

  const finishGesture = useCallback((active: Gesture) => {
    gesture.current = null;
    if (active.kind !== 'board' || !active.pan?.active || active.contact.type !== 'mouse') return;
    endMousePan();
    const svg = svgRef.current;
    const { id } = active.contact;
    if (svg?.hasPointerCapture?.(id)) svg.releasePointerCapture(id);
  }, [svgRef, endMousePan]);

  const cancel = useCallback(() => {
    const active = gesture.current;
    if (!active) return;
    consumedClick.current = true;
    finishGesture(active);
    clearDrag();
  }, [clearDrag, finishGesture]);
  // A lock landing mid-gesture ends that gesture.
  useLayoutEffect(() => {
    if (locked) cancel();
  }, [locked, cancel]);

  useLayoutEffect(() => {
    const active = gesture.current;
    const at = dragAt.current;
    if (drag && drag.prepare !== prepareDrop && at && active?.kind === 'piece' && active.drag === drag) {
      updateActiveDrop(resolveDrop(preparedDrop, at));
    }
  }, [drag, prepareDrop, preparedDrop, updateActiveDrop]);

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

  useLayoutEffect(() => {
    const dropFor = (liveDrag: Drag) => liveDrag === drag ? preparedDrop
      : liveDrag.prepare === prepareDrop ? liveDrag.prepared : prepareDrop(liveDrag.piece);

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
        const wasActive = active.pan.active;
        active.pan = panTo(active.pan, e);
        active.contact.clientX = e.clientX;
        active.contact.clientY = e.clientY;
        if (!wasActive && active.pan.active) {
          consumedClick.current = true;
          if (active.contact.type === 'mouse') svgRef.current?.setPointerCapture?.(e.pointerId);
        }
        return;
      }
      if (Math.hypot(e.clientX - active.contact.clientX, e.clientY - active.contact.clientY) >= PAN_THRESHOLD) {
        consumedClick.current = true;
      }
      if (active.kind !== 'piece' || (!active.drag && !consumedClick.current)) return;
      const at = mouseToSvgPoint(e, svgRef.current);
      if (!at) return;
      dragAt.current = at;
      if (active.drag) {
        placeGhost();
      } else {
        active.drag = { piece: active.piece, prepare: prepareDrop, prepared: prepareDrop(active.piece) };
        setDrag(active.drag);
      }
      updateActiveDrop(resolveDrop(dropFor(active.drag), at));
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
      finishGesture(active);
      if (active.kind !== 'piece' || !active.drag) return;
      clearDrag();
      const from = mouseToSvgPoint(e, svgRef.current);
      if (!from || !board) return;
      const drop = dropFor(active.drag);
      if (!drop) return;
      const target = resolveDrop(drop, from);
      if (drop.kind === 'robber') {
        if (target) selectRobberTarget(target.id);
        // The ghost is figure-centered, so settle at the standing robber's figure center.
        const landing = target?.position ?? drop.origin;
        if (landing) setSettle({ kind: 'robber', from, to: robberFigureCenter(landing.x, landing.y, PROJ_SIZE) });
        return;
      }
      const { soldierId, ownerName, art } = drop;
      let to: PixelCoord | null;
      if (drop.kind === 'crew') {
        if (target) disembarkSoldier(soldierId, target.id);
        else if (drop.denial && Math.hypot(from.x - drop.landing.x, from.y - drop.landing.y) <= DROP_RADIUS) {
          showToast(drop.denial);
        }
        to = drop.landing;
      } else {
        const vertexAt = (id: string) => board.vertices[id]?.position ?? null;
        if (target) {
          moveSoldier(soldierId, target.id);
          // Crossing is pending, so don't show an optimistic landing.
          if (target.kind === 'wallGate') return;
        } else if (nearestWithin(Object.keys(board.vertices), from, DROP_RADIUS, vertexAt)) {
          showToast('Soldiers can only move along a road');
        }
        to = target?.position ?? vertexAt(drop.fromVertexId);
      }
      if (to) setSettle({ kind: 'soldier', from, to, color: currentPlayer?.name === ownerName ? currentPlayer.color : undefined, art });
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
    const svg = svgRef.current;
    const lostCapture = (e: PointerEvent) => {
      const active = gesture.current;
      if (e.target === svg && active?.kind === 'board' && active.pan?.active &&
          active.contact.type === 'mouse' && active.contact.id === e.pointerId) cancel();
    };
    svg?.addEventListener('lostpointercapture', lostCapture);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancelContact);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape);
    return () => {
      svg?.removeEventListener('lostpointercapture', lostCapture);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancelContact);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape);
    };
  }, [board, cancel, clearDrag, currentPlayer, disembarkSoldier, drag, finishGesture, moveSoldier, panTo, pinchTo, placeGhost, prepareDrop, preparedDrop, selectRobberTarget, setSelectedObject, showToast, startPan, svgRef, updateActiveDrop]);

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
      activeDrop,
      robberDrag: drag?.piece.kind === 'robber',
      ghostRef,
      settle,
      onSettleDone: clearSettle,
    },
  };
}
