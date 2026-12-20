import React, { useLayoutEffect, useRef } from 'react';
import { Smartphone } from 'lucide-react';
import { useGameActions, useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import WaitingRoom from '../containers/WaitingRoom';
import GameIcon from '../components/ui/GameIcon';
import { readSavedSession, saveSession, clearSavedSession } from '../utils/session';
import Button from '../components/ui/Button';

// Limit the prompt to phone-sized touch viewports, not narrow desktop windows or tablets.
const PORTRAIT_PHONE = '(orientation: portrait) and (pointer: coarse) and (width < 600px)';

// The game screen (board, dice engine wiring, overlays) is heavy; load it on
// demand so the waiting room and its name form stay lean. Its own board
// imports stay static — nesting them lazily would add a request waterfall.
const Game = React.lazy(() => import('../containers/Game'));

function RotatePhonePrompt() {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const portrait = window.matchMedia(PORTRAIT_PHONE);
    const sync = () => {
      // A native modal blocks keyboard and pointer access even to controls
      // portaled to <body>, without unmounting the live game.
      if (portrait.matches) dialog.showModal();
      else dialog.close();
    };

    sync();
    portrait.addEventListener('change', sync);
    return () => portrait.removeEventListener('change', sync);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="rotate-phone-title"
      aria-describedby="rotate-phone-instructions"
      onCancel={(event) => event.preventDefault()}
      className="fixed inset-0 m-0 h-dvh w-full max-h-none max-w-none overflow-y-auto bg-canvas p-0 text-ink"
    >
      <div className="safe-inset flex min-h-full">
        <div className="m-auto flex w-full max-w-xs flex-col items-center gap-2 p-6 text-center">
          <Smartphone aria-hidden="true" size={44} className="mb-3 rotate-90 text-ink-soft" />
          <h1 id="rotate-phone-title" className="text-2xl font-bold">Rotate your phone</h1>
          <p id="rotate-phone-instructions" className="text-ink-soft">Turn it sideways to play.</p>
        </div>
      </div>
    </dialog>
  );
}

/**
 * The room shell: whatever state the room is in, this picks the surface —
 * the waiting room while players gather and the game board once it starts.
 * Spectators (no seat) get the board read-only, or a join card if the room
 * went back to waiting.
 */
const RoomPage: React.FC<{ error: string | null; onCustomizeGame?: () => void }> = ({ error, onCustomizeGame }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { clearRoomState } = useGameActions();
  const { leaveGame: emitLeaveGame, joinRoom: onJoinRoom } = useSocket();

  if (!gameRoom) {
    // Readable on the starry-night backdrop (ink-faint is a cream-surface
    // token; on night it reads as washed-out grey).
    return <p className="text-center text-white/80">Loading game...</p>;
  }

  if (gameRoom.gameStatus !== 'waiting') {
    return (
      <>
        <React.Suspense
          fallback={
            <div role="status" className="min-h-dvh w-full grid place-items-center bg-starry-night text-white">
              Loading game...
            </div>
          }
        >
          <Game />
        </React.Suspense>
        <RotatePhonePrompt />
      </>
    );
  }

  // Spectating (no seat): if the room went back to waiting, offer to join.
  if (!currentPlayer) {
    return (
      <div className="flex items-center justify-center min-h-dvh w-full p-4">
        <div className="parchment-card p-6 pt-7 w-full max-w-[420px] text-center flex flex-col gap-3">
          <h1 className="text-xl font-bold m-0">The game went back to the lobby</h1>
          <Button
            variant="primary"
            onClick={() => {
              const kept = readSavedSession();
              saveSession({
                roomId: gameRoom.id,
                playerName: '',
                ...(kept?.roomId === gameRoom.id ? { password: kept.password } : {}),
              });
              onJoinRoom('', gameRoom.id);
            }}
          >
            Join as a player
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              emitLeaveGame();
              clearSavedSession();
              clearRoomState();
            }}
          >
            <GameIcon name="arrowLeft" size={13} className="inline -mt-0.5" /> Back to lobby
          </Button>
        </div>
      </div>
    );
  }

  return <WaitingRoom error={error} onCustomizeGame={onCustomizeGame} />;
};

export default RoomPage;
