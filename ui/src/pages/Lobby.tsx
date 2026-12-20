import React, { useEffect, useState } from 'react';
import { useOnlineCount, useSocket } from '../contexts/SocketContext';
import { readSavedSession, saveSession } from '../utils/session';
import { generateRoomCode } from 'common';
import Button from '../components/ui/Button';
import GameIcon from '../components/ui/GameIcon';
import ParchmentScroll from '../components/ui/ParchmentScroll';
import { fieldClass, labelClass } from '../components/ui/field';

const inputClass = `w-full ${fieldClass({ surface: 'paper' })}`;

interface LobbyProps {
  error: string | null;
}

const LobbyPage: React.FC<LobbyProps> = ({ error }) => {
  const [roomId, setRoomId] = useState('');
  const [password, setPassword] = useState('');
  // The join form is hidden until "Join Game" toggles it open — the lobby opens
  // on the three main actions only.
  const [showJoin, setShowJoin] = useState(false);
  // The password field is hidden until the server says this room is private —
  // open rooms never see it.
  const [needsPassword, setNeedsPassword] = useState(false);
  const { isConnected, socket, joinRoom: onJoinRoom, quickPlay: onQuickPlay } = useSocket();
  // The count lives in its own context: a connect/disconnect elsewhere
  // re-renders only this consumer, never the idle game.
  const onlineCount = useOnlineCount();

  useEffect(() => {
    if (!socket) return;
    const onError = (e: { message: string; code?: string }) => {
      if (e.code === 'PASSWORD_REQUIRED') setNeedsPassword(true);
    };
    socket.on('error', onError);
    return () => {
      socket.off('error', onError);
    };
  }, [socket]);

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    if (roomId.trim()) {
      onJoinRoom('', roomId.trim(), undefined, undefined, password.trim() || undefined);
      // Persist the join so a reload auto-rejoins; keep the answered password
      // for reconnects. The name is chosen after joining.
      const saved = readSavedSession();
      saveSession({
        roomId: roomId.trim(),
        playerName: '',
        ...(saved?.roomId === roomId.trim() ? { token: saved.token } : {}),
        ...(password.trim() ? { password: password.trim() } : {}),
      });
    }
  };

  // Creating a game = joining a fresh, server-free room code (the server
  // creates the room on first join). The code is surfaced in-game to share.
  const handleCreateRoom = () => {
    const code = generateRoomCode();
    onJoinRoom('', code);
    saveSession({ roomId: code, playerName: '' });
  };

  const canJoin = isConnected && !!roomId.trim();

  return (
    <div className="flex h-dvh w-full flex-col items-center overflow-y-auto p-4 pt-24">
      <ParchmentScroll className="my-auto w-full max-w-[480px] shrink-0">
        <h1 className="text-3xl font-bold text-center mb-6">Risky Reign</h1>

        {/* Create a brand-new game: generates a fresh room code. */}
        <Button
          variant="primary"
          size="lg"
          onClick={handleCreateRoom}
          disabled={!isConnected}
          className="w-full mb-3"
        >
          {isConnected ? 'Create Game' : 'Connecting...'}
        </Button>

        {/* Join an existing game: toggles the room-ID form. */}
        <Button
          variant="secondary"
          size="lg"
          onClick={() => setShowJoin((open) => !open)}
          aria-expanded={showJoin}
          disabled={!isConnected}
          className="w-full mb-3"
        >
          Join Game
        </Button>

        {showJoin && (
          <form onSubmit={handleJoinRoom} className="flex flex-col gap-4 mb-3 p-4 border border-paper-line/25 rounded-md">
            <div>
              <label htmlFor="join-room-id" className={labelClass}>Room ID</label>
              <input
                id="join-room-id"
                type="text"
                value={roomId}
                onChange={(e) => {
                  setRoomId(e.target.value.toUpperCase());
                  // A different code may be an open room — hide the field again
                  // until the server says this one is private.
                  setNeedsPassword(false);
                }}
                placeholder="Enter room ID"
                required
                className={inputClass}
              />
              <p className="text-paper-soft text-xs mt-1 mb-0">
                Enter the code a friend shared to join their game
              </p>
            </div>

            {needsPassword && (
              <div>
                <label htmlFor="join-password" className={labelClass}>
                  <GameIcon name="lock" size={12} className="inline -mt-0.5" /> Room Password
                </label>
                <input
                  id="join-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="This room is private"
                  autoFocus
                  className={inputClass}
                />
              </div>
            )}

            <Button
              variant="primary"
              type="submit"
              disabled={!canJoin}
              className="w-full"
            >
              {isConnected ? 'Join Room' : 'Connecting...'}
            </Button>
          </form>
        )}

        <Button
          variant="secondary"
          size="lg"
          onClick={onQuickPlay}
          disabled={!isConnected}
          className="w-full"
        >
          <GameIcon name="bolt" size={14} className="inline -mt-0.5" /> Quick Play
        </Button>

        {error && (
          <div className="mt-4 p-3 bg-clay/10 border border-clay/60 text-clay-deep rounded-md text-sm">
            {error}
          </div>
        )}
      </ParchmentScroll>

      {/* Server-wide presence: pushed live on every connect/disconnect.
          Hidden while we haven't heard a count (offline or pre-connect). */}
      {onlineCount !== null && (
        <div className="fixed top-4 right-4 z-10 flex items-center gap-2 px-3 py-1.5 rounded-full stone-card text-sm font-semibold text-ink">
          <span className="w-2 h-2 rounded-full bg-moss" />
          {onlineCount} {onlineCount === 1 ? 'player' : 'players'} online
        </div>
      )}
    </div>
  );
};

export default LobbyPage;
