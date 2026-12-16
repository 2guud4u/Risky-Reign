import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  BattleState,
  Board,
  PixelCoord,
  PublicGameRoom,
  PublicPlayer,
  SoldierBattleState,
  canRollSoldier,
  resolveBattleOutcome,
} from 'common';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { DiceRoll, dieLook, useDiceTray } from '../../dice3d/DiceTray';
import { useGameState } from '../../contexts/GameContext';
import { useSocket } from '../../contexts/SocketContext';
import GameIcon from '../../components/ui/GameIcon';
import { playerColorMap } from '../../utils/soldierPlacement';
import {
  clashLineSpread,
  presentBattleRound,
  computeRoundReplay,
  computeWaitingLines,
  FALLBACK_OWNER_COLOR,
  layoutSide,
} from '../../utils/battleModal';
import { useCombatReducedMotion, useCombatReplay } from '../../utils/combatReplay';
import type { TroopSlot } from '../../types/battleModal';
import { BattleArmies } from '../../components/battle/BattleArmies';
import { BattleOutcomePanel } from '../../components/battle/BattleOutcomePanel';
import { BattleStepper } from '../../components/battle/BattleStepper';
import { BetweenRoundsControls } from '../../components/battle/BetweenRoundsControls';
import { DiceMatchupPanel } from '../../components/battle/DiceMatchupPanel';
import { Fight, MapFightLayer } from '../../components/battle/FightStage';
import { RollingPrompt } from '../../components/battle/RollingPrompt';
import { TROOP_R } from '../../constants/battle';
import type { BoardFocusTarget } from '../focus/boardFocus';
import { useFocusBarRef } from '../focus/FocusBar';

/**
 * The battle layout (formations ±SIDE_OFFSET from the vertex, troops of
 * TROOP_R) is drawn at this scale on the main board, where a hex is
 * GAME_HEX_SIZE (100) units across.
 */
export const BATTLE_BOARD_SCALE = 0.4;

/** Smallest board span the battle camera shows: the vertex's neighbourhood stays readable. */
const BATTLE_MIN_VIEW_SIZE = 70;

/**
 * Board units the locked battle camera should span: the formations as laid
 * out now (troop sprites and their roll labels reach ~2 troop radii past a
 * slot), with margin. Null when no battle is shown.
 */
export function useBattleViewSize(): number | null {
  const scene = useContext(BattleSceneContext);
  if (!scene) return null;
  let half = 0;
  for (const slot of [...scene.attackerSlots, ...scene.defenderSlots]) {
    half = Math.max(half, Math.abs(slot.x - scene.center.x), Math.abs(slot.y - scene.center.y));
  }
  const span = 2 * (half + 2 * TROOP_R) * BATTLE_BOARD_SCALE * 1.2;
  return Math.max(BATTLE_MIN_VIEW_SIZE, Math.round(span));
}

/**
 * Where the board camera locks while a battle runs: the battle vertex,
 * spanning the formations, with every committed troop drawn by the battle
 * layer instead of the board. Null when no battle is shown.
 */
export function useBattleFocus(): BoardFocusTarget | null {
  const scene = useContext(BattleSceneContext);
  const viewSize = useBattleViewSize();
  const battle = scene?.hasVertex ? scene.battle : null;
  const center = scene?.hasVertex ? scene.center : null;
  const hiddenSoldierIds = useMemo(
    () =>
      battle
        ? new Set(Object.values(battle.states).flatMap((side) => side.soldiers.map((s) => s.soldier.id)))
        : null,
    [battle]
  );
  return useMemo(
    () => (center && viewSize !== null && hiddenSoldierIds ? { point: center, viewSize, hiddenSoldierIds } : null),
    [center, viewSize, hiddenSoldierIds]
  );
}

/** One resolved round's fights, captured once for the in-board replay. */
interface RoundReplay {
  fights: Fight[];
  hiddenIds: ReadonlySet<string>;
  /** Clash-line x in world coords (the vertex). */
  x: number;
}

