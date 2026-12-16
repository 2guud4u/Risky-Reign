import React, { useEffect, useRef, useState } from 'react';
import type { RobberFightResult } from 'common';
import { useSocket } from '../../contexts/SocketContext';
import { useDiceTray } from '../../dice3d/DiceTray';
import { TOAST_DURATION_MS } from '../../constants';

/** How long a held result waits for its dice to take off. The server emits
 *  the result just before the gameUpdate that carries the rolls, so the dice
 *  normally leave within a frame or two of it. */
const DICE_TAKEOFF_GRACE_MS = 1000;

/**
 * The robber-fight result banner. Lives inside the dice tray so it can hold
 * the verdict until the fight's dice land: a result that arrives while dice
 * fly waits for them to settle; one that arrives before they take off waits
 * for them to start (or a short grace, when no dice will fly).
 */
const RobberFightNotice: React.FC = () => {
  const { socket } = useSocket();
  const { enabled, busy } = useDiceTray();
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Whether the dice have been in the air since `pending` arrived.
  const sawBusy = useRef(false);

  useEffect(() => {
    if (!socket) return;
    const onResult = (r: RobberFightResult) => {
      sawBusy.current = false;
      setPending(
        r.won
          ? `${r.playerName}'s soldier rolled ${r.soldierRoll} vs the robber's ${r.robberRoll} — took the robber bag!`
          : `${r.playerName}'s soldier rolled ${r.soldierRoll} vs the robber's ${r.robberRoll} — the soldier was killed!`
      );
    };
    socket.on('robberFightResult', onResult);
    return () => {
      socket.off('robberFightResult', onResult);
    };
  }, [socket]);

  // Release the held result once its dice have landed.
  useEffect(() => {
    if (!pending) return;
    if (busy) {
      sawBusy.current = true;
      return;
    }
    const release = () => {
      setNotice(pending);
      setPending(null);
    };
    if (sawBusy.current || !enabled) {
      release();
      return;
    }
    const timer = window.setTimeout(release, DICE_TAKEOFF_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [pending, busy, enabled]);

  // Auto-dismiss after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;
  return (
    <div
      role="status"
      className="fixed bottom-[max(3.5rem,calc(1rem+env(safe-area-inset-bottom)))] left-1/2 -translate-x-1/2 z-[100] bg-gold text-ink text-sm font-semibold px-4 py-2 rounded-md shadow-pop"
    >
      {notice}
    </div>
  );
};

export default RobberFightNotice;
