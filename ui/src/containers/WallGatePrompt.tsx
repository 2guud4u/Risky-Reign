import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import type { WallGateState } from 'common';
import { useGameState, usePlayers } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Button from '../components/ui/Button';
import Dice from '../components/ui/Dice';
import { DiceRoll, dieLook, useDiceTray } from '../dice3d/DiceTray';
import GameIcon from '../components/ui/GameIcon';
import { DICE_RESULT_LINGER_MS } from '../constants';
import { useCombatReducedMotion } from '../utils/combatReplay';
import { C } from '../theme';
import type { BoardFocusTarget } from './focus/boardFocus';
import { useFocusBarRef } from './focus/FocusBar';
import { presentWallGate } from './game/pendingPresentation';
import type { PendingPresentation } from './game/pendingPresentation';
import { sameGate, useResultHeld, wallGateRollId } from './game/dicePresentation';

/** Garrison stack height at board soldier scale: the held soldier and the
 *  wall owner's garrison can stand above or below either vertex. */
const GARRISON_STACK_H = 46;
/** Smallest board span the locked wall-gate camera shows. */
const WALL_GATE_MIN_VIEW_SIZE = 120;

/** The last resolved gate; `expired` once its die has landed and the result
 *  has been readable for DICE_RESULT_LINGER_MS. */
interface ResolvedGate {
  gate: WallGateState;
  expired: boolean;
}

/** The wall-gate bar this client shows, held result included. Undefined
 *  without a provider: the bar and camera follow the room's gate alone. */
const WallGateHoldContext = createContext<PendingPresentation['wallGate'] | undefined>(undefined);

/**
 * Keeps a resolved wall gate on screen after the server clears it, while its
 * die is still in the air and for DICE_RESULT_LINGER_MS after it lands, so
 * the roller and spectators read CROSSED/HELD. One instance feeds both the
 * bar and `useWallGateFocus`, so the camera and the bar always agree.
 */
export const WallGateHoldProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { inFlight, isRegistered } = useDiceTray();
  const live = gameRoom?.wallGate ?? null;
  const [resolved, setResolved] = useState<ResolvedGate | null>(null);
  // Track the room's gate once rolled; a new (unrolled) gate drops the old one.
  // A cleared gate whose die the tray never saw (this client joined after
  // the roll, or the throw never happened) drops it at once — only a
  // registered or in-flight throw earns the linger.
  const thrown =
    resolved !== null &&
    (inFlight.has(wallGateRollId(resolved.gate)) || isRegistered(wallGateRollId(resolved.gate)));
  if (live && (live.roll === null ? resolved !== null : !resolved || !sameGate(resolved.gate, live))) {
    setResolved(live.roll === null ? null : { gate: live, expired: false });
  } else if (!live && resolved !== null && !thrown) {
    setResolved(null);
  }

  const resolvedGate = resolved?.gate ?? null;
  const expired = resolved?.expired ?? false;
  const landed = resolvedGate !== null && !inFlight.has(wallGateRollId(resolvedGate));
  useEffect(() => {
    if (!resolvedGate || expired || !landed) return;
    const timer = window.setTimeout(
      () => setResolved((r) => (r && r.gate === resolvedGate ? { ...r, expired: true } : r)),
      DICE_RESULT_LINGER_MS
    );
    return () => window.clearTimeout(timer);
  }, [resolvedGate, expired, landed]);

  const held = !live && !expired ? resolvedGate : null;
  const value = useMemo(
    () => (gameRoom ? presentWallGate(gameRoom, currentPlayer, held) : null),
    [gameRoom, currentPlayer, held]
  );
  return <WallGateHoldContext.Provider value={value}>{children}</WallGateHoldContext.Provider>;
};

/** True while this client shows the wall-gate bar, held result included. */
export function useWallGateShown(): boolean {
  return !!useContext(WallGateHoldContext);
}

/**
 * Camera target while this client shows the wall-gate bar (including its
 * lingering result): the midpoint of the walled edge, spanning both vertices
 * and the garrisons stacked at them. Null whenever the bar is not shown.
 */
