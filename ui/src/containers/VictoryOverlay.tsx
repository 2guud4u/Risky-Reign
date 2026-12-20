import React, { useState } from 'react';
import { boardBusy } from 'common';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Modal from '../components/ui/Modal';
import GameIcon from '../components/ui/GameIcon';
import Button from '../components/ui/Button';

import { useWallGateShown } from './WallGatePrompt';
import { useLingeringWall } from './game/dicePresentation';
/** Victory results stay available while players choose whether to rematch. */
const VictoryOverlay: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const { setRematchReady, resetGame } = useSocket();
  const [viewingMap, setViewingMap] = useState(false);
  const wallGateShown = useWallGateShown();
  const wallLingering = useLingeringWall() !== null;
  const shot = gameRoom?.cannonShot;
  // A resolved cannon duel, a lingering gate result and a retained wall
  // record can still be on screen even when neither is blocking board actions.
  if (!gameRoom || gameRoom.wallGate || wallGateShown || wallLingering || (shot && shot.kind !== 'wall') || boardBusy(gameRoom)) return null;

  const playerName = currentPlayer?.name;
  const isReady = playerName !== undefined && gameRoom.rematchReady.includes(playerName);
  const isHost = gameRoom.players[0]?.name === playerName;
  const readyPlayers = gameRoom.players.filter((player) => gameRoom.rematchReady.includes(player.name));
  const disconnectedNames = readyPlayers.filter((player) => !player.connected).map((player) => player.name).join(', ');

  const rematchStatus = (
    <section className="space-y-1 break-words" aria-label="Rematch">
      <h2 className="text-md font-bold">Play again?</h2>
      <p role="status" className="text-sm text-ink-soft">
        {readyPlayers.length === 0
          ? 'No players have marked themselves ready yet.'
          : readyPlayers.map((player) => `${player.name}${player.name === playerName ? ' (you)' : ''}`).join(', ')
            + ` ${readyPlayers.length === 1 ? 'wants' : 'want'} to play again.`}
      </p>
      {disconnectedNames && (
        <p className="text-sm text-ink-soft">
          {disconnectedNames} disconnected.
          {isHost ? ' Wait for them to reconnect before starting.' : ' The host can start once they reconnect.'}
        </p>
      )}
      {isReady && <p role="status" className="text-sm font-semibold">Your rematch interest is confirmed.</p>}
    </section>
  );

  const actions = (
    <div className="flex flex-wrap justify-end gap-2">
      <Button className="me-auto min-h-11" onClick={() => setViewingMap(!viewingMap)}>
        {viewingMap ? 'Show results' : 'View map'}
      </Button>
      <div className="flex flex-wrap justify-end gap-2">
        {currentPlayer ? (
          <Button
            variant={isReady || isHost ? 'secondary' : 'primary'}
            className="min-h-11"
            onClick={() => setRematchReady(!isReady)}
          >
            {isReady ? 'Undo ready' : 'Play again'}
          </Button>
        ) : (
          <Button className="min-h-11" aria-disabled="true">Play again</Button>
        )}
        {isHost && (
          <Button
            variant="primary"
            className="min-h-11"
            disabled={Boolean(disconnectedNames)}
            title={disconnectedNames ? `Wait for ${disconnectedNames} to reconnect.` : undefined}
            onClick={() => resetGame()}
          >
            Start rematch
          </Button>
        )}
      </div>
    </div>
  );

  if (viewingMap) {
    return (
      <aside aria-label="Game results" className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 overflow-y-auto rounded-lg bg-canvas-raised px-4 py-3 shadow-pop">
        <p className="flex items-baseline gap-2 text-md font-bold">
          <GameIcon name="trophy" size={15} className="shrink-0 self-start text-gold-deep" />
          <span className="min-w-0 break-words">{gameRoom.winner} wins!</span>
        </p>
        {rematchStatus}
        {actions}
      </aside>
    );
  }

  const standings = [...gameRoom.players].sort((a, b) => b.victoryPoints - a.victoryPoints);
  return (
    <Modal
      open
      aria-label="Game over"
      footer={<div className="border-t border-ink-faint/40 pt-3">{actions}</div>}
    >
      <div className="flex flex-col gap-4">
        <header className="space-y-1">
          <h1 className="flex items-start gap-2 text-2xl font-bold">
            <GameIcon name="trophy" size={22} className="mt-1 shrink-0 text-gold-deep" />
            <span className="min-w-0 break-words">{gameRoom.winner} wins!</span>
          </h1>
          <p className="text-pretty text-sm text-ink-soft">
            First to {gameRoom.pointsToWin} victory points — or the last player standing — wins the game.
          </p>
        </header>

        <ul role="list" aria-label="Final standings" className="divide-y divide-ink-faint/30 rounded-md bg-canvas-sunken">
          {standings.map((player) => (
            <li key={player.id} className="flex items-center gap-3 px-3 py-2 text-md">
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: player.color }} />
              <div className="min-w-0 flex-1 break-words">
                <span className="font-semibold">{player.name}</span>
                {player.name === playerName && <span className="text-ink-soft"> (you)</span>}
                {player.eliminated && (
                  <span className="block text-xs text-ink-soft">
                    <GameIcon name="skull" size={12} className="inline -mt-0.5 me-1" />Knocked out
                  </span>
                )}
              </div>
              <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold tabular-nums">
                {player.name === gameRoom.winner && <GameIcon name="trophy" size={13} className="text-gold-deep" />}
                {player.victoryPoints} VP
              </span>
            </li>
          ))}
        </ul>

        {rematchStatus}
      </div>
    </Modal>
  );
};

export default VictoryOverlay;
