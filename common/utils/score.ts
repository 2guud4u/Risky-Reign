import { Board } from '../types/Board';
import { GameRoom } from '../types/Room';
import { LONGEST_ROAD_MIN, LARGEST_ARMY_MIN, CONQUEROR_MIN, WARMONGER_MIN, WARMONGER_VP, ADMIRAL_MIN, ADMIRAL_VP, GREAT_WALL_MIN, GREAT_WALL_VP, BONUS_VP } from '../Constant';

/**
 * Count the enemy settlements/cities a player has captured (their Conqueror
 * progress). A settlement counts when its current owner captured it from its
 * original builder — `originalOwner` is set at creation and never updated by
 * captures. Legacy settlements without `originalOwner` fall back to their
 * current owner, so a pre-existing building never counts as a capture.
 */
export function countEnemyCaptures(board: Board, playerName: string): number {
  return Object.values(board.settlements).filter(
    (s) => s.ownerId === playerName && !!s.originalOwner && s.originalOwner !== playerName
  ).length;
}

/**
 * Room scoring bonuses: Longest Road, Largest Army (standard Catan rules),
 * Conqueror, The Warmonger, The Great Wall and The Admiral.
 *  - Longest Road: a single continuous chain of at least 5 roads earns 2 VP.
 *  - Largest Army: having at least 3 soldiers earns 2 VP (soldier count is
 *    simply how many soldiers a player has on the board).
 *  - Conqueror: capturing at least 2 enemy settlements/cities earns 2 VP
 *    (a building counts while its current owner captured it from its
 *    original builder — see `countEnemyCaptures`).
 *  - The Warmonger: initiating at least 3 player-vs-player battles earns
 *    1 VP, and the holder wins the dice ties of battles they initiate.
 *  - The Great Wall: the longest contiguous wall run (at least 3 walls) earns
 *    1 VP, and the holder's walls break on 5+ instead of 4+.
 *  - The Admiral: owning the largest fleet (at least 3 ships; eliminated
 *    players' ships count for nobody) earns 1 VP, and each ship the holder
 *    owns gains one extra sail step per Action phase.
 *
 * diffs the freshly computed state against `room.bonuses` and adjusts each
 * player's `victoryPoints` by the delta only. It then runs the win check
 * (`checkWinCondition`): the first player at `WIN_VP` (10) points ends the
 * game.
 */

/** Total number of soldiers a player currently has on the board. */
export function countSoldiers(board: Board, playerName: string): number {
  return Object.values(board.soldiers).filter((s) => s.owner === playerName).length;
}

/**
 * Victory points from a player's settlements (1 VP each) and cities (2 VP each).
 */
export function countSettlementVp(board: Board, playerName: string): number {
  let vp = 0;
  for (const s of Object.values(board.settlements)) {
    if (s.ownerId === playerName) {
      vp += s.level === 'city' ? 2 : 1;
    }
  }
  return vp;
}

/**
 * Longest continuous road chain for a player: the maximum number of roads
 * connected end-to-end (a road's endpoints are its two vertices). Returns 0
 * when the player has no roads.
 */
export function longestRoadLength(board: Board, playerName: string): number {
  // Build the adjacency list: vertexId -> neighbor vertices, via this player's roads.
  const adjacency = new Map<string, Set<string>>();
  for (const edge of Object.values(board.edges)) {
    if (edge.roadId === null) continue;
    const road = board.roads[edge.roadId];
    if (!road || road.ownerId !== playerName) continue;
    if (!adjacency.has(edge.vertexAId)) adjacency.set(edge.vertexAId, new Set());
    if (!adjacency.has(edge.vertexBId)) adjacency.set(edge.vertexBId, new Set());
    adjacency.get(edge.vertexAId)!.add(edge.vertexBId);
    adjacency.get(edge.vertexBId)!.add(edge.vertexAId);
  }

  // A vertex is passable unless an opponent's settlement/city sits on it
  // (Rules.md: an enemy building breaks the road chain). The enemy vertex can
  // still END a path (count the road to it) but can't be traversed through.
  const passable = (vertexId: string): boolean => {
    const settlementId = board.vertices[vertexId]?.settlementId;
    if (!settlementId) return true;
    return board.settlements[settlementId]?.ownerId === playerName;
  };

  // Longest simple path (no vertex revisited), counted in roads. Per-path
  // visited set so branches/cycles don't prematurely block each other.
  let best = 0;
  const dfs = (vertex: string, depth: number, visited: Set<string>): void => {
    best = Math.max(best, depth);
    for (const next of adjacency.get(vertex) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      if (passable(next)) {
        dfs(next, depth + 1, visited);
      } else {
        // Enemy building: count the road to it, but the chain can't continue.
        best = Math.max(best, depth + 1);
      }
      visited.delete(next);
    }
  };
  for (const start of adjacency.keys()) {
    dfs(start, 0, new Set([start]));
  }
  return best;
}

