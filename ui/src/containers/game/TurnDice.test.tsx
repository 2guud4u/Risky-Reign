import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PublicGameRoom, PublicPlayer } from 'common';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoomProvider, useGameActions } from '../../contexts/GameContext';
import { SocketProvider } from '../../contexts/SocketContext';
import type { DiceEngineCallbacks } from '../../dice3d/diceEngine';
import Game from '../Game';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Happy DOM rejects finished promises when Motion cancels native animations.
vi.hoisted(() => { Reflect.deleteProperty(Element.prototype, 'animate'); });

const { socket, engine, createDiceEngine } = vi.hoisted(() => {
  const engine = {
    offer: vi.fn<(id: string) => void>(), setValues: vi.fn(), withdraw: vi.fn(),
    throwIn: vi.fn<(id: string) => void>(), destroy: vi.fn(),
  };
  return {
    socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn(), close: vi.fn() },
    engine,
    createDiceEngine: vi.fn((_canvas: HTMLCanvasElement, _hit: HTMLDivElement, _callbacks: DiceEngineCallbacks) => engine),
  };
});
vi.mock('socket.io-client', () => ({ io: () => socket }));
vi.mock('../../dice3d/diceEngine', () => ({ createDiceEngine }));

const roller: PublicPlayer = {
  id: 'roller',
  name: 'Rae',
  color: '#c8372d',
  resources: { Wood: 8, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
  resourceCount: 8,
  developmentCards: [],
  devCardCount: 0,
  devCardsBoughtThisTurn: 0,
  victoryPoints: 0,
  eliminated: false,
  connected: true,
  freeRoadsLeft: 0,
};
const observer = { ...roller, id: 'observer', name: 'Sol', resources: { ...roller.resources, Wood: 0 }, resourceCount: 0 };
const beforeThrow = {
  id: 'TEST',
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: { player: roller.name, phase: 'Dice', playerOrder: [roller.name, observer.name], dicePlayerIndex: 0 },
  roll: { die1: null, die2: null },
  discards: {},
  steal: null,
  battleState: null,
  cannonShot: null,
  wallGate: null,
} as PublicGameRoom;
const seven: PublicGameRoom = {
  ...beforeThrow,
  roll: { die1: 3, die2: 4 },
  discards: { Rae: 4 },
  robberMove: { player: 'Rae', reason: 'seven' },
};

function Snapshot({ room, seat }: { room: PublicGameRoom; seat: string }) {
  const { setGameRoom, setCurrentPlayer } = useGameActions();
  useLayoutEffect(() => {
    setGameRoom(room);
    setCurrentPlayer(room.players.find((player) => player.name === seat) ?? null);
  }, [room, seat, setGameRoom, setCurrentPlayer]);
  return <Game />;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show(room: PublicGameRoom, seat = roller.name) {
  act(() => root.render(
    <GameRoomProvider><SocketProvider><Snapshot room={room} seat={seat} /></SocketProvider></GameRoomProvider>,
  ));
}

async function engineCallbacks() {
  await act(async () => { await vi.waitFor(() => expect(createDiceEngine).toHaveBeenCalled()); });
  return createDiceEngine.mock.lastCall![2];
}

const discard = () => document.querySelector('[role="dialog"][aria-label="Discard cards"]:not([inert] *)');

it.each([true, false])('holds the discard dialog until the seven lands (intermediate update: %s)', async (intermediate) => {
  show(beforeThrow);
  const { onCommit, onSettled } = await engineCallbacks();
  const [id] = engine.offer.mock.lastCall!;

  act(() => onCommit(id));
  if (intermediate) show({ ...beforeThrow, roll: { die1: 3, die2: null } });
  show(seven);
  expect(host.querySelector('button[aria-label="Die showing 4"]')).toBeNull();
  expect(Boolean(discard()), 'discard dialog opened while the dice were still in flight').toBe(false);

  act(() => onSettled(id));
  expect(discard()?.textContent).toContain('discard 4 of them');
});

it('holds the discard and robber notices for a seat watching the throw', async () => {
  show(beforeThrow, observer.name);
  const { onSettled } = await engineCallbacks();
  show(seven, observer.name);
  const [id] = engine.throwIn.mock.lastCall!;
  expect(host.textContent).not.toContain('must discard cards');
  expect(host.textContent).not.toContain('must move the robber');

  act(() => onSettled(id));
  expect(host.textContent).toContain('Rae must discard cards');
  expect(host.textContent).toContain('Rae must move the robber');
});

it('keeps the phase and hand unchanged until a paying roll lands', async () => {
  show(beforeThrow);
  const { onCommit, onSettled } = await engineCallbacks();
  const [id] = engine.offer.mock.lastCall!;
  act(() => onCommit(id));
  show({
    ...beforeThrow,
    roll: { die1: 3, die2: 3 },
    turnState: { ...beforeThrow.turnState, phase: 'Build' },
    players: [{ ...roller, resources: { ...roller.resources, Wood: 9 }, resourceCount: 9 }, observer],
  });
  expect(host.textContent).not.toContain('End Build Phase');
  expect(host.querySelector('[data-resource-card="Wood"]')?.getAttribute('title')).toBe('Wood: 8');

  act(() => onSettled(id));
  expect(host.textContent).toContain('End Build Phase');
  expect(host.querySelector('[data-resource-card="Wood"]')?.getAttribute('title')).toBe('Wood: 9');
});

it('shows the discard immediately when joining after the roll', () => {
  show(seven);
  expect(discard()?.textContent).toContain('discard 4 of them');
});
