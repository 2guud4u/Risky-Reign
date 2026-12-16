import React, { createContext, useContext, useMemo } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import type {
  Board,
  CannonDuelShot,
  CannonShotState,
  CannonShotVictim,
  CannonWallShot,
  PixelCoord,
} from 'common';
import { owedDice, owedRollers } from 'common';
import { useGameState, usePlayers } from '../../contexts/GameContext';
import { useSocket } from '../../contexts/SocketContext';
import Button from '../../components/ui/Button';
import Chip from '../../components/ui/Chip';
import Dice from '../../components/ui/Dice';
import GameIcon from '../../components/ui/GameIcon';
import { TintedImg } from '../../components/TintedSprite';
import { CANNON_STATIONED_ART, WALL_VIEWS } from '../../utils/tintedArt';
import { FIGHT_GAP, ROW_H, TROOP_ART, TROOP_R } from '../../constants';
import { playerColorMap } from '../../utils/soldierPlacement';
import { BattleArmies } from '../../components/battle/BattleArmies';
import { BattleTroop } from '../../components/battle/BattleTroop';
import { Fight, MapFightLayer } from '../../components/battle/FightStage';
import { RollingPrompt } from '../../components/battle/RollingPrompt';
import type { TroopSlot } from '../../types/battleModal';
import { useCombatReducedMotion, useCombatReplay, computeShotFights } from '../../utils/combatReplay';
import { DiceRoll, dieLook, useDiceTray } from '../../dice3d/DiceTray';
import { C } from '../../theme';
import type { BoardFocusTarget } from '../focus/boardFocus';
import { useFocusBarRef } from '../focus/FocusBar';
import { BATTLE_BOARD_SCALE } from './BattleScene';

/**
 * Cannon shot on the main board: while `room.cannonShot` is set, a shot is on
 * the table for EVERYONE and the board camera locks on it.
 *  - Duel (Single or Chain shot): firing opens it pending — the board
 *    freezes like a battle. At the targets' vertex the shot is staged like a
 *    battle round: the cannon left of the clash line, one row per target on
 *    the right. The shooter clicks the CANNON to roll its die and fire; each
 *    victim's owner clicks their SOLDIER to roll its dodge die (the server
 *    rolls only disconnected seats and any remaining dice at the deadline).
 *    The instant the last die is in, the outcome replays row by row — the
 *    cannon fires, each victim dodges or takes it — then the casualties stay
 *    on show until the shooter dismisses the result with Continue.
 *  - Wall (GLOSSARY "Wall" breach): the board marks the cannon's aim at the
 *    wall. A Single shot sits pending while the shooter owes the breach die
 *    (the server rolls at the deadline or on disconnect) and the board
 *    freezes — then everyone sees the die and BREACHED / HELD until the
 *    shooter dismisses it. An Explosive shot never rolls: it lands straight
 *    on the reveal with its guaranteed breach.
 */

/** Smallest board span the cannon camera shows: the targets' neighbourhood stays readable. */
const CANNON_MIN_VIEW_SIZE = 70;

/** One resolved duel's fights, captured once for the in-board replay. */
interface ShotReplay {
  fights: Fight[];
  hiddenIds: ReadonlySet<string>;
}

interface DuelScene {
  kind: 'duel';
  shot: CannonDuelShot;
  me: string | undefined;
  colors: Record<string, string>;
  colorFor: (name: string) => string;
  /** The targets' vertex: the arena's center. */
  center: PixelCoord;
  rangedOrigin: PixelCoord | null;
  /** Some die is owed or still in the air: no outcomes yet. */
  rolling: boolean;
  slots: { cannon: TroopSlot; victims: TroopSlot[] };
  /** The resolved shot being shown; null while rolling. */
  shotKey: string | null;
  replay: { input: ShotReplay; onDone: () => void } | null;
  trayBusy: boolean;
  reduce: boolean;
  /** Throw a die in the tray: the cannon's (null) or a victim's. */
  throwDie: (soldierId: string | null) => void;
  focus: BoardFocusTarget | null;
}