/**
 * Longest contiguous wall run for a player: walls linked end-to-end through
 * vertices that are empty or hold that player's buildings — an enemy
 * settlement/city on the link vertex severs the run (same sever rule as
 * `longestRoadLength`, restricted to wall edges). Returns 0 with no walls.
 */
export function wallRunLength(board: Board, playerName: string): number {
  const adjacency = new Map<string, Set<string>>();
  for (const edge of Object.values(board.edges)) {
    if (edge.roadId === null) continue;
    const road = board.roads[edge.roadId];
    if (!road?.isWall || road.ownerId !== playerName) continue;
    if (!adjacency.has(edge.vertexAId)) adjacency.set(edge.vertexAId, new Set());
    if (!adjacency.has(edge.vertexBId)) adjacency.set(edge.vertexBId, new Set());
    adjacency.get(edge.vertexAId)!.add(edge.vertexBId);
    adjacency.get(edge.vertexBId)!.add(edge.vertexAId);
  }
  const passable = (vertexId: string): boolean => {
    const settlementId = board.vertices[vertexId]?.settlementId;
    if (!settlementId) return true;
    return board.settlements[settlementId]?.ownerId === playerName;
  };
  let best = 0;
  const dfs = (vertex: string, depth: number, visited: Set<string>): void => {
    best = Math.max(best, depth);
    for (const next of adjacency.get(vertex) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      if (passable(next)) {
        dfs(next, depth + 1, visited);
      } else {
        best = Math.max(best, depth + 1);
      }
      visited.delete(next);
    }
  };
  for (const start of adjacency.keys()) {
    dfs(start, 0, new Set([start]));
  }
  return best;
}

/**
 * Pick the single holder of a contested bonus (Longest Road / Largest Army).
 * Standard Catan: the current holder keeps it while they still qualify and
 * nobody strictly beats them — a tie never takes it away. A challenger must
 * strictly exceed everyone to claim it. If the holder drops out and the new
 * lead is tied, nobody holds it until someone breaks the tie.
 */
function pickBonusHolder(
  counts: Record<string, number>,
  names: string[],
  min: number,
  prevHas: Record<string, boolean> | undefined
): string | null {
  const max = names.length > 0 ? Math.max(...names.map((n) => counts[n])) : 0;
  if (max < min) return null;
  const holder = names.find((n) => prevHas?.[n]);
  if (holder && counts[holder] === max) return holder;
  const leaders = names.filter((n) => counts[n] === max);
  return leaders.length === 1 ? leaders[0] : null;
}

/**
 * Recompute the room's scoring bonuses from the board and apply them to each
 * player's victory points. Each bonus has at most one holder (see
 * `pickBonusHolder`): ties keep it with the current holder.
 */
