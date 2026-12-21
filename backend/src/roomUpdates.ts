import {
  applyBonuses,
  applyRollCannonShot,
  applyRollWallGate,
  applyRollWallShot,
  applyWallGuess,
  boardBusy,
  canRollCannonShot,
  canRollWallGate,
  canRollWallShot,
  canWallGuess,
  owedDice,
  owedRollers,
  RESOURCES,
  rollDie,
  WALL_GATE_REVEAL_MS,
  WALL_SHOT_REVEAL_MS,
  WALL_SHOT_ROLL_MS,
} from 'common';
import type { GameRoom, Player, PublicGameRoom, PublicPlayer, ResourceCount, WallGateState } from 'common';
import type { GameServer } from './handlers/context';
import { autosaveRoom, expiresAtOf, persistedMeta } from './lifecycle';
import { armRoomTimer, armedRoomTimer, disarmRoomTimer } from './roomTimer';
import { freshResourceCount, getRoom } from './store';
import { advanceTurn } from './turn';

const WALL_GATE_ROLL_MS = 30_000;
type CannonShot = NonNullable<GameRoom['cannonShot']>;
type CannonStep = 'pending' | 'reveal' | 'wallReveal';
type WallGateStep = 'guess' | 'roll' | 'reveal';

/** Settle immediate work, then save and send one update per viewer. */
export function publishRoomUpdate(
  io: GameServer,
  room: GameRoom,
  event: 'gameUpdate' | 'roomUpdate' = 'gameUpdate',
): void {
  const cannonBlocked = settleOfflineCannonShot(room);
  settleOfflineWallGate(room);
  const now = Date.now();
  room.lastActivityAt = now;
  syncPhaseTimer(io, room, now);
  syncCannonShotTimer(io, room, cannonBlocked);
  syncWallGateTimer(io, room);

  // Timers may change the public state; persist the same settled room we
  // send. Both the write and the expiry read can fail in memory-only mode.
  let expiresAt: number | null = null;
  if (room.gameStatus !== 'waiting') {
    try {
      autosaveRoom(room);
      const meta = persistedMeta(room.id);
      if (meta) expiresAt = expiresAtOf(meta);
    } catch (err) {
      console.error(`Room persistence unavailable for ${room.id}:`, err);
    }
  }
  for (const p of room.players) {
    if (p.id && p.connected) io.to(p.id).emit(event, sanitizeRoomFor(room, p.id, expiresAt));
  }
  for (const id of room.spectators) {
    io.to(id).emit(event, sanitizeRoomFor(room, id, expiresAt));
  }
}

function isTimedPhase(room: GameRoom, busy: boolean): boolean {
  const { phase } = room.turnState;
  return room.gameStatus === 'playing' && !busy && room.turnTimerMs > 0 &&
    (phase === 'Build' || phase === 'Action');
}

function syncPhaseTimer(io: GameServer, room: GameRoom, now: number): void {
  const id = room.id;
  const busy = boardBusy(room) !== null;
  if (!isTimedPhase(room, busy)) {
    if (!busy) room.phaseTimerRemainingMs = null;
    else if (room.phaseTimerEndsAt !== null) {
      room.phaseTimerRemainingMs = Math.max(0, room.phaseTimerEndsAt - now);
    }
    room.phaseTimerEndsAt = null;
    disarmRoomTimer(id, 'phase');
    return;
  }
  if (room.phaseTimerEndsAt === null) {
    room.phaseTimerEndsAt = now + (room.phaseTimerRemainingMs ?? room.turnTimerMs);
    room.phaseTimerRemainingMs = null;
  }
  const deadline = room.phaseTimerEndsAt;
  if (armedRoomTimer(id, 'phase') === deadline) return;
  armRoomTimer(id, 'phase', Math.max(0, deadline - now), deadline, () => {
    const current = getRoom(id);
    if (!current || current.phaseTimerEndsAt !== deadline || !isTimedPhase(current, boardBusy(current) !== null)) {
      return;
    }
    // The timeout can skip a won robber move: that reward must not hold up
    // the board after time runs out.
    advanceTurn(current);
    applyBonuses(current);
    publishRoomUpdate(io, current);
  });
}

/**
 * Where a shot stands: a die still owed (`pending`), a wall shot whose breach
 * has landed and is waiting out its reveal (`wallReveal`), or a ranged duel's
 * resolved `reveal` the shooter dismisses (continueCannonShot).
 */