export function useWallGateFocus(): BoardFocusTarget | null {
  const shownByHold = useContext(WallGateHoldContext);
  const { gameRoom, currentPlayer } = useGameState();
  const shown = shownByHold !== undefined ? shownByHold : gameRoom ? presentWallGate(gameRoom, currentPlayer) : null;
  const board = gameRoom?.board;
  const edge = shown ? board?.edges[shown.gate.edgeId] : undefined;
  const a = edge ? board?.vertices[edge.vertexAId]?.position : undefined;
  const b = edge ? board?.vertices[edge.vertexBId]?.position : undefined;
  const x = a && b ? (a.x + b.x) / 2 : null;
  const y = a && b ? (a.y + b.y) / 2 : null;
  const viewSize = a && b
    ? Math.max(
      WALL_GATE_MIN_VIEW_SIZE,
      Math.round((Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) + 2 * GARRISON_STACK_H) * 1.2)
    )
    : WALL_GATE_MIN_VIEW_SIZE;
  if (!shown || x === null || y === null) return null;
  const { gate } = shown;
  const me = currentPlayer?.name;
  return {
      eventId: `gate:${gate.id}`,
    participant: me === gate.crosserName || me === gate.wallOwnerName,
    point: { x, y },
    viewSize,
  };
}

function NameChip({ name, color, mine }: { name: string; color: string | undefined; mine: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold text-white min-w-0 truncate"
      style={{ backgroundColor: color ?? C['board.fallback'] }}
    >
      {name}{mine ? ' (you)' : ''}
    </span>
  );
}

/** An empty die slot: the value isn't known (or isn't revealed) yet. */
const DieSlot: React.FC = () => (
  <div className="w-9 h-9 rounded-full border-2 border-dashed border-ink-faint/50 grid place-items-center text-ink-muted text-md font-bold">
    ?
  </div>
);

interface WallGateBarProps {
  gate: WallGateState;
  step: 'guess' | 'roll' | 'result';
  mine: boolean;
  gateRollId: string;
}

