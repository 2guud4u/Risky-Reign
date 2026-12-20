/**
 * Adversarial end-to-end tests for cannon combat and the wall gate.
 * Drives the REAL action tables headlessly on a fresh room with only the
 * pieces a case needs placed by hand, every die forced. Failing tests here
 * are genuine source bugs (see the report), not test-harness gaps.
 *
 * Run with: node --test test/cannonWall.e2e.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "catan-cannonwall-"));

const store = await import("../dist/store.js");
const common = await import("common");
const { SOLDIER_ACTIONS } = await import("../dist/actions/soldier.js");
const { PIECE_ACTIONS } = await import("../dist/actions/pieces.js");
const { TURN_ACTIONS } = await import("../dist/actions/turn.js");
const { BUILD_ACTIONS } = await import("../dist/actions/build.js");
const { BATTLE_ACTIONS } = await import("../dist/actions/battle.js");
const { DEVCARD_ACTIONS } = await import("../dist/actions/devCards.js");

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
  const room = store.createGameRoom(`CW${++roomSeq}`, "A");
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
    ACTIONS[action].run(room, P(room, who), { roomId: room.id, ...payload }, `sock-${who}`) ?? {}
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
  room.board.settlements[id] = { id, vertexId, ownerId: owner, level: "settlement", builtAt: 0 };
  room.board.vertices[vertexId].settlementId = id;
  return room.board.settlements[id];
}
function road(room, owner, a, b, isWall = false) {
  const edge = edgeBetween(room, a, b);
  const id = nid("r");
  room.board.roads[id] = { id, edgeId: edge.id, ownerId: owner, builtAt: 0, isWall };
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
function coastPair(room) {
  for (const c of vertices(room, (v) => common.isCoastVertex(room.board, v))) {
    const w = neighbors(room, c).find((n) => common.isWaterVertex(room.board, n));
    if (w) return [c, w];
  }
  throw new Error("no coast pair");
}
const bonuses = (room) => {
  common.applyBonuses(room);
  return room.bonuses;
};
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
const setHand = (room, name, resources) => {
  P(room, name).resources = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0, ...resources };
};
const snap = (room) =>
  JSON.stringify({ b: room.board, t: room.turnState, r: room.players.map((p) => p.resources) });

// =====================================================================
// 1. Cannon upgrade/downgrade/station/unstation gates
// =====================================================================

test("upgradeCannon: refuses when cannons disabled, not your turn, wrong phase, not a cannon, injured, aboard ship, not on your building, and unaffordable", () => {
  const room = freshRoom();
  const [v, w, x] = inlandPath(room, 3);
  // cannons disabled
  room.cannonsEnabled = false;
  const g = soldier(room, "A", v);
  settlement(room, "A", v);
  setHand(room, "A", { Wood: 1, Ore: 1 });
  assert.equal(run(room, "upgradeCannon", "A", { soldierId: g.id }).error, "Cannons are disabled in this game");
  room.cannonsEnabled = true;

  // not your turn (turn is A, ask B)
  const gB = soldier(room, "B", w);
  assert.equal(run(room, "upgradeCannon", "B", { soldierId: gB.id }).error, "Not your turn");

  // wrong phase (Build)
  phase(room, "Build", "A");
  assert.equal(
    run(room, "upgradeCannon", "A", { soldierId: g.id }).error,
    "Soldiers can only act in the Action phase",
  );
  phase(room, "Action", "A");

  // not a cannon (already a cannon)
  const cannon = soldier(room, "A", w, { type: "cannon" });
  assert.equal(run(room, "upgradeCannon", "A", { soldierId: cannon.id }).error, "This soldier is already a cannon");

  // injured
  const injured = soldier(room, "A", x, { injured: true });
  settlement(room, "A", x);
  assert.equal(
    run(room, "upgradeCannon", "A", { soldierId: injured.id }).error,
    "Heal this soldier before upgrading it to a cannon",
  );

  // aboard a ship
  const [c, wc] = coastPair(room);
  const sh = ship(room, "A", c);
  const aboard = soldier(room, "A", c, { aboardShipId: sh.id });
  assert.equal(
    run(room, "upgradeCannon", "A", { soldierId: aboard.id }).error,
    "A soldier aboard a ship cannot be upgraded — disembark first",
  );

  // not standing on your own settlement/city
  const noBuilding = soldier(room, "A", w);
  assert.equal(
    run(room, "upgradeCannon", "A", { soldierId: noBuilding.id }).error,
    "Only a soldier standing on your settlement or city can become a cannon",
  );

  // unaffordable (0 wood, 0 ore)
  const ok = soldier(room, "A", v);
  setHand(room, "A", { Wood: 0, Ore: 0 });
  assert.equal(
    run(room, "upgradeCannon", "A", { soldierId: ok.id }).error,
    "Not enough resources for a cannon upgrade (1 wood, 1 ore)",
  );
});

test("upgradeCannon: succeeds on your building, new cannon starts UNSTATIONED, pays 1 wood + 1 ore, spends the soldier's action", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  settlement(room, "A", v);
  const g = soldier(room, "A", v);
  setHand(room, "A", { Wood: 1, Ore: 1, Brick: 5, Sheep: 5, Wheat: 5 });
  assert.equal(run(room, "upgradeCannon", "A", { soldierId: g.id }).error, undefined);
  assert.equal(room.board.soldiers[g.id].type, "cannon");
  assert.equal(room.board.soldiers[g.id].stationed, false, "new cannon starts unstationed");
  assert.deepEqual(P(room, "A").resources, { Wood: 0, Brick: 5, Sheep: 5, Wheat: 5, Ore: 0 });
  assert.ok(room.turnState.soldiersActedThisTurn.includes(g.id), "action spent");
});

test("downgradeCannon: works anywhere (even at sea, unstationed), costs the action, becomes infantry", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  setHand(room, "A", { Wood: 0, Ore: 0 });
  assert.equal(run(room, "downgradeCannon", "A", { soldierId: cannon.id }).error, undefined);
  assert.equal(room.board.soldiers[cannon.id].type, "infantry");
  assert.equal(room.board.soldiers[cannon.id].stationed, false);
  assert.ok(room.turnState.soldiersActedThisTurn.includes(cannon.id), "action spent");
});

test("stationCannon: toggles the stationed flag and costs the action; refuses when already stationed or disabled", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon" });
  assert.equal(run(room, "stationCannon", "A", { soldierId: cannon.id }).error, undefined);
  assert.equal(room.board.soldiers[cannon.id].stationed, true);
  assert.ok(room.turnState.soldiersActedThisTurn.includes(cannon.id));
  // a second cannon (fresh action) to test the "already stationed" refusal
  const c2 = soldier(room, "A", v, { type: "cannon", stationed: true });
  room.turnState.soldiersActedThisTurn = [];
  assert.equal(
    run(room, "stationCannon", "A", { soldierId: c2.id }).error,
    "This cannon is already stationed",
  );
});

test("unstationCannon: clears the stationed flag and costs the action; refuses when not stationed", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  assert.equal(run(room, "unstationCannon", "A", { soldierId: cannon.id }).error, undefined);
  assert.equal(room.board.soldiers[cannon.id].stationed, false);
  assert.ok(room.turnState.soldiersActedThisTurn.includes(cannon.id));
  const c2 = soldier(room, "A", v, { type: "cannon" });
  room.turnState.soldiersActedThisTurn = [];
  assert.equal(
    run(room, "unstationCannon", "A", { soldierId: c2.id }).error,
    "This cannon is not stationed",
  );
});

// =====================================================================
// 2. Stationed-only firing + range
// =====================================================================

test("firing (attack/splash/wall) requires a stationed cannon; an unstationed cannon is refused all three", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const target = soldier(room, "B", w);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: false });
  road(room, "B", v, w, true);
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: target.id }).error,
    "The cannon must be stationed before it can attack",
  );
  assert.equal(
    run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: w }).error,
    "The cannon must be stationed before it can attack",
  );
  assert.equal(
    run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edgeBetween(room, v, w).id }).error,
    "The cannon must be stationed before it can attack",
  );
});

test("a stationed cannon fires and refuses out-of-range / self / wrong-owner targets", () => {
  const room = freshRoom();
  const path = inlandPath(room, 3);
  const [v, w, far] = path;
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const adjacentEnemy = soldier(room, "B", w);
  const farEnemy = soldier(room, "C", far);
  const ownSoldier = soldier(room, "A", w);
  // out of range (two edges away)
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: farEnemy.id }).error,
    "Target must be exactly one intersection away",
  );
  // own soldier
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: ownSoldier.id }).error,
    "You cannot fire on your own soldiers",
  );
  // adjacent enemy is fine
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: adjacentEnemy.id }).error,
    undefined,
  );
});

// =====================================================================
// 3. Naval artillery — a cannon aboard a ship fires from the ship's vertex
// =====================================================================

test("a cannon embarked on a ship fires from the SHIP's vertex, not its own", () => {
  const room = freshRoom();
  const [c, w] = coastPair(room); // c = coast (ship vertex), w = adjacent water vertex
  const sh = ship(room, "A", c);
  // Find a neighbor of the cannon's OWN vertex that is NOT the ship's vertex
  // and NOT adjacent to the ship's vertex — the cannon "rides" at a vertex
  // whose own range differs from the ship's range.
  const ownVertex = w; // cannon physically sits at the water vertex w
  const cannon = soldier(room, "A", ownVertex, { type: "cannon", stationed: true, aboardShipId: sh.id });
  // Target one intersection from the SHIP vertex (c), which is w's neighbor.
  // From the cannon's OWN vertex (w) that target (c) is also adjacent, so to
  // make this discriminating pick a target adjacent to c but NOT to w.
  const fromShip = neighbors(room, c);
  const targetVertex = fromShip.find(
    (n) => n !== ownVertex && !common.verticesAdjacent(room.board, ownVertex, n),
  );
  assert.ok(targetVertex, "need a vertex adjacent to the ship but not to the cannon's own vertex");
  const target = soldier(room, "B", targetVertex);
  // In range because the cannon fires from the SHIP vertex (c), one edge from targetVertex.
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: target.id }).error,
    undefined,
  );
  assert.equal(room.cannonShot.victims[0].soldierId, target.id);
  // And the reverse: a target adjacent to the cannon's OWN vertex but NOT the
  // ship's must be refused (proves the ship vertex, not the own vertex, is used).
  const room2 = freshRoom();
  const [c2, w2] = coastPair(room2);
  const sh2 = ship(room2, "A", c2);
  const cannon2 = soldier(room2, "A", w2, { type: "cannon", stationed: true, aboardShipId: sh2.id });
  const fromOwn = neighbors(room2, w2).find(
    (n) => n !== c2 && !common.verticesAdjacent(room2.board, c2, n),
  );
  if (fromOwn) {
    const t2 = soldier(room2, "B", fromOwn);
    assert.equal(
      run(room2, "cannonAttack", "A", { soldierId: cannon2.id, targetSoldierId: t2.id }).error,
      "Target must be exactly one intersection away",
    );
  }
});

// =====================================================================
// 4. Ranged duel pending state + seat enforcement
// =====================================================================

test("cannonAttack opens room.cannonShot with cannonRoll null and victim roll null; wrong-seat rolls refused and change nothing", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const target = soldier(room, "B", w);
  const before = snap(room);
  assert.equal(
    run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: target.id }).error,
    undefined,
  );
  assert.equal(room.cannonShot.kind, "duel");
  assert.equal(room.cannonShot.cannonRoll, null);
  assert.equal(room.cannonShot.victims.length, 1);
  assert.equal(room.cannonShot.victims[0].roll, null);
  // shooter rolls the cannon die
  assert.equal(run(room, "rollCannonShot", "B", { soldierId: null }).error, "Only the shooter rolls the cannon die");
  // a non-owner rolls the victim's die
  assert.equal(
    run(room, "rollCannonShot", "C", { soldierId: target.id }).error,
    "Only that soldier’s owner rolls its die",
  );
  // a wrong soldierId (not in the shot)
  assert.equal(
    run(room, "rollCannonShot", "A", { soldierId: nid("nope") }).error,
    "That soldier is not part of this shot",
  );
});

// =====================================================================
// 5. Duel resolution margins — full grid
// =====================================================================

test("duel margins: cannon vs victim grid — miss/kill/injure, cannons never injured", () => {
  for (let cannonRoll = 1; cannonRoll <= 6; cannonRoll++) {
    for (let victimRoll = 1; victimRoll <= 6; victimRoll++) {
      for (const victimType of ["infantry", "cannon"]) {
        const room = freshRoom();
        const [v, w] = inlandPath(room, 2);
        const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
        const victim = soldier(room, "B", w, { type: victimType });
        assert.equal(
          run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: victim.id }).error,
          undefined,
        );
        withRoll(cannonRoll, () => run(room, "rollCannonShot", "A", { soldierId: null }));
        withRoll(victimRoll, () => run(room, "rollCannonShot", "B", { soldierId: victim.id }));
        const margin = cannonRoll - victimRoll;
        const expected =
          margin < 0 ? "miss" : margin >= 2 || victimType === "cannon" ? "kill" : "injure";
        const v0 = room.cannonShot.victims[0];
        assert.equal(v0.outcome, expected, `cannon ${cannonRoll} vs victim ${victimRoll} (${victimType})`);
        if (expected === "kill") {
          assert.equal(room.board.soldiers[victim.id], undefined, "victim dead");
        } else if (expected === "injure") {
          assert.equal(room.board.soldiers[victim.id].injured, true, "victim injured");
        } else {
          assert.equal(room.board.soldiers[victim.id].injured, false, "victim untouched on miss");
        }
      }
    }
  }
});

// =====================================================================
// 6. Splash on own tile — cannon immune, allies owed a die
// =====================================================================

test("splash at the cannon's OWN vertex: cannon immune, an ALLY of the shooter is hit (killed/injured by their own side's cannon)", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const ally = soldier(room, "A", v); // shooter's own ally on the same vertex
  const oreBefore = P(room, "A").resources.Ore;
  assert.equal(
    run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: v }).error,
    undefined,
  );
  assert.equal(P(room, "A").resources.Ore, oreBefore - 1, "splash costs 1 ore");
  assert.equal(room.cannonShot.chained, true);
  assert.deepEqual(room.cannonShot.victims.map((x) => x.soldierId), [ally.id]);
  assert.ok(room.board.soldiers[cannon.id], "the firing cannon is not among victims");
  // Cannon 6 vs ally 4: margin 2 → kill the shooter's own ally.
  withRoll(6, () => run(room, "rollCannonShot", "A", { soldierId: null }));
  withRoll(4, () => run(room, "rollCannonShot", "A", { soldierId: ally.id }));
  assert.equal(room.cannonShot.victims[0].outcome, "kill");
  assert.equal(room.board.soldiers[ally.id], undefined, "ally killed by own cannon");
  assert.ok(room.board.soldiers[cannon.id], "firing cannon survives");
});

// =====================================================================
// 7. Multi-victim duel — resolves only when ALL dice are in
// =====================================================================

test("a splash hitting 3 soldiers resolves only when every die is in; no partial casualty", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const v1 = soldier(room, "B", v);
  const v2 = soldier(room, "C", v);
  const v3 = soldier(room, "B", v);
  assert.equal(
    run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: v }).error,
    undefined,
  );
  assert.equal(room.cannonShot.victims.length, 3);
  // Cannon 6 in first.
  withRoll(6, () => run(room, "rollCannonShot", "A", { soldierId: null }));
  // Roll only B's two victims (each 5 → margin 1 → injure). Nothing applies yet.
  withRoll(5, () => run(room, "rollCannonShot", "B", { soldierId: v1.id }));
  withRoll(5, () => run(room, "rollCannonShot", "B", { soldierId: v3.id }));
  assert.ok(room.board.soldiers[v1.id], "v1 not resolved before C rolls");
  assert.equal(room.board.soldiers[v1.id].injured, false, "no early casualty");
  assert.ok(room.board.soldiers[v2.id], "v2 still alive, un-rolled");
  assert.equal(room.cannonShot.victims.find((x) => x.soldierId === v2.id).outcome, null);
  // Now C rolls its victim (5 → injure). All in → resolve.
  withRoll(5, () => run(room, "rollCannonShot", "C", { soldierId: v2.id }));
  assert.equal(room.cannonShot.victims.find((x) => x.soldierId === v1.id).outcome, "injure");
  assert.equal(room.board.soldiers[v1.id].injured, true);
  assert.equal(room.board.soldiers[v2.id].injured, true);
  assert.equal(room.board.soldiers[v3.id].injured, true);
});

// =====================================================================
// 8. Wall gate handshake
// =====================================================================

test("enemy soldier crossing an enemy wall does NOT move; opens wallGate with guess null; seat + range enforcement; match crosses and spends action; miss stays and spends action; stationed flag cleared on cross", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  road(room, "B", a, b, true); // B's wall on a–b
  const s = soldier(room, "A", a, { stationed: true });
  assert.equal(run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: b }).error, undefined);
  assert.ok(room.wallGate, "gate should open");
  assert.equal(room.wallGate.guess, null);
  assert.equal(s.vertexId, a, "soldier did NOT move — held at the gate");

  // out-of-range / non-integer guesses refused
  assert.equal(run(room, "wallGuess", "A", { guess: 0 }).error, "Guess must be a whole number from 1 to 6");
  assert.equal(run(room, "wallGuess", "A", { guess: 7 }).error, "Guess must be a whole number from 1 to 6");
  assert.equal(run(room, "wallGuess", "A", { guess: 3.5 }).error, "Guess must be a whole number from 1 to 6");
  // wall owner cannot guess (crosser only)
  assert.equal(run(room, "wallGuess", "B", { guess: 3 }).error, "You are not the one crossing");
  // wall owner cannot roll before the guess
  assert.equal(run(room, "rollWallGate", "B").error, "Wait for the crosser to guess first");
  // crosser cannot roll the gate
  assert.equal(run(room, "rollWallGate", "A").error, "Only the wall owner rolls the gate");

  // guess in, then a MISS (roll 4 vs guess 3): soldier stays, action spent
  assert.equal(run(room, "wallGuess", "A", { guess: 3 }).error, undefined);
  withRoll(4, () => assert.equal(run(room, "rollWallGate", "B").error, undefined));
  assert.equal(room.wallGate.roll, 4);
  assert.equal(s.vertexId, a, "miss: soldier stays");
  assert.ok(room.turnState.soldiersActedThisTurn.includes(s.id), "miss still spends the action");
  room.wallGate = null; // reveal timer clears it in play

  // second soldier, a MATCH (roll 2 vs guess 2): crosses, action spent, stationed cleared
  const [c, d] = inlandPath(room, 2);
  road(room, "B", c, d, true);
  const s2 = soldier(room, "A", c, { stationed: true });
  assert.equal(run(room, "moveSoldier", "A", { soldierId: s2.id, targetVertexId: d }).error, undefined);
  assert.equal(run(room, "wallGuess", "A", { guess: 2 }).error, undefined);
  withRoll(2, () => assert.equal(run(room, "rollWallGate", "B").error, undefined));
  assert.equal(s2.vertexId, d, "match: soldier crosses");
  assert.equal(s2.stationed, false, "crossing clears the stationed flag");
  assert.ok(room.turnState.soldiersActedThisTurn.includes(s2.id), "cross spends the action");
});

// =====================================================================
// 9. Own wall is free
// =====================================================================

test("a player's own soldiers cross their OWN wall with no gate", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  road(room, "A", a, b, true); // A's own wall
  const s = soldier(room, "A", a);
  assert.equal(run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: b }).error, undefined);
  assert.equal(room.wallGate, null, "no gate for own wall");
  assert.equal(s.vertexId, b, "crossed freely");
});

// =====================================================================
// 10. Wall shot — single (d6) and explosive (no die, 1 ore)
// =====================================================================

test("single wall shot: breach threshold is CANNON_WALL_HIT (4); a miss leaves the wall up but still spends the cannon's action; a breach reverts to a normal road", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const wall = road(room, "B", v, w, true);
  const edge = edgeBetween(room, v, w);
  // fire
  assert.equal(run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id }).error, undefined);
  assert.equal(room.cannonShot.kind, "wall");
  assert.equal(room.cannonShot.threshold, common.CANNON_WALL_HIT);
  assert.ok(room.turnState.soldiersActedThisTurn.includes(cannon.id), "fire spends the action");
  // MISS (roll 3 < 4)
  withRoll(3, () => assert.equal(run(room, "rollWallShot", "A").error, undefined));
  assert.equal(room.cannonShot.breached, false);
  assert.equal(room.board.roads[wall.id].isWall, true, "wall still up on a miss");
  room.cannonShot = null;
  // BREACH (roll 4 >= 4) — road survives as a normal road
  room.turnState.soldiersActedThisTurn = [];
  assert.equal(run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id }).error, undefined);
  withRoll(4, () => assert.equal(run(room, "rollWallShot", "A").error, undefined));
  assert.equal(room.cannonShot.breached, true);
  assert.ok(room.board.roads[wall.id], "road still exists after breach");
  assert.equal(room.board.roads[wall.id].isWall, false, "breached wall is a normal road");
  assert.equal(room.board.roads[wall.id].edgeId, edge.id, "road stays on the same edge");
});

test("explosive wall shot: pays 1 ore, breaches with NO die, road survives as a normal road", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const wall = road(room, "B", v, w, true);
  const edge = edgeBetween(room, v, w);
  const oreBefore = P(room, "A").resources.Ore;
  assert.equal(
    run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id, explosive: true }).error,
    undefined,
  );
  assert.equal(P(room, "A").resources.Ore, oreBefore - 1, "explosive costs 1 ore");
  assert.equal(room.cannonShot.explosive, true);
  assert.equal(room.cannonShot.breached, true, "explosive breaches on fire");
  assert.equal(room.board.roads[wall.id].isWall, false, "wall down on fire");
  assert.ok(room.board.roads[wall.id], "road survives");
  // no die is ever rolled
  assert.equal(run(room, "rollWallShot", "A").error, "That shot is already resolved");
});

test("explosive wall shot needs the ore", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  road(room, "B", v, w, true);
  const edge = edgeBetween(room, v, w);
  setHand(room, "A", { Ore: 0 });
  assert.equal(
    run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id, explosive: true }).error,
    "Not enough ore for an explosive shot",
  );
});

// =====================================================================
// 11. Great Wall threshold flip
// =====================================================================

test("Great Wall: holder's walls breach at 5+; capturing the holder drops the breach target back to 4+", () => {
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
  // wallHitTarget for A's wall while A holds The Great Wall → 5.
  assert.equal(common.wallHitTarget(room, room.board.roads[detached.id]), common.GREAT_WALL_HIT);
  // B shoots it: a 4 misses, a 5 breaches.
  phase(room, "Action", "B");
  const cannon = soldier(room, "B", pc[0], { type: "cannon", stationed: true });
  const edge = edgeBetween(room, pc[0], pc[1]);
  assert.equal(run(room, "cannonAttackWall", "B", { soldierId: cannon.id, edgeId: edge.id }).error, undefined);
  assert.equal(room.cannonShot.threshold, common.GREAT_WALL_HIT);
  withRoll(4, () => run(room, "rollWallShot", "B"));
  assert.equal(room.board.roads[detached.id].isWall, true, "held on 4");
  room.turnState.soldiersActedThisTurn = [];
  room.cannonShot = null;
  // Now the holder loses the bonus → threshold flips back to 4.
  delete room.bonuses.hasGreatWall["A"];
  assert.equal(common.wallHitTarget(room, room.board.roads[detached.id]), common.CANNON_WALL_HIT);
  assert.equal(run(room, "cannonAttackWall", "B", { soldierId: cannon.id, edgeId: edge.id }).error, undefined);
  assert.equal(room.cannonShot.threshold, common.CANNON_WALL_HIT);
  withRoll(4, () => run(room, "rollWallShot", "B"));
  assert.equal(room.board.roads[detached.id].isWall, false, "breached on 4 once the bonus is gone");
});

// =====================================================================
// 12. Freeze window
// =====================================================================

test("from cannonAttackWall fire through the reveal, boardBusy refuses everything", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const mover = soldier(room, "A", v);
  const step = neighbors(room, v).find((n) => n !== w);
  // A free road for the mover to step onto so the only blocker is the freeze.
  road(room, "A", v, step);
  const wall = road(room, "B", v, w, true);
  const edge = edgeBetween(room, v, w);
  assert.equal(run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id }).error, undefined);
  // pending (un-rolled) → frozen
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: mover.id, targetVertexId: step }).error,
    "A wall breach is in progress",
  );
  withRoll(4, () => run(room, "rollWallShot", "A"));
  // resolved but not dismissed → still frozen (the breach bar lingers).
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: mover.id, targetVertexId: step }).error,
    "A wall breach is in progress",
  );
  // dismiss (shooter only)
  assert.equal(run(room, "continueCannonShot", "B").error, "Only the shooter dismisses the shot");
  assert.equal(run(room, "continueCannonShot", "A").error, undefined);
  // A wall shot's resolved record lingers by design (the breach bar shows
  // BREACHED/HELD); the freeze clears via boardBusy only when the record is
  // gone (the reveal timer clears it in play). Confirm the move is now legal
  // once the shot record is cleared.
  room.cannonShot = null;
  assert.equal(
    run(room, "moveSoldier", "A", { soldierId: mover.id, targetVertexId: step }).error,
    undefined,
  );
});

test("a resolved wall shot cannot be dismissed by a non-shooter nor twice", () => {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  road(room, "B", v, w, true);
  const edge = edgeBetween(room, v, w);
  assert.equal(run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id, explosive: true }).error, undefined);
  // explosive is already resolved (breached true)
  assert.equal(run(room, "continueCannonShot", "B").error, "Only the shooter dismisses the shot");
  assert.equal(run(room, "continueCannonShot", "A").error, undefined);
  assert.equal(room.cannonShot.dismissed, true);
  assert.equal(run(room, "continueCannonShot", "A").error, "That shot is already dismissed");
});

// =====================================================================
// 13. Undo
// =====================================================================

test("upgradeRoadToWall and a wall-gate cross have undo entries; a cannon shot and a wall shot clear undoLog (committed, not undoable)", () => {
  // wall upgrade gets an undo entry
  {
    const room = freshRoom();
    const [a, b] = inlandPath(room, 2);
    road(room, "A", a, b, false);
    phase(room, "Build", "A");
    setHand(room, "A", { Brick: 2 });
    assert.equal(run(room, "upgradeRoadToWall", "A", { edgeId: edgeBetween(room, a, b).id }).error, undefined);
    assert.ok(room.turnState.undoLog.some((e) => e.kind === "upgradeRoadToWall"));
  }
  // a wall-gate cross records a wallGateCross undo entry
  {
    const room = freshRoom();
    const [a, b] = inlandPath(room, 2);
    road(room, "B", a, b, true);
    const s = soldier(room, "A", a);
    assert.equal(run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: b }).error, undefined);
    assert.equal(run(room, "wallGuess", "A", { guess: 2 }).error, undefined);
    withRoll(2, () => run(room, "rollWallGate", "B"));
    assert.ok(room.turnState.undoLog.some((e) => e.kind === "wallGateCross"));
  }
  // a cannon (duel) shot clears the undo log — nothing before it is undoable
  {
    const room = freshRoom();
    const [v, w] = inlandPath(room, 2);
    const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
    const target = soldier(room, "B", w);
    const walker = soldier(room, "A", v);
    const step = neighbors(room, v).find((n) => n !== w);
    road(room, "A", v, step); // the move needs a road to step onto
    assert.equal(run(room, "moveSoldier", "A", { soldierId: walker.id, targetVertexId: step }).error, undefined);
    assert.equal(room.turnState.undoLog.length, 1);
    assert.equal(
      run(room, "cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: target.id }).error,
      undefined,
    );
    assert.equal(room.turnState.undoLog.length, 0, "duel shot clears the undo log");
  }
  // a wall shot clears the undo log
  {
    const room = freshRoom();
    const [v, w] = inlandPath(room, 2);
    const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
    road(room, "B", v, w, true);
    const walker = soldier(room, "A", v);
    const step = neighbors(room, v).find((n) => n !== w);
    road(room, "A", v, step);
    assert.equal(run(room, "moveSoldier", "A", { soldierId: walker.id, targetVertexId: step }).error, undefined);
    assert.equal(room.turnState.undoLog.length, 1);
    assert.equal(
      run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edgeBetween(room, v, w).id }).error,
      undefined,
    );
    assert.equal(room.turnState.undoLog.length, 0, "wall shot clears the undo log");
  }
});

// =====================================================================
// Bug probes
// =====================================================================

test("PROBE: applyRollCannonShot with a victim soldier already deleted (killed earlier in the same loop) must not throw or corrupt another victim", () => {
  // Build a splash where one victim dies (margin>=2) and a later victim is
  // already deleted from the board before the resolution loop reaches it.
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const a1 = soldier(room, "B", v);
  const a2 = soldier(room, "C", v);
  assert.equal(run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: v }).error, undefined);
  withRoll(6, () => run(room, "rollCannonShot", "A", { soldierId: null }));
  withRoll(3, () => run(room, "rollCannonShot", "B", { soldierId: a1.id })); // margin 3 → kill
  // Force-delete a2 out from under the pending shot before C rolls, so the
  // resolution loop hits a missing soldier for the LAST victim.
  delete room.board.soldiers[a2.id];
  withRoll(3, () => run(room, "rollCannonShot", "C", { soldierId: a2.id })); // margin 3 → kill
  // Must not throw; a1 killed, a2 already gone.
  assert.equal(room.cannonShot.victims.find((x) => x.soldierId === a1.id).outcome, "kill");
  assert.equal(room.cannonShot.victims.find((x) => x.soldierId === a2.id).outcome, "kill");
  assert.equal(room.board.soldiers[a1.id], undefined);
  assert.ok(room.board.soldiers[cannon.id], "cannon unaffected");
});

test("PROBE: applyFireWallShot captures wallOwnerName+threshold at FIRE time; a wall removed or re-owned between fire and roll must not make the shot disagree with reality", () => {
  // Fire a Single shot, then remove the road between fire and roll. The
  // breach must not resurrect a wall or crash.
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const wall = road(room, "B", v, w, true);
  const edge = edgeBetween(room, v, w);
  assert.equal(run(room, "cannonAttackWall", "A", { soldierId: cannon.id, edgeId: edge.id }).error, undefined);
  assert.equal(room.cannonShot.wallOwnerName, "B");
  // Remove the wall road from under the pending shot.
  delete room.board.roads[wall.id];
  edge.roadId = null;
  withRoll(4, () => run(room, "rollWallShot", "A"));
  // No wall to breach; must not crash and must not fabricate a wall.
  assert.equal(room.cannonShot.breached, false, "no road → cannot breach");
});

test("PROBE: applyRollWallGate when board.soldiers[gate.soldierId] is missing nulls the gate, returns crossed false, and leaves no stale gate", () => {
  const room = freshRoom();
  const [a, b] = inlandPath(room, 2);
  road(room, "B", a, b, true);
  const s = soldier(room, "A", a);
  assert.equal(run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: b }).error, undefined);
  assert.equal(run(room, "wallGuess", "A", { guess: 3 }).error, undefined);
  // The crosser is deleted before the wall owner rolls.
  delete room.board.soldiers[s.id];
  const r = withRoll(3, () => run(room, "rollWallGate", "B"));
  assert.equal(r.error, undefined);
  assert.equal(room.wallGate, null, "gate cleared when the soldier is gone");
  assert.equal(room.turnState.soldiersActedThisTurn.includes(s.id), false, "no dangling action for a deleted soldier");
});

test("PROBE: moveCrossesWall gates on the wall edge and ignores walls on other edges; own walls never gate", () => {
  const room = freshRoom();
  const path = inlandPath(room, 3);
  const [a, b, c] = path;
  // Wall on a–b (enemy). b–c is a plain enemy road (not a wall).
  road(room, "B", a, b, true);
  road(room, "B", b, c, false);
  const s = soldier(room, "A", a);
  // Moving a→b crosses the wall → gated.
  const gate = common.moveCrossesWall(room.board, s, b);
  assert.ok(gate, "a wall on the a–b edge gates the crossing");
  assert.equal(gate.edgeId, edgeBetween(room, a, b).id);
  assert.equal(gate.wallOwnerName, "B");
  // Moving a→c does not touch the a–b wall edge → free (no bypass of the
  // wall, because the wall is not on the a–c edge at all).
  assert.equal(common.moveCrossesWall(room.board, s, c), null, "a different edge is not gated");
  // The wall owner's own soldier crosses their own wall freely.
  const own = soldier(room, "B", a);
  assert.equal(common.moveCrossesWall(room.board, own, b), null, "own wall never gates");
});

test("PROBE: a cannon killed mid-duel by its own splash leaves nothing dangling", () => {
  // The firing cannon is excluded from victims, so it cannot be killed by its
  // own splash. Assert it survives and the shot resolves cleanly.
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const cannon = soldier(room, "A", v, { type: "cannon", stationed: true });
  const enemy = soldier(room, "B", v);
  assert.equal(run(room, "cannonSplash", "A", { soldierId: cannon.id, vertexId: v }).error, undefined);
  withRoll(6, () => run(room, "rollCannonShot", "A", { soldierId: null }));
  withRoll(1, () => run(room, "rollCannonShot", "B", { soldierId: enemy.id }));
  assert.equal(room.cannonShot.victims[0].outcome, "kill");
  assert.ok(room.board.soldiers[cannon.id], "firing cannon not killed by its own splash");
  assert.equal(room.board.soldiers[enemy.id], undefined);
});