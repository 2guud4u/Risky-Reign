/**
 * Regression tests for the piece rules (cannons, walls, ships, capture
 * spread, board freeze). Each test drives the real action tables headless on
 * a fresh room with the default board and only the pieces it needs placed by
 * hand, so a case isolates one rule.
 * Run with: node --test test/pieces.unit.test.mjs (after `npm run build`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "catan-pieces-"));

const store = await import("../dist/store.js");
const common = await import("common");
const { SOLDIER_ACTIONS } = await import("../dist/actions/soldier.js");
const { PIECE_ACTIONS } = await import("../dist/actions/pieces.js");
const { TURN_ACTIONS } = await import("../dist/actions/turn.js");
const { BUILD_ACTIONS } = await import("../dist/actions/build.js");
const { BATTLE_ACTIONS } = await import("../dist/actions/battle.js");
const { DEVCARD_ACTIONS } = await import("../dist/actions/devCards.js");
const { advanceTurn } = await import("../dist/turn.js");
const { applyDevPreset } = await import("../dist/devPreset.js");
const { publishRoomUpdate } = await import("../dist/roomUpdates.js");
const { migrate, serialize, deserialize, toSnapshot, SNAPSHOT_VERSION } = await import(
  "../dist/persistence/gameSnapshot.js"
);

const ACTIONS = {
  ...SOLDIER_ACTIONS,
  ...PIECE_ACTIONS,
  ...TURN_ACTIONS,
  ...BUILD_ACTIONS,
  ...BATTLE_ACTIONS,
  ...DEVCARD_ACTIONS,
};

// ── fixtures ────────────────────────────────────────────────────────────
let roomSeq = 0;
function freshRoom() {
  const room = store.createGameRoom(`P${++roomSeq}`, "A");
  for (const name of ["A", "B", "C"]) {
    room.players.push({
      id: `sock-${name}`,
      name,
      color: "#e11",
      token: `t-${name}`,
      resources: { Wood: 9, Brick: 9, Sheep: 9, Wheat: 9, Ore: 9 },
      victoryPoints: 0,
      eliminated: false,
      connected: true,
      developmentCards: [],
      freeRoadsLeft: 0,
      devCardsBoughtThisTurn: 0,
    });
  }
  room.turnState.playerOrder = ["A", "B", "C"];
  room.gameStatus = "playing";
  room.roll = { die1: 3, die2: 4 };
  phase(room, "Action", "A");
  return room;
}
function phase(room, p, who = "A") {
  room.turnState.phase = p;
  room.turnState.player = who;
}
const P = (room, name) => room.players.find((p) => p.name === name);
function run(room, action, who, payload = {}) {
  return (
    ACTIONS[action].run(
      room,
      P(room, who),
      { roomId: room.id, ...payload },
      `sock-${who}`,
    ) ?? {}
  );
}
let idSeq = 0;
const nid = (p) => `${p}_${++idSeq}`;
function soldier(room, owner, vertexId, extra = {}) {
  const id = nid("s");
  room.board.soldiers[id] = {
    id,
    owner,
    injured: false,
    vertexId,
    type: "infantry",
    stationed: false,
    aboardShipId: null,
    ...extra,
  };
  return room.board.soldiers[id];
}
function settlement(room, owner, vertexId) {
  const id = nid("st");
  room.board.settlements[id] = {
    id,
    vertexId,
    ownerId: owner,
    level: "settlement",
    builtAt: 0,
  };
  room.board.vertices[vertexId].settlementId = id;
  return room.board.settlements[id];
}
function road(room, owner, a, b, isWall = false) {
  const edge = edgeBetween(room, a, b);
  const id = nid("r");
  room.board.roads[id] = {
    id,
    edgeId: edge.id,
    ownerId: owner,
    builtAt: 0,
    isWall,
  };
  edge.roadId = id;
  return room.board.roads[id];
}
function ship(room, owner, vertexId) {
  const id = nid("ship");
  room.board.ships[id] = { id, vertexId, ownerId: owner };
  return room.board.ships[id];
}
const edgeBetween = (room, a, b) =>
  Object.values(room.board.edges).find(
    (e) =>
      (e.vertexAId === a && e.vertexBId === b) ||
      (e.vertexAId === b && e.vertexBId === a),
  );
const neighbors = (room, v) => common.adjacentVertexIds(room.board, v);
/** Force every rollDie() to `v` while fn runs. */
function withRoll(v, fn) {
  const orig = Math.random;
  Math.random = () => (v - 1) / 6 + 0.01;
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}
const vertices = (room, pred) =>
  Object.keys(room.board.vertices).filter((v) => pred(v));
/** An inland vertex whose neighbors are all inland and empty — room for a scenario. */
function inlandPath(room, length) {
  const land = (v) => common.landHexCount(room.board, v) >= 2;
  for (const start of vertices(room, land)) {
    const path = [start];
    while (path.length < length) {
      const next = neighbors(room, path.at(-1)).find(
        (n) => land(n) && !path.includes(n),
      );
      if (!next) break;
      path.push(next);
    }
    if (path.length === length) return path;
  }
  throw new Error("no inland path");
}
/** A coast vertex with an adjacent sea-or-coast vertex (somewhere to sail). */
function coastPair(room) {
  for (const c of vertices(room, (v) => common.isCoastVertex(room.board, v))) {
    const w = neighbors(room, c).find((n) =>
      common.isWaterVertex(room.board, n),
    );
    if (w) return [c, w];
  }
  throw new Error("no coast pair");
}
const snap = (room) =>
  JSON.stringify({
    b: room.board,
    t: room.turnState,
    r: room.players.map((p) => p.resources),
  });

/** A's soldier at path[0] facing B's wall on edge path[0]–path[1]. */
function openGate(room) {
  const [a, b] = inlandPath(room, 2);
  road(room, "B", a, b, true);
  const s = soldier(room, "A", a, { stationed: true });
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: b }).error,
    undefined,
  );
  assert.ok(room.wallGate, "gate should open");
  return { s, a, b };
}

// ── board freeze ────────────────────────────────────────────────────────
test("battle in progress: every piece action is refused, state unchanged", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const atk = soldier(room, "A", v);
  soldier(room, "B", v);
  const cannon = soldier(room, "A", w, { type: "cannon", stationed: true });
  const mover = soldier(room, "A", w);
  assert.equal(
    run(room, "startAttack", "A", { soldierIds: [atk.id], targetVertexId: v })
      .error,
    undefined,
  );
  assert.ok(room.battleState);
  const before = snap(room);
  for (const [act, payload] of [
    ["cannonSplash", { soldierId: cannon.id, vertexId: v }],
    ["moveSoldier", { soldierId: mover.id, targetVertexId: v }],
    ["unstationCannon", { soldierId: cannon.id }],
  ]) {
    assert.equal(
      run(room, act, "A", payload).error,
      "A battle is in progress",
      act,
    );
  }
  assert.equal(snap(room), before);
});

test("open wall gate: attack, capture and cannon fire are refused for everyone", () => {
  const room = freshRoom();
  const { s, a } = openGate(room);
  soldier(room, "B", a);
  const cannon = soldier(room, "A", a, { type: "cannon", stationed: true });
  const before = snap(room);
  assert.equal(
    run(room, "startAttack", "A", { soldierIds: [s.id], targetVertexId: a })
      .error,
    "A wall crossing is in progress",
  );
  assert.equal(
    run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: a }).error,
    "A wall crossing is in progress",
  );
  assert.equal(snap(room), before);
});

test("battle commits prior movement but leaves later movement undoable", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  road(room, "A", a, b);
  const earlier = soldier(room, "A", a);
  const later = soldier(room, "A", a);
  const attacker = soldier(room, "A", a);
  const attack = { soldierIds: [attacker.id], targetVertexId: a };
  const move = (troop) =>
    run(room, "moveSoldier", "A", { soldierId: troop.id, targetVertexId: b });

  assert.equal(move(earlier).error, undefined);
  assert.ok(run(room, "startAttack", "A", attack).error);
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(earlier.vertexId, a);
  assert.equal(move(earlier).error, undefined);

  const defender = soldier(room, "B", a);
  assert.equal(run(room, "startAttack", "A", attack).error, undefined);
  assert.equal(run(room, "undoBuild", "A").error, "A battle is in progress");
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: attacker.id }));
  withRoll(1, () => run(room, "rollBattleDie", "B", { soldierId: defender.id }));
  BATTLE_ACTIONS.exitBattle.open(room);
  assert.equal(room.battleState, null);

  assert.equal(move(later).error, undefined);
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(later.vertexId, a);
  assert.equal(run(room, "undoBuild", "A").error, "Nothing to undo");
  assert.equal(earlier.vertexId, b);
});

test("a resolved robber fight commits prior movement even if the soldier loses", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  common.placeRobber(room.board, room.board.vertices[a].hexIds[0]);
  road(room, "A", a, b);
  const walker = soldier(room, "A", a);
  const fighter = soldier(room, "A", a);

  assert.equal(run(room, "moveSoldier", "A", { soldierId: walker.id, targetVertexId: b }).error, undefined);
  assert.equal(withRoll(6, () =>
    run(room, "fightRobber", "A", { soldierId: fighter.id, vertexId: a })).error, undefined);
  withRoll(1, () => run(room, "rollBattleDie", "A", { soldierId: fighter.id }));
  BATTLE_ACTIONS.exitBattle.open(room);

  assert.equal(room.battleState, null);
  assert.equal(room.board.soldiers[fighter.id], undefined);
  assert.equal(run(room, "undoBuild", "A").error, "Nothing to undo");
  assert.equal(walker.vertexId, b);
});

test("capturing a settlement commits the capture and prior movement", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  const building = settlement(room, "B", a);
  const path = road(room, "B", a, b);
  const capturer = soldier(room, "A", a);
  const walker = soldier(room, "A", a);

  assert.equal(run(room, "moveSoldier", "A", { soldierId: walker.id, targetVertexId: b }).error, undefined);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: capturer.id, vertexId: a }).error, undefined);

  assert.equal(run(room, "undoBuild", "A").error, "Nothing to undo");
  assert.equal(walker.vertexId, b);
  assert.equal(building.ownerId, "A");
  assert.equal(path.ownerId, "A");
});

// ── wall gate ───────────────────────────────────────────────────────────
test("wall owner cannot roll before the crosser has guessed", () => {
  const room = freshRoom();
  openGate(room);
  const r = run(room, "rollWallGate", "B", { gateId: room.wallGate.id });
  assert.equal(r.error, "Wait for the crosser to guess first");
  assert.equal(room.wallGate.roll, null);
});

