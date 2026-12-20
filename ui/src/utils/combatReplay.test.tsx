import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
  applyFireRangedShot, applyRollCannonShot, applyRoundCasualties, resolveBattleRoundIfComplete,
  type BattleState, type Board, type GameRoom, type Player, type SoldierObj,
} from 'common';
import { computeShotTargets, useCombatReducedMotion, useCombatReplay } from './combatReplay';
import Button from '../components/ui/Button';
import { computeRoundReplay, layoutSide, presentBattleRound } from './battleModal';
import type { TroopSlot } from '../types/battleModal';
import { FIGHT_GAP, ROW_H, SIDE_OFFSET } from '../constants';

const rollIdFor = (battle: BattleState, soldierId: string) =>
  `battle:${battle.vertexId}:${battle.round}:${soldierId}`;

/** Build one side's committed troops: rolls null = unrolled, in line order. */
const troops = (prefix: string, owner: string, rolls: (number | null)[]) =>
  rolls.map((rollNum, i) => ({
    soldier: { ...soldier(`${prefix}-${i}`, false), owner },
    rollNum, injured: false, dead: false,
  }));

/** The clash-line pose of one troop at (x, y), or null when it's not there. */
const poseAt = (
  slots: TroopSlot[],
  id: string
): { dead: boolean; injured: boolean; rollNum: number | null } | null => {
  const slot = slots.find((sl) => sl.s.soldier.id === id);
  return slot && Math.abs(slot.x) === FIGHT_GAP
    ? { dead: slot.s.dead, injured: slot.s.injured, rollNum: slot.s.rollNum }
    : null;
};

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const soldier = (id: string, injured: boolean, type: SoldierObj['type'] = 'infantry'): SoldierObj => ({
  id, owner: 'Defender', injured, type, stationed: false, vertexId: 'target', aboardShipId: null,
});

function ReplayProbe({ round, pose }: { round: number | null; pose: string }) {
  const reduce = useCombatReducedMotion();
  const replay = useCombatReplay(round, !reduce, () => pose);
  return replay ? <Button onClick={replay.onDone}>{replay.input}</Button> : <span>Dice and verdict</span>;
}

