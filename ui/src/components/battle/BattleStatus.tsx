import React from 'react';
import { BattleOutcome, BattlePairOutcome, BattleState, Player } from 'common';
import GameIcon from '../ui/GameIcon';
import Button from '../ui/Button';

/** Losses on each side from one resolved round's pair outcomes. */
function roundLosses(outcomes: readonly BattlePairOutcome[]) {
  const n = (o: BattlePairOutcome) => outcomes.filter((x) => x === o).length;
  return {
    atk: { killed: n('killAttacker'), injured: n('injureAttacker') },
    def: { killed: n('killDefender'), injured: n('injureDefender') },
  };
}

const lossText = (name: string, { killed, injured }: { killed: number; injured: number }) => {
  const parts = [killed && `${killed} killed`, injured && `${injured} injured`].filter(Boolean);
  return `${name} ${parts.length ? parts.join(', ') : 'unhurt'}`;
};

interface BattleStatusProps {
  battle: BattleState;
  currentPlayer: Player | null;
  /** Some die is in the air: verdicts and controls wait for it to land. */
  trayBusy: boolean;
  /** "Name (N)" entries for owners who still owe a roll. */
  waitingLines: string[];
  myRollPending: boolean;
  rolling: boolean;
  outcomes: readonly BattlePairOutcome[];
  outcome: BattleOutcome | null;
  onContinue: () => void;
  onEnd: () => void;
  /** Roll every die this player owes this round at once. */
  onRollAll: () => void;
}

/**
 * The battle bar's one line of truth for this moment, plus the one decision
 * it asks for. Dice values and the duel replay live on the board itself, so
 * the bar only says what happened and what to do next.
 */
export const BattleStatus: React.FC<BattleStatusProps> = ({
  battle,
  currentPlayer,
  trayBusy,
  waitingLines,
  myRollPending,
  rolling,
  outcomes,
  outcome,
  onContinue,
  onEnd,
  onRollAll,
}) => {
  const me = currentPlayer?.name;
  const phase = battle.phase;
  const defender = battle.defender || 'Defender';
  let status: React.ReactNode;
  let detail: React.ReactNode = null;
  let actions: React.ReactNode = null;
  let urgent = false;

  if (phase === 'rolling' || trayBusy) {
    if (rolling || trayBusy) status = 'Rolling…';
    else if (myRollPending) {
      urgent = true;
      status = (
        <>
          <GameIcon name="dice" size={15} className="inline -mt-0.5 text-gold-deep" /> Your roll
        </>
      );
      detail = 'Tap the troop the finger points at, or roll them all at once.';
      actions = <Button variant="primary" onClick={onRollAll}>Roll all my dice</Button>;
    } else status = waitingLines.length ? `Waiting for ${waitingLines.join(', ')} to roll…` : 'Resolving…';
  } else if (phase === 'betweenRounds') {
    const losses = roundLosses(outcomes);
    status = `Round ${battle.round}: ${lossText(battle.attacker, losses.atk)} · ${lossText(defender, losses.def)}`;
    if (battle.attacker !== me) {
      detail = `Waiting for ${battle.attacker} to fight on or stop…`;
    } else {
      detail = battle.injuredFight
        ? 'Injured fight: the defenders roll off — a higher roll survives, still injured. Stopping now counts as a loss.'
        : 'Stopping now counts as a loss.';
      actions = (
        <>
          <Button variant="secondary" onClick={onEnd}>Flee (loss)</Button>
          <Button variant="danger" onClick={onContinue}>
            <GameIcon name="attack" size={14} className="inline -mt-0.5" /> Fight round {battle.round + 1}
          </Button>
        </>
      );
    }
  } else if (outcome) {
    status = outcome.winner ? `${outcome.winner} won the fight.` : 'The fight ended in a draw.';
    detail = outcome.forfeitedBy
      ? `${outcome.forfeitedBy} fled — the fight counts as a loss.`
      : `${outcome.atkDead} lost · ${outcome.defDead} lost`;
  }

  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${urgent ? 'attention-ring rounded-lg bg-gold-pale px-3 py-2' : ''}`}>
      <div className="min-w-0 flex-1 basis-60" role="status" aria-live="polite">
        <div className="text-md font-bold text-ink">{status}</div>
        {detail && <div className="text-sm text-ink-soft">{detail}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">{actions}</div>}
    </div>
  );
};