test("undoing a wall crossing restores the stationed flag", () => {
  const room = freshRoom();
  const { s, a, b } = openGate(room);
  run(room, "wallGuess", "A", { gateId: room.wallGate.id, guesses: [3] });
  withRoll(3, () => run(room, "rollWallGate", "B", { gateId: room.wallGate.id }));
  assert.equal(s.vertexId, b);
  assert.equal(s.stationed, false);
  room.wallGate = null; // the reveal timer clears it in play
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(s.vertexId, a);
  assert.equal(s.stationed, true);
});

test("an offline Wall gate settles into one room update", async (t) => {
  const { load } = await import("../dist/persistence/gameRepository.js");
  const room = freshRoom();
  t.after(() => store.removeRoom(room.id));
  const { b } = openGate(room);
  // Every side owns a piece, so updating bonuses doesn't end the game.
  settlement(room, "B", b);
  settlement(room, "C", inlandPath(room, 6)[5]);

  const updates = new Map([["sock-B", []], ["sock-C", []]]);
  const io = {
    to: (id) => ({
      emit: (event, state) => updates.get(id)?.push({
        event, guesses: state.wallGate?.guesses, roll: state.wallGate?.roll,
      }),
    }),
  };
  P(room, "A").connected = false;
  withRoll(3, () => publishRoomUpdate(io, room, "roomUpdate"));
  assert.deepEqual(updates.get("sock-B"), [{ event: "roomUpdate", guesses: [3], roll: null }]);
  assert.deepEqual(load(room.id)?.wallGate?.guesses, [3]);

  P(room, "B").connected = false;
  updates.get("sock-C").length = 0;
  withRoll(3, () => publishRoomUpdate(io, room, "roomUpdate"));
  assert.deepEqual(updates.get("sock-C"), [{ event: "roomUpdate", guesses: [3], roll: 3 }]);
  assert.equal(load(room.id)?.wallGate?.roll, 3);
});

test("turn timer pauses while a wall gate is open", (t) => {
  const room = freshRoom();
  t.after(() => store.removeRoom(room.id));
  room.turnTimerMs = 60_000;
  room.phaseTimerEndsAt = Date.now() + 30_000;
  openGate(room);
  publishRoomUpdate({ to: () => ({ emit: () => {} }) }, room);
  assert.equal(room.phaseTimerEndsAt, null);
  assert.ok(
    room.phaseTimerRemainingMs > 25_000 && room.phaseTimerRemainingMs <= 30_000,
  );
});

// ── cannons ─────────────────────────────────────────────────────────────
test("an injured soldier cannot be upgraded to a cannon", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  settlement(room, "A", v);
  const s = soldier(room, "A", v, { injured: true });
  assert.equal(
    run(room, "upgradeCannon", "A", { soldierId: s.id }).error,
    "Heal this soldier before upgrading it to a cannon",
  );
  assert.equal(s.type, "infantry");
});

test("splash can hit the cannon’s own vertex; the cannon is immune", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const ally = soldier(room, "A", v);
  // Fire opens the pending shot: the board freezes, no dice yet.
  assert.equal(
    run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: v }).error,
    undefined,
  );
  assert.equal(ally.injured, false);
  assert.equal(room.cannonShot.chained, true);
  assert.equal(room.cannonShot.cannonRoll, null);
  assert.deepEqual(room.cannonShot.victims.map((x) => x.soldierId), [ally.id]);
  // A owns both the cannon and the victim — A rolls each owed die.
  // Cannon 6 vs victim 6: a tie goes to the cannon → injure.
  withRoll(6, () => run(room, "rollCannonShot", "A", { soldierId: null }));
  assert.equal(ally.injured, false, "victim not resolved before its own roll");
  withRoll(6, () => run(room, "rollCannonShot", "A", { soldierId: ally.id }));
  assert.equal(ally.injured, true);
  assert.ok(room.board.soldiers[cannon.id]);
});

test("a pending ranged shot freezes the board and seats the victim's roll", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const target = soldier(room, "B", w);
  const bystander = soldier(room, "A", v);
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: target.id }).error,
    undefined,
  );
  // Frozen like a battle: nobody can move while dice are owed.
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: bystander.id, targetVertexId: w }).error,
    "A cannon shot is in progress",
  );
  // Seats: the victim's die belongs to B, the cannon's to A.
  assert.equal(
    run(room, "rollCannonShot", "A", { soldierId: target.id }).error,
    "Only that soldier’s owner rolls its die",
  );
  withRoll(2, () => run(room, "rollCannonShot", "B", { soldierId: target.id }));
  assert.ok(room.board.soldiers[target.id], "still pending the cannon's roll");
  // Cannon 5 vs target 2: margin 3 ≥ 2 → kill, and the board unfreezes.
  withRoll(5, () => run(room, "rollCannonShot", "A", { soldierId: null }));
  assert.equal(room.cannonShot.victims[0].outcome, "kill");
  assert.equal(room.board.soldiers[target.id], undefined);
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: bystander.id, targetVertexId: w }).error === "A cannon shot is in progress",
    false,
  );
});

test("an offline Cannon victim does not take a connected shooter's roll before the original deadline", (t) => {
  const start = 10_000;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: start });
  const room = freshRoom();
  t.after(() => store.removeRoom(room.id));
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const target = soldier(room, "B", w);
  settlement(room, "B", w);
  settlement(room, "C", inlandPath(room, 6)[5]);
  room.turnTimerMs = 60_000;
  room.phaseTimerEndsAt = start + 30_000;

  const received = [];
  const io = { to: (id) => ({ emit: (_event, state) => {
    if (id !== "sock-A") return;
    received.push({
      cannon: state.cannonShot?.cannonRoll,
      victim: state.cannonShot?.victims[0].roll,
      outcome: state.cannonShot?.victims[0].outcome,
      targetPresent: !!state.board.soldiers[target.id],
      phaseDeadline: state.phaseTimerEndsAt,
    });
  } }) };
  assert.equal(run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: target.id }).error, undefined);
  publishRoomUpdate(io, room);
  t.mock.timers.tick(common.WALL_SHOT_ROLL_MS - 100);
  P(room, "B").connected = false;
  withRoll(2, () => publishRoomUpdate(io, room));
  assert.deepEqual(received, [
    { cannon: null, victim: null, outcome: null, targetPresent: true, phaseDeadline: null },
    { cannon: null, victim: 2, outcome: null, targetPresent: true, phaseDeadline: null },
  ]);

  t.mock.timers.tick(99);
  assert.equal(received.length, 2);
  withRoll(5, () => t.mock.timers.tick(1));
  assert.deepEqual(received.slice(2), [{
    cannon: 5, victim: 2, outcome: "kill", targetPresent: false,
    phaseDeadline: start + common.WALL_SHOT_ROLL_MS + 30_000,
  }]);
  // No reveal timer: the shot waits for the shooter to dismiss it.
  t.mock.timers.tick(common.WALL_SHOT_ROLL_MS);
  assert.equal(received.length, 3);
  assert.equal(received[2].cannon, 5);
  assert.equal(run(room, "continueCannonShot", "A").error, undefined);
  publishRoomUpdate(io, room);
  assert.equal(received.length, 4);
  assert.equal(received[3].cannon, undefined);
});

test("cannon shots and wall attacks cannot be undone (nor anything before them)", () => {
  for (const shoot of ["cannonAttack", "cannonSplash", "cannonAttackWall"]) {
    const room = freshRoom();
    const [v, w] = inlandPath(room, 2);
    const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
    const walker = soldier(room, "A", v);
    const target = soldier(room, "B", w);
    road(room, "B", v, w, true);
    const step = neighbors(room, v).find((n) => n !== w);
    road(room, "A", v, step);
    assert.equal(
      run(room, "moveSoldier", "A", {
        soldierId: walker.id,
        targetVertexId: step,
      }).error,
      undefined,
    );
    assert.equal(room.turnState.undoLog.length, 1);
    const payload =
      shoot === "cannonAttack"
        ? { soldierId: cannon.id, targetSoldierId: target.id }
        : shoot === "cannonSplash"
          ? { soldierId: cannon.id, vertexId: w }
          : { soldierId: cannon.id, edgeId: edgeBetween(room, v, w).id };
    assert.equal(
      withRoll(4, () => run(room, shoot, "A", payload)).error,
      undefined,
      shoot,
    );
    assert.equal(run(room, "undoBuild", "A").error, "Nothing to undo", shoot);
  }
});

test("single wall shot: fire opens a pending shot, the shooter rolls to breach", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const edge = edgeBetween(room, v, w);
  road(room, "B", v, w, true);
  assert.equal(
    run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id }).error,
    undefined,
  );
  // Fire commits the action but doesn't breach — the wall awaits the roll.
  const shot = room.cannonShot;
  assert.equal(shot.kind, "wall");
  assert.equal(shot.roll, null);
  assert.equal(room.board.roads[edge.roadId].isWall, true);
  assert.ok(room.turnState.soldiersActedThisTurn.includes(cannon.id));
  // Someone else can't roll it; the shooter rolls 4+ → wall → road.
  assert.equal(run(room, "rollWallShot", "B").error, "Only the shooter rolls the breach die");
  assert.equal(withRoll(4, () => run(room, "rollWallShot", "A")).error, undefined);
  assert.equal(shot.roll, 4);
  assert.equal(shot.breached, true);
  assert.equal(room.board.roads[edge.roadId].isWall, false);
});

test("single wall shot: a roll below the threshold leaves the wall up", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const edge = edgeBetween(room, v, w);
  road(room, "B", v, w, true);
  run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id });
  assert.equal(withRoll(3, () => run(room, "rollWallShot", "A")).error, undefined);
  assert.equal(room.cannonShot.breached, false);
  assert.equal(room.board.roads[edge.roadId].isWall, true);
});

test("wall shot cannot target the shooter's own wall", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const edge = edgeBetween(room, v, w);
  // Seed an undoable action so the log is non-empty and observable.
  const built = road(room, "A", v, w, false);
  room.turnState.undoLog.push({ kind: "buildRoad", roadId: built.id, edgeId: edge.id, usedFreeRoad: false, paid: true });
  const logBefore = JSON.stringify(room.turnState.undoLog);
  const actedBefore = [...room.turnState.soldiersActedThisTurn];
  const oreBefore = P(room, "A").resources.Ore;
  // Turn the road into a wall in place — the record is A's own.
  built.isWall = true;
  const res = run(room, "cannonAttackWall", "A", {
    soldierId: cannon.id,
    edgeId: edge.id,
  });
  assert.equal(res.error, "You cannot fire on your own walls");
  // No shot opened, the wall is intact, and nothing was spent or recorded.
  assert.equal(room.cannonShot, null);
  assert.equal(room.board.roads[built.id].isWall, true);
  assert.equal(P(room, "A").resources.Ore, oreBefore);
  assert.equal(JSON.stringify(room.turnState.undoLog), logBefore);
  assert.deepEqual(room.turnState.soldiersActedThisTurn, actedBefore);
  // Once the wall belongs to B, the same stationed cannon may fire on it.
  built.ownerId = "B";
  assert.equal(
    run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id }).error,
    undefined,
  );
  assert.equal(room.cannonShot.kind, "wall");
});