interface BattleScene {
  gameRoom: PublicGameRoom;
  currentPlayer: PublicPlayer | null;
  battle: BattleState;
  board: Board;
  /** The battle vertex; missing only on a malformed board. */
  hasVertex: boolean;
  center: PixelCoord;
  colors: Record<string, string>;
  attackerSlots: TroopSlot[];
  defenderSlots: TroopSlot[];
  troopSpread: number;
  /** The troop whose roll is in flight (clicked, awaiting the result). */
  rollingSoldierId: string | null;
  canRoll: (s: SoldierBattleState) => boolean;
  onRoll: (soldierId: string) => void;
  /** The resolved round being shown; null while rolling or dice are in the air. */
  roundKey: number | null;
  replay: { input: RoundReplay; onDone: () => void } | null;
  /** Some die is still in the air: results, verdicts and controls wait. */
  trayBusy: boolean;
  /** Troops whose die is in the air: their number stays hidden until it lands. */
  flyingIds: ReadonlySet<string>;
  reduce: boolean;
}

const BattleSceneContext = createContext<BattleScene | null>(null);

const rollIdFor = (battle: BattleState, soldierId: string) =>
  `battle:${battle.vertexId}:${battle.round}:${soldierId}`;

const NO_IDS: ReadonlySet<string> = new Set();
const NO_TROOPS: ReadonlyMap<string, SoldierBattleState> = new Map();

/**
 * Per-battle UI state shared by the board layer (troops, clash line, round
 * replay) and the bottom bar (prompts, matchup, controls). Every player sees
 * the battle as soon as one is in progress.
 */
export const BattleSceneProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { rollBattleDie } = useSocket();
  const tray = useDiceTray();
  const reduce = useCombatReducedMotion();
  const [rollingSoldierId, setRollingSoldierId] = useState<string | null>(null);
  const battle = gameRoom?.battleState ?? null;
  const inFlight = tray.inFlight;

  // Troops whose die is still in the air. The layout ranks them as unrolled,
  // so their slot on the clash line doesn't give the number away early.
  const flight = useMemo(() => {
    if (!battle || inFlight.size === 0) return { ids: NO_IDS, layoutBattle: battle, real: NO_TROOPS };
    const ids = new Set<string>();
    const real = new Map<string, SoldierBattleState>();
    const states: BattleState['states'] = {};
    for (const [name, side] of Object.entries(battle.states)) {
      states[name] = {
        ...side,
        soldiers: side.soldiers.map((s) => {
          if (!inFlight.has(rollIdFor(battle, s.soldier.id))) return s;
          ids.add(s.soldier.id);
          if (s.rollNum === null) return s;
          real.set(s.soldier.id, s);
          return { ...s, rollNum: null };
        }),
      };
    }
    return { ids, layoutBattle: real.size > 0 ? { ...battle, states } : battle, real };
  }, [battle, inFlight]);
  // Slots carry the real troop state: the number stays hidden via flyingIds.
  const unmask = (slots: TroopSlot[]) =>
    flight.real.size === 0
      ? slots
      : slots.map((slot) => {
          const s = flight.real.get(slot.s.soldier.id);
          return s ? { ...slot, s } : slot;
        });

  // Clear the pending-roll marker once the result arrives (the troop has a
  // rollNum) or the phase is no longer 'rolling' — the '…' must not linger.
  useEffect(() => {
    if (!battle || battle.phase !== 'rolling') {
      setRollingSoldierId(null);
      return;
    }
    const s = Object.values(battle.states)
      .flatMap((side) => side.soldiers)
      .find((x) => x.soldier.id === rollingSoldierId);
    if (!s || s.rollNum !== null) setRollingSoldierId(null);
  }, [battle, rollingSoldierId]);

  const active =
    battle && flight.layoutBattle && gameRoom?.board
      ? { gameRoom, battle, layoutBattle: flight.layoutBattle, board: gameRoom.board }
      : null;
  const vertex = active?.board.vertices[active.battle.vertexId];
  const center = vertex ? vertex.position : { x: 0, y: 0 };
  const colors = active ? playerColorMap(active.gameRoom) : {};
  // During 'betweenRounds' this round's casualties are hidden (pending), so
  // every troop that rolled is still on the clash line.
  const attackerSlots = active
    ? unmask(
        layoutSide(
          center,
          active.layoutBattle.states[active.battle.attacker]?.soldiers ?? [],
          true,
          active.battle.phase,
          false
        )
      )
    : [];
  const defenderSlots = active
    ? unmask(
        layoutSide(
          center,
          active.layoutBattle.states[active.battle.defender]?.soldiers ?? [],
          false,
          active.battle.phase,
          !!active.battle.injuredFight
        )
      )
    : [];

  // The round number is scoped to the battle. Freeze the scene once, and
  // release it immediately on retreat, exit, or reduced motion. While dice are
  // still in the air the round hasn't been seen yet.
  const roundKey = !active || active.battle.phase === 'rolling' || tray.busy ? null : active.battle.round;
  const replay = useCombatReplay(roundKey, !reduce && !!vertex, () =>
    active ? computeRoundReplay(presentBattleRound(active.layoutBattle), attackerSlots, defenderSlots, center, colors) : null
  );

  let scene: BattleScene | null = null;
  let rolls: React.ReactNode = null;
  if (active) {
    const live = active.battle;
    const me = currentPlayer?.name;
    const canRoll = (s: SoldierBattleState): boolean => canRollSoldier(live, s, me);
    scene = {
      gameRoom: active.gameRoom,
      currentPlayer,
      battle: live,
      board: active.board,
      hasVertex: !!vertex,
      center,
      colors,
      attackerSlots,
      defenderSlots,
      troopSpread: clashLineSpread(active.layoutBattle, live.phase),
      rollingSoldierId,
      canRoll,
      onRoll: (soldierId) => {
        if (!currentPlayer || live.phase !== 'rolling') return;
        const committed = Object.values(live.states).some((side) =>
          side.soldiers.some((s) => s.soldier.id === soldierId)
        );
        if (!committed) return;
        // The 3D tray throws the troop's die (or emits directly when dice are flat).
        tray.throwNow(rollIdFor(live, soldierId));
      },
      roundKey,
      replay,
      trayBusy: tray.busy,
      flyingIds: flight.ids,
      reduce,
    };
    // Every troop that owes or has rolled a die this round throws it in the tray.
    rolls = Object.values(live.states)
      .flatMap((side) => side.soldiers)
      .filter((s) => s.rollNum !== null || canRollSoldier(live, s, s.soldier.owner))
      .map((s) => (
        <DiceRoll
          key={s.soldier.id}
          id={rollIdFor(live, s.soldier.id)}
          values={[s.rollNum]}
          looks={[dieLook(colors[s.soldier.owner] ?? FALLBACK_OWNER_COLOR)]}
          canThrow={canRoll(s)}
          onThrow={() => {
            setRollingSoldierId(s.soldier.id);
            rollBattleDie(s.soldier.id);
          }}
          label="Throw your troop's die"
        />
      ));
  }

  // The tree shape never changes with the battle, so the game screen below
  // keeps its state when a battle starts or ends.
  return (
    <BattleSceneContext.Provider value={scene}>
      {rolls}
      {children}
    </BattleSceneContext.Provider>
  );
};

