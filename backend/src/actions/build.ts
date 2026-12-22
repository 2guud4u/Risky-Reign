/**
 * Build actions: settlements (incl. setup cities), roads (incl. free
 * Road-Building roads), city upgrades, soldier recruitment. The check half
 * comes from common's validators; the apply half (payment, piece creation,
 * per-turn tracking, undo entries, setup auto-advance) lives here beside it
 * so each action is the whole rule.
 */
import {
  addPrice,
  applyPayouts,
  canBuildRoadOn,
  canBuildSettlementAt,
  canPlaceSetupCityAt,
  canRecruitSoldierAt,
  canUpgradeSettlementToCity,
  CityPrice,
  isSecondSetupRound,
  refundSoldierAction,
  RoadPrice,
  SettlementPrice,
  SOLDIERS_DISABLED,
  setupSettlementPayouts,
  SoldierPrice,
  subtractPrice,
} from 'common';
import type { Board, GameRoom, Player, UndoRules } from 'common';
import { advanceTurn } from '../turn';
import type { ActionEntry } from '../dispatch';
import { fail } from './shared';
import { freezeWhileBusy } from './boardFreeze';

const newSoldier = (owner: string, vertexId: string) => ({
  id: `soldier_${Date.now()}_${Math.random().toString(36).slice(2)}`,
  owner,
  injured: false,
  vertexId,
  type: 'infantry' as const,
  stationed: true,
  aboardShipId: null,
});

/** Setup auto-advance: both pieces placed ⇒ the next setup turn begins. */
function advanceIfSetupComplete(room: Parameters<typeof advanceTurn>[0]): void {
  const t = room.turnState;
  if (t.phase === 'SetUp' && t.placedSettlement && t.placedRoad) advanceTurn(room);
}

export const BUILD_ACTIONS: Record<string, ActionEntry> = freezeWhileBusy({
  buildSettlement: {
    run: (room: GameRoom, player: Player, { vertexId, asCity }: { roomId: string; vertexId: string; asCity?: boolean }) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;
      const placeAsCity = asCity === true;

      const check = placeAsCity
        ? canPlaceSetupCityAt(board, turnState, player.name, vertexId, room.setupCities)
        : canBuildSettlementAt(board, turnState, player.name, vertexId, player.resources);
      if (!check.allowed) return fail(check.reason ?? 'Cannot build settlement here');

      if (turnState.phase === 'Build') {
        player.resources = subtractPrice(player.resources, SettlementPrice);
      }
      // Second setup round: the new settlement grants one of each resource
      // from its adjacent hexes (standard Catan starting resources).
      const setupGrant =
        turnState.phase === 'SetUp' &&
        isSecondSetupRound(turnState.offset, turnState.playerOrder.length)
          ? setupSettlementPayouts(board, vertexId, player.name)
          : [];
      applyPayouts(room.players, setupGrant);

      const vertex = board.vertices[vertexId];
      const newSettlementId = `s_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      board.settlements[newSettlementId] = {
        id: newSettlementId,
        vertexId,
        ownerId: player.name,
        originalOwner: player.name,
        level: placeAsCity ? 'city' : 'settlement',
        builtAt: Date.now(),
      };
      vertex.settlementId = newSettlementId;

      // Garrison it: a settlement brings one soldier, a city one more. With
      // the soldier toggle off nothing is garrisoned — the settlement still
      // costs what it costs and still scores.
      const soldierIds: string[] = [];
      if (room.soldiersEnabled) {
        for (let i = 0; i < (placeAsCity ? 2 : 1); i++) {
          const s = newSoldier(player.name, vertexId);
          board.soldiers[s.id] = s;
          turnState.soldiersCreatedThisTurn.push(s.id);
          turnState.soldiersActedThisTurn.push(s.id);
          soldierIds.push(s.id);
        }
      }

      turnState.placedSettlement = true;
      turnState.undoLog.push({
        kind: 'buildSettlement',
        settlementId: newSettlementId,
        ...(soldierIds[0] ? { soldierId: soldierIds[0] } : {}),
        vertexId,
        paid: turnState.phase === 'Build',
      });

      advanceIfSetupComplete(room);
    },
  },

  buildRoad: {
    run: (room: GameRoom, player: Player, { edgeId }: { roomId: string; edgeId: string }) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      // A free road from a played Road Building card skips the resource cost.
      const usingFreeRoad = player.freeRoadsLeft > 0;
      const check = canBuildRoadOn(
        board,
        turnState,
        player.name,
        edgeId,
        player.resources,
        usingFreeRoad
      );
      if (!check.allowed) return fail(check.reason ?? 'Cannot build road here');

      if (usingFreeRoad) {
        player.freeRoadsLeft--;
      } else if (turnState.phase === 'Build') {
        player.resources = subtractPrice(player.resources, RoadPrice);
      }
      const edge = board.edges[edgeId];
      const newRoadId = `r_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      board.roads[newRoadId] = {
        id: newRoadId,
        edgeId,
        ownerId: player.name,
        builtAt: Date.now(),
        isWall: false,
      };
      // `vertex.roadIds` is the board's fixed edge adjacency (edge ids) — a
      // road is just `edge.roadId`, so the vertices need no update.
      edge.roadId = newRoadId;

      turnState.placedRoad = true;
      turnState.undoLog.push({
        kind: 'buildRoad',
        roadId: newRoadId,
        edgeId,
        paid: turnState.phase === 'Build' && !usingFreeRoad,
        usedFreeRoad: usingFreeRoad,
      });

      advanceIfSetupComplete(room);
    },
  },

  upgradeSettlementToCity: {
    run: (room: GameRoom, player: Player, { vertexId }: { roomId: string; vertexId: string }) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      const check = canUpgradeSettlementToCity(
        board,
        turnState,
        player.name,
        vertexId,
        player.resources
      );
      if (!check.allowed) return fail(check.reason ?? 'Cannot upgrade settlement to city');

      player.resources = subtractPrice(player.resources, CityPrice);
      const vertex = board.vertices[vertexId];
      if (vertex?.settlementId) {
        const settlement = board.settlements[vertex.settlementId];
        if (settlement) settlement.level = 'city';
      }

      // Spawn an additional soldier garrisoned on the upgraded city.
      let soldierId: string | undefined;
      if (room.soldiersEnabled) {
        const s = newSoldier(player.name, vertexId);
        board.soldiers[s.id] = s;
        turnState.soldiersCreatedThisTurn.push(s.id);
        turnState.soldiersActedThisTurn.push(s.id);
        soldierId = s.id;
      }

      turnState.undoLog.push({
        kind: 'upgradeCity',
        settlementId: vertex?.settlementId ?? '',
        ...(soldierId ? { soldierId } : {}),
      });
    },
  },

  recruitSoldier: {
    run: (room: GameRoom, player: Player, { vertexId }: { roomId: string; vertexId: string }) => {
      const board = room.board;
      if (!board) return fail('Game board is not available');
      const turnState = room.turnState;

      const check = canRecruitSoldierAt(
        board,
        turnState,
        player.name,
        vertexId,
        player.resources
      );
      if (!check.allowed) return fail(check.reason ?? 'Cannot recruit soldier here');
      // Refused before anything is paid: a disabled game never takes the wood
      // and wheat for a soldier that will not exist.
      if (!room.soldiersEnabled) return fail(SOLDIERS_DISABLED);

      player.resources = subtractPrice(player.resources, SoldierPrice);
      const s = newSoldier(player.name, vertexId);
      board.soldiers[s.id] = s;
      // Track so it cannot move/attack this turn (Rules.md line 24), and a
      // fresh recruit has already used its action for this phase.
      turnState.soldiersCreatedThisTurn.push(s.id);
      turnState.soldiersActedThisTurn.push(s.id);

      turnState.undoLog.push({ kind: 'recruitSoldier', soldierId: s.id });
    },
  },
}, ['buildSettlement', 'buildRoad', 'upgradeSettlementToCity', 'recruitSoldier']);