test("a wall shot freezes the board from fire through the reveal", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const mover = soldier(room, "A", v);
  const step = neighbors(room, v).find((n) => n !== w);
  road(room, "A", v, step);
  const edge = edgeBetween(room, v, w);
  road(room, "B", v, w, true);
  run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id });
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: mover.id, targetVertexId: step }).error,
    "A wall breach is in progress",
  );
  withRoll(4, () => run(room, "rollWallShot", "A"));
  // The breach stays on the table through its reveal — the board waits it
  // out, same as a wall gate's resolve. Nobody dismisses it: no seat can
  // leave the breach bar up.
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: mover.id, targetVertexId: step }).error,
    "A wall breach is in progress",
  );
  assert.equal(room.cannonShot.kind, "wall");
  assert.equal(room.cannonShot.breached, true);
});

test("the breach bar clears itself once its reveal window has run", (t) => {
  const start = 10_000;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: start });
  const room = freshRoom();
  store.putRoom(room.id, room);
  t.after(() => store.removeRoom(room.id));
  const io = { to: () => ({ emit: () => {} }) };
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const edge = edgeBetween(room, v, w);
  road(room, "B", v, w, true);
  // Fire, then roll the breach die: the reveal window starts once the shot
  // is resolved.
  run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id });
  withRoll(4, () => run(room, "rollWallShot", "A"));
  assert.equal(room.cannonShot.breached, true);
  publishRoomUpdate(io, room);
  // The reveal window clears the record on its own: no seat has to dismiss
  // it, so the bar can never wedge the board.
  t.mock.timers.tick(common.WALL_SHOT_REVEAL_MS);
  assert.equal(room.cannonShot, null);
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: cannon.id, targetVertexId: w }).error === "A wall breach is in progress",
    false,
  );
});

test("shooter silent: the cannon-shot timer rolls the breach die for them", (t) => {
  const room = freshRoom();
  t.after(() => store.removeRoom(room.id));
  const [v, w] = inlandPath(room, 2);
  settlement(room, "B", w);
  settlement(room, "C", inlandPath(room, 6)[5]);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const edge = edgeBetween(room, v, w);
  road(room, "B", v, w, true);
  const io = { to: () => ({ emit: () => {} }) };
  run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id });
  P(room, "A").connected = false;
  publishRoomUpdate(io, room);
  assert.notEqual(room.cannonShot.roll, null, "server rolled for the absent shooter");
});

// ── ships ───────────────────────────────────────────────────────────────
// Two land hexes share a dry edge; one endpoint touches the third hex,
// and the other touches off-map sea.
function mixedShoreRoom(thirdTerrain = "Water") {
  const room = freshRoom();
  room.board = common.generateBoard([
    { coord: { q: 0, r: 0, s: 0 }, terrain: "Wood", rollNumber: 4 },
    { coord: { q: 1, r: 0, s: -1 }, terrain: "Brick", rollNumber: 8 },
    { coord: { q: 0, r: 1, s: -1 }, terrain: thirdTerrain, rollNumber: null },
  ], { docks: [] });
  const dry = Object.values(room.board.edges).find((e) =>
    e.hexIds.length === 2 && e.hexIds.every((id) => ["Wood", "Brick"].includes(room.board.hexes[id].terrain)),
  );
  const ends = [dry.vertexAId, dry.vertexBId];
  const mixed = ends.find((id) => room.board.vertices[id].hexIds.length === 3);
  return { room, mixed, rim: ends.find((id) => id !== mixed) };
}

test("one sail takes the water route to a two-land shore, locks only that hull, and undoes in full", () => {
  const { room, mixed, rim } = mixedShoreRoom();
  const vessel = ship(room, "A", rim);
  const spare = ship(room, "A", rim);
  const crew = soldier(room, "A", rim, { aboardShipId: vessel.id });
  const sail = (shipId, vertexId) => run(room, "moveShip", "A", { shipId, vertexId }).error;
  const plan = () => common.planShipSail(room, "A", vessel.id).paths;
  room.turnState.shipSteps[vessel.id] = 4;
  assert.equal(plan().has(mixed), false);
  assert.match(sail(vessel.id, mixed), /no open water route/i);
  assert.equal(vessel.vertexId, rim);

  // The direct edge is dry; the shortest detour takes five edges.
  room.turnState.shipSteps[vessel.id] = 6;
  const route = plan().get(mixed);
  assert.equal(route.length, 5);
  assert.equal(sail(vessel.id, mixed), undefined);
  assert.equal(vessel.vertexId, mixed);
  assert.equal(crew.vertexId, mixed);
  assert.match(sail(vessel.id, route.at(-2)), /already sailed/i);
  assert.equal(
    run(room, "disembarkSoldier", "A", { soldierId: crew.id, vertexId: mixed }).error,
    "The ship must wait a turn before disembarking",
  );
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(vessel.vertexId, rim);
  assert.equal(crew.vertexId, rim);
  assert.equal(room.turnState.shipSteps[vessel.id], 6);
  assert.equal(sail(vessel.id, mixed), undefined);
  room.turnState.shipSteps[spare.id] = 1;
  assert.equal(sail(spare.id, route[0]), undefined);
});

test("an empty ship can sail to the ringless shore, and reload and Undo restore its owner and full wind", () => {
  const { room, mixed, rim } = mixedShoreRoom();
  const vessel = ship(room, "B", mixed);
  room.turnState.shipSteps[vessel.id] = 5;
  assert.equal(run(room, "moveShip", "A", { shipId: vessel.id, vertexId: rim }).error, undefined);
  assert.equal(vessel.vertexId, rim);
  assert.equal(vessel.ownerId, "A");

  const reloaded = deserialize("R", serialize(room), SNAPSHOT_VERSION);
  assert.equal(run(reloaded, "undoBuild", "A").error, undefined);
  assert.equal(reloaded.board.ships[vessel.id].vertexId, mixed);
  assert.equal(reloaded.board.ships[vessel.id].ownerId, "B");
  assert.equal(run(reloaded, "moveShip", "A", { shipId: vessel.id, vertexId: rim }).error, undefined);
});

test("sailing cannot route through full stacks or to a vertex surrounded by land", () => {
  const { room, mixed, rim } = mixedShoreRoom();
  const vessel = ship(room, "A", rim);
  room.turnState.shipSteps[vessel.id] = 6;
  for (const exit of neighbors(room, rim).filter((id) => id !== mixed)) {
    ship(room, "B", exit);
    ship(room, "C", exit);
  }
  assert.match(run(room, "moveShip", "A", { shipId: vessel.id, vertexId: mixed }).error, /no open water route/i);

  const inland = mixedShoreRoom("Sheep");
  const hull = ship(inland.room, "A", inland.rim);
  inland.room.turnState.shipSteps[hull.id] = 6;
  assert.match(
    run(inland.room, "moveShip", "A", { shipId: hull.id, vertexId: inland.mixed }).error,
    /touch water/i,
  );
});

test("ships can build, board, unload and settle where two land hexes meet water", () => {
  const { room, mixed, rim } = mixedShoreRoom();
  phase(room, "Build");
  road(room, "A", mixed, rim);
  assert.equal(run(room, "buildShip", "A", { vertexId: mixed }).error, undefined);
  const [vessel] = Object.values(room.board.ships);
  assert.equal(vessel.vertexId, mixed);
  phase(room, "Action");
  const crew = soldier(room, "A", mixed);
  assert.equal(run(room, "embarkSoldier", "A", { soldierId: crew.id, shipId: vessel.id }).error, undefined);
  assert.equal(crew.aboardShipId, vessel.id);
  room.turnState.soldiersActedThisTurn = [];
  assert.equal(run(room, "disembarkSoldier", "A", { soldierId: crew.id, vertexId: mixed }).error, undefined);
  assert.equal(crew.aboardShipId, null);
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(run(room, "convertShipToSettlement", "A", { shipId: vessel.id, vertexId: mixed }).error, undefined);
  assert.equal(room.board.settlements[room.board.vertices[mixed].settlementId].ownerId, "A");
});

test("every player gets ship steps in their own Action phase", () => {
  const room = freshRoom();
  room.turnMode = { build: "around", action: "around" };
  const [c] = coastPair(room);
  const sh = ship(room, "B", c);
  room.turnState.phase = "Build";
  room.turnState.player = "A";
  room.turnState.offset = 0;
  room.turnState.dicePlayerIndex = 0;
  for (
    let i = 0;
    i < 8 &&
    !(room.turnState.phase === "Action" && room.turnState.player === "B");
    i++
  )
    advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.equal(room.turnState.player, "B");
  assert.equal(room.turnState.shipSteps[sh.id], 4); // ceil(7/2)
});

test("boarding: only from the ship’s own vertex; an empty ship is claimed; a crewed foreign ship is refused", () => {
  const room = freshRoom();
  const [c] = coastPair(room);
  const sh = ship(room, "B", c);
  const away = soldier(
    room,
    "A",
    neighbors(room, c).find(
      (n) => common.landHexCount(room.board, n) >= 1 && n !== c,
    ),
  );
  assert.equal(
    run(room, "embarkSoldier", "A", { soldierId: away.id, shipId: sh.id })
      .error,
    "Soldiers board from the ship’s own vertex",
  );
  const here = soldier(room, "A", c, { stationed: true });
  assert.equal(
    run(room, "embarkSoldier", "A", { soldierId: here.id, shipId: sh.id })
      .error,
    undefined,
  );
  assert.equal(sh.ownerId, "A");
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(sh.ownerId, "B");
  assert.equal(here.aboardShipId, null);
  assert.equal(here.stationed, true);
  soldier(room, "B", c, { aboardShipId: sh.id });
  assert.equal(
    run(room, "embarkSoldier", "A", { soldierId: here.id, shipId: sh.id })
      .error,
    "You can’t board another player’s crewed ship",
  );
});

