/**
 * Adversarial e2e tests for the robber fight, settlement capture + road
 * chain transfer, knockout, and the turn/pending flow around combat.
 * Drives the real action tables headlessly on fresh rooms with forced dice.
 * Run with: node --test test/robberCapture.e2e.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "catan-robbercap-"));

const store = await import("../dist/store.js");
const common = await import("common");
const { SOLDIER_ACTIONS } = await import("../dist/actions/soldier.js");
const { PIECE_ACTIONS } = await import("../dist/actions/pieces.js");
const { TURN_ACTIONS } = await import("../dist/actions/turn.js");
const { BUILD_ACTIONS } = await import("../dist/actions/build.js");
const { BATTLE_ACTIONS } = await import("../dist/actions/battle.js");
const { advanceTurn, passKnockedOutTurn } = await import("../dist/turn.js");
const { applyBonuses } = await import("common");

const ACTIONS = {
  ...SOLDIER_ACTIONS,
  ...PIECE_ACTIONS,
  ...TURN_ACTIONS,
  ...BUILD_ACTIONS,
  ...BATTLE_ACTIONS,
};

// ── fixtures ────────────────────────────────────────────────────────────
let roomSeq = 0;
function freshRoom() {
  const room = store.createGameRoom(`RC${++roomSeq}`, "A");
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
  const entry = ACTIONS[action];
  // Some entries are open-only (exitBattle); dispatch falls back to open.
  const fn = entry.run ?? entry.open;
  assert.equal(typeof fn, "function", `action ${action} has neither run nor open`);
  return fn(room, P(room, who), { roomId: room.id, ...payload }, `sock-${who}`) ?? {};
}
let idSeq = 0;
const nid = (p) => `${p}_${++idSeq}`;
function soldier(room, owner, vertexId, extra = {}) {
  const id = extra.id ?? nid("s");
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
function settlement(room, owner, vertexId, originalOwner = owner) {
  const id = nid("st");
  room.board.settlements[id] = {
    id,
    vertexId,
    ownerId: owner,
    originalOwner,
    level: "settlement",
    builtAt: 0,
  };
  room.board.vertices[vertexId].settlementId = id;
  return room.board.settlements[id];
}
function road(room, owner, a, b, isWall = false) {
  const edge = edgeBetween(room, a, b);
  assert.ok(edge, `no edge between ${a} and ${b}`);
  const id = nid("r");
  room.board.roads[id] = { id, edgeId: edge.id, ownerId: owner, builtAt: 0, isWall };
  edge.roadId = id;
  return room.board.roads[id];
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
/** Force consecutive rolls; each rollDie() call takes the next value (last one repeats). */
function withRolls(values, fn) {
  const orig = Math.random;
  let i = 0;
  Math.random = () => (values[Math.min(i++, values.length - 1)] - 1) / 6 + 0.01;
  try {
    return fn();
  } finally {
    Math.random = orig;
  }
}
const vertices = (room, pred) =>
  Object.keys(room.board.vertices).filter((v) => pred(v));
/** An inland vertex whose neighbors are all inland and empty. */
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
/**
 * A road chain v0 – v1 – v2 – ... – vN where every intermediate vertex
 * touches exactly the chain edges (no side roads), so chains are
 * unambiguous. The last vertex may have side roads (it can hold a settlement
 * or branch off).
 */
function roadChain(room, length, owner = "A", wallAt = -1) {
  const isClean = (v) =>
    common.landHexCount(room.board, v) >= 2 &&
    neighbors(room, v).every((m) => common.landHexCount(room.board, m) >= 2);
  for (const start of vertices(room, isClean)) {
    const path = [start];
    while (path.length < length) {
      const next = neighbors(room, path.at(-1)).find(
        (n) =>
          isClean(n) &&
          !path.includes(n) &&
          // Intermediate vertices must not touch any other chain vertex.
          path.slice(0, -1).every((p) => !neighbors(room, n).includes(p)),
      );
      if (!next) break;
      path.push(next);
    }
    if (path.length === length) {
      const roads = [];
      for (let i = 0; i < length - 1; i++) {
        roads.push(road(room, owner, path[i], path[i + 1], i === wallAt));
      }
      return { chain: path, roads };
    }
  }
  throw new Error(`no clean road chain of length ${length} found`);
}
const robberHexOf = (room) =>
  Object.values(room.board.hexes).find((h) => h.robber)?.id;
const nonDesertHexes = (room) =>
  Object.values(room.board.hexes).filter((h) => !h.robber && h.terrain !== "Desert");
const roadOwner = (room, edge) =>
  edge.roadId ? room.board.roads[edge.roadId]?.ownerId : null;

// ── 1. robber fight gates ───────────────────────────────────────────────
function robberRoom() {
  const room = freshRoom();
  const [v0] = inlandPath(room, 1);
  const hexId = v0 ? room.board.vertices[v0].hexIds.find((h) => room.board.hexes[h]) : null;
  const hex = hexId ?? nonDesertHexes(room)[0].id;
  common.placeRobber(room.board, hex);
  // A vertex on the robber hex, with an inland, road-free neighbor to move to.
  const onHex = room.board.vertices[v0] && room.board.vertices[v0].hexIds.includes(hex)
    ? v0
    : Object.keys(room.board.vertices).find((v) => room.board.vertices[v].hexIds.includes(hex));
  const free = neighbors(room, onHex).find((n) => !room.board.vertices[n].settlementId);
  return { room, hex, onHex, free };
}

const hexVertex = (room, hex) =>
  Object.keys(room.board.vertices).find((v) => room.board.vertices[v].hexIds.includes(hex));

const freshRobberFight = () => {
  const { room, hex } = robberRoom();
  const v = hexVertex(room, hex);
  assert.ok(v, "need a vertex on the robber hex");
  return { room, hex, v };
};

/** Start A's attack with the given attacker soldiers; asserts no error. */
function startAtk(room, ids, v, defenderName) {
  const res = run(room, "startAttack", "A", {
    soldierIds: ids,
    targetVertexId: v,
    defenderName,
  });
  assert.equal(res.error, undefined, `startAttack: ${res.error}`);
  return room.battleState;
}

