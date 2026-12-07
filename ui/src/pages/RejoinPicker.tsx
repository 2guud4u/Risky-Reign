import React, { useEffect, useState } from 'react';
import { RejoinSeat } from 'common';
import { useSocket } from '../contexts/SocketContext';
import { saveSession, clearSavedSession, readSavedSession } from '../utils/session';
import Button from '../components/ui/Button';
import { Eye } from 'lucide-react';
import GameIcon from '../components/ui/GameIcon';
import SeatButton from '../components/ui/SeatButton';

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
    saveSession({
      roomId,
      playerName: '',
      spectating: true,
      ...(pw ? { password: pw } : readSavedSession()?.roomId === roomId ? { password: readSavedSession()?.password } : {}),
    });
    spectateRoom(roomId, pw || undefined);
  };

  return (
    <div className="min-h-dvh flex items-center justify-center p-4">
      <div className="sign-board p-5 pt-6 w-full max-w-[420px] flex flex-col gap-4">
        <span className="sign-bolt" style={{ top: 8, left: '7%' }} />
        <span className="sign-bolt" style={{ top: 8, right: '7%' }} />
        <div>
          <h1 className="sign-text text-2xl font-bold text-center m-0">Game in progress</h1>
          <p className="sign-text-soft text-center text-sm mt-1 mb-0">Room {roomId}</p>
        </div>

        {seats.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p className="sign-text-soft text-sm m-0">Who were you? Pick your player to jump back in:</p>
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
          <p className="sign-text-soft text-sm m-0">
            Every player is still connected, so there's no seat to take. You can watch the game.
          </p>
        )}

        {watchNeedsPassword && (
          <div>
            <label className="sign-text block text-[13px] font-semibold mb-1.5">
              <GameIcon name="lock" size={12} className="inline -mt-0.5" /> Room Password
            </label>
            <input
              type="password"
              value={watchPassword}
              onChange={(e) => setWatchPassword(e.target.value)}
              placeholder="This room is private"
              autoFocus
              className="w-full px-3 py-2 rounded-md border-2 border-[rgba(30,16,5,0.55)] bg-[rgba(250,246,239,0.92)] text-ink text-[15px] focus:border-gold focus:outline-none"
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
