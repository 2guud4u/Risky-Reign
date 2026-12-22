import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canBuildSettlementAt, effectiveCannonsEnabled } from 'common';

const { equal, deepEqual } = assert;

const dir = mkdtempSync(join(tmpdir(), 'catan-room-'));
process.env.DATA_DIR = dir;
process.env.DEV_PRESET = '0';

const { ROOM_ACTIONS } = await import('../dist/actions/room.js');
const { BUILD_ACTIONS } = await import('../dist/actions/build.js');
const { createGameRoom, freshResourceCount } = await import('../dist/store.js');
const { closeDb } = await import('../dist/persistence/db.js');
const { toSnapshot, fromSnapshot } = await import('../dist/persistence/gameSnapshot.js');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const layouts = [{ coord: { q: 0, r: 0, s: 0 }, terrain: 'Wood', rollNumber: 6 }];

test('customization lock separates guest editing from host-only controls', () => {
  const room = createGameRoom('LOCKS', 'host');
  const host = { id: 'host-socket', name: 'host' };
  const guest = { id: 'guest-socket', name: 'guest' };
  room.players.push(host, guest);
  const payload = { roomId: room.id };

  deepEqual(ROOM_ACTIONS.updatePointsToWin.run(room, guest, { ...payload, pointsToWin: 8 }, guest.id),
    { broadcast: 'roomUpdate' });
  equal(room.pointsToWin, 8);

  deepEqual(ROOM_ACTIONS.setRulesLock.run(room, guest, { ...payload, locked: false }, guest.id),
    { error: 'Only the host can change the lock' });
  equal(room.rulesLocked, false);

  deepEqual(ROOM_ACTIONS.setRulesLock.run(room, host, { ...payload, locked: true }, host.id),
    { broadcast: 'roomUpdate' });
  deepEqual(ROOM_ACTIONS.setRulesLock.run(room, guest, { ...payload, locked: false }, guest.id),
    { error: 'Only the host can change the lock' });
  deepEqual(ROOM_ACTIONS.updatePointsToWin.run(room, guest, { ...payload, pointsToWin: 9 }, guest.id),
    { error: 'The host locked game customization' });
  equal(room.rulesLocked, true);
  equal(room.pointsToWin, 8);

  deepEqual(ROOM_ACTIONS.updatePointsToWin.run(room, host, { ...payload, pointsToWin: 9 }, host.id),
    { broadcast: 'roomUpdate' });
  equal(room.rulesLocked, true);
  equal(room.pointsToWin, 9);
});

function saveBoard(dockPayload) {
  const room = createGameRoom('DOCKS', 'host');
  const host = { id: 'host-socket', name: 'host' };
  room.players.push(host);
  const result = ROOM_ACTIONS.editBoard.run(room, host, { roomId: room.id, layouts, ...dockPayload }, host.id);
  assert.equal(result.broadcast, 'roomUpdate');
  return Object.values(room.board.vertices).filter((vertex) => vertex.port != null);
}

test('Save Board preserves an empty Dock arrangement; legacy omission still rerolls', () => {
  assert.deepEqual(saveBoard({ docks: [] }), []);
  assert.ok(saveBoard({}).length > 0);
  assert.ok(saveBoard({ docks: [null] }).length > 0);
});

test('optional pieces default off for a production game (DEV_PRESET=0)', () => {
  const room = createGameRoom('PIECES_DEFAULT', 'host');
  equal(room.devMode, false);
  equal(room.cannonsEnabled, false);
  equal(room.wallsEnabled, false);
  equal(room.shipsEnabled, false);
  // Soldiers are not optional: a game without them could never move or fight.
  equal(room.soldiersEnabled, true);
});

