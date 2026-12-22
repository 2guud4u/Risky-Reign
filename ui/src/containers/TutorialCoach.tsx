import React, { useEffect, useState } from 'react';
import { useGameState } from '../contexts/GameContext';
import { setTutorialHints, useTutorialHints } from '../utils/tutorial';
import { affordableSummary } from '../utils/affordable';
import GameIcon from '../components/ui/GameIcon';
import Button from '../components/ui/Button';

/** Milliseconds of no input on your turn before "Need help?" slides in. */
const IDLE_HELP_MS = 30_000;

/** One-line "what to do now" for each phase (the idle help card). */
const PHASE_TIPS: Record<string, { title: string; body: string }> = {
  Dice: {
    title: 'Roll the dice',
    body: 'Click the dice to roll. You earn the resources shown on each hex that matches your roll.',
  },
  Build: {
    title: 'Build and trade',
    body: 'Spend resources to build settlements, cities, roads, or soldiers. Trade with the port or other players.',
  },
  Action: {
    title: 'Move your pieces',
    body: 'Move soldiers across your roads, attack opponents, or use the robber. Each soldier acts once.',
  },
};

/**
 * Left-edge coach card. On later turns, if you do nothing for IDLE_HELP_MS it
 * slides in asking "Need help?" with a tip for the current phase. "Hide tips"
 * turns every hint off (remembered).
 */
const TutorialCoach: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const hintsOn = useTutorialHints();
  const turn = gameRoom?.turnState;
  const myTurn = !!turn && turn.player === currentPlayer?.name && gameRoom?.gameStatus === 'playing';
  const phase = turn?.phase;

  // Idle detection: reset on any input or turn change; fire after IDLE_HELP_MS.
  const [idle, setIdle] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const idleWatch = hintsOn && myTurn && phase !== 'SetUp';
  useEffect(() => {
    setIdle(false);
    const onInput = () => setIdle(false);
    window.addEventListener('mousedown', onInput);
    window.addEventListener('keydown', onInput);
    window.addEventListener('wheel', onInput);
    window.addEventListener('touchstart', onInput);
    if (idleWatch && !idle) {
      const timer = setTimeout(() => setIdle(true), IDLE_HELP_MS);
      return () => {
        clearTimeout(timer);
        window.removeEventListener('mousedown', onInput);
        window.removeEventListener('keydown', onInput);
        window.removeEventListener('wheel', onInput);
        window.removeEventListener('touchstart', onInput);
      };
    }
    return () => {
      window.removeEventListener('mousedown', onInput);
      window.removeEventListener('keydown', onInput);
      window.removeEventListener('wheel', onInput);
      window.removeEventListener('touchstart', onInput);
    };
  }, [idleWatch, idle, phase, turn?.offset, turn?.player]);

  const [showTip, setShowTip] = useState(false);
  useEffect(() => setShowTip(false), [phase, turn?.player]);

  const tip = phase ? PHASE_TIPS[phase] : undefined;
  // A battle, cannon shot or wall gate owns the board and its bottom bar.
  const focusUp = !!(gameRoom?.battleState || gameRoom?.cannonShot || gameRoom?.wallGate);
  const helpCard = idleWatch && idle && !dismissed && !focusUp && tip;
  if (!helpCard) return null;

  return (
    <div
      role="dialog"
      aria-label="Tutorial"
      onMouseDown={(e) => e.stopPropagation()}
      // left-16 clears the top-left button column; right-16 keeps the card off
      // the right-edge resource strip on narrow screens; max-w keeps it tidy
      // on desktop. w-auto lets it shrink between the two edges on mobile.
      className="slide-in-left absolute left-16 right-16 top-4 z-30 w-auto max-w-[260px] rounded-xl border-2 border-sky bg-canvas-raised shadow-pop p-3 flex flex-col gap-2"
    >
      {showTip && tip ? (
        <>
          <div className="text-base font-bold text-ink"><GameIcon name="bulb" size={15} className="inline -mt-0.5" /> {tip.title}</div>
          <p className="m-0 text-sm text-ink-soft">{tip.body}</p>
          {gameRoom?.board && currentPlayer && phase && (() => {
            const lines = affordableSummary(gameRoom.board, currentPlayer, phase);
            return lines.length > 0 ? (
              <div className="flex flex-col gap-1 border-t border-ink-faint/40 pt-2">
                <div className="text-xs font-semibold text-ink-muted">With your cards</div>
                <ul className="m-0 p-0 list-none flex flex-col gap-0.5">
                  {lines.map((l) => (
                    <li key={l.key} className="text-sm text-ink">
                      <GameIcon name={l.icon} size={14} className="inline -mt-0.5" /> {l.text}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null;
          })()}
          <Button
            variant="confirm"
            size="sm"
            onClick={() => setDismissed(true)}
            className="self-start"
          >
            Got it
          </Button>
        </>
      ) : (
        <>
          <div className="text-base font-bold text-ink"><GameIcon name="question" size={15} className="inline -mt-0.5" /> Need help?</div>
          <p className="m-0 text-sm text-ink-soft">Not sure what to do this turn?</p>
          <div className="flex gap-2">
            <Button
              variant="confirm"
              size="sm"
              onClick={() => setShowTip(true)}
              className="flex-1"
            >
              Show me
            </Button>
            <Button
              size="sm"
              onClick={() => setDismissed(true)}
              className="flex-1"
            >
              I'm fine
            </Button>
          </div>
        </>
      )}
      <Button
        variant="unstyled"
        onClick={() => setTutorialHints(false)}
        className="self-end text-xs text-ink-muted hover:text-ink-soft"
      >
        Hide tips
      </Button>
    </div>
  );
};

export default TutorialCoach;