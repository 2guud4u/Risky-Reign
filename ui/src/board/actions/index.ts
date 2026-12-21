import { useEffect } from 'react';
import { boardBusy, type PublicGameRoom } from 'common';
import { useGameActions, useGameState, useSelection } from '../../contexts/GameContext';
import { useSocket } from '../../contexts/SocketContext';
import { useSetupCoach } from '../../hooks/useSetupCoach';
import { actableSoldierIds } from '../selectors';
import { BubbleAction } from '../../components/board/ActionBubbles';
import {
  BoardActionEmit,
  BoardActionsInput,
  ResolvedSelection,
  resolveSelection,
} from './types';
import { makeRules } from './rules';
import { vertexBuildActions, edgeBuildActions } from './build';
import { soldierActions } from './soldier';
import { cannonActions } from './cannon';
import { robberActions } from './robber';
import { shipActions } from './ship';

export type { BoardActionEmit, BoardActionsInput } from './types';
export { resolveSelection } from './types';
export { nothingBuildable } from './rules';

function actableAtSelection(room: PublicGameRoom, playerName: string, selected: ResolvedSelection): string[] {
  if (selected.kind !== 'vertex' && selected.kind !== 'ship') return [];
  const vertexId = selected.kind === 'vertex' ? selected.vertex.id : selected.ship.vertexId;
  const shipId = selected.kind === 'ship' ? selected.ship.id : null;
  return actableSoldierIds(room, playerName, vertexId)
    .filter((id) => room.board?.soldiers[id]?.aboardShipId === shipId);
}

/**
 * The one action catalog: every bubble a selection can show, produced as
 * `BubbleAction` descriptors for `ActionBubbles`. All gates live here — the
 * spectate/selection gate (via `useBoardActions`), the per-action phase
 * checks, and the shared rule checks — so the descriptor is the single
 * source of truth for what's offered, greyed, or hidden.
 */
export function boardActions(input: BoardActionsInput): BubbleAction[] {
  const { board, room, me, selection } = input;
  if (me.eliminated || room.gameStatus === 'finished' || boardBusy(room)) return [];
  const selected = resolveSelection(board, selection);
  if (!selected) return [];
  const rules = makeRules(room, board, me);

  if (selected.kind === 'vertex') {
    const vertex = selected.vertex;
    const actableIds = actableAtSelection(room, me.name, selected);
    return [
      ...vertexBuildActions(input, vertex, rules),
      ...soldierActions(input, vertex, rules, actableIds),
      ...cannonActions(input, vertex, rules, actableIds),
    ];
  }
  if (selected.kind === 'edge') {
    return edgeBuildActions(input, selected.edge, rules);
  }
  if (selected.kind === 'ship') {
    const ship = selected.ship;
    const vertex = board.vertices[ship.vertexId];
    const crewIds = actableAtSelection(room, me.name, selected);
    const shipList: BubbleAction[] = [
      ...shipActions(input, ship, rules),
      // Ship selection commands only its crew, not the troops on the dock.
      ...(vertex
        ? [
            ...soldierActions(input, vertex, rules, crewIds),
            ...cannonActions(input, vertex, rules, crewIds),
          ]
        : []),
    ];
    if (!vertex) return shipList;
    // The hull covers its vertex, so the vertex's own options ride along in
    // the same list — in a vertex context, so the troops on the dock act as
    // troops (moves, heals, cannon orders), not as the ship's crew.
    const dockIds = actableSoldierIds(room, me.name, ship.vertexId).filter(
      (id) => board.soldiers[id]?.aboardShipId === null
    );
    const vertexInput: BoardActionsInput = { ...input, selection: { type: 'vertex', id: ship.vertexId } };
    return [
      ...shipList,
      ...vertexBuildActions(vertexInput, vertex, rules),
      ...soldierActions(vertexInput, vertex, rules, dockIds, ':dock'),
      ...cannonActions(vertexInput, vertex, rules, dockIds),
    ];
  }
  return robberActions(input, selected.robberHexId, rules);
}

/**
 * The hook form of `boardActions`: wires the contexts, owns the "a newly
 * selected vertex starts with every actable soldier picked" effect, and
 * reports the `resetKey` (selection identity) that collapses an expanded
 * bubble when the selection or turn step changes. Returns null when there is nothing to
 * show — no room/board, spectating, or a stale selection.
 */
