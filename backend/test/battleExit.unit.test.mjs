/**
 * Regression: closing the battle window must work even when the battle's own
 * result ended the game (Conqueror VP / last player standing). The dispatch
 * "game is over" gate used to reject exitBattle, leaving the window stuck.
 * Run with: node --test test/battleExit.unit.test.mjs (after `npm run build`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "catan-battle-exit-"));

const store = await import("../dist/store.js");
const { dispatchAction } = await import("../dist/dispatch.js");

function finishedBattleRoom(gameStatus) {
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
  room.battleState = { attacker: "A", defender: "B", phase: "finished" };
  store.putRoom(room.id, room);
  return room;
}

function exitBattleAs(room, socketId) {
  const errors = [];
  const ctx = {
    socket: { id: socketId, emit: (_e, p) => errors.push(p.message) },
    io: { to: () => ({ emit() {} }), sockets: { sockets: new Map() } },
  };
  dispatchAction(ctx, "exitBattle", { roomId: room.id });
  return errors;
}

test("exitBattle clears a finished battle in a live game", () => {
  const room = finishedBattleRoom("playing");
  assert.deepEqual(exitBattleAs(room, "sock-A"), []);
  assert.equal(room.battleState, null);
});

test("exitBattle clears a finished battle after the battle ended the game", () => {
  const room = finishedBattleRoom("finished");
  assert.deepEqual(exitBattleAs(room, "sock-A"), []);
  assert.equal(room.battleState, null);
});