function cannonStep(shot: CannonShot): CannonStep {
  if (shot.kind === 'wall') return shot.roll === null ? 'pending' : 'wallReveal';
  return shot.cannonRoll === null || shot.victims.some((v) => v.roll === null) ? 'pending' : 'reveal';
}

/** A finished match can clear a combat result, but cannot take another roll. */
function canRunCombatTimer(room: GameRoom, reveal: boolean): boolean {
  return room.gameStatus === 'playing' || (room.gameStatus === 'finished' && reveal);
}

/** Fill disconnected seats now; connected dice keep their existing deadline. */
function settleOfflineCannonShot(room: GameRoom): boolean {
  const shot = room.cannonShot;
  if (room.gameStatus !== 'playing' || !shot || cannonStep(shot) !== 'pending') return false;
  if (shot.kind === 'wall') {
    if (room.players.some((p) => p.name === shot.shooterName && p.connected)) return false;
    if (rollOwedCannonDice(room, shot)) applyBonuses(room);
    return cannonStep(shot) === 'pending';
  }
  const rollers = owedRollers(shot);
  let offline: Set<string> | undefined;
  for (const name of rollers) {
    if (!room.players.find((p) => p.name === name)?.connected) (offline ??= new Set()).add(name);
  }
  if (!offline) return false;
  if (rollOwedCannonDice(room, shot, offline)) applyBonuses(room);
  // No timer can make progress if every still-owed die has no seat.
  return offline.size === rollers.size && cannonStep(shot) === 'pending';
}

function rollOwedCannonDice(room: GameRoom, shot: CannonShot, rollers?: ReadonlySet<string>): boolean {
  if (shot.kind === 'wall') {
    const shooter = room.players.find((p) => p.name === shot.shooterName);
    if (!shooter || !canRollWallShot(room, shooter).allowed) return false;
    applyRollWallShot(room, shooter, rollDie());
    return true;
  }
  let rolled = false;
  for (const name of rollers ?? owedRollers(shot)) {
    const seat = room.players.find((p) => p.name === name);
    if (!seat) continue;
    for (const soldierId of owedDice(shot, name)) {
      if (!canRollCannonShot(room, seat, soldierId).allowed) continue;
      applyRollCannonShot(room, seat, soldierId, rollDie());
      rolled = true;
    }
  }
  return rolled;
}

function syncCannonShotTimer(io: GameServer, room: GameRoom, blocked: boolean): void {
  const id = room.id;
  const shot = room.cannonShot;
  if (!shot || blocked) {
    disarmRoomTimer(id, 'cannonShot');
    return;
  }
  const step = cannonStep(shot);
  // A duel's resolved reveal waits for its shooter to dismiss it
  // (continueCannonShot); a wall shot clears itself after its reveal window,
  // so no seat can leave the breach bar up.
  if (step === 'reveal' || !canRunCombatTimer(room, step !== 'pending')) {
    disarmRoomTimer(id, 'cannonShot');
    return;
  }
  const armed = armedRoomTimer(id, 'cannonShot') as { shot: CannonShot; step: CannonStep } | undefined;
  if (armed?.shot === shot && armed.step === step) return;

  const delay = step === 'wallReveal' ? WALL_SHOT_REVEAL_MS : WALL_SHOT_ROLL_MS;
  armRoomTimer(id, 'cannonShot', delay, { shot, step }, () => {
    const current = getRoom(id);
    if (current?.cannonShot !== shot || !canRunCombatTimer(current, step !== 'pending') || cannonStep(shot) !== step) {
      return;
    }
    if (step === 'wallReveal') {
      // The breach die has landed and everyone has read BREACHED / HELD.
      current.cannonShot = null;
      publishRoomUpdate(io, current);
      return;
    }
    if (!rollOwedCannonDice(current, shot)) return;
    applyBonuses(current);
    publishRoomUpdate(io, current);
  });
}

function wallGateStep(gate: WallGateState): WallGateStep {
  return gate.roll !== null ? 'reveal' : gate.guesses === null ? 'guess' : 'roll';
}

function wallGateSeat(
  room: GameRoom,
  gate: WallGateState,
  step: 'guess' | 'roll',
): Player | undefined {
  const name = step === 'guess' ? gate.crosserName : gate.wallOwnerName;
  return room.players.find((p) => p.name === name);
}