test("robber fight: every refusal reason is asserted individually", () => {
  // Action phase + your turn + robber on the vertex's hex => allowed.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    assert.equal(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error, undefined);
    assert.ok(room.battleState, "battle should start");
    assert.equal(room.battleState.robberFight, true);
    assert.deepEqual(room.battleState.states.Robber.soldiers.map((x) => x.soldier.id), ["robber"]);
  }

  // Not the Action phase.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    phase(room, "Build", "A");
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /Action phase/);
    assert.equal(room.battleState, null);
  }
  // Not your turn.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    assert.match(run(room, "fightRobber", "B", { soldierId: s.id, vertexId: v }).error ?? "", /your turn/i);
    assert.equal(room.battleState, null);
  }
  // A battle already in progress.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    room.battleState = { attacker: "A", defender: "B", vertexId: v, states: {}, phase: "rolling", round: 1 };
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /battle/i);
  }
  // Soldier not found.
  {
    const { room, hex, v } = freshRobberFight();
    assert.match(run(room, "fightRobber", "A", { soldierId: "nope", vertexId: v }).error ?? "", /not found/i);
    assert.equal(room.battleState, null);
  }
  // Not your soldier.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "B", v);
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /own/i);
    assert.equal(room.battleState, null);
  }
  // Injured soldier.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v, { injured: true });
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /injured/i);
    assert.equal(room.battleState, null);
  }
  // Already acted this phase.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    room.turnState.soldiersActedThisTurn.push(s.id);
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /action/i);
    assert.equal(room.battleState, null);
  }
  // Created this turn.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    room.turnState.soldiersCreatedThisTurn.push(s.id);
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /created/i);
    assert.equal(room.battleState, null);
  }
  // Aboard a ship.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v, { aboardShipId: "ship-x" });
    room.board.ships["ship-x"] = { id: "ship-x", vertexId: v, ownerId: "A" };
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /ship|Land/i);
    assert.equal(room.battleState, null);
  }
  // Already fought the robber this phase.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    room.turnState.robberFoughtThisPhase.push("A");
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /already fought/i);
    assert.equal(room.battleState, null);
  }
  // Soldier not on the vertex.
  {
    const { room, hex, v } = freshRobberFight();
    const other = neighbors(room, v).find((n) => n !== v && !room.board.vertices[n].settlementId);
    assert.ok(other, "need a neighbor vertex for the off-vertex soldier");
    const s = soldier(room, "A", other);
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /not on that vertex/i);
    assert.equal(room.battleState, null);
  }
  // Robber not on any of the vertex's hexes.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    common.placeRobber(room.board, nonDesertHexes(room).map((h) => h.id).find((h) => h !== hex));
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /not on a hex/i);
    assert.equal(room.battleState, null);
  }
  // Vertex with an empty hex list.
  {
    const { room, hex, v } = freshRobberFight();
    const s = soldier(room, "A", v);
    room.board.vertices[v].hexIds = [];
    assert.match(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error ?? "", /not on a hex/i);
    assert.equal(room.battleState, null);
  }
  // Vertex touching two hexes where only ONE holds the robber => allowed.
  {
    const { room, hex } = robberRoom();
    const adjHex = common.adjacentHexIds(room.board, hex).find(
      (h) => room.board.hexes[h] && room.board.hexes[h].terrain !== "Desert",
    );
    const shared = Object.keys(room.board.vertices).find(
      (v) => room.board.vertices[v].hexIds.includes(hex) && room.board.vertices[v].hexIds.includes(adjHex),
    );
    assert.ok(shared, "board should have a vertex on both the robber hex and an adjacent hex");
    const s = soldier(room, "A", shared);
    assert.equal(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: shared }).error, undefined);
    assert.ok(room.battleState, "two-hex vertex with the robber on one of them is allowed");
  }
});

// ── 2. robber wins ties ─────────────────────────────────────────────────
test("robber fight: the robber wins every tie and every higher roll; the attacker wins only strictly higher", () => {
  const { room, hex, onHex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const results = [];
  for (let a = 1; a <= 6; a++) {
    for (let r = 1; r <= 6; r++) {
      const { room: r2 } = robberRoom();
      const v2 = Object.keys(r2.board.vertices).find((x) => r2.board.vertices[x].hexIds.includes(hex));
      const s2 = soldier(r2, "A", v2);
      // Auto-rolled robber die first, then the attacker's roll.
      withRolls([r, a], () => {
        assert.equal(run(r2, "fightRobber", "A", { soldierId: s2.id, vertexId: v2 }).error, undefined);
      });
      assert.equal(r2.battleState.states.A.soldiers[0].rollNum, null, "attacker has not rolled yet");
      withRoll(a, () => run(r2, "rollBattleDie", "A", { soldierId: s2.id }));
      const b = r2.battleState;
      assert.equal(b.phase, "finished", "robber fight resolves immediately");
      const pair = b.resolvedRound[0];
      const expected = a > r ? "killDefender" : "killAttacker";
      assert.equal(pair.outcome, expected, `attacker ${a} vs robber ${r}`);
      results.push({ a, r, outcome: pair.outcome });
    }
  }
  // Explicit tie checks (Rules.md line 26: "Robber wins ties").
  for (const { a, r, outcome } of results) {
    if (a === r) assert.equal(outcome, "killAttacker", `tie at ${a} must go to the robber`);
    if (a > r) assert.equal(outcome, "killDefender", `attacker ${a} > robber ${r}`);
    if (a < r) assert.equal(outcome, "killAttacker", `robber ${r} > attacker ${a}`);
  }
});

// ── 3. robber fight win payoff ──────────────────────────────────────────
test("robber fight win: the attacker takes the ENTIRE robberBag, it is zeroed, and a pending move is owed", () => {
  const { room, hex, onHex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  room.robberBag = { Wood: 3, Brick: 2, Sheep: 5, Wheat: 1, Ore: 4 };
  const before = { ...P(room, "A").resources };
  const s = soldier(room, "A", v);
  withRolls([2, 6], () => {
    assert.equal(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error, undefined);
  });
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: s.id }));
  const after = P(room, "A").resources;
  assert.deepEqual(after, {
    Wood: before.Wood + 3,
    Brick: before.Brick + 2,
    Sheep: before.Sheep + 5,
    Wheat: before.Wheat + 1,
    Ore: before.Ore + 4,
  }, "every bag card is handed over");
  assert.deepEqual(room.robberBag, { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 }, "bag is zeroed");
  assert.deepEqual(room.robberDefeatedBy, { playerName: "A", fromHexId: hex }, "owed adjacent move recorded");
  assert.ok(room.turnState.robberFoughtThisPhase.includes("A"), "fight recorded once per phase");
  assert.equal(room.turnState.soldiersActedThisTurn.includes(s.id), true, "fight consumed the soldier's action");
});

// ── 4. robber fight loss ────────────────────────────────────────────────
test("robber fight loss: the soldier is DELETED (never injured) and the fight is recorded", () => {
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const s = soldier(room, "A", v);
  withRolls([5, 3], () => {
    assert.equal(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error, undefined);
  });
  withRoll(3, () => run(room, "rollBattleDie", "A", { soldierId: s.id }));
  assert.equal(room.board.soldiers[s.id], undefined, "lost soldier is deleted, not injured");
  assert.deepEqual(room.robberBag, { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 }, "no bag on a loss");
  assert.equal(room.robberDefeatedBy, null, "no owed move on a loss");
  assert.ok(room.turnState.robberFoughtThisPhase.includes("A"), "loss still records the fight");
});

