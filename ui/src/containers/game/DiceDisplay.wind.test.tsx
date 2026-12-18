import { act, useLayoutEffect } from 'react';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PublicGameRoom, PublicPlayer } from 'common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameRoomProvider, useGameActions, useGameState } from '../../contexts/GameContext';
import { SocketProvider } from '../../contexts/SocketContext';
import DiceDisplay from '../DiceDisplay';
import { presentPendingActions } from './pendingPresentation';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Use Motion's JS path; Happy DOM rejects canceled native animations.
vi.hoisted(() => { Reflect.deleteProperty(Element.prototype, 'animate'); });

const socket = vi.hoisted(() => ({ on: vi.fn(), emit: vi.fn(), close: vi.fn() }));
vi.mock('socket.io-client', () => ({ io: () => socket }));

const seat = (name: string) =>
  ({ name, resources: { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 }, resourceCount: 0 }) as PublicPlayer;
const roller = seat('Rae');
const observer = seat('Sol');

/** A room whose dice phase has just completed: both dice rolled (3 + 4 = 7). */
function roomWith(shipsEnabled: boolean, halfRolled = false): PublicGameRoom {
  return {
    gameStatus: 'playing',
    players: [roller, observer],
    turnState: { player: roller.name, phase: 'Dice' },
    roll: { die1: 3, die2: halfRolled ? null : 4 },
    discards: {},
    shipsEnabled,
  } as unknown as PublicGameRoom;
}

function Snapshot({ room, player }: { room: PublicGameRoom; player: PublicPlayer | null }) {
  const { setGameRoom, setCurrentPlayer } = useGameActions();
  const { gameRoom } = useGameState();
  useLayoutEffect(() => {
    setGameRoom(room);
    setCurrentPlayer(player);
  }, [room, player, setGameRoom, setCurrentPlayer]);
  return gameRoom && <DiceDisplay dice={presentPendingActions(gameRoom, player).dice} rollId="test-turn" />;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show(room: PublicGameRoom, player: PublicPlayer | null) {
  act(() => root.render(<GameRoomProvider><SocketProvider><Snapshot room={room} player={player} /></SocketProvider></GameRoomProvider>));
}
/** The real dice-phase transition: one die lands, then the second. */
function showRolledOut(room: PublicGameRoom, player: PublicPlayer | null) {
  show(roomWith(false, true), player); // die1 only — the "before" frame
  show(room, player); // both dice — arms the linger
}

describe('wind number above the dice', () => {
  it('shows ceil(dice/2) as the wind when ships are enabled', () => {
    showRolledOut(roomWith(true), roller);
    // 3 + 4 = 7 → ceil(7/2) = 4
    expect(host.querySelector('[title^="Wind:"]')?.textContent).toBe('4Wind');
  });
  it('stays hidden when ships are disabled', () => {
    showRolledOut(roomWith(false), roller);
    expect(host.textContent?.toLowerCase()).not.toContain('wind');
  });
});