interface WallScene {
  kind: 'wall';
  shot: CannonWallShot;
  me: string | undefined;
  colorFor: (name: string) => string;
  /** The firing cannon's vertex; missing only on a malformed board. */
  cannonPos: PixelCoord | null;
  /** The walled edge's midpoint; missing only on a malformed board. */
  wallPos: PixelCoord | null;
  trayBusy: boolean;
  reduce: boolean;
  throwDie: () => void;
  focus: BoardFocusTarget | null;
}

type CannonScene = DuelScene | WallScene;

const CannonSceneContext = createContext<CannonScene | null>(null);

/** A shot from an older snapshot may lack targetVertexId; its vertexId was
 *  the victims' vertex then. */
const targetOf = (shot: CannonDuelShot) => shot.targetVertexId ?? shot.vertexId;

const duelRollId = (shot: CannonDuelShot, soldierId: string | null) =>
  `cannon-shot:${shot.cannonId}:${targetOf(shot)}:${soldierId ?? 'cannon'}`;

const wallRollId = (shot: CannonWallShot) => `wall-shot:${shot.cannonId}:${shot.edgeId}`;

function cannonPosition(board: Board, cannonId: string): PixelCoord | null {
  const cannon = board.soldiers[cannonId];
  return (cannon && board.vertices[cannon.vertexId]?.position) ?? null;
}

function edgeMidpoint(board: Board, edgeId: string): PixelCoord | null {
  const edge = board.edges[edgeId];
  const a = edge && board.vertices[edge.vertexAId]?.position;
  const b = edge && board.vertices[edge.vertexBId]?.position;
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
}

/**
 * Where the cannon camera locks and how much board it spans. Duel: the arena
 * at the targets' vertex as laid out by `layoutShot` (troop sprites reach ~2
 * troop radii past a slot), drawn at BATTLE_BOARD_SCALE. Wall: the board's
 * own cannon and wall, so the span covers both in world units.
 */
function focusFor(shot: CannonShotState | null, board: Board | null): BoardFocusTarget | null {
  if (!shot || !board) return null;
  if (shot.kind === 'wall') {
    const wallPos = edgeMidpoint(board, shot.edgeId);
    if (!wallPos) return null;
    const cannonPos = cannonPosition(board, shot.cannonId) ?? wallPos;
    const point = { x: (cannonPos.x + wallPos.x) / 2, y: (cannonPos.y + wallPos.y) / 2 };
    const half =
      Math.max(Math.abs(cannonPos.x - wallPos.x), Math.abs(cannonPos.y - wallPos.y)) / 2 +
      2 * TROOP_R * BATTLE_BOARD_SCALE;
    return { point, viewSize: Math.max(CANNON_MIN_VIEW_SIZE, Math.round(2 * half * 1.2)) };
  }
  const center = board.vertices[targetOf(shot)]?.position;
  if (!center) return null;
  const origin = cannonPosition(board, shot.cannonId) ?? board.vertices[shot.vertexId]?.position ?? center;
  const half = Math.max(FIGHT_GAP, ((shot.victims.length - 1) / 2) * ROW_H);
  const span = 2 * (half + 2 * TROOP_R) * BATTLE_BOARD_SCALE * 1.2;
  return {
    point: { x: (origin.x + center.x) / 2, y: (origin.y + center.y) / 2 },
    viewSize: Math.max(CANNON_MIN_VIEW_SIZE, Math.ceil(span + 1.2 * Math.max(Math.abs(origin.x - center.x), Math.abs(origin.y - center.y)))),
    hiddenSoldierIds: new Set([shot.cannonId, ...shot.victims.map((v) => v.soldierId)]),
  };
}

/**
 * Per-shot UI state shared by the board layer (the arena or the wall aim)
 * and the bottom bar (prompts, dice, verdict, Continue). Registers the shot's
 * dice with the 3D tray.
 */
