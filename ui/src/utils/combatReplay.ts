import { useEffect, useState } from 'react';
import type { CannonDuelShot } from 'common';
import type { FightTroop, ShotOutcome } from '../components/battle/FightStage';
import { C } from '../theme';

type Playback<Input> = { input: Input; onDone: () => void };
type Replay<Input> = { key: string | number; playback: Playback<Input> | null };

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Honor changes to the preference even while a replay is running. */
export function useCombatReducedMotion(): boolean {
  const [preference] = useState(() => window.matchMedia(REDUCED_MOTION));
  const [reduced, setReduced] = useState(preference.matches);
  useEffect(() => {
    const update = () => setReduced(preference.matches);
    preference.addEventListener('change', update);
    update();
    return () => preference.removeEventListener('change', update);
  }, [preference]);
  return reduced;
}

/**
 * Capture one resolved round/shot per key, not per room snapshot. A null key
 * ends the lifetime; disabling motion consumes the current key without
 * playing it. Capture runs only at the start and must return detached input.
 */
export function useCombatReplay<Input>(
  key: Replay<Input>['key'] | null,
  enabled: boolean,
  capture: () => Input | null
): Playback<Input> | null {
  const [replay, setReplay] = useState<Replay<Input> | null>(null);
  if ((replay?.key ?? null) !== key) {
    if (key !== null) {
      const input = enabled ? capture() : null;
      const playback: Playback<Input> | null = input === null ? null : {
        input,
        onDone: () => setReplay((active) => active?.playback === playback ? { key, playback: null } : active),
      };
      setReplay({ key, playback });
    } else {
      setReplay(null);
    }
    return null;
  }
  if (!replay?.playback) return null;
  if (!enabled) {
    setReplay({ key: replay.key, playback: null });
    return null;
  }
  return replay.playback;
}

/** Build a late viewer's opening poses without consulting the post-shot board. */
export function computeShotTargets(
  shot: CannonDuelShot,
  colorOf: (name: string) => string | undefined
): { troop: FightTroop; outcome: ShotOutcome }[] | null {
  if (shot.cannonRoll === null || shot.victims.length === 0) return null;
  const targets: { troop: FightTroop; outcome: ShotOutcome }[] = [];
  for (const victim of shot.victims) {
    // Older persisted reveals have dice and outcomes but no reliable opening pose.
    if (!victim.atFire || victim.roll === null || victim.outcome === null) return null;
    const { injured, stationed } = victim.atFire;
    targets.push({
      troop: {
        kind: victim.type === 'cannon' ? (stationed ? 'cannonStationed' : 'cannonUnstationed') : (injured ? 'injured' : 'soldier'),
        color: colorOf(victim.ownerName) ?? C['board.fallback'],
        roll: victim.roll,
      },
      outcome: victim.outcome,
    });
  }
  return targets;
}
