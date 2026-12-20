import React, { useEffect, useState } from 'react';
import { LOBBY_HEX_SIZE, MIN_PLAYERS } from 'common';
import { useGameActions, useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import ColorPicker from '../components/ColorPicker';
import GameIcon from '../components/ui/GameIcon';
import { readSavedSession, saveSession, clearSavedSession } from '../utils/session';
import Button from '../components/ui/Button';
import GearMenu from '../components/ui/GearMenu';
import ParchmentScroll from '../components/ui/ParchmentScroll';
import { fieldClass, labelClass } from '../components/ui/field';
import { Link2, Check, LogOut, ArrowLeft } from 'lucide-react';

// The preview board is heavy (the whole board renderer + art); load it on
// demand so the lobby's name form and the room shell stay lean. The module
// promise is kept so the warm-up below can reuse the same chunk.
const boardPreviewModule = import('./BoardView');
const BoardView = React.lazy(() => boardPreviewModule);

const inputClass = `w-full ${fieldClass({ surface: 'paper' })}`;

/** Bottom-left ⚙️ menu of the waiting room — the same corner, disc and
 *  popover as the in-game menu. */
const LobbyMenu: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLeave: () => void;
  roomId: string;
}> = ({ open, onOpenChange, onLeave, roomId }) => (
  <div className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] z-50">
    <GearMenu label="Lobby menu" open={open} onOpenChange={onOpenChange} title={`Room ${roomId}`}>
      <Button variant="menuDanger" icon={<LogOut size={15} />} onClick={onLeave}>
        Leave lobby
      </Button>
    </GearMenu>
  </div>
);