export const CannonSceneProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { colorOf } = usePlayers();
  const { rollCannonShot, rollWallShot } = useSocket();
  const tray = useDiceTray();
  const reduce = useCombatReducedMotion();
  const colors = useMemo(() => playerColorMap(gameRoom), [gameRoom]);
  const shot = gameRoom?.cannonShot ?? null;
  const board = gameRoom?.board ?? null;
  const me = currentPlayer?.name;
  const colorFor = (name: string) => colors[name] ?? C['board.fallback'];
  const focus = useMemo(() => focusFor(shot, board), [shot, board]);

  const duel = shot && shot.kind !== 'wall' ? shot : null;
  const center = duel && board ? board.vertices[targetOf(duel)]?.position ?? null : null;
  const pending = !!duel && (duel.cannonRoll === null || duel.victims.some((v) => v.roll === null));
  // Until the thrown dice settle the shot still reads as rolling.
  const rolling = pending || tray.busy;
  const slots = duel && center ? layoutShot(duel, center, targetOf(duel), rolling) : null;

  // The resolved shot replays once, then hands the arena back to the lineup.
  const shotKey = !duel || rolling || !slots ? null : `${duel.cannonId}:${targetOf(duel)}`;
  const replay = useCombatReplay(shotKey, !reduce, (): ShotReplay | null => {
    const fights = duel && computeShotFights(duel, colorOf);
    if (!duel || !fights || !slots) return null;
    fights.forEach((fight, i) => {
      fight.rowY = slots.victims[i].y;
    });
    return { fights, hiddenIds: new Set([duel.cannonId, ...duel.victims.map((v) => v.soldierId)]) };
  });

  let scene: CannonScene | null = null;
  let rolls: React.ReactNode = null;
  if (duel && center && slots) {
    scene = {
      kind: 'duel',
      shot: duel,
      me,
      colors,
      colorFor,
      center,
      rangedOrigin: board && (cannonPosition(board, duel.cannonId) ?? board.vertices[duel.vertexId]?.position) || null,
      rolling,
      slots,
      shotKey,
      replay,
      trayBusy: tray.busy,
      reduce,
      throwDie: (soldierId) => tray.throwNow(duelRollId(duel, soldierId)),
      focus,
    };
    rolls = (
      <>
        <DiceRoll
          id={duelRollId(duel, null)}
          values={[duel.cannonRoll]}
          looks={[dieLook(colorFor(duel.shooterName))]}
          canThrow={duel.shooterName === me && duel.cannonRoll === null}
          onThrow={() => rollCannonShot(null)}
          label="Throw the cannon's die"
        />
        {duel.victims.map((v) => (
          <DiceRoll
            key={v.soldierId}
            id={duelRollId(duel, v.soldierId)}
            values={[v.roll]}
            looks={[dieLook(colorFor(v.ownerName))]}
            canThrow={v.ownerName === me && v.roll === null}
            onThrow={() => rollCannonShot(v.soldierId)}
            label="Throw your soldier's die"
          />
        ))}
      </>
    );
  } else if (shot?.kind === 'wall') {
    scene = {
      kind: 'wall',
      shot,
      me,
      colorFor,
      cannonPos: board ? cannonPosition(board, shot.cannonId) : null,
      wallPos: board ? edgeMidpoint(board, shot.edgeId) : null,
      trayBusy: tray.busy,
      reduce,
      throwDie: () => tray.throwNow(wallRollId(shot)),
      focus,
    };
    if (!shot.explosive) {
      rolls = (
        <DiceRoll
          id={wallRollId(shot)}
          values={[shot.roll]}
          looks={[dieLook(colorFor(shot.shooterName))]}
          canThrow={shot.shooterName === me && shot.roll === null}
          onThrow={() => rollWallShot()}
          label="Throw the breach die"
        />
      );
    }
  }

  // The tree shape never changes with the shot, so the game screen below
  // keeps its state when a shot starts or ends.
  return (
    <CannonSceneContext.Provider value={scene}>
      {rolls}
      {children}
    </CannonSceneContext.Provider>
  );
};

/** Where the board camera locks while a shot is on the table; null otherwise. */
export function useCannonFocus(): BoardFocusTarget | null {
  return useContext(CannonSceneContext)?.focus ?? null;
}

/**
 * The shot drawn on the main board, in board world units. Duel: the arena at
 * the targets' vertex — the cannon facing its targets across the clash line
 * (click your piece to roll), then the resolved shot replayed in place,
 * scaled about the vertex like a battle. Wall: the cannon's aim line and a
 * reticle on the wall under fire. Belongs inside the board's <svg>.
 */