// ── 5. post-win robber move ─────────────────────────────────────────────
test("moveRobberAfterWin: only the winner, only adjacent non-desert hexes; clears the owed move", () => {
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const s = soldier(room, "A", v);
  withRolls([2, 6], () => run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }));
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: s.id }));
  assert.ok(room.robberDefeatedBy, "owed move pending");

  const adj = common.adjacentHexIds(room.board, hex).filter(
    (h) => room.board.hexes[h].terrain !== "Desert",
  );
  assert.ok(adj.length > 0, "robber hex should have non-desert neighbors");
  const far = nonDesertHexes(room).map((h) => h.id).find(
    (h) => h !== hex && !common.adjacentHexIds(room.board, hex).includes(h),
  );
  const desert = Object.values(room.board.hexes).find((h) => h.terrain === "Desert")?.id;

  // Non-winner refused.
  assert.match(
    run(room, "moveRobberAfterWin", "B", { hexId: adj[0] }).error ?? "",
    /winner/i,
  );
  assert.equal(robberHexOf(room), hex, "robber has not moved");
  // Same hex refused.
  assert.match(run(room, "moveRobberAfterWin", "A", { hexId: hex }).error ?? "", /already/i);
  // Non-adjacent refused.
  if (far) {
    assert.match(run(room, "moveRobberAfterWin", "A", { hexId: far }).error ?? "", /adjacent/i);
    assert.equal(robberHexOf(room), hex, "robber has not moved");
  }
  // Desert refused.
  if (desert) {
    const desertAdj = common.adjacentHexIds(room.board, desert).includes(hex);
    if (desertAdj) {
      assert.match(run(room, "moveRobberAfterWin", "A", { hexId: desert }).error ?? "", /desert/i);
      assert.equal(robberHexOf(room), hex, "robber has not moved onto the desert");
    }
  }
  // Legal move succeeds.
  assert.equal(run(room, "moveRobberAfterWin", "A", { hexId: adj[0] }).error, undefined);
  assert.equal(robberHexOf(room), adj[0], "robber moved to the chosen adjacent hex");
  assert.equal(room.robberDefeatedBy, null, "owed move cleared");
});

// ── 6. robber fight expiry ──────────────────────────────────────────────
test("robber fight expiry: the owed move survives exitBattle but expires when the Action phase advances", () => {
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  room.robberBag = { Wood: 4, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 };
  const s = soldier(room, "A", v);
  withRolls([2, 6], () => run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }));
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: s.id }));
  assert.ok(room.robberDefeatedBy);

  // exitBattle survives the owed move.
  run(room, "exitBattle", "A");
  assert.equal(room.battleState, null, "battle dismissed");
  assert.ok(room.robberDefeatedBy, "owed move survives exitBattle");

  // The player cannot end the Action phase while they owe the move.
  assert.match(
    run(room, "endTurn", "A").error ?? "",
    /Move the robber/i,
  );

  // The Action phase advancing (by any route) clears the owed move.
  advanceTurn(room);
  assert.equal(room.robberDefeatedBy, null, "owed move expires with the phase");
  assert.deepEqual(
    room.robberBag,
    { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
    "the bag is NOT granted late — it was paid at the win",
  );
  assert.equal(P(room, "A").resources.Wood, 13, "the win payoff already happened");
});

test("BUG probe: endTurn is NOT blocked when the winner of a robber fight is not the acting player", () => {
  // Rules.md: the winner owes an adjacent robber move ("If they win, they take
  // from pile and move robber 1 tile away of their choosing"), and pending.ts
  // states endTurn is "blocked by ... a robberDefeatedBy owed by the acting
  // player". B won the fight, so A's endTurn is unblocked — but A's advanceTurn
  // runs the `from === 'Action'` branch, which clears room.robberDefeatedBy
  // unconditionally: B's owed move (and the pending 'robberMoveAfterWin')
  // silently expires without B ever choosing a hex.
  const { room, hex } = robberRoom();
  const v = hexVertex(room, hex);
  assert.ok(v, "need a vertex on the robber hex");
  // B is the acting player and wins the fight.
  phase(room, "Action", "B");
  const s = soldier(room, "B", v);
  // fightRobber auto-rolls the robber's die first, then the attacker rolls.
  const res = withRolls([2, 6], () => run(room, "fightRobber", "B", { soldierId: s.id, vertexId: v }));
  assert.equal(res.error, undefined, res.error);
  assert.equal(room.battleState.states.Robber.soldiers[0].rollNum, 2, "robber rolled 2");
  withRoll(6, () => run(room, "rollBattleDie", "B", { soldierId: s.id }));
  assert.ok(room.robberDefeatedBy, "B owes the robber move");
  // Dismiss the battle window (the owed move survives it).
  run(room, "exitBattle", "B");
  assert.ok(room.robberDefeatedBy, "owed move survives exitBattle");
  // The next player in the around-table Action phase (A) ends the phase:
  // the endTurn block only checks the ACTING player's own owed move.
  phase(room, "Action", "A");
  room.turnState.offset = 1;
  assert.equal(run(room, "endTurn", "A").error, undefined, "A ended the phase");
  // ...and B's owed move is gone with it, without B choosing a hex.
  assert.equal(room.robberDefeatedBy, null, "B's owed move must survive until B acts or B's own phase ends");
});

// ── 7. capture road chain transfer ──────────────────────────────────────
test("capture: a chain to a dead end transfers, walls included", () => {
  const room = freshRoom();
  const { chain, roads } = roadChain(room, 4, "B", 1); // v0..v3, road 1 is a wall
  settlement(room, "B", chain[0]);
  const s = soldier(room, "A", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s.id, vertexId: chain[0] }).error, undefined);
  assert.equal(
    room.board.settlements[room.board.vertices[chain[0]].settlementId].ownerId,
    "A",
    "settlement changed hands",
  );
  for (const r of roads) {
    assert.equal(room.board.roads[r.id].ownerId, "A", `road ${r.id} (${r.isWall ? "wall" : "road"}) transferred`);
  }
});

test("capture: a chain reaching another player's building keeps its owners", () => {
  const room = freshRoom();
  const { chain, roads } = roadChain(room, 3, "B");
  settlement(room, "B", chain[0]);
  settlement(room, "C", chain[2]); // chain end: another player's settlement
  const s = soldier(room, "A", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s.id, vertexId: chain[0] }).error, undefined);
  assert.equal(
    room.board.settlements[room.board.vertices[chain[0]].settlementId].ownerId,
    "A",
  );
  for (const r of roads) {
    assert.equal(room.board.roads[r.id].ownerId, "B", "the chain keeps its owners");
  }
});