test("landing only on the ship’s own coast vertex", () => {
  const room = freshRoom();
  const [c, w] = coastPair(room);
  const sh = ship(room, "A", c);
  const t = soldier(room, "A", c, { aboardShipId: sh.id });
  assert.equal(
    run(room, "disembarkSoldier", "A", { soldierId: t.id, vertexId: w }).error,
    "Soldiers land on the ship’s own vertex",
  );
  assert.equal(
    run(room, "disembarkSoldier", "A", { soldierId: t.id, vertexId: c }).error,
    undefined,
  );
  assert.equal(t.aboardShipId, null);
});

test("ship may dock over a settlement: its crew fights from the ship, captures only after landing", () => {
  const room = freshRoom();
  room.players.push({
    id: "sock-D",
    name: "D",
    color: "#e11",
    token: "t-D",
    resources: { Wood: 9, Brick: 9, Sheep: 9, Wheat: 9, Ore: 9 },
    victoryPoints: 0,
    eliminated: false,
    connected: true,
    developmentCards: [],
    freeRoadsLeft: 0,
    devCardsBoughtThisTurn: 0,
  });
  room.turnState.playerOrder.push("D");
  const [c, w] = coastPair(room);
  settlement(room, "B", c);
  soldier(room, "B", c, { owner: "D" });
  const sh = ship(room, "A", w);
  const t = soldier(room, "A", w, { aboardShipId: sh.id });
  room.turnState.shipSteps[sh.id] = 2;
  assert.equal(
    run(room, "moveShip", "A", { shipId: sh.id, vertexId: c }).error,
    undefined,
  );
  assert.equal(t.vertexId, c);
  // Aboard at the ship's own vertex the crew may start the fight...
  assert.equal(
    run(room, "startAttack", "A", { soldierIds: [t.id], targetVertexId: c })
      .error,
    undefined,
  );
  assert.ok(room.battleState);
  // ...while the fight holds the board, nothing else may run.
  assert.equal(
    run(room, "captureSettlement", "A", { soldierId: t.id, vertexId: c })
      .error,
    "A battle is in progress",
  );
  // Once the fight is over, landing still gates the capture (the attack
  // already spent the soldier's action, so the aboard guard is what stops
  // it — not the action gate).
  room.battleState = null;
  room.turnState.soldiersActedThisTurn = room.turnState.soldiersActedThisTurn.filter(
    (id) => id !== t.id,
  );
  assert.equal(
    run(room, "captureSettlement", "A", { soldierId: t.id, vertexId: c })
      .error,
    "Land your troops before capturing",
  );
});

test("ship crews fight each other at a shared vertex", () => {
  const room = freshRoom();
  room.players.push({
    id: "sock-D",
    name: "D",
    color: "#e11",
    token: "t-D",
    resources: { Wood: 9, Brick: 9, Sheep: 9, Wheat: 9, Ore: 9 },
    victoryPoints: 0,
    eliminated: false,
    connected: true,
    developmentCards: [],
    freeRoadsLeft: 0,
    devCardsBoughtThisTurn: 0,
  });
  room.turnState.playerOrder.push("D");
  const [c] = coastPair(room);
  // Two hulls share the coast vertex, each with a cannon aboard — the crew
  // fight from their own ship's vertex.
  const mine = ship(room, "A", c);
  const theirs = ship(room, "D", c);
  const gun = soldier(room, "A", c, { type: "cannon", stationed: true, aboardShipId: mine.id });
  const mate = soldier(room, "A", c, { aboardShipId: mine.id });
  const rivalGun = soldier(room, "D", c, { type: "cannon", stationed: true, aboardShipId: theirs.id });
  const rivalMate = soldier(room, "D", c, { aboardShipId: theirs.id });
  assert.equal(
    run(room, "startAttack", "A", {
      soldierIds: [gun.id, mate.id],
      targetVertexId: c,
      defenderName: "D",
    }).error,
    undefined,
  );
  const battle = room.battleState;
  assert.ok(battle);
  assert.equal(battle.defender, "D");
  assert.deepEqual(
    battle.states.A.soldiers.map((s) => s.soldier.id).sort(),
    [gun.id, mate.id].sort(),
  );
  assert.deepEqual(
    battle.states.D.soldiers.map((s) => s.soldier.id).sort(),
    [rivalGun.id, rivalMate.id].sort(),
  );
  // Every crew member's action is spent by the attack.
  for (const id of [gun.id, mate.id]) {
    assert.ok(room.turnState.soldiersActedThisTurn.includes(id));
  }
  // The fight runs to a round: all four troops roll and pair off, the round
  // resolves — the whole crew, aboard or not, takes part. (Dice are random,
  // so pin them: A rolls 3, D rolls 2 — the rival cannon dies on the lost
  // roll, the battle ends on its own, and A is credited the win.)
  withRoll(3, () => {
    for (const id of [gun.id, mate.id]) {
      assert.equal(run(room, "rollBattleDie", "A", { soldierId: id }).error, undefined);
    }
  });
  withRoll(2, () => {
    for (const id of [rivalGun.id, rivalMate.id]) {
      assert.equal(run(room, "rollBattleDie", "D", { soldierId: id }).error, undefined);
    }
  });
  assert.equal(room.battleState.resolvedRound.length, 2);
  assert.deepEqual(
    room.battleState.resolvedRound.map((p) => p.outcome),
    ["killDefender", "injureDefender"],
  );
  assert.equal(room.battleState.phase, "finished");
});

test("a settlement cannot be built under a ship", () => {
  const room = freshRoom();
  const [c] = coastPair(room);
  ship(room, "B", c);
  const r = common.canBuildSettlementAt(
    room.board,
    { ...room.turnState, phase: "SetUp", placedSettlement: false },
    "A",
    c,
  );
  assert.equal(r.reason, "A ship occupies that vertex");
});

// ── ship conversion ──────────────────────────────────────────────────────
/** Set A's hand to exactly the given resources. */
function give(room, name, resources) {
  P(room, name).resources = resources;
}

const settlementsOf = (room, name) =>
  common.playerSettlementVertexIds(room.board, name);

/**
 * A legal move-and-settle fixture: A's crewed hull anchored on open sea
 * `sea` (landHexCount 0), a clear coast vertex `coast` adjacent to it, and
 * the hand holding only 1 Brick + 1 Wheat. The hull sails onto the coast and
 * settles there. Returns the hull, both crew (one already acted) and the hand.
 */
function sailAndSettleRoom(steps = 1) {
  const room = freshRoom();
  const [coast] = coastPair(room);
  const sea = neighbors(room, coast).find((n) => common.isSeaVertex(room.board, n));
  assert.ok(sea, "coast needs an open-sea neighbor");
  const sh = ship(room, "A", sea);
  const acted = soldier(room, "A", sea, { aboardShipId: sh.id });
  const fresh = soldier(room, "A", sea, { aboardShipId: sh.id, injured: true });
  room.turnState.soldiersActedThisTurn.push(acted.id);
  give(room, "A", { Wood: 0, Brick: 1, Sheep: 0, Wheat: 1, Ore: 0 });
  room.turnState.shipSteps[sh.id] = steps;
  return { room, coast, sea, sh, acted, fresh };
}

/** The conversion's own undo entry (ignoring any entries beneath it). */
const conversionEntry = (room) =>
  room.turnState.undoLog.findLast((e) => e.kind === "convertShipToSettlement");

test("ship conversion: sails with all wind spent, then settles for exactly 1 brick + 1 wheat", () => {
  // Settle from open sea is refused (a ship settles on a coast vertex).
  const { room, coast, sea, sh } = sailAndSettleRoom();
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: sea })
      .error,
    "Ships settle where land meets water",
  );
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    "A ship can only settle on its own vertex",
  );

  // Fresh fixture: sail the hull from open sea onto the clear coast (all
  // wind spent), then settle there.
  const { room: r, coast: c, sea: s, sh: hull, acted: a, fresh: f } = sailAndSettleRoom();
  assert.equal(run(r, "moveShip", "A", { shipId: hull.id, vertexId: c }).error, undefined);
  assert.equal(r.turnState.shipSteps[hull.id], 0);
  assert.equal(hull.vertexId, c);
  const before = { ...P(r, "A").resources };
  const settlementCountBefore = Object.keys(r.board.settlements).length;
  const soldierCountBefore = Object.keys(r.board.soldiers).length;
  assert.equal(
    run(r, "convertShipToSettlement", "A", { shipId: hull.id, vertexId: c })
      .error,
    undefined,
  );
  const settlementId = r.board.vertices[c].settlementId;
  assert.ok(settlementId);
  const settlement = r.board.settlements[settlementId];
  assert.equal(settlement.ownerId, "A");
  assert.equal(settlement.level, "settlement");
  assert.equal(settlement.vertexId, c);
  assert.equal(r.board.ships[hull.id], undefined);
  // Both cards spent, nothing else touched.
  assert.deepEqual(P(r, "A").resources, {
    Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0,
  });
  assert.deepEqual(before, { Wood: 0, Brick: 1, Sheep: 0, Wheat: 1, Ore: 0 });
  // No new soldier; both troops landed keeping ID/owner/type/injury.
  assert.equal(Object.keys(r.board.soldiers).length, soldierCountBefore);
  assert.equal(Object.keys(r.board.settlements).length, settlementCountBefore + 1);
  assert.equal(a.aboardShipId, null);
  assert.equal(a.vertexId, c);
  assert.equal(a.owner, "A");
  assert.equal(a.type, "infantry");
  assert.equal(a.injured, false);
  assert.equal(f.aboardShipId, null);
  assert.equal(f.vertexId, c);
  assert.equal(f.injured, true);
  // Already-acted stays acted; unused stays unused. No road touches the site.
  assert.ok(r.turnState.soldiersActedThisTurn.includes(a.id));
  assert.ok(!r.turnState.soldiersActedThisTurn.includes(f.id));
  assert.equal(
    Object.values(r.board.edges).some(
      (e) => e.roadId && (e.vertexAId === c || e.vertexBId === c),
    ),
    false,
  );
  // The undo entry records the phase and the exact price.
  const entry = conversionEntry(r);
  assert.equal(entry.phase, "Action");
  assert.deepEqual(entry.paidPrice, { Wood: 0, Brick: 1, Sheep: 0, Wheat: 1, Ore: 0 });
  void s;
});