export const CannonBoardLayer: React.FC = () => {
  const scene = useContext(CannonSceneContext);
  if (!scene) return null;
  return scene.kind === 'duel' ? <DuelBoardLayer scene={scene} /> : <WallBoardLayer scene={scene} />;
};

const DuelBoardLayer: React.FC<{ scene: DuelScene }> = ({ scene }) => {
  const { shot, center, slots, rolling, me, replay, shotKey } = scene;
  const origin = scene.rangedOrigin;
  if (origin && (origin.x !== center.x || origin.y !== center.y)) {
    const dx = center.x - origin.x;
    const dy = center.y - origin.y;
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    const troop = (slot: TroopSlot, cannon: boolean, y = 0) => (
      <BattleTroop slot={{ ...slot, x: 0, y }} centerX={cannon ? 1 : 0}
        mine={rolling && slot.s.rollNum === null && slot.s.soldier.owner === me}
        rolling={scene.trayBusy && slot.s.rollNum !== null} colors={scene.colors}
        onRoll={(id) => scene.throwDie(cannon ? null : id)} />
    );
    return <g>
      <g transform={`translate(${origin.x} ${origin.y}) rotate(${angle}) scale(${BATTLE_BOARD_SCALE})`}>
        {troop(slots.cannon, true)}
      </g>
      <g transform={`translate(${center.x} ${center.y}) scale(${BATTLE_BOARD_SCALE})`}>
        {slots.victims.map(slot => <g key={slot.s.soldier.id}>{troop(slot, false, slot.y - center.y)}</g>)}
      </g>
      {replay && slots.victims.map((slot, i) => {
        const fraction = replay.input.fights[i].outcome === 'miss' ? 0.85 : 1;
        return <motion.circle key={`${shotKey}:${slot.s.soldier.id}`} r={1.4} fill={C['fight.ball']} pointerEvents="none"
          initial={{ cx: origin.x, cy: origin.y, opacity: 0 }}
          animate={{ cx: origin.x + dx * fraction, cy: origin.y + (dy + (slot.y - center.y) * BATTLE_BOARD_SCALE) * fraction, opacity: [0, 1, 1, 0] }}
          transition={{ delay: i * 0.45, duration: 0.4, ease: 'linear' }}
          onAnimationComplete={i === slots.victims.length - 1 ? replay.onDone : undefined} />;
      })}
    </g>;
  }
  return (
    <g
      transform={`translate(${center.x} ${center.y}) scale(${BATTLE_BOARD_SCALE}) translate(${-center.x} ${-center.y})`}
    >
      <BattleArmies
        center={center}
        attackerSlots={[slots.cannon]}
        defenderSlots={slots.victims}
        troopSpread={Math.max(2, shot.victims.length) * ROW_H}
        canRoll={(s) => rolling && s.rollNum === null && s.soldier.owner === me}
        rollingSoldierId={null}
        colors={scene.colors}
        onRoll={(id) => scene.throwDie(id === shot.cannonId ? null : id)}
        hiddenIds={replay?.input.hiddenIds}
        rollsHidden={scene.trayBusy}
      />
      {replay && shotKey && (
        <MapFightLayer key={shotKey} fights={replay.input.fights} x={center.x} onDone={replay.onDone} />
      )}
    </g>
  );
};

/** Reticle radius on the wall under fire (board units). */
const WALL_RETICLE_R = 9;

