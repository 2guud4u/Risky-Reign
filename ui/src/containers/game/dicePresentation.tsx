import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type {
  BattleState,
  CannonDuelShot,
  CannonShotState,
  CannonWallShot,
  PublicGameRoom,
  WallGateState,
} from 'common';
import type { RoomStateValue } from '../../contexts/GameContext';
import { useDiceTray } from '../../dice3d/DiceTray';
import { GameRoomPresentation } from '../../contexts/GameContext';
import { presentPendingActions } from './pendingPresentation';
import { DICE_RESULT_LINGER_MS } from '../../constants';

/**
 * The shared reveal boundary: no roll's consequences reach the screen until
 * the dice that produced them have landed. A roll completing between two
 * live frames is classified (`resolvedRoll`); while its dice are still
 * unsettled the whole room is presented from the captured pre-result view,
 * so crossing, casualties, the wall, scores and notices all wait together.
 * A rolled wall shot additionally holds its resolved record until the
 * cannonball's impact (the board layer reports it), then keeps the record
 * for the normal reading time so a fast server clear can't yank the verdict.
 */

export type Kind = 'turn' | 'gate' | 'wall' | 'duel' | 'battle';

/** The room values the tray must land on: one face list per roll id. */
export type Faces = ReadonlyMap<string, readonly number[]>;

export type View = RoomStateValue;

/** One captured reveal: the completed roll, its pre-result frame, the
 *  resolved frame, and (for a rolled wall) the resolved room whose cannon
 *  shot replays before the wall is allowed to fall. */
interface Active {
  kind: Kind;
  faces: Faces;
  before: View;
  result: View;
  turnId: string;
  wall: CannonWallShot | null;
  preImpact: View | null;
}

// ---------------------------------------------------------------- roll ids
// Moved here unchanged from WallGatePrompt / BattleScene / CannonScene so
// the classifier and every DiceRoll surface agree on one id per die.

const wallGateRollId = (gate: WallGateState) => `wall-gate:${gate.soldierId}`;

const rollIdFor = (battle: BattleState, soldierId: string) =>
  `battle:${battle.vertexId}:${battle.round}:${soldierId}`;

/** A shot from an older snapshot may lack targetVertexId; its vertexId was
 *  the victims' vertex then. */
const targetOf = (shot: CannonDuelShot) => shot.targetVertexId ?? shot.vertexId;

const duelRollId = (shot: CannonDuelShot, soldierId: string | null) =>
  `cannon-shot:${shot.cannonId}:${targetOf(shot)}:${soldierId ?? 'cannon'}`;

const wallRollId = (shot: CannonWallShot) => `wall-shot:${shot.cannonId}:${shot.edgeId}`;

export { wallGateRollId, rollIdFor, targetOf, duelRollId, wallRollId };

// ---------------------------------------------------------------- classify

/** Two gate records describe the same pending/rolled gate (not a replacement). */
export const sameGate = (a: WallGateState, b: WallGateState) =>
  a.soldierId === b.soldierId && a.edgeId === b.edgeId && a.guess === b.guess;

const sameShot = (a: CannonShotState, b: CannonShotState): boolean =>
  (a.kind === 'wall'
    ? b.kind === 'wall' && a.cannonId === b.cannonId && a.edgeId === b.edgeId && a.explosive === b.explosive
    : b.kind !== 'wall' && a.cannonId === b.cannonId && targetOf(a) === targetOf(b) && a.chained === b.chained);

const sameBattle = (a: BattleState, b: BattleState) =>
  a.vertexId === b.vertexId && a.round === b.round && a.attacker === b.attacker && a.defender === b.defender;

const duelComplete = (shot: CannonDuelShot) =>
  shot.cannonRoll !== null && shot.victims.every((v) => v.roll !== null);

/** A rolled Single wall shot's record: resolved, not Explosive. */
const rolledWallOf = (shot: CannonShotState | null | undefined): CannonWallShot | null =>
  shot && shot.kind === 'wall' && !shot.explosive && shot.roll !== null ? shot : null;

/**
 * Classify one broadcast transition: which roll completed between `before`
 * and `after` (same room), and the ids + known values its dice must land
 * on. Null when nothing owed a reveal — the caller keeps presenting live.
 * Only the encounter that was pending in `before` is checked, so a stale
 * offer never holds a completed group and an unrelated settle never arms.
 */
