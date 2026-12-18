import type { VertexNode } from 'common';
import {
  HealSoldierAmount,
  HealSoldierResources,
  shipsAt,
} from 'common';
import { BubbleAction } from '../../components/board/ActionBubbles';
import { RESOURCE_ICONS } from '../../utils/resourceIcons';
import { directionAngleOf, directionOf } from '../../utils/direction';
import { soldierMovesFrom } from '../selectors';
import { BoardActionsInput, ALLOWED } from './types';
import { firstAllowed, choiceGroup, attackMenu } from './helpers';
import { BoardRules } from './rules';

/**
 * Soldier group bubbles for a vertex. The group is the player's soldiers
 * picked by tapping them on the map (`selectedSoldierIds`); selecting a
 * vertex pre-picks every soldier there that can still act (that effect lives
 * in `useBoardActions`). Each bubble appears only when it is relevant here —
 * an injured soldier is picked (heal), road-connected neighbors exist
 * (move), enemy troops are here (attack, one chip per enemy player), a
 * foreign settlement is here (capture), the robber is next door (robber) —
 * and is greyed with the backend's reason when the group can't do it.
 */
export const soldierActions = (
  input: BoardActionsInput,
  vertex: VertexNode,
  rules: BoardRules,
  actableIds: string[],
  /** Suffix for bubble keys when a second soldier group rides along (a ship
   *  selection lists its crew and the troops on its dock separately). */
  keySuffix = ''
): BubbleAction[] => {
  const { room, board, me, emit } = input;
  const actions: BubbleAction[] = [];

  const onLand = input.selection.type === 'vertex';
  const onShip = input.selection.type === 'ship';
  // A land selection pre-picks every actable soldier; a ship selection commands
  // the crew the player picked on the crew panel (falling back to the whole
  // crew when nothing is picked yet, matching the old ship behavior).
  const shipPicked = onShip
    ? input.selectedSoldierIds.filter((id) => actableIds.includes(id))
    : [];
  const group = (onLand
    ? input.selectedSoldierIds.filter((id) => actableIds.includes(id))
    : onShip && shipPicked.length > 0
      ? shipPicked
      : actableIds
  ).filter((id) => board.soldiers[id]?.type !== 'cannon');
  // A land selection can pick individual sprites. A ship commands its crew —
  // the toggle covers soldiers only, cannons are picked via cannonActions.
  const soldierIds = actableIds.filter((id) => board.soldiers[id]?.type !== 'cannon');
  // Whether any picked cannon joins the attack — on land the pick list holds
  // both kinds; a ship selection's pick list also carries the crew cannons,
  // so check the picked ids directly. Then `cannonActions`' combined bubble
  // covers this vertex and the infantry-only menu here would be a second,
  // weaker copy of the same offer.
  const noCannonPicked = input.selectedSoldierIds.every(
    (id) => board.soldiers[id]?.type !== 'cannon'
  );
  if ((onLand || onShip) && soldierIds.length >= 2) {
    const allSelected = group.length === soldierIds.length;
    actions.push({
      key: `toggle-select-all-soldiers${keySuffix}`,
      icon: allSelected ? 'user' : 'users',
      label: allSelected ? 'Pick none' : `Pick all ${soldierIds.length}`,
      costText: '',
      check: ALLOWED,
      run: () => emit.setSelectedSoldierIds(allSelected ? [] : soldierIds),
      instant: true,
      family: 'other',
    });
  }

  if (group.length === 0) return actions;

  // Heal: one bubble that splits into one choice per resource (Wheat /
  // Sheep); healing runs for every picked injured soldier.
  const injured = group.filter((id) => board.soldiers[id]?.injured);
  if (injured.length > 0) {
    const choices: BubbleAction[] = HealSoldierResources.map((payWith) => {
      const have = me.resources[payWith] ?? 0;
      const needed = injured.length * HealSoldierAmount;
      const ruleCheck =
        injured.map((id) => rules.healSoldierCheck(id, payWith)).find((c) => !c.allowed) ?? ALLOWED;
      const check =
        have < needed
          ? { allowed: false, reason: `Need ${needed} ${payWith} to heal ${injured.length}` }
          : ruleCheck;
      return {
        key: `heal-${payWith}`,
        icon: RESOURCE_ICONS[payWith],
        label: `Heal ${injured.length} with ${payWith}`,
        costText: `${needed} ${payWith}`,
        check,
        run: () => {
          for (const id of injured) emit.healSoldier(id, payWith);
        },
        pinned: true,
      };
    });
    // Show both payment choices, including why a payment isn't available.
    actions.push(
      choiceGroup(
        {
          key: 'heal',
          icon: 'heal',
          label: `Heal ${injured.length}`,
          costText: `${HealSoldierAmount} each (pick resource)`,
          family: 'other',
        },
        choices,
        { allowed: false, reason: 'Nothing to heal with' }
      )
    );
  }

  // The compass pill presents the same live movement decisions as drag.
  const landSoldiers = group.filter((id) => board.soldiers[id]?.aboardShipId === null);
  if (landSoldiers.length > 0) {
    const seen = new Set<string>();
    const choices: BubbleAction[] = [];
    for (const destination of soldierMovesFrom(room, me.name, vertex.id, landSoldiers)) {
      const target = board.vertices[destination.vertexId];
      const direction = directionOf(vertex, target);
      if (seen.has(direction)) continue;
      seen.add(direction);
      const blocked = destination.kind === 'blocked';
      const gate = destination.kind === 'wallGate';
      choices.push({
        key: `move-${direction.toLowerCase()}`,
        icon: 'move',
        label: gate ? `Attempt Wall gate to ${direction}`
          : blocked ? `Move ${direction}`
          : `Move ${destination.soldierIds.length} to ${direction}`,
        costText: gate ? '1 soldier · pick a number' : '1 action each',
        check: blocked ? { allowed: false, reason: destination.reason } : ALLOWED,
        run: () => {
          if (destination.kind === 'blocked') return;
          for (const id of destination.soldierIds) emit.moveSoldier(id, destination.vertexId);
        },
        direction,
        angle: directionAngleOf(vertex, target),
      });
    }
    actions.push(
      choiceGroup(
        {
          key: 'move',
          icon: 'move',
          label: `Move ${landSoldiers.length}`,
          costText: 'Pick a direction',
          family: 'movement',
          movementGroups: ['infantry'],
        },
        choices,
        // No road out of this vertex means no direction at all to offer.
        { allowed: false, reason: 'No road leads out of here' }
      )
    );
  }

  // Attack: the shared per-defender menu (healthy picks fight; injured stay).
  // A ship's crew fights from the ship's own vertex. When a picked cannon is
  // selected, `cannonActions` offers the combined cannon + infantry bubble
  // instead — offering both would be two identical menus.
  if ((onLand || onShip) && noCannonPicked) {
    const attack = attackMenu(input, vertex, rules, group);
    if (attack) actions.push(attack);
  }

  // Capture: a settlement/city here that isn't yours. A capture takes one
  // soldier, so the first picked soldier that may capture goes.
  const settlement = vertex.settlementId ? board.settlements[vertex.settlementId] : null;
  if (onLand && settlement && settlement.ownerId !== me.name) {
    const capturer = firstAllowed(group, (id) => rules.captureCheck(id, vertex.id));
    actions.push({
      key: 'capture',
      icon: 'capture',
      label: `Capture ${settlement.level}`,
      costText: 'Uses 1 soldier’s action',
      check: capturer.check,
      run: () => {
        if (!capturer.candidate) return;
        emit.captureSettlement(capturer.candidate, vertex.id);
      },
      family: 'combat',
    });
  }

  // Robber: a 1v1 fight, so the first picked soldier that may fight goes.
  if (onLand && vertex.hexIds.some((id) => board.hexes[id]?.robber)) {
    const fighter = firstAllowed(group, (id) => rules.fightRobberCheck(id, vertex.id));
    actions.push({
      key: 'robber',
      icon: 'robber',
      label: 'Fight the robber',
      costText: 'Uses 1 soldier’s action',
      check: fighter.check,
      run: () => {
        if (!fighter.candidate) return;
        emit.fightRobber(fighter.candidate, vertex.id);
      },
      family: 'combat',
    });
  }

  // Board ship: a picked soldier on foot boards a ship docked on this very
  // vertex. Stacked ships each get their own bubble (yours, or an empty one —
  // boarding claims it).
  if (room.shipsEnabled && onLand) {
    const docked = shipsAt(board, vertex.id);
    for (const ship of docked) {
      const checks = group.map((id) => ({ id, check: rules.embarkCheck(id, ship.id) }));
      const boarders = checks.filter(({ check }) => check.allowed);
      actions.push({
        key: docked.length > 1 ? `embark-${ship.id}` : 'embark',
        icon: 'ship',
        // With rivals stacked here the label says whose hull you'd board.
        label:
          docked.length > 1
            ? `Board ${ship.ownerId} (${boarders.length})`
            : boarders.length > 1
              ? `Board Ship (${boarders.length})`
              : 'Board Ship',
        costText: '1 action each',
        check: boarders[0]?.check ?? checks[0].check,
        run: () => {
          for (const { id } of boarders) emit.embarkSoldier(id, ship.id);
        },
        family: 'movement',
        movementGroups: ['infantry', 'ships'],
      });
    }
  }

  return actions;
};