const WallBoardLayer: React.FC<{ scene: WallScene }> = ({ scene }) => {
  const { shot, cannonPos, wallPos, reduce } = scene;
  if (!wallPos) return null;
  const resolved = shot.explosive || (shot.roll !== null && !scene.trayBusy);
  const stroke = !resolved ? C['fight.line'] : shot.breached ? C['board.danger'] : C['board.check'];
  const r = WALL_RETICLE_R;
  return (
    <g pointerEvents="none">
      {cannonPos && (
        <line
          x1={cannonPos.x}
          y1={cannonPos.y}
          x2={wallPos.x}
          y2={wallPos.y}
          stroke={C['fight.line']}
          strokeWidth={1.5}
          strokeDasharray="4 3"
          opacity={0.7}
        />
      )}
      <motion.g
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
        animate={!resolved && !reduce ? { scale: [1, 1.15, 1] } : { scale: 1 }}
        transition={!resolved && !reduce ? { duration: 1.2, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }}
      >
        <circle cx={wallPos.x} cy={wallPos.y} r={r} fill="none" stroke={stroke} strokeWidth={2} />
        <path
          d={`M${wallPos.x - r * 1.4} ${wallPos.y}h${r * 0.8}M${wallPos.x + r * 0.6} ${wallPos.y}h${r * 0.8}M${wallPos.x} ${wallPos.y - r * 1.4}v${r * 0.8}M${wallPos.x} ${wallPos.y + r * 0.6}v${r * 0.8}`}
          stroke={stroke}
          strokeWidth={2}
          strokeLinecap="round"
        />
      </motion.g>
    </g>
  );
};

/** Bottom bar over the board while a shot is on the table; AnimatePresence
 *  keeps the last shot for its exit frame. */
export const CannonBar: React.FC = () => {
  const scene = useContext(CannonSceneContext);
  return (
    <AnimatePresence>
      {scene &&
        (scene.kind === 'duel' ? (
          <DuelBar key={`duel:${scene.shot.cannonId}`} scene={scene} />
        ) : (
          <WallBar key={`wall:${scene.shot.cannonId}:${scene.shot.edgeId}`} scene={scene} />
        ))}
    </AnimatePresence>
  );
};

/** The bar's frame: fixed to the bottom, sliding up (fading under reduced
 *  motion); only the panel takes pointer events, and not while exiting. */
const BarFrame: React.FC<{ label: string; reduce: boolean; children: React.ReactNode }> = ({
  label,
  reduce,
  children,
}) => {
  const isPresent = useIsPresent();
  const barRef = useFocusBarRef();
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
        aria-label={label}
        className={`w-full max-w-3xl max-h-[45vh] overflow-y-auto bg-canvas-raised rounded-xl shadow-pop p-2.5 md:p-3 flex flex-col gap-2.5 ${
          isPresent ? 'pointer-events-auto' : ''
        }`}
      >
        {children}
      </section>
    </motion.div>
  );
};

// ---------------------------------------------------------------- duel

/** What to do now in the duel: who shoots whom, the dice, the verdict. */
const DuelBar: React.FC<{ scene: DuelScene }> = ({ scene }) => {
  const { continueCannonShot, rollCannonShot } = useSocket();
  const { shot, me, rolling, colorFor } = scene;
  const owners = [...new Set(shot.victims.map((v) => v.ownerName))];
  const label = shot.chained ? 'Chain shot' : 'Single shot';

  return (
    <BarFrame label={label} reduce={scene.reduce}>
      {/* Header: shooter vs the targets' owners, plus the shot type. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0">
        <h2 className="m-0 flex items-center gap-2 text-md font-bold min-w-0">
          <SideName name={shot.shooterName} color={colorFor(shot.shooterName)} you={shot.shooterName === me} />
          <GameIcon name="target" size={14} className="text-ink-soft shrink-0" />
          {/* Dot-first like the shooter: with several owners a trailing dot
              would read as the next name's. */}
          {owners.map((name) => (
            <SideName key={name} name={name} color={colorFor(name)} you={name === me} />
          ))}
        </h2>
        <Chip icon={<GameIcon name="cannon" size={14} className="text-ink-soft" />}>{label}</Chip>
      </div>

      <div className="flex flex-col md:flex-row md:items-start gap-3 md:[&>*]:flex-1 md:[&>*]:min-w-0">
        <div className="flex flex-col gap-2.5">
          {rolling ? (
            <RollingPrompt
              waitingLines={[...owedRollers(shot)]}
              rolling={false}
              myRollPending={!!me && owedDice(shot, me).length > 0}
              onRollAll={
                me && owedDice(shot, me).length > 0
                  ? () => {
                      for (const owed of owedDice(shot, me)) rollCannonShot(owed);
                    }
                  : undefined
              }
            />
          ) : (
            <Verdict shot={shot} me={me} />
          )}
          {!rolling &&
            (shot.shooterName === me ? (
              <Button variant="confirm" onClick={() => continueCannonShot()} className="w-full">
                Continue
              </Button>
            ) : (
              <p className="m-0 text-sm text-ink-soft text-center">Waiting for {shot.shooterName} to continue…</p>
            ))}
          <p className="m-0 text-xs text-ink-soft">The cannon wins ties; a margin of 2+ destroys.</p>
        </div>
        <ShotDice
          shot={shot}
          me={me}
          rolling={rolling}
          hidden={scene.trayBusy}
          colorFor={colorFor}
          onRoll={scene.throwDie}
        />
      </div>
    </BarFrame>
  );
};

