import React, { useEffect, useState } from 'react';
import { useSocket } from '../contexts/SocketContext';
import { readSavedSession, saveSession } from '../utils/session';
import { generateRoomCode } from 'common';
import Button from '../components/ui/Button';
import GameIcon from '../components/ui/GameIcon';
import SignChain from '../components/ui/SignChain';

const inputClass =
  'w-full px-3 py-2 border border-[rgba(30,16,5,0.55)] rounded-md text-sm bg-[rgba(250,246,239,0.92)] text-ink placeholder:text-ink-faint focus:border-gold focus:outline-none';


interface LobbyProps {
  error: string | null;
}

const LobbyPage: React.FC<LobbyProps> = ({ error }) => {
  const [roomId, setRoomId] = useState('');
  const [password, setPassword] = useState('');
  // The password field is hidden until the server says this room is private —
  // open rooms never see it.
  const [needsPassword, setNeedsPassword] = useState(false);
  const { isConnected, socket, joinRoom: onJoinRoom, quickPlay: onQuickPlay, onlineCount } = useSocket();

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
    <div className="min-h-dvh flex items-center justify-center p-4 pt-24">
      <div className="sign-board p-6 pt-7 w-full max-w-[420px]">
        <SignChain side="left" />
        <SignChain side="right" />
        <span className="sign-bolt" style={{ top: 8, left: '7%' }} />
        <span className="sign-bolt" style={{ top: 8, right: '7%' }} />
        <span className="sign-bolt" style={{ bottom: 10, left: '7%' }} />
        <span className="sign-bolt" style={{ bottom: 10, right: '7%' }} />
        <h1 className="sign-text text-[28px] font-bold text-center mb-6">Risky Reign Lobby</h1>

        {/* Create a brand-new game: generates a fresh room code. */}
        <Button
          variant="primary"
          size="lg"
          onClick={handleCreateRoom}
          disabled={!isConnected}
          className="w-full mb-4"
        >
          {isConnected ? 'Create Game' : 'Connecting...'}
        </Button>

        <div className="flex items-center gap-3 mb-4">
          <div className="flex-1 h-px bg-[rgba(253,246,232,0.35)]" />
          <span className="sign-text-soft text-[12px] font-semibold">or</span>
          <div className="flex-1 h-px bg-[rgba(253,246,232,0.35)]" />
        </div>

        <form onSubmit={handleJoinRoom} className="flex flex-col gap-4">
          <div>
            <label className="sign-text block text-[13px] font-semibold mb-1.5">Room ID</label>
            <input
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
            <p className="sign-text-soft text-xs mt-1">
              Enter the code a friend shared to join their game
            </p>
          </div>

          {needsPassword && (
            <div>
              <label className="sign-text block text-[13px] font-semibold mb-1.5">
                <GameIcon name="lock" size={12} className="inline -mt-0.5" /> Room Password
              </label>
              <input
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
            {isConnected ? 'Join Game' : 'Connecting...'}
          </Button>
        </form>

        <Button
          variant="secondary"
          size="lg"
          onClick={onQuickPlay}
          disabled={!isConnected}
          className="w-full mt-3"
        >
          <GameIcon name="bolt" size={14} className="inline -mt-0.5" /> Quick Play
        </Button>

        {error && (
          <div className="mt-4 p-3 bg-[rgba(192,107,74,0.25)] border border-clay/60 text-[#f5c9b8] rounded-md text-sm">
            {error}
          </div>
        )}

        <div className="mt-5 text-center">
          <span
            className={`inline-flex items-center px-3 py-1 rounded-full text-[13px] font-semibold ${
              isConnected ? 'bg-moss/25 text-[#c9f0a8]' : 'bg-clay/30 text-[#f5c9b8]'
            }`}
          >
            {isConnected ? <><GameIcon name="check" size={13} className="inline -mt-0.5" /> Connected to server!</> : 'Disconnected'}
          </span>
        </div>

      </div>

      {/* Server-wide presence: pushed live on every connect/disconnect.
          Hidden while we haven't heard a count (offline or pre-connect). */}
      {onlineCount !== null && (
        <div className="fixed top-4 right-4 z-10 flex items-center gap-2 px-3 py-1.5 rounded-full stone-card text-[13px] font-semibold text-ink">
          <span className="w-2 h-2 rounded-full bg-moss" />
          {onlineCount} players online
        </div>
      )}
    </div>
  );
};

export default LobbyPage;
