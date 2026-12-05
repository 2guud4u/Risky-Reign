import { knightSpawnPending, pendingActions, pendingBlock } from 'common';
import type { PublicGameRoom, PublicPlayer } from 'common';
import { nothingBuildable } from '../../board/actions';
import { soldierCanAct } from '../../board/selectors';
export interface BoardPendingActions {
  knightSpawn: boolean;
  robberMove: 'place' | 'afterWin' | null;
}

interface PendingNotice {
  key: string;
  mine: boolean;
  text: string;
}

type Foreground = 'discard' | 'wall-gate' | 'steal' | 'development' | 'battle' | 'cannon';
const NO_BOARD_ACTION: BoardPendingActions = { knightSpawn: false, robberMove: null };

export interface PendingPresentation {
  board: BoardPendingActions;
  notices: PendingNotice[];
  foreground: Foreground | null;
  discard: number | null;
  steal: string[] | null;
  development: NonNullable<PublicGameRoom['devCardChoice']>['card'] | null;
  wallGate: {
    gate: NonNullable<PublicGameRoom['wallGate']>;
    step: 'guess' | 'roll' | 'result';
    mine: boolean;
  } | null;
  dice: {
    roll: PublicGameRoom['roll'];
    roller: string;
    mode: 'roll' | 'watch' | 'result' | 'hidden';
  };
}

export function presentPendingActions(room: PublicGameRoom, player: PublicPlayer | null): PendingPresentation {
  const me = player?.name;
  const owed = player ? room.discards[player.name] ?? null : null;
  const steal = room.steal && room.steal.thief === me ? room.steal.victims : null;
  const choice = room.devCardChoice;
  const knightSpawn = !!player && knightSpawnPending(room, player.name);
  const development = choice && choice.player === me && !knightSpawn ? choice.card : null;
  const robber = room.robberMove;
  const winner = room.robberDefeatedBy?.playerName;
  const canPlaceRobber = !!player && robber?.player === me && !pendingBlock(room, player.name, 'moveRobber');
  const board: BoardPendingActions = {
    knightSpawn,
    robberMove: player && winner === me ? 'afterWin' : canPlaceRobber ? 'place' : null,
  };

  const gate = room.wallGate;
  const gateAction = gate && pendingActions(room).find((action) => action.kind === 'wallGate');
  const wallGate: PendingPresentation['wallGate'] = gate ? {
    gate,
    step: gateAction ? (gate.guess === null ? 'guess' : 'roll') : 'result',
    mine: !!gateAction && gateAction.player === me,
  } : null;

  const notices: PendingNotice[] = [];
  if (player && room.gameStatus !== 'finished') {
    const pendingDiscards = Object.keys(room.discards);
    if (player.eliminated && room.gameStatus === 'playing') {
      notices.push({ key: 'knocked-out', mine: false, text: 'You have been knocked out (no settlements, cities, or soldiers left). You can keep spectating.' });
    }
    if (pendingDiscards.length && owed === null) {
      notices.push({ key: 'discard', mine: false, text: `${pendingDiscards.join(', ')} must discard cards` });
    }
    if (room.steal && !steal) {
      notices.push({ key: 'steal', mine: false, text: `${room.steal.thief} is choosing a card to steal` });
    }
    if (choice && choice.player !== me) {
      notices.push({ key: 'devcard', mine: false, text: `${choice.player} is choosing a card` });
    }
    if (knightSpawn) {
      notices.push({ key: 'knight-spawn', mine: true, text: 'Knight: select a glowing ring, then confirm Spawn Soldier.' });
    }
    if (robber) {
      const mine = robber.player === me;
      const seven = robber.reason === 'seven';
      const text = !mine
        ? `${robber.player} must move the robber (${seven ? 'rolled a 7' : 'knight card'}).`
        : !seven
          ? 'Knight: select a highlighted hex or drag the robber there.'
          : owed !== null
            ? 'You rolled a 7 — discard first, then drag the robber to a new hex.'
            : !canPlaceRobber
              ? 'You rolled a 7 — waiting for the others to discard, then drag the robber to a new hex.'
              : 'You rolled a 7 — select a highlighted hex or drag the robber there.';
      notices.push({ key: 'robber', mine, text });
    }
    if (winner) {
      const mine = winner === me;
      notices.push({
        key: 'robber-win', mine,
        text: mine ? 'You defeated the robber — choose a highlighted adjacent hex, or use Move Robber.' :
          `${winner} defeated the robber and must move it to an adjacent hex.`,
      });
    }
    if (wallGate && wallGate.step !== 'result') {
      const { gate, step, mine } = wallGate;
      const text = step === 'guess' ? (mine
        ? `Your soldier is held at ${gate.wallOwnerName}'s wall — guess the die to try to cross.`
        : `${gate.crosserName} is guessing at ${gate.wallOwnerName}'s wall gate`) : (mine
        ? `${gate.crosserName} guessed ${gate.guess} — roll the gate die.`
        : `Waiting for ${gate.wallOwnerName} to roll the wall gate`);
      notices.push({ key: 'wall-gate', mine, text });
    }
    if (
      player.name === room.turnState.player &&
      room.turnState.phase === 'Build' &&
      nothingBuildable(room, player)
    ) {
      notices.push({ key: 'nothing-buildable', mine: true, text: 'Nothing left to build — end your turn.' });
    }
    const soldiersLeft =
      player.name === room.turnState.player &&
      room.turnState.phase === 'Action' &&
      !room.battleState
        ? Object.values(room.board?.soldiers ?? {}).filter(
            (s) => s.owner === me && soldierCanAct(s, room.turnState)
          ).length
        : 0;
    if (soldiersLeft > 0) {
      notices.push({
        key: 'soldiers-can-act', mine: true,
        text: `${soldiersLeft} soldier${soldiersLeft > 1 ? 's' : ''} can still act.`,
      });
    }
  }

  // A required seat prompt outranks a table reveal or the turn dice. Give the
  // timed gate input priority over untimed choices; 7 discards go first.
  const requiredModal = owed !== null ? 'discard'
    : wallGate?.mine ? 'wall-gate'
    : steal ? 'steal'
    : development ? 'development'
    : null;
  const foreground = requiredModal
    ?? (wallGate?.step === 'guess' || wallGate?.step === 'roll' ? 'wall-gate'
      : room.battleState ? 'battle'
      : room.cannonShot ? 'cannon'
      : wallGate ? 'wall-gate' : null);
  const roll = room.roll;
  const roller = room.turnState.player;
  let diceMode: PendingPresentation['dice']['mode'] = 'hidden';
  if (player && room.gameStatus !== 'finished' && !foreground && !board.knightSpawn && !board.robberMove) {
    if (roll.die1 !== null && roll.die2 !== null) {
      diceMode = 'result';
    } else if (room.turnState.phase === 'Dice' && !pendingBlock(room, roller, 'rollDice')) {
      diceMode = roller === me ? 'roll' : 'watch';
    }
  }
  return {
    board: foreground || room.gameStatus !== 'playing' ? NO_BOARD_ACTION : board,
    notices,
    foreground,
    discard: foreground === 'discard' ? owed : null,
    steal: foreground === 'steal' ? steal : null,
    development: foreground === 'development' ? development : null,
    wallGate: foreground === 'wall-gate' ? wallGate : null,
    dice: { roll, roller, mode: diceMode },
  };
}
