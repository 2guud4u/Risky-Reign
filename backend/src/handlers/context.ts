import { Server, Socket } from 'socket.io';
import { ClientToServerEvents, GameRoom, ServerToClientEvents } from 'common';
import { getRoom } from '../store';

/** Server/Socket bound to the shared event contract. */
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents>;
export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

/**
 * Shared context handed to each domain handler module. Each module registers its
 * own socket handlers on the connection, keeping the entrypoint thin.
 */
export interface HandlerContext {
  io: GameServer;
  socket: GameSocket;
}

/**
 * Resolve the room for a socket handler payload, emitting 'Room not found'
 * and returning null when the code is unknown.
 */
export function requireRoom(
  socket: GameSocket,
  roomId: string | undefined
): GameRoom | null {
  const room = getRoom(roomId ?? '');
  if (!room) {
    socket.emit('error', { message: 'Room not found' });
    return null;
  }
  return room;
}