export function applyBonuses(room: GameRoom): void {
  const names = room.players.map((p) => p.name);
  // Knock out every player left with no settlements/cities and no soldiers
  // (injured soldiers still count). Not during setup — nobody has pieces yet.
  // Computed FIRST: The Admiral's standings exclude eliminated players, and
  // undoing a capture still restores the victim on the next broadcast.
  const board = room.board;
  for (const p of room.players) {
    p.eliminated =
      !!board &&
      room.gameStatus !== 'waiting' &&
      room.turnState.phase !== 'SetUp' &&
      !Object.values(board.settlements).some((s) => s.ownerId === p.name) &&
      !Object.values(board.soldiers).some((s) => s.owner === p.name);
  }

  const road: Record<string, number> = {};
  const army: Record<string, number> = {};
  const fleet: Record<string, number> = {};
  const wallRun: Record<string, number> = {};
  const settlementVp: Record<string, number> = {};
  const captures: Record<string, number> = {};
  const initiated: Record<string, number> = {};
  const shipsOn = room.shipsEnabled !== false;
  const wallsOn = room.wallsEnabled !== false;
  for (const p of room.players) {
    const name = p.name;
    road[name] = board ? longestRoadLength(board, name) : 0;
    army[name] = board ? countSoldiers(board, name) : 0;
    fleet[name] =
      board && shipsOn && !p.eliminated
        ? Object.values(board.ships).filter((s) => s.ownerId === name).length
        : 0;
    wallRun[name] = board && wallsOn && !p.eliminated ? wallRunLength(board, name) : 0;
    settlementVp[name] = board ? countSettlementVp(board, name) : 0;
    captures[name] = board ? countEnemyCaptures(board, name) : 0;
    initiated[name] = room.battlesInitiated?.[name] ?? 0;
  }

  const prev = room.bonuses;
  const roadHolder = pickBonusHolder(road, names, LONGEST_ROAD_MIN, prev?.hasLongestRoad);
  const armyHolder = pickBonusHolder(army, names, LARGEST_ARMY_MIN, prev?.hasLargestArmy);
  const warHolder = pickBonusHolder(captures, names, CONQUEROR_MIN, prev?.hasConqueror);
  const warmongerHolder = pickBonusHolder(initiated, names, WARMONGER_MIN, prev?.hasWarmonger);
  const admiralHolder = pickBonusHolder(fleet, names, ADMIRAL_MIN, prev?.hasAdmiral);
  const wallHolder = pickBonusHolder(wallRun, names, GREAT_WALL_MIN, prev?.hasGreatWall);

  const hasLongestRoad: Record<string, boolean> = {};
  const hasLargestArmy: Record<string, boolean> = {};
  const hasConqueror: Record<string, boolean> = {};
  const hasWarmonger: Record<string, boolean> = {};
  const hasAdmiral: Record<string, boolean> = {};
  const hasGreatWall: Record<string, boolean> = {};
  for (const name of names) {
    hasLongestRoad[name] = name === roadHolder;
    hasLargestArmy[name] = name === armyHolder;
    hasConqueror[name] = name === warHolder;
    hasWarmonger[name] = name === warmongerHolder;
    hasAdmiral[name] = name === admiralHolder;
    hasGreatWall[name] = name === wallHolder;
  }

  for (const p of room.players) {
    const wasRoad = prev?.hasLongestRoad?.[p.name] ?? false;
    const wasArmy = prev?.hasLargestArmy?.[p.name] ?? false;
    const isRoad = hasLongestRoad[p.name] ?? false;
    const isArmy = hasLargestArmy[p.name] ?? false;
    const wasWar = prev?.hasConqueror?.[p.name] ?? false;
    const isWar = hasConqueror[p.name] ?? false;
    const wasWarmonger = prev?.hasWarmonger?.[p.name] ?? false;
    const isWarmonger = hasWarmonger[p.name] ?? false;
    const wasAdmiral = prev?.hasAdmiral?.[p.name] ?? false;
    const isAdmiral = hasAdmiral[p.name] ?? false;
    const wasWall = prev?.hasGreatWall?.[p.name] ?? false;
    const isWall = hasGreatWall[p.name] ?? false;
    const wasSettlement = prev?.settlementVp?.[p.name] ?? 0;
    const isSettlement = settlementVp[p.name] ?? 0;
    p.victoryPoints +=
      (isRoad ? BONUS_VP : 0) -
      (wasRoad ? BONUS_VP : 0) +
      (isArmy ? BONUS_VP : 0) -
      (wasArmy ? BONUS_VP : 0) +
      (isWar ? BONUS_VP : 0) -
      (wasWar ? BONUS_VP : 0) +
      (isWarmonger ? WARMONGER_VP : 0) -
      (wasWarmonger ? WARMONGER_VP : 0) +
      (isAdmiral ? ADMIRAL_VP : 0) -
      (wasAdmiral ? ADMIRAL_VP : 0) +
      (isWall ? GREAT_WALL_VP : 0) -
      (wasWall ? GREAT_WALL_VP : 0) +
      (isSettlement - wasSettlement);
  }

  room.bonuses = {
    longestRoad: road,
    largestArmy: army,
    hasLongestRoad,
    hasLargestArmy,
    capturesCounted: captures,
    hasConqueror,
    battlesInitiated: initiated,
    hasWarmonger,
    fleetSize: fleet,
    hasAdmiral,
    settlementVp,
    wallRun,
    hasGreatWall,
  };
  checkWinCondition(room);
}

/**
 * Win condition: the first player to reach the room's `pointsToWin`
 * threshold (default 10, the standard Catan value) wins, or the last player
 * standing once every other player is knocked out. Knocked-out players can't
 * win. The check prefers the acting player — a player wins on their own
 * turn — and falls back to the first player in turn order with enough
 * points (deterministic).
 * Idempotent: once `gameStatus` is 'finished' the room is never changed
 * again, so it is safe to run on every broadcast.
 */
export function checkWinCondition(room: GameRoom): void {
  if (room.gameStatus !== 'playing') return;
  const threshold = room.pointsToWin;
  const standing = room.players.filter((p) => !p.eliminated);
  const acting = standing.find((p) => p.name === room.turnState.player);
  const winner =
    (acting && acting.victoryPoints >= threshold ? acting : null) ??
    standing.find((p) => p.victoryPoints >= threshold) ??
    (room.players.length > 1 && standing.length === 1 ? standing[0] : null);
  if (winner) {
    room.gameStatus = 'finished';
    room.winner = winner.name;
  }
}