/**
 * The arena lineup, staged like a battle round: the cannon left of the clash
 * line, each target on its own row to the right — the rows the replay plays
 * on. Casualties show only once the dice have settled.
 */
function layoutShot(
  shot: CannonDuelShot,
  center: PixelCoord,
  vertexId: string,
  rolling: boolean
): { cannon: TroopSlot; victims: TroopSlot[] } {
  const n = shot.victims.length;
  const cannon: TroopSlot = {
    x: center.x - FIGHT_GAP,
    y: center.y,
    s: {
      soldier: {
        id: shot.cannonId,
        owner: shot.shooterName,
        type: 'cannon',
        stationed: true,
        injured: false,
        vertexId: shot.vertexId,
        aboardShipId: null,
      },
      rollNum: shot.cannonRoll,
      dead: false,
      injured: false,
    },
  };
  const victims = shot.victims.map((v, i): TroopSlot => {
    const before = v.atFire ?? { injured: false, stationed: false };
    const outcome = rolling ? null : v.outcome;
    return {
      x: center.x + FIGHT_GAP,
      y: center.y + (i - (n - 1) / 2) * ROW_H,
      s: {
        soldier: {
          id: v.soldierId,
          owner: v.ownerName,
          type: v.type,
          stationed: before.stationed,
          injured: before.injured,
          vertexId,
          aboardShipId: null,
        },
        rollNum: v.roll,
        dead: outcome === 'kill',
        injured: before.injured || outcome === 'injure',
      },
    };
  });
  return { cannon, victims };
}

/** "Your soldier" / "Bob's injured soldier" / "Bob's cannon". */
function pieceName(v: CannonShotVictim, me: string | undefined): string {
  const piece = v.type === 'cannon' ? 'cannon' : v.atFire?.injured ? 'injured soldier' : 'soldier';
  return `${v.ownerName === me ? 'Your' : `${v.ownerName}'s`} ${piece}`;
}

const OUTCOME_TAG: Record<NonNullable<CannonShotVictim['outcome']>, { text: string; cls: string }> = {
  kill: { text: 'Destroyed', cls: 'bg-clay-pale text-clay-deep' },
  injure: { text: 'Injured', cls: 'bg-gold-pale text-ink' },
  miss: { text: 'Dodged', cls: 'bg-moss-pale text-moss-deep' },
};

/** The headline once every die is in: what the shot did. */
const Verdict: React.FC<{ shot: CannonDuelShot; me: string | undefined }> = ({ shot, me }) => {
  const outcomes = shot.victims.map((v) => v.outcome);
  if (outcomes.length === 0 || outcomes.some((o) => o === null)) return null;
  const count = (o: CannonShotVictim['outcome']) => outcomes.filter((x) => x === o).length;
  const kills = count('kill');
  const injured = count('injure');
  const dodged = count('miss');
  const tone = kills ? OUTCOME_TAG.kill.cls : injured ? OUTCOME_TAG.injure.cls : OUTCOME_TAG.miss.cls;
  let text: string;
  if (outcomes.length === 1) {
    const v = shot.victims[0];
    text =
      v.outcome === 'kill'
        ? `${pieceName(v, me)} was destroyed`
        : v.outcome === 'injure'
          ? `${pieceName(v, me)} was injured`
          : `${pieceName(v, me)} dodged the shot`;
  } else if (dodged === outcomes.length) {
    text = 'Every target dodged the shot';
  } else {
    text = [kills && `${kills} destroyed`, injured && `${injured} injured`, dodged && `${dodged} dodged`]
      .filter(Boolean)
      .join(' · ');
  }
  return <div className={`rounded-lg px-3 py-2 text-center text-base font-extrabold ${tone}`}>{text}</div>;
};