/**
 * The battle drawn on the main board, in board world units: the dashed clash
 * line and both armies around the battle vertex (click your troop to roll),
 * then the resolved round's fights replayed in place. Scaled about the vertex
 * so the formation fits among the hexes. Belongs inside the board's <svg>.
 */
export const BattleBoardLayer: React.FC = () => {
  const scene = useContext(BattleSceneContext);
  if (!scene || !scene.hasVertex) return null;
  const { center, replay, roundKey } = scene;
  return (
    <g
      transform={`translate(${center.x} ${center.y}) scale(${BATTLE_BOARD_SCALE}) translate(${-center.x} ${-center.y})`}
    >
      <BattleArmies
        center={center}
        attackerSlots={scene.attackerSlots}
        defenderSlots={scene.defenderSlots}
        troopSpread={scene.troopSpread}
        canRoll={scene.canRoll}
        rollingSoldierId={scene.rollingSoldierId}
        colors={scene.colors}
        onRoll={scene.onRoll}
        hiddenIds={replay?.input.hiddenIds}
        rollsHiddenIds={scene.flyingIds}
      />
      {/* Draw the opening lineup over the board, then hand the arena back to
          the armies. */}
      {replay && <MapFightLayer key={roundKey} fights={replay.input.fights} x={replay.input.x} onDone={replay.onDone} />}
    </g>
  );
};

/** A player name with their color dot, for the battle header. */
const SideName: React.FC<{ name: string; color?: string; you: boolean; align?: 'left' | 'right' }> = ({
  name,
  color,
  you,
  align = 'left',
}) => (
  <span className={`flex items-center gap-1.5 min-w-0 ${align === 'right' ? 'flex-row-reverse text-right' : ''}`}>
    <span className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10" style={{ background: color ?? FALLBACK_OWNER_COLOR }} />
    <span className="truncate">
      {name}
      {you && <span className="text-ink-faint font-normal"> (you)</span>}
    </span>
  </span>
);

