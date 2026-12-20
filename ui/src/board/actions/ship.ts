import React from 'react';
import {
  ShipObj,
  ShipSettlePrice,
  SoldierObj,
  planShipSail,
  troopsAboard,
} from 'common';
import { BubbleAction } from '../../components/board/ActionBubbles';
import { PriceText } from '../../utils/price';
import { BoardActionsInput } from './types';
import { BoardRules } from './rules';
import { choiceGroup, firstAllowed } from './helpers';

/** Human-readable kind of a troop, shared by the disembark and cannon menus. */
export function troopKindLabel(soldier: SoldierObj): string {
  if (soldier.type === 'cannon') return 'cannon';
  return soldier.injured ? 'injured soldier' : 'soldier';
}

/** The troops grouped into one chip per kind, in first-seen kind order. */
function groupTroopsByKind(troops: SoldierObj[]): SoldierObj[][] {
  const kinds = new Map<string, SoldierObj[]>();
  for (const s of troops) {
    const kind = troopKindLabel(s);
    const group = kinds.get(kind);
    if (group) group.push(s);
    else kinds.set(kind, [s]);
  }
  return [...kinds.values()];
}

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
    : groupTroopsByKind(troops);
  const choices: BubbleAction[] = chips.map((group) => {
    const kind = troopKindLabel(group[0]);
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
    family: 'movement',
    movementGroups: ['ships'],
  }, choices, { allowed: false, reason: 'No troops aboard' });
};

/**
 * Bubbles for a selected ship: sail it (pick-mode over reachable water
 * vertices), settle it as a coastal settlement in the Action phase, land
 * troops on the ship's vertex, plus the aboard soldiers' own group actions
 * (station/fire) produced by `soldierActions` on the ship's vertex.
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
  const sailed = room.turnState?.shipsMoved?.includes(ship.id);

  // Sail: enter the pick-mode — BoardView snaps the pointer to the closest
  // legal destination within the ship's wind and one click commits the sail.
  if (room.shipsEnabled && phase === 'Action') {
    actions.push({
      key: 'sail',
      icon: 'ship',
      label: 'Sail',
      costText: sailed ? 'Already sailed this phase' : wind > 0
        ? `Wind ${wind} · Select a reachable water vertex`
        : 'No wind this phase',
      check: planShipSail(room, me.name, ship.id).check,
      run: () => emit.setSailingShipId(ship.id),
      family: 'movement',
      movementGroups: ['ships'],
    });
  }

  // Convert to settlement: one Action-phase leaf — the ship settles on its
  // own shore vertex, gated by the shared check.
  if (room.shipsEnabled && phase === 'Action' && mine) {
    actions.push({
      key: 'convert',
      icon: 'settlement',
      label: 'Settle Ship',
      costText: React.createElement(PriceText, { price: ShipSettlePrice }),
      check: rules.convertShipCheck(ship.id, ship.vertexId),
      run: () => emit.convertShipToSettlement(ship.id, ship.vertexId),
      closeOnRun: true,
      family: 'other',
    });
  }

  // Disembark: each troop aboard lands on the ship's vertex (own turn,
  // Action phase — the rule check decides the rest).
  if (room.shipsEnabled && phase === 'Action' && crew.length > 0) {
    const own = crew.filter((s) => s.owner === me.name);
    if (own.length > 0) actions.push(disembarkAction(input, rules, own, ship.vertexId));
  }
  return actions;
};