export function resolvedRoll(
  before: PublicGameRoom,
  after: PublicGameRoom,
  turnId: string
): { kind: Kind; faces: Faces } | null {
  // Turn dice: an incomplete pair (Dice phase, or mid-throw) → complete pair,
  // including a batched two-die response and a 7 still in the Dice phase.
  const rb = before.roll;
  const ra = after.roll;
  if (before.turnState.phase === 'Dice' && rb && ra && (rb.die1 === null || rb.die2 === null) && ra.die1 !== null && ra.die2 !== null) {
    return { kind: 'turn', faces: new Map([[turnId, [ra.die1, ra.die2]]]) };
  }
  // Wall gate: same soldier and edge, guess in, roll arrives. The guess
  // selection alone is not a throw.
  const gb = before.wallGate;
  const ga = after.wallGate;
  if (gb && ga && gb.guess !== null && gb.roll === null && ga.roll !== null && sameGate(gb, ga)) {
    return { kind: 'gate', faces: new Map([[wallGateRollId(ga), [ga.roll]]]) };
  }
  // Cannon: the record that was pending becomes resolved.
  const sb = before.cannonShot;
  const sa = after.cannonShot;
  if (sb && sa && sameShot(sb, sa)) {
    if (sb.kind === 'wall') {
      const wall = rolledWallOf(sa);
      if (wall && sb.roll === null) {
        return { kind: 'wall', faces: new Map([[wallRollId(wall), [wall.roll!]]]) };
      }
    } else {
      // An omitted `kind` reads as a duel: only a duel resolves here.
      const duel = sa.kind !== 'wall' ? sa : null;
      if (duel && !duelComplete(sb) && duelComplete(duel)) {
        const faces = new Map<string, readonly number[]>();
        faces.set(duelRollId(duel, null), [duel.cannonRoll!]);
        for (const v of duel.victims) faces.set(duelRollId(duel, v.soldierId), [v.roll!]);
        return { kind: 'duel', faces };
      }
    }
  }
  // Battle (including injured and robber fights): a rolling round resolves
  // into betweenRounds or finished. Reserves don't owe dice; the already
  // rolled robber does not acquire an artificial throw.
  const bb = before.battleState;
  const ba = after.battleState;
  if (bb && ba && bb.phase === 'rolling' && (ba.phase === 'betweenRounds' || ba.phase === 'finished') && sameBattle(bb, ba)) {
    const faces = new Map<string, readonly number[]>();
    for (const side of Object.values(ba.states)) {
      for (const s of side.soldiers) {
        if (s.rollNum !== null) faces.set(rollIdFor(ba, s.soldier.id), [s.rollNum]);
      }
    }
    return { kind: 'battle', faces };
  }
  return null;
}

// ---------------------------------------------------------------- context

interface Coordination {
  /** The active waiting kind; scenes read it to suppress controls. */
  heldKind: Kind | null;
  /** The hidden faces bridged to the tray during the dice wait. */
  faces: Faces | null;
  playback: Active | null;
  lingeringWall: CannonWallShot | null;
  dismissed: Kind | null;
  onImpact: (() => void) | undefined;
  onDone: (() => void) | undefined;
}

const CoordinationContext = createContext<Coordination | null>(null);

/** The waiting kind, if any: battle, duel and gate controls know a result
 *  is incoming even on a remote pre-sync render. */
export function useHeldRollKind(): Kind | null {
  return useContext(CoordinationContext)?.heldKind ?? null;
}

/** True while the coordinator hides one of this id's results. */
export function useResultHeld(id: string): boolean {
  return useContext(CoordinationContext)?.faces?.has(id) ?? false;
}

/** The held faces for the tray bridge; null whenever nothing is held. */
export function useHeldResultFaces(): ReadonlyMap<string, readonly number[]> | null {
  return useContext(CoordinationContext)?.faces ?? null;
}

/**
 * The rolled wall record the coordinator retains for its reading time after
 * impact, only while the record has cleared from the room (no replacement
 * encounter, turn or higher-priority prompt) and the reading time remains.
 * The scene prefers the room's live `cannonShot` and falls back to this for
 * the bar, focus and board layer only.
 */
export function useLingeringWall(): CannonWallShot | null {
  return useContext(CoordinationContext)?.lingeringWall ?? null;
}

/** A replay may outlive its server record, but its controls must not. */
export function useRollPlayback(
  kind: 'battle' | 'duel' | 'wall',
  playing: boolean
): { onImpact?: () => void; dismissed: boolean } {
  const coord = useContext(CoordinationContext);
  const matching = coord?.playback?.kind === kind;
  const done = matching ? coord.onDone : undefined;
  useEffect(() => {
    if (!playing) done?.();
  }, [playing, done]);
  return {
    onImpact: kind === 'wall' && matching ? coord.onImpact : undefined,
    dismissed: coord?.dismissed === kind,
  };
}

// ---------------------------------------------------------------- provider

interface DicePresentationProps {
  live: View;
  /** This client's turn-die roll id (`turn-dice:${epoch}`). */
  turnId: string;
  children: (shownTurnId: string) => React.ReactNode;
}

