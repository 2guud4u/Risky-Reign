import React, { createContext, useContext, useEffect, useState } from 'react';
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
import Button from '../../components/ui/Button';
import { playerColorMap } from '../../utils/soldierPlacement';
import {
  clashLineSpread,
  presentBattleRound,
  computeRoundReplay,
  computeWaitingLines,
  FALLBACK_OWNER_COLOR,
  layoutSide,
  type DiceFlight,
} from '../../utils/battleModal';
import { useCombatReducedMotion, useCombatReplay } from '../../utils/combatReplay';
import { rollIdFor, useHeldRollKind, useRollPlayback } from '../game/dicePresentation';
import type { TroopSlot } from '../../types/battleModal';
import { BattleArmies } from '../../components/battle/BattleArmies';
import { BattleStatus } from '../../components/battle/BattleStatus';
import { Fight, MapFightLayer } from '../../components/battle/FightStage';
import { TROOP_R } from '../../constants/battle';
import { BOARD_SOLDIER_SCALE } from '../../constants/board';
import { SOLDIER_ART_HEIGHT } from '../../constants/troops';
import { SOLDIER_ICON_HEIGHT } from '../../components/battle/constants';
import { NO_SOLDIERS, type BoardFocusTarget } from '../focus/boardFocus';
import { useFocusBarRef } from '../focus/FocusBar';

/**
 * The battle layout (formations ±SIDE_OFFSET from the vertex, figures
 * TROOP_R·SOLDIER_ICON_HEIGHT tall) is drawn at this scale on the main board,
 * chosen so a battle soldier stands exactly as tall as a garrisoned board
 * soldier (SOLDIER_ART_HEIGHT at BOARD_SOLDIER_SCALE).
 */
export const BATTLE_BOARD_SCALE = (BOARD_SOLDIER_SCALE * SOLDIER_ART_HEIGHT) / (TROOP_R * SOLDIER_ICON_HEIGHT);

/** Smallest board span the battle camera shows: the vertex's neighbourhood stays readable. */
const BATTLE_MIN_VIEW_SIZE = 70;

/**
 * Board units the locked battle camera should span: the formations as laid
 * out now (troop sprites and their dice reach ~2 troop radii past a slot),
 * with margin. Null when no battle is shown.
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
 * spanning the formations. Only the fight is on the board: the battle layer
 * draws the fighters and every other soldier steps off until it ends. Null
 * when no battle is shown.
 */
export function useBattleFocus(): BoardFocusTarget | null {
  const scene = useContext(BattleSceneContext);
  const viewSize = useBattleViewSize();
  const center = scene?.hasVertex ? scene.center : null;
  if (!scene || !center || viewSize === null) return null;
  const { battle, currentPlayer } = scene;
  const me = currentPlayer?.name;
  return {
    eventId: `battle:${battle.vertexId}`,
    participant: me === battle.attacker || me === battle.defender,
    point: center,
    viewSize,
    shownSoldierIds: NO_SOLDIERS,
  };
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
  /** Roll every die this player owes this round, one after another. */
  onRollAll: () => void;
  /** The resolved round being shown; null while rolling or dice are in the air. */
  roundKey: number | null;
  replay: { input: RoundReplay; onDone: () => void } | null;
  /** Some die is still in the air: results, verdicts and controls wait. */
  trayBusy: boolean;
  dismissed: boolean;
  /** Troops whose die is in the air: their number stays hidden until it lands. */
  flyingIds: ReadonlySet<string>;
  reduce: boolean;
}

const BattleSceneContext = createContext<BattleScene | null>(null);

