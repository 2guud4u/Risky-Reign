import React from 'react';
import Button from '../ui/Button';
import GameIcon from '../ui/GameIcon';

interface RollingPromptProps {
  /** "Name (N)" entries for owners who still owe a roll this round. */
  waitingLines: string[];
  /** True while a roll is in flight (clicked, awaiting the result). */
  rolling: boolean;
  /** True when I still have a troop to roll this round. */
  myRollPending: boolean;
  /** Roll every die I owe this round at once. */
  onRollAll?: () => void;
}

/**
 * Rolling-phase prompt. When I owe a roll it is bold and pulsing so the
 * "click a troop to roll" cue can't be missed; otherwise it calmly says who
 * the round is waiting on.
 */
export const RollingPrompt: React.FC<RollingPromptProps> = ({ waitingLines, rolling, myRollPending, onRollAll }) =>
  myRollPending || rolling ? (
    <div className="rounded-lg bg-gold-pale border-2 border-gold px-3 py-2 text-gold-deep attention-ring">
      <div className="text-md font-bold"><GameIcon name="dice" size={14} className="inline -mt-0.5" /> {rolling ? 'Rolling…' : 'Your roll'}</div>
      {!rolling && (
        <div className="flex flex-col gap-1.5">
          <div className="text-xs">Click the troop the finger points at to roll its die.</div>
          {onRollAll && (
            <Button variant="primary" size="sm" onClick={onRollAll}>
              Roll all my dice
            </Button>
          )}
        </div>
      )}
    </div>
  ) : (
    <div className="rounded-lg bg-canvas-sunken border border-ink-faint/40 px-3 py-2 text-sm text-ink-soft">
      {waitingLines.length > 0 ? <>Waiting for {waitingLines.join(', ')} to roll…</> : 'Resolving…'}
    </div>
  );