test("ship conversion: undoing restores hull, crew, hand and post-sail wind", () => {
  const { room, coast, sea, sh, acted, fresh } = sailAndSettleRoom();
  // Spend the whole wind sailing from open sea onto the coast, then settle.
  assert.equal(run(room, "moveShip", "A", { shipId: sh.id, vertexId: coast }).error, undefined);
  assert.equal(room.turnState.shipSteps[sh.id], 0);
  assert.equal(sh.vertexId, coast);
  assert.equal(acted.vertexId, coast);
  assert.equal(fresh.vertexId, coast);

  const before = { ...P(room, "A").resources };
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    undefined,
  );
  const settlementId = room.board.vertices[coast].settlementId;
  assert.ok(settlementId);

  // Undo only the conversion: the hull returns at the landing vertex with
  // the crew aboard, the exact hand back, and the settlement gone.
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(room.board.settlements[settlementId], undefined);
  assert.equal(room.board.vertices[coast].settlementId, null);
  const hull = room.board.ships[sh.id];
  assert.ok(hull);
  assert.equal(hull.vertexId, coast);
  assert.equal(hull.ownerId, "A");
  assert.equal(acted.vertexId, coast);
  assert.equal(acted.aboardShipId, sh.id);
  assert.equal(fresh.vertexId, coast);
  assert.equal(fresh.aboardShipId, sh.id);
  assert.deepEqual(P(room, "A").resources, before);
  // The wind the ship had after sailing (zero) is not refunded by the undo.
  assert.equal(room.turnState.shipSteps[sh.id], 0);
  void sea;
});

test("ship conversion: the next player's undo finds nothing", () => {
  // A direct berth conversion (no sailing needed) so the log holds exactly
  // the conversion entry when the turn advances.
  const room = freshRoom();
  const [coast] = coastPair(room);
  const sh = ship(room, "A", coast);
  soldier(room, "A", coast, { aboardShipId: sh.id });
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    undefined,
  );
  assert.ok(room.turnState.undoLog.length > 0);
  advanceTurn(room);
  assert.equal(room.turnState.player, "B");
  assert.equal(room.turnState.undoLog.length, 0);
  assert.equal(run(room, "undoBuild", "B").error, "Nothing to undo");
});

test("ship conversion: an empty ship fails even with friendly troops on foot or aboard another hull", () => {
  const room = freshRoom();
  const [coast] = coastPair(room);
  const sh = ship(room, "A", coast);
  soldier(room, "A", coast); // friendly on foot at the same vertex
  const other = ship(room, "A", coast);
  soldier(room, "A", coast, { aboardShipId: other.id }); // another hull's crew
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    "At least one troop must be aboard to settle the ship",
  );
});

test("ship conversion: a Cannon-only crew fails while stationed and succeeds after unstation", () => {
  const room = freshRoom();
  const [coast] = coastPair(room);
  const sh = ship(room, "A", coast);
  const gun = soldier(room, "A", coast, {
    type: "cannon",
    stationed: true,
    aboardShipId: sh.id,
  });
  // A rival hull and its embarked troop share the vertex: unmodified.
  const rival = ship(room, "B", coast);
  const rivalCrew = soldier(room, "B", coast, { aboardShipId: rival.id });

  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    "Unstation the cannon aboard before settling the ship",
  );
  assert.equal(run(room, "unstationCannon", "A", { soldierId: gun.id }).error, undefined);
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    undefined,
  );
  assert.equal(rival.vertexId, coast);
  assert.equal(rival.ownerId, "B");
  assert.equal(rivalCrew.aboardShipId, rival.id);
  assert.equal(rivalCrew.vertexId, coast);
});

test("ship conversion: a rival troop on foot blocks even when the hull could otherwise settle", () => {
  const room = freshRoom();
  const [coast] = coastPair(room);
  const sh = ship(room, "A", coast);
  soldier(room, "A", coast, { aboardShipId: sh.id });
  soldier(room, "B", coast); // enemy on land at the landing site
  assert.equal(
    run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error,
    "Enemy troops occupy this shore vertex",
  );
  // The hull and its crew are untouched.
  assert.equal(room.board.ships[sh.id]?.vertexId, coast);
  assert.equal(Object.values(room.board.soldiers).find((s) => s.aboardShipId === sh.id).aboardShipId, sh.id);
});

test("ship conversion: refuses Build phase, wrong actor, ships disabled, wrong vertex, occupied slot, cap, adjacent building, missing price", () => {
  const buildCase = () => {
    const room = freshRoom();
    phase(room, "Build");
    const [coast] = coastPair(room);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(buildCase(), "Ships can only settle in the Action phase");

  const actorCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "B", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(actorCase(), "Not your turn");

  const disabledCase = () => {
    const room = freshRoom();
    room.shipsEnabled = false;
    const [coast] = coastPair(room);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(disabledCase(), "Ships are disabled in this game");

  // Sea at the ship's own spot: the hull must sit on a coast vertex.
  const seaCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    const sea = neighbors(room, coast).find((n) => common.isSeaVertex(room.board, n));
    assert.ok(sea, "need a sea neighbor");
    const sh = ship(room, "A", sea);
    soldier(room, "A", sea, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: sea })
      .error;
  };
  assert.equal(seaCase(), "Ships settle where land meets water");

  // A different adjacent coast vertex is refused (exact-hull rule).
  const adjacentCase = () => {
    const room = freshRoom();
    const [coast, water] = coastPair(room);
    const sh = ship(room, "A", water);
    soldier(room, "A", water, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(adjacentCase(), "A ship can only settle on its own vertex");

  // Occupied building slot.
  const occupiedCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    settlement(room, "B", coast);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(occupiedCase(), "Vertex already occupied");

  // Settlement cap reached: five distant settlements, then the hull.
  const capCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    const taken = new Set([coast]);
    // Grow a distance-rule-legal set: each new settlement must not touch an
    // existing one's vertex through a shared edge.
    const add = (v) => {
      settlement(room, "A", v);
      taken.add(v);
      return settlementsOf(room, "A").length;
    };
    let count = 0;
    for (const v of vertices(room, (x) => !taken.has(x))) {
      const near = neighbors(room, v).some((n) => taken.has(n));
      if (near) continue;
      count = add(v);
      if (count >= 5) break;
    }
    assert.equal(count, 5);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(capCase(), "You already have the maximum 5 settlements (including cities)");

  // Adjacent building (distance rule).
  const adjacentBuildingCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    const neighbor = neighbors(room, coast).find((n) => common.isCoastVertex(room.board, n));
    assert.ok(neighbor, "need an adjacent coast vertex");
    settlement(room, "B", neighbor);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(adjacentBuildingCase(), "Too close to an existing settlement");

  // Missing Brick — Ore in hand proves the old recipe no longer works.
  const missingBrickCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    give(room, "A", { Wood: 0, Brick: 0, Sheep: 0, Wheat: 1, Ore: 1 });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(missingBrickCase(), "Not enough resources (1 brick, 1 wheat)");

  // Missing Wheat.
  const missingWheatCase = () => {
    const room = freshRoom();
    const [coast] = coastPair(room);
    const sh = ship(room, "A", coast);
    soldier(room, "A", coast, { aboardShipId: sh.id });
    give(room, "A", { Wood: 0, Brick: 1, Sheep: 0, Wheat: 0, Ore: 0 });
    return run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast })
      .error;
  };
  assert.equal(missingWheatCase(), "Not enough resources (1 brick, 1 wheat)");
});

test("ship conversion: round-trips through a snapshot and undoes on the reloaded room", () => {
  const { room, coast, sea, sh, acted, fresh } = sailAndSettleRoom();
  // Sail from open sea onto the coast (all wind spent), then settle.
  assert.equal(run(room, "moveShip", "A", { shipId: sh.id, vertexId: coast }).error, undefined);
  assert.equal(room.turnState.shipSteps[sh.id], 0);
  assert.equal(run(room, "convertShipToSettlement", "A", { shipId: sh.id, vertexId: coast }).error, undefined);
  const settlementId = room.board.vertices[coast].settlementId;
  assert.ok(settlementId);
  const before = { ...P(room, "A").resources };

  const reloaded = deserialize("R", serialize(room), SNAPSHOT_VERSION);
  assert.equal(reloaded.board.ships[sh.id], undefined);
  assert.equal(reloaded.board.vertices[coast].settlementId, settlementId);
  assert.equal(reloaded.board.settlements[settlementId].ownerId, "A");
  assert.equal(reloaded.board.soldiers[acted.id].aboardShipId, null);
  assert.equal(reloaded.board.soldiers[fresh.id].aboardShipId, null);

  // The observable reversal on the reloaded room.
  assert.deepEqual(P(reloaded, "A").resources, before);
  assert.equal(run(reloaded, "undoBuild", "A").error, undefined);
  const hull = reloaded.board.ships[sh.id];
  assert.ok(hull);
  assert.equal(hull.vertexId, coast);
  assert.equal(reloaded.board.settlements[settlementId], undefined);
  assert.equal(reloaded.board.vertices[coast].settlementId, null);
  assert.equal(reloaded.board.soldiers[acted.id].aboardShipId, sh.id);
  assert.equal(reloaded.board.soldiers[acted.id].vertexId, coast);
  assert.equal(reloaded.board.soldiers[fresh.id].aboardShipId, sh.id);
  // Refunded back to the pre-conversion hand.
  assert.deepEqual(P(reloaded, "A").resources, { Wood: 0, Brick: 1, Sheep: 0, Wheat: 1, Ore: 0 });
  void sea;
});

