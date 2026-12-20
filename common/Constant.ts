/**
 * Shared constants for the clean v2 layer.
 */
import { Price, ResourceKey } from './types/Logic';
import { Resource, Terrain, LandTerrain } from './types/Hex';

/** Hex render size (px) used during active play (matches legacy common). */
export const GAME_HEX_SIZE = 100;

/** Hex render size (px) used on the lobby / waiting screen (matches legacy). */
export const LOBBY_HEX_SIZE = 50;

/** Radius of the standard Catan board (19 hexes, 54 vertices, 72 edges). */
export const BOARD_RADIUS = 2;

/** The five resource types, in canonical display order. */
export const RESOURCES = ['Wood', 'Brick', 'Sheep', 'Wheat', 'Ore'] as const;

/** Maximum number of players in a room. */
export const MAX_PLAYERS = 10;
/** Minimum number of players required to start a game. */
export const MIN_PLAYERS = 2;

/** Default victory threshold (standard Catan: first to 10 VP wins). */
export const DEFAULT_POINTS_TO_WIN = 10;
/** Maximum victory threshold — beyond this a game is effectively unwinnable. */
export const MAX_POINTS_TO_WIN = 30;

/** Most setup placements a room may allow as cities instead of settlements. */
export const MAX_SETUP_CITIES = 2;

/**
 * Turn-timer bounds in seconds. The room stores ms (`turnTimerMs`); the
 * lobby UI picks whole seconds inside this range (0 = off).
 */
export const MIN_TURN_TIMER_S = 10;
export const MAX_TURN_TIMER_S = 3600;

/** Settlement build cost. */
export const SettlementPrice: Price = { Wood: 1, Brick: 1, Sheep: 1, Wheat: 1, Ore: 0 };
/** Road build cost. */
export const RoadPrice: Price = { Wood: 1, Brick: 1, Sheep: 0, Wheat: 0, Ore: 0 };
/** Soldier build cost. */
export const SoldierPrice: Price = { Wood: 0, Brick: 0, Sheep: 1, Wheat: 1, Ore: 0 };
/** City upgrade cost. */
export const CityPrice: Price = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 2, Ore: 3 };
/** Cost to buy a development card (standard Catan price). */
export const DevelopmentCardPrice: Price = { Wood: 0, Brick: 0, Sheep: 1, Wheat: 1, Ore: 1 };
/** Cannon upgrade cost (paid on top of the existing soldier). */
export const CannonUpgradePrice: Price = { Wood: 1, Brick: 0, Sheep: 0, Wheat: 0, Ore: 1 };
/** Wall upgrade cost (paid on top of the existing road). */
export const WallPrice: Price = { Wood: 0, Brick: 2, Sheep: 0, Wheat: 0, Ore: 0 };
/** Ship build cost. */
export const ShipPrice: Price = { Wood: 1, Brick: 0, Sheep: 1, Wheat: 0, Ore: 0 };
/** Ship-to-settlement conversion cost. */
export const ShipSettlePrice: Price = { Wood: 0, Brick: 1, Sheep: 0, Wheat: 1, Ore: 0 };
/** Cannon splash attack cost (per shot). */
export const SplashPrice: Price = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 1 };
/** Explosive wall shot cost (per shot) — the guaranteed breach. */
export const ExplosiveShotPrice: Price = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 1 };

/**
 * How long a pending wall-shot breach roll waits for the shooter's click
 * before the server rolls the die for them (mirrors the wall gate's 30s
 * input windows, shortened for a one-side prompt).
 */
export const WALL_SHOT_ROLL_MS = 10_000;
/** How long a resolved wall shot stays on the table so everyone reads
 *  BREACHED / HELD before the server clears it (the wall gate's reveal). */
export const WALL_SHOT_REVEAL_MS = 3_000;
/** How long a resolved wall gate lingers so every player sees the outcome. */
export const WALL_GATE_REVEAL_MS = 3_000;
/** Wall-gate roll needed for a cannon to breach a wall (4+ on a d6). */
export const CANNON_WALL_HIT = 4;
/** A ranged-shot margin of at least this many pips kills the victim outright. */
export const CANNON_KILL_MARGIN = 2;

/**
 * Healing cost (Rules.md "Soldier"): the player pays one card of either Wheat
 * or Sheep — their choice. Resources that can pay the heal.
 */
export const HealSoldierResources: readonly ResourceKey[] = ['Wheat', 'Sheep'];
/** How many of the chosen resource a heal costs. */
export const HealSoldierAmount = 1;
/** Build a Price paying `HealSoldierAmount` of the chosen heal resource. */
export function healPriceFor(payWith: ResourceKey): Price {
  const price: Price = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 };
  if (HealSoldierResources.includes(payWith)) price[payWith] = HealSoldierAmount;
  return price;
}

