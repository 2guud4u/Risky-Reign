import {
  Board,
  GameRoom,
  Price,
  ResourceCount,
  RESOURCES,
  CHAT_LOG_MAX,
  GAME_HEX_SIZE,
  BANK_SUPPLY_PER_RESOURCE,
  DEFAULT_POINTS_TO_WIN,
  generateStandardBoard,
  generateDevelopmentCardDeck,
  TURN_MODE_PRESETS,
  shuffle,
} from 'common';
import { DEV_PRESET } from './devPreset';

/**
 * Post a completed trade to the room chat log so every player sees who gave
 * what to whom (`to` null = the bank). Callers broadcast afterwards.
 */
export function announceTrade(room: GameRoom, from: string, to: string | null, gave: Price, got: Price): void {
  const cards = (p: Price) =>
    RESOURCES.filter((r) => p[r] > 0).map((r) => `${p[r]} ${r}`).join(', ') || 'nothing';
  room.chatLog.push({
    from: '',
    text: `${from} gave ${cards(gave)} to ${to ?? 'the bank'} for ${cards(got)}`,
    at: Date.now(),
    trade: { from, to, gave: { ...gave }, got: { ...got } },
  });
  if (room.chatLog.length > CHAT_LOG_MAX) room.chatLog.splice(0, room.chatLog.length - CHAT_LOG_MAX);
}

/** Empty bonuses map for a fresh room (recomputed on every broadcast). */
export function emptyBonuses() {
  return {
    longestRoad: {},
    largestArmy: {},
    hasLongestRoad: {},
    hasLargestArmy: {},
    capturesCounted: {},
    hasConqueror: {},
    battlesInitiated: {},
    hasWarmonger: {},
    fleetSize: {},
    hasAdmiral: {},
    wallRun: {},
    hasGreatWall: {},
    settlementVp: {},
  };
}

/** A fresh bank supply: 19 of each resource (the official 95-card bank). */
export function freshBankSupply(): ResourceCount {
  return {
    Wood: BANK_SUPPLY_PER_RESOURCE,
    Brick: BANK_SUPPLY_PER_RESOURCE,
    Sheep: BANK_SUPPLY_PER_RESOURCE,
    Wheat: BANK_SUPPLY_PER_RESOURCE,
    Ore: BANK_SUPPLY_PER_RESOURCE,
  };
}

/** Per-player starting resources: 20 each in dev, 0 in production. Override
    with `STARTING_RESOURCES`. */
const envStart = Number(process.env.STARTING_RESOURCES);
export const STARTING_RESOURCES = Number.isFinite(envStart)
  ? Math.max(0, Math.trunc(envStart))
  : process.env.NODE_ENV === 'production'
    ? 0
    : 20;

/** A resource count with every resource set to `value` (0 for a fresh bag, `STARTING_RESOURCES` for a fresh hand). */
export function freshResourceCount(value: number): ResourceCount {
  return {
    Wood: value,
    Brick: value,
    Sheep: value,
    Wheat: value,
    Ore: value,
  };
}

/** In-memory store of active game rooms. Private: every mutation and lookup
 * goes through the accessors below — the room aggregate owns this map so
 * lifecycle invariants can't be bypassed by poking it directly. */
const gameRooms = new Map<string, GameRoom>();

/** Look up a live room by id. */
export function getRoom(roomId: string): GameRoom | undefined {
  return gameRooms.get(roomId);
}

/** Iterate all live rooms (sweeps, Quick Play candidate scan). */
export function roomEntries(): IterableIterator<[string, GameRoom]> {
  return gameRooms.entries();
}

/** Register a room (creation, hydration from a persisted snapshot). */
export function putRoom(roomId: string, room: GameRoom): void {
  gameRooms.set(roomId, room);
}

/** Evict a room (idle sweep, pause-to-disk, expiry). */
export function removeRoom(roomId: string): void {
  gameRooms.delete(roomId);
}

/** Live room count (Quick Play / MAX_ROOMS checks). */
export function roomCount(): number {
  return gameRooms.size;
}

/** Live rooms' values (Quick Play candidate scan). */
export function rooms(): IterableIterator<GameRoom> {
  return gameRooms.values();
}

