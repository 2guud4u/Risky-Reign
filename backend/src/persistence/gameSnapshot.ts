import { GameRoom, Player, WallGateState, restoreResolvedRound } from 'common';
import { DEV_PRESET } from '../devPreset';

/**
 * Serialize a `GameRoom` to its persistent snapshot and back. The snapshot is
 * the whole aggregate as JSON — we never query into it — minus the fields that
 * are runtime-only (socket ids, seat tokens, live `connected`, the in-memory
 * `spectators` list and `lastActivityAt`; the DB row carries its own
 * timestamps). Loading re-fills those fields so a resumed room is a valid
 * in-memory GameRoom with every seat offline until reclaimed.
 *
 * `state_version` tracks the snapshot *shape*: bump `SNAPSHOT_VERSION` and add
 * a `migrate` arm when a rules change alters what must be persisted.
 */

export const SNAPSHOT_VERSION = 9;

/** Persistent player: identity + game state + seat token (kept so a live
    socket's saved token still re-attaches after a server restart). Runtime
    seat/token fields that stay out: id, connected, and the masked counts. */
type SnapshotPlayer = Omit<Player, 'id' | 'connected' | 'resourceCount' | 'devCardCount'>;

/** The serializable slice of a GameRoom (everything except runtime fields). */
export interface GameSnapshot
  extends Omit<GameRoom, 'players' | 'spectators' | 'lastActivityAt' | 'id'> {
  players: SnapshotPlayer[];
}

/** Strip runtime-only fields so the room can be written to `state_json`. */
export function toSnapshot(room: GameRoom): GameSnapshot {
  const { id: _id, players, spectators: _s, lastActivityAt: _a, ...rest } = room;
  return {
    ...rest,
    players: players.map((p) => {
      const { id: _i, connected: _c, resourceCount: _r, devCardCount: _d, ...keep } = p;
      return keep;
    }),
  };
}

/**
 * Rebuild an in-memory `GameRoom` from a stored snapshot. Every seat starts
 * disconnected (fresh socket ids are issued on claim), and runtime fields are
 * reset.
 */
export function fromSnapshot(id: string, snap: GameSnapshot): GameRoom {
  return {
    ...snap,
    // Settings saved before they existed: none (an undefined cap would let
    // every setup placement be a city). The turn timer likewise defaults
    // off; a stale deadline must never carry over a resume.
    setupCities: snap.setupCities ?? 0,
    turnTimerMs: snap.turnTimerMs ?? 0,
    // Snapshots written before the lock existed are unlocked.
    rulesLocked: snap.rulesLocked ?? false,
    phaseTimerEndsAt: null,
    rematchReady: snap.rematchReady ?? [],
    // v1 → v2: cannons/walls/ships joined the rules; old rows get the
    // feature flags on and every new field defaulted.
    cannonsEnabled: snap.cannonsEnabled ?? true,
    wallsEnabled: snap.wallsEnabled ?? true,
    shipsEnabled: snap.shipsEnabled ?? true,
    // The soldier toggle arrived after v9, so rows written before it are
    // missing the field: a resumed game must not lose its troops.
    soldiersEnabled: snap.soldiersEnabled ?? true,
    wallGate: snap.wallGate ?? null,
    cannonShot: snap.cannonShot ?? null,
    phaseTimerRemainingMs: null,
    // Snapshots written before the no-disembark rule: no ship sailed yet.
    ...(snap.turnState ? { turnState: { ...snap.turnState, shipsMoved: snap.turnState.shipsMoved ?? [] } } : {}),
    // Snapshots written before room passwords existed are open rooms.
    passwordHash: snap.passwordHash ?? null,
    bonuses: {
      ...snap.bonuses,
      // Snapshots written before The Warmonger bonus still carry
      // battlesWon-driven hasConqueror; the new hasWarmonger is absent.
      // applyBonuses recomputes every bonus on the first broadcast, so
      // empty maps suffice.
      hasConqueror: snap.bonuses?.hasConqueror ?? {},
      hasWarmonger: snap.bonuses?.hasWarmonger ?? {},
      capturesCounted: snap.bonuses?.capturesCounted ?? {},
      battlesInitiated: snap.bonuses?.battlesInitiated ?? {},
      // Snapshots written before The Admiral lack these; applyBonuses
      // recomputes every bonus on the first broadcast, so empty maps suffice.
      fleetSize: snap.bonuses?.fleetSize ?? {},
      hasAdmiral: snap.bonuses?.hasAdmiral ?? {},
      wallRun: snap.bonuses?.wallRun ?? {},
      hasGreatWall: snap.bonuses?.hasGreatWall ?? {},
    },
    capturesCounted: snap.capturesCounted ?? {},
    battlesInitiated: snap.battlesInitiated ?? {},
    id,
    players: snap.players.map((p) => ({
      ...p,
      id: '',
      connected: false,
      // token survives in `p`: saved client tokens re-attach after restart.
    })),
    spectators: [],
    lastActivityAt: Date.now(),
    // Dev mode follows the running server's env flag, not the snapshot:
    // a room paused in dev and resumed in prod must not keep dev actions.
    devMode: DEV_PRESET,
  };
}