test('soldier toggle changes only the flag it is given, while waiting and unlocked', () => {
  const room = createGameRoom('SOLDIERS_TOGGLE', 'host');
  const host = { id: 'host-socket', name: 'host' };
  const guest = { id: 'guest-socket', name: 'guest' };
  room.players.push(host, guest);
  const action = ROOM_ACTIONS.setPiecesEnabled;

  // A partial update leaves the other three flags alone.
  deepEqual(action.run(room, guest, { roomId: room.id, soldiers: false }, guest.id), {
    broadcast: 'roomUpdate',
  });
  equal(room.soldiersEnabled, false);
  equal(room.cannonsEnabled, false);
  equal(room.wallsEnabled, false);
  equal(room.shipsEnabled, false);

  // No flags at all is a no-op.
  deepEqual(action.run(room, guest, { roomId: room.id }, guest.id), { broadcast: 'roomUpdate' });
  equal(room.soldiersEnabled, false);

  // A non-boolean is ignored rather than coercing the flag off.
  deepEqual(action.run(room, guest, { roomId: room.id, soldiers: 'false' }, guest.id), {
    broadcast: 'roomUpdate',
  });
  equal(room.soldiersEnabled, false);

  // The lock blocks a guest and never the host.
  ROOM_ACTIONS.setRulesLock.run(room, host, { roomId: room.id, locked: true }, host.id);
  equal(action.run(room, guest, { roomId: room.id, soldiers: true }, guest.id)?.error,
    'The host locked game customization');
  equal(room.soldiersEnabled, false);
  deepEqual(action.run(room, host, { roomId: room.id, soldiers: true }, host.id), {
    broadcast: 'roomUpdate',
  });
  equal(room.soldiersEnabled, true);

  // Once the game has started the lobby is closed.
  room.gameStatus = 'playing';
  equal(action.run(room, host, { roomId: room.id, soldiers: false }, host.id)?.error,
    'Can only change settings while waiting');
  equal(room.soldiersEnabled, true);
});

test('turning soldiers off keeps the remembered cannon choice and restores it', () => {
  const room = createGameRoom('SOLDIERS_CANNONS', 'host');
  const host = { id: 'host-socket', name: 'host' };
  room.players.push(host);
  ROOM_ACTIONS.setPiecesEnabled.run(room, host, { roomId: room.id, cannons: true }, host.id);
  equal(room.cannonsEnabled, true);

  // Off: cannons read as unavailable (a cannon is an upgraded soldier) but the
  // stored preference survives.
  ROOM_ACTIONS.setPiecesEnabled.run(room, host, { roomId: room.id, soldiers: false }, host.id);
  equal(room.soldiersEnabled, false);
  equal(room.cannonsEnabled, true);
  equal(effectiveCannonsEnabled(room), false);

  // Back on: the remembered choice returns untouched.
  ROOM_ACTIONS.setPiecesEnabled.run(room, host, { roomId: room.id, soldiers: true }, host.id);
  equal(room.cannonsEnabled, true);
  equal(effectiveCannonsEnabled(room), true);

  // A game that never wanted cannons still reads as off with soldiers on.
  ROOM_ACTIONS.setPiecesEnabled.run(room, host, { roomId: room.id, cannons: false }, host.id);
  equal(effectiveCannonsEnabled(room), false);
});

test('a saved room missing the soldier flag resumes with soldiers on', () => {
  const room = createGameRoom('SOLDIERS_RESUME', 'host');
  const snap = JSON.parse(JSON.stringify(toSnapshot(room)));
  equal(snap.soldiersEnabled, true);
  equal(fromSnapshot(room.id, snap).soldiersEnabled, true);

  // A row written before the flag existed: undefined must not become false.
  delete snap.soldiersEnabled;
  equal(fromSnapshot(room.id, snap).soldiersEnabled, true);

  // An explicit choice round-trips, including off.
  room.soldiersEnabled = false;
  equal(fromSnapshot(room.id, JSON.parse(JSON.stringify(toSnapshot(room)))).soldiersEnabled, false);
});