test("ship conversion: a v5 snapshot's Build-phase conversion undoes with the old wheat + ore refund", () => {
  // Build a v5-shaped room: an adjacent-target conversion at the top of a
  // Build-phase log, an unrelated entry beneath it, a post-payment hand.
  const room = freshRoom();
  phase(room, "Build");
  const [coast, water] = coastPair(room);
  const vessel = ship(room, "A", water);
  const crew = soldier(room, "A", water, { aboardShipId: vessel.id });
  // Post-payment hand: the old recipe (1 wheat + 1 ore) already spent —
  // the hand holds 9 of each minus the 1 wheat + 1 ore paid.
  give(room, "A", { Wood: 9, Brick: 9, Sheep: 9, Wheat: 8, Ore: 8 });
  const settlementId = nid("st");
  room.board.settlements[settlementId] = {
    id: settlementId, vertexId: coast, ownerId: "A", level: "settlement", builtAt: 0,
  };
  room.board.vertices[coast].settlementId = settlementId;
  delete room.board.ships[vessel.id];
  crew.vertexId = coast;
  crew.aboardShipId = null;
  crew.stationed = false;
  // Unrelated entry beneath the conversion (a recruit, undone in Build).
  const recruit = soldier(room, "A", water);
  room.turnState.undoLog.push({ kind: "buildSettlement", settlementId: nid("st2"), soldierId: recruit.id, vertexId: water, paid: false });
  room.turnState.undoLog.push({
    kind: "convertShipToSettlement",
    shipId: vessel.id,
    settlementId,
    vertexId: coast,
    troopIds: [crew.id],
    stationedTroopIds: [],
    shipVertexId: water,
  });

  const json = serialize(room);
  const reloaded = deserialize("R", json, 5);
  assert.equal(run(reloaded, "undoBuild", "A").error, undefined);
  // Restored at the old origin, exact refund of 1 wheat + 1 ore, no brick.
  const hull = reloaded.board.ships[vessel.id];
  assert.ok(hull);
  assert.equal(hull.vertexId, water);
  assert.equal(reloaded.board.settlements[settlementId], undefined);
  assert.equal(reloaded.board.vertices[coast].settlementId, null);
  assert.equal(reloaded.board.soldiers[crew.id].aboardShipId, vessel.id);
  assert.equal(reloaded.board.soldiers[crew.id].vertexId, water);
  // Refunded exactly 1 wheat + 1 ore back onto the post-payment hand.
  assert.deepEqual(P(reloaded, "A").resources, { Wood: 9, Brick: 9, Sheep: 9, Wheat: 9, Ore: 9 });
  // The unrelated entry beneath is untouched (only the conversion was popped).
  assert.equal(reloaded.turnState.undoLog.length, 1);
  assert.equal(reloaded.turnState.undoLog[0].kind, "buildSettlement");
});

test("undoing a ship move leaves troops that have since left the ship where they are", () => {
  const room = freshRoom();
  const [c, w] = coastPair(room);
  const sh = ship(room, "A", w);
  const t = soldier(room, "A", w, { aboardShipId: sh.id });
  room.turnState.shipSteps[sh.id] = 2;
  run(room, "moveShip", "A", { shipId: sh.id, vertexId: c });
  t.aboardShipId = null; // left the ship (e.g. stepped off after a battle)
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(sh.vertexId, w);
  assert.equal(t.vertexId, c);
});

test("a Knight spawned where your troops are all aboard joins them aboard", () => {
  const room = freshRoom();
  const [c] = coastPair(room);
  const sh = ship(room, "A", c);
  soldier(room, "A", c, { aboardShipId: sh.id });
  P(room, "A").developmentCards = ["knight"];
  room.devCardChoice = {
    player: "A",
    card: "knight",
    cardIndex: 0,
    spawn: true,
  };
  assert.equal(
    run(room, "knightSpawnSoldier", "A", { vertexId: c }).error,
    undefined,
  );
  const spawned = Object.values(room.board.soldiers).filter(
    (s) => s.vertexId === c && s.owner === "A",
  );
  assert.ok(spawned.every((s) => s.aboardShipId === sh.id));
});

test("dev preset stages no soldiers on foot at sea", async () => {
  const { applyDevPreset } = await import("../dist/devPreset.js");
  const room = freshRoom();
  room.board.soldiers = {};
  room.board.settlements = {};
  room.board.roads = {};
  for (const v of Object.values(room.board.vertices)) v.settlementId = null;
  for (const e of Object.values(room.board.edges)) e.roadId = null;
  const log = console.log;
  console.log = () => {};
  applyDevPreset(room);
  console.log = log;
  const atSea = Object.values(room.board.soldiers).filter(
    (s) =>
      s.aboardShipId === null &&
      common.landHexCount(room.board, s.vertexId) === 0,
  );
  assert.deepEqual(atSea, []);
});

// ── capture spread ──────────────────────────────────────────────────────
function captureCase(build) {
  const room = freshRoom();
  const ctx = build(room);
  const s = soldier(room, "A", ctx.captured);
  assert.equal(
    run(room, "captureSettlement", "A", {
      soldierId: s.id,
      vertexId: ctx.captured,
    }).error,
    undefined,
  );
  return ctx;
}

test("capture: a chain to a dead end transfers, walls included", () => {
  const { r1, w, r2 } = captureCase((room) => {
    const [a, b, c, d] = inlandPath(room, 4);
    settlement(room, "B", a);
    return {
      captured: a,
      r1: road(room, "B", a, b),
      w: road(room, "B", b, c, true),
      r2: road(room, "B", c, d),
    };
  });
  assert.deepEqual([r1.ownerId, w.ownerId, r2.ownerId], ["A", "A", "A"]);
  assert.equal(w.isWall, true);
});

test("capture: a chain reaching another player’s building keeps its owners", () => {
  const { r1, w, r2 } = captureCase((room) => {
    const [a, b, c, d] = inlandPath(room, 4);
    settlement(room, "B", a);
    settlement(room, "C", d);
    return {
      captured: a,
      r1: road(room, "B", a, b),
      w: road(room, "C", b, c, true),
      r2: road(room, "C", c, d),
    };
  });
  assert.deepEqual([r1.ownerId, w.ownerId, r2.ownerId], ["B", "C", "C"]);
});

test("capture: a bystander’s road between the captured settlement and a dead end transfers", () => {
  const { r } = captureCase((room) => {
    const [a, b] = inlandPath(room, 2);
    settlement(room, "B", a);
    return { captured: a, r: road(room, "C", a, b) };
  });
  assert.equal(r.ownerId, "A");
});

test("capture: a fork is judged per branch", () => {
  const { trunk, dead, toC } = captureCase((room) => {
    const land = (v) => common.landHexCount(room.board, v) >= 2;
    const x = vertices(
      room,
      (v) => land(v) && neighbors(room, v).filter(land).length === 3,
    )[0];
    const [s, u, l] = neighbors(room, x).filter(land);
    const lEnd = neighbors(room, l).find(
      (n) =>
        n !== x &&
        land(n) &&
        !neighbors(room, n).includes(s) &&
        !neighbors(room, n).includes(u),
    );
    settlement(room, "B", s);
    settlement(room, "C", lEnd);
    return {
      captured: s,
      trunk: road(room, "B", s, x),
      dead: road(room, "B", x, u),
      toC: road(room, "B", x, l),
      toC2: road(room, "B", l, lEnd),
    };
  });
  assert.deepEqual([trunk.ownerId, dead.ownerId, toC.ownerId], ["A", "A", "B"]);
});

// ── roads ───────────────────────────────────────────────────────────────
test("building and undoing a road leaves the board’s edge adjacency intact", () => {
  const room = freshRoom();
  phase(room, "Build");
  const [a, b] = inlandPath(room, 2);
  settlement(room, "A", a);
  const edge = edgeBetween(room, a, b);
  const before = JSON.stringify([
    room.board.vertices[a].roadIds,
    room.board.vertices[b].roadIds,
  ]);
  assert.equal(
    run(room, "buildRoad", "A", { edgeId: edge.id }).error,
    undefined,
  );
  assert.equal(
    JSON.stringify([
      room.board.vertices[a].roadIds,
      room.board.vertices[b].roadIds,
    ]),
    before,
  );
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(
    JSON.stringify([
      room.board.vertices[a].roadIds,
      room.board.vertices[b].roadIds,
    ]),
    before,
  );
  assert.equal(edge.roadId, null);
});

test("snapshot v2 → v3 strips stray road ids from vertex.roadIds and drops the undo log", () => {
  const room = freshRoom();
  const v = Object.values(room.board.vertices)[0];
  v.roadIds.push("r_stray");
  room.turnState.undoLog = [
    { kind: "moveSoldier", soldierId: "x", originalVertexId: "y" },
  ];
  const out = migrate(JSON.parse(JSON.stringify(room)), 2);
  assert.ok(!out.board.vertices[v.id].roadIds.includes("r_stray"));
  assert.deepEqual(out.turnState.undoLog, []);
});

test("snapshot v7 → v8 backfills originalOwner and drops the battlesWon counter", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  const legacy = settlement(room, "B", a);
  delete legacy.originalOwner;
  room.battlesWon = { A: 3 };
  const out = migrate(JSON.parse(JSON.stringify(room)), 7);
  assert.equal(out.board.settlements[legacy.id].originalOwner, "B", "legacy buildings take their owner as builder");
  assert.equal("battlesWon" in out, false, "the old counter is gone");
});

test("resuming a v6 Action phase cannot undo potentially pre-combat movement", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  road(room, "A", a, b);
  const walker = soldier(room, "A", a);
  assert.equal(run(room, "moveSoldier", "A", { soldierId: walker.id, targetVertexId: b }).error, undefined);

  const reloaded = deserialize("R", serialize(room), 6);
  assert.equal(run(reloaded, "undoBuild", "A").error, "Nothing to undo");
  assert.equal(reloaded.board.soldiers[walker.id].vertexId, b);
});

test("a saved v3 battle keeps the opponents from its last resolved round", () => {
  const room = freshRoom();
  const [vertexId] = inlandPath(room, 2);
  const a = soldier(room, "A", vertexId);
  const d1 = soldier(room, "B", vertexId, { type: "cannon", stationed: true });
  const d6 = soldier(room, "B", vertexId, { type: "cannon", stationed: true });
  room.battleState = {
    attacker: "A", defender: "B", vertexId, round: 1, phase: "repositioning",
    states: {
      A: { soldiers: [{ soldier: a, rollNum: 5, injured: true, dead: false }] },
      B: { soldiers: [d1, d6].map((troop, i) => ({ soldier: troop, rollNum: i ? 6 : 1, injured: false, dead: false })) },
    },
  };
  const resumed = migrate(JSON.parse(JSON.stringify(room)), 3);
  assert.deepEqual(resumed.battleState.resolvedRound, [
    { attackerId: a.id, defenderId: d6.id, outcome: "injureAttacker" },
  ]);
});

// ── The Admiral ─────────────────────────────────────────────────────────
const bonuses = (room) => {
  common.applyBonuses(room);
  return room.bonuses;
};
/** Keep players alive: one settlement + one soldier each, inland. */
function keepAlive(room) {
  const path = inlandPath(room, 6);
  settlement(room, "A", path[0]);
  soldier(room, "A", path[0]);
  settlement(room, "B", path[1]);
  soldier(room, "B", path[1]);
  settlement(room, "C", path[2]);
  soldier(room, "C", path[2]);
  return path;
}