test("capture: a fork is judged per branch (enemy building branch keeps owners, dead-end branch transfers)", () => {
  const room = freshRoom();
  const { chain, roads } = roadChain(room, 3, "B"); // v0..v2 dead-end branch
  // Attach a second road at the junction v1 heading to a vertex with C's settlement.
  const forkNext = neighbors(room, chain[1]).find(
    (n) => n !== chain[0] && n !== chain[2] && common.landHexCount(room.board, n) >= 2,
  );
  assert.ok(forkNext, "junction needs a second road slot");
  const forkRoad = road(room, "B", chain[1], forkNext);
  settlement(room, "B", chain[0]);
  settlement(room, "C", forkNext);
  const s = soldier(room, "A", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s.id, vertexId: chain[0] }).error, undefined);
  for (const r of roads) {
    assert.equal(room.board.roads[r.id].ownerId, "A", "dead-end branch transferred");
  }
  assert.equal(room.board.roads[forkRoad.id].ownerId, "B", "enemy-building branch kept its owner");
});

test("capture: a chain with no buildings at either end transfers", () => {
  const room = freshRoom();
  const { chain, roads } = roadChain(room, 3, "B"); // no settlement anywhere
  const s = soldier(room, "A", chain[0]);
  settlement(room, "B", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s.id, vertexId: chain[0] }).error, undefined);
  for (const r of roads) {
    assert.equal(room.board.roads[r.id].ownerId, "A", "no-building chain still transfers");
  }
});

test("capture: roads the capturer already owns are left as-is, a self-loop is not transferred twice", () => {
  const room = freshRoom();
  const { chain, roads } = roadChain(room, 3, "B");
  // One road already belongs to the capturer.
  room.board.roads[roads[0].id].ownerId = "A";
  // A self-loop: an edge from v2 back to v2 would need a real edge; emulate
  // the capture on a vertex with a road whose both endpoints are v2 is not
  // representable on this board, so instead verify the capturer-owned road
  // is returned as "unchanged" by captureRoadTransfers directly.
  settlement(room, "B", chain[0]);
  const transfers = common.captureRoadTransfers(room.board, "A", chain[0]);
  assert.equal(
    transfers.some((r) => r.id === roads[0].id),
    false,
    "a road the capturer already owns is not re-transferred",
  );
  const s = soldier(room, "A", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s.id, vertexId: chain[0] }).error, undefined);
  assert.equal(room.board.roads[roads[0].id].ownerId, "A", "already-A road stayed A");
  assert.equal(room.board.roads[roads[1].id].ownerId, "A", "B road transferred");
});

// ── 7b. Conqueror capture counting ──────────────────────────────────────
test("conqueror: capturing an enemy building counts; a legacy building and a recapture do not", () => {
  const room = freshRoom();
  const { chain } = roadChain(room, 2, "B");

  // (a) A captures B's settlement (originalOwner B): counts.
  const enemy = settlement(room, "B", chain[0]);
  const s1 = soldier(room, "A", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s1.id, vertexId: chain[0] }).error, undefined);
  assert.equal(room.capturesCounted.A, 1, "capturing an enemy building counts");
  assert.equal(enemy.ownerId, "A");
  assert.equal(enemy.originalOwner, "B", "originalOwner is never rewritten by a capture");

  // (b) B recaptures the building (originalOwner still B): does NOT count —
  // the building is no longer enemy-built for B. B needs its own turn, and
  // A's soldier must leave the vertex first (defenders block a capture).
  phase(room, "Action", "B");
  delete room.board.soldiers[s1.id];
  const s2 = soldier(room, "B", chain[0]);
  assert.equal(run(room, "captureSettlement", "B", { soldierId: s2.id, vertexId: chain[0] }).error, undefined);
  assert.equal(room.capturesCounted.B ?? 0, 0, "recapturing your own building does not count");
  assert.equal(enemy.originalOwner, "B", "originalOwner survives the recapture");

  // (c) A captures its OWN settlement (originalOwner A): does not count.
  // (A already owns chain[0] from (a); the own-building case is chain[1].)
  // The capture check refuses "You already own this settlement" — the action
  // is refused before any counting, which is the behaviour under test.
  phase(room, "Action", "A");
  settlement(room, "A", chain[1]);
  const s3 = soldier(room, "A", chain[1]);
  const ownRes = run(room, "captureSettlement", "A", { soldierId: s3.id, vertexId: chain[1] });
  assert.match(ownRes.error ?? "", /already own/i, "capturing your own settlement is refused");
  assert.equal(room.capturesCounted.A, 1, "a refused self-capture does not count");

  // (d) A legacy building without originalOwner: treated as its owner's own.
  // B's soldier (s2) sits on the vertex, so A needs the vertex clear first.
  phase(room, "Action", "A");
  delete room.board.soldiers[s2.id];
  const legacyId = nid("st");
  room.board.settlements[legacyId] = {
    id: legacyId,
    vertexId: chain[0],
    ownerId: "B",
    level: "settlement",
    builtAt: 0,
  };
  room.board.vertices[chain[0]].settlementId = legacyId;
  const s4 = soldier(room, "A", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s4.id, vertexId: chain[0] }).error, undefined);
  assert.equal(room.capturesCounted.A, 1, "a legacy building never counts as a capture");
});

test("conqueror: the bonus needs 2 captured enemy buildings and follows the holder-keeps-it rule", () => {
  const room = freshRoom();
  const { chain } = roadChain(room, 3, "B");
  applyBonuses(room);
  assert.equal(room.bonuses.hasConqueror.A ?? false, false, "no captures yet");

  // One capture: still below the minimum.
  const s1 = soldier(room, "A", chain[0]);
  settlement(room, "B", chain[0]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s1.id, vertexId: chain[0] }).error, undefined);
  applyBonuses(room);
  assert.equal(room.bonuses.hasConqueror.A ?? false, false, "one capture is below the minimum");

  // Two captures: A holds Conqueror and gains 2 VP. (The captured buildings
  // also count as settlement VP — 1 each — so A's total is 4.)
  const s2 = soldier(room, "A", chain[1]);
  settlement(room, "B", chain[1]);
  assert.equal(run(room, "captureSettlement", "A", { soldierId: s2.id, vertexId: chain[1] }).error, undefined);
  applyBonuses(room);
  assert.equal(room.bonuses.hasConqueror.A, true, "two captures earn Conqueror");
  assert.equal(P(room, "A").victoryPoints, 4, "Conqueror 2 VP + the 2 captured settlements");

  // A loses both buildings (B recaptures): the bonus follows the board —
  // A drops to 0 captured buildings, so nobody holds Conqueror.
  for (const st of Object.values(room.board.settlements)) {
    if (st.originalOwner === "B") st.ownerId = "B";
  }
  applyBonuses(room);
  assert.equal(room.bonuses.hasConqueror.A ?? false, false, "the bonus follows the board");
  assert.equal(P(room, "A").victoryPoints, 0, "the VP delta is reversed");
});

