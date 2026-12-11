import React from 'react';
import Button from './ui/Button';

/**
 * Slim banner shown while the socket is disconnected, so a dropped connection
 * mid-game is visible instead of leaving the board silently frozen. Socket.io
 * retries with backoff on its own — "Retry now" forces an attempt immediately,
 * and on reconnect the client re-joins the room automatically (RoomSession).
 */
const ConnectionBanner: React.FC<{ hidden: boolean; message?: string; onRetry?: () => void }> = ({
  hidden,
  message,
  onRetry,
}) => {
  if (hidden) return null;
  return (
    <div className="fixed top-[env(safe-area-inset-top)] left-1/2 -translate-x-1/2 z-[100] bg-gold text-ink text-sm font-semibold px-4 py-1.5 rounded-b-md shadow-pop flex items-center gap-2">
      {message ?? 'Connection lost — reconnecting…'}
      {onRetry && (
        <Button
          variant="unstyled"
          onClick={onRetry}
          className="bg-ink/10 hover:bg-ink/20 rounded-sm px-2 py-0.5"
        >
          Retry now
        </Button>
      )}
    </div>
  );
};

export default ConnectionBanner;