const NO_IDS: ReadonlySet<string> = new Set();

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

  // Troops whose die is still in the air: flying, or a result that arrived
  // before DiceRoll synced it (isUnsettled covers the remote pre-sync window).
  // The layout ranks them as unrolled and holds their opening pose, so their
  // slot doesn't give the number — or the hit — away early. Offered dice
  // without a thrown result are not busy.
  const flyingIds: ReadonlySet<string> = (() => {
    if (!battle) return NO_IDS;
    const ids = new Set<string>();
    for (const side of Object.values(battle.states)) {
      for (const s of side.soldiers) {
        const id = rollIdFor(battle, s.soldier.id);
        if (inFlight.has(id) || (s.rollNum !== null && tray.isUnsettled(id))) {
          ids.add(s.soldier.id);
        }
      }
    }
    return ids.size > 0 ? ids : NO_IDS;
  })();
  const trayBusy = flyingIds.size > 0;
  // A held battle (the coordinator waits for the round's dice to land) keeps
  // the scene busy even on a remote pre-sync render.
  const heldKind = useHeldRollKind();
  const heldBattle = heldKind === 'battle';
  const busy = trayBusy || heldBattle;
  const dice: DiceFlight = { flyingIds, trayBusy: busy };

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
    battle && gameRoom?.board ? { gameRoom, battle, board: gameRoom.board } : null;
  const vertex = active?.board.vertices[active.battle.vertexId];
  const center = vertex ? vertex.position : { x: 0, y: 0 };
  const colors = active ? playerColorMap(active.gameRoom) : {};
  // Casualties stay on the clash line through the verdict (see isPending);
  // airborne dice sort as unrolled and hold their opening pose.
  const attackerSlots = active
    ? layoutSide(
        center,
        active.battle.states[active.battle.attacker]?.soldiers ?? [],
        true,
        active.battle.phase,
        false,
        dice
      )
    : [];
  const defenderSlots = active
    ? layoutSide(
        center,
        active.battle.states[active.battle.defender]?.soldiers ?? [],
        false,
        active.battle.phase,
        !!active.battle.injuredFight,
        dice
      )
    : [];

  // The round number is scoped to the battle. Freeze the scene once, and
  // release it immediately on retreat, exit, or reduced motion. While dice are
  // still in the air the round hasn't been seen yet.
  const roundKey = !active || active.battle.phase === 'rolling' || busy ? null : active.battle.round;
  const replay = useCombatReplay(roundKey, !reduce && !!vertex, () =>
    active ? computeRoundReplay(presentBattleRound(active.battle), attackerSlots, defenderSlots, center, colors) : null
  );
  // The replay's end releases the coordinator's hold for a matching battle
  // transaction (including disabled or unavailable replay).
  const { dismissed } = useRollPlayback('battle', !!replay);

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
      canRoll: (s) => canRoll(s) && !heldBattle,
      onRoll: (soldierId) => {
        if (!currentPlayer || live.phase !== 'rolling') return;
        const committed = Object.values(live.states).some((side) =>
          side.soldiers.some((s) => s.soldier.id === soldierId)
        );
        if (!committed) return;
        // The 3D tray throws the troop's die (or emits directly when dice are flat).
        tray.throwNow(rollIdFor(live, soldierId));
      },
      onRollAll: () => {
        if (!currentPlayer || live.phase !== 'rolling') return;
        for (const side of Object.values(live.states)) {
          for (const s of side.soldiers) {
            if (canRoll(s)) tray.throwNow(rollIdFor(live, s.soldier.id));
          }
        }
      },
      roundKey,
      replay,
      trayBusy: busy,
      dismissed,
      flyingIds,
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
          lingerMs={0}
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
      {you && <span className="text-ink-muted font-normal"> (you)</span>}
    </span>
  </span>
);

/**
 * What to do right now in the battle: who fights whom, one status line, and
 * the one decision the moment asks for. Dice and duels play on the board.
 */
const BattleBarInner: React.FC<{ scene: BattleScene }> = ({ scene }) => {
  const isPresent = useIsPresent();
  const barRef = useFocusBarRef();
  const { continueBattle, endBattle, exitBattle } = useSocket();
  const { battle, currentPlayer, colors, canRoll, reduce, trayBusy } = scene;
  const me = currentPlayer?.name;
  const phase = battle.phase;
  const verdictReady = isPresent && phase === 'finished' && !trayBusy && !scene.replay && !scene.dismissed;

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
        className={`w-full max-w-3xl max-h-[45vh] overflow-y-auto bg-canvas-raised rounded-xl shadow-pop px-3 py-2.5 md:px-4 md:py-3 flex flex-col gap-1.5 ${
          isPresent ? 'pointer-events-auto' : ''
        }`}
      >
        <h2 className="m-0 flex items-center gap-2 text-sm font-semibold text-ink-soft min-w-0">
          <SideName name={battle.attacker} color={colors[battle.attacker]} you={battle.attacker === me} />
          <GameIcon name="attack" size={12} className="text-ink-muted shrink-0" />
          <SideName name={battle.defender || 'Defender'} color={colors[battle.defender]} you={battle.defender === me} />
          {!battle.robberFight && <span className="ml-auto shrink-0 font-normal text-ink-muted">Round {battle.round}</span>}
        </h2>
        <BattleStatus
          battle={battle}
          currentPlayer={scene.dismissed ? null : currentPlayer}
          trayBusy={trayBusy}
          waitingLines={phase === 'rolling' ? computeWaitingLines(battle, phase) : []}
          myRollPending={Object.values(battle.states).some((side) => side.soldiers.some(canRoll))}
          rolling={scene.rollingSoldierId !== null}
          outcomes={presentBattleRound(battle).map((m) => m.outcome)}
          outcome={phase === 'finished' ? resolveBattleOutcome(battle) : null}
          onContinue={() => currentPlayer && continueBattle()}
          onEnd={() => currentPlayer && endBattle()}
          onRollAll={scene.onRollAll}
        />
        {verdictReady && (
          <Button variant="primary" onClick={exitBattle} className="mt-1 w-full md:w-auto md:self-end">
            Back to the board
          </Button>
        )}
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