describe('combat replay', () => {
  it('preserves the opening frame and never replays a finished or reduced-motion round', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const preference = Object.assign(new EventTarget(), { matches: false });
    const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue(preference as MediaQueryList);
    const setReducedMotion = (matches: boolean) => act(() => {
      preference.matches = matches;
      preference.dispatchEvent(new Event('change'));
    });
    const root = createRoot(container);
    const show = (round: number | null, pose: string) =>
      act(() => root.render(<ReplayProbe round={round} pose={pose} />));

    try {
      show(1, 'standing');
      expect(container.textContent).toBe('standing');
      show(1, 'injured');
      expect(container.textContent).toBe('standing');
      act(() => container.querySelector('button')!.click());
      show(1, 'injured');
      expect(container.textContent).toBe('Dice and verdict');

      show(2, 'injured');
      expect(container.textContent).toBe('injured');
      setReducedMotion(true);
      expect(container.textContent).toBe('Dice and verdict');
      setReducedMotion(false);
      expect(container.textContent).toBe('Dice and verdict');
      setReducedMotion(true);
      show(3, 'already reduced');
      setReducedMotion(false);
      expect(container.textContent).toBe('Dice and verdict');

      show(null, '');
      show(1, 'new battle');
      expect(container.textContent).toBe('new battle');
    } finally {
      act(() => root.unmount());
      matchMedia.mockRestore();
      container.remove();
    }
  });

  it.each([{ order: [1, 6] }, { order: [6, 1] }])(
    'shows the actual opponents and casualties when the Cannon dice are listed $order',
    ({ order }) => {
      const attackers = [5, 3].map((rollNum) => ({
        soldier: { ...soldier(`infantry-${rollNum}`, false), owner: 'Attacker' },
        rollNum, injured: false, dead: false,
      }));
      const defenders = order.map((rollNum) => ({
        soldier: { ...soldier(`cannon-${rollNum}`, false, 'cannon'), stationed: true },
        rollNum, injured: false, dead: false,
      }));
      const board = {
        soldiers: Object.fromEntries([...attackers, ...defenders].map(({ soldier }) => [soldier.id, soldier])),
      } as Board;
      const resolved = resolveBattleRoundIfComplete({
        attacker: 'Attacker', defender: 'Defender', vertexId: 'target', round: 1, phase: 'rolling',
        states: { Attacker: { soldiers: attackers }, Defender: { soldiers: defenders } },
      });
      applyRoundCasualties(board, resolved);
      expect(board.soldiers['infantry-5'].injured).toBe(true);
      expect(board.soldiers['infantry-3'].injured).toBe(false);
      expect(board.soldiers['cannon-1']).toBeUndefined();

      // A returning viewer gets the room's resolved state, not the original roll events.
      const battle: BattleState = JSON.parse(JSON.stringify(resolved));
      const a = battle.states.Attacker.soldiers;
      const d = battle.states.Defender.soldiers;
      const center = { x: 10, y: 20 };
      const matchup = presentBattleRound(battle);
      const replay = computeRoundReplay(matchup, layoutSide(center, a, true, battle.phase),
        layoutSide(center, d, false, battle.phase), center, {});
      expect({
        dice: matchup.map(({ a, d, text }) => [a, d, text]),
        replay: replay?.fights.map(({ attacker, defender, outcome }) => [attacker.id, defender.id, outcome]),
      }).toEqual({
        dice: [[5, 6, 'Attacker injured'], [3, 1, 'Defender killed']],
        replay: [['infantry-5', 'cannon-6', 'injureAttacker'], ['infantry-3', 'cannon-1', 'killDefender']],
      });
    }
  );

  it.each([
    { alreadyInjured: false, pose: 'soldier', outcome: 'injureDefender' },
    { alreadyInjured: true, pose: 'injured', outcome: 'killDefender' },
  ])('uses the defender’s opening pose before $outcome', ({ alreadyInjured, pose, outcome }) => {
    const attacker = { soldier: { ...soldier('a', false), owner: 'Attacker' }, rollNum: 5, injured: false, dead: false };
    const defender = { soldier: soldier('d', alreadyInjured), rollNum: 4, injured: alreadyInjured, dead: false };
    const battle = resolveBattleRoundIfComplete({
      attacker: 'Attacker',
      defender: 'Defender',
      vertexId: 'target',
      phase: 'rolling',
      round: 1,
      injuredFight: alreadyInjured,
      states: { Attacker: { soldiers: [attacker] }, Defender: { soldiers: [defender] } },
    });
    const center = { x: 10, y: 20 };
    const attackers = layoutSide(center, [attacker], true, battle.phase);
    const defenders = layoutSide(center, [defender], false, battle.phase, alreadyInjured);
    const fight = computeRoundReplay(presentBattleRound(battle), attackers, defenders, center, {})?.fights[0];
    expect([fight?.defender.kind, fight?.outcome]).toEqual([pose, outcome]);
  });

  it.each([
    { name: 'only the loser airborne', fly: () => 'a-0' },
    { name: 'only the winner airborne', fly: () => 'd-1' },
    { name: 'both airborne', fly: () => null },
  ])('holds both fighters on the clash line through the verdict when $name', ({ fly }) => {
    const attackers = troops('a', 'Attacker', [3, 6, 2]);
    const defenders = troops('d', 'Defender', [5, 4, 1]);
    const resolved = resolveBattleRoundIfComplete({
      attacker: 'Attacker', defender: 'Defender', vertexId: 'target', round: 1, phase: 'rolling',
      states: { Attacker: { soldiers: attackers }, Defender: { soldiers: defenders } },
    });
    // A side-down result arrives 'finished'; the live action keeps its snapshot.
    const live: BattleState = JSON.parse(JSON.stringify({ ...resolved, phase: 'finished' }));
    const flyingId = fly();
    const flyingIds = new Set(flyingId ? [flyingId] : [rollIdFor(live, 'a-0'), rollIdFor(live, 'd-1')]);
    const dice = { flyingIds, trayBusy: true };
    const center = { x: 0, y: 0 };
    const attackerSlots = layoutSide(center, live.states.Attacker.soldiers, true, live.phase, false, dice);
    const defenderSlots = layoutSide(center, live.states.Defender.soldiers, false, live.phase, false, dice);

    // Both fighters keep their clash-line slot and opening pose; real rolls stay.
    // (Resolution pairs by roll: a-0 (3) faces d-1 (4) — a-0 is the attacker
    // casualty, margin 1 = injured.)
    expect(poseAt(attackerSlots, 'a-0')).toEqual({ dead: false, injured: false, rollNum: 3 });
    expect(poseAt(defenderSlots, 'd-1')).toEqual({ dead: false, injured: false, rollNum: 4 });
    const aSlot = attackerSlots.find((sl) => sl.s.soldier.id === 'a-0')!;
    const dSlot = defenderSlots.find((sl) => sl.s.soldier.id === 'd-1')!;
    expect([aSlot.x, dSlot.x]).toEqual([-FIGHT_GAP, FIGHT_GAP]); // the clash line
    expect(Math.abs(aSlot.y)).toBeLessThanOrEqual(ROW_H);
    // Both sides field exactly three troops, so every slot stands at the
    // clash line — nobody is in reserve in this fixture.
    for (const slot of [...attackerSlots, ...defenderSlots]) {
      expect(slot.x).toBe(slot.s.soldier.id.startsWith('a-') ? -FIGHT_GAP : FIGHT_GAP);
    }
    // The committed state keeps the injury throughout the handoff.
    expect(live.states.Attacker.soldiers.find((s) => s.soldier.id === 'a-0')!.injured).toBe(true);

    // Once the dice land, the casualty shows the verdict in place.
    const settled = layoutSide(center, live.states.Attacker.soldiers, true, live.phase, false, { flyingIds: new Set(), trayBusy: false });
    expect(poseAt(settled, 'a-0')).toEqual({ dead: false, injured: true, rollNum: 3 });

    // The replay opens on healthy figures at those clash-line rows.
    const fight = computeRoundReplay(presentBattleRound(live), attackerSlots, defenderSlots, center, {})
      ?.fights.find((f) => f.attacker.id === 'a-0');
    expect(fight && { attacker: fight.attacker.kind, defender: fight.defender.kind, outcome: fight.outcome }).toEqual({
      attacker: 'soldier', defender: 'soldier', outcome: 'injureAttacker',
    });
    // The replay row is the pair's clash-line row (top of the lineup).
    expect(fight?.rowY).toBe(attackerSlots.find((sl) => sl.s.soldier.id === 'a-0')!.y);
  });

  it('holds a pending casualty on the clash line until settled, then shows the verdict in place', () => {
    // 4 committed attackers: only the first three (6, 3, 2) fight; a-3 waits.
    const attackers = troops('a', 'Attacker', [6, 3, 2, 5]);
    const defenders = troops('d', 'Defender', [4, 1, 5]);
    const resolved = resolveBattleRoundIfComplete({
      attacker: 'Attacker', defender: 'Defender', vertexId: 'target', round: 1, phase: 'rolling',
      states: { Attacker: { soldiers: attackers }, Defender: { soldiers: defenders } },
    });
    // Pairs (resolution sorts by roll): 6↔5 injures d-2, 3↔4 injures d-1,
    // 2↔1 injures a-0 (margin 1). The committed side keeps input order:
    // a-0 (6), a-1 (3), a-2 (2), a-3 (5, reserve).
    const live: BattleState = { ...resolved, phase: 'finished' };
    const flyingIds = new Set([rollIdFor(live, 'a-0')]);
    const flying = layoutSide({ x: 0, y: 0 }, live.states.Attacker.soldiers, true, live.phase, false, { flyingIds, trayBusy: true });
    // Every fighter rolled, so all rank as unrolled while the 6 flies and
    // keep position order; the pending verdict stays hidden on it.
    // Slots come out reserves-first, then the front line in rank order.
    expect(flying.map((sl) => sl.s.soldier.id)).toEqual(['a-3', 'a-0', 'a-1', 'a-2']);
    expect(poseAt(flying, 'a-0')).toEqual({ dead: false, injured: false, rollNum: 6 });
    expect(poseAt(flying, 'a-1')).toEqual({ dead: false, injured: false, rollNum: 3 });
    expect(poseAt(flying, 'a-2')).toEqual({ dead: false, injured: false, rollNum: 2 });
    expect(poseAt(flying, 'a-3')).toBeNull(); // the reserve stays out

    // The resolver's own pairs name this round's attacker casualty.
    const casualty = live.resolvedRound
      ?.map((p) => live.states.Attacker.soldiers.find((s) => s.soldier.id === p.attackerId)!)
      .find((s) => s.injured || s.dead);
    expect(casualty).toBeDefined();
    // On settlement the casualty shows the verdict at the same clash-line slot.
    const settled = layoutSide({ x: 0, y: 0 }, live.states.Attacker.soldiers, true, live.phase, false, { flyingIds: new Set(), trayBusy: false });
    const slot = settled.find((sl) => sl.s.soldier.id === casualty!.soldier.id)!;
    expect(Math.abs(slot.x)).toBe(FIGHT_GAP);
    expect(slot.s.injured || slot.s.dead).toBe(true);
  });

  it('keeps casualties off the line through betweenRounds and swaps reserves only next round', () => {
    // Round 1: a-1's 6 is airborne; a-3 (roll 3) is this round's casualty.
    const r1 = resolveBattleRoundIfComplete({
      attacker: 'Attacker', defender: 'Defender', vertexId: 'target', round: 1, phase: 'rolling',
      states: {
        Attacker: { soldiers: troops('a', 'Attacker', [3, 6, 2, 5]) },
        Defender: { soldiers: troops('d', 'Defender', [5, 4, 1]) },
      },
    });
    const flyingIds = new Set([rollIdFor(r1, 'a-1')]);
    const flying = layoutSide({ x: 0, y: 0 }, r1.states.Attacker.soldiers, true, r1.phase, false,
      { flyingIds, trayBusy: true });
    // Committed side order is input order: a-0 (3, this round's casualty,
    // pending), a-1 (6), a-2 (2), with a-3 (5) in reserve. Every slot keeps
    // its committed position; while the 6 is airborne it ranks as unrolled,
    // so the line reads 3, 6, 2 — no troop moves sideways, the reserve stays
    // out, and the pending casualty keeps its opening pose.
    expect(flying.map((sl) => sl.s.soldier.id)).toEqual(['a-3', 'a-1', 'a-0', 'a-2']);
    expect(poseAt(flying, 'a-2')).toEqual({ dead: false, injured: false, rollNum: 2 });
    expect(poseAt(flying, 'a-1')).toEqual({ dead: false, injured: false, rollNum: 6 });
    expect(poseAt(flying, 'a-0')).toEqual({ dead: false, injured: false, rollNum: 3 });
    expect(poseAt(flying, 'a-3')).toBeNull(); // in reserves, not on the line
    // Once the 6 lands, revealed rolls sort first: the 6 moves to the top of
    // the line (the unrolled a-3 keeps position order ahead of it).
    const revealed = layoutSide({ x: 0, y: 0 }, r1.states.Attacker.soldiers, true, r1.phase, false,
      { flyingIds: new Set(), trayBusy: false });
    expect(revealed.map((sl) => sl.s.soldier.id)).toEqual(['a-3', 'a-1', 'a-0', 'a-2']);

    // Round 2: fresh rolls, no resolved round, and the committed state now
    // holds the casualty in its slot: the injured 3 (a-0) is out of the line
    // and the fourth attacker a-3 steps into the front.
    const committed: BattleState = {
      ...JSON.parse(JSON.stringify(r1)),
      states: {
        Attacker: {
          soldiers: r1.states.Attacker.soldiers.map((s) =>
            s.soldier.id === 'a-0' ? { ...s, injured: true } : s),
        },
        Defender: { soldiers: r1.states.Defender.soldiers },
      },
    };
    const next: BattleState = {
      ...committed,
      round: 2,
      phase: 'rolling',
      resolvedRound: undefined,
      states: {
        Attacker: { soldiers: committed.states.Attacker.soldiers.map((s) => ({ ...s, rollNum: null })) },
        Defender: { soldiers: committed.states.Defender.soldiers.map((s) => ({ ...s, rollNum: null })) },
      },
    };
    expect(next.states.Attacker.soldiers[0]).toMatchObject({ injured: true, dead: false, rollNum: null });
    const r2 = layoutSide({ x: 0, y: 0 }, next.states.Attacker.soldiers, true, next.phase, false,
      { flyingIds: new Set(), trayBusy: false });
    // The injured a-0 (this round's 3) is out; the front line is a-1, a-2,
    // a-3 in position order — the fourth attacker entered, no casualty rejoined.
    // (a-0 still lists first in the slot array: reserves are emitted before
    // the front line, so check positions, not array order.)
    expect(r2.map((sl) => sl.s.soldier.id)).toEqual(['a-0', 'a-1', 'a-2', 'a-3']);
    const reserve = r2.find((sl) => sl.s.soldier.id === 'a-0')!;
    expect(Math.abs(reserve.x)).toBe(SIDE_OFFSET); // a-0 waits in the reserve column
    expect(r2.filter((sl) => Math.abs(sl.x) === FIGHT_GAP).map((sl) => sl.s.soldier.id))
      .toEqual(['a-1', 'a-2', 'a-3']);
  });

  it('stages a late-viewed splash from its at-fire poses, including victims no longer on the board', () => {
    const soldiers = {
      wounded: soldier('wounded', false),
      killed: soldier('killed', true),
      missed: soldier('missed', true),
      cannon: soldier('cannon', false, 'cannon'),
    };
    const shooter = { name: 'Shooter', resources: { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 1 } } as Player;
    const room = {
      board: { soldiers },
      turnState: { soldiersActedThisTurn: [], undoLog: [] },
      cannonShot: null,
    } as unknown as GameRoom;

    applyFireRangedShot(room, shooter, 'shooter-cannon', Object.keys(soldiers), 'target', 'target', true);
    applyRollCannonShot(room, shooter, null, 4);
    applyRollCannonShot(room, shooter, 'wounded', 3);
    applyRollCannonShot(room, shooter, 'killed', 2);
    applyRollCannonShot(room, shooter, 'missed', 5);
    applyRollCannonShot(room, shooter, 'cannon', 4);
    expect(room.board?.soldiers.wounded.injured).toBe(true);
    expect(room.board?.soldiers.killed).toBeUndefined();
    expect(room.board?.soldiers.cannon).toBeUndefined();

    const shot = JSON.parse(JSON.stringify(room.cannonShot)) as GameRoom['cannonShot'];
    if (!shot || shot.kind === 'wall') throw new Error('Expected a resolved ranged shot');
    const targets = computeShotTargets(shot, () => '#bb1122');
    expect(targets?.map(({ troop, outcome }) => [troop.kind, outcome])).toEqual([
      ['soldier', 'injure'],
      ['injured', 'kill'],
      ['injured', 'miss'],
      ['cannonUnstationed', 'kill'],
    ]);

    // Legacy resolved records cannot reconstruct a killed victim's opening pose.
    delete shot.victims[1].atFire;
    expect(computeShotTargets(shot, () => '#bb1122')).toBeNull();
  });
});
