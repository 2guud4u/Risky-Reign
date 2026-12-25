import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PublicGameRoom, PublicPlayer } from 'common';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoomProvider, useGameActions } from '../../contexts/GameContext';
import { SocketProvider } from '../../contexts/SocketContext';
import type { DiceEngineCallbacks } from '../../dice3d/diceEngine';
import Game from '../Game';
import { C } from '../../theme';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// Happy DOM rejects finished promises when Motion cancels native animations.
vi.hoisted(() => { Reflect.deleteProperty(Element.prototype, 'animate'); });

const { socket, engine, createDiceEngine } = vi.hoisted(() => {
  const engine = {
    offer: vi.fn<(id: string) => void>(), setValues: vi.fn(), withdraw: vi.fn(),
    throwIn: vi.fn<(id: string) => void>(), tap: vi.fn<(id: string) => void>(), destroy: vi.fn(),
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
  shipsEnabled: true,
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
const readout = () => document.querySelector('[role="img"][aria-label^="Last roll:"]');

it.each([true, false])('holds the discard dialog until the seven lands (intermediate update: %s)', async (intermediate) => {
  show(beforeThrow);
  const { onCommit, onSettled } = await engineCallbacks();
  const [id] = engine.offer.mock.lastCall!;

  act(() => onCommit(id));
  if (intermediate) show({ ...beforeThrow, roll: { die1: 3, die2: null } });
  show(seven);
  // The passive readout is absent while the throw is still in flight, even
  // with one die already known.
  expect(readout()).toBeNull();
  expect(Boolean(discard()), 'discard dialog opened while the dice were still in flight').toBe(false);

  act(() => onSettled(id));
  expect(discard()?.textContent).toContain('discard 4 of them');
  // Exactly one readout, with the real values and the wind allowance.
  const settled = host.querySelectorAll('[role="img"][aria-label^="Last roll:"]');
  expect(settled).toHaveLength(1);
  expect(settled[0].getAttribute('aria-label')).toBe('Last roll: 3 and 4. Wind: 4.');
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

it.each([[6, 8], [8, 6]])('reveals the tile highlight, phase and payout only after a %i lands', async (total, other) => {
  const withBoard: PublicGameRoom = {
    ...beforeThrow,
    board: {
      hexes: {
        six: { id: 'six', coord: { q: 0, r: 0, s: 0 }, terrain: 'Wood', rollNumber: 6, robber: false },
        eight: { id: 'eight', coord: { q: 1, r: -1, s: 0 }, terrain: 'Brick', rollNumber: 8, robber: false },
      },
      vertices: {}, edges: {}, settlements: {}, roads: {}, ships: {}, soldiers: {},
      metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
    },
  };
  const marker = (value: number) => host.querySelector(`[aria-label="${value}, 5 chances in 36"]`);
  const numeral = (value: number) => marker(value)?.querySelector('text')?.getAttribute('fill');
  show(withBoard);
  const svg = host.querySelector<SVGSVGElement>('[data-board-svg]')!;
  svg.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform() { return this; } }) as DOMPoint;
  const { onCommit, onSettled } = await engineCallbacks();
  const [id] = engine.offer.mock.lastCall!;
  act(() => onCommit(id));
  show({
    ...withBoard,
    roll: { die1: 3, die2: total - 3 },
    turnState: { ...withBoard.turnState, phase: 'Build' },
    players: [{ ...roller, resources: { ...roller.resources, Wood: 9 }, resourceCount: 9 }, observer],
  });
  expect(host.textContent).not.toContain('End Build Phase');
  expect(host.querySelector('[data-resource-card="Wood"]')?.getAttribute('title')).toBe('Wood: 8');
  expect(numeral(total)).toBe(C['board.rollHigh']);

  act(() => onSettled(id));
  expect(host.textContent).toContain('End Build Phase');
  expect(host.querySelector('[data-resource-card="Wood"]')?.getAttribute('title')).toBe('Wood: 9');
  expect(numeral(total)).toBe(C['board.select']);
  expect(numeral(other)).toBe(C['board.rollHigh']);
  expect(marker(total)?.querySelectorAll('circle')).toHaveLength(5);
});

it('does not show the winner until the finishing roll lands', async () => {
  show(beforeThrow);
  const { onCommit, onSettled } = await engineCallbacks();
  const [id] = engine.offer.mock.lastCall!;
  act(() => onCommit(id));
  show({
    ...beforeThrow,
    gameStatus: 'finished',
    winner: roller.name,
    rematchReady: [],
    roll: { die1: 3, die2: 3 },
  });
  expect(host.textContent).not.toContain('Rae wins!');
  act(() => onSettled(id));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Rae wins!');
});

it('shows the discard immediately when joining after the roll', () => {
  show(seven);
  expect(discard()?.textContent).toContain('discard 4 of them');
});

it('shows the readout once, with no focusable control inside it, after settlement', async () => {
  show(beforeThrow);
  const { onCommit, onSettled } = await engineCallbacks();
  const [id] = engine.offer.mock.lastCall!;
  act(() => onCommit(id));
  show(seven);
  expect(readout()).toBeNull();

  act(() => onSettled(id));
  const settled = host.querySelectorAll('[role="img"][aria-label^="Last roll:"]');
  expect(settled).toHaveLength(1);
  // A passive instrument: nothing inside it can be focused or clicked.
  expect(settled[0].querySelector('button, [tabindex], a, input')).toBeNull();
});

it('keeps the readout on a completed reload (no throw in flight)', () => {
  show(seven);
  const settled = host.querySelectorAll('[role="img"][aria-label^="Last roll:"]');
  expect(settled).toHaveLength(1);
  expect(settled[0].getAttribute('aria-label')).toBe('Last roll: 3 and 4. Wind: 4.');
});

it('shows the readout to a seat watching someone else roll', async () => {
  show(beforeThrow, observer.name);
  const { onSettled } = await engineCallbacks();
  show(seven, observer.name);
  const [id] = engine.throwIn.mock.lastCall!;
  expect(readout()).toBeNull();

  act(() => onSettled(id));
  expect(host.querySelectorAll('[role="img"][aria-label^="Last roll:"]')).toHaveLength(1);
});

it('renders nothing on the next unrolled turn', () => {
  const nextTurn: PublicGameRoom = {
    ...beforeThrow,
    roll: { die1: null, die2: null },
    turnState: { ...beforeThrow.turnState, player: observer.name, dicePlayerIndex: 1 },
  };
  show(nextTurn);
  expect(readout()).toBeNull();
});

it('drops the wind row when ships are disabled', () => {
  const noShips: PublicGameRoom = { ...seven, shipsEnabled: false };
  show(noShips);
  const settled = host.querySelectorAll('[role="img"][aria-label^="Last roll:"]');
  expect(settled).toHaveLength(1);
  expect(settled[0].getAttribute('aria-label')).toBe('Last roll: 3 and 4.');
  expect(settled[0].textContent).not.toContain('wind');
});

it.each([
  { die1: 1, die2: 1, wind: 1 },
  { die1: 6, die2: 6, wind: 6 },
])('names the wind allowance for $die1 + $die2', ({ die1, die2, wind }) => {
  show({ ...seven, roll: { die1, die2 } });
  expect(readout()?.getAttribute('aria-label')).toBe(`Last roll: ${die1} and ${die2}. Wind: ${wind}.`);
});

// ---------------------------------------------------------------- wall breach reveal

import type { CannonDuelShot, CannonWallShot, SoldierObj } from 'common';
import { MotionGlobalConfig } from 'motion/react';
import { DICE_RESULT_LINGER_MS } from '../../constants';
import { WALL_VIEWS } from '../../utils/tintedArt';

/** Stub the art bake so the real structure layer paints wall images without
 *  happy-dom's canvas: every tinted sprite resolves to one fixed URL. */
vi.mock('../../utils/tintedArt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/tintedArt')>();
  return {
    ...actual,
    // One stub URL per source art so wall/road/cannon sprites stay distinct.
    useBakedArt: (art: { href: string }) => ({ url: `baked:${art.href}`, padX: 0, padY: 0 }),
  };
});

const wallPiece = (id: string, owner: string, vertexId: string, type: SoldierObj['type'] = 'infantry'): SoldierObj => ({
  id, owner, vertexId, injured: false, type, stationed: type === 'cannon', aboardShipId: null,
});

/** Rae's cannon beside Sol's wall: the breach threshold is 4. */
const breachRoom = {
  id: 'BREACH',
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: {
    player: roller.name, phase: 'Action', playerOrder: [roller.name, observer.name],
    soldiersActedThisTurn: [], soldiersCreatedThisTurn: [], soldiersHealedThisTurn: [],
  },
  roll: { die1: null, die2: null },
  discards: {},
  steal: null,
  battleState: null,
  cannonShot: null,
  wallGate: null,
  shipsEnabled: true,
  cannonsEnabled: true,
  wallsEnabled: true,
  soldiersEnabled: true,
  board: {
    hexes: {}, settlements: {}, ships: {},
    vertices: {
      a: { id: 'a', position: { x: 120, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
      b: { id: 'b', position: { x: 220, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
    },
    edges: { ab: { id: 'ab', vertexAId: 'a', vertexBId: 'b', hexIds: [], roadId: 'road' } },
    roads: { road: { id: 'road', edgeId: 'ab', builtAt: 0, ownerId: observer.name, isWall: true } },
    soldiers: {
      gun: wallPiece('gun', roller.name, 'a', 'cannon'),
      mate: wallPiece('mate', observer.name, 'b'),
    },
    metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
  },
} as unknown as PublicGameRoom;

const pendingShot = {
  ...breachRoom,
  cannonShot: {
    kind: 'wall', cannonId: 'gun', shooterName: roller.name, edgeId: 'ab',
    wallOwnerName: observer.name, roll: null, threshold: 4, breached: false,
  } satisfies CannonWallShot,
};

const breachedRoom = {
  ...pendingShot,
  cannonShot: { ...pendingShot.cannonShot!, roll: 4, breached: true },
  board: {
    ...pendingShot.board,
    roads: { road: { id: 'road', edgeId: 'ab', builtAt: 0, ownerId: observer.name, isWall: false } },
  },
} as unknown as PublicGameRoom;

const heldRoom = {
  ...pendingShot,
  cannonShot: { ...pendingShot.cannonShot!, roll: 3, breached: false },
};

/** The server's reveal window ended: the record is gone from the room. */
const clearedRoom: PublicGameRoom = { ...breachedRoom, cannonShot: null };

const wallImage = () =>
  host.querySelector('svg image[href^="baked:/art/pieces/wall"]');

/** One controllable WAAPI animation: finish() dispatches its finish event. */
class FakeAnimation extends EventTarget {
  constructor(public frames: Keyframe[], public options: KeyframeAnimationOptions) {
    super();
  }
  cancel(): void {}
  finish(): void {
    this.dispatchEvent(new Event('finish'));
  }
}

/** Collects the ball travels: circle elements animated with transform frames
 *  (the toggle track on a circle carries no transforms — that is not flight). */
let travels: FakeAnimation[];
let originalAnimate: typeof Element.prototype.animate | undefined;

beforeEach(() => {
  travels = [];
  originalAnimate = Element.prototype.animate;
  // Replay playback runs unless the user prefers reduced motion.
  vi.spyOn(window, 'matchMedia').mockReturnValue(
    Object.assign(new EventTarget(), { matches: false }) as MediaQueryList
  );
  // Exit animations (the breach bar leaving) must complete within the fake
  // clock: skipAnimations resolves them instantly.
  MotionGlobalConfig.skipAnimations = true;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  Element.prototype.animate = function (this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const a = new FakeAnimation(frames, options);
    const flying =
      this instanceof SVGCircleElement &&
      frames.length >= 5 &&
      frames.every((f) => typeof f.transform === 'string' && typeof f.offset === 'number');
    if (flying) travels.push(a);
    return a as unknown as Animation;
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalAnimate) Element.prototype.animate = originalAnimate;
  else Reflect.deleteProperty(Element.prototype, 'animate');
});

const breachDie = () => engine.offer.mock.lastCall![0] as string;

// ---------------------------------------------------------------- wall gate

const gateRoom = {
  id: 'GATE',
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: {
    player: roller.name, phase: 'Action', playerOrder: [roller.name, observer.name],
    soldiersActedThisTurn: [], soldiersCreatedThisTurn: [], soldiersHealedThisTurn: [],
  },
  roll: { die1: null, die2: null },
  discards: {},
  steal: null,
  battleState: null,
  cannonShot: null,
  wallGate: null,
  shipsEnabled: true,
  wallsEnabled: true,
  board: {
    hexes: {}, settlements: {}, ships: {},
    vertices: {
      a: { id: 'a', position: { x: 120, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
      b: { id: 'b', position: { x: 220, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
    },
    edges: { ab: { id: 'ab', vertexAId: 'a', vertexBId: 'b', hexIds: [], roadId: 'road' } },
    roads: { road: { id: 'road', edgeId: 'ab', builtAt: 0, ownerId: observer.name, isWall: true } },
    soldiers: {
      scout: wallPiece('scout', roller.name, 'a'),
      mate: wallPiece('mate', observer.name, 'b'),
    },
    metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
  },
} as unknown as PublicGameRoom;

const gateBoard = gateRoom.board!;

const guessingGate: PublicGameRoom = {
  ...gateRoom,
  wallGate: {
    id: 'test-gate', soldierIds: ['scout'], edgeId: 'ab', targetVertexId: 'b',
    crosserName: roller.name, wallOwnerName: observer.name, guesses: null, roll: null,
  },
};

const guessedGate: PublicGameRoom = { ...guessingGate, wallGate: { ...guessingGate.wallGate!, guesses: [4] } };

const crossedGate: PublicGameRoom = {
  ...guessedGate,
  wallGate: { ...guessedGate.wallGate!, roll: 4 },
  board: { ...gateBoard, soldiers: { ...gateBoard.soldiers, scout: wallPiece('scout', roller.name, 'b') } },
};

const rolledGate = (roll: number | null): PublicGameRoom => ({
  ...guessedGate,
  wallGate: { ...guessedGate.wallGate!, roll },
});


// ---------------------------------------------------------------- cannon duel

const duelRoom = {
  id: 'DUEL',
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: {
    player: roller.name, phase: 'Action', playerOrder: [roller.name, observer.name],
    soldiersActedThisTurn: [], soldiersCreatedThisTurn: [], soldiersHealedThisTurn: [],
  },
  roll: { die1: null, die2: null },
  discards: {},
  steal: null,
  battleState: null,
  cannonShot: null,
  wallGate: null,
  shipsEnabled: true,
  cannonsEnabled: true,
  wallsEnabled: true,
  soldiersEnabled: true,
  board: {
    hexes: {}, settlements: {}, ships: {},
    vertices: {
      c: { id: 'c', position: { x: 120, y: 120 }, hexIds: [], roadIds: [], settlementId: null, port: null },
      d: { id: 'd', position: { x: 160, y: 140 }, hexIds: [], roadIds: [], settlementId: null, port: null },
    },
    edges: {},
    roads: {},
    soldiers: {
      gun: wallPiece('gun', roller.name, 'c', 'cannon'),
      target: wallPiece('target', observer.name, 'd'),
    },
    metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
  },
} as unknown as PublicGameRoom;

const duelBoard = duelRoom.board!;

const duelShot: CannonDuelShot = {
  kind: 'duel',
  cannonId: 'gun',
  shooterName: roller.name,
  vertexId: 'c',
  targetVertexId: 'd',
  cannonRoll: null,
  victims: [{
    soldierId: 'target', ownerName: observer.name, type: 'infantry',
    atFire: { injured: false, stationed: false }, roll: null, outcome: null,
  }],
  chained: false,
};

const pendingDuel: PublicGameRoom = { ...duelRoom, cannonShot: duelShot };

// A kill by margin 2: cannon 5 vs victim 3, the victim removed from the board.
const resolvedDuel: PublicGameRoom = {
  ...pendingDuel,
  cannonShot: {
    ...duelShot,
    cannonRoll: 5,
    victims: [{ ...duelShot.victims[0], roll: 3, outcome: 'kill' }],
  },
  board: { ...duelBoard, soldiers: { gun: duelBoard.soldiers.gun } },
};

// ---------------------------------------------------------------- battle

const battleBoard = {
  hexes: {}, settlements: {}, ships: {},
  vertices: {
    a: { id: 'a', position: { x: 120, y: 120 }, hexIds: [], roadIds: [], settlementId: null, port: null },
    b: { id: 'b', position: { x: 220, y: 120 }, hexIds: [], roadIds: [], settlementId: null, port: null },
  },
  edges: {},
  roads: {},
  soldiers: {
    raider: wallPiece('raider', roller.name, 'a'),
    mate: wallPiece('mate', observer.name, 'b'),
  },
  metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
};

// The extra ids the two-id battle needs on its board.
const twoIdSoldiers = {
  ...battleBoard.soldiers,
  raider2: wallPiece('raider2', roller.name, 'a'),
  guard: wallPiece('guard', observer.name, 'b'),
};

const rollingBattle = {
  attacker: roller.name,
  defender: observer.name,
  vertexId: 'b',
  states: {
    [roller.name]: { soldiers: [{ soldier: { ...battleBoard.soldiers.raider, vertexId: 'b' }, rollNum: null, dead: false, injured: false }] },
    [observer.name]: { soldiers: [{ soldier: battleBoard.soldiers.mate, rollNum: null, dead: false, injured: false }] },
  },
  phase: 'rolling',
  round: 1,
};

const battleRoom = {
  id: 'FIGHT',
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: {
    player: roller.name, phase: 'Action', playerOrder: [roller.name, observer.name],
    soldiersActedThisTurn: ['raider'], soldiersCreatedThisTurn: [], soldiersHealedThisTurn: [],
  },
  roll: { die1: null, die2: null },
  discards: {},
  steal: null,
  cannonShot: null,
  wallGate: null,
  shipsEnabled: true,
  battleState: rollingBattle,
  board: battleBoard,
} as unknown as PublicGameRoom;

const resolvedBattle: PublicGameRoom = {
  ...battleRoom,
  battleState: {
    ...rollingBattle,
    phase: 'betweenRounds',
    resolvedRound: [{ attackerId: 'raider', defenderId: 'mate', outcome: 'killDefender' }],
    states: {
      [roller.name]: { soldiers: [{ ...rollingBattle.states[roller.name].soldiers[0], rollNum: 5 }] },
      [observer.name]: { soldiers: [{ ...rollingBattle.states[observer.name].soldiers[0], rollNum: 3, dead: true }] },
    },
  },
};

// The same round, resolved with both sides rolling into a second id.
const twoIdBattle = {
  ...battleRoom,
  board: {
    ...battleBoard,
    vertices: {
      ...battleBoard.vertices,
      c: { id: 'c', position: { x: 170, y: 180 }, hexIds: [], roadIds: [], settlementId: null, port: null },
    },
    soldiers: twoIdSoldiers,
  },
  battleState: {
    ...rollingBattle,
    states: {
      [roller.name]: {
        soldiers: [
          { soldier: { ...twoIdSoldiers.raider, vertexId: 'b' }, rollNum: null, dead: false, injured: false },
          { soldier: { ...twoIdSoldiers.raider2, vertexId: 'b' }, rollNum: null, dead: false, injured: false },
        ],
      },
      [observer.name]: {
        soldiers: [
          { soldier: twoIdSoldiers.mate, rollNum: 4, dead: false, injured: false },
          { soldier: twoIdSoldiers.guard, rollNum: 2, dead: false, injured: false },
        ],
      },
    },
  },
};

const resolvedTwoIdBattle: PublicGameRoom = {
  ...twoIdBattle,
  battleState: {
    ...twoIdBattle.battleState,
    phase: 'betweenRounds',
    resolvedRound: [
      { attackerId: 'raider', defenderId: 'guard', outcome: 'killDefender' },
      { attackerId: 'raider2', defenderId: 'mate', outcome: 'killDefender' },
    ],
    states: {
      [roller.name]: {
        soldiers: [
          { ...twoIdBattle.battleState.states[roller.name].soldiers[0], rollNum: 6 },
          { ...twoIdBattle.battleState.states[roller.name].soldiers[1], rollNum: 5 },
        ],
      },
      [observer.name]: {
        soldiers: [
          { ...twoIdBattle.battleState.states[observer.name].soldiers[0], rollNum: 4, dead: true },
          { ...twoIdBattle.battleState.states[observer.name].soldiers[1], rollNum: 2, dead: true },
        ],
      },
    },
  },
};

const robbedBattle = {
  attacker: roller.name,
  defender: 'Robber',
  vertexId: 'b',
  states: {
    [roller.name]: { soldiers: [{ soldier: battleBoard.soldiers.raider, rollNum: null, dead: false, injured: false }] },
    Robber: {
      soldiers: [{
        soldier: { id: 'robber', owner: 'Robber', injured: false, vertexId: 'b', type: 'infantry' as const, stationed: true, aboardShipId: null },
        rollNum: 2, dead: false, injured: false,
      }],
    },
  },
  phase: 'rolling',
  round: 1,
  robberFight: true,
};

const robberRoom: PublicGameRoom = {
  id: 'ROBBED',
  gameStatus: 'playing',
  players: [roller, observer],
  turnState: {
    player: roller.name, phase: 'Action', playerOrder: [roller.name, observer.name],
    soldiersActedThisTurn: ['raider'], soldiersCreatedThisTurn: [], soldiersHealedThisTurn: [],
  },
  roll: { die1: null, die2: null },
  discards: {},
  steal: null,
  cannonShot: null,
  wallGate: null,
  shipsEnabled: true,
  battleState: robbedBattle,
  board: battleBoard,
} as unknown as PublicGameRoom;

const finishedRobberFight = (roll: number, outcome: 'killDefender' | 'killAttacker'): PublicGameRoom => ({
  ...robberRoom,
  battleState: {
    ...robbedBattle,
    phase: 'finished',
    robberFight: true,
    resolvedRound: [{ attackerId: 'raider', defenderId: 'robber', outcome }],
    states: {
      [roller.name]: { soldiers: [{ ...robbedBattle.states[roller.name].soldiers[0], rollNum: roll }] },
      Robber: robbedBattle.states.Robber,
    },
  },
});

const gateBar = () => host.querySelector('[data-focus-bar][aria-label="Wall gate"]');

it('holds the wall through pickup, commit and flight; the ball removes it on impact', async () => {
  // Fire the pending shot: the breach die is offered, the wall still stands.
  show(pendingShot, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  expect(engine.offer).toHaveBeenCalledWith(id, expect.anything(), expect.anything(), expect.anything());
  expect(wallImage()).not.toBeNull();
  // Pickup only: nothing has been thrown yet.
  expect(travels).toHaveLength(0);

  act(() => onCommit(id));
  expect(socket.emit).not.toHaveBeenCalled();
  show(breachedRoom, roller.name);
  // The server already cleared the wall — the board must not move yet.
  expect(wallImage()).not.toBeNull();
  expect(host.textContent).not.toContain('BREACHED');
  expect(travels).toHaveLength(0);
  // No second roll action while the result is held.
  expect(engine.offer.mock.calls.filter(([oid]) => oid === id)).toHaveLength(1);

  act(() => onSettled(id));
  act(() => { vi.advanceTimersByTime(50); });
  // Exactly one ball flight; the wall still stands and no verdict shows.
  expect(travels).toHaveLength(1);
  expect(wallImage()).not.toBeNull();
  expect(host.textContent).not.toContain('BREACHED');

  // Impact fires the travel's finish handler, which releases the hold; the
  // record clears then, so the layer must not re-run (no second flight).
  act(() => {
    travels[0].finish();
  });
  expect(wallImage()).toBeNull();
  expect(travels).toHaveLength(1);
  // The server's 3000 ms reveal window ends: the record clears from the
  // room and the bar leaves with it.
  act(() => { vi.advanceTimersByTime(3000); });
  expect(host.textContent).toContain('BREACHED');

  show(clearedRoom, roller.name);
  await act(async () => {
    vi.advanceTimersByTime(DICE_RESULT_LINGER_MS + 100);
  });
  expect(host.textContent).not.toContain('BREACHED');
});

it('aims at the wall foot beside a city, not the edge midpoint', async () => {
  // A city at `b`: the painted wall stands 3/4 of the way from `a` toward
  // `b`, so the aim line and the reticle land on the wall, not the midpoint.
  const cityRoom: PublicGameRoom = {
    ...pendingShot,
    board: {
      ...pendingShot.board!,
      vertices: {
        ...pendingShot.board!.vertices,
        b: { ...pendingShot.board!.vertices.b, settlementId: 'city' },
      },
      settlements: {
        city: { id: 'city', vertexId: 'b', ownerId: observer.name, level: 'city', builtAt: 0 },
      },
    },
  } as unknown as PublicGameRoom;
  show(cityRoom, roller.name);
  const image = wallImage();
  expect(image).not.toBeNull();
  // Falling view (horizontal road): foot (230, 239) of a 452x357 source.
  const view = WALL_VIEWS.falling;
  const foot = {
    x: Number(image!.getAttribute('x')) + Number(image!.getAttribute('width')) * (view.footX / view.width),
    y: Number(image!.getAttribute('y')) + Number(image!.getAttribute('height')) * (view.footY / view.height),
  };
  expect(foot.x).toBeCloseTo(145, 6);
  expect(foot.y).toBeCloseTo(120, 6);
  // The breach aim line ends at the same point (not the midpoint's 170).
  const line = host.querySelector('svg line[stroke-dasharray="4 3"]');
  expect(line).not.toBeNull();
  expect(line!.getAttribute('x2')).toBe('145');
  expect(line!.getAttribute('y2')).toBe('120');
});

it('keeps the wall on a miss and never shows a breach', async () => {
  show(pendingShot, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  act(() => onCommit(id));
  show(heldRoom, roller.name);
  expect(wallImage()).not.toBeNull();
  act(() => onSettled(id));
  expect(travels).toHaveLength(1);
  act(() => travels[0].finish());
  expect(wallImage()).not.toBeNull();
  act(() => { vi.advanceTimersByTime(3000); });
  expect(host.textContent).toContain('HELD');
  expect(host.textContent).not.toContain('BREACHED');
});

it.each([observer.name, 'spectator'])('keeps a cleared breach through local impact for %s', async (seat) => {
  show(pendingShot, seat);
  const { onSettled } = await engineCallbacks();
  // The server publishes the rolled record, then its reveal window clears
  // it BEFORE the die settles: still no reveal, no withdrawal — the record
  // stays mounted through the flight and the verdict rides the retained
  // record.
  show(breachedRoom, seat);
  const [id] = engine.throwIn.mock.lastCall!;
  expect(wallImage()).not.toBeNull();
  expect(host.textContent).not.toContain('BREACHED');
  show(clearedRoom, seat);
  expect(wallImage()).not.toBeNull();
  expect(engine.withdraw).not.toHaveBeenCalledWith(id);
  act(() => onSettled(id));
  act(() => { vi.advanceTimersByTime(50); });
  expect(travels).toHaveLength(1);
  act(() => travels[0].finish());
  expect(wallImage()).toBeNull();
  // The verdict is readable after playback even though the room cleared
  // before the die landed.
  act(() => { vi.advanceTimersByTime(3000); });
  expect(host.textContent).toContain('BREACHED');
  await act(async () => { vi.advanceTimersByTime(DICE_RESULT_LINGER_MS + 100); });
  expect(host.textContent).not.toContain('BREACHED');
});

it('dismisses the lingering breach bar on a remote continue before its window ends', async () => {
  show(pendingShot, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  act(() => onCommit(id));
  show(breachedRoom, roller.name);
  act(() => onSettled(id));
  act(() => travels[0].finish());
  // The shooter dismisses the resolved record early (continueCannonShot):
  // the retained copy leaves with it, no second flight, no stale input.
  show(clearedRoom, roller.name);
  expect(host.textContent).not.toContain('BREACHED');
  expect(travels).toHaveLength(1);
});

it('releases a breach with no 3D roll under reduced motion', () => {
  vi.mocked(window.matchMedia).mockReturnValue(
    Object.assign(new EventTarget(), { matches: true }) as MediaQueryList
  );
  show(pendingShot);
  show(breachedRoom);
  expect(wallImage()).toBeNull();
  expect(travels).toHaveLength(0);
  expect(host.textContent).toContain('BREACHED');
});

it('finishes a breach when reduced motion is enabled mid-flight', async () => {
  const preference = Object.assign(new EventTarget(), { matches: false }) as MediaQueryList;
  vi.mocked(window.matchMedia).mockReturnValue(preference);
  show(pendingShot);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  act(() => onCommit(id));
  show(breachedRoom);
  act(() => onSettled(id));
  expect(wallImage()).not.toBeNull();
  const [flight] = travels;
  act(() => {
    Object.assign(preference, { matches: true });
    preference.dispatchEvent(new Event('change'));
  });
  expect(wallImage()).toBeNull();
  expect(host.textContent).toContain('BREACHED');
  act(() => flight.finish());
  expect(travels).toHaveLength(1);
});

it('goes straight to the wall replay if the dice engine fails to start', async () => {
  createDiceEngine.mockImplementationOnce(() => { throw new Error('No WebGL'); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  show(pendingShot);
  await engineCallbacks();
  show(breachedRoom);
  expect(engine.offer).not.toHaveBeenCalled();
  expect(travels).toHaveLength(1);
  expect(wallImage()).not.toBeNull();
  act(() => travels[0].finish());
  expect(wallImage()).toBeNull();
});

it('lands a missing settlement callback via the tray watchdog, but still waits for impact', async () => {
  show(pendingShot);
  const { onCommit } = await engineCallbacks();
  act(() => onCommit(breachDie()));
  show(breachedRoom);
  act(() => { vi.advanceTimersByTime(13_000); });
  expect(travels).toHaveLength(1);
  expect(wallImage()).not.toBeNull();
  act(() => travels[0].finish());
  expect(wallImage()).toBeNull();
});

it('ignores an old ball impact after replacing the room', async () => {
  show(pendingShot);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  act(() => onCommit(id));
  show(breachedRoom);
  act(() => onSettled(id));
  const [flight] = travels;
  expect(flight).toBeDefined();

  show({ ...breachRoom, id: 'NEXT' });
  act(() => flight.finish());
  expect(wallImage()).not.toBeNull();
  expect(host.textContent).not.toContain('BREACHED');
});

it('holds a gate guess through the roll and shows the verdict on landing', async () => {
  // Guessing: no die of its own is offered yet.
  show(guessingGate, observer.name);
  const { onCommit, onSettled } = await engineCallbacks();
  expect(gateBar()?.textContent).toContain('Waiting for Rae to guess');

  // Rae guesses 4: the wall owner is prompted to roll the gate die.
  show(guessedGate, observer.name);
  const id = engine.offer.mock.lastCall![0] as string;
  expect(engine.offer).toHaveBeenCalledWith(id, expect.anything(), expect.anything(), expect.anything());
  expect(host.textContent).toContain('Rae guessed 4 — roll the gate die.');

  // Commit + result published, die still in the air: no reveal.
  const soldiersAt = (x: number) => host.querySelectorAll(
    `svg g[transform^="translate(${x} 120) scale("] image[href="baked:/art/soldier.png"]`
  ).length;
  const originCount = soldiersAt(120);
  const targetCount = soldiersAt(220);
  expect(originCount).toBeGreaterThan(0);
  act(() => onCommit(id));
  show(crossedGate, observer.name);
  expect(soldiersAt(120)).toBe(originCount);
  expect(soldiersAt(220)).toBe(targetCount);
  expect(host.textContent).not.toContain('CROSSED');
  expect(host.textContent).not.toContain('HELD');
  show({ ...crossedGate, wallGate: null }, observer.name);
  expect(engine.withdraw).not.toHaveBeenCalledWith(id);

  // Landing reveals the roll even when the server already cleared it.
  act(() => onSettled(id));
  expect(soldiersAt(120)).toBe(originCount - 1);
  expect(soldiersAt(220)).toBe(targetCount + 1);
  expect(gateBar()?.textContent).toContain('CROSSED — the soldier slips through');

  // A miss shows the other verdict.
  await act(async () => { vi.advanceTimersByTime(DICE_RESULT_LINGER_MS + 100); });
  show(guessedGate, observer.name);
  const missId = engine.offer.mock.lastCall![0] as string;
  act(() => onCommit(missId));
  show(rolledGate(3), observer.name);
  act(() => onSettled(missId));
  expect(gateBar()?.textContent).toContain('HELD — the wall stands');
});

it('never starts a gate transaction for a roll that never began', async () => {
  // A late joiner's first frame already carries the resolved gate: nothing
  // to arm, no hold, no re-reveal.
  show(rolledGate(5), observer.name);
  await engineCallbacks();
  expect(gateBar()?.textContent).toContain('HELD — the wall stands');
  expect(engine.offer).toHaveBeenCalledTimes(0);

  // The server clears the gate after the linger window: the guess view
  // simply stops; the coordinator never fires.
  show(guessingGate, observer.name);
  await act(async () => { vi.advanceTimersByTime(DICE_RESULT_LINGER_MS + 100); });
  show({ ...gateRoom, wallGate: null }, observer.name);
  // The bar's exit animation resolves through a microtask chain; one async
  // act flushes it so the unmounted bar is gone from the DOM.
  await act(async () => {});
  expect(gateBar()).toBeNull();
});

it('holds a duel shot until its die lands and shows the kill only then', async () => {
  show(pendingDuel, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = engine.offer.mock.lastCall![0] as string;
  expect(engine.offer).toHaveBeenCalledWith(id, expect.anything(), expect.anything(), expect.anything());
  expect(host.textContent).toContain("Sol's soldier");
  expect(host.textContent).not.toContain('Destroyed');

  // Commit and the resolved room arrive while the die is in the air.
  act(() => onCommit(id));
  show(resolvedDuel, roller.name);
  expect(host.textContent).not.toContain('Destroyed');

  const [victimDie] = engine.throwIn.mock.lastCall!;
  expect(host.textContent).not.toContain('Roll all my dice');
  act(() => onSettled(id));
  expect(travels).toHaveLength(0);
  act(() => onSettled(victimDie));
  expect(travels).toHaveLength(1);
  expect(host.textContent).not.toContain('Destroyed');
  act(() => { vi.advanceTimersByTime(3000); });
  expect(host.textContent).toContain('Destroyed');
});

it('keeps owed Chain dice usable after a partial roll, then replays a remote dismissal', async () => {
  const friendly = { ...duelShot.victims[0], soldierId: 'friendly', ownerName: roller.name };
  const chain = { ...duelShot, chained: true, victims: [...duelShot.victims, friendly] };
  const room = { ...pendingDuel, cannonShot: chain };
  show(room);
  const { onCommit, onSettled } = await engineCallbacks();
  const [gun] = engine.offer.mock.calls[0];
  act(() => onCommit(gun));
  show({ ...room, cannonShot: { ...chain, cannonRoll: 5 } });
  expect(host.textContent).not.toContain('Destroyed');
  act(() => onSettled(gun));

  engine.tap.mockImplementationOnce(onCommit);
  const rollAll = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Roll all my dice');
  act(() => rollAll!.click());
  expect(engine.tap).toHaveBeenCalledTimes(1);
  const [ally] = engine.tap.mock.lastCall!;
  expect(ally).not.toBe(gun);

  const settledShot: CannonDuelShot = {
    ...chain,
    cannonRoll: 5,
    victims: [{ ...chain.victims[0], roll: 3, outcome: 'kill' }, { ...friendly, roll: 6, outcome: 'miss' }],
  };
  show({ ...room, cannonShot: settledShot });
  const [remote] = engine.throwIn.mock.lastCall!;
  show({ ...room, cannonShot: null });
  act(() => onSettled(ally));
  expect(travels).toHaveLength(0);
  act(() => onSettled(remote));
  expect(travels).toHaveLength(1);
  expect(host.textContent).not.toContain('Continue');
  await act(async () => { vi.advanceTimersByTime(3000); });
  expect(host.querySelector('[aria-label="Chain shot"]:not([inert] *)')).toBeNull();
});

it('holds melee casualties until both sides’ dice land', async () => {
  show(battleRoom, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  expect(engine.offer).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain('Sol');

  act(() => onCommit(id));
  show(resolvedBattle, roller.name);
  expect(host.textContent).not.toContain('killed');

  const [defenderDie] = engine.throwIn.mock.lastCall!;
  act(() => onSettled(id));
  expect(host.textContent).not.toContain('killed');
  act(() => onSettled(defenderDie));
  expect(host.textContent).toContain('killed');
});

it.each([false, true])('holds a two-id battle until both dice land (reverse=%s)', async (reverse) => {
  show(twoIdBattle as PublicGameRoom, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const offered = engine.offer.mock.calls.map(([oid]) => oid as string);
  expect(offered).toHaveLength(2);

  const [first, second] = reverse ? offered.reverse() : offered;
  act(() => { onCommit(first); onCommit(second); });
  show(resolvedTwoIdBattle, roller.name);
  act(() => onSettled('unrelated'));
  expect(host.textContent).not.toContain('killed');
  act(() => onSettled(first));
  expect(host.textContent).not.toContain('killed');
  expect(host.textContent).not.toContain('Fight round 2');
  act(() => onSettled(second));
  expect(host.textContent).toContain('killed');
});

it('keeps an injured defender’s round until landing, then shows the new round instead of a stale decision', async () => {
  const defender = {
    ...rollingBattle.states[observer.name].soldiers[0],
    injured: true,
    soldier: { ...battleBoard.soldiers.mate, injured: true },
    rollNum: 4,
  };
  const injured: NonNullable<PublicGameRoom['battleState']> = {
    ...rollingBattle,
    phase: 'rolling',
    injuredFight: true,
    states: { ...rollingBattle.states, [observer.name]: { soldiers: [defender] } },
  };
  const room = { ...battleRoom, battleState: injured };
  show(room);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  act(() => onCommit(id));
  show({
    ...room,
    battleState: {
      ...injured,
      phase: 'betweenRounds',
      resolvedRound: [{ attackerId: 'raider', defenderId: 'mate', outcome: 'escape' }],
      states: {
        ...injured.states,
        [roller.name]: { soldiers: [{ ...injured.states[roller.name].soldiers[0], rollNum: 2 }] },
      },
    },
  });
  show({ ...room, battleState: { ...injured, round: 2 } });
  expect(host.textContent).toContain('Round 1');
  expect(host.textContent).not.toContain('Flee (loss)');
  act(() => onSettled(id));
  expect(host.textContent).toContain('Round 2');
  expect(host.textContent).not.toContain('Flee (loss)');
});

it('holds a robber fight and shows exactly one verdict after landing', async () => {
  show(robberRoom, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  expect(engine.offer).toHaveBeenCalledTimes(1);

  act(() => onCommit(id));
  const result = finishedRobberFight(5, 'killDefender');
  show(result, roller.name);
  act(() => { vi.advanceTimersByTime(1100); });
  expect(host.textContent).not.toContain('took the robber bag');

  act(() => onSettled(id));
  expect(host.textContent).toContain("rolled 5 vs the robber's 2");
  show({ ...result }, roller.name);
  expect((host.textContent.match(/took the robber bag/g) ?? [])).toHaveLength(1);
});

it('shows the loss variant when the robber wins the fight', async () => {
  show(robberRoom, roller.name);
  const { onCommit, onSettled } = await engineCallbacks();
  const id = breachDie();
  act(() => onCommit(id));
  show(finishedRobberFight(2, 'killAttacker'), roller.name);
  act(() => onSettled(id));
  expect(host.textContent).toContain('the soldier was killed');
  expect(host.textContent).not.toContain('took the robber bag');
});
