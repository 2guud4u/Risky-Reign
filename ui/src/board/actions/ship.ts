import React from 'react';
import {
  ShipObj,
  ShipSettlePrice,
  SoldierObj,
  adjacentVertexIds,
  isCoastVertex,
  planShipSail,
  troopsAboard,
} from 'common';
import { BubbleAction } from '../../components/board/ActionBubbles';
import { PriceText } from '../../utils/price';
import { directionAngleOf, directionOf } from '../../utils/direction';
import { BoardActionsInput } from './types';
import { BoardRules } from './rules';
import { choiceGroup, firstAllowed } from './helpers';

/**
 * The Disembark bubble for troops aboard a ship: one chip per picked troop
 * (the player taps individual crew sprites on the crew panel to pick them),
 * falling back to one chip per troop *kind* when nothing is picked. Troops
 * land on the ship's own vertex, so each chip lands that troop straight away.
 */
const disembarkAction = (
  { emit, selectedSoldierIds }: BoardActionsInput,
  rules: BoardRules,
  troops: SoldierObj[],
  landingAt: string,
): BubbleAction => {
  const picked = troops.filter((s) => selectedSoldierIds.includes(s.id));
  const chips: SoldierObj[][] = picked.length > 0
    ? picked.map((s) => [s])
    : (() => {
        const kinds = new Map<string, SoldierObj[]>();
        for (const s of troops) {
          const kind = s.type === 'cannon' ? 'cannon' : s.injured ? 'injured soldier' : 'soldier';
          const group = kinds.get(kind);
          if (group) group.push(s);
          else kinds.set(kind, [s]);
        }
        return [...kinds.values()];
      })();
  const choices: BubbleAction[] = chips.map((group) => {
    const kind = group[0].type === 'cannon' ? 'cannon' : group[0].injured ? 'injured soldier' : 'soldier';
    const { candidate: lander, check } = firstAllowed(group, (s) => rules.disembarkCheck(s.id, landingAt));
    return {
      key: `land-${group[0].id}`,
      icon: 'move' as const,
      label: group.length > 1 ? `Land ${kind} (${group.length})` : `Land ${kind}`,
      costText: '1 action',
      check,
      run: () => {
        if (lander) emit.disembarkSoldier(lander.id, landingAt);
      },
      pinned: true,
    };
  });
  return choiceGroup({
    key: 'disembark',
    icon: 'ship',
    label: `Disembark ${troops.length}`,
    costText: picked.length > 0 ? 'Land the picked troops' : 'Choose one troop to land',
    family: 'ship',
  }, choices, { allowed: false, reason: 'No troops aboard' });
};

/**
 * Bubbles for a selected ship: sail it (pick-mode over reachable water
 * vertices), convert it to a settlement in Build phase, land troops on the
 * ship's vertex, plus the aboard soldiers' own group actions (station/fire)
 * produced by `soldierActions` on the ship's vertex.
 */
export const shipActions = (
  input: BoardActionsInput,
  ship: ShipObj,
  rules: BoardRules
): BubbleAction[] => {
  const { room, board, me, emit } = input;
  const actions: BubbleAction[] = [];
  const phase = room.turnState?.phase;
  const crew = troopsAboard(board, ship.id);
  const mine = ship.ownerId === me.name;
  const wind = room.turnState?.shipSteps?.[ship.id] ?? 0;

  // Sail: enter the pick-mode — BoardView snaps the pointer to the closest
  // legal destination within the ship's wind and one click commits the sail.
  if (room.shipsEnabled && phase === 'Action') {
    actions.push({
      key: 'sail',
      icon: 'ship',
      label: 'Sail',
      costText: wind > 0
        ? `Wind ${wind} · hover a water vertex, click to sail`
        : 'Already sailed this phase',
      check: planShipSail(room, me.name, ship.id).check,
      run: () => emit.setSailingShipId(ship.id),
      family: 'ship',
    });
  }

  // Convert to settlement: one chip per legal coast vertex (the ship's own
  // or an adjacent one), gated by the shared check.
  if (room.shipsEnabled && phase === 'Build' && mine) {
    const from = board.vertices[ship.vertexId];
    const choices = [ship.vertexId, ...adjacentVertexIds(board, ship.vertexId)].flatMap((vid): BubbleAction[] => {
      if (!isCoastVertex(board, vid)) return [];
      const to = board.vertices[vid];
      const direction = from.id === vid ? undefined : directionOf(from, to);
      const check = rules.convertShipCheck(ship.id, vid);
      return [{
        key: `settle-${vid}`,
        icon: 'settlement',
        label: direction ? `Coast to the ${direction}` : 'Ship’s current spot',
        costText: React.createElement(PriceText, { price: ShipSettlePrice }),
        check,
        run: () => emit.convertShipToSettlement(ship.id, vid),
        closeOnRun: true,
        direction,
        angle: direction ? directionAngleOf(from, to) : undefined,
      }];
    });
    actions.push(choiceGroup({
      key: 'convert',
      icon: 'settlement',
      label: 'Settle Ship',
      costText: 'Choose a coast vertex',
      family: 'ship',
    }, choices, { allowed: false, reason: 'No coast vertex to settle on' }));
  }

  // Disembark: each troop aboard lands on the ship's vertex (own turn,
  // Action phase — the rule check decides the rest).
  if (room.shipsEnabled && phase === 'Action' && crew.length > 0) {
    const own = crew.filter((s) => s.owner === me.name);
    if (own.length > 0) actions.push(disembarkAction(input, rules, own, ship.vertexId));
  }
  return actions;
};
