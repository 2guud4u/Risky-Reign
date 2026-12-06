import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
  applyFireRangedShot, applyRollCannonShot, applyRoundCasualties, resolveBattleRoundIfComplete,
  type BattleState, type Board, type GameRoom, type Player, type SoldierObj,
} from 'common';
import { computeShotFights, useCombatReducedMotion, useCombatReplay } from './combatReplay';
import Button from '../components/ui/Button';
import { computeRoundReplay, layoutSide, presentBattleRound } from './battleModal';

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
    const fights = computeShotFights(shot, () => '#bb1122');
    expect(fights?.map(({ defender, outcome }) => [defender.kind, outcome])).toEqual([
      ['soldier', 'injureDefender'],
      ['injured', 'killDefender'],
      ['injured', 'miss'],
      ['cannonUnstationed', 'killDefender'],
    ]);

    // Legacy resolved records cannot reconstruct a killed victim's opening pose.
    delete shot.victims[1].atFire;
    expect(computeShotFights(shot, () => '#bb1122')).toBeNull();
  });
});
