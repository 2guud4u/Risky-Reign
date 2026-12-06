import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { shipStepsForTurn } from 'common';
import { useSocket } from '../contexts/SocketContext';
import { useGameState } from '../contexts/GameContext';
import Dice from '../components/ui/Dice';
import GameIcon from '../components/ui/GameIcon';
import { DICE_RESULT_LINGER_MS } from '../constants';
import type { PendingPresentation } from './game/pendingPresentation';

/** The side length (px) of the giant dice. */
const GIANT_DICE_SIZE = 120;

/**
 * The one dice surface. During the Dice phase, before both dice are rolled,
 * it shows large centered dice the turn player clicks to roll (one click per
 * die); everyone else watches. Once the second die lands the giant dice
 * linger for DICE_RESULT_LINGER_MS so everyone sees the result, then it
 * renders nothing — the last roll stays visible in the corner pill.
 */
const DiceDisplay: React.FC<{ dice: PendingPresentation['dice'] }> = ({ dice }) => {
  const { rollDice } = useSocket();
  const reduce = useReducedMotion();

  const { roll, roller, mode } = dice;
  const { gameRoom } = useGameState();
  const { die1, die2 } = roll;
  const bothRolled = die1 !== null && die2 !== null;
  // Wind: how many vertices any ship can sail this turn — ceil(dice/2), the
  // same allowance the server grants each ship (Rules.md "Wind Movement").
  const wind = bothRolled ? shipStepsForTurn(roll) : null;

  // Linger: when the roll completes (not-both → both), keep the giant dice up
  // briefly. The previous value starts as null so a reload with the roll
  // already complete doesn't trigger it.
  const [linger, setLinger] = useState(false);
  const prevBothRolled = useRef<boolean | null>(null);
  useEffect(() => {
    const prev = prevBothRolled.current;
    prevBothRolled.current = bothRolled;
    if (prev !== false || !bothRolled) {
      if (!bothRolled) setLinger(false);
      return;
    }
    setLinger(true);
    const timer = window.setTimeout(() => setLinger(false), DICE_RESULT_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [bothRolled]);

  const canRoll = mode === 'roll';
  const show = canRoll || mode === 'watch' || (mode === 'result' && linger);
  const status = bothRolled
    ? `${roller} rolled ${die1 + die2}`
    : canRoll ? 'Click each die to roll it' : `Waiting for ${roller} to roll`;

  return (
    // Keep interactivity on a live ancestor outside AnimatePresence. The
    // exiting card can retain its last props, but cannot eat clicks or focus.
    <div
      {...{ inert: !canRoll }}
      className="fixed inset-0 z-[45] flex items-center justify-center pointer-events-none"
    >
      <AnimatePresence>
        {show && (
          <motion.div
            className={`flex flex-col items-center gap-4 bg-black/75 rounded-2xl px-10 py-8 shadow-2xl ${canRoll ? 'pointer-events-auto' : ''}`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 10 }}
            transition={reduce ? { duration: 0.12 } : { type: 'spring', stiffness: 460, damping: 28 }}
          >
            <div className="text-white text-lg font-bold">{status}</div>
            {gameRoom?.shipsEnabled && bothRolled && wind !== null && (
              <div
                className="w-16 h-16 rounded-full bg-white/10 border-2 border-sky-soft flex flex-col items-center justify-center gap-0.5 relative overflow-hidden"
                title={`Wind: ${wind} — how many vertices each ship can sail this Action phase`}
              >
                {/* Wind glyph as the disc's background; the readout sits on top. */}
                <GameIcon name="wind" size={64} className="absolute inset-0 text-sky-soft/40" />
                <span className="relative text-sky-soft font-bold text-[26px] leading-none">{wind}</span>
                <span className="relative text-sky-soft font-bold text-[11px] leading-none">Wind</span>
              </div>
            )}
            <div className="flex items-center gap-6">
              <Dice
                value={roll.die1}
                size={GIANT_DICE_SIZE}
                canRoll={canRoll && roll.die1 === null}
                onRoll={rollDice}
              />
              <Dice
                value={roll.die2}
                size={GIANT_DICE_SIZE}
                canRoll={canRoll && roll.die1 !== null && roll.die2 === null}
                onRoll={rollDice}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default DiceDisplay;