test("The Admiral: strictly most ships at ≥3; ties keep the holder", () => {
  const room = freshRoom();
  keepAlive(room);
  const [c, w] = coastPair(room);
  const other = vertices(
    room,
    (v) => common.isWaterVertex(room.board, v) && v !== c && v !== w,
  );
  for (const v of other.slice(0, 3)) ship(room, "A", v);
  for (const v of other.slice(3, 5)) ship(room, "B", v);
  let b = bonuses(room);
  assert.equal(b.hasAdmiral["A"], true);
  assert.equal(b.fleetSize["A"], 3);
  assert.equal(b.fleetSize["B"], 2);
  const vp = P(room, "A").victoryPoints;
  // A rival tying the top fleet doesn't take the title.
  ship(room, "B", other[5]);
  b = bonuses(room);
  assert.equal(b.hasAdmiral["A"], true);
  // A rival strictly exceeding it does.
  ship(room, "B", other[6]);
  b = bonuses(room);
  assert.equal(b.hasAdmiral["B"], true);
  assert.equal(b.hasAdmiral["A"], false);
  // VP: A loses the Admiral point, B gains it.
  assert.equal(P(room, "A").victoryPoints, vp - 1); // Admiral point left with the title
  // Below 3 ships, nobody is Admiral.
  for (const id of Object.keys(room.board.ships)) delete room.board.ships[id];
  ship(room, "B", other[7]);
  ship(room, "B", other[8]); // B leads 2-0-0 — under the minimum
  b = bonuses(room);
  assert.ok(!b.hasAdmiral["A"] && !b.hasAdmiral["B"]);
});

test("The Admiral: an eliminated player’s ships count for nobody", () => {
  const room = freshRoom();
  keepAlive(room);
  const other = vertices(room, (v) => common.isWaterVertex(room.board, v));
  for (const v of other.slice(0, 3)) ship(room, "C", v); // C leads 3-0-0
  for (const v of other.slice(3, 5)) ship(room, "A", v); // A has 2
  let b = bonuses(room);
  assert.equal(b.hasAdmiral["C"], true);
  // Knock C out: no settlements and no soldiers → their ships are dead weight.
  for (const s of Object.values(room.board.settlements))
    if (s.ownerId === "C") delete room.board.settlements[s.id];
  for (const s of Object.values(room.board.soldiers))
    if (s.owner === "C") delete room.board.soldiers[s.id];
  for (const v of Object.values(room.board.vertices))
    if (v.settlementId && !room.board.settlements[v.settlementId])
      v.settlementId = null;
  b = bonuses(room);
  assert.equal(b.hasAdmiral["C"], false);
  assert.equal(b.fleetSize["C"], 0);
  assert.ok(!b.hasAdmiral["A"]); // A needs a third ship
  ship(room, "A", other[5]);
  b = bonuses(room);
  assert.equal(b.hasAdmiral["A"], true);
});

test("The Admiral: no holder when ships are disabled", () => {
  const room = freshRoom();
  keepAlive(room);
  const other = vertices(room, (v) => common.isWaterVertex(room.board, v));
  for (const v of other.slice(0, 3)) ship(room, "A", v);
  room.shipsEnabled = false;
  const b = bonuses(room);
  assert.ok(!b.hasAdmiral["A"]);
  assert.equal(b.fleetSize["A"], 0);
});

test("The Admiral’s ships get +1 sail step when an Action phase opens", () => {
  const room = freshRoom();
  keepAlive(room);
  const [c, w] = coastPair(room);
  const other = vertices(
    room,
    (v) => common.isWaterVertex(room.board, v) && v !== c && v !== w,
  );
  const mine = ship(room, "A", c);
  ship(room, "A", other[0]);
  ship(room, "A", other[1]);
  const rival = ship(room, "B", w);
  common.applyBonuses(room);
  assert.equal(room.bonuses.hasAdmiral["A"], true);
  room.turnState.dicePlayerIndex = 0;
  for (
    let i = 0;
    i < 8 &&
    !(room.turnState.phase === "Action" && room.turnState.player === "B");
    i++
  )
    advanceTurn(room);
  assert.equal(room.turnState.shipSteps[mine.id], 5); // ceil(7/2) + 1
  assert.equal(room.turnState.shipSteps[rival.id], 4); // no bonus for B's ship
});

test("undoing a sail restores wind granted before the Admiral title changes hands", () => {
  const room = freshRoom();
  keepAlive(room);
  const [c, w] = coastPair(room);
  const sh = ship(room, "A", c);
  const third = vertices(
    room,
    (v) => common.isWaterVertex(room.board, v) && v !== c && v !== w,
  );
  const lost = ship(room, "A", third[0]);
  ship(room, "A", third[1]);
  common.applyBonuses(room);
  room.turnState.shipSteps[sh.id] = 5; // as granted: ceil(7/2) + 1
  assert.equal(
    run(room, "moveShip", "A", { shipId: sh.id, vertexId: w }).error,
    undefined,
  );
  assert.equal(room.turnState.shipSteps[sh.id], 0);
  delete room.board.ships[lost.id];
  common.applyBonuses(room);
  assert.ok(!room.bonuses.hasAdmiral.A);
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(room.turnState.shipSteps[sh.id], 5);
});

// ── The Great Wall ──────────────────────────────────────────────────────
/** A run of `length` edge-linked vertices avoiding `used` (greedy DFS). */
function chainPath(room, length, used = new Set()) {
  for (const start of vertices(room, () => true)) {
    if (used.has(start)) continue;
    const go = (path) => {
      if (path.length === length) return path;
      for (const n of neighbors(room, path.at(-1))) {
        if (used.has(n) || path.includes(n)) continue;
        const out = go([...path, n]);
        if (out) return out;
      }
      return null;
    };
    const out = go([start]);
    if (out) return out;
  }
  throw new Error("no chain path");
}

test("The Great Wall: longest wall run ≥3; enemy settlements sever; ties keep the holder", () => {
  const room = freshRoom();
  const seed = new Set(keepAlive(room));
  const pa = chainPath(room, 4, seed);
  const used = new Set([...seed, ...pa]);
  const pb = chainPath(room, 5, used);
  // A's run of 3: pa[0]-pa[1]-pa[2]-pa[3].
  road(room, "A", pa[0], pa[1], true);
  road(room, "A", pa[1], pa[2], true);
  road(room, "A", pa[2], pa[3], true);
  let b = bonuses(room);
  assert.equal(b.hasGreatWall["A"], true);
  assert.equal(b.wallRun["A"], 3);
  const vp = P(room, "A").victoryPoints;
  // B's walls on the two links either side of A's settlement on pb[2]:
  // two runs of 2 — the enemy building severs, so B can't reach 3.
  settlement(room, "A", pb[2]);
  road(room, "B", pb[0], pb[1], true);
  road(room, "B", pb[1], pb[2], true);
  road(room, "B", pb[2], pb[3], true);
  road(room, "B", pb[3], pb[4], true);
  b = bonuses(room);
  assert.equal(b.wallRun["B"], 2);
  assert.equal(b.hasGreatWall["A"], true);
  // B extends to a clean run of 3 elsewhere: tied 3-3, the holder stays.
  const pb2 = chainPath(room, 4, new Set([...used, ...pb]));
  road(room, "B", pb2[0], pb2[1], true);
  road(room, "B", pb2[1], pb2[2], true);
  road(room, "B", pb2[2], pb2[3], true);
  b = bonuses(room);
  assert.equal(b.wallRun["B"], 3);
  assert.equal(b.hasGreatWall["A"], true);
  // A detached wall still counts toward A's run only — extend B to 4 → title moves.
  road(room, "B", pb2[3], neighbors(room, pb2[3]).find((n) => !pb2.includes(n) && !used.has(n) && !pb2.includes(n)), true);
  b = bonuses(room);
  assert.equal(b.hasGreatWall["B"], true);
  assert.equal(b.hasGreatWall["A"], false);
  assert.equal(P(room, "A").victoryPoints, vp); // −1 Great Wall, +1 for the settlement at pb[2]
});

test("The Great Wall buff: the holder's walls need 5+ to breach", () => {
  const room = freshRoom();
  const seed = new Set(keepAlive(room));
  const pa = chainPath(room, 4, seed);
  road(room, "A", pa[0], pa[1], true);
  road(room, "A", pa[1], pa[2], true);
  road(room, "A", pa[2], pa[3], true);
  // A detached wall far from the run — still buffed ("all their walls").
  const pc = chainPath(room, 2, new Set([...seed, ...pa]));
  const detached = road(room, "A", pc[0], pc[1], true);
  bonuses(room);
  assert.equal(room.bonuses.hasGreatWall["A"], true);
  // B's stationed cannon shoots the detached wall: a 4 misses, a 5 breaches.
  phase(room, "Action", "B");
  const cannon = soldier(room, "B", pc[0], { type: "cannon", stationed: true });
  const edge = edgeBetween(room, pc[0], pc[1]);
  assert.equal(
    run(room, "cannonAttackWall", "B", { soldierId: cannon.id, edgeId: edge.id }).error,
    undefined,
  );
  assert.equal(
    withRoll(4, () => run(room, "rollWallShot", "B")).error,
    undefined,
  );
  assert.equal(room.board.roads[detached.id].isWall, true); // held
  room.turnState.soldiersActedThisTurn = [];
  room.cannonShot = null;
  assert.equal(
    run(room, "cannonAttackWall", "B", { soldierId: cannon.id, edgeId: edge.id }).error,
    undefined,
  );
  assert.equal(
    withRoll(5, () => run(room, "rollWallShot", "B")).error,
    undefined,
  );
  assert.equal(room.board.roads[detached.id].isWall, false); // breached on 5+
});

test("a ship carries at most 4 slots — a cannon takes 2", () => {
  const room = freshRoom();
  const [c] = coastPair(room);
  const sh = ship(room, "A", c);
  // Four infantry fill the ship.
  for (let i = 0; i < 4; i++) soldier(room, "A", c, { aboardShipId: sh.id });
  const fifth = soldier(room, "A", c);
  assert.equal(
    run(room, "embarkSoldier", "A", { soldierId: fifth.id, shipId: sh.id })
      .error,
    "The ship is full (4/4 slots; a cannon takes 2)",
  );
  // Disembark one infantry (3 slots used): a cannon still needs 2, so it is
  // refused — one free slot is not enough.
  room.turnState.soldiersActedThisTurn = [];
  const one = Object.values(room.board.soldiers).find(
    (s) => s.aboardShipId === sh.id && s.type === "infantry",
  );
  run(room, "disembarkSoldier", "A", { soldierId: one.id, vertexId: c });
  room.turnState.soldiersActedThisTurn = [];
  const cannon = soldier(room, "A", c, { type: "cannon" });
  assert.equal(
    run(room, "embarkSoldier", "A", { soldierId: cannon.id, shipId: sh.id })
      .error,
    "The ship is full (3/4 slots; a cannon takes 2)",
  );
  // Disembark the cannon, then disembark one more infantry (2 slots used):
  // a cannon now fits (2 + 2 = 4).
  room.turnState.soldiersActedThisTurn = [];
  run(room, "disembarkSoldier", "A", { soldierId: cannon.id, vertexId: c });
  room.turnState.soldiersActedThisTurn = [];
  const two = Object.values(room.board.soldiers).find(
    (s) => s.aboardShipId === sh.id && s.type === "infantry",
  );
  run(room, "disembarkSoldier", "A", { soldierId: two.id, vertexId: c });
  room.turnState.soldiersActedThisTurn = [];
  const cannon2 = soldier(room, "A", c, { type: "cannon" });
  assert.equal(
    run(room, "embarkSoldier", "A", { soldierId: cannon2.id, shipId: sh.id })
      .error,
    undefined,
  );
});