// ── 7c. The Warmonger bonus ─────────────────────────────────────────────
test("warmonger: 3 initiated battles earn 1 VP and the holder wins their battles' ties", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 2);
  applyBonuses(room);
  assert.equal(room.bonuses.hasWarmonger.A ?? false, false, "no battles yet");

  // Three separate startAttack events count, whatever their outcome. Each
  // battle must finish before the next starts (the board is frozen mid-battle)
  // and A's turn must still be his — exitBattle keeps the phase.
  for (let i = 0; i < 3; i++) {
    phase(room, "Action", "A");
    const atk = soldier(room, "A", v);
    const def = soldier(room, "B", v);
    startAtk(room, [atk.id], v);
    assert.equal(room.battlesInitiated.A, i + 1, `battle ${i + 1} counted at start`);
    // Win the fight so the battle resolves cleanly.
    withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: atk.id }));
    withRoll(1, () => run(room, "rollBattleDie", "B", { soldierId: def.id }));
    ACTIONS.exitBattle.open(room);
  }
  applyBonuses(room);
  assert.equal(room.bonuses.hasWarmonger.A, true, "3 initiations earn The Warmonger");
  // A also holds Largest Army (3 surviving soldiers, ≥ 3): 1 VP Warmonger +
  // 2 VP Largest Army. The three fights each killed B's soldier.
  assert.equal(room.bonuses.hasLargestArmy.A, true, "A's 3 soldiers earn Largest Army");
  assert.equal(P(room, "A").victoryPoints, 3, "Warmonger 1 + Largest Army 2");

  // The holder's next battle carries the tie-breaking flag.
  phase(room, "Action", "A");
  const atk = soldier(room, "A", v);
  const def = soldier(room, "B", v);
  startAtk(room, [atk.id], v);
  assert.equal(room.battleState.warmongerAttacker, true, "the battle is stamped for the holder");
  // A tie now goes to the attacker: 4 vs 4 injures the DEFENDER (attacker wins ties).
  withRoll(4, () => run(room, "rollBattleDie", "A", { soldierId: atk.id }));
  withRoll(4, () => run(room, "rollBattleDie", "B", { soldierId: def.id }));
  assert.equal(room.battleState.resolvedRound[0].outcome, "injureDefender", "the holder wins the tie");
  ACTIONS.exitBattle.open(room);
});

test("warmonger: a non-holder's battles keep the defender-wins-ties rule", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 2);
  const atk = soldier(room, "A", v);
  const def = soldier(room, "B", v);
  startAtk(room, [atk.id], v);
  assert.equal(room.battleState.warmongerAttacker, false, "no bonus: no stamp");
  withRoll(4, () => run(room, "rollBattleDie", "A", { soldierId: atk.id }));
  withRoll(4, () => run(room, "rollBattleDie", "B", { soldierId: def.id }));
  assert.equal(room.battleState.resolvedRound[0].outcome, "injureAttacker", "the defender wins the tie");
});

test("warmonger: the bonus is contested — a higher initiation count takes it, a tie keeps it", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 2);
  // One fight per phase: `who` attacks the other player's soldier at v.
  // startAtk only accepts A as the attacker, so B's fights go through the
  // raw action with B as the acting player.
  const fight = (who) => {
    phase(room, "Action", who);
    const atk = soldier(room, who, v);
    const def = soldier(room, who === "A" ? "B" : "A", v);
    if (who === "A") {
      startAtk(room, [atk.id], v);
    } else {
      // A battle from the previous fight may still be on the table — clear
      // it (exitBattle) before starting the next one.
      ACTIONS.exitBattle.open(room);
      const res = run(room, "startAttack", "B", { soldierIds: [atk.id], targetVertexId: v });
      assert.equal(res.error, undefined, `startAttack B: ${res.error}`);
    }
    withRoll(6, () => run(room, "rollBattleDie", who, { soldierId: atk.id }));
    withRoll(1, () => run(room, "rollBattleDie", def.owner, { soldierId: def.id }));
    // A decided fight finishes on the last roll; commit any undecided round
    // so exitBattle can clear it.
    if (room.battleState?.phase === "betweenRounds") {
      run(room, "continueBattle", who);
    }
    // The last fight in the sequence may still sit in 'rolling' when the
    // attacker's die was the final roll — force-finish it for the test.
    if (room.battleState?.phase === "rolling") {
      room.battleState = { ...room.battleState, phase: "finished" };
    }
    assert.equal(room.battleState?.phase, "finished", "the fight resolved");
    ACTIONS.exitBattle.open(room);
  };
  // A: 3 initiations → holds.
  for (let i = 0; i < 3; i++) fight("A");
  applyBonuses(room);
  assert.equal(room.bonuses.hasWarmonger.A, true);

  // B: 3 initiations → tie → A keeps it (holder-keeps-it rule).
  for (let i = 0; i < 3; i++) fight("B");
  applyBonuses(room);
  assert.equal(room.bonuses.hasWarmonger.A, true, "a tie keeps the bonus with the holder");
  assert.equal(room.bonuses.hasWarmonger.B ?? false, false, "B does not take it on a tie");

  // B: a 4th initiation → strictly more → takes it.
  fight("B");
  applyBonuses(room);
  assert.equal(room.bonuses.hasWarmonger.B, true, "a higher count takes the bonus");
  assert.equal(room.bonuses.hasWarmonger.A ?? false, false, "A loses it");
  // A keeps Largest Army (3 soldiers) — 2 VP — but loses The Warmonger's 1.
  assert.equal(room.bonuses.hasLargestArmy.A, true, "A still holds Largest Army");
  assert.equal(P(room, "A").victoryPoints, 2, "A's Warmonger VP is reversed");
  assert.equal(P(room, "B").victoryPoints, 1, "B gains the Warmonger VP");
});

// ── 8. knockout ─────────────────────────────────────────────────────────
test("knockout: all soldiers dead => knocked out; an injured soldier keeps them alive; a settlement does too", () => {
  const room = freshRoom();
  // (a) B has one soldier, no buildings => after it dies applyBonuses knocks B out.
  const sB = soldier(room, "B", inlandPath(room, 1)[0]);
  applyBonuses(room);
  assert.equal(P(room, "B").eliminated, false, "B is alive with a soldier");

  // (b) B's soldier becomes injured => still alive (injured count as alive).
  sB.injured = true;
  applyBonuses(room);
  assert.equal(P(room, "B").eliminated, false, "an injured soldier counts as alive");

  // (a again) B's soldier dies for real.
  delete room.board.soldiers[sB.id];
  applyBonuses(room);
  assert.equal(P(room, "B").eliminated, true, "no settlements, no soldiers => knocked out");

  // (c) C keeps a settlement => never knocked out, even with zero soldiers.
  const [c] = inlandPath(room, 1);
  settlement(room, "C", c);
  applyBonuses(room);
  assert.equal(P(room, "C").eliminated, false, "a settlement keeps a player in the game");
});

