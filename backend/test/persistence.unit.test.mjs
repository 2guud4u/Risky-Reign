/**
 * Persistence round-trip + expiry unit tests (no sockets). Run with:
 *   DATA_DIR=$(mktemp -d) node --test test/persistence.unit.test.mjs
 * (or just `npm test` — the file points DATA_DIR at a temp dir itself
 * before importing the repository).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RESUME_LOBBY_IDLE_MS } from 'common';

// DATA_DIR must be set before the db module opens a connection.
const dir = mkdtempSync(join(tmpdir(), 'catan-test-'));
process.env.DATA_DIR = dir;

const repo = await import('../dist/persistence/gameRepository.js');
const store = await import('../dist/store.js');
const { ROOM_SWEEP_INTERVAL_MS } = await import('../dist/constants.js');
const { registerRoomHandlers } = await import('../dist/handlers/room/index.js');
const { transition } = await import('../dist/lifecycle.js');
const { closeDb } = await import('../dist/persistence/db.js');
const { hashPassword } = await import('../dist/persistence/passwords.js');
const { startRoomSweep } = await import('../dist/roomSweep.js');

function freshRoom(id) {
  const room = store.createGameRoom(id, 'alice');
  room.gameStatus = 'playing';
  // createGameRoom leaves seats to joinRoom — push one directly.
  room.players.push({
    id: '',
    name: 'alice',
    color: '#e11',
    token: 'seat-token-alice',
    resources: { Wood: 1, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
    victoryPoints: 2,
    eliminated: false,
    connected: false,
    developmentCards: [],
    freeRoadsLeft: 0,
    devCardsBoughtThisTurn: 0,
  });
  room.turnState.playerOrder = ['alice'];
  return room;
}
test('save → meta → load → expire → remove', () => {
  const room = freshRoom('UNIT01');
  assert.equal(repo.saveSnapshot(room, { status: 'playing', hostName: 'alice' }), true);

  const meta = repo.getMeta('UNIT01');
  assert.equal(meta.status, 'playing');
  assert.equal(meta.host_name, 'alice');
  assert.equal(meta.host_password_hash, null);
  assert.equal(meta.version, 1);

  const loaded = repo.load('UNIT01');
  assert.equal(loaded.id, 'UNIT01');
  assert.equal(loaded.players[0].name, 'alice');
  assert.equal(loaded.players[0].connected, false);
  assert.ok(loaded.players[0].token, 'seat token must survive for rejoin-after-restart');

  // Optimistic lock: stale version rejected, fresh one accepted.
  assert.equal(
    repo.saveSnapshot(room, { status: 'playing', hostName: 'alice' }, meta.version + 99),
    false
  );
  assert.equal(
    repo.saveSnapshot(room, { status: 'playing', hostName: 'alice' }, meta.version),
    true
  );

  // Autosave preserves columns it doesn't set.
  repo.saveSnapshot(room, { status: 'playing', hostName: 'alice' });
  const meta2 = repo.getMeta('UNIT01');
  assert.equal(meta2.host_password_hash, null);
  assert.ok(meta2.version > meta.version);

  // Expiry sweep removes rows past their activity window.
  const removed = repo.deleteExpired(Date.now() + 8 * 24 * 3600 * 1000);
  assert.deepEqual(removed, ['UNIT01']);
  assert.equal(repo.load('UNIT01'), null);
  // Second sweep is a no-op.
  assert.deepEqual(repo.deleteExpired(Date.now() + 8 * 24 * 3600 * 1000), []);
});

function roomSocket(id) {
  const events = [];
  const handlers = new Map();
  const membership = new Set();
  const socket = {
    id,
    on: (event, listener) => handlers.set(event, listener),
    emit: (event, data) => events.push({ event, data }),
    join: (roomId) => membership.add(roomId),
    leave: (roomId) => membership.delete(roomId),
  };
  const io = { to: () => ({ emit: socket.emit }) };
  registerRoomHandlers({ io, socket });
  return {
    events, io,
    send: (event, data) => handlers.get(event)(data),
  };
}

test('closing a resume lobby keeps its saved pause and expiry', async (t) => {
  for (const trigger of ['host', 'disconnect', 'idle']) {
    await t.test(trigger, (t) => {
      t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
      const roomId = `CLOSE_${trigger}`;
      t.after(() => store.removeRoom(roomId));
      const hostPassword = 'hostpw';
      const lobbyPassword = 'lobbypw';
      const original = freshRoom(roomId);
      assert.equal(transition(original, 'paused', {
        hostPasswordHash: hashPassword(hostPassword),
        lobbyPasswordHash: hashPassword(lobbyPassword),
      }), null);
      store.removeRoom(roomId);
      const host = roomSocket(`first-${trigger}`);
      host.send('openResumeLobby', { roomId, hostPassword });
      host.send('claimSeat', { roomId, name: 'alice', lobbyPassword });
      assert.ok(host.events.some(({ event }) => event === 'joined'));
      const room = store.getRoom(roomId);
      assert.equal(room?.gameStatus, 'resuming');
      const beforeClose = repo.getMeta(roomId);

      if (trigger === 'idle') {
        room.lastActivityAt = Date.now() - RESUME_LOBBY_IDLE_MS;
        startRoomSweep(host.io);
        t.mock.timers.tick(ROOM_SWEEP_INTERVAL_MS);
      } else {
        t.mock.timers.tick(1);
        if (trigger === 'host') {
          host.send('closeResumeLobby', { roomId });
          assert.ok(host.events.some(({ event, data }) =>
            event === 'pausedGameInfo' && data.status === 'paused',
          ));
        } else {
          host.send('disconnect');
        }
      }

      assert.equal(store.getRoom(roomId), undefined);
      const closed = repo.getMeta(roomId);
      assert.equal(closed.status, 'paused');
      assert.equal(repo.load(roomId)?.gameStatus, 'paused');
      assert.equal(closed.paused_at, beforeClose.paused_at);
      assert.equal(closed.last_activity_at, beforeClose.last_activity_at);
      assert.equal(closed.host_password_hash, beforeClose.host_password_hash);
      assert.equal(closed.lobby_password_hash, beforeClose.lobby_password_hash);

      const returning = roomSocket(`returning-${trigger}`);
      returning.send('openResumeLobby', { roomId, hostPassword });
      returning.send('claimSeat', { roomId, name: 'alice', lobbyPassword });
      assert.ok(returning.events.some(({ event }) => event === 'joined'));
      assert.equal(store.getRoom(roomId)?.players[0].id, `returning-${trigger}`);
    });
  }
});

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});
