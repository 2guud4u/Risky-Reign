import React, { useEffect, useRef, useState } from 'react';
import { useGameState } from '../../contexts/GameContext';
import { TOAST_DURATION_MS } from '../../constants';

/**
 * The robber-fight result banner, driven by the PRESENTED battle state: the
 * verdict text appears when the fight's rolling snapshot resolves into its
 * finished snapshot — which the reveal coordinator only lets happen after
 * the fight's dice have landed. Join/reload, repeated broadcasts and
 * StrictMode never toast an old result: the previous presented state is
 * compared in an effect, initially the current one.
 */
const RobberFightNotice: React.FC = () => {
  const { gameRoom } = useGameState();
  const battleState = gameRoom?.battleState ?? null;
  const [notice, setNotice] = useState<string | null>(null);
  const prev = useRef(battleState);

  useEffect(() => {
    const was = prev.current;
    prev.current = battleState;
    if (!was || !battleState || !was.robberFight || !battleState.robberFight) return;
    if (was.phase !== 'rolling' || battleState.phase !== 'finished') return;
    if (
      was.vertexId !== battleState.vertexId ||
      was.round !== battleState.round ||
      was.attacker !== battleState.attacker
    ) return;
    const soldier = battleState.states[battleState.attacker]?.soldiers[0];
    const robber = battleState.states['Robber']?.soldiers[0];
    const pair = battleState.resolvedRound?.[0];
    if (!soldier || !robber || !pair || soldier.rollNum === null || robber.rollNum === null ||
        was.states[was.attacker]?.soldiers[0]?.soldier.id !== soldier.soldier.id) return;
    setNotice(
      pair.outcome === 'killDefender'
        ? `${battleState.attacker}'s soldier rolled ${soldier.rollNum} vs the robber's ${robber.rollNum} — took the robber bag!`
        : `${battleState.attacker}'s soldier rolled ${soldier.rollNum} vs the robber's ${robber.rollNum} — the soldier was killed!`
    );
  }, [battleState]);

  // Auto-dismiss after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;
  return (
    <div
      role="status"
      className="fixed bottom-[max(3.5rem,calc(1rem+env(safe-area-inset-bottom)))] left-1/2 -translate-x-1/2 z-[100] bg-gold text-ink text-sm font-semibold px-4 py-2 rounded-md shadow-pop"
    >
      {notice}
    </div>
  );
};

export default RobberFightNotice;