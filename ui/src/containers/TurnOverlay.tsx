import React, { useState } from 'react';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import EndTurnButton from './game/EndTurnButton';
import Button from '../components/ui/Button';
import TurnTimeline from './TurnTimeline';
import { phaseColor } from '../utils/phaseColor';
import { Undo2 } from 'lucide-react';
import { useSetupPlacement } from '../hooks/useSetupCoach';
import { useTutorialHints, setTutorialHints } from '../utils/tutorial';
import GameIcon from '../components/ui/GameIcon';

/**
 * Turn status bar: phase + control, on a dark warm panel with a gold rim
 * (the app's backdrop is a near-black night sky). The bar hugs its content:
 * phase label with a colored dot (click it to open the turn timeline), the
 * undo button (when available), and the end-turn button, all in one row.
 * The owner and phase-timer pills float below (see the pill row here and
 * `pendingPresentation` for the notices that follow). Positioned by
 * NoticeRail (top center, above the notices).
 */
const TurnOverlay: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const { undoBuild } = useSocket();
  const [timelineOpen, setTimelineOpen] = useState(false);
  if (!gameRoom) return null;

  // Undo is available only while it is this player's turn, in the Build or
  // Action phase, no battle is open (the server rejects undo mid-battle), and
  // there is at least one action this phase to undo. (A robber fight is never
  // logged, so it can't be undone — it happens after the roll.)
  const myTurn = !!currentPlayer && gameRoom.turnState.player === currentPlayer.name;
  const canUndo =
    myTurn &&
    !gameRoom.battleState &&
    (gameRoom.turnState.phase === 'Build' || gameRoom.turnState.phase === 'Action') &&
    (gameRoom.turnState.undoLog?.length ?? 0) > 0;

  return (
    <div className="relative z-10 shrink-0 flex flex-col items-center gap-1.5">
      {/* On my turn, a gold ring marks the bar's border (.turn-glow). */}
      <div
        className={`relative z-10 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-panel-warm border border-gold shadow-pop text-white ${myTurn ? 'turn-glow' : ''}`}
      >
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${phaseColor(gameRoom.turnState.phase)}`}
            aria-hidden="true"
          />
          <Button
            variant="unstyled"
            onClick={() => setTimelineOpen((o) => !o)}
            className="px-2 py-2 md:py-0.5 rounded-md text-xs font-bold uppercase tracking-wide hover:bg-white/10"
            title="Show upcoming turns"
            aria-expanded={timelineOpen}
          >
            {gameRoom.turnState.phase} ▾
          </Button>
        </div>
        <div className="flex items-center gap-2">
          {canUndo && (
            <Button
              variant="unstyled"
              onClick={() => undoBuild()}
              className="flex items-center gap-1 px-2.5 py-2 md:py-1.5 text-sm font-semibold rounded-md bg-white/10 hover:bg-white/20"
              title="Undo last action"
              aria-label="Undo last action"
            >
              <Undo2 size={14} /> Undo
            </Button>
          )}
          {currentPlayer ? (
            <EndTurnButton variant="snackbar" />
          ) : (
            // Spectators: whose turn it is, no controls — the owner pill
            // below carries the name.
            <span className="text-sm font-semibold">Spectating</span>
          )}
        </div>
      </div>
      {/* Owner + phase-timer pills, centered under the bar. The owner pill is
          hidden on your own turn (the gold glow says it); the timer only when
          a phase clock is running. Spectators always see the owner pill.
          Both hide while the timeline is open — it hangs from this stack and
          the pills would push it down / overlap it. */}
      {!timelineOpen && (!myTurn || !currentPlayer) && (
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gold-pale border border-gold-soft text-xs font-semibold text-gold-deep">
            <span className="w-2 h-2 rounded-full bg-gold" aria-hidden="true" />
            {gameRoom.turnState.player}'s turn
          </span>
        </div>
      )}
      {!timelineOpen && <SetupInstruction />}
      {!timelineOpen && gameRoom.phaseTimerEndsAt != null && <PhaseTimerPill />}
      {timelineOpen && <TurnTimeline onClose={() => setTimelineOpen(false)} />}
    </div>
  );
};

/**
 * One passive instruction line directly under the phase control, telling the
 * active player what to place during setup. Independent of tutorial hints —
 * this is turn status, not a suggestion. With hints on it also shows a short
 * secondary tip and a "Hide tips" button.
 */
const SetupInstruction: React.FC = () => {
  const placement = useSetupPlacement();
  const hintsOn = useTutorialHints();
  if (!placement) return null;

  const isSettlement = placement.key === 'settlement';
  const icon = isSettlement ? 'settlement' : 'road';
  const piece = isSettlement ? 'settlement' : 'road';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="flex flex-col items-center gap-1 rounded-md border border-sky bg-canvas-raised shadow-card px-3 py-1.5 text-sm font-semibold text-ink"
      style={{ width: 'max-content', maxWidth: 'min(22rem, calc(100vw - 8rem))' }}
    >
      <span className="flex items-center gap-1.5 text-center">
        <GameIcon name={icon} size={14} className="shrink-0" />
        {placement.bubbleOpen ? (
          <span>
            <span className="hidden pointer-coarse:inline">Tap </span>
            <span className="pointer-coarse:hidden">Click </span>
            Build {isSettlement ? 'Settlement' : 'Road'}, then{' '}
            <span className="hidden pointer-coarse:inline">tap </span>
            <span className="pointer-coarse:hidden">click </span>
            again to confirm.
          </span>
        ) : (
          <span>
            <span className="hidden pointer-coarse:inline">Tap </span>
            <span className="pointer-coarse:hidden">Click </span>
            a hex {isSettlement ? 'corner (vertex)' : 'edge'} to place your {piece}.
          </span>
        )}
      </span>
      {hintsOn && !placement.bubbleOpen && (
        <span className="text-xs font-normal text-ink-soft text-center">
          {isSettlement
            ? 'Higher-frequency numbers like 6 and 8 earn resources more often.'
            : 'Connect to your settlement or extend your road.'}
        </span>
      )}
      {hintsOn && (
        <Button
          variant="unstyled"
          onClick={() => setTutorialHints(false)}
          className="text-xs text-ink-muted hover:text-ink-soft"
        >
          Hide tips
        </Button>
      )}
    </div>
  );
};

/** Live countdown pill for the per-phase clock (server-broadcast deadline). */
const PhaseTimerPill: React.FC = () => {
  const { gameRoom } = useGameState();
  const [now, setNow] = useState(() => Date.now());
  const endsAt = gameRoom?.phaseTimerEndsAt ?? null;
  React.useEffect(() => {
    if (endsAt == null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [endsAt]);
  const secsLeft = endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null;
  if (secsLeft == null) return null;
  return (
    <span className="px-2.5 py-1 rounded-full bg-canvas-sunken border border-ink-faint/40 text-xs font-semibold text-ink-soft">
      ⏱ {Math.floor(secsLeft / 60)}:{String(secsLeft % 60).padStart(2, '0')} left
    </span>
  );
};

export default TurnOverlay;
