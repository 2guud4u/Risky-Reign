import { knightSpawnPending, pendingActions, pendingBlock } from 'common';
import type { PublicGameRoom, PublicPlayer, WallGateState } from 'common';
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

/** The seat-only prompts this player owes, which outrank table reveals. */
interface SeatPrompts {
  owed: number | null;
  steal: string[] | null;
  development: PendingPresentation['development'];
  knightSpawn: boolean;
}

function seatPrompts(room: PublicGameRoom, player: PublicPlayer | null): SeatPrompts {
  const me = player?.name;
  const owed = player ? room.discards[player.name] ?? null : null;
  const steal = room.steal && room.steal.thief === me ? room.steal.victims : null;
  const choice = room.devCardChoice;
  const knightSpawn = !!player && knightSpawnPending(room, player.name);
  const development = choice && choice.player === me && !knightSpawn ? choice.card : null;
  return { owed, steal, development, knightSpawn };
}

/** The room's wall gate, or else `held` (a resolved gate the client keeps on
 *  screen after the server clears it) — always a spectated result. */
function wallGateOf(room: PublicGameRoom, me: string | undefined, held: WallGateState | null): PendingPresentation['wallGate'] {
  const gate = room.wallGate ?? held;
  if (!gate) return null;
  const action = gate === room.wallGate ? pendingActions(room).find((a) => a.kind === 'wallGate') : undefined;
  return {
    gate,
    step: action ? (gate.guesses === null ? 'guess' : 'roll') : 'result',
    mine: !!action && action.player === me,
  };
}

// A required seat prompt outranks a table reveal or the turn dice. Give the
// timed gate input priority over untimed choices; 7 discards go first.
function foregroundOf(
  room: PublicGameRoom,
  { owed, steal, development }: SeatPrompts,
  wallGate: PendingPresentation['wallGate']
): Foreground | null {
  const requiredModal = owed !== null ? 'discard'
    : wallGate?.mine ? 'wall-gate'
    : steal ? 'steal'
    : development ? 'development'
    : null;
  return requiredModal
    ?? (wallGate?.step === 'guess' || wallGate?.step === 'roll' ? 'wall-gate'
      : room.battleState ? 'battle'
      : room.cannonShot ? 'cannon'
      : wallGate ? 'wall-gate' : null);
}

/**
 * The wall-gate bar this client shows: the room's gate, or `held` once the
 * server has cleared it. Null when there is none or another surface holds
 * the foreground — the same rule `presentPendingActions` applies.
 */
export function presentWallGate(
  room: PublicGameRoom,
  player: PublicPlayer | null,
  held: WallGateState | null = null
): PendingPresentation['wallGate'] {
  const wallGate = wallGateOf(room, player?.name, held);
  return wallGate && foregroundOf(room, seatPrompts(room, player), wallGate) === 'wall-gate' ? wallGate : null;
}

export function presentPendingActions(room: PublicGameRoom, player: PublicPlayer | null): PendingPresentation {
  const me = player?.name;
  const prompts = seatPrompts(room, player);
  const { owed, steal, development, knightSpawn } = prompts;
  const choice = room.devCardChoice;
  const robber = room.robberMove;
  const winner = room.robberDefeatedBy?.playerName;
  const canPlaceRobber = !!player && robber?.player === me && !pendingBlock(room, player.name, 'moveRobber');
  // While the battle is on screen its bar owns the after-win robber move
  // (its own buttons), so the board shows no pick mode or finger for it.
  const board: BoardPendingActions = {
    knightSpawn,
    robberMove: room.battleState ? null : player && winner === me ? 'afterWin' : canPlaceRobber ? 'place' : null,
  };

  const wallGate = wallGateOf(room, me, null);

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
    // My own win is announced by the battle bar while the battle is shown.
    if (winner && !(winner === me && room.battleState)) {
      const mine = winner === me;
      notices.push({
        key: 'robber-win', mine,
        text: mine ? 'You defeated the robber — choose a highlighted adjacent hex, or use Move Robber.' :
          `${winner} defeated the robber and must move it to an adjacent hex.`,
      });
    }
    if (wallGate && wallGate.step !== 'result') {
      const { gate, step, mine } = wallGate;
      const n = gate.soldierIds.length;
      const text = step === 'guess' ? (mine
        ? n === 1
          ? `Your soldier is held at ${gate.wallOwnerName}'s wall — guess the die to try to cross.`
          : `Your ${n} soldiers are held at ${gate.wallOwnerName}'s wall — pick one number per soldier.`
        : n === 1
          ? `${gate.crosserName} is guessing at ${gate.wallOwnerName}'s wall gate`
          : `${gate.crosserName} is choosing numbers for ${n} soldiers.`) : (mine
        ? n === 1
          ? `${gate.crosserName} guessed ${gate.guesses?.[0]} — roll the gate die.`
          : `${gate.crosserName} picked ${n} numbers. Roll once for everyone.`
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

  const foreground = foregroundOf(room, prompts, wallGate);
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
