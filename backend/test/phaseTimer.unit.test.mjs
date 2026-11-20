/**
 * Turn-timer unit tests (no sockets — a stub `io` records broadcasts).
 * Run with: node --test test/phaseTimer.unit.test.mjs (after `npm run build`).
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// DATA_DIR must be set before the db module opens a connection.
const dir = mkdtempSync(join(tmpdir(), 'catan-timer-'));
process.env.DATA_DIR = dir;

const store = await import('../dist/store.js');
const { closeDb } = await import('../dist/persistence/db.js');
const { publishRoomUpdate } = await import('../dist/roomUpdates.js');
const { advanceTurn } = await import('../dist/turn.js');

const io = { to: () => ({ emit: () => {} }) };

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const TIMER_MS = 150; // sub-second intervals so the test stays fast

function freshRoom(id) {
  const room = store.createGameRoom(id, 'alice');
  room.gameStatus = 'playing';
  room.players.push({
    id: '',
    name: 'alice',
    color: '#e11',
    token: 't',
    resources: { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
    victoryPoints: 0,
    eliminated: false,
    connected: false,
    developmentCards: [],
    freeRoadsLeft: 0,
    devCardsBoughtThisTurn: 0,
  });
  room.turnState.playerOrder = ['alice'];
  room.turnState.phase = 'Dice';
  room.turnTimerMs = TIMER_MS;
  return room;
}

test('expiry auto-advances Build → Action', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const room = freshRoom('T1');
  room.turnMode = { build: 'single', action: 'single', secondRoll: false };
  advanceTurn(room);
  assert.equal(room.turnState.phase, 'Build');
  publishRoomUpdate(io, room);

  t.mock.timers.tick(TIMER_MS);
  assert.equal(room.turnState.phase, 'Action');
});

test('battle suspends and resumes the clock', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const room = freshRoom('T2');
  room.turnMode = { build: 'single', action: 'single', secondRoll: false };
  room.turnState.phase = 'Build';
  advanceTurn(room);
  assert.equal(room.turnState.phase, 'Action');
  publishRoomUpdate(io, room);
  t.mock.timers.tick(50);

  room.battleState = { attacker: 'alice' };
  publishRoomUpdate(io, room);
  assert.equal(room.phaseTimerEndsAt, null);
  assert.equal(room.phaseTimerRemainingMs, 100);

  t.mock.timers.tick(300);
  assert.equal(room.turnState.phase, 'Action');
  assert.equal(room.phaseTimerEndsAt, null);

  room.battleState = null;
  publishRoomUpdate(io, room);
  assert.equal(room.phaseTimerEndsAt, Date.now() + 100);
  assert.equal(room.phaseTimerRemainingMs, null);

  t.mock.timers.tick(100);
  assert.equal(room.turnState.phase, 'Dice');
});

test('timer off = never armed; non-timed phases clear state', () => {
  const room = freshRoom('T3');
  room.turnTimerMs = 0;
  room.turnState.phase = 'Action';
  publishRoomUpdate(io, room);
  assert.equal(room.phaseTimerEndsAt, null);
  assert.equal(room.phaseTimerRemainingMs, null);

  // Timer on but Dice phase: disarmed.
  room.turnTimerMs = TIMER_MS;
  room.turnState.phase = 'Dice';
  room.phaseTimerEndsAt = Date.now() + TIMER_MS;
  publishRoomUpdate(io, room);
  assert.equal(room.phaseTimerEndsAt, null);
  assert.equal(room.phaseTimerRemainingMs, null);
});

test('a room update still reaches both viewers without storage', (t) => {
  const room = freshRoom('NO_STORAGE');
  room.turnTimerMs = 0;
  const [seat] = room.players;
  seat.id = 'seat';
  seat.connected = true;
  seat.resources.Wood = 2;
  room.spectators.push('spectator');
  const updates = [];
  const io = {
    to: (id) => ({
      emit: (event, state) => updates.push([id, event, state.expiresAt, state.players[0].resources.Wood]),
    }),
  };

  closeDb();
  const file = join(dir, 'not-a-directory');
  writeFileSync(file, '');
  process.env.DATA_DIR = file;
  t.after(() => {
    closeDb();
    process.env.DATA_DIR = dir;
    store.removeRoom(room.id);
  });
  t.mock.method(console, 'error', () => {});
  publishRoomUpdate(io, room);
  assert.deepEqual(updates, [
    ['seat', 'gameUpdate', null, 2],
    ['spectator', 'gameUpdate', null, 0],
  ]);
});