function matchingResult(active: Active, room: PublicGameRoom): boolean {
  const result = active.result.gameRoom;
  if (!result) return false;
  switch (active.kind) {
    case 'turn': return room.roll.die1 !== null && room.roll.die2 !== null;
    case 'gate': return !!result.wallGate && !!room.wallGate && sameGate(result.wallGate, room.wallGate) &&
      room.wallGate.roll !== null;
    case 'wall':
    case 'duel': return !!result.cannonShot && !!room.cannonShot && sameShot(result.cannonShot, room.cannonShot);
    case 'battle': return !!result.battleState && !!room.battleState && sameBattle(result.battleState, room.battleState);
  }
}

type Reveal = { active: Active; stage: 'landing' | 'impact' | 'done' };

export const DicePresentation: React.FC<DicePresentationProps> = ({ live, turnId, children }) => {
  const { gameRoom, currentPlayer } = live;
  const { isUnsettled } = useDiceTray();
  const [previous, setPrevious] = useState({ live, turnId });
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [lingering, setLingering] = useState<Active | null>(null);
  const playable = gameRoom?.gameStatus === 'playing' || gameRoom?.gameStatus === 'finished';

  if (previous.live !== live || previous.turnId !== turnId) {
    setPrevious({ live, turnId });
    const before = previous.live.gameRoom;
    if (!playable || !before || before.id !== gameRoom.id ||
        previous.live.currentPlayer?.name !== currentPlayer?.name) {
      setReveal(null);
      setLingering(null);
    } else if (!reveal) {
      const match = resolvedRoll(before, gameRoom, previous.turnId);
      if (match) {
        const wall = match.kind === 'wall' ? rolledWallOf(gameRoom.cannonShot) : null;
        let preImpact: View | null = null;
        if (wall?.breached && Object.values(before.board?.roads ?? {}).some((road) => road.edgeId === wall.edgeId && road.isWall)) {
          preImpact = { ...previous.live, gameRoom: { ...before, cannonShot: wall } };
        }
        setReveal({ active: { ...match, before: previous.live, result: live, turnId: previous.turnId, wall, preImpact }, stage: 'landing' });
      }
    }
  }

  const active = reveal?.active ?? null;
  const waiting = !!active && [...active.faces.keys()].some(isUnsettled);
  const matching = !!active && !!gameRoom && matchingResult(active, gameRoom);
  const foreground = gameRoom ? presentPendingActions(gameRoom, currentPlayer).foreground : null;
  const superseded = !!active && (active.turnId !== turnId || (!matching && foreground !== null));
  const playback = active && !waiting && !superseded && reveal?.stage !== 'done' &&
    (active.kind === 'battle' || active.kind === 'duel' || active.kind === 'wall') ? active : null;

  const onImpact = useMemo(() => active?.preImpact ? () => {
    setReveal((current) => current?.active === active && current.stage === 'landing'
      ? { active, stage: 'impact' } : current);
  } : undefined, [active]);

  const onDone = useCallback(() => {
    setReveal((current) => current && current.active === active && current.stage !== 'done'
      ? { active: current.active, stage: 'done' } : current);
  }, [active]);

  useEffect(() => {
    if (!active || waiting || playback) return;
    if (reveal?.stage === 'done' && active.wall && !superseded) setLingering(active);
    setReveal((current) => current?.active === active ? null : current);
  }, [active, waiting, playback, reveal?.stage, superseded]);

  const replaceLinger = !!lingering && (lingering.turnId !== turnId ||
    (foreground !== null && (!gameRoom || !matchingResult(lingering, gameRoom))));
  if (replaceLinger) setLingering(null);

  useEffect(() => {
    if (!lingering) return;
    const timer = window.setTimeout(() => setLingering(null), DICE_RESULT_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [lingering]);

  let presented = live;
  if (active && waiting) presented = active.before;
  else if (active && !superseded) {
    if (playback?.preImpact && reveal?.stage === 'landing') presented = playback.preImpact;
    else if (!matching && active.kind !== 'wall') presented = active.result;
  }

  const retainedWall = active && !waiting && !matching && !superseded ? active.wall
    : !active && foreground === null && lingering?.turnId === turnId ? lingering.wall : null;
  const coord = useMemo<Coordination>(() => ({
    heldKind: waiting ? active?.kind ?? null : null,
    faces: waiting ? active?.faces ?? null : null,
    playback,
    lingeringWall: retainedWall,
    dismissed: !matching ? playback?.kind ?? (retainedWall ? 'wall' : null) : null,
    onImpact,
    onDone,
  }), [waiting, active, playback, retainedWall, matching, onImpact, onDone]);

  return (
    <CoordinationContext.Provider value={coord}>
      <GameRoomPresentation value={presented}>
        {children(active && waiting ? active.turnId : turnId)}
      </GameRoomPresentation>
    </CoordinationContext.Provider>
  );
};