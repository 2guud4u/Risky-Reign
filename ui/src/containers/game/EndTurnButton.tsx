import React from 'react';
import { useGameState } from '../../contexts/GameContext';
import { useSocket } from '../../contexts/SocketContext';
import Button from '../../components/ui/Button';

/**
 * The end-turn button for the manual-advance phases (Build, Action). SetUp and
 * Dice advance automatically, so no button is rendered for them — their status
 * lives in the turn bar's notice pills. The snackbar variant is the one the
 * turn status bar renders; the panel variant is the full-width sidebar button.
 */
const EndTurnButton: React.FC<{ variant?: 'panel' | 'snackbar' }> = ({ variant = 'panel' }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { endTurn: onEndTurn } = useSocket();
  const snack = variant === 'snackbar';

  // Label for the manual-advance phases (derived at render time).
  const phaseText = (phase: string): string => {
    switch (phase) {
      case 'Build':
        return 'End Build Phase';
      case 'Action':
        return 'End Action Phase';
      default:
        return 'End Turn';
    }
  };

  const handleClick = () => {
    if (!gameRoom) return;
    // Rolling the dice is done in the DiceDisplay (one die per click);
    // only advances the phase. The server derives the acting player from the
    // socket, so no playerId is sent.
    onEndTurn();
  };

  const isMyTurn = !!(gameRoom && currentPlayer && gameRoom.turnState.player === currentPlayer.name);

  if (!gameRoom || !gameRoom.turnState || !currentPlayer) return null;
  const phase = gameRoom.turnState.phase;
  if (phase === 'SetUp' || phase === 'Dice') return null;
  // The server rejects ending the phase while a battle is open.
  if (gameRoom.battleState) return null;

  const buttonClass =
    snack
      ? 'px-3 py-3 md:py-1.5 text-sm font-bold rounded-md bg-canvas-raised text-ink cursor-pointer hover:bg-canvas-sunken'
      : 'w-full px-4 py-2 text-md text-center rounded-md border border-ink-faint/50 bg-sky text-white cursor-pointer';

  if (isMyTurn) {
    return (
      <Button variant="unstyled" onClick={handleClick} className={buttonClass}>
        {phaseText(phase)}
      </Button>
    );
  }

  // Not your turn: render nothing — the owner pill under the bar (see
  // TurnOverlay) already says whose turn it is.
  return null;
};

export default EndTurnButton;