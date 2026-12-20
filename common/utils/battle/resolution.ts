import type { BattlePairOutcome, BattleRoundPair, BattleState, SoldierBattleState } from '../../types/Logic';
import { sideOf } from './state';
import { activeSoldiersOf, allSoldiersRolled } from './rolls';

/**
 * Combat resolution logic for soldier battles: comparing rolled dice into
 * casualties, advancing the round, and moving injured survivors off the
 * battlefield when a battle ends.
 */

function pairOutcome(battle: BattleState, attacker: SoldierBattleState, defender: SoldierBattleState): BattlePairOutcome {
  const a = attacker.rollNum!;
  const d = defender.rollNum!;
  if (battle.robberFight) return a > d ? 'killDefender' : 'killAttacker';
  if (battle.injuredFight) return d > a ? 'escape' : 'killDefender';

  const atkCannon = attacker.soldier.type === 'cannon';
  const defCannon = defender.soldier.type === 'cannon';
  // The Warmonger's battles: the attacker wins ties (Rules.md "Warmonger").
  // Cannons never win ties — a tied pair always goes to the defender unless
  // the attacker holds The Warmonger. A Cannon never survives a lost roll;
  // any other loser is injured by a margin < 2.
  if (a > d || (a === d && battle.warmongerAttacker)) {
    return a - d >= 2 || defCannon ? 'killDefender' : 'injureDefender';
  }
  return d - a >= 2 || atkCannon ? 'killAttacker' : 'injureAttacker';
}

/** Order the scratch lists so record and casualty application use the same pairs. */
function pairRolls(
  battle: BattleState,
  attackers: SoldierBattleState[],
  defenders: SoldierBattleState[],
): BattleRoundPair[] {
  const order = (a: SoldierBattleState, b: SoldierBattleState) => b.rollNum! - a.rollNum!;
  attackers.sort(order);
  defenders.sort(order);
  const pairs: BattleRoundPair[] = [];
  const count = Math.min(attackers.length, defenders.length);
  for (let i = 0; i < count; i++) {
    const a = attackers[i];
    const d = defenders[i];
    pairs.push({ attackerId: a.soldier.id, defenderId: d.soldier.id, outcome: pairOutcome(battle, a, d) });
  }
  return pairs;
}

/** Resolve once, keeping the opening troops and their dice for returning viewers. */
export function resolveBattleRoundIfComplete(battle: BattleState): BattleState {
  if (battle.phase !== 'rolling' || !allSoldiersRolled(battle)) return battle;

  // Detach the committed troop poses from the board before applying casualties.
  const resolved: BattleState = { ...battle, states: structuredClone(battle.states), phase: 'betweenRounds' };
  const attackers = activeSoldiersOf(resolved, resolved.attacker);
  const defenders = activeSoldiersOf(resolved, resolved.defender);
  const pairs = pairRolls(resolved, attackers, defenders);
  resolved.resolvedRound = pairs;
  // A robber fight has its own payoff (applyRobberFightOutcome).
  if (!resolved.robberFight) {
    for (let i = 0; i < pairs.length; i++) {
      switch (pairs[i].outcome) {
        case 'killAttacker': attackers[i].dead = true; break;
        case 'injureAttacker': attackers[i].injured = true; break;
        case 'killDefender': defenders[i].dead = true; break;
        case 'injureDefender': defenders[i].injured = true; break;
      }
    }
  }
  return resolved;
}

/**
 * Legacy snapshots kept each roller and die, even after committing casualties.
 * A committed casualty leaves the troop `dead` but still carrying its die, so
 * pairing on `rollNum` alone would resurrect a dead troop into the round.
 */
export function restoreResolvedRound(battle: BattleState): void {
  if (battle.phase === 'rolling' || battle.resolvedRound) return;
  battle.resolvedRound = pairRolls(
    battle,
    sideOf(battle.states, battle.attacker).filter((s) => s.rollNum !== null && !s.dead),
    sideOf(battle.states, battle.defender).filter((s) => s.rollNum !== null && !s.dead),
  );
}
