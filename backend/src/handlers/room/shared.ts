import { randomBytes } from 'crypto';
import { GameRoom, Player, RejoinSeat, applyBonuses } from 'common';
import { getRoom } from '../../store';
import { publishRoomUpdate } from '../../roomUpdates';
import { GameServer, GameSocket } from '../context';
import { pausedInfo, persistedMeta } from '../../lifecycle';
import { createAttemptLimiter, verifyPassword } from '../../persistence/passwords';

/**
 * Helpers shared by the room handler modules (join, seats, persist) and the
 * room actions table: the paused-game info push, the rejoin-picker seat
 * list, the player-name shape, and the password probe limiter.
 */

/** A lobby name is letters, digits, space, _ or - (length checked by callers). */
export const PLAYER_NAME_RE = /^[A-Za-z0-9 _-]+$/;

/** Host/lobby password probes per socket (brute-force guard). */
export const passwordAttempts = createAttemptLimiter(8, 60_000);

/** Server-issued secret a client echoes back on every join to prove seat ownership. */
export const newSeatToken = (): string => randomBytes(16).toString('hex');

/** Re-exported so the room handlers don't each reach into persistence/passwords. */
export { verifyPassword };

/**
 * Verify a room password for the calling socket under the per-socket attempt
 * limiter. On failure emits the matching 'error' (rate-limited or wrong
 * password) and returns false; on success resets the limiter and returns true.
 */
export function checkRoomPassword(
  socket: GameSocket,
  password: string | undefined,
  roomPasswordHash: string
): boolean {
  if (!passwordAttempts.check(socket.id)) {
    socket.emit('error', { message: 'Too many attempts — try again shortly' });
    return false;
  }
  if (!password || !verifyPassword(password, roomPasswordHash)) {
    socket.emit('error', { message: 'Wrong room password', code: 'PASSWORD_REQUIRED' });
    return false;
  }
  passwordAttempts.reset(socket.id);
  return true;
}

/**
 * Bind the caller's socket to an existing seat and announce it: the seat goes
 * online under the caller, the caller drops out of the spectator list, joins
 * the room channel, receives the seat token, and everyone gets the updated
 * room. Used by the seat-token re-attach (joinRoom) and the rejoin-picker
 * claim (claimSeat); the caller sets `seat.token` first when it wants the
 * old token invalidated.
 */
export function attachSeat(
  io: GameServer,
  socket: GameSocket,
  room: GameRoom,
  joinedRoomIds: Set<string>,
  seat: Player
): void {
  seat.id = socket.id;
  seat.connected = true;
  room.spectators = room.spectators.filter((id) => id !== socket.id);
  socket.join(room.id);
  joinedRoomIds.add(room.id);
  if (seat.token) socket.emit('joined', { token: seat.token });
  applyBonuses(room);
  publishRoomUpdate(io, room, 'roomUpdate');
  broadcastPausedInfo(io, room.id);
}

/** Push the current paused/resuming info to every socket on the room channel. */
export function broadcastPausedInfo(io: GameServer, roomId: string): void {
  const meta = persistedMeta(roomId);
  if (!meta || (meta.status !== 'paused' && meta.status !== 'resuming')) return;
  io.to(roomId).emit('pausedGameInfo', pausedInfo(roomId, meta, getRoom(roomId)));
}

/**
 * Seats in a started game whose player dropped out (no live socket): the
 * picks offered by the rejoin picker. Knocked-out seats are included — the
 * player may still want to come back and watch from their own seat.
 */
export function disconnectedSeats(room: GameRoom): RejoinSeat[] {
  return room.players.filter((p) => !p.connected).map((p) => ({ name: p.name, color: p.color }));
}
