import React, { useEffect, useState } from 'react';
import { RejoinSeat } from 'common';
import { useSocket } from '../contexts/SocketContext';
import { saveSession, clearSavedSession, readSavedSession } from '../utils/session';
import Button from '../components/ui/Button';
import { Eye } from 'lucide-react';
import GameIcon from '../components/ui/GameIcon';
import SeatButton from '../components/ui/SeatButton';
import { fieldClass, labelClass } from '../components/ui/field';

interface RejoinPickerProps {
  roomId: string;
  /** Seats whose player dropped out; empty = nobody left, spectate only. */
  seats: RejoinSeat[];
  onBack: () => void;
}

/**
 * Shown when you open a link to a game that already started and the browser
 * holds no seat for it: pick which player you were (only seats whose player
 * has dropped out are offered), or just watch. If nobody has left, watching is
 * the only option.
 */
const RejoinPicker: React.FC<RejoinPickerProps> = ({ roomId, seats, onBack }) => {
  const { claimSeat, spectateRoom, socket } = useSocket();
  const [watchPassword, setWatchPassword] = useState('');
  // Private rooms gate spectating too: the server rejects the first
  // spectateRoom, we surface a password field and retry with it.
  const [watchNeedsPassword, setWatchNeedsPassword] = useState(false);

  useEffect(() => {
    if (!socket) return;
    const onError = (e: { message: string; code?: string }) => {
      if (e.code === 'PASSWORD_REQUIRED') setWatchNeedsPassword(true);
    };
    socket.on('error', onError);
    return () => {
      socket.off('error', onError);
    };
  }, [socket]);

  const claim = (name: string) => {
    // The server answers with a fresh seat token (`joined`), saved onto this.
    saveSession({ roomId, playerName: name });
    claimSeat(roomId, name);
  };
  const watch = () => {
    const pw = watchPassword.trim();
    // Reuse the saved password for this room so a returning watcher is not
    // asked again; a fresh password in the field wins.
    const saved = readSavedSession();
    saveSession({
      roomId,
      playerName: '',
      spectating: true,
      ...(pw ? { password: pw } : saved?.roomId === roomId && saved.password ? { password: saved.password } : {}),
    });
    spectateRoom(roomId, pw || undefined);
  };

  return (
    <div className="min-h-dvh flex items-center justify-center p-4">
      <div className="parchment-card p-5 pt-6 w-full max-w-[420px] flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-bold text-center m-0">Game in progress</h1>
          <p className="text-paper-soft text-center text-md mt-1 mb-0">Room {roomId}</p>
        </div>

        {seats.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-paper-soft text-md m-0">Who were you? Pick your player to jump back in:</p>
            {seats.map((s) => (
              <SeatButton
                key={s.name}
                color={s.color}
                onClick={() => claim(s.name)}
                status="offline · rejoin"
              >
                {s.name}
              </SeatButton>
            ))}
          </div>
        ) : (
          <p className="text-paper-soft text-md m-0">
            Every player is still connected, so there's no seat to take. You can watch the game.
          </p>
        )}

        {watchNeedsPassword && (
          <div>
            <label htmlFor="watch-password" className={labelClass}>
              <GameIcon name="lock" size={12} className="inline -mt-0.5" /> Room Password
            </label>
            <input
              id="watch-password"
              type="password"
              value={watchPassword}
              onChange={(e) => setWatchPassword(e.target.value)}
              placeholder="This room is private"
              autoFocus
              className={`w-full ${fieldClass({ surface: 'paper' })}`}
            />
          </div>
        )}

        <Button
          variant={seats.length > 0 ? 'secondary' : 'primary'}
          onClick={watch}
          icon={<Eye size={16} />}
          className="w-full"
        >
          Just watch
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            clearSavedSession();
            onBack();
          }}
        >
          <GameIcon name="arrowLeft" size={13} className="inline -mt-0.5" /> Back to lobby
        </Button>
      </div>
    </div>
  );
};

export default RejoinPicker;
