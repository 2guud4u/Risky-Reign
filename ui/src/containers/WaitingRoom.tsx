import React, { useEffect, useRef, useState } from 'react';
import { LOBBY_HEX_SIZE, MIN_PLAYERS, MAX_PLAYERS } from 'common';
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
      <Button variant="menuDanger" icon={<LogOut size={14} />} onClick={onLeave}>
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
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [roomPassword, setRoomPassword] = useState('');
  const resetTimer = useRef<number | null>(null);
  // Cancel any pending "back to idle" reset (repeat copy, unmount).
  useEffect(
    () => () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    },
    [],
  );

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
    let ok;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        ok = true;
      } else {
        ok = fallbackCopyText(url);
      }
    } catch {
      ok = fallbackCopyText(url);
    }
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    if (ok) {
      setCopyStatus('copied');
      resetTimer.current = window.setTimeout(() => setCopyStatus('idle'), 1600);
    } else {
      setCopyStatus('failed');
    }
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

  const isHost = gameRoom.players[0]?.id === currentPlayer.id;
  const count = gameRoom.players.length;
  const enoughPlayers = count >= MIN_PLAYERS;
  const heading = !enoughPlayers
    ? 'Waiting for Players'
    : isHost
      ? 'Ready to Start'
      : 'Waiting for the Host';
  const roomFull = count >= MAX_PLAYERS;

  return (
    <div className="safe-inset w-full">
      <div className="min-h-dvh flex items-center justify-center px-3 sm:px-4 pt-4 pb-20 lg:pb-4">
        <div className="w-full max-w-[984px] grid grid-cols-1 lg:grid-cols-[minmax(0,560px)_minmax(0,400px)] gap-6 items-start justify-items-center">
          <ParchmentScroll cord className="w-full max-w-[560px] min-w-0 justify-self-center">
            <div className="flex flex-col gap-5">
              <h1 aria-live="polite" className="text-2xl font-bold text-center m-0">{heading}</h1>

              {/* Invite + room access: how friends join, and what this room is. */}
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span role="group" aria-label="Room ID" className="min-w-0">
                    <span className={`${labelClass} !mb-0`}>Room ID</span>
                    <strong className="block text-2xl font-bold tracking-widest">{gameRoom.id}</strong>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={copyJoinLink}
                    className="shrink-0"
                    icon={copyStatus === 'copied' ? <Check size={14} /> : <Link2 size={14} />}
                  >
                    {/* Overlapping grid cells keep the width of the longest
                        label, so a copy never shifts the button. */}
                    <span className="grid">
                      <span aria-hidden="true" className="invisible col-start-1 row-start-1">
                        Copy join link
                      </span>
                      <span className="col-start-1 row-start-1">Copy join link</span>
                      {copyStatus === 'copied' && (
                        <span className="col-start-1 row-start-1">Link copied</span>
                      )}
                    </span>
                  </Button>
                </div>
                <p className="flex flex-wrap items-center gap-1.5 text-sm text-paper-soft m-0">
                  <span
                    title={
                      roomFull
                        ? 'No one else can join until a seat frees up.'
                        : gameRoom.hasPassword
                          ? 'Friends join with the Room ID and the password. Quick Play skips this room.'
                          : 'Anyone with the Room ID can join. Quick Play requires default settings.'
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-paper-rule px-2 py-0.5 text-xs font-semibold text-paper-ink"
                  >
                    <GameIcon
                      name={gameRoom.hasPassword ? 'lock' : 'globe'}
                      size={12}
                      className="shrink-0"
                    />
                    {roomFull ? 'Full' : gameRoom.hasPassword ? 'Private' : 'Public'}
                  </span>
                  {copyStatus === 'failed' && (
                    <span className="font-semibold">
                      Couldn’t copy the link. Share the Room ID instead.
                    </span>
                  )}
                </p>
                {/* Persistent polite status for the copy result (the visible
                    button label swap is not announced on its own). */}
                <span role="status" aria-live="polite" className="sr-only">
                  {copyStatus === 'copied' ? 'Join link copied' : ''}
                </span>
                {isHost && (
                  <details className="text-sm">
                    <summary className="cursor-pointer font-semibold text-ink-soft hover:text-ink w-fit rounded-sm focus-visible:outline-2 focus-visible:outline-gold-deep">
                      {gameRoom.hasPassword ? 'Change or clear password' : 'Set room password'}
                    </summary>
                    <div className="flex flex-col gap-1.5 pt-2">
                      <label htmlFor="room-password" className={labelClass}>
                        Room Password{' '}
                        {gameRoom.hasPassword && (
                          <GameIcon name="lock" size={12} className="inline -mt-0.5" />
                        )}
                      </label>
                      <input
                        id="room-password"
                        type="password"
                        value={roomPassword}
                        onChange={(e) => setRoomPassword(e.target.value)}
                        placeholder={gameRoom.hasPassword ? 'New password (or clear to open)' : 'None set'}
                        className={inputClass}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        // An empty open-room field has nothing to set or clear.
                        disabled={!roomPassword.trim() && !gameRoom.hasPassword}
                        onClick={() => {
                          onSetRoomPassword(roomPassword.trim());
                          // Clear the draft: the server's `hasPassword` is the
                          // truth, and an empty field is how you clear it.
                          setRoomPassword('');
                        }}
                        className="self-start"
                      >
                        {gameRoom.hasPassword
                          ? roomPassword.trim()
                            ? 'Set password'
                            : 'Clear password'
                          : 'Set password'}
                      </Button>
                      {gameRoom.hasPassword && (
                        <p className="text-xs text-paper-soft m-0">Leave blank to clear the password.</p>
                      )}
                    </div>
                  </details>
                )}
              </div>

              {/* Who joined: server order, current player marked. */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 id="waiting-players" className="text-lg font-bold m-0">Players</h2>
                  <span className="text-sm tabular-nums text-paper-soft">
                    {count} of {MAX_PLAYERS}
                  </span>
                </div>
                <ul aria-labelledby="waiting-players" className="list-none m-0 p-0 flex flex-col gap-2">
                  {gameRoom.players.map((player, i) => (
                    <li key={player.id} className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-3 h-3 rounded-full border border-ink-faint/50 shrink-0"
                        style={{ background: player.color }}
                      />
                      <span className="font-semibold min-w-0 [overflow-wrap:anywhere]">
                        {player.name.trim() || 'Choosing a name…'}
                        {player.id === currentPlayer.id && ' (you)'}
                      </span>
                      {i === 0 && <span className="text-sm text-paper-soft shrink-0 ml-auto">Host</span>}
                    </li>
                  ))}
                </ul>
              </div>

              <fieldset className="min-w-0 m-0 p-0 border-0">
                <legend className={labelClass}>Your Color</legend>
                <ColorPicker
                  value={currentPlayer.color}
                  others={gameRoom.players
                    .filter((p) => p.id !== currentPlayer.id)
                    .map((p) => ({ name: p.name || 'Unnamed player', color: p.color }))}
                  onChange={(color) => onUpdatePlayerColor(color)}
                  room={gameRoom}
                />
              </fieldset>

              {error && (
                <div role="alert" className="p-3 bg-clay/10 border border-clay/60 text-clay-deep rounded-md text-sm [overflow-wrap:anywhere]">
                  {error}
                </div>
              )}

              {/* The host's one action, always visible; below the minimum it
                  stays disabled and says why. */}
              {isHost && (
                <div className="flex flex-col gap-1.5">
                  {!enoughPlayers && (
                    <p id="waiting-start-blocked" className="text-sm text-paper-soft m-0 text-center">
                      At least {MIN_PLAYERS} players are needed to start.
                    </p>
                  )}
                  <Button
                    variant="primary"
                    onClick={() => onStartGame()}
                    disabled={!enoughPlayers}
                    aria-describedby={enoughPlayers ? undefined : 'waiting-start-blocked'}
                    className="w-full"
                  >
                    Start Game
                  </Button>
                </div>
              )}
            </div>
          </ParchmentScroll>

          <div className="parchment-card p-5 w-full max-w-[400px] justify-self-center lg:mt-14 lg:justify-self-end">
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
            <h2 className="text-xl font-bold text-start mt-4 mb-2">Game Rules</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm m-0">
              <dt className="text-paper-soft">Points to win</dt>
              <dd className="font-semibold m-0">{gameRoom.pointsToWin}</dd>
              {gameRoom.turnMode.build === 'single' && gameRoom.turnMode.action === 'single' ? (
                <>
                  <dt className="text-paper-soft">Turns</dt>
                  <dd className="font-semibold m-0">Regular</dd>
                </>
              ) : gameRoom.turnMode.build === 'around' &&
                  gameRoom.turnMode.action === 'around' &&
                  !gameRoom.turnMode.secondRoll ? (
                <>
                  <dt className="text-paper-soft">Turns</dt>
                  <dd className="font-semibold m-0">Expanded</dd>
                </>
              ) : (
                <>
                  <dt className="text-paper-soft">Build phase</dt>
                  <dd className="font-semibold m-0">
                    {gameRoom.turnMode.build === 'around' ? 'Everyone' : 'Dice roller only'}
                  </dd>
                  <dt className="text-paper-soft">Action phase</dt>
                  <dd className="font-semibold m-0">
                    {gameRoom.turnMode.action === 'around' ? 'Everyone' : 'Dice roller only'}
                  </dd>
                  {gameRoom.turnMode.secondRoll && (
                    <>
                      <dt className="text-paper-soft">Second roll</dt>
                      <dd className="font-semibold m-0">After building</dd>
                    </>
                  )}
                </>
              )}
              <dt className="text-paper-soft">Setup cities per player</dt>
              <dd className="font-semibold m-0">
                {gameRoom.setupCities === 0 ? 'None' : `Up to ${gameRoom.setupCities}`}
              </dd>
              <dt className="text-paper-soft">Turn timer</dt>
              <dd className="font-semibold m-0">
                {gameRoom.turnTimerMs === 0
                  ? 'Off'
                  : `${Math.round(gameRoom.turnTimerMs / 1000)}s per phase`}
              </dd>
            </dl>
            {onCustomizeGame && (
              <Button variant="secondary" onClick={onCustomizeGame} className="mt-3 w-full">
                {gameRoom.rulesLocked && !isHost ? 'View Game Settings' : 'Customize Game'}
              </Button>
            )}
          </div>
        </div>
      </div>
      <LobbyMenu open={menuOpen} onOpenChange={setMenuOpen} onLeave={leaveLobby} roomId={gameRoom.id} />
    </div>
  );
};

export default WaitingRoom;
