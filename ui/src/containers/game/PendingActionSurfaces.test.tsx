import React, { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicGameRoom, PublicPlayer } from 'common';
import { GameRoomProvider, useGameActions, useGameState } from '../../contexts/GameContext';
import { SocketProvider, useSocket } from '../../contexts/SocketContext';
import DiceDisplay from '../DiceDisplay';
import PendingActionSurfaces from './PendingActionSurfaces';
import { presentPendingActions } from './pendingPresentation';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Use Motion's JS path; Happy DOM rejects canceled native animations.
vi.hoisted(() => { Reflect.deleteProperty(Element.prototype, 'animate'); });

const { socket } = vi.hoisted(() => ({
  socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn(), close: vi.fn(), connected: false, connect: vi.fn() },
}));
vi.mock('socket.io-client', () => ({ io: () => socket }));

const seat = (name: string, wood: number) => ({
  name,
  resources: { Wood: wood, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
  resourceCount: wood,
}) as PublicPlayer;
const roller = seat('Rae', 8);
const observer = seat('Sol', 0);
const beforeSeven = {
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: { player: roller.name, phase: 'Dice' },
  roll: { die1: 3, die2: null },
  discards: {},
} as PublicGameRoom;
const seven: PublicGameRoom = {
  ...beforeSeven,
  roll: { die1: 3, die2: 4 },
  discards: { Rae: 4 },
  robberMove: { player: roller.name, reason: 'seven' },
};

function Snapshot({ room, player }: { room: PublicGameRoom; player: PublicPlayer | null }) {
  const { setGameRoom, setCurrentPlayer } = useGameActions();
  const { gameRoom, currentPlayer } = useGameState();
  useLayoutEffect(() => {
    setGameRoom(room);
    setCurrentPlayer(player);
  }, [room, player, setGameRoom, setCurrentPlayer]);
  if (!gameRoom) return null;
  const presentation = presentPendingActions(gameRoom, currentPlayer);
  return <><DiceDisplay dice={presentation.dice} rollId="test-turn" /><PendingActionSurfaces presentation={presentation} /></>;
}

describe('pending action surfaces', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  function show(room: PublicGameRoom, player: PublicPlayer | null) {
    act(() => root.render(
      <GameRoomProvider><SocketProvider><Snapshot room={room} player={player} /></SocketProvider></GameRoomProvider>,
    ));
  }

  function activeDialog(label: string) {
    const dialog = host.querySelector(`[role="dialog"][aria-label="${label}"], [data-focus-bar][aria-label="${label}"]`);
    return dialog?.closest('[inert]') ? null : dialog;
  }

  function activeButton(find: (button: HTMLButtonElement) => boolean) {
    return Array.from(host.querySelectorAll('button')).find((button) => !button.closest('[inert]') && find(button));
  }

  it('hands the rolling seat straight from the second flat die to the required discard', () => {
    show(beforeSeven, roller);
    expect(activeButton((b) => b.getAttribute('aria-label') === 'Roll this die')).toBeDefined();

    show(seven, roller);
    expect(activeButton((b) => b.getAttribute('aria-label') === 'Roll this die')).toBeUndefined();
    const discard = activeDialog('Discard cards');
    expect(discard?.textContent).toContain('discard 4 of them');
    const max = [...(discard?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === 'Max');
    expect(max).toBeDefined();
    act(() => max?.click());
    show({ ...seven, chatLog: [] }, roller);
    const confirm = activeButton((b) => b.textContent === 'Discard 4/4 cards');
    expect(confirm?.disabled).toBe(false);
    expect(presentPendingActions(seven, roller).board.robberMove).toBeNull();
    expect(presentPendingActions({ ...seven, discards: {} }, roller).board.robberMove).toBe('place');
  });

  it('lets another seat read the result and see who must discard', () => {
    show(beforeSeven, observer);
    show(seven, observer);
    expect(activeDialog('Discard cards')).toBeNull();
    expect(host.textContent).toContain('Rae must discard cards');
    expect(host.textContent).toContain('Rae rolled 7');
    expect(activeButton((b) => b.getAttribute('aria-label') === 'Die showing 4')).toBeUndefined();
  });

  it('hands Knight placement and Cancel to the board and rail without an active choice modal', () => {
    const choosing: PublicGameRoom = {
      ...beforeSeven,
      devCardChoice: { player: roller.name, card: 'knight', cardIndex: 0 },
    };
    show(choosing, roller);
    expect(activeDialog('Knight card')).not.toBeNull();

    const placing: PublicGameRoom = { ...choosing, devCardChoice: { ...choosing.devCardChoice!, spawn: true } };
    show(placing, roller);
    expect(activeDialog('Knight card')).toBeNull();
    expect(presentPendingActions(placing, roller).board.knightSpawn).toBe(true);
    expect(activeButton((b) => b.textContent === 'Cancel')).toBeDefined();
  });

  it('shows the same wall gate handoff in the modal and rail', () => {
    const guessing: PublicGameRoom = {
      ...beforeSeven,
      turnState: { ...beforeSeven.turnState, phase: 'Action' },
      roll: { die1: 3, die2: 2 },
      wallGate: {
        id: 'test-gate', soldierIds: ['scout'], edgeId: 'wall', targetVertexId: 'road',
        crosserName: roller.name, wallOwnerName: observer.name, guesses: null, roll: null,
      },
    };
    show(guessing, roller);
    expect(activeDialog('Wall gate')?.querySelector('button[title="Guess 4"]')).toBeTruthy();
    expect(host.textContent).toContain('guess the die to try to cross');

    const rolling: PublicGameRoom = { ...guessing, wallGate: { ...guessing.wallGate!, guesses: [4] } };
    show(rolling, roller);
    expect(activeDialog('Wall gate')?.querySelector('button[title="Guess 4"]')).toBeNull();
    expect(host.textContent).toContain('Waiting for Sol to roll the wall gate');

    show(rolling, observer);
    expect(activeDialog('Wall gate')?.textContent).toContain('Roll the gate die');
    expect(host.textContent).toContain('Rae guessed 4 — roll the gate die.');
  });

  it('lets the crosser pick a different guess per soldier and submits them together', () => {
    const twoSoldierGate: PublicGameRoom = {
      ...beforeSeven,
      id: 'GATE2',
      turnState: { ...beforeSeven.turnState, phase: 'Action' },
      roll: { die1: 3, die2: 2 },
      wallGate: {
        id: 'test-gate', soldierIds: ['scout', 'scout2'], edgeId: 'wall', targetVertexId: 'road',
        crosserName: roller.name, wallOwnerName: observer.name, guesses: null, roll: null,
      },
    };
    // Room actions emit only for the joined room; claim this seat first.
    const ClaimSeat: React.FC = () => {
      const { claimSeat } = useSocket();
      useLayoutEffect(() => { claimSeat('GATE2', roller.name); }, [claimSeat]);
      return null;
    };
    act(() => root.render(
      <GameRoomProvider><SocketProvider><ClaimSeat /><Snapshot room={twoSoldierGate} player={roller} /></SocketProvider></GameRoomProvider>,
    ));
    const bar = activeDialog('Wall gate');
    expect(bar).not.toBeNull();
    // One row per soldier, each with its own 1-6 picker.
    expect(bar?.querySelector('button[title="Guess 3 for Soldier 1"]')).toBeTruthy();
    expect(bar?.querySelector('button[title="Guess 5 for Soldier 2"]')).toBeTruthy();
    const lock = activeButton((b) => b.textContent === 'Lock in 2 guesses');
    expect(lock?.disabled).toBe(true);

    // Soldier 1 guesses 3, soldier 2 guesses 5 — independent rows.
    act(() => bar?.querySelector<HTMLButtonElement>('button[title="Guess 3 for Soldier 1"]')?.click());
    act(() => bar?.querySelector<HTMLButtonElement>('button[title="Guess 5 for Soldier 2"]')?.click());
    expect(lock?.disabled).toBe(false);
    act(() => lock?.click());
    expect(socket.emit).toHaveBeenCalledWith('wallGuess', expect.objectContaining({
      gateId: 'test-gate',
      guesses: [3, 5],
    }));
  });
});
