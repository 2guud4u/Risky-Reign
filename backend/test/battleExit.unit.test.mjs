/**
 * Combat results must still clear if their outcome ended the match.
 * Run with: node --test test/battleExit.unit.test.mjs (after `npm run build`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { WALL_GATE_REVEAL_MS, WALL_SHOT_REVEAL_MS } from "common";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "catan-battle-exit-"));

const store = await import("../dist/store.js");
const { dispatchAction } = await import("../dist/dispatch.js");
const { publishRoomUpdate } = await import("../dist/roomUpdates.js");

function combatRoom(gameStatus) {
  const room = store.createGameRoom("BX1", "A");
  for (const name of ["A", "B"]) {
    room.players.push({
      id: `sock-${name}`,
      name,
      color: "#e11",
      token: `t-${name}`,
      resources: { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
      victoryPoints: 0,
      eliminated: false,
      connected: true,
      developmentCards: [],
      freeRoadsLeft: 0,
      devCardsBoughtThisTurn: 0,
    });
  }
  room.turnState.playerOrder = ["A", "B"];
  room.gameStatus = gameStatus;
  room.winner = gameStatus === "finished" ? "A" : null;
  return room;
}

function dispatchAs(room, socketId, action) {
  const errors = [];
  const ctx = {
    socket: { id: socketId, emit: (_e, p) => errors.push(p.message) },
    io: { to: () => ({ emit() {} }), sockets: { sockets: new Map() } },
  };
  dispatchAction(ctx, action, { roomId: room.id });
  return errors;
}

test("exitBattle clears a finished battle in a live game", () => {
  const room = combatRoom("playing");
  room.battleState = { attacker: "A", defender: "B", phase: "finished" };
  assert.deepEqual(dispatchAs(room, "sock-A", "exitBattle"), []);
  assert.equal(room.battleState, null);
});

test("exitBattle clears a finished battle after the battle ended the game", () => {
  const room = combatRoom("finished");
  room.battleState = { attacker: "A", defender: "B", phase: "finished" };
  assert.deepEqual(dispatchAs(room, "spectator", "exitBattle"), []);
  assert.equal(room.battleState, null);
});

test("only the shooter can dismiss a resolved cannon duel after it ended the game", () => {
  const room = combatRoom("finished");
  room.cannonShot = {
    kind: "duel", shooterName: "A", cannonRoll: 6,
    victims: [{ ownerName: "B", roll: 2, outcome: "kill" }],
  };
  assert.deepEqual(dispatchAs(room, "sock-B", "continueCannonShot"), ["Only the shooter continues the shot"]);
  assert.deepEqual(dispatchAs(room, "sock-A", "continueCannonShot"), []);
  assert.equal(room.cannonShot, null);
});

for (const [field, result, delay] of [
  ["cannonShot", { kind: "wall", shooterName: "A", roll: 6, breached: true }, WALL_SHOT_REVEAL_MS],
  ["wallGate", { crosserName: "A", wallOwnerName: "B", guess: 4, roll: 4 }, WALL_GATE_REVEAL_MS],
]) {
  test(`a finished match shows the ${field} result for its full reveal, then clears it`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const room = combatRoom("finished");
    room[field] = result;
    const results = [];
    const io = { to: () => ({ emit: (_event, state) => results.push(state[field]) }) };

    publishRoomUpdate(io, room);
    t.mock.timers.tick(delay - 1);
    assert.deepEqual(results, [result, result]);
    t.mock.timers.tick(1);
    assert.deepEqual(results.slice(2), [null, null]);
  });
}