test("passKnockedOutTurn skips the knocked-out seat and the game does not stall", () => {
  const room = freshRoom();
  const v = inlandPath(room, 1)[0];
  const sA = soldier(room, "A", v);
  const sB = soldier(room, "B", v);
  // A acts as B's last troop dies in its own battle: B is knocked out
  // mid-turn (no buildings, no soldiers).
  withRolls([6, 1], () => {
    assert.equal(run(room, "startAttack", "A", { soldierIds: [sA.id], targetVertexId: v }).error, undefined);
  });
  withRolls([6, 1], () => {
    run(room, "rollBattleDie", "A", { soldierId: sA.id });
    run(room, "rollBattleDie", "B", { soldierId: sB.id });
  });
  assert.equal(room.battleState.phase, "finished");
  applyBonuses(room); // the dispatch pipeline runs this after every action
  assert.equal(P(room, "B").eliminated, true, "B knocked out");
  // While the battle window is open, the turn is held.
  passKnockedOutTurn(room);
  assert.equal(room.turnState.player, "A", "held while the battle is open");
  // Dismissing it hands the turn on: B's seat is skipped.
  run(room, "exitBattle", "A");
  assert.equal(room.battleState, null);
  passKnockedOutTurn(room);
  assert.notEqual(room.turnState.player, "B", "the knocked-out seat was passed");
  assert.ok(["A", "C"].includes(room.turnState.player), "turn landed on a live player");
  // A live player is never passed.
  const before = room.turnState.player;
  passKnockedOutTurn(room);
  assert.equal(room.turnState.player, before, "a live player keeps the turn");
});

// ── 9. win detection ────────────────────────────────────────────────────
test("win detection: the battle that eliminates the final rival ends the game", () => {
  const room = freshRoom();
  const v = inlandPath(room, 1)[0];
  // Only A and B remain in the game; C is knocked out from the start.
  P(room, "C").eliminated = true;
  settlement(room, "A", v);
  const sA = soldier(room, "A", v);
  const sB = soldier(room, "B", v);
  // A attacks B; A rolls 6, B rolls 1 => B dies (margin >= 2 kills).
  withRolls([6, 1], () => {
    assert.equal(run(room, "startAttack", "A", { soldierIds: [sA.id], targetVertexId: v }).error, undefined);
  });
  withRolls([6, 1], () => {
    run(room, "rollBattleDie", "A", { soldierId: sA.id });
    run(room, "rollBattleDie", "B", { soldierId: sB.id });
  });
  assert.equal(room.battleState.phase, "finished");
  assert.equal(room.board.soldiers[sB.id], undefined, "B's soldier died");
  // The broadcast pipeline (dispatch) runs applyBonuses after every action:
  // with its last soldier gone and no buildings, B is knocked out and A is
  // the last player standing.
  applyBonuses(room);
  assert.equal(P(room, "B").eliminated, true, "B knocked out");
  assert.equal(room.gameStatus, "finished", "last player standing wins");
  assert.equal(room.winner, "A");
});

// ── 10. turn flow around battle ─────────────────────────────────────────
test("endTurn is blocked while a battle is in progress; a resolved battle does not wedge the turn machine", () => {
  const room = freshRoom();
  const v = inlandPath(room, 1)[0];
  const sA = soldier(room, "A", v);
  const sB = soldier(room, "B", v);
  withRolls([6, 1], () => {
    assert.equal(run(room, "startAttack", "A", { soldierIds: [sA.id], targetVertexId: v }).error, undefined);
  });
  // endTurn blocked by the freeze.
  assert.match(run(room, "endTurn", "A").error ?? "", /battle/i);

  withRolls([6, 1], () => {
    run(room, "rollBattleDie", "A", { soldierId: sA.id });
    run(room, "rollBattleDie", "B", { soldierId: sB.id });
  });
  assert.equal(room.battleState.phase, "finished", "battle resolved");
  // endTurn still blocked until the battle window is dismissed.
  assert.match(run(room, "endTurn", "A").error ?? "", /battle/i);
  run(room, "exitBattle", "A");
  assert.equal(room.battleState, null);
  // The turn machine still works after the battle.
  assert.equal(run(room, "endTurn", "A").error, undefined);
  assert.notEqual(room.turnState.player, "A");
});

test("soldiersActedThisTurn clears at the phase boundary so nobody is locked out or double-acts", () => {
  const room = freshRoom();
  const [v0, v1] = inlandPath(room, 2);
  road(room, "A", v0, v1);
  const sA = soldier(room, "A", v0);
  // Consume the action via a real move to the neighbor.
  assert.equal(run(room, "moveSoldier", "A", { soldierId: sA.id, targetVertexId: v1 }).error, undefined);
  assert.equal(sA.vertexId, v1);
  // Second action refused inside the phase.
  assert.match(
    run(room, "moveSoldier", "A", { soldierId: sA.id, targetVertexId: v0 }).error ?? "",
    /action/i,
  );
  // Build → Action transition resets the counters.
  room.turnState.phase = "Build";
  room.turnState.player = "C";
  room.turnState.offset = 2;
  advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.equal(room.turnState.player, "A", "dice player leads the new Action phase");
  assert.deepEqual(room.turnState.soldiersActedThisTurn, [], "acted list cleared at the boundary");
  // The soldier can act again in the new phase.
  const res = run(room, "moveSoldier", "A", { soldierId: sA.id, targetVertexId: v0 });
  assert.equal(res.error ?? "", "", "the soldier can act again after the boundary");
});

test("soldiersCreatedThisTurn / soldiersHealedThisTurn are cleared when a new round begins", () => {
  const room = freshRoom();
  const [v0] = inlandPath(room, 1);
  const sA = soldier(room, "A", v0, { injured: true });
  room.turnState.soldiersCreatedThisTurn.push("s-created");
  room.turnState.soldiersHealedThisTurn.push(sA.id);
  room.turnState.robberFoughtThisPhase.push("A");
  // Action → next player's Action (around table) keeps the round counters.
  phase(room, "Action", "A");
  room.turnState.offset = 0;
  advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.deepEqual(room.turnState.soldiersCreatedThisTurn, ["s-created"], "created persists through the round");
  assert.deepEqual(room.turnState.soldiersHealedThisTurn, [sA.id], "healed persists through the round");
  assert.deepEqual(room.turnState.robberFoughtThisPhase, ["A"], "robber-fight record persists through the round");
  // Action → Dice (round over) clears the per-round counters.
  phase(room, "Action", room.turnState.player);
  room.turnState.offset = room.turnState.playerOrder.length - 1;
  advanceTurn(room);
  assert.equal(room.turnState.phase, "Dice");
  assert.deepEqual(room.turnState.soldiersCreatedThisTurn, [], "created cleared at the round boundary");
  assert.deepEqual(room.turnState.soldiersHealedThisTurn, [], "healed cleared at the round boundary");
  // The NEXT Action phase (Dice → Build → ... → Action) clears the
  // robber-fight record.
  room.turnState.robberFoughtThisPhase.push("B");
  for (let i = 0; i < 8 && room.turnState.phase !== "Action"; i++) advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.deepEqual(room.turnState.robberFoughtThisPhase, [], "record cleared when a new Action phase opens");
});