/** The dice on the table: the cannon's die against each target's. */
const ShotDice: React.FC<{
  shot: CannonDuelShot;
  me: string | undefined;
  rolling: boolean;
  /** Dice still in the air: hold every value back. */
  hidden: boolean;
  colorFor: (name: string) => string;
  onRoll: (soldierId: string | null) => void;
}> = ({ shot, me, rolling, hidden, colorFor, onRoll }) => (
  <div className="rounded-lg bg-canvas-sunken border border-ink-faint/40 px-3 py-2 flex flex-col gap-1.5">
    <DieLine
      label={shot.shooterName === me ? 'Your cannon' : `${shot.shooterName}'s cannon`}
      color={colorFor(shot.shooterName)}
      value={hidden ? null : shot.cannonRoll}
      canRoll={rolling && shot.shooterName === me && shot.cannonRoll === null}
      onRoll={() => onRoll(null)}
    />
    <div className="flex items-center gap-2 text-xs font-bold text-ink-soft" aria-hidden>
      <span className="h-px flex-1 bg-ink-faint/40" />
      vs
      <span className="h-px flex-1 bg-ink-faint/40" />
    </div>
    {shot.victims.map((v) => (
      <DieLine
        key={v.soldierId}
        label={pieceName(v, me)}
        color={colorFor(v.ownerName)}
        value={hidden ? null : v.roll}
        canRoll={rolling && v.ownerName === me && v.roll === null}
        onRoll={() => onRoll(v.soldierId)}
        outcome={rolling ? null : v.outcome}
      />
    ))}
  </div>
);

/** One die on the table: whose it is, its verdict, and the die itself. */
const DieLine: React.FC<{
  label: string;
  color: string;
  value: number | null;
  canRoll: boolean;
  onRoll: () => void;
  outcome?: CannonShotVictim['outcome'];
}> = ({ label, color, value, canRoll, onRoll, outcome }) => (
  <div className="flex items-center gap-2 min-w-0">
    <span className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10" style={{ background: color }} />
    <span className="flex-1 min-w-0 truncate text-sm font-semibold text-ink">{label}</span>
    {outcome && (
      <span className={`shrink-0 px-1.5 rounded-sm text-xs font-semibold ${OUTCOME_TAG[outcome].cls}`}>
        {OUTCOME_TAG[outcome].text}
      </span>
    )}
    <Dice value={value} size={30} canRoll={canRoll} onRoll={onRoll} />
  </div>
);

/** A player name with their color dot, for the shot header. */
const SideName: React.FC<{ name: string; color: string; you: boolean; align?: 'left' | 'right' }> = ({
  name,
  color,
  you,
  align = 'left',
}) => (
  <span className={`flex items-center gap-1.5 min-w-0 ${align === 'right' ? 'flex-row-reverse text-right' : ''}`}>
    <span className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10" style={{ background: color }} />
    <span className="truncate">
      {name}
      {you && <span className="text-ink-soft font-normal"> (you)</span>}
    </span>
  </span>
);

// ---------------------------------------------------------------- wall

/** Painted cannon in the wall panel, at the art's own aspect. */
const WALL_PANEL_CANNON_H = 72;
/** Painted wall in the wall panel. */
const WALL_PANEL_WALL_H = 56;

/** The wall shot: pending die for a Single shot, the verdict once resolved,
 *  dismissed by the shooter. */