/** Legacy clipboard fallback for non-secure origins (no navigator.clipboard). */
function fallbackCopyText(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * The waiting room: players gather, confirm a name, pick a color, and the
 * host starts the game (or opens Customize Game). Shown by the room shell
 * (pages/Room) while `gameStatus === 'waiting'`.
 */
const WaitingRoom: React.FC<{ error: string | null; onCustomizeGame?: () => void }> = ({
  error,
  onCustomizeGame,
}) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { clearRoomState } = useGameActions();
  const {
    startGame: onStartGame,
    updatePlayerColor: onUpdatePlayerColor,
    setRoomPassword: onSetRoomPassword,
    updatePlayerName: onUpdatePlayerName,
    leaveGame: emitLeaveGame,
  } = useSocket();

  const [nameInput, setNameInput] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [roomPassword, setRoomPassword] = useState('');

  // Warm the board chunk while the name form is showing, so Confirm → board
  // does not wait on a download. Only a named seat warms: the name form
  // itself must never stall on the network. A failed warm-up is logged and
  // the normal lazy render takes over (App's error boundary covers a real
  // render failure).
  useEffect(() => {
    if (!currentPlayer?.name.trim() || !gameRoom) return;
    boardPreviewModule.catch((err) => console.error('board preview warm-up failed', err));
  }, [gameRoom, currentPlayer]);

  if (!gameRoom || !currentPlayer) return null;

  const handleSetName = () => {
    const name = nameInput.trim();
    if (!name) return;
    onUpdatePlayerName(name);
    // Keep the seat token so a reload re-attaches to this same player.
    const saved = readSavedSession();
    saveSession({
      ...(saved && saved.roomId === gameRoom.id ? { token: saved.token } : {}),
      roomId: gameRoom.id,
      playerName: name,
      color: currentPlayer.color,
    });
  };
  const leaveLobby = () => {
    emitLeaveGame();
    clearSavedSession();
    clearRoomState();
    setMenuOpen(false);
  };
  const copyJoinLink = async () => {
    const url = `${window.location.origin}/join?id=${gameRoom.id}`;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
      else if (!fallbackCopyText(url)) return;
    } catch {
      if (!fallbackCopyText(url)) return;
    }
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 1600);
  };

  // Name-first: join is name-optional, so ask for the name before the color.
  if (!currentPlayer.name.trim()) {
    return (
      <div className="flex items-start lg:items-center justify-center min-h-dvh w-full p-4 pt-24">
        <div className="parchment-card p-6 pt-7 w-full max-w-[420px] flex flex-col gap-4">
          <div>
            <h1 className="text-2xl font-bold text-center m-0">Risky Reign</h1>
            <p className="text-paper-soft text-center mt-1 mb-0">Room {gameRoom.id}</p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSetName();
            }}
            className="flex flex-col gap-4"
          >
            <div>
              <label htmlFor="player-name" className={labelClass}>Your Name</label>
              <input
                id="player-name"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Enter your name"
                required
                className={inputClass}
              />
            </div>
            <Button variant="primary" type="submit" disabled={!nameInput.trim()}>
              Confirm
            </Button>
          </form>
          <Button variant="ghost" size="sm" icon={<ArrowLeft size={13} />} onClick={leaveLobby}>
            Back to lobby
          </Button>
        </div>
        <LobbyMenu open={menuOpen} onOpenChange={setMenuOpen} onLeave={leaveLobby} roomId={gameRoom.id} />
      </div>
    );
  }

  const canStart =
    gameRoom.players[0]?.id === currentPlayer.id && gameRoom.players.length >= MIN_PLAYERS;
  return (
    <div className="flex items-start lg:items-center justify-center min-h-dvh w-full p-4">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,520px)_minmax(0,1fr)] items-start gap-4 w-full">
        <div className="hidden lg:block" />
        <ParchmentScroll cord className="w-full max-w-[520px] min-w-0 justify-self-center">
          <h1 className="text-2xl font-bold text-center mb-3">Waiting for Players</h1>
          <p className="text-paper-soft text-center mb-2">
            Current Room ID: <strong>{gameRoom.id}</strong>
            <Button
              variant="unstyled"
              onClick={copyJoinLink}
              title="Copy join link"
              aria-label="Copy join link"
              className="ml-0.5 -my-2 align-middle min-w-[40px] min-h-[44px] text-sm text-paper-soft hover:text-paper-ink"
            >
              {linkCopied ? <Check size={14} /> : <Link2 size={14} />}
            </Button>
            {linkCopied && <span className="text-xs text-moss-deep font-semibold"> link copied</span>}
          </p>
          <p className="text-paper-soft text-center mb-4">
            Players: {gameRoom.players.map((p) => p.name).join(', ')}
          </p>

          <div className="mb-4">
            <span className={labelClass}>Your Color</span>
            <ColorPicker
              value={currentPlayer.color}
              others={gameRoom.players
                .filter((p) => p.id !== currentPlayer.id)
                .map((p) => ({ name: p.name || 'Unnamed player', color: p.color }))}
              onChange={(color) => onUpdatePlayerColor(color)}
            />
          </div>
          {error && <p className="text-clay-deep text-center mb-2 text-md">{error}</p>}
          {canStart && (
            <Button variant="primary" onClick={() => onStartGame()} className="mb-2 w-full">
              Start Game
            </Button>
          )}
          {onCustomizeGame && (
            <Button variant="secondary" onClick={onCustomizeGame} className="mb-4 w-full">
              Customize Game
            </Button>
          )}
          <div className="scroll-board mx-auto aspect-square w-full max-w-[360px] overflow-hidden rounded-md">
            <React.Suspense
              fallback={
                <div role="status" className="h-full grid place-items-center text-paper-soft">
                  Loading board...
                </div>
              }
            >
              <BoardView hexSize={LOBBY_HEX_SIZE} />
            </React.Suspense>
          </div>
        </ParchmentScroll>
        <div className="parchment-card p-5 pt-6 w-full max-w-[320px] justify-self-center lg:justify-self-end">
          <h2 className="text-xl font-bold text-center mb-3">Game Rules</h2>
          {(() => {
            const mode = gameRoom.turnMode;
            const turns =
              mode.build === 'single' && mode.action === 'single'
                ? 'Regular turns'
                : mode.build === 'around' && mode.action === 'around' && !mode.secondRoll
                  ? 'Expanded turns'
                  : `B: ${mode.build} · A: ${mode.action}${mode.secondRoll ? ' · second roll' : ''}`;
            const lines = [
              `${gameRoom.pointsToWin} VP to win`,
              turns,
              `${gameRoom.setupCities} setup ${gameRoom.setupCities === 1 ? 'city' : 'cities'}`,
            ];
            if (gameRoom.turnTimerMs > 0) lines.push(`${Math.round(gameRoom.turnTimerMs / 1000)}s turn timer`);
            return (
              <ul className="text-paper-soft m-0 p-0 list-none text-sm text-center space-y-1">
                {lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            );
          })()}

          {/* Room password = privacy: set ⇒ friends join with code+password
              and Quick Play skips the room; empty ⇒ open to Quick Play. Host
              only — it is room access control, not a game rule, so it stays
              here and ignores the customization lock. */}
          <div className="mt-4 border-t border-paper-rule pt-3">
            <label htmlFor="room-password" className={labelClass}>
              Room Password {gameRoom.hasPassword ? <GameIcon name="lock" size={12} className="inline -mt-0.5" /> : ''}
            </label>
            {(() => {
              const isHost = gameRoom.players[0]?.id === currentPlayer.id;
              const next = roomPassword.trim();
              return (
                <>
                  <input
                    id="room-password"
                    type="password"
                    value={roomPassword}
                    onChange={(e) => setRoomPassword(e.target.value)}
                    placeholder={gameRoom.hasPassword ? 'New password (or clear to open)' : 'None set — room is open'}
                    disabled={!isHost}
                    className={inputClass}
                  />
                  {isHost && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-2 w-full"
                      // Clearing an already-open room is a no-op.
                      disabled={!next && !gameRoom.hasPassword}
                      onClick={() => onSetRoomPassword(next)}
                    >
                      {next ? 'Set password' : 'Clear password'}
                    </Button>
                  )}
                  <p className="mt-1 mb-0 text-xs text-paper-soft">
                    {gameRoom.hasPassword
                      ? 'Private: friends join with code + password; Quick Play skips this room.'
                      : 'Open: anyone can join by code, and Quick Play may drop strangers in.'}
                  </p>
                </>
              );
            })()}
          </div>
        </div>
      </div>
      <LobbyMenu open={menuOpen} onOpenChange={setMenuOpen} onLeave={leaveLobby} roomId={gameRoom.id} />
    </div>
  );
};

export default WaitingRoom;