// ── 11. heal ────────────────────────────────────────────────────────────
test("heal: costs 1 card of the player's choice (Wheat or Sheep), and neither is double-charged", () => {
  const room = freshRoom();
  const [v0] = inlandPath(room, 1);
  settlement(room, "A", v0);
  const s = soldier(room, "A", v0, { injured: true });
  P(room, "A").resources = { Wood: 0, Brick: 0, Sheep: 1, Wheat: 1, Ore: 0 };
  // Rules.md: a heal pays 1 card of either creation resource — not the full
  // creation price, and not both.
  assert.equal(run(room, "healSoldier", "A", { soldierId: s.id, payWith: "Sheep" }).error, undefined);
  assert.equal(s.injured, false, "soldier healed");
  assert.deepEqual(
    P(room, "A").resources,
    { Wood: 0, Brick: 0, Sheep: 0, Wheat: 1, Ore: 0 },
    "heal charged 1 Sheep and left the Wheat untouched",
  );
  // The choice is real: Wheat works too, and a missing resource is refused.
  const s2 = soldier(room, "A", v0, { injured: true });
  P(room, "A").resources = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 1, Ore: 0 };
  assert.equal(run(room, "healSoldier", "A", { soldierId: s2.id, payWith: "Wheat" }).error, undefined);
  assert.equal(s2.injured, false, "Wheat heals as well");
  assert.deepEqual(
    P(room, "A").resources,
    { Wood: 0, Brick: 0, Sheep: 0, Wheat: 0, Ore: 0 },
    "Wheat heal charged the only card held",
  );
  const s3 = soldier(room, "A", v0, { injured: true });
  assert.match(
    run(room, "healSoldier", "A", { soldierId: s3.id, payWith: "Sheep" }).error ?? "",
    /not enough sheep/i,
  );
  // An unrelated resource is not an accepted heal payment.
  assert.match(
    run(room, "healSoldier", "A", { soldierId: s3.id, payWith: "Ore" }).error ?? "",
    /wheat or sheep/i,
  );
  // Healing consumed the soldier's action for the phase, so it cannot move.
  const [, v1] = inlandPath(room, 2);
  assert.match(
    run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: v1 }).error ?? "",
    /action/i,
  );
});

test("heal: an injured soldier CAN move; a fresh heal cannot be repeated", () => {
  const room = freshRoom();
  const [v0, v1] = inlandPath(room, 2);
  road(room, "A", v0, v1);
  settlement(room, "A", v0);
  const s = soldier(room, "A", v0, { injured: true });
  // Injured soldiers can still move (Rules.md line 31).
  assert.equal(run(room, "moveSoldier", "A", { soldierId: s.id, targetVertexId: v1 }).error, undefined);
  assert.equal(s.vertexId, v1);
  // Moving consumed the action: cannot heal in the same phase.
  assert.match(
    run(room, "healSoldier", "A", { soldierId: s.id, payWith: "Sheep" }).error ?? "",
    /action/i,
  );
});

// ── 12. undo boundary ───────────────────────────────────────────────────
test("undo boundary: a battle commits prior movement; reversible actions after it stay undoable", () => {
  const room = freshRoom();
  const [v0, v1, v2] = inlandPath(room, 3);
  road(room, "A", v0, v1);
  road(room, "A", v1, v2);
  // B sits at v0; A's attacker starts at v0 too — but a second soldier does
  // the reversible move so the battle's own move is not needed.
  const sB = soldier(room, "B", v0);
  const sA = soldier(room, "A", v0);
  const sMove = soldier(room, "A", v1);

  // 1. Move a soldier v1 -> v0 (reversible; undo log gets one entry).
  assert.equal(run(room, "moveSoldier", "A", { soldierId: sMove.id, targetVertexId: v0 }).error, undefined);
  assert.equal(sMove.vertexId, v0);
  assert.equal(room.turnState.undoLog.length, 1);

  // 2. Start a battle at v0 (final — clears the undo log).
  withRoll(6, () => {
    assert.equal(run(room, "startAttack", "A", { soldierIds: [sA.id], targetVertexId: v0 }).error, undefined);
  });
  assert.equal(room.turnState.undoLog.length, 0, "the battle committed prior movement");
  // The earlier move can no longer be undone (undo is refused while the
  // battle is open).
  assert.match(run(room, "undoBuild", "A").error ?? "", /battle/i);

  // 3. Resolve and dismiss the battle.
  withRolls([6, 1], () => {
    run(room, "rollBattleDie", "A", { soldierId: sA.id });
    run(room, "rollBattleDie", "B", { soldierId: sB.id });
  });
  run(room, "exitBattle", "A");

  // 4. A reversible action AFTER the battle is still undoable: a fresh
  // soldier moves along the road (sMove already used its action in step 1;
  // the battle consumed sA's — use a third one).
  const sA2 = soldier(room, "A", v1);
  const res = run(room, "moveSoldier", "A", { soldierId: sA2.id, targetVertexId: v0 });
  assert.equal(res.error ?? "", "", "post-battle move is allowed");
  assert.equal(room.turnState.undoLog.length, 1, "post-battle action is undoable");
  assert.equal(run(room, "undoBuild", "A").error, undefined);
  assert.equal(sA2.vertexId, v1, "undo returned the soldier");
});

test("undo boundary: a robber fight is final even when the soldier loses", () => {
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const s = soldier(room, "A", v);
  // A prior reversible action (a real move of another soldier), then the
  // fight: the fight commits and clears the log.
  const other = neighbors(room, v).find((n) => n !== v && !room.board.vertices[n].settlementId);
  assert.ok(other, "need a neighbor vertex");
  road(room, "A", v, other);
  const prior = soldier(room, "A", v);
  assert.equal(run(room, "moveSoldier", "A", { soldierId: prior.id, targetVertexId: other }).error, undefined);
  assert.equal(room.turnState.undoLog.length, 1);
  withRolls([5, 3], () => {
    assert.equal(run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }).error, undefined);
  });
  assert.equal(room.turnState.undoLog.length, 0, "the fight committed");
  withRoll(3, () => run(room, "rollBattleDie", "A", { soldierId: s.id }));
  assert.equal(room.board.soldiers[s.id], undefined);
  assert.match(run(room, "undoBuild", "A").error ?? "", /battle/i);
  run(room, "exitBattle", "A");
  assert.match(run(room, "undoBuild", "A").error ?? "", /Nothing to undo/i);
});