const WallBar: React.FC<{ scene: WallScene }> = ({ scene }) => {
  const { continueCannonShot } = useSocket();
  const { shot, me, colorFor } = scene;
  const pending = !shot.explosive && shot.roll === null;
  const isShooter = shot.shooterName === me;
  // The breach die stays hidden while it is still in the air.
  const resolved = shot.explosive || (shot.roll !== null && !scene.trayBusy);
  const breached = resolved && shot.breached;
  const dismissed = shot.dismissed === true;
  const banner = shot.explosive
    ? { text: 'EXPLOSIVE SHOT — the wall falls', cls: 'bg-clay-pale text-clay-deep' }
    : shot.breached
      ? { text: 'BREACHED — the wall falls', cls: 'bg-clay-pale text-clay-deep' }
      : { text: 'HELD — the wall stands', cls: 'bg-moss-pale text-moss-deep' };
  const wall = WALL_VIEWS.vertical;
  const label = shot.explosive ? 'Explosive shot' : 'Wall breach';

  return (
    <BarFrame label={label} reduce={scene.reduce}>
      {/* Header: shooter vs the wall's owner, plus the shot type. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0">
        <h2 className="m-0 flex items-center gap-2 text-md font-bold min-w-0">
          <SideName name={shot.shooterName} color={colorFor(shot.shooterName)} you={isShooter} />
          <GameIcon name="target" size={14} className="text-ink-soft shrink-0" />
          <SideName
            name={shot.wallOwnerName}
            color={colorFor(shot.wallOwnerName)}
            you={shot.wallOwnerName === me}
            align="right"
          />
        </h2>
        <Chip icon={<GameIcon name="cannon" size={14} className="text-ink-soft" />}>{label}</Chip>
      </div>

      <div className="flex flex-col md:flex-row md:items-center gap-3 md:[&>*]:flex-1 md:[&>*]:min-w-0">
        {/* The pieces under fire: the shooter's cannon facing the wall. */}
        <div className="flex items-end justify-center gap-6 rounded-lg bg-canvas-sunken border border-ink-faint/40 px-4 py-3">
          <div className="flex flex-col items-center gap-1">
            <TintedImg
              art={CANNON_STATIONED_ART}
              color={colorFor(shot.shooterName)}
              width={Math.round((WALL_PANEL_CANNON_H * TROOP_ART.cannonStationed.w) / TROOP_ART.cannonStationed.h)}
              height={WALL_PANEL_CANNON_H}
              className="-scale-x-100"
            />
            <span className="text-xs font-semibold text-ink-soft">Cannon</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <TintedImg
              art={wall.art}
              color={colorFor(shot.wallOwnerName)}
              width={Math.round((WALL_PANEL_WALL_H * wall.width) / wall.height)}
              height={WALL_PANEL_WALL_H}
              className={`transition-[opacity,filter] duration-300 ${breached ? 'opacity-40 grayscale' : ''}`}
            />
            <span className="text-xs font-semibold text-ink-soft">{breached ? 'Breached' : 'Wall'}</span>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          {!shot.explosive && (
            <div className="flex flex-col items-center gap-1">
              <span className="text-2xs uppercase tracking-wide text-ink-soft font-semibold">
                Needs {shot.threshold}+
              </span>
              {resolved && shot.roll !== null ? (
                <Dice value={shot.roll} size={40} circle />
              ) : (
                <span className="w-10 h-10 rounded-full border-2 border-dashed border-ink-faint/50 grid place-items-center text-ink-soft text-lg font-bold">
                  ?
                </span>
              )}
            </div>
          )}

          {resolved && (
            <div className={`text-center rounded-md py-1.5 font-extrabold text-base ${banner.cls}`}>{banner.text}</div>
          )}

          {pending &&
            (isShooter ? (
              <>
                <p className="m-0 text-sm text-ink-soft text-center">
                  Roll {shot.threshold}+ to breach {shot.wallOwnerName}&rsquo;s wall.
                </p>
                <Button variant="primary" onClick={scene.throwDie} className="w-full">
                  Roll the breach die
                </Button>
              </>
            ) : (
              <p className="m-0 text-sm text-ink-soft text-center">
                Waiting for {shot.shooterName} to roll the breach die…
              </p>
            ))}
          {resolved && !dismissed && isShooter && (
            <Button variant="confirm" onClick={() => continueCannonShot()} className="w-full">
              Continue
            </Button>
          )}
          {resolved && !dismissed && !isShooter && (
            <p className="m-0 text-sm text-ink-soft text-center">Waiting for {shot.shooterName} to continue…</p>
          )}
        </div>
      </div>
    </BarFrame>
  );
};
