import React, { useState } from 'react';
import type { PublicGameRoom } from 'common';
import { boardBusy, type PublicGameRoom } from 'common';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Modal from '../components/ui/Modal';
import GameIcon from '../components/ui/GameIcon';
import Button from '../components/ui/Button';

import { useWallGateShown } from './WallGatePrompt';
/** Rematch interest is shared, not a local action result. Only the host starts
 *  the next game; everyone else can opt in or withdraw without losing results. */
const RematchControls: React.FC<{
  gameRoom: PublicGameRoom;
  currentPlayer: PublicGameRoom['players'][number] | null;
  size: 'sm' | 'lg';
}> = ({ gameRoom, currentPlayer, size }) => {
  const { setRematchReady, resetGame } = useSocket();
  const wallGateShown = useWallGateShown();
  const shot = gameRoom?.cannonShot;
  // A resolved cannon duel and a lingering gate result can still be on screen
  // even when neither is blocking board actions.
  if (!gameRoom || gameRoom.wallGate || wallGateShown || (shot && shot.kind !== 'wall') || boardBusy(gameRoom)) return null;
  const readyPlayers = gameRoom.players.filter((player) => gameRoom.rematchReady.includes(player.name));
  const isReady = readyPlayers.some((player) => player.name === currentPlayer?.name);
  const isHost = gameRoom.players[0]?.name === currentPlayer?.name;
  const disconnectedReady = readyPlayers.filter((player) => !player.connected);

  return (
    <section className="mt-6 border-t border-ink-faint/40 pt-5 text-left" aria-label="Rematch">
      <h2 className="text-lg font-bold">Play again?</h2>
      <p role="status" aria-live="polite" className="mt-1 mb-3 text-sm text-ink-soft">
        {readyPlayers.length === 0
          ? 'No players have marked themselves ready yet.'
          : readyPlayers.map((player) => `${player.name}${player.name === currentPlayer?.name ? ' (you)' : ''}`).join(', ')
            + ` ${readyPlayers.length === 1 ? 'wants' : 'want'} to play again.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {currentPlayer ? (
          <Button variant={isReady ? 'secondary' : 'confirm'} size={size} onClick={() => setRematchReady(!isReady)}>
            {isReady ? 'Undo ready' : 'Play again'}
          </Button>
        ) : (
          <Button variant="secondary" size={size} aria-disabled="true">Play again</Button>
        )}
        {isHost && (
          <Button
            variant="primary"
            size={size}
            disabled={disconnectedReady.length > 0}
            title={disconnectedReady.length > 0
              ? `Wait for ${disconnectedReady.map((player) => player.name).join(', ')} to reconnect.`
              : undefined}
            onClick={() => resetGame()}
          >
            Start rematch
          </Button>
        )}
      </div>
      {disconnectedReady.length > 0 && (
        <p className="mt-2 text-sm text-ink-soft">
          {disconnectedReady.map((player) => player.name).join(', ')} disconnected.
          {isHost ? ' Wait for them to reconnect before starting.' : ' The host can start once they reconnect.'}
        </p>
      )}
      {isReady && <p role="status" className="mt-2 text-sm font-semibold">Your rematch interest is confirmed.</p>}
    </section>
  );
};

/** Victory results stay visible while players choose whether to rematch. */
const VictoryOverlay: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const [viewingMap, setViewingMap] = useState(false);
  if (!gameRoom) return null;

  if (viewingMap) {
    return (
      <div className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-xl border border-ink-faint/40 bg-canvas-raised px-4 py-2.5 shadow-pop">
        <span className="text-base font-bold"><GameIcon name="trophy" size={15} className="inline -mt-0.5" /> {gameRoom.winner} wins!</span>
        <Button size="sm" onClick={() => setViewingMap(false)}>Show results</Button>
        <RematchControls gameRoom={gameRoom} currentPlayer={currentPlayer} size="sm" />
      </div>
    );
  }

  const standings = [...gameRoom.players].sort((a, b) => b.victoryPoints - a.victoryPoints);
  return (
    <Modal open aria-label="Game over" width="max-w-[520px]">
      <div className="text-center">
        <h1 className="text-3xl font-bold mb-2"><GameIcon name="trophy" size={26} className="inline -mt-1" /> {gameRoom.winner} wins!</h1>
        <p className="text-ink-soft mb-6">First to {gameRoom.pointsToWin} victory points — or the last player standing — wins the game.</p>
        <div className="space-y-2 mb-6">
          {standings.map((p) => (
            <div key={p.id} className="flex items-center justify-between px-3 py-2 rounded-md bg-canvas-sunken">
              <span className="font-semibold" style={{ color: p.color }}>
                {p.name}{p.name === currentPlayer?.name && <span className="text-ink-soft font-normal"> (you)</span>}
              </span>
              <span className="text-gold-deep font-semibold">
                {p.name === gameRoom.winner && <GameIcon name="trophy" size={12} className="inline -mt-0.5 mr-1" />}
                {p.eliminated && <span className="text-ink-faint mr-2"><GameIcon name="skull" size={12} className="inline -mt-0.5" /> Knocked out</span>}
                <GameIcon name="star" size={13} className="inline -mt-0.5" /> {p.victoryPoints} VP
              </span>
            </div>
          ))}
        </div>
        <Button variant="secondary" size="lg" onClick={() => setViewingMap(true)} className="w-full">View map</Button>
        <RematchControls gameRoom={gameRoom} currentPlayer={currentPlayer} size="lg" />
      </div>
    </Modal>
  );
};

export default VictoryOverlay;