/**
 * What to do right now in the battle: who fights whom and where the battle
 * stands, the rolling prompt, the round's dice matchup, then continue/end and
 * the outcome (exit, robber move after a win). After the fight, injured
 * survivors retreat right on the map.
 */
const BattleBarInner: React.FC<{ scene: BattleScene }> = ({ scene }) => {
  const isPresent = useIsPresent();
  const barRef = useFocusBarRef();
  const { continueBattle, endBattle, exitBattle, moveRobberAfterWin } = useSocket();
  const { battle, board, gameRoom, currentPlayer, colors, canRoll, reduce, trayBusy } = scene;
  const me = currentPlayer?.name;
  const phase = battle.phase;
  const attackerSoldiers = battle.states[battle.attacker]?.soldiers ?? [];
  const defenderSoldiers = battle.states[battle.defender]?.soldiers ?? [];
  const myRollPending = Object.values(battle.states).some((side) => side.soldiers.some(canRoll));
  const canContinue = currentPlayer !== null && battle.attacker === me && phase === 'betweenRounds';
  // A side is "still in the fight" only while it has a living, uninjured troop
  // (injured troops are out of the fight, Rule 28).
  const defenderAlive = defenderSoldiers.some((s) => !s.dead && !s.injured);
  const attackerAlive = attackerSoldiers.some((s) => !s.dead && !s.injured);
  const outcome = phase === 'finished' ? resolveBattleOutcome(battle) : null;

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
        aria-label="Battle"
        className={`w-full max-w-3xl max-h-[45vh] overflow-y-auto bg-canvas-raised rounded-xl shadow-pop p-2.5 md:p-3 flex flex-col gap-2.5 ${
          isPresent ? 'pointer-events-auto' : ''
        }`}
      >
        {/* Header: attacker vs defender, plus where the battle stands. */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0">
          <h2 className="m-0 flex items-center gap-2 text-md font-bold min-w-0">
            <SideName name={battle.attacker} color={colors[battle.attacker]} you={battle.attacker === me} />
            <GameIcon name="attack" size={14} className="text-ink-faint" />
            <SideName
              name={battle.defender || 'Defender'}
              color={colors[battle.defender]}
              you={battle.defender === me}
              align="right"
            />
          </h2>
          {!battle.robberFight && <BattleStepper phase={phase} round={battle.round} />}
        </div>
        <div className="flex flex-col md:flex-row md:items-start gap-3 md:[&>*]:flex-1 md:[&>*]:min-w-0">
          {phase === 'rolling' && (
            <RollingPrompt
              waitingLines={computeWaitingLines(battle, phase)}
              rolling={scene.rollingSoldierId !== null}
              myRollPending={myRollPending}
            />
          )}

          {!trayBusy && (phase === 'betweenRounds' || (phase === 'finished' && !battle.robberFight)) && (
            <DiceMatchupPanel matchup={presentBattleRound(battle)} attacker={battle.attacker} defender={battle.defender} />
          )}

          {/* Controls and verdicts wait for the dice to land. */}
          {!trayBusy && (
            <>
              <BetweenRoundsControls
                battle={battle}
                canContinue={canContinue}
                attackerAlive={attackerAlive}
                defenderAlive={defenderAlive}
                onContinue={() => currentPlayer && continueBattle()}
                onEnd={() => currentPlayer && endBattle()}
              />
              <BattleOutcomePanel
                battle={battle}
                board={board}
                outcome={outcome}
                currentPlayer={currentPlayer}
                robberDefeatedBy={gameRoom.robberDefeatedBy}
                moveRobberAfterWin={moveRobberAfterWin}
                onExit={() => exitBattle()}
              />
            </>
          )}
        </div>
      </section>
    </motion.div>
  );
};

/** Bottom bar over the board while a battle runs; AnimatePresence keeps the
 *  last battle for its exit frame. */
export const BattleBar: React.FC = () => {
  const scene = useContext(BattleSceneContext);
  return <AnimatePresence>{scene && <BattleBarInner key={scene.gameRoom.id} scene={scene} />}</AnimatePresence>;
};