function answerWallGate(room: GameRoom, seat: Player, step: 'guess' | 'roll'): boolean {
  if (step === 'guess') {
    // Generate guesses for all soldiers in the gate.
    const guesses = room.wallGate!.soldierIds.map(() => rollDie());
    if (!canWallGuess(room, seat, room.wallGate!.id, guesses).allowed) return false;
    applyWallGuess(room, seat, guesses);
  } else {
    if (!canRollWallGate(room, seat, room.wallGate!.id).allowed) return false;
    applyRollWallGate(room, seat, rollDie());
  }
  return true;
}

function settleOfflineWallGate(room: GameRoom): void {
  while (room.gameStatus === 'playing' && room.wallGate) {
    const gate = room.wallGate;
    const step = wallGateStep(gate);
    if (step === 'reveal') return;
    const seat = wallGateSeat(room, gate, step);
    if (!seat || seat.connected || !answerWallGate(room, seat, step)) return;
    applyBonuses(room);
  }
}

function syncWallGateTimer(io: GameServer, room: GameRoom): void {
  const id = room.id;
  const gate = room.wallGate;
  if (!gate) {
    disarmRoomTimer(id, 'wallGate');
    return;
  }
  const step = wallGateStep(gate);
  if (!canRunCombatTimer(room, step === 'reveal') || (step !== 'reveal' && !wallGateSeat(room, gate, step)?.connected)) {
    disarmRoomTimer(id, 'wallGate');
    return;
  }
  const armed = armedRoomTimer(id, 'wallGate') as { gate: WallGateState; step: WallGateStep } | undefined;
  if (armed?.gate === gate && armed.step === step) return;

  const delay = step === 'reveal' ? WALL_GATE_REVEAL_MS : WALL_GATE_ROLL_MS;
  armRoomTimer(id, 'wallGate', delay, { gate, step }, () => {
    const current = getRoom(id);
    if (current?.wallGate !== gate || !canRunCombatTimer(current, step === 'reveal') || wallGateStep(gate) !== step) {
      return;
    }
    if (step === 'reveal') current.wallGate = null;
    else {
      const seat = wallGateSeat(current, gate, step);
      if (!seat || !answerWallGate(current, seat, step)) return;
      applyBonuses(current);
    }
    publishRoomUpdate(io, current);
  });
}

function totalResources(resources: ResourceCount): number {
  let total = 0;
  for (const key of RESOURCES) total += resources[key] ?? 0;
  return total;
}

/**
 * Sanitize the room for a single recipient identified by their socket id: the
 * shared dev-card deck order is hidden (only the count is public), every
 * player's seat token is stripped, and every OTHER player's hand is masked so
 * only the seat owner sees their cards. Matching by socket id (not name) keeps
 * empty-named lobby seats from seeing a sibling's hand.
 * `resourceCount`/`devCardCount` carry the public totals opponents see.
 * `expiresAt` is computed once per broadcast and passed in (the DB row is
 * room-level, not per viewer).
 */
function sanitizeRoomFor(
  room: GameRoom,
  viewerSocketId: string,
  expiresAt: number | null,
): PublicGameRoom {
  const players: PublicPlayer[] = room.players.map((p) => {
    const isViewer = p.id === viewerSocketId;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { token: _token, ...rest } = p;
    const resources: ResourceCount = isViewer ? p.resources : freshResourceCount(0);
    const developmentCards = isViewer ? p.developmentCards : [];
    return {
      ...rest,
      resources,
      developmentCards,
      resourceCount: totalResources(p.resources),
      devCardCount: p.developmentCards.length,
    };
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { devCardDeck: _deck, players: _players, spectators, chatLog, passwordHash, ...rest } = room;
  // Whispers (m.to set) are visible only to their sender and recipient —
  // they never reach another client's sanitized payload.
  const viewerName = room.players.find((p) => p.id === viewerSocketId)?.name;
  const visibleChat = chatLog.filter(
    (m) => !m.to || m.to === viewerName || m.from === viewerName
  );
  return {
    ...rest,
    players,
    chatLog: visibleChat,
    devCardDeckCount: room.devCardDeck.length,
    spectatorCount: spectators.length,
    // Persisted games carry a sweep deadline; memory-only rooms get none.
    expiresAt,
    hasPassword: passwordHash !== null,
  };
}
