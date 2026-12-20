import {
  BattlePairOutcome,
  BattlePhase,
  BattleState,
  PixelCoord,
  SoldierObj,
  SoldierBattleState,
  activeSoldiersOf,
  MAX_PER_ROUND,
} from 'common';
import type { Fight, FightTroop } from '../components/battle/FightStage';
import { DiceMatch, TroopSlot } from '../types/battleModal';
import {
  COL_W,
  FIGHT_GAP,
  ROW_H,
  SIDE_COL_MAX,
  SIDE_OFFSET,
} from '../constants';
import { C } from '../theme';

/** Fallback colour for a troop icon whose owner has no mapped colour. */
export const FALLBACK_OWNER_COLOR = C['board.fallback'];

/** The clash line spans at least this many rows so it stays visible. */
const MIN_CLASH_LINE_ROWS = 2;

/**
 * Whether this round's casualty is still pending removal from the formation:
 * a troop that rolled this round (rollNum set) keeps its opening pose and
 * clash-line slot until the attacker clicks "continue battle" — in
 * 'betweenRounds' as well as 'finished', so the duel explains the result
 * before the sprite changes. Only this round's rollers are affected;
 * prior-round casualties and reserves keep their committed state.
 */
export const isPending = (s: SoldierBattleState, phase: BattlePhase): boolean =>
  phase !== 'rolling' && s.rollNum !== null;

/** Effective dead flag for display, hiding pending casualties. */
export const effDead = (s: SoldierBattleState, phase: BattlePhase): boolean =>
  !isPending(s, phase) && s.dead;

/**
 * Effective injured flag for display, hiding pending casualties. A troop that
 * entered the fight already injured (an injured-fight defender) stays injured
 * the whole time — rolling must not make it "get up".
 */
export const effInjured = (s: SoldierBattleState, phase: BattlePhase): boolean =>
  s.injured && (!isPending(s, phase) || s.soldier.injured);

/** Die flight info for the layout: whose number is hidden in the air. */
export interface DiceFlight {
  /** Roll ids (rollIdFor) whose die is still in the air. */
  flyingIds: ReadonlySet<string>;
  /** A die is in the air somewhere: front-line poses hold at the opening state. */
  trayBusy: boolean;
}

/**
 * Lay out one side's troops. Troops in the fight (rolled, not injured) line up
 * on the center clash line, ordered by revealed roll (highest on top; an
 * airborne die ranks as unrolled). Troops that have not rolled yet, plus
 * casualties still pending removal (see isPending) and injured troops (out of
 * the fight, Rule 28), sit in a waiting line of vertical columns of up to
 * SIDE_COL_MAX troops (a second column sits just behind the first if there
 * are more); unrolled troops go in the front column so the ones that still
 * need to roll are easy to see and click. Pending front-line casualties hold
 * their opening pose while `dice.trayBusy` — the post-hit pose (×, injured)
 * and reserve placement only follow the verdict replay, on the next round.
 * The battle window's minimap is enlarged to fit these lines.
 */
export function layoutSide(
  center: PixelCoord,
  side: SoldierBattleState[],
  isAttacker: boolean,
  phase: BattlePhase,
  isInjuredFightDefender = false,
  dice?: DiceFlight
): TroopSlot[] {
  const sign = isAttacker ? -1 : 1;
  // The active front line: the first MAX_PER_ROUND standing troops, chosen
  // from the real side: a pending casualty keeps formation membership until
  // its verdict replays. In an injured fight the defender's troops are
  // already injured but still fight (they roll), so they count as standing.
  const standing = side.filter(
    (s) => !effDead(s, phase) && (isInjuredFightDefender || !effInjured(s, phase))
  );
  const frontLine = standing.slice(0, MAX_PER_ROUND);
  const frontLineIds = new Set(frontLine.map((s) => s.soldier.id));
  // The rest: beyond the front line, plus settled casualties.
  const rest = side.filter((s) => !frontLineIds.has(s.soldier.id));

  const slots: TroopSlot[] = [];
  const nCols = Math.max(1, Math.ceil(rest.length / SIDE_COL_MAX));
  rest.forEach((s, i) => {
    const col = Math.floor(i / SIDE_COL_MAX); // front col = 0 (nearest center)
    const row = i % SIDE_COL_MAX;
    // Front column sits closest to the center; deeper columns sit further out.
    const depthOffset = (col - (nCols - 1) / 2) * COL_W;
    slots.push({
      x: center.x + sign * (SIDE_OFFSET + sign * depthOffset),
      y: center.y + (row - (SIDE_COL_MAX - 1) / 2) * ROW_H,
      s,
    });
  });
  // The front line: pre-lined up in the center (clash line). Revealed rolls
  // order by number (highest on top); an airborne die sorts as unrolled and
  // unrolled troops keep their position order below. The real roll is never
  // erased — this only chooses the visible ranking.
  const visibleRoll = (s: SoldierBattleState): number | null =>
    dice?.flyingIds.has(s.soldier.id) ? null : s.rollNum;
  const orderedFrontLine = [...frontLine].sort((a, b) => {
    const aRolled = visibleRoll(a) !== null;
    const bRolled = visibleRoll(b) !== null;
    if (aRolled && bRolled) return visibleRoll(b)! - visibleRoll(a)!;
    if (aRolled) return -1; // revealed troops first
    if (bRolled) return 1;
    return 0; // both unrolled: keep position order
  });
  orderedFrontLine.forEach((s, i) => {
    // The lineup stands at FIGHT_GAP — the same spot the fight replay
    // animates from — before, during, and after the round, so the troops
    // never shuffle their spacing between the roll and its resolution.
    const lineGap = FIGHT_GAP;
    // While a die flies, a pending casualty holds its opening pose so the
    // duel is what reveals the hit. Identity is preserved on every rolling
    // -phase slot: membership checks compare by object identity.
    let shown = s;
    if (phase !== 'rolling' && dice?.trayBusy && isPending(s, phase)) {
      const dead = effDead(s, phase);
      const injured = effInjured(s, phase);
      if (dead !== s.dead || injured !== s.injured) shown = { ...s, dead, injured };
    }
    slots.push({
      x: center.x + sign * lineGap,
      y: center.y + (i - (MAX_PER_ROUND - 1) / 2) * ROW_H,
      s: shown,
    });
  });
  return slots;
}