/** Whether a room id is live in memory. */
export function hasRoom(roomId: string): boolean {
  return gameRooms.has(roomId);
}

/** Build a fresh standard board (projection size shared with the UI). */
export function createBoard(): Board {
  return generateStandardBoard(GAME_HEX_SIZE);
}

type MatchState = Pick<
  GameRoom,
  | 'board'
  | 'turnState'
  | 'winner'
  | 'rematchReady'
  | 'tradeOffers'
  | 'battleState'
  | 'devCardDeck'
  | 'roll'
  | 'robberMove'
  | 'robberDefeatedBy'
  | 'steal'
  | 'devCardChoice'
  | 'discards'
  | 'wallGate'
  | 'cannonShot'
  | 'robberBag'
  | 'bankSupply'
  | 'bonuses'
  | 'capturesCounted'
  | 'battlesInitiated'
  | 'phaseTimerEndsAt'
  | 'phaseTimerRemainingMs'
>;

function freshMatchState(playerOrder: string[]): MatchState {
  return {
    board: createBoard(),
    turnState: {
      phase: 'SetUp',
      player: playerOrder[0] ?? 'X',
      playerOrder,
      offset: 0,
      dicePlayerIndex: 0,
      placedSettlement: false,
      placedRoad: false,
      soldiersActedThisTurn: [],
      soldiersCreatedThisTurn: [],
      soldiersHealedThisTurn: [],
      robberFoughtThisPhase: [],
      shipSteps: {},
      shipsMoved: [],
      undoLog: [],
    },
    winner: null,
    rematchReady: [],
    tradeOffers: [],
    battleState: null,
    devCardDeck: generateDevelopmentCardDeck(),
    roll: { die1: null, die2: null },
    robberMove: null,
    robberDefeatedBy: null,
    steal: null,
    devCardChoice: null,
    discards: {},
    wallGate: null,
    cannonShot: null,
    robberBag: freshResourceCount(0),
    bankSupply: freshBankSupply(),
    bonuses: emptyBonuses(),
    capturesCounted: {},
    battlesInitiated: {},
    phaseTimerEndsAt: null,
    phaseTimerRemainingMs: null,
  };
}

/** Create (and register) a new game room for the first player. */
export function createGameRoom(roomId: string, firstPlayerName: string): GameRoom {
  const room: GameRoom = {
    ...freshMatchState([firstPlayerName]),
    id: roomId,
    players: [],
    gameStatus: 'waiting',
    pausedAt: null,
    pointsToWin: DEFAULT_POINTS_TO_WIN,
    // Optional pieces: on in dev (the dev preset stages them for testing),
    // off in production — a normal game starts without them unless the host
    // opts in from the waiting lobby.
    cannonsEnabled: DEV_PRESET,
    wallsEnabled: DEV_PRESET,
    shipsEnabled: DEV_PRESET,
    // Soldiers are not optional — a game without them is a game where nobody
    // can move, fight or hold anything. Off only by the host's choice.
    soldiersEnabled: true,
    turnMode: TURN_MODE_PRESETS.expanded,
    setupCities: 0,
    turnTimerMs: 0,
    rulesLocked: false,
    chatLog: [],
    lastActivityAt: Date.now(),
    spectators: [],
    passwordHash: null,
    devMode: DEV_PRESET,
  };
  putRoom(roomId, room);
  return room;
}

/**
 * Reset a room to a fresh game state (same shape as a newly created room),
 * keeping the existing players and their identity (id/name/color). Used by
 * "Play Again" after a game ends. Resets the board, turn machine, all
 * per-player resources/VP/cards, the dev-card deck, and every pending
 * game state so a new game starts clean.
 */
export function resetRoom(room: GameRoom): void {
  // Keep the room and its settings; only the match and its hands start over.
  const playerOrder = shuffle(room.players.map((p) => p.name));
  Object.assign(room, freshMatchState(playerOrder));
  room.lastActivityAt = Date.now();
  for (const p of room.players) {
    p.resources = freshResourceCount(STARTING_RESOURCES);
    p.victoryPoints = 0;
    p.eliminated = false;
    p.developmentCards = [];
    p.freeRoadsLeft = 0;
    p.devCardsBoughtThisTurn = 0;
  }
}