function removeSpawnedSoldier(room: GameRoom, board: Board, soldierId: string | undefined): void {
  if (!soldierId) return;
  delete board.soldiers[soldierId];
  const turn = room.turnState;
  turn.soldiersCreatedThisTurn = turn.soldiersCreatedThisTurn.filter((id) => id !== soldierId);
  refundSoldierAction(turn, soldierId);
}

export const BUILD_UNDO: Pick<UndoRules, 'buildSettlement' | 'buildRoad' | 'upgradeCity' | 'recruitSoldier'> = {
  buildSettlement: {
    phase: 'Build',
    reverse: (room, board, player, entry) => {
      if (entry.paid) player.resources = addPrice(player.resources, SettlementPrice);
      delete board.settlements[entry.settlementId];
      const vertex = board.vertices[entry.vertexId];
      if (vertex?.settlementId === entry.settlementId) vertex.settlementId = null;
      removeSpawnedSoldier(room, board, entry.soldierId);
    },
  },
  buildRoad: {
    phase: 'Build',
    reverse: (_room, board, player, entry) => {
      if (entry.usedFreeRoad) player.freeRoadsLeft += 1;
      else if (entry.paid) player.resources = addPrice(player.resources, RoadPrice);
      delete board.roads[entry.roadId];
      // Removing the road leaves the edge and vertex adjacency intact.
      const edge = board.edges[entry.edgeId];
      if (edge?.roadId === entry.roadId) edge.roadId = null;
    },
  },
  upgradeCity: {
    phase: 'Build',
    reverse: (room, board, player, entry) => {
      player.resources = addPrice(player.resources, CityPrice);
      const settlement = board.settlements[entry.settlementId];
      if (settlement) settlement.level = 'settlement';
      removeSpawnedSoldier(room, board, entry.soldierId);
    },
  },
  recruitSoldier: {
    phase: 'Action',
    reverse: (room, board, player, entry) => {
      player.resources = addPrice(player.resources, SoldierPrice);
      removeSpawnedSoldier(room, board, entry.soldierId);
    },
  },
};
