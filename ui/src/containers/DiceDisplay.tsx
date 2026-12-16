import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { shipStepsForTurn } from 'common';
import { useSocket } from '../contexts/SocketContext';
import { useGameState } from '../contexts/GameContext';
import Dice from '../components/ui/Dice';
import GameIcon from '../components/ui/GameIcon';
import { DICE_RESULT_LINGER_MS } from '../constants';
import { DiceRoll, TURN_DICE_LOOKS, useDiceTray } from '../dice3d/DiceTray';
import type { PendingPresentation } from './game/pendingPresentation';

/** The side length (px) of the giant flat dice (reduced motion / no WebGL). */
const GIANT_DICE_SIZE = 120;

/** Counts rolls: bumps each time the dice reset to unrolled, so each turn's throw gets its own id. */
function useRollEpoch(empty: boolean): number {
  const [epoch, setEpoch] = useState(0);
  const [prevEmpty, setPrevEmpty] = useState(empty);
  if (empty !== prevEmpty) {
    setPrevEmpty(empty);
    if (empty) setEpoch(epoch + 1);
  }
  return epoch;
}

/**
 * The turn-dice surface. During the Dice phase the turn player grabs the two
 * 3D dice and throws them (or taps them); everyone else watches the throw.
 * The total only appears once the dice settle, then lingers for
 * DICE_RESULT_LINGER_MS — the last roll stays visible in the corner pill.
 * Without 3D (reduced motion, no WebGL) the giant flat dice are clicked
 * instead, one click per die.
 */
const DiceDisplay: React.FC<{ dice: PendingPresentation['dice'] }> = ({ dice }) => {
  const { rollDice } = useSocket();
  const reduce = useReducedMotion();
  const tray = useDiceTray();

  const { roll, roller, mode } = dice;
  const { gameRoom } = useGameState();
  const { die1, die2 } = roll;
  const bothRolled = die1 !== null && die2 !== null;
  const epoch = useRollEpoch(die1 === null && die2 === null);
  // Hold the result while the throw is in the air.
  const revealed = bothRolled && !tray.busy;
  // Wind: how many vertices any ship can sail this turn — ceil(dice/2), the
  // same allowance the server grants each ship (Rules.md "Wind Movement").
  const wind = revealed ? shipStepsForTurn(roll) : null;

  // Linger: when the result is revealed (hidden → shown), keep the card up
  // briefly. The previous value starts as null so a reload with the roll
  // already complete doesn't trigger it.
  const [linger, setLinger] = useState(false);
  const prevRevealed = useRef<boolean | null>(null);
  useEffect(() => {
    const prev = prevRevealed.current;
    prevRevealed.current = revealed;
    if (prev !== false || !revealed) {
      if (!revealed) setLinger(false);
      return;
    }
    setLinger(true);
    const timer = window.setTimeout(() => setLinger(false), DICE_RESULT_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  const canRoll = mode === 'roll';
  const flat = !tray.enabled;
  const show = canRoll || mode === 'watch' || (mode === 'result' && (linger || !revealed));
  const status = revealed
    ? `${roller} rolled ${die1 + die2}`
    : bothRolled ? `${roller} is rolling…`
    : canRoll ? (flat ? 'Click each die to roll it' : 'Grab the dice and throw them')
    : `Waiting for ${roller} to roll`;
  // Setup rounds leave the dice unrolled for many turns; only a Dice phase
  // (or a roll in progress) is a throw.
  const throwing = gameRoom?.turnState.phase === 'Dice' || die1 !== null || die2 !== null;

  return (
    // Keep interactivity on a live ancestor outside AnimatePresence. The
    // exiting card can retain its last props, but cannot eat clicks or focus.
    <div
      {...{ inert: !canRoll }}
      className={`fixed inset-0 z-[45] flex justify-center pointer-events-none ${flat ? 'items-center' : 'items-start pt-[14vh]'}`}
    >
      {throwing && (
        <DiceRoll
          id={`turn-dice:${epoch}`}
          values={[die1, die2]}
          looks={TURN_DICE_LOOKS}
          canThrow={canRoll}
          // The server rolls one die per call.
          onThrow={() => {
            if (die1 === null) rollDice();
            if (die2 === null) rollDice();
          }}
          label="Throw the dice"
        />
      )}
      <AnimatePresence>
        {show && (
          <motion.div
            className={`flex flex-col items-center gap-4 bg-black/75 rounded-xl shadow-pop ${flat ? 'px-10 py-8' : 'px-6 py-3'} ${canRoll && flat ? 'pointer-events-auto' : ''}`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 10 }}
            transition={reduce ? { duration: 0.12 } : { type: 'spring', stiffness: 460, damping: 28 }}
          >
            <div className="text-white text-lg font-bold">{status}</div>
            {gameRoom?.shipsEnabled && wind !== null && (
              <div
                className="w-16 h-16 rounded-full bg-white/10 border-2 border-sky-soft flex flex-col items-center justify-center gap-0.5 relative overflow-hidden"
                title={`Wind: ${wind} — how many vertices each ship can sail this Action phase`}
              >
                {/* Wind glyph as the disc's background; the readout sits on top. */}
                <GameIcon name="wind" size={64} className="absolute inset-0 text-sky-soft/40" />
                <span className="relative text-sky-soft font-bold text-2xl leading-none">{wind}</span>
                <span className="relative text-sky-soft font-bold text-xs leading-none">Wind</span>
              </div>
            )}
            {flat && (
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
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default DiceDisplay;
