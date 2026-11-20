import React, { useEffect, useRef, useState } from 'react';
import { ChatMessage } from 'common';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import { PriceText } from '../utils/price';
import GameIcon from '../components/ui/GameIcon';
import Button from '../components/ui/Button';
import TurnOverlay from './TurnOverlay';
import type { PendingPresentation } from './game/pendingPresentation';
/** Tailwind gradient classes for the your-turn toast, keyed to the current phase. */
const phaseGradient = (phase: string): string => {
  switch (phase) {
    case 'SetUp':
      return 'from-sky-soft to-sky';
    case 'Dice':
      return 'from-gold-soft to-gold-deep';
    case 'Build':
      return 'from-moss-soft to-moss';
    case 'Action':
      return 'from-clay-soft to-clay';
    default:
      return 'from-ink-faint to-ink-soft';
  }
};

/** How long (ms) the your-turn toast stays visible before auto-hiding. */
const TOAST_DURATION_MS = 5000;
/** How long (ms) a completed-trade pop-up stays up (the chat log keeps it). */
const TRADE_TOAST_MS = 6000;

/** Neutral (waiting-on-someone-else) vs amber (you must act) notice chrome. */
const noticeClass = (mine: boolean): string =>
  `px-4 py-2 text-sm rounded-md border shadow-lg ${
    mine
      ? 'border-gold bg-gold-pale text-gold-deep'
      : 'border-ink-faint/40 bg-canvas-sunken text-ink-soft'
  }`;

/**
 * The single top-center column. The turn status bar (phase, undo, end turn)
 * sits first, then the your-turn toast, then a pop-up for each completed
 * trade, then each "waiting on X / do Y" notice — all stacked here so they
 * can never overlap.
 */
const NoticeRail: React.FC<{ notices: PendingPresentation['notices'] }> = ({ notices }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { chooseKnightEffect } = useSocket();
  const [toastVisible, setToastVisible] = useState(false);
  const reduce = useReducedMotion();

  // Trade pop-ups: one per trade announcement that arrives while mounted.
  // The first broadcast only records the log length, so a reload or late
  // join doesn't replay old trades (they stay in the chat log).
  const [tradeToasts, setTradeToasts] = useState<ChatMessage[]>([]);
  const seenLogLen = useRef<number | null>(null);
  const chatLog = gameRoom?.chatLog;
  useEffect(() => {
    if (!chatLog) return;
    const prev = seenLogLen.current;
    seenLogLen.current = chatLog.length;
    // The log is capped server-side; when it trims, the length can shrink.
    if (prev === null || chatLog.length <= prev) return;
    const fresh = chatLog.slice(prev).filter((m) => m.trade);
    if (fresh.length === 0) return;
    setTradeToasts((t) => [...t, ...fresh]);
    const timer = setTimeout(
      () => setTradeToasts((t) => t.filter((m) => !fresh.includes(m))),
      TRADE_TOAST_MS
    );
    return () => clearTimeout(timer);
  }, [chatLog]);
  const isMyTurn =
    gameRoom?.gameStatus === 'playing' &&
    gameRoom?.turnState.player === currentPlayer?.name;

  // Show the your-turn toast for TOAST_DURATION_MS each time it becomes your
  // turn, then fade it out.
  useEffect(() => {
    if (!isMyTurn) {
      setToastVisible(false);
      return;
    }
    setToastVisible(true);
    // AnimatePresence plays the exit when toastVisible flips off.
    const hideTimer = setTimeout(() => setToastVisible(false), TOAST_DURATION_MS);
    return () => clearTimeout(hideTimer);
  }, [isMyTurn]);

  // Game over: no turn bar or turn notices — the victory overlay takes over.
  if (!gameRoom || gameRoom.gameStatus === 'finished') return null;
  // Spectators get just the turn bar (whose turn it is); the notices below
  // are all addressed to a seat.
  if (!currentPlayer) {
    return (
      <div className="fixed top-[max(1rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2">
        <TurnOverlay />
      </div>
    );
  }

  const phase = gameRoom.turnState.phase;
  const showToast = toastVisible && isMyTurn;

  return (
    // z-40: above the board and its controls, but under every modal (z-50:
    // battle, steal, discard…) so the turn bar never covers a modal.
    <div className="fixed top-[max(1rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2">
      <TurnOverlay />
      <AnimatePresence>
        {showToast && (
          <motion.div
            className={`flex items-center gap-3 px-5 py-2.5 rounded-2xl shadow-pop bg-gradient-to-r ${phaseGradient(
              phase
            )} text-white`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -24, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.95 }}
            transition={reduce ? { duration: 0.1 } : { type: 'spring', stiffness: 500, damping: 30 }}
          >
            <GameIcon name="target" size={24} className="drop-shadow" />
            <div className="flex flex-col leading-tight">
              <span className="text-[15px] font-bold drop-shadow">It's your turn</span>
              <span className="text-[11px] font-semibold uppercase tracking-wider opacity-90">
                {phase} phase
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {tradeToasts.map((m, i) =>
          m.trade ? (
            <motion.div
              key={`${m.at}-${i}`}
              role="status"
              className="px-4 py-2 text-sm rounded-md border border-moss-soft bg-moss-pale text-moss shadow-lg"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: -16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={reduce ? { duration: 0.1 } : { type: 'spring', stiffness: 500, damping: 32 }}
            >
              <GameIcon name="trade" size={14} className="inline -mt-0.5" /> <strong>{m.trade.from}</strong> gave <strong><PriceText price={m.trade.gave} size={13} /></strong> to{' '}
              <strong>{m.trade.to ?? 'the bank'}</strong> for <strong><PriceText price={m.trade.got} size={13} /></strong>
            </motion.div>
          ) : null
        )}
      </AnimatePresence>
      <AnimatePresence>
        {notices.map((n) => (
          <motion.div
            key={n.key}
            className={noticeClass(n.mine)}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={reduce ? { duration: 0.1 } : { type: 'spring', stiffness: 520, damping: 34 }}
          >
            {n.key === 'knight-spawn' ? (
              <span className="flex items-center gap-3">
                <span><GameIcon name="knight" size={14} className="inline -mt-0.5" /> {n.text}</span>
                <Button
                  size="sm"
                  onClick={() => chooseKnightEffect('cancel')}
                  className="!px-2 !py-0.5 !border !border-gold !bg-canvas-raised !text-gold-deep hover:!bg-gold-pale"
                >
                  Cancel
                </Button>
              </span>
            ) : n.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

export default NoticeRail;
