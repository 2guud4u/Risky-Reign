import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canBuildSettlementAt } from 'common';

const dir = mkdtempSync(join(tmpdir(), 'catan-room-'));
process.env.DATA_DIR = dir;
process.env.DEV_PRESET = '0';

const { ROOM_ACTIONS } = await import('../dist/actions/room.js');
const { BUILD_ACTIONS } = await import('../dist/actions/build.js');
const { createGameRoom, freshResourceCount } = await import('../dist/store.js');
const { closeDb } = await import('../dist/persistence/db.js');

after(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const layouts = [{ coord: { q: 0, r: 0, s: 0 }, terrain: 'Wood', rollNumber: 6 }];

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
    explosive: true,
    roll: null,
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