export function useBoardActions(): { actions: BubbleAction[]; resetKey: string; sailing: boolean } | null {
  const { gameRoom, currentPlayer } = useGameState();
  const { selectedObject, selectedSoldierIds, sailingShipId } = useSelection();
  const { setSelectedSoldierIds, setSailingShipId } = useGameActions();
  const socket = useSocket();
  const coach = useSetupCoach(gameRoom?.board ?? null);

  const board = gameRoom?.board;
  const selected = board && selectedObject ? resolveSelection(board, selectedObject) : null;
  const vertexId = selected?.kind === 'vertex' ? selected.vertex.id : null;
  const playerName = currentPlayer?.name;
  // Pre-pick target: the selected vertex — or, for a ship, its own vertex:
  // the hull covers that corner and the vertex's options ride the ship's
  // list, so the troops there (crew and dock) start picked like a vertex
  // selection would.
  const prePickVertexId = vertexId ?? (selected?.kind === 'ship' ? selected.ship.vertexId : null);
  const actableIds = selected && prePickVertexId && gameRoom && playerName
    ? vertexId
      ? actableAtSelection(gameRoom, playerName, selected)
      : actableSoldierIds(gameRoom, playerName, prePickVertexId)
    : [];
  const canPick = actableIds.length > 0;

  // Pre-pick on a new land selection or when troops there can act again.
  // Ordinary room updates keep the player's picks; spent troops drop out
  // of the action group without unpicking the remaining troops.
  useEffect(() => {
    if (!prePickVertexId || !playerName) return;
    setSelectedSoldierIds(actableIds);
    return () => setSelectedSoldierIds([]);
    // The picks belong to the selection, not the changing actableIds array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prePickVertexId, playerName, gameRoom?.id, canPick]);

  if (!board || !gameRoom || !currentPlayer || !selectedObject || !selected) return null;
  const sailing = selected.kind === 'ship' && sailingShipId === selected.ship.id;
  const selectionId = selected.kind === 'robber' ? selected.robberHexId : selectedObject.id;
  const { phase, player } = gameRoom.turnState;
  const resetKey = JSON.stringify([gameRoom.id, selected.kind, selectionId, phase, player, sailing, boardBusy(gameRoom)]);
  if (sailing) return { actions: [], resetKey, sailing };

  const emit: BoardActionEmit = {
    buildSettlement: socket.buildSettlement,
    buildRoad: socket.buildRoad,
    upgradeSettlementToCity: socket.upgradeSettlementToCity,
    recruitSoldier: socket.recruitSoldier,
    moveSoldier: socket.moveSoldier,
    crossWall: socket.crossWall,
    healSoldier: socket.healSoldier,
    startAttack: socket.startAttack,
    captureSettlement: socket.captureSettlement,
    fightRobber: socket.fightRobber,
    moveRobberAfterWin: socket.moveRobberAfterWin,
    playDevelopmentCard: socket.playDevelopmentCard,
    chooseKnightEffect: socket.chooseKnightEffect,
    knightSpawnSoldier: socket.knightSpawnSoldier,
    setSelectedSoldierIds,
    upgradeCannon: socket.upgradeCannon,
    downgradeCannon: socket.downgradeCannon,
    stationCannon: socket.stationCannon,
    unstationCannon: socket.unstationCannon,
    cannonAttack: socket.cannonAttack,
    cannonSplash: socket.cannonSplash,
    cannonAttackWall: socket.cannonAttackWall,
    upgradeRoadToWall: socket.upgradeRoadToWall,
    buildShip: socket.buildShip,
    embarkSoldier: socket.embarkSoldier,
    disembarkSoldier: socket.disembarkSoldier,
    convertShipToSettlement: socket.convertShipToSettlement,
    setSailingShipId,
  };
  const actions = boardActions({
    board,
    room: gameRoom,
    me: currentPlayer,
    selection: selectedObject,
    selectedSoldierIds,
    coachKey: coach?.key ?? null,
    emit,
  });
  return { actions, resetKey, sailing };
}
