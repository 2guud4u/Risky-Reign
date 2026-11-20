import { test } from 'node:test';
import assert from 'node:assert/strict';

const { ROOM_ACTIONS } = await import('../dist/actions/room.js');
const { createGameRoom } = await import('../dist/store.js');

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