/** Troops still fighting this round: rolled and not dead/injured (pending-aware). */
const countInFight = (
  soldiers: SoldierBattleState[],
  phase: BattlePhase,
  injuredFightDefender: boolean
): number =>
  soldiers.filter(
    (s) => s.rollNum !== null && !effDead(s, phase) && (injuredFightDefender || !effInjured(s, phase))
  ).length;

/**
 * Pixel height of the center clash line. It spans only the troops in the
 * fight (at most MAX_PER_ROUND per side), not the waiting side line.
 */
export function clashLineSpread(battle: BattleState, phase: BattlePhase): number {
  const atkInFight = countInFight(battle.states[battle.attacker]?.soldiers ?? [], phase, false);
  const defInFight = countInFight(
    battle.states[battle.defender]?.soldiers ?? [],
    phase,
    !!battle.injuredFight
  );
  return Math.max(atkInFight, defInFight, MIN_CLASH_LINE_ROWS) * ROW_H;
}

/**
 * Who still needs to roll this round (by real owner). Only counts troops in
 * the active front line — reserves beyond MAX_PER_ROUND don't roll yet.
 */
export function computeWaitingLines(battle: BattleState, phase: BattlePhase): string[] {
  const waitingLines: string[] = [];
  if (phase === 'rolling') {
    const owners = new Set<string>();
    for (const side of Object.values(battle.states)) {
      for (const s of side.soldiers) owners.add(s.soldier.owner);
    }
    for (const name of owners) {
      let n = 0;
      for (const sideName of Object.keys(battle.states)) {
        for (const s of activeSoldiersOf(battle, sideName)) {
          if (s.soldier.owner === name && s.rollNum === null) n++;
        }
      }
      if (n > 0) waitingLines.push(`${name} (${n})`);
    }
  }
  return waitingLines;
}

const ROUND_LABELS: Record<BattlePairOutcome, [string, string]> = {
  killAttacker: ['Attacker killed', 'text-clay'],
  injureAttacker: ['Attacker injured', 'text-gold'],
  killDefender: ['Defender killed', 'text-clay'],
  injureDefender: ['Defender injured', 'text-gold'],
  escape: ['Defender escapes', 'text-sky'],
};

type RoundMatch = DiceMatch & {
  attacker: SoldierObj;
  defender: SoldierObj;
  outcome: BattlePairOutcome;
  sack: boolean;
};

/** Read the committed opponents and verdicts, never re-pair a finished round. */
export function presentBattleRound(battle: BattleState): RoundMatch[] {
  const matchup: RoundMatch[] = [];
  if (!battle.resolvedRound) return matchup;
  const attackers = battle.states[battle.attacker]?.soldiers;
  const defenders = battle.states[battle.defender]?.soldiers;
  for (const { attackerId, defenderId, outcome } of battle.resolvedRound) {
    const attacker = attackers?.find((s) => s.soldier.id === attackerId);
    const defender = defenders?.find((s) => s.soldier.id === defenderId);
    if (attacker?.rollNum == null || defender?.rollNum == null) continue;
    const [text, cls] = ROUND_LABELS[outcome];
    matchup.push({
      a: attacker.rollNum, d: defender.rollNum, text, cls, outcome,
      attacker: attacker.soldier, defender: defender.soldier,
      sack: !!battle.robberFight && outcome === 'killDefender',
    });
  }
  return matchup;
}

/** The arena's immutable opening frame: poses and row positions travel together. */
export function computeRoundReplay(
  matchup: readonly RoundMatch[],
  attackerSlots: TroopSlot[],
  defenderSlots: TroopSlot[],
  center: PixelCoord,
  colors: Record<string, string>
) {
  if (!matchup.length) return null;
  const troopOf = (soldier: SoldierObj, roll: number): FightTroop => {
    const kind = soldier.owner === 'Robber' ? 'robber'
      : soldier.type === 'cannon' ? (soldier.stationed ? 'cannonStationed' : 'cannonUnstationed')
      : soldier.injured ? 'injured' : 'soldier';
    return { id: soldier.id, kind, color: colors[soldier.owner] ?? FALLBACK_OWNER_COLOR, roll };
  };
  const fights: Fight[] = matchup.map(({ a, d, attacker, defender, outcome, sack }) => ({
    attacker: troopOf(attacker, a), defender: troopOf(defender, d), outcome, sack,
  }));

  const hiddenIds = new Set<string>();
  fights.forEach((fight, i) => {
    const { attacker, defender } = fight;
    if (attacker.id) hiddenIds.add(attacker.id);
    if (defender.id) hiddenIds.add(defender.id);
    const slot = attackerSlots.find((s) => s.s.soldier.id === attacker.id)
      ?? defenderSlots.find((s) => s.s.soldier.id === defender.id);
    fight.rowY = slot?.y ?? center.y + (i - (fights.length - 1) / 2) * ROW_H;
  });
  return { fights, hiddenIds, x: center.x };
}