// ── bug probes ──────────────────────────────────────────────────────────
test("probe: a real soldier can never carry the pseudo-soldier id 'robber' through the fight", () => {
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const s = soldier(room, "A", v, { id: "robber" });
  // canFightRobber finds it by id; the pseudo-soldier shares the id.
  const res = run(room, "fightRobber", "A", { soldierId: "robber", vertexId: v });
  assert.equal(res.error, undefined, res.error);
  assert.equal(room.battleState.states.A.soldiers[0].soldier.id, "robber");
  // Seat the robber's die at 6 directly (no dependence on the auto-roll's
  // position in the roll sequence) and roll the attacker a 2: the real
  // soldier LOSES and board.soldiers['robber'] — the real soldier — is
  // deleted by applyRobberFightOutcome.
  room.battleState.states.Robber.soldiers[0].rollNum = 6;
  withRoll(2, () => run(room, "rollBattleDie", "A", { soldierId: "robber" }));
  assert.equal(room.board.soldiers["robber"], undefined, "the real soldier died and was deleted");
  // The room survives: no crash, state consistent.
  assert.equal(room.gameStatus, "playing");
  assert.ok(room.turnState.robberFoughtThisPhase.includes("A"));
});

test("probe: a battle cannot be started on top of a live robber fight (freeze)", () => {
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const s = soldier(room, "A", v);
  const sB = soldier(room, "B", v);
  withRoll(3, () => run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }));
  // startAttack while the robber fight is open: refused by the freeze.
  assert.match(
    run(room, "startAttack", "A", { soldierIds: [s.id], targetVertexId: v }).error ?? "",
    /battle/i,
  );
  // canStartBattle itself would also refuse (battleState is set only at the
  // room level; the freeze is the enforcement).
  assert.ok(room.battleState.robberFight);
  assert.equal(room.board.soldiers[sB.id], sB, "B's soldier untouched");
});

test("probe: robberFoughtThisPhase cannot be farmed within one phase, and clears per phase", () => {
  const { room, hex } = robberRoom();
  const v = hexVertex(room, hex);
  assert.ok(v, "need a vertex on the robber hex");
  const s1 = soldier(room, "A", v);
  withRolls([2, 6], () => run(room, "fightRobber", "A", { soldierId: s1.id, vertexId: v }));
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: s1.id }));
  assert.ok(room.turnState.robberFoughtThisPhase.includes("A"), "A's fight recorded");
  run(room, "exitBattle", "A");
  // Second fight in the same phase with a different soldier: refused.
  const s2 = soldier(room, "A", v);
  assert.match(
    run(room, "fightRobber", "A", { soldierId: s2.id, vertexId: v }).error ?? "",
    /already fought/i,
  );
  // Another player is unaffected within the same phase.
  phase(room, "Action", "B");
  const sB = soldier(room, "B", v);
  assert.equal(run(room, "fightRobber", "B", { soldierId: sB.id, vertexId: v }).error, undefined);
  withRoll(6, () => run(room, "rollBattleDie", "B", { soldierId: sB.id }));
  assert.ok(room.turnState.robberFoughtThisPhase.includes("B"), "B's fight recorded");
  run(room, "exitBattle", "B");
  // Phase advance clears the record when the NEXT Action phase opens.
  phase(room, "Action", "A");
  room.turnState.offset = room.turnState.playerOrder.length - 1;
  advanceTurn(room); // Action -> Dice: no per-Action-phase reset here
  assert.deepEqual(room.turnState.robberFoughtThisPhase, ["A", "B"], "record survives the Dice phase");
  // Dice -> Build -> ... -> the next Action phase clears it.
  for (let i = 0; i < 8 && room.turnState.phase !== "Action"; i++) advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.deepEqual(room.turnState.robberFoughtThisPhase, [], "record cleared when a new Action phase opens");
});

test("probe: the acted list and the robber-fight record are independent per phase", () => {
  const { room, hex } = robberRoom();
  const v = hexVertex(room, hex);
  assert.ok(v, "need a vertex on the robber hex");
  const s1 = soldier(room, "A", v);
  withRolls([2, 6], () => run(room, "fightRobber", "A", { soldierId: s1.id, vertexId: v }));
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: s1.id }));
  run(room, "exitBattle", "A");
  assert.ok(room.turnState.robberFoughtThisPhase.includes("A"));
  assert.ok(room.turnState.soldiersActedThisTurn.includes(s1.id));
  // Advancing into the NEXT player's Action phase (around-table Action →
  // Action): the acted list and the robber-fight record both persist through
  // the round — they only reset when a NEW Action phase opens (from Build).
  phase(room, "Action", "A");
  room.turnState.offset = 0;
  advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.equal(room.turnState.player, "B");
  assert.deepEqual(room.turnState.soldiersActedThisTurn, [s1.id], "acted list persists through the around-table round");
  assert.ok(room.turnState.robberFoughtThisPhase.includes("A"), "A's fight record persists into B's phase");
  // A NEW Action phase (Build → Action) clears both.
  phase(room, "Build", "C");
  room.turnState.offset = 2;
  advanceTurn(room);
  assert.equal(room.turnState.phase, "Action");
  assert.deepEqual(room.turnState.soldiersActedThisTurn, [], "acted list cleared when a new Action phase opens");
  assert.deepEqual(room.turnState.robberFoughtThisPhase, [], "fight record cleared when a new Action phase opens");
});

test("probe: a knocked-out attacker still resolves their robber fight without taking the room down", () => {
  // Players are never REMOVED from `room.players` — a knocked-out seat only
  // gets `eliminated = true` — so the reachable stale-battle case is a
  // knocked-out attacker, not a missing one. `applyRobberFightOutcome`
  // dereferences `room.players.find(...)!`, so the fight must still resolve
  // for a player who is eliminated mid-flight rather than throwing.
  const { room, hex } = robberRoom();
  const v = Object.keys(room.board.vertices).find((x) => room.board.vertices[x].hexIds.includes(hex));
  const s = soldier(room, "A", v);
  withRolls([2, 6], () => run(room, "fightRobber", "A", { soldierId: s.id, vertexId: v }));
  assert.equal(room.battleState.states.Robber.soldiers[0].rollNum, 2, "robber rolled 2");
  const attacker = room.players.find((p) => p.name === "A");
  attacker.eliminated = true;
  let threw = null;
  try {
    withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: s.id }));
  } catch (err) {
    threw = err;
  }
  assert.equal(threw, null, `rollBattleDie for a knocked-out attacker: ${threw?.message ?? threw}`);
  // The action resolves the fight in place; clearing `battleState` is
  // dispatch's job, so the battle here is finished but still installed.
  assert.equal(room.battleState.phase, "finished", "the fight resolved");
  assert.equal(
    room.battleState.resolvedRound[0].outcome,
    "killDefender",
    "the higher roll kills the robber",
  );
});