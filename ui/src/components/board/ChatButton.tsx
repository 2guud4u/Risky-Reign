import React, { useEffect, useRef, useState } from 'react';
import { CHAT_MESSAGE_MAX } from 'common';
import { PriceText } from '../../utils/price';
import { useGameState } from '../../contexts/GameContext';
import { useSocket } from '../../contexts/SocketContext';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { MessageCircle } from 'lucide-react';
import MapIconButton from '../ui/MapIconButton';
import GameIcon from '../ui/GameIcon';
import Button from '../ui/Button';
import { fieldClass } from '../ui/field';

/**
 * 💬 button in the top-left corner stack (between ℹ️ and 👤). Toggles the room
 * chat: a scrollable log plus an input. Unread messages since the panel was
 * last open show as a red badge. The log is part of the broadcast room state,
 * so everyone sees the same history — including late joiners and reloads.
 * Completed trades (player and bank) appear in the log as 🔄 announcements.
 */
const ChatButton: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const { sendChat } = useSocket();
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const [seen, setSeen] = useState(0);
  const [draft, setDraft] = useState('');
  // '' = everyone; a player name = whisper (only they see it).
  const [whisperTo, setWhisperTo] = useState('');
  const logRef = useRef<HTMLDivElement | null>(null);
  const log = gameRoom?.chatLog ?? [];
  const myName = currentPlayer?.name.trim() || 'Spectator';

  // Keep the newest message in view when the log grows while open.
  useEffect(() => {
    if (open && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log.length, open]);

  // Escape closes; only while open, like the other corner popovers.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Spectators can chat too — the server derives the sender name (seat owner
  // → their name, otherwise 'Spectator'). We only need a room.
  if (!gameRoom) return null;

  const unread = open ? 0 : Math.max(0, log.length - seen);
  const toggle = () => {
    setOpen((o) => {
      if (!o) setSeen(log.length);
      return !o;
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    sendChat(text, whisperTo || undefined);
    setDraft('');
  };

  // Whisper targets: every other seat (skip self — a whisper to yourself is
  // pointless; the server accepts only real names anyway).
  const whisperTargets = gameRoom.players
    .map((p) => p.name.trim())
    .filter((n) => n && n !== myName);

  return (
    <>
      <MapIconButton
        icon={<MessageCircle size={22} />}
        active={open}
        onClick={toggle}
        onMouseDown={(e) => e.stopPropagation()}
        title={open ? 'Hide chat' : 'Chat'}
        aria-label={open ? 'Hide chat' : 'Show chat'}
        aria-expanded={open}
        className="top-[120px] left-[max(0.5rem,env(safe-area-inset-left))]"
      >
        {unread > 0 && (
          <span
            aria-label={`${unread} unread messages`}
            className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-alert-on ring-2 ring-white text-white text-xs font-bold flex items-center justify-center"
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </MapIconButton>

      <AnimatePresence>
      {open && (
        <motion.div
          role="region"
          aria-label="Room chat"
          // Beside the button so it can overlap the player column without
          // closing it; keep clicks inside from panning the map. The width
          // cap keeps the right edge on a 320px board (64px button column +
          // the panel), and the height cap keeps it on a landscape phone
          // (120px top offset + 8px clearance).
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-[120px] left-[64px] z-30 w-[280px] max-w-[calc(100%-64px)] max-h-[calc(100%-128px)] overflow-y-auto flex flex-col rounded-lg border border-ink-faint/50 bg-canvas-raised shadow-pop origin-left"
          initial={reduce ? { opacity: 0 } : { opacity: 0, x: -12, scale: 0.96 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, x: -8, scale: 0.97 }}
          transition={reduce ? { duration: 0.1 } : { type: 'spring', stiffness: 480, damping: 34 }}
        >
          <div
            ref={logRef}
            tabIndex={0}
            role="region"
            aria-label="Chat messages"
            className="flex-auto min-h-0 max-h-[320px] overflow-y-auto"
          >
            <div className="min-h-[120px] px-2.5 py-2 space-y-1.5">
              {log.length === 0 ? (
                <p className="text-xs text-ink-muted italic text-center py-4">
                  No messages yet. Say hi!
                </p>
              ) : (
                log.map((m, i) =>
                  m.trade ? (
                    // Server-posted trade announcement: who gave what to whom.
                    <div
                      key={`${m.at}-${i}`}
                      className="text-xs leading-snug break-words rounded-md bg-moss-pale border border-moss-soft px-2 py-1 text-moss"
                    >
                      <GameIcon name="trade" size={12} className="inline -mt-0.5" />{' '}
                      <strong>{m.trade.from}</strong> gave <strong><PriceText price={m.trade.gave} size={11} /></strong> to{' '}
                      <strong>{m.trade.to ?? 'the bank'}</strong> for <strong><PriceText price={m.trade.got} size={11} /></strong>
                    </div>
                  ) : (
                    <div key={`${m.at}-${i}`} className="text-sm leading-snug break-words">
                      {m.to && (
                        <span
                          className="mr-1 text-gold-deep font-semibold"
                          title={m.from === myName ? `Whisper to ${m.to}` : `Whisper to you`}
                        >
                          <GameIcon name="lock" size={11} className="inline" />{m.from === myName ? <><GameIcon name="arrowRight" size={11} className="inline" />{m.to}</> : ''}
                        </span>
                      )}
                      <span
                        className={`font-semibold ${m.from === myName ? 'text-sky' : 'text-ink'}`}
                      >
                        {m.from}:
                      </span>{' '}
                      <span className="text-ink-soft">{m.text}</span>
                    </div>
                  )
                )
              )}
            </div>
          </div>
          {/* Recipient picker: everyone or a private whisper to one seat. */}
          {whisperTargets.length > 0 && (
            <div className="shrink-0 flex items-center gap-1.5 px-2 pt-2 text-xs text-ink-muted">
              <label htmlFor="chat-to" className="shrink-0">To:</label>
              <select
                id="chat-to"
                value={whisperTo}
                onChange={(e) => setWhisperTo(e.target.value)}
                className={`flex-1 min-w-0 ${fieldClass({ size: 'sm' })}`}
              >
                <option value="">Everyone</option>
                {whisperTargets.map((n) => (
                  <option key={n} value={n}>
                    Whisper to {n}
                  </option>
                ))}
              </select>
              </div>
          )}
          <form onSubmit={submit} className="shrink-0 flex gap-1.5 border-t border-ink-faint/40 p-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, CHAT_MESSAGE_MAX))}
              placeholder="Message…"
              aria-label="Chat message"
              maxLength={CHAT_MESSAGE_MAX}
              className={`flex-1 min-w-0 ${fieldClass({ size: 'sm' })}`}
            />
            <Button
              variant="confirm"
              type="submit"
              size="sm"
              disabled={!draft.trim()}
            >
              Send
            </Button>
          </form>
        </motion.div>
      )}
      </AnimatePresence>
    </>
  );
};

export default ChatButton;