test("a stationed cannon aboard blocks sailing and settling", () => {
  const room = freshRoom();
  const [c, w] = coastPair(room);
  const sh = ship(room, "A", w);
  const cannon = soldier(room, "A", w, {
    type: "cannon",
    stationed: true,
    aboardShipId: sh.id,
  });
  room.turnState.shipSteps[sh.id] = 2;
  assert.equal(
    run(room, "moveShip", "A", { shipId: sh.id, vertexId: c }).error,
    "Unstation the cannon aboard before moving the ship",
  );
  // Unstationing frees the ship.
  assert.equal(run(room, "unstationCannon", "A", { soldierId: cannon.id }).error, undefined);
  assert.equal(
    run(room, "moveShip", "A", { shipId: sh.id, vertexId: c }).error,
    undefined,
  );
});

// ── ship stacks (multiple ships sharing one water vertex) ────────────────

test("ships stack: sailing into a vertex a rival hull sits on is legal below the cap", () => {
  const room = freshRoom();
  const [c, w] = coastPair(room);
  const mine = ship(room, "A", w);
  const rival = ship(room, "B", c);
  room.turnState.shipSteps[mine.id] = 4;
  // c holds a rival hull and is one hop from w — the move used to be refused.
  assert.equal(
    run(room, "moveShip", "A", { shipId: mine.id, vertexId: c }).error,
    undefined,
  );
  assert.equal(mine.vertexId, c);
  assert.equal(rival.vertexId, c); // the rival stayed put, docked alongside
});

test("a stack of two is the ceiling — the third ship is refused to build and to sail into", () => {
  const room = freshRoom();
  const [c, w] = coastPair(room);
  for (let i = 0; i < common.MAX_SHIPS_PER_VERTEX; i++) ship(room, "B", c);
  // Build: refused once the vertex holds the cap (and it is A's Build phase).
  phase(room, "Build", "A");
  const build = run(room, "buildShip", "A", { vertexId: c });
  assert.match(build.error, /vertex is full \(\d+ ships\)/);
  // Sail-in: refused for the same reason.
  phase(room, "Action", "A");
  const sailor = ship(room, "A", w);
  room.turnState.shipSteps[sailor.id] = 4;
  const sail = run(room, "moveShip", "A", { shipId: sailor.id, vertexId: c });
  assert.match(sail.error, /vertex is full \(\d+ ships\)/);
});

test("a ship settles on its own vertex even when a rival hull is stacked there", () => {
  const room = freshRoom();
  const [c] = coastPair(room);
  // A rival hull and its crew share the ship's own coast vertex.
  const mine = ship(room, "A", c);
  soldier(room, "A", c, { aboardShipId: mine.id });
  ship(room, "B", c);
  soldier(room, "B", c, { aboardShipId: `${mine.id}-rival` });
  phase(room, "Action", "A");
  const check = common.canConvertShipToSettlement(room, P(room, "A"), mine.id, c);
  assert.equal(check.allowed, true, check.reason ?? "");
});

test("the dev preset stages a rival ship stack on one vertex", () => {
  const room = freshRoom();
  room.shipsEnabled = true;
  room.cannonsEnabled = true;
  room.wallsEnabled = true;
  applyDevPreset(room);
  const byVertex = new Map();
  for (const s of Object.values(room.board.ships)) {
    const arr = byVertex.get(s.vertexId) ?? [];
    arr.push(s);
    byVertex.set(s.vertexId, arr);
  }
  const stacked = [...byVertex.values()].find((list) => list.length > 1);
  assert.ok(stacked, "expected at least one vertex holding more than one ship");
  // The stack is a rival stack: two different owners share the vertex.
  assert.ok(
    new Set(stacked.map((s) => s.ownerId)).size > 1,
    "expected the stack to hold ships of different owners",
  );
  // And it respects the cap.
  assert.ok(stacked.length <= common.MAX_SHIPS_PER_VERTEX);
});

// ── soldiers disabled ───────────────────────────────────────────────────
test("a disabled game builds settlements with no garrison, and undo refunds it", () => {
  const room = freshRoom();
  room.soldiersEnabled = false;
  const [v, w] = inlandPath(room, 2);
  phase(room, "Build", "A");
  // Build phase requires the corner to touch one of your roads.
  road(room, "A", v, w);
  const a = P(room, "A");
  const before = { ...a.resources };

  assert.equal(run(room, "buildSettlement", "A", { vertexId: v }).error, undefined);
  equalSoldiers(room, 0);
  assert.deepEqual(a.resources, common.subtractPrice(before, common.SettlementPrice));

  // The undo entry carries no soldier, and reversing it refunds the settlement
  // without touching any troop bookkeeping.
  const entry = room.turnState.undoLog.at(-1);
  assert.equal(entry.kind, "buildSettlement");
  assert.equal(entry.soldierId, undefined);
  const actedBefore = room.turnState.soldiersActedThisTurn.length;
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  equalSoldiers(room, 0);
  assert.deepEqual(a.resources, before);
  assert.equal(room.turnState.soldiersActedThisTurn.length, actedBefore);
  assert.equal(room.board.settlements[room.board.vertices[v].settlementId], undefined);

  // Same for a setup city: two garrisons become none, and the road still
  // completes the setup turn.
  phase(room, "SetUp", "A");
  room.turnState.placedSettlement = false;
  room.turnState.placedRoad = false;
  room.setupCities = 1;
  assert.equal(
    run(room, "buildSettlement", "A", { vertexId: w, asCity: true }).error,
    undefined,
  );
  equalSoldiers(room, 0);
  const cityEntry = room.turnState.undoLog.at(-1);
  assert.equal(cityEntry.kind, "buildSettlement");
  assert.equal(cityEntry.soldierId, undefined);
});

test("a disabled game upgrades to a city with no extra garrison", () => {
  const room = freshRoom();
  room.soldiersEnabled = false;
  const [v] = inlandPath(room, 1);
  const st = settlement(room, "A", v);
  phase(room, "Build", "A");
  const before = { ...P(room, "A").resources };

  assert.equal(run(room, "upgradeSettlementToCity", "A", { vertexId: v }).error, undefined);
  equalSoldiers(room, 0);
  assert.equal(st.level, "city");
  assert.deepEqual(P(room, "A").resources, common.subtractPrice(before, common.CityPrice));

  const entry = room.turnState.undoLog.at(-1);
  assert.equal(entry.kind, "upgradeCity");
  assert.equal(entry.soldierId, undefined);
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  equalSoldiers(room, 0);
  assert.deepEqual(P(room, "A").resources, before);
  assert.equal(st.level, "settlement");
});

test("a disabled game refuses to recruit and never takes the payment", () => {
  const room = freshRoom();
  room.soldiersEnabled = false;
  const [v] = inlandPath(room, 1);
  settlement(room, "A", v);
  phase(room, "Action", "A");
  const before = { ...P(room, "A").resources };

  const result = run(room, "recruitSoldier", "A", { vertexId: v });
  assert.equal(result.error, common.SOLDIERS_DISABLED);
  equalSoldiers(room, 0);
  assert.deepEqual(P(room, "A").resources, before);
});

test("a disabled game refuses a Knight spawn before the card is spent", () => {
  const room = freshRoom();
  room.soldiersEnabled = false;
  const [c] = coastPair(room);
  soldier(room, "A", c);
  P(room, "A").developmentCards = ["knight"];
  room.devCardChoice = { player: "A", card: "knight", cardIndex: 0, spawn: true };

  const result = run(room, "knightSpawnSoldier", "A", { vertexId: c });
  assert.equal(result.error, common.SOLDIERS_DISABLED);
  equalSoldiers(room, 1);
  assert.deepEqual(P(room, "A").developmentCards, ["knight"]);
  assert.ok(room.devCardChoice, "the held knight survives a refused spawn");

  // Arming the spawn is refused too; the robber arm still works.
  room.devCardChoice = { player: "A", card: "knight", cardIndex: 0 };
  assert.equal(
    run(room, "chooseKnightEffect", "A", { effect: "spawn" }).error,
    common.SOLDIERS_DISABLED,
  );
  assert.equal(run(room, "chooseKnightEffect", "A", { effect: "robber" }).error, undefined);
  assert.ok(room.robberMove, "the robber effect still hands off");
});

test("a disabled game refuses the cannon upgrade its soldiers would feed", () => {
  const room = freshRoom();
  room.soldiersEnabled = false;
  room.cannonsEnabled = true;
  const [v] = inlandPath(room, 1);
  settlement(room, "A", v);
  const s = soldier(room, "A", v);
  phase(room, "Action", "A");

  assert.equal(run(room, "upgradeCannon", "A", { soldierId: s.id }).error, "Cannons are disabled in this game");
  assert.equal(s.type, "infantry");
  // The stored cannon preference is untouched: soldiers back on, cannons return.
  assert.equal(room.cannonsEnabled, true);
  room.soldiersEnabled = true;
  assert.equal(common.effectiveCannonsEnabled(room), true);
});

test("the dev preset stages no troops at all when soldiers are disabled", () => {
  const room = freshRoom();
  room.soldiersEnabled = false;
  room.cannonsEnabled = true;
  room.wallsEnabled = true;
  room.shipsEnabled = true;
  applyDevPreset(room);
  equalSoldiers(room, 0);
  // The rest of the preset still stages: cities, walls and ships are unaffected.
  assert.ok(Object.keys(room.board.ships).length > 0, "ships still stage");
  assert.ok(
    Object.values(room.board.roads).some((r) => r.isWall),
    "walls still stage",
  );
});

function equalSoldiers(room, count) {
  assert.equal(
    Object.keys(room.board.soldiers).length,
    count,
    `expected ${count} soldiers, found ${Object.keys(room.board.soldiers).length}`,
  );
}