test('Play Again clears the old Wall shot before Setup', () => {
  const room = createGameRoom('PLAY_AGAIN', 'host');
  for (const name of ['host', 'guest']) {
    room.players.push({
      id: name,
      name,
      color: name === 'host' ? '#cc0000' : '#0000cc',
      token: `test-${name}`,
      resources: freshResourceCount(0),
      victoryPoints: 0,
      eliminated: false,
      connected: true,
      developmentCards: [],
      freeRoadsLeft: 0,
      devCardsBoughtThisTurn: 0,
    });
  }
  const [host] = room.players;
  room.gameStatus = 'finished';
  room.winner = 'host';
  room.pointsToWin = 12;
  room.cannonShot = {
    kind: 'wall',
    cannonId: 'old-cannon',
    shooterName: 'host',
    edgeId: Object.keys(room.board.edges)[0],
    wallOwnerName: 'guest',
    roll: 4,
    breached: true,
    threshold: 4,
  };

  const payload = { roomId: room.id };
  assert.equal(ROOM_ACTIONS.resetGame.run(room, host, payload, host.id)?.error, undefined);
  assert.equal(ROOM_ACTIONS.startGame.run(room, host, payload, host.id)?.error, undefined);

  const player = room.players.find((p) => p.name === room.turnState.player);
  assert.ok(player);
  const vertexId = Object.keys(room.board.vertices).find((id) =>
    canBuildSettlementAt(room.board, room.turnState, player.name, id, player.resources).allowed,
  );
  assert.ok(vertexId);
  assert.equal(BUILD_ACTIONS.buildSettlement.run(room, player, { ...payload, vertexId }, player.id)?.error, undefined);
  assert.equal(room.board.settlements[room.board.vertices[vertexId].settlementId]?.ownerId, player.name);
  assert.equal(room.cannonShot, null);
  assert.equal(room.pointsToWin, 12);
});


function finishedRoom() {
  const room = createGameRoom('REMATCH', 'host');
  room.players.push(
    { id: 'host', name: 'host', connected: true, color: '#cc0000', resources: freshResourceCount(0), developmentCards: [], victoryPoints: 10, eliminated: false, freeRoadsLeft: 0, devCardsBoughtThisTurn: 0 },
    { id: 'guest', name: 'guest', connected: true, color: '#0000cc', resources: freshResourceCount(0), developmentCards: [], victoryPoints: 8, eliminated: true, freeRoadsLeft: 0, devCardsBoughtThisTurn: 0 },
  );
  room.gameStatus = 'finished';
  room.winner = 'host';
  return room;
}


test('rematch opt-in and withdrawal are shared without resetting the results', () => {
  const room = finishedRoom();
  const [host, guest] = room.players;
  // The dispatch adapter supplies the real room player, never a caller payload.
  const action = ROOM_ACTIONS.setRematchReady;

  assert.equal(action.run(room, host, { ready: true }, host.id)?.error, undefined);
  assert.deepEqual(room.rematchReady, ['host']);
  assert.equal(room.gameStatus, 'finished');
  assert.equal(room.winner, 'host');
  assert.equal(action.run(room, host, { ready: true }, host.id)?.error, undefined);
  assert.deepEqual(room.rematchReady, ['host']);
  assert.equal(action.run(room, guest, { ready: true }, guest.id)?.error, undefined);
  assert.deepEqual(room.rematchReady, ['host', 'guest']);
  assert.equal(action.run(room, guest, { ready: false }, guest.id)?.error, undefined);
  assert.deepEqual(room.rematchReady, ['host']);
  assert.equal(action.run(room, host, { ready: false }, 'unoccupied-socket')?.error, 'Only seated players can ask to play again');
  assert.deepEqual(room.rematchReady, ['host']);
  assert.equal(action.run(room, host, { ready: 'true' }, host.id)?.error, 'Choose whether to play again');
  room.gameStatus = 'playing';
  assert.equal(action.run(room, host, { ready: true }, host.id)?.error, 'Only a finished game can accept rematch votes');
});

test('rematch interest survives hydration and clears on the next match', () => {
  const room = finishedRoom();
  room.rematchReady = ['guest'];
  const restored = fromSnapshot(room.id, JSON.parse(JSON.stringify(toSnapshot(room))));
  assert.deepEqual(restored.rematchReady, ['guest']);
  assert.equal(restored.gameStatus, 'finished');
  ROOM_ACTIONS.resetGame.run(room, room.players[0], { roomId: room.id }, 'host');
  assert.deepEqual(room.rematchReady, []);
  assert.equal(room.gameStatus, 'waiting');
});