/**
 * Preset player colors: quick picks in the lobby and the default assigned on
 * join. Players may also pick any custom color (see `utils/color.ts`); every
 * preset is at least `MIN_COLOR_DISTANCE` from the others.
 */
export const PLAYER_COLORS: string[] = [
  '#e6194b',
  '#3cb44b',
  '#4363d8',
  '#f58231',
  '#911eb4',
  '#42d4f4',
  '#f032e6',
  '#bfef45',
  '#469990',
  '#800000',
];

/** Standard Catan token distribution (roll -> count). */
export const TOKENS: Record<number, number> = {
  2: 1,
  3: 2,
  4: 2,
  5: 2,
  6: 2,
  8: 2,
  9: 2,
  10: 2,
  11: 2,
  12: 1,
};

/** Standard terrain counts for a 19-hex board (Water excluded). */
export const TERRAIN_COUNTS: Record<LandTerrain, number> = {
  Wheat: 4,
  Sheep: 4,
  Ore: 3,
  Desert: 1,
  Brick: 3,
  Wood: 4,
};

/** Map from terrain to the resource it produces. */
export const TerrainResourceMap: Record<Terrain, Resource> = {
  Wheat: 'Wheat',
  Sheep: 'Sheep',
  Ore: 'Ore',
  Brick: 'Brick',
  Wood: 'Wood',
  Water: 'Nothing',
  Desert: 'Nothing',
  Nothing: 'Nothing',
};

/** Hex fill colors per terrain (used by the UI). */
export const terrainColors: Record<string, string> = {
  Wood: '#228B22',
  Sheep: '#7CFC00',
  Wheat: '#FFD700',
  Brick: '#CD853F',
  Ore: '#A9A9A9',
  Desert: '#F4A460',
  Water: '#00FFFF',
};

/** Minimum road count for the Longest Road bonus. */
export const LONGEST_ROAD_MIN = 5;
/** Minimum soldier count for the Largest Army bonus. */
export const LARGEST_ARMY_MIN = 3;
/** Minimum enemy settlements/cities captured for the Conqueror bonus. */
export const CONQUEROR_MIN = 2;
/** Minimum player-vs-player battles initiated for the Warmonger bonus. */
export const WARMONGER_MIN = 3;
/** Victory points The Warmonger awards. */
export const WARMONGER_VP = 1;
/** Minimum fleet size for The Admiral bonus. */
export const ADMIRAL_MIN = 3;
/** Victory points The Admiral awards (1 — less than the other bonuses). */
export const ADMIRAL_VP = 1;
/** Minimum connected wall run for The Great Wall bonus. */
export const GREAT_WALL_MIN = 3;
/** Victory points The Great Wall awards. */
export const GREAT_WALL_VP = 1;
/** Cannon roll needed to breach a Great Wall holder's walls. */
export const GREAT_WALL_HIT = 5;
/** Victory points awarded by each bonus. */
export const BONUS_VP = 2;
/** Victory points needed to win the game (standard Catan: first to 10 VP on your turn). */
export const WIN_VP = 10;

/**
 * Official piece-pool limits per player: a maximum of 5 settlements, 4 cities
 * (a city is an upgraded settlement, so it also occupies a settlement slot)
 * and 15 roads.
 */
export const MAX_SETTLEMENTS = 5;
export const MAX_CITIES = 4;
export const MAX_ROADS = 15;

/** The bank holds this many cards of each resource (95 total, official). */
export const BANK_SUPPLY_PER_RESOURCE = 19;

/** Maximum soldiers that may fight on a side in a single battle round. */
export const MAX_PER_ROUND = 3;
/** Room codes are this many uppercase alphanumeric characters. 6 of the 32-char
    alphabet below is ~1e9 combos — easy to type, still unguessable. */
export const ROOM_CODE_LENGTH = 6;
/** Allowed characters in a room code. */
export const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Player names are this many characters at most. */
export const PLAYER_NAME_MAX = 20;
/** One chat message is at most this many characters (server trims). */
export const CHAT_MESSAGE_MAX = 200;
/** The room keeps at most this many chat messages (oldest dropped). */
export const CHAT_LOG_MAX = 100;
/** A custom board may carry at most this many hexes (caps memory per room). */
export const MAX_BOARD_HEXES = 200;

/** A paused/finished game's DB row is kept this long, then swept. */
export const PERSISTED_GAME_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** A resume lobby stays open this long collecting seats before it auto-closes. */
export const RESUME_LOBBY_IDLE_MS = 60 * 60 * 1000; // 1 hour

/** Host/lobby passwords for persisted games are at most this many chars. */
export const PASSWORD_MAX = 64;