const WallGateBarInner: React.FC<WallGateBarProps> = ({ gate, step, mine, gateRollId }) => {
  const barRef = useFocusBarRef();
  const isPresent = useIsPresent();
  const reduce = useCombatReducedMotion();
  const { gameRoom, currentPlayer } = useGameState();
  const { wallGuess } = useSocket();
  const { colorOf } = usePlayers();
  const tray = useDiceTray();
  // The gate die stays hidden while it is still in the air — or while the
  // coordinator holds its result (the bar keeps the registration mounted).
  const held = useResultHeld(gateRollId) || tray.inFlight.has(gateRollId);
  const revealed = gate.roll !== null && !held;
  const me = currentPlayer?.name;
  // For multi-soldier gates, show the first soldier for display purposes.
  const firstSoldierId = gate.soldierIds[0];
  const soldier = gameRoom?.board?.soldiers[firstSoldierId];
  const n = gate.soldierIds.length;
  const es = n === 1 ? '' : 'es';
  // Per-soldier: a soldier crosses when ITS guess matches the one roll.
  const crossedCount = gate.guesses !== null && gate.roll !== null
    ? gate.guesses.filter((g) => g === gate.roll).length
    : 0;
  // Draft guesses for the crosser's picker: one face per soldier, chosen
  // independently; undefined entries stay "?" until picked.
  const [draft, setDraft] = useState<(number | undefined)[]>(() => Array(n).fill(undefined));
  const allPicked = draft.every((g) => g !== undefined);
  const submit = (): void => {
    if (draft.some((g) => g === undefined)) return;
    wallGuess(gate.id, draft.filter((g): g is number => g !== undefined));
  };

  return (
    <motion.div
      className="fixed inset-x-0 bottom-0 z-50 flex justify-center pl-[4.5rem] pr-2 lg:pl-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pointer-events-none"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 40 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: 40 }}
      transition={reduce ? { duration: 0.12 } : { type: 'spring', stiffness: 420, damping: 34 }}
    >
      <section
        ref={barRef}
        data-focus-bar
        aria-label="Wall gate"
        className={`w-full max-w-3xl max-h-[45vh] overflow-y-auto bg-canvas-raised rounded-xl shadow-pop p-2.5 md:p-3 flex flex-col gap-2.5 ${
          isPresent ? 'pointer-events-auto' : ''
        }`}
      >
        {/* Header: crosser vs wall owner, then the dice line (guess vs roll). */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <h2 className="m-0 flex flex-col gap-1 min-w-0">
            <span className="flex items-center gap-2 min-w-0">
              <NameChip name={gate.crosserName} color={colorOf(gate.crosserName)} mine={gate.crosserName === me} />
              <GameIcon name="wall" size={16} className="text-ink-muted shrink-0" />
              <NameChip name={gate.wallOwnerName} color={colorOf(gate.wallOwnerName)} mine={gate.wallOwnerName === me} />
            </span>
            <span className="text-2xs uppercase tracking-wide text-ink-muted font-semibold">
              Wall gate · {n === 1 ? (soldier?.type === 'cannon' ? 'Cannon' : 'Soldier') : `${n} soldiers`} crossing
            </span>
          </h2>
          <div className="flex items-center gap-3">
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-2xs uppercase tracking-wide text-ink-muted font-semibold">Guess{es}</span>
              {gate.guesses !== null ? (
                <div className="flex gap-1">
                  {gate.guesses.map((g, i) => (
                    <Dice key={i} value={g} size={36} circle />
                  ))}
                </div>
              ) : step === 'guess' && mine && n > 1 ? (
                <div className="flex gap-1">
                  {draft.map((g, i) =>
                    g === undefined ? <DieSlot key={i} /> : <Dice key={i} value={g} size={36} circle />
                  )}
                </div>
              ) : (
                <DieSlot />
              )}
            </div>
            <span className="text-ink-muted text-md font-bold">vs</span>
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-2xs uppercase tracking-wide text-ink-muted font-semibold">Roll</span>
              {revealed ? <Dice value={gate.roll} size={36} circle /> : <DieSlot />}
            </div>
          </div>
        </div>

        {/* Outcome banner once the roll lands. */}
        {step === 'result' && revealed && (
          <div
            className={`text-center rounded-md py-1.5 font-extrabold text-base ${
              crossedCount === n ? 'bg-moss-pale text-moss-deep' : 'bg-clay-pale text-clay-deep'
            }`}
          >
            {n === 1 
              ? (crossedCount === 1 ? 'CROSSED — the soldier slips through' : 'HELD — the wall stands')
              : `Rolled ${gate.roll} · ${crossedCount} of ${n} crossed`
            }
          </div>
        )}

        {/* Controls — only the side that owes the next input sees them. */}
        {step === 'guess' && (
          mine ? (
            n === 1 ? (
              <div className="flex flex-col md:flex-row md:items-center gap-2">
                <p className="m-0 text-sm text-ink-soft md:flex-1">
                  Guess {gate.wallOwnerName}&rsquo;s roll — match and your soldier crosses; miss and its action is spent anyway.
                </p>
                <div className="flex gap-1.5 flex-wrap justify-center">
                  {[1, 2, 3, 4, 5, 6].map((face) => (
                    <Button key={face} variant="unstyled" onClick={() => wallGuess(gate.id, [face])} title={`Guess ${face}`}>
                      <Dice value={face} size={40} circle />
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="m-0 text-sm text-ink-soft">
                  One roll decides everyone — pick a number per soldier; each matching soldier crosses, and all {n} spend an action.
                </p>
                {gate.soldierIds.map((soldierId, i) => {
                  const s = gameRoom?.board?.soldiers[soldierId];
                  const label = s?.type === 'cannon' ? 'Cannon' : `Soldier ${i + 1}`;
                  return (
                    <div key={soldierId} className="flex flex-wrap items-center gap-1.5">
                      <span className="text-2xs uppercase tracking-wide text-ink-muted font-semibold w-16 shrink-0">
                        {label}
                      </span>
                      {[1, 2, 3, 4, 5, 6].map((face) => {
                        const picked = draft[i] === face;
                        return (
                          <Button
                            key={face}
                            variant="unstyled"
                            onClick={() => setDraft((d) => d.map((g, k) => (k === i ? face : g)))}
                            title={`Guess ${face} for ${label}`}
                            aria-pressed={picked}
                            className={`rounded-full ${picked ? 'ring-2 ring-gold' : ''}`}
                          >
                            <Dice value={face} size={32} circle />
                          </Button>
                        );
                      })}
                    </div>
                  );
                })}
                <div className="flex justify-end">
                  <Button variant="primary" onClick={submit} disabled={!allPicked}>
                    Lock in {n} guesses
                  </Button>
                </div>
              </div>
            )
          ) : (
            <p className="m-0 text-sm text-ink-muted italic">
              Waiting for {gate.crosserName} to guess the roll…
            </p>
          )
        )}
        {step === 'roll' && !held && (
          mine ? (
            <div className="flex flex-col md:flex-row md:items-center gap-2">
              <p className="m-0 text-sm text-ink-soft md:flex-1">
                {n === 1
                  ? `${gate.crosserName} guessed — roll the gate die to see if your wall holds.`
                  : `${gate.crosserName} picked ${n} numbers. Roll once for everyone.`
                }
              </p>
              <Button variant="primary" onClick={() => tray.throwNow(gateRollId)} className="md:w-auto w-full">
                Roll the gate die
              </Button>
            </div>
          ) : (
            <p className="m-0 text-sm text-ink-muted italic">
              Waiting for {gate.wallOwnerName} to roll the gate die…
            </p>
          )
        )}
      </section>
    </motion.div>
  );
};

/**
 * Wall-gate bar: while `room.wallGate` is pending, a soldier crossing an
 * enemy wall is held at it and the board camera locks on the walled edge
 * (`useWallGateFocus`). The crosser guesses 1-6 (`wallGuess`), then the wall
 * owner resolves the gate with a d6 (`rollWallGate`) — a match lets the
 * soldier through, a miss leaves it in place. The action is spent either way.
 *
 * Unlike most pending prompts this opens for EVERYONE — a contested crossing
 * is table drama. Only the side that owes the next input sees controls;
 * spectators get the same bar minus the buttons. After the roll lands the
 * state lingers a few seconds (server-cleared) so everyone sees CROSSED/HELD;
 * under `WallGateHoldProvider` the bar also outlives the server's clear while
 * the gate die is still in the air, plus a short read.
 */
const WallGatePrompt: React.FC<{ presentation: PendingPresentation['wallGate'] }> = (props) => {
  const { rollWallGate } = useSocket();
  const { colorOf } = usePlayers();
  const shownByHold = useContext(WallGateHoldContext);
  const presentation = shownByHold !== undefined ? shownByHold : props.presentation;
  const gate = presentation?.gate;
  const rollId = gate ? wallGateRollId(gate) : '';
  return (
    <>
      {/* Registered outside the animated bar so the die is never tied to an exit frame. */}
      {gate && presentation && (presentation.step === 'roll' || gate.roll !== null) && (
        <DiceRoll
          id={rollId}
          values={[gate.roll]}
          looks={[dieLook(colorOf(gate.wallOwnerName) ?? C['board.fallback'])]}
          canThrow={presentation.step === 'roll' && presentation.mine}
          onThrow={() => rollWallGate(gate.id)}
          label="Throw the gate die"
        />
      )}
      <AnimatePresence>
        {gate && presentation && (
          <WallGateBarInner
            key={gate.id}
            gate={gate}
            step={presentation.step}
            mine={presentation.mine}
            gateRollId={rollId}
          />
        )}
      </AnimatePresence>
    </>
  );
};

export default WallGatePrompt;
