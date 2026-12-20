import type { BuildCheck, VertexNode } from 'common';
import type { BubbleAction, BubbleActionSpec } from '../../components/board/ActionBubbles';
import { BoardActionsInput, ALLOWED } from './types';
import { BoardRules } from './rules';

/**
 * The soldier group a selection commands. A land selection acts on exactly
 * the picked actable soldiers; a ship selection commands its crew — the ids
 * the player picked on the crew panel, falling back to the whole actable
 * crew when nothing is picked yet.
 */
export function groupIds(
  onShip: boolean,
  pickedIds: string[],
  actableIds: string[],
  predicate?: (id: string) => boolean
): string[] {
  const eligible = (ids: string[]) => ids.filter((id) => !predicate || predicate(id));
  if (!onShip) return eligible(pickedIds.filter((id) => actableIds.includes(id)));
  const picked = pickedIds.filter((id) => actableIds.includes(id));
  return eligible(picked.length > 0 ? picked : actableIds);
}

/**
 * The "first eligible wins" result used across the catalog: the first
 * candidate whose check allows it, plus the check to report on the bubble —
 * that candidate's when one exists, otherwise the first candidate's reason
 * (or `fallback` when there are no candidates at all).
 */
export function firstAllowed<T>(
  candidates: T[],
  runCheck: (candidate: T) => BuildCheck,
  fallback: BuildCheck = { allowed: false, reason: 'Nothing can do that' }
): { candidate: T | null; check: BuildCheck } {
  let firstCheck: BuildCheck | undefined;
  for (const candidate of candidates) {
    const check = runCheck(candidate);
    if (check.allowed) return { candidate, check };
    firstCheck ??= check;
  }
  return { candidate: null, check: firstCheck ?? fallback };
}

/**
 * A menu is available when it has at least one usable choice. When blocked,
 * report the first choice's reason, or the supplied reason for an empty menu.
 */
export function choiceGroup(
  base: BubbleActionSpec,
  choices: BubbleAction[],
  fallback: BuildCheck
): BubbleAction {
  const anyEligible = choices.some((c) => c.check.allowed);
  return {
    ...base,
    check: anyEligible ? ALLOWED : choices[0]?.check ?? fallback,
    choices,
  };
}

/**
 * The per-defender attack menu shared by every group that can attack: one
 * choice chip per enemy owner with troops on this vertex, committing only
 * the healthy picked attackers. `key` keeps the bubble unique when both
 * unit kinds can offer it on the same vertex; `ownerFilter` restricts the
 * chips to the owners this group can actually fight (the cannon duel covers
 * cannon rivals only).
 */
export function attackMenu(
  input: BoardActionsInput,
  vertex: VertexNode,
  rules: BoardRules,
  group: string[],
  key = 'attack',
  ownerFilter?: (owner: string) => boolean,
): BubbleAction | null {
  const { room, board, me, emit } = input;
  const enemyOwners = new Set<string>();
  for (const soldier of Object.values(board.soldiers)) {
    if (soldier.vertexId === vertex.id && soldier.owner !== me.name && (!ownerFilter || ownerFilter(soldier.owner))) {
      enemyOwners.add(soldier.owner);
    }
  }
  if (enemyOwners.size === 0) return null;
  const attackers = group.filter((id) => !board.soldiers[id].injured);
  const choices: BubbleAction[] = [...enemyOwners].map((defender) => {
    const check = rules.attackCheck(attackers.length > 0 ? attackers : group, vertex.id, defender);
    return {
      key: `attack-${defender}`,
      icon: 'attack',
      label: defender,
      costText: '1 action per attacker',
      check,
      run: () => emit.startAttack(attackers, vertex.id, defender),
      color: room.players.find((p) => p.name === defender)?.color,
    };
  });
  const heldBack = group.length - attackers.length;
  return choiceGroup(
    {
      key,
      icon: 'attack',
      label: attackers.length > 0 ? `Attack with ${attackers.length}` : 'Attack',
      costText:
        heldBack > 0
          ? `Choose a rival — ${heldBack} injured ${heldBack === 1 ? 'troop stays' : 'troops stay'} behind`
          : 'Choose a rival',
      family: 'combat',
    },
    choices,
    { allowed: false, reason: 'No enemy to attack here' }
  );
}
