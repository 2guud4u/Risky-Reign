import React from 'react';
import { useGameState, usePlayers } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import Dice from '../components/ui/Dice';
import GameIcon from '../components/ui/GameIcon';
import { TintedImg } from '../components/TintedSprite';
import { CANNON_UNSTATIONED_ART, INJURED_SOLDIER_ART, SOLDIER_ART, WALL_VIEWS } from '../utils/tintedArt';
import { C } from '../theme';
import type { PendingPresentation } from './game/pendingPresentation';

function NameChip({ name, color, mine }: { name: string; color: string | undefined; mine: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-bold text-white"
      style={{ backgroundColor: color ?? C['board.fallback'] }}
    >
      {name}{mine ? ' (you)' : ''}
    </span>
  );
}

/**
 * Wall-gate prompt: while `room.wallGate` is pending, a soldier crossing an
 * enemy wall is held at it. The crosser guesses 1-6 (`wallGuess`), then the
 * wall owner resolves the gate with a d6 (`rollWallGate`) — a match lets the
 * soldier through, a miss leaves it in place. The action is spent either way.
 *
 * Unlike most pending prompts this opens for EVERYONE — a contested crossing
 * is table drama. Only the side that owes the next input sees controls;
 * spectators get the same HUD minus the buttons. After the roll lands the
 * state lingers a few seconds (server-cleared) so everyone sees CROSSED/HELD.
 */
const WallGatePrompt: React.FC<{ presentation: PendingPresentation['wallGate'] }> = ({ presentation }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { wallGuess, rollWallGate } = useSocket();

  const gate = presentation?.gate;
  const step = presentation?.step;
  const mine = presentation?.mine;
  const { colorOf } = usePlayers();

  const me = currentPlayer?.name;
  const soldier = gate ? gameRoom?.board?.soldiers[gate.soldierId] : undefined;

  return (
    <Modal open={!!gate} aria-label="Wall gate" title="Wall gate" width="max-w-[440px]">
      {gate && (
        <div className="flex flex-col gap-3">
          {/* Versus header, battle-HUD style: crosser vs wall owner. */}
          <div className="flex items-center justify-center gap-2">
            <NameChip name={gate.crosserName} color={colorOf(gate.crosserName)} mine={gate.crosserName === me} />
            <GameIcon name="wall" size={18} className="text-ink-faint" />
            <NameChip name={gate.wallOwnerName} color={colorOf(gate.wallOwnerName)} mine={gate.wallOwnerName === me} />
          </div>

          {/* The piece under dispute: the crossing soldier in its owner's
              color, held at the extracted wall sprite. */}
          <div className="flex items-center justify-center gap-6 rounded-lg bg-canvas-sunken border border-ink-faint/40 px-4 py-3">
            <div className="flex flex-col items-center gap-1">
              {soldier?.type === 'cannon' ? (
                // Only an unstationed cannon can move, so it crosses as the
                // gunner carrying its ammo crate.
                <TintedImg art={CANNON_UNSTATIONED_ART} color={colorOf(gate.crosserName) ?? C['board.fallback']} width={86} height={72} />
              ) : (
                <TintedImg
                  art={soldier?.injured ? INJURED_SOLDIER_ART : SOLDIER_ART}
                  color={colorOf(gate.crosserName) ?? C['board.fallback']}
                  width={56}
                  height={72}
                />
              )}
              <span className="text-[11px] font-semibold text-ink-soft">
                {soldier?.type === 'cannon' ? 'Cannon' : 'Soldier'}
              </span>
            </div>
            <TintedImg
              art={WALL_VIEWS.vertical.art}
              color={colorOf(gate.wallOwnerName) ?? C['board.fallback']}
              width={Math.round((56 * WALL_VIEWS.vertical.width) / WALL_VIEWS.vertical.height)}
              height={56}
            />
          </div>

          {/* Dice line: guess on the left, resolving roll on the right. */}
          <div className="flex items-center justify-center gap-4">
            <div className="flex flex-col items-center gap-1">
              <span className="text-[10px] uppercase tracking-wide text-ink-faint font-semibold">
                Guess
              </span>
              {gate.guess !== null ? (
                <Dice value={gate.guess} size={40} circle />
              ) : (
                <div className="w-10 h-10 rounded-full border-2 border-dashed border-ink-faint/50 grid place-items-center text-ink-faint text-lg font-bold">
                  ?
                </div>
              )}
            </div>
            <span className="text-ink-faint text-lg font-bold">vs</span>
            <div className="flex flex-col items-center gap-1">
              <span className="text-[10px] uppercase tracking-wide text-ink-faint font-semibold">
                Roll
              </span>
              {gate.roll !== null ? (
                <Dice value={gate.roll} size={40} circle />
              ) : (
                <div className="w-10 h-10 rounded-full border-2 border-dashed border-ink-faint/50 grid place-items-center text-ink-faint text-lg font-bold">
                  ?
                </div>
              )}
            </div>
          </div>

          {/* Outcome banner once the roll lands. */}
          {step === 'result' && (
            <div
              className={`text-center rounded-md py-1.5 font-extrabold text-[15px] ${
                gate.guess === gate.roll
                  ? 'bg-moss-pale text-moss'
                  : 'bg-clay-pale text-clay'
              }`}
            >
              {gate.guess === gate.roll ? 'CROSSED — the soldier slips through' : 'HELD — the wall stands'}
            </div>
          )}

          {/* Controls — only the side that owes the next input sees them. */}
          {step === 'guess' && (
            mine ? (
              <>
                <p className="m-0 text-[13px] text-ink-soft text-center">
                  Guess {gate.wallOwnerName}&rsquo;s roll — match and your soldier crosses;
                  miss and its action is spent anyway.
                </p>
                <div className="flex gap-2 flex-wrap justify-center">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <Button
                      key={n}
                      variant="unstyled"
                      onClick={() => wallGuess(n)}
                      className="hover:scale-110 active:scale-95 motion-reduce:hover:scale-100 motion-reduce:active:scale-100 transition-transform"
                      title={`Guess ${n}`}
                    >
                      <Dice value={n} size={44} circle />
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <p className="m-0 text-[13px] text-ink-faint text-center italic">
                Waiting for {gate.crosserName} to guess the roll…
              </p>
            )
          )}
          {step === 'roll' && (
            mine ? (
              <>
                <p className="m-0 text-[13px] text-ink-soft text-center">
                  {gate.crosserName} guessed — roll the gate die to see if your wall holds.
                </p>
                <Button variant="primary" onClick={() => rollWallGate()} className="w-full">
                  Roll the gate die
                </Button>
              </>
            ) : (
              <p className="m-0 text-[13px] text-ink-faint text-center italic">
                Waiting for {gate.wallOwnerName} to roll the gate die…
              </p>
            )
          )}
        </div>
      )}
    </Modal>
  );
};

export default WallGatePrompt;