/**
 * Upgrade a stored snapshot from `fromVersion` to `SNAPSHOT_VERSION`.
 * v1 → v2 adds the pieces layer: roads gain `isWall`, the board gains
 * `ships`, soldiers gain `aboardShipId`, the turn gains `shipSteps`, and the
 * room gains the three feature flags + `wallGate`.
 * v2 → v3 reshapes undo entries (cannon shots became final; boarding, ship
 * moves and wall crossings record different fields), so a saved undo log is
 * dropped — it only ever covers the current phase. It also strips road ids
 * that the old road builder pushed into `vertex.roadIds`, which holds the
 * board's edge ids.
 * v3 → v4 records the last resolved battle round from its retained dice.
 * v4 → v5 removes the battle repositioning phase: an in-flight
 * 'repositioning' battle becomes 'finished' and its reposition bookkeeping
 * is dropped — soldiers stay wherever they already are.
 * v5 → v6 records the ship conversion's paid price and phase on its undo
 * entry, so a conversion saved in the old Build phase can still be undone
 * after upgrading — refunding exactly what was paid back then.
 * v6 → v7 drops the saved Action-phase undo log: captures are no longer
 * reversible, and a battle that already closed left no undo boundary.
 * v7 → v8 renames the Conqueror counter (battles won → enemy captures) and
 * adds The Warmonger (battles initiated): settlements gain `originalOwner`,
 * and the room's counters are re-keyed. Old snapshots keep their board; the
 * counters start empty and rebuild from the board on the first broadcast.
 */
export function migrate(snapshot: unknown, fromVersion: number): GameSnapshot {
  if (fromVersion === SNAPSHOT_VERSION) return snapshot as GameSnapshot;
  const snap = snapshot as GameSnapshot;
  if (fromVersion <= 1) {
    for (const road of Object.values(snap.board?.roads ?? {})) {
      road.isWall ??= false;
    }
    if (snap.board) snap.board.ships ??= {};
    for (const soldier of Object.values(snap.board?.soldiers ?? {})) {
      soldier.aboardShipId ??= null;
    }
    if (snap.turnState) snap.turnState.shipSteps ??= {};
    if (snap.turnState) snap.turnState.shipsMoved ??= [];
    snap.cannonsEnabled ??= true;
    snap.wallsEnabled ??= true;
    snap.shipsEnabled ??= true;
    snap.wallGate ??= null;
    if (snap.wallGate) snap.wallGate.roll ??= null;
    snap.cannonShot ??= null;
  }
  if (fromVersion <= 2) {
    if (snap.turnState) snap.turnState.undoLog = [];
    const board = snap.board;
    if (board) {
      for (const vertex of Object.values(board.vertices)) {
        vertex.roadIds = vertex.roadIds.filter((id) => !!board.edges[id]);
      }
    }
  }
  if (fromVersion <= 3 && snap.battleState) restoreResolvedRound(snap.battleState);
  if (fromVersion <= 4 && snap.battleState) {
    const battle = snap.battleState as { phase?: string; injuredSettled?: unknown; repositionTurn?: unknown };
    if (battle.phase === 'repositioning') battle.phase = 'finished';
    delete battle.injuredSettled;
    delete battle.repositionTurn;
  }
  if (fromVersion <= 5) {
    // v5 conversions predate the paidPrice/phase undo fields: they ran in the
    // Build phase and cost 1 wheat + 1 ore (the pre-Action-phase recipe).
    // Fill only the conversion entries; unrelated entries keep their shape.
    for (const entry of snap.turnState?.undoLog ?? []) {
      if (entry.kind !== 'convertShipToSettlement') continue;
      entry.phase ??= 'Build';
      entry.paidPrice ??= { Wood: 0, Brick: 0, Sheep: 0, Wheat: 1, Ore: 1 };
    }
  }
  if (fromVersion <= 6 && snap.turnState?.phase === 'Action') {
    snap.turnState.undoLog = [];
  }
  if (fromVersion <= 7) {
    // v7 → v8: settlements gain `originalOwner` (the builder). Legacy
    // buildings have no record of who built them — treat the current owner
    // as the builder so a pre-existing building never counts as a capture.
    for (const settlement of Object.values(snap.board?.settlements ?? {})) {
      settlement.originalOwner ??= settlement.ownerId;
    }
    // The old battles-won counter is dropped; the room's capture and
    // initiation counters start empty and rebuild on the first broadcast.
    if (snap && typeof snap === 'object' && 'battlesWon' in snap) {
      delete (snap as Record<string, unknown>).battlesWon;
    }
  }
  if (fromVersion <= 8 && snap.wallGate) {
    // v8 → v9: wall gate gains `id` and per-soldier `guesses` array. Migrate
    // a non-null old gate with its single soldierId/guess into the new shape.
    type LegacyWallGate = WallGateState & { soldierId?: string; guess?: number | null };
    const legacyGate = snap.wallGate as LegacyWallGate;
    if (legacyGate.soldierId) {
      const { soldierId, guess, ...rest } = legacyGate;
      snap.wallGate = {
        ...rest,
        id: `legacy:${soldierId}:${legacyGate.edgeId}`,
        soldierIds: [soldierId],
        guesses: guess == null ? null : [guess],
      };
    }
  }
  return snap;
}

/**
 * Structural check that a parsed snapshot has the fields a GameRoom needs.
 * Not a full validator — it guards against truncated/corrupt JSON at load so
 * the caller fails loudly instead of producing a half-room. Round-tripping
 * (toSnapshot → fromSnapshot) is exercised in tests.
 */
export function isSnapshot(value: unknown): value is GameSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.players) &&
    typeof v.turnState === 'object' &&
    v.turnState !== null &&
    typeof v.gameStatus === 'string' &&
    typeof v.pointsToWin === 'number'
  );
}

/** Serialize a room for storage. */
export function serialize(room: GameRoom): string {
  return JSON.stringify(toSnapshot(room));
}

/** Parse + migrate + hydrate a stored snapshot into a live room. */
export function deserialize(id: string, stateJson: string, stateVersion: number): GameRoom {
  const parsed = JSON.parse(stateJson) as unknown;
  const migrated = migrate(parsed, stateVersion);
  if (!isSnapshot(migrated)) throw new Error(`Corrupt snapshot for game ${id}`);
  return fromSnapshot(id, migrated);
}
