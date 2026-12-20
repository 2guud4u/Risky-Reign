/**
 * Adversarial end-to-end tests for the soldier-vs-soldier battle lifecycle,
 * driving the real action tables headlessly on a fresh room with only the
 * troops each case needs placed by hand. Every die is forced.
 * Run with: node --test test/battleRules.e2e.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "catan-battlerules-"));

const store = await import("../dist/store.js");
const common = await import("common");
const { SOLDIER_ACTIONS } = await import("../dist/actions/soldier.js");
const { PIECE_ACTIONS } = await import("../dist/actions/pieces.js");
const { TURN_ACTIONS } = await import("../dist/actions/turn.js");
const { BATTLE_ACTIONS } = await import("../dist/actions/battle.js");

const ACTIONS = {
  ...SOLDIER_ACTIONS,
  ...PIECE_ACTIONS,
  ...TURN_ACTIONS,
  ...BATTLE_ACTIONS,
};

const BUSY = "A battle is in progress";

// ── fixtures ────────────────────────────────────────────────────────────
let roomSeq = 0;
function freshRoom() {
  const room = store.createGameRoom(`BR${++roomSeq}`, "A");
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
      const next = common
        .adjacentVertexIds(room.board, path.at(-1))
        .find((n) => land(n) && !path.includes(n));
      if (!next) break;
      path.push(next);
    }
    if (path.length === length) return path;
  }
  throw new Error("no inland path");
}
/**
 * A garrison room: `path` inland vertices, A's attacker at path[0] and B's
 * defender troops at path[1]. Nothing else on the board.
 */
function garrisonRoom(nDef = 1, nAtk = 1, opts = {}) {
  const room = freshRoom();
  const [v, w] = inlandPath(room, 2);
  const atk = Array.from({ length: nAtk }, () => soldier(room, "A", v));
  const def = Array.from({ length: nDef }, (_, i) =>
    soldier(room, "B", v, { injured: !!opts.defInjured?.[i] }),
  );
  if (opts.settlement) settlement(room, "B", v);
  return { room, v, w, atk, def };
}
/**
 * Drive a full battle round: `attackerDice` / `defenderDice` are the forced
 * die values in commit order (the order the soldiers were committed). Every
 * roll goes through the real rollBattleDie handler. Returns the battle state
 * after the last roll (whatever phase it landed in).
 */
function driveRound(room, atk, def, attackerDice, defenderDice) {
  const orig = Math.random;
  const q = [...attackerDice, ...defenderDice];
  let i = 0;
  Math.random = () => (q[i++ % q.length] - 1) / 6 + 0.01;
  try {
    atk.forEach((s) => run(room, "rollBattleDie", "A", { soldierId: s.id }));
    def.forEach((s) => run(room, "rollBattleDie", "B", { soldierId: s.id }));
  } finally {
    Math.random = orig;
  }
  return room.battleState;
}
/** Start A's attack with the given attacker soldiers. */
function startAtk(room, ids, v, defenderName) {
  const res = run(room, "startAttack", "A", {
    soldierIds: ids,
    targetVertexId: v,
    defenderName,
  });
  assert.equal(res.error, undefined, `startAttack: ${res.error}`);
  return room.battleState;
}
/** The committed soldier states of one side, keyed by board soldier id. */
const committed = (battle, side) =>
  Object.fromEntries((battle.states[side]?.soldiers ?? []).map((s) => [s.soldier.id, s]));
const aliveOn = (room, v) =>
  Object.values(room.board.soldiers).filter((s) => s.vertexId === v);
const snap = (room) =>
  JSON.stringify({ b: room.board, t: room.turnState, w: room.battlesInitiated });

// ── 1. pairing order ────────────────────────────────────────────────────
test("pairing: 3 attackers vs 1 defender — highest-to-highest pairs index-to-index, reserves untouched", () => {
  const { room, v, atk, def } = garrisonRoom(1, 3);
  startAtk(room, atk.map((s) => s.id), v);
  // Attackers roll 6, 4, 2; the defender rolls 5. Only the front pair
  // (highest attacker vs the defender) is paired. 6 vs 5 is margin 1 → the
  // defender is INJURED. An injured troop is not standing, so the battle is
  // decided: the attacker wins. The reserve attackers (4, 2) never roll and
  // stay untouched.
  const battle = driveRound(room, atk, def, [6, 4, 2], [5]);
  assert.equal(battle.phase, "finished", "the injured defender is not standing → decided");
  const pairs = battle.resolvedRound;
  assert.equal(pairs.length, 1, "only the front pair is paired");
  assert.equal(pairs[0].attackerId, atk[0].id, "highest attacker (6) is the one paired");
  assert.equal(pairs[0].defenderId, def[0].id);
  assert.equal(pairs[0].outcome, "injureDefender", "margin 1 injures");
  assert.equal(committed(battle, "B")[def[0].id].injured, true, "paired defender injured on the battle state");
  assert.ok(room.board.soldiers[atk[1].id], "reserve attacker untouched");
  assert.ok(room.board.soldiers[atk[2].id], "reserve attacker untouched");
  assert.equal(common.resolveBattleOutcome(battle).winner, "A", "the attacker wins");
  assert.equal(room.battlesInitiated.A, 1, "the initiation is counted");
});

test("pairing: 1 attacker vs 3 defenders — highest defender pairs, reserves untouched", () => {
  const { room, v, atk, def } = garrisonRoom(3, 1);
  startAtk(room, atk.map((s) => s.id), v);
  // Attacker rolls 6; defenders roll 5, 4, 2 → the highest defender (5) is
  // the one paired. 6 vs 5 is margin 1 → the defender is INJURED. The two
  // surplus defenders (4, 2) are still standing, so the battle is NOT
  // decided — it sits in betweenRounds. The surplus defenders never rolled.
  const battle = driveRound(room, atk, def, [6], [5, 4, 2]);
  assert.equal(battle.phase, "betweenRounds", "the defender reserves still stand");
  const pairs = battle.resolvedRound;
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].attackerId, atk[0].id);
  assert.equal(pairs[0].defenderId, def[0].id, "highest defender is the one paired");
  assert.equal(pairs[0].outcome, "injureDefender", "margin 1 injures");
  assert.equal(committed(battle, "B")[def[0].id].injured, true, "paired defender injured");
  assert.ok(room.board.soldiers[atk[0].id], "attacker alive");
  assert.ok(room.board.soldiers[def[1].id], "surplus defender untouched");
  assert.ok(room.board.soldiers[def[2].id], "surplus defender untouched");
  assert.equal(common.resolveBattleOutcome(battle).winner, null, "reserves still stand");
  assert.equal(room.battlesInitiated.A, 1, "the initiation is counted regardless of outcome");
});

test("pairing: 2v2 with interleaved values pairs highest-to-highest, index to index", () => {
  const { room, v, atk, def } = garrisonRoom(2, 2);
  startAtk(room, atk.map((s) => s.id), v);
  // Attackers roll 3 then 6; defenders roll 4 then 5. Sorted pairing:
  // A(6)↔B(5) → margin 1 → defender injured; A(3)↔B(4) → margin 1 →
  // attacker injured. Each side keeps one standing troop, so the battle is
  // NOT decided — it sits in betweenRounds with no winner.
  const battle = driveRound(room, atk, def, [3, 6], [4, 5]);
  assert.equal(battle.phase, "betweenRounds", "both sides keep a standing troop");
  const pairs = battle.resolvedRound;
  assert.equal(pairs.length, 2);
  const byId = Object.fromEntries(pairs.map((p) => [p.attackerId, p]));
  assert.equal(byId[atk[1].id].defenderId, def[1].id, "6 pairs with 5");
  assert.equal(byId[atk[1].id].outcome, "injureDefender");
  assert.equal(byId[atk[0].id].defenderId, def[0].id, "3 pairs with 4");
  assert.equal(byId[atk[0].id].outcome, "injureAttacker");
  assert.equal(committed(battle, "A")[atk[0].id].injured, true);
  assert.equal(committed(battle, "B")[def[1].id].injured, true);
  assert.equal(common.resolveBattleOutcome(battle).winner, null, "both sides still stand");
  assert.equal(room.battlesInitiated.A, 1, "the initiation is counted regardless of outcome");
});

// ── 2. MAX_PER_ROUND front line ─────────────────────────────────────────
test("front line: 5v5 — only the first 3 of each side roll, the round still resolves, reserves cannot roll", () => {
  const { room, v, atk, def } = garrisonRoom(5, 5);
  startAtk(room, atk.map((s) => s.id), v);
  // Reserve (4th+) troops may not roll in round 1.
  for (const extra of [atk[3], atk[4], def[3], def[4]]) {
    assert.equal(
      common.canRollBattleDie(room.battleState, extra.owner, extra.id),
      false,
      "reserve soldier must not be rollable",
    );
    const res = run(room, "rollBattleDie", extra.owner, { soldierId: extra.id });
    assert.ok(res.error, "reserve roll refused by the handler");
  }
  // Front line rolls 6,6,6 vs 5,5,5: three pairs, margin 1 → three defenders
  // INJURED. The round must resolve (allSoldiersRolled counts only the front
  // line). The defender reserves (4, 5) are still standing, so the battle is
  // NOT decided — it sits in betweenRounds.
  const battle = driveRound(room, atk.slice(0, 3), def.slice(0, 3), [6, 6, 6], [5, 5, 5]);
  assert.ok(battle, "battle must resolve, not stall");
  assert.equal(battle.phase, "betweenRounds", "the defender reserves still stand");
  assert.equal(battle.round, 1, "the round resolved in round 1");
  assert.equal(battle.resolvedRound.length, 3, "three front-line pairs");
  assert.equal(
    def.slice(0, 3).every((s) => committed(battle, "B")[s.id].injured === true),
    true,
    "front-line defenders injured on the battle state",
  );
  assert.equal(
    atk[3].rollNum ?? null,
    null,
    "reserves never rolled in round 1",
  );
  assert.equal(common.resolveBattleOutcome(battle).winner, null);
  assert.equal(room.battlesInitiated.A, 1, "the initiation is counted regardless of outcome");
  // The defender reserves are now the front line (the injured dropped out).
  assert.deepEqual(
    common.activeSoldiersOf(battle, "B").map((s) => s.soldier.id),
    [def[3].id, def[4].id],
    "the reserves stepped into the front",
  );
});

test("front line: reserves step into the front on the next round after casualties", () => {
  // 3 attackers vs 5 defenders: round 1 (6,6,6 vs 5,5,5) injures the front
  // three defenders, but the defender reserves (4, 5) are standing → the
  // battle is undecided (betweenRounds). After the round is committed,
  // round 2's defender front line must be the reserves.
  const { room, v, atk, def } = garrisonRoom(5, 3);
  startAtk(room, atk.map((s) => s.id), v);
  let battle = driveRound(room, atk, def.slice(0, 3), [6, 6, 6], [5, 5, 5]);
  assert.equal(battle.phase, "betweenRounds", "defender reserves still stand");
  // Commit the round: casualties applied, rolls reset, round 2 opens.
  assert.equal(run(room, "continueBattle", "A").error, undefined);
  battle = room.battleState;
  assert.equal(battle.phase, "rolling");
  assert.equal(battle.round, 2);
  // Round 2's defender front line is the reserves (the injured dropped out).
  assert.deepEqual(
    common.activeSoldiersOf(battle, "B").map((s) => s.soldier.id),
    [def[3].id, def[4].id],
    "the defender reserves stepped into the front",
  );
  // The attacker front line is unchanged (all healthy).
  assert.deepEqual(
    common.activeSoldiersOf(battle, "A").map((s) => s.soldier.id),
    [atk[0].id, atk[1].id, atk[2].id],
    "attacker front line unchanged",
  );
  // The injured defenders are out of the fight; the reserves can roll.
  assert.equal(common.canRollBattleDie(battle, "B", def[3].id), true);
  assert.equal(common.canRollBattleDie(battle, "B", def[0].id), false, "injured stay out");
});

// ── 3. margin rules — the full 36-cell grid ─────────────────────────────
test("margin grid: every (attacker, defender) die pair resolves per the margin rules", () => {
  // Expected outcome of a normal infantry fight, derived from Rules.md:
  //  - margin >= 2 → the loser dies
  //  - margin == 1 → the loser is injured
  //  - tie → the defender wins (attacker loses: margin 0 < 2 → injured)
  const expected = (a, d) => {
    if (a > d) return a - d >= 2 ? "killDefender" : "injureDefender";
    if (d > a) return d - a >= 2 ? "killAttacker" : "injureAttacker";
    return "injureAttacker"; // tie goes to the defender
  };
  for (let a = 1; a <= 6; a++) {
    for (let d = 1; d <= 6; d++) {
      const { room, v, w, atk, def } = garrisonRoom(1, 1);
      startAtk(room, atk.map((s) => s.id), v);
      const orig = Math.random;
      const q = [a, d];
      let i = 0;
      Math.random = () => (q[i++ % q.length] - 1) / 6 + 0.01;
      try {
        run(room, "rollBattleDie", "A", { soldierId: atk[0].id });
        run(room, "rollBattleDie", "B", { soldierId: def[0].id });
      } finally {
        Math.random = orig;
      }
      const pair = room.battleState.resolvedRound[0];
      assert.equal(
        pair.outcome,
        expected(a, d),
        `die mismatch: attacker ${a} vs defender ${d}`,
      );
      // The board reflects it: a kill removes the soldier, an injury keeps it.
      if (pair.outcome === "killDefender")
        assert.equal(room.board.soldiers[def[0].id], undefined, `kill: ${a}v${d}`);
      if (pair.outcome === "injureDefender")
        assert.equal(
          room.board.soldiers[def[0].id]?.injured,
          true,
          `injure: ${a}v${d}`,
        );
      if (pair.outcome === "killAttacker")
        assert.equal(room.board.soldiers[atk[0].id], undefined, `kill: ${a}v${d}`);
      if (pair.outcome === "injureAttacker")
        assert.equal(
          room.board.soldiers[atk[0].id]?.injured,
          true,
          `injure: ${a}v${d}`,
        );
    }
  }
});

// ── 4. injured defender mix ─────────────────────────────────────────────
test("injured mix: only the healthy defender fights; the battle ends when it falls, injured stay injured", () => {
  const { room, v, atk, def } = garrisonRoom(3, 1, {
    defInjured: [true, true, false], // injured, injured, healthy
  });
  startAtk(room, atk.map((s) => s.id), v, "B");
  const battle = room.battleState;
  assert.equal(battle.injuredFight, false, "a mixed group is a normal fight");
  // The injured defenders cannot roll.
  assert.equal(common.canRollBattleDie(battle, "B", def[0].id), false);
  assert.equal(common.canRollBattleDie(battle, "B", def[1].id), false);
  assert.equal(common.canRollBattleDie(battle, "B", def[2].id), true);
  // Only the healthy one is in the front line.
  assert.deepEqual(
    common.activeSoldiersOf(battle, "B").map((s) => s.soldier.id),
    [def[2].id],
  );
  // Attacker rolls 6, the healthy defender rolls 5 → margin 1 → the healthy
  // defender is INJURED. An injured troop is not standing, so the battle is
  // decided and the attacker wins. The two pre-injured defenders never
  // fought: they stay injured on the vertex.
  const battle2 = driveRound(room, atk, [def[2]], [6], [5]);
  assert.equal(battle2.phase, "finished", "the injured defender is not standing → decided");
  assert.equal(room.battlesInitiated.A, 1, "the initiation is counted");
  common.applyRoundCasualties(room.board, battle2);
  assert.equal(room.board.soldiers[def[0].id]?.injured, true, "injured defender 1 survives, injured");
  assert.equal(room.board.soldiers[def[1].id]?.injured, true, "injured defender 2 survives, injured");
  assert.equal(room.board.soldiers[def[2].id]?.injured, true, "healthy defender injured, not killed");
  for (const s of [...def]) {
    assert.equal(room.board.soldiers[s.id]?.vertexId, v, "injured stay on the battle vertex");
  }
  // Attacking the now all-injured group is a SEPARATE injured fight — with a
  // FRESH soldier (atk[0] already spent its one action this phase).
  ACTIONS.exitBattle.open(room);
  const fresh = soldier(room, "A", v);
  const injuredFight = run(room, "startAttack", "A", {
    soldierIds: [fresh.id],
    targetVertexId: v,
    defenderName: "B",
  });
  assert.equal(injuredFight.error, undefined, injuredFight.error);
  assert.equal(room.battleState.injuredFight, true, "the new attack is an injured fight");
  assert.equal(room.battleState.phase, "rolling");
});

test("injured fight: attacking an all-injured group is a roll-off — defender higher survives injured, else dies", () => {
  // Case 1: defender rolls higher → they escape (survive injured).
  {
    const { room, v, atk, def } = garrisonRoom(2, 2, {
      defInjured: [true, true],
    });
    startAtk(room, atk.map((s) => s.id), v, "B");
    assert.equal(room.battleState.injuredFight, true, "an all-injured group is an injured fight");
    // Injured defenders DO roll here — the whole group is committed and in
    // the front line.
    assert.equal(common.canRollBattleDie(room.battleState, "B", def[0].id), true);
    assert.deepEqual(
      common.activeSoldiersOf(room.battleState, "B").map((s) => s.soldier.id),
      def.map((s) => s.id),
      "the whole injured group is in the front line",
    );
    // Attackers 3, 3; defenders 5, 4 → both roll higher → both escape.
    const battle = driveRound(room, atk, def, [3, 3], [5, 4]);
    assert.equal(battle.phase, "finished");
    const pairs = battle.resolvedRound;
    assert.equal(pairs.length, 2, "both injured defenders fight");
    assert.ok(
      pairs.every((p) => p.outcome === "escape"),
      "defenders roll higher → escape",
    );
    assert.ok(room.board.soldiers[def[0].id], "escaped defender survives");
    assert.equal(room.board.soldiers[def[0].id].injured, true, "still injured");
    assert.ok(room.board.soldiers[def[1].id], "second escaped defender survives");
    assert.equal(common.resolveBattleOutcome(battle).winner, "B", "injured win by escaping");
    assert.equal(room.battlesInitiated.A, 1, "A initiated the fight");
  }
  // Case 2: defender rolls lower or equal → they die.
  {
    const { room, v, atk, def } = garrisonRoom(2, 2, {
      defInjured: [true, true],
    });
    startAtk(room, atk.map((s) => s.id), v, "B");
    // Attackers 4, 4; defenders 4, 4 → ties are NOT higher → killDefender.
    const battle = driveRound(room, atk, def, [4, 4], [4, 4]);
    assert.equal(battle.phase, "finished");
    assert.ok(
      battle.resolvedRound.every((p) => p.outcome === "killDefender"),
      "defender not higher → killed",
    );
    common.applyRoundCasualties(room.board, battle);
    assert.equal(room.board.soldiers[def[0].id], undefined, "killed");
    assert.equal(room.board.soldiers[def[1].id], undefined, "killed");
    assert.equal(common.resolveBattleOutcome(battle).winner, "A");
  }
});

test("injured fight: the whole injured group is committed and rolls off together", () => {
  // Two attackers against three injured defenders: an injured fight commits
  // the WHOLE injured group (Rule 28 does not push them out of the line), and
  // the roll-off kills a defender unless it rolls strictly higher.
  const { room, v, atk, def } = garrisonRoom(3, 2, {
    defInjured: [true, true, true],
  });
  startAtk(room, atk.map((s) => s.id), v, "B");
  // All three injured defenders are committed and in the front line.
  assert.deepEqual(
    common.activeSoldiersOf(room.battleState, "B").map((s) => s.soldier.id),
    def.map((s) => s.id),
    "the whole injured group fights",
  );
  // Two attackers vs three defenders pair index-to-index: only the first two
  // defenders meet a die, so the third is surplus and survives untouched.
  // The roll-off escapes only on a STRICTLY higher roll (a tie is not higher),
  // so the 7-roller escapes and the 5-roller dies. Pairs are recorded
  // highest-first, so the escape is listed first.
  const battle = driveRound(room, atk, def, [6, 6], [5, 7, 4]);
  assert.equal(battle.phase, "finished");
  assert.deepEqual(
    battle.resolvedRound.map((p) => p.outcome),
    ["escape", "killDefender"],
    "the higher injured defender escapes, the lower one dies",
  );
  common.applyRoundCasualties(room.board, battle);
  const escaped = battle.resolvedRound.find((p) => p.outcome === "escape").defenderId;
  const killed = battle.resolvedRound.find((p) => p.outcome === "killDefender").defenderId;
  assert.ok(room.board.soldiers[escaped], "the escaping defender survives");
  assert.equal(room.board.soldiers[escaped].injured, true, "and stays injured");
  assert.equal(room.board.soldiers[killed], undefined, "the losing defender dies");
  assert.equal(common.resolveBattleOutcome(battle).winner, "B", "a survivor wins the roll-off");
});

// ── 5. cannon in melee ──────────────────────────────────────────────────
test("cannon melee: pairs by its roll, loses ties, dies on any lost roll", () => {
  // Rule 57 (as amended): a cannon pairs by its roll, LOSES its ties (the
  // defender takes them), and dies on ANY lost roll — cannons are never
  // injured. Rule 37 still governs the loser's fate: a loser is injured
  // unless the winner's roll is 2+ higher. A cannon that LOSES a tie dies
  // outright; a tied pair the defender wins by the normal tie rule.
  const cases = [
    // [attacker type, attacker die, defender type, defender die, expected outcome]
    ["cannon", 4, "infantry", 4, "killAttacker"], // the cannon loses the tie → dies (any lost roll)
    ["cannon", 4, "infantry", 5, "killAttacker"], // cannon dies on ANY lost roll
    ["infantry", 4, "cannon", 4, "injureAttacker"], // the defender cannon wins the tie; the attacker is injured
    ["cannon", 4, "cannon", 5, "killAttacker"], // cannon vs cannon: lost roll → dies
    ["cannon", 6, "cannon", 4, "killDefender"], // cannon vs cannon: won roll kills
    ["cannon", 6, "infantry", 4, "killDefender"], // margin 2 → the defender dies
  ];
  for (const [at, ad, dt, dd, want] of cases) {
    const { room, v, atk, def } = garrisonRoom(1, 1);
    atk[0].type = at;
    def[0].type = dt;
    startAtk(room, atk.map((s) => s.id), v);
    const battle = driveRound(room, atk, def, [ad], [dd]);
    const pair = battle.resolvedRound[0];
    assert.equal(pair.outcome, want, `${at} ${ad} vs ${dt} ${dd}`);
    // A cannon never survives a lost roll — not even injured. The board
    // reflects the verdict only after the round is committed (betweenRounds
    // leaves the board untouched), so commit it first when undecided.
    if (battle.phase === "betweenRounds") common.applyRoundCasualties(room.board, battle);
    if (want === "killAttacker") {
      assert.equal(room.board.soldiers[atk[0].id], undefined, "attacker cannon dead");
      assert.equal(room.board.soldiers[def[0].id]?.injured ?? false, false);
    }
    if (want === "killDefender") {
      assert.equal(room.board.soldiers[def[0].id], undefined, "defender dead");
    }
  }
});

// ── 6. injured attacker ─────────────────────────────────────────────────
test("injured attacker: an injured soldier is refused as an attacker, and a just-created soldier too", () => {
  const { room, v, w, atk, def } = garrisonRoom(1, 1);
  atk[0].injured = true;
  const res = run(room, "startAttack", "A", {
    soldierIds: [atk[0].id],
    targetVertexId: v,
  });
  assert.ok(res.error, "an injured soldier cannot attack");
  assert.match(res.error, /injured/i);
  assert.equal(room.battleState, null);

  // A just-created soldier cannot attack.
  const { room: r2, v: v2, atk: a2 } = garrisonRoom(1, 1);
  r2.turnState.soldiersCreatedThisTurn.push(a2[0].id);
  const res2 = run(r2, "startAttack", "A", {
    soldierIds: [a2[0].id],
    targetVertexId: v2,
  });
  assert.ok(res2.error, "a just-created soldier cannot attack");
  assert.match(res2.error, /created/i);
  assert.equal(r2.battleState, null);
});

// ── 7. forfeit / early end ──────────────────────────────────────────────
test("forfeit: ending an undecided battle marks the attacker as having fled", () => {
  // 3 attackers vs 5 defenders: round 1 (6,6,6 vs 5,5,5) injures the front
  // three defenders, but the defender reserves (4, 5) are standing → the
  // battle is undecided (betweenRounds). The attacker then ends it early.
  const { room, v, atk, def } = garrisonRoom(5, 3);
  startAtk(room, atk.map((s) => s.id), v);
  const battle = driveRound(room, atk, def.slice(0, 3), [6, 6, 6], [5, 5, 5]);
  assert.equal(battle.phase, "betweenRounds", "defender reserves still stand → undecided");
  assert.equal(room.battlesInitiated.A, 1, "the initiation was counted at start");
  const end = run(room, "endBattle", "A");
  assert.equal(end.error, undefined);
  const finished = room.battleState;
  assert.equal(finished.phase, "finished");
  assert.equal(finished.forfeitedBy, "A", "the attacker forfeited");
  assert.equal(common.resolveBattleOutcome(finished).winner, "B");
  assert.equal(room.battlesInitiated.A, 1, "no re-credit on the forfeit");
});

test("forfeit: a decided battle is never flipped into a forfeit by a later endBattle", () => {
  const { room, v, atk, def } = garrisonRoom(1, 1);
  startAtk(room, atk.map((s) => s.id), v);
  // Round 1: attacker 6, defender 4 → defender dies; battle auto-finishes.
  driveRound(room, atk, def, [6], [4]);
  assert.equal(room.battleState.phase, "finished");
  assert.equal(room.battlesInitiated.A, 1);
  // A later endBattle must not re-mark the battle.
  const end = run(room, "endBattle", "A");
  assert.ok(end.error, "a finished battle cannot be ended again");
  assert.equal(room.battleState.forfeitedBy, undefined);
  assert.equal(common.resolveBattleOutcome(room.battleState).winner, "A");
});

// ── 8. Warmonger initiation credit ──────────────────────────────────────
test("warmonger: startAttack credits exactly one initiation per battle, whatever the outcome", () => {
  // Decided: attacker wins (defender killed).
  const { room, v, atk, def } = garrisonRoom(1, 1);
  startAtk(room, atk.map((s) => s.id), v);
  driveRound(room, atk, def, [6], [4]);
  assert.equal(room.battlesInitiated.A, 1, "one credit");
  // The decided-battle winner is stable across repeat outcome reads.
  assert.equal(common.resolveBattleOutcome(room.battleState).winner, "A");
  assert.equal(common.resolveBattleOutcome(room.battleState).winner, "A");

  // Defender wins: the attacker's initiation still counts.
  const g = garrisonRoom(1, 1);
  const { room: r2, v: v2, atk: a2, def: d2 } = g;
  startAtk(r2, a2.map((s) => s.id), v2);
  driveRound(r2, a2, d2, [2], [6]);
  assert.equal(r2.battleState.phase, "finished");
  assert.equal(common.resolveBattleOutcome(r2.battleState).winner, "B");
  assert.equal(r2.battlesInitiated.A, 1, "the attacker is credited for starting");
  assert.equal(r2.battlesInitiated.B ?? 0, 0, "the defender is not credited");

  // A cannon pair can never be a mutual wipeout: a cannon dies on ANY lost
  // roll, so exactly one side's cannon always stands. 2v2 cannons, dice
  // [4,2] vs [5,1] — pairs sort highest-first to (4,5) and (2,1):
  //   (4,5): the attacker loses → its cannon dies.
  //   (2,1): the attacker wins; a cannon wins its margin but only KILLS on a
  //          margin >= 2 or against a cannon, so a margin-1 win INJURES.
  // One injured cannon is not standing, but the battle is not decided either
  // (the attacker still has no living troop, the defender has an injured one),
  // so it sits in betweenRounds.
  const g3 = garrisonRoom(2, 2);
  const { room: r3, v: v3, atk: a3, def: d3 } = g3;
  a3[0].type = "cannon";
  a3[1].type = "cannon";
  d3[0].type = "cannon";
  d3[1].type = "cannon";
  startAtk(r3, a3.map((s) => s.id), v3);
  const wipe = driveRound(r3, a3, d3, [4, 2], [5, 1]);
  assert.deepEqual(
    wipe.resolvedRound.map((p) => p.outcome),
    ["killAttacker", "killDefender"],
    "the losing cannon dies, the winning cannon kills (a cannon victim never injures)",
  );
  common.applyRoundCasualties(r3.board, wipe);
  assert.equal(r3.board.soldiers[a3[0].id], undefined, "the losing attacker cannon is gone");
  assert.equal(r3.board.soldiers[d3[1].id], undefined, "the losing defender cannon is gone");
  assert.equal(common.resolveBattleOutcome(wipe).winner, null, "no side stands: no winner");
  assert.equal(r3.battlesInitiated.A, 1, "the initiation is counted at start, not at resolution");
});

// ── 9. freeze ───────────────────────────────────────────────────────────
test("freeze: every other action is refused with the boardBusy message while the battle rolls", () => {
  const { room, v, w, atk, def } = garrisonRoom(1, 1);
  // A cannon and a ship for the piece-action probes.
  const [v2] = inlandPath(room, 2);
  const cannon = soldier(room, "A", v2, { type: "cannon", stationed: true });
  const ship = (() => {
    const id = nid("ship");
    room.board.ships[id] = { id, vertexId: w, ownerId: "B" };
    return room.board.ships[id];
  })();
  startAtk(room, atk.map((s) => s.id), v);
  // Roll one die so the battle is mid-round (phase 'rolling').
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: atk[0].id }));
  assert.equal(room.battleState.phase, "rolling");

  const before = snap(room);
  const attempts = [
    ["moveSoldier", "A", { soldierId: atk[0].id, targetVertexId: w }],
    ["captureSettlement", "B", { vertexId: w }],
    ["healSoldier", "B", { soldierId: def[0].id }],
    ["cannonAttack", "A", { soldierId: cannon.id, targetSoldierId: def[0].id }],
    ["buildShip", "B", { vertexId: w }],
    ["upgradeRoadToWall", "B", { edgeId: Object.keys(room.board.edges)[0] }],
    ["embarkSoldier", "B", { soldierId: def[0].id, shipId: ship.id }],
    ["endTurn", "A", {}],
  ];
  for (const [action, who, payload] of attempts) {
    const res = run(room, action, who, payload);
    assert.ok(res.error, `${action} must be refused mid-battle`);
    assert.equal(res.error, BUSY, `${action} refused with the busy message`);
  }
  assert.equal(snap(room), before, "state is byte-identical after the refusals");
});

test("freeze: the same refusals hold while the battle sits betweenRounds", () => {
  // 3 attackers vs 5 defenders: round 1 (6,6,6 vs 5,5,5) injures the front
  // three defenders, but the defender reserves stand → betweenRounds.
  const { room, v, w, atk, def } = garrisonRoom(5, 3);
  startAtk(room, atk.map((s) => s.id), v);
  driveRound(room, atk, def.slice(0, 3), [6, 6, 6], [5, 5, 5]);
  assert.equal(room.battleState.phase, "betweenRounds");
  const before = snap(room);
  for (const [action, who, payload] of [
    ["moveSoldier", "A", { soldierId: atk[0].id, targetVertexId: w }],
    ["captureSettlement", "B", { vertexId: w }],
    ["healSoldier", "B", { soldierId: def[0].id }],
    ["endTurn", "A", {}],
  ]) {
    const res = run(room, action, who, payload);
    assert.equal(res.error, BUSY, `${action} refused betweenRounds`);
  }
  assert.equal(snap(room), before, "state byte-identical");
  // The battle's own actions still work betweenRounds.
  assert.equal(run(room, "continueBattle", "B").error, "Only the attacker can continue this battle");
  assert.equal(run(room, "continueBattle", "A").error, undefined);
});

// ── 10. roll legality ───────────────────────────────────────────────────
test("roll legality: ownership, double rolls, dead and out-of-front-line troops, and phase gates", () => {
  const { room, v, w, atk, def } = garrisonRoom(2, 2);
  startAtk(room, atk.map((s) => s.id), v);
  const battle = room.battleState;
  // Not your soldiers.
  assert.equal(common.canRollBattleDie(battle, "B", atk[0].id), false);
  assert.equal(
    run(room, "rollBattleDie", "B", { soldierId: atk[0].id }).error,
    "Cannot roll for this soldier",
  );
  // Roll once, then twice in one round.
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: atk[0].id }));
  assert.equal(committed(battle, "A")[atk[0].id].rollNum, 6);
  assert.equal(common.canRollBattleDie(battle, "A", atk[0].id), false, "no double roll");
  assert.ok(
    run(room, "rollBattleDie", "A", { soldierId: atk[0].id }).error,
    "handler refuses the double roll",
  );
  // Out of the front line (4th of 4... here 2v2, so use a 5v5).
  const g = garrisonRoom(5, 5);
  startAtk(g.room, g.atk.map((s) => s.id), g.v);
  assert.equal(common.canRollBattleDie(g.room.battleState, "A", g.atk[3].id), false);
  assert.ok(
    run(g.room, "rollBattleDie", "A", { soldierId: g.atk[3].id }).error,
    "handler refuses the reserve",
  );
  // Phase gate: not the rolling phase.
  battle.phase = "betweenRounds";
  assert.equal(common.canRollBattleDie(battle, "A", atk[1].id), false);
  assert.ok(
    run(room, "rollBattleDie", "A", { soldierId: atk[1].id }).error,
    "handler refuses outside the rolling phase",
  );
});

// ── 11. exitBattle ──────────────────────────────────────────────────────
test("exitBattle: only clears a finished battle; any socket may dismiss it", () => {
  const { room, v, atk, def } = garrisonRoom(1, 1);
  startAtk(room, atk.map((s) => s.id), v);
  // Mid-battle: exitBattle does nothing (it is an open, not a run).
  const open = ACTIONS.exitBattle.open;
  assert.ok(open, "exitBattle is an open-style action");
  const res = open(room);
  assert.ok(res === undefined || res.broadcast === false);
  assert.ok(room.battleState, "a live battle is not dismissed");
  // Finish it, then dismiss.
  driveRound(room, atk, def, [6], [4]);
  assert.equal(room.battleState.phase, "finished");
  // A non-attacker (the defender) and a spectator socket both dismiss it.
  open(room);
  assert.equal(room.battleState, null);
  open(room);
  assert.equal(room.battleState, null, "nothing left to dismiss");
  assert.equal(room.battlesInitiated.A, 1, "the initiation survived dismissal");
});

test("exitBattle: a pending post-win robber move survives the dismissal", () => {
  const room = freshRoom();
  const [v] = inlandPath(room, 1);
  const atk = [soldier(room, "A", v)];
  // Put the robber on one of the vertex's hexes so the fight is legal.
  const hexes = v ? room.board.vertices[v].hexIds.map((id) => room.board.hexes[id]) : [];
  assert.ok(hexes.length, "vertex has hexes");
  const robberHex = hexes.find((h) => h.terrain !== "Desert") ?? hexes[0];
  robberHex.robber = true;
  // fightRobber creates the 1v1 battle and auto-rolls the robber's die.
  // Force the robber's auto-roll low (1) so the attacker's 6 wins.
  const orig = Math.random;
  Math.random = () => 0.01; // robber rolls 1
  let fight;
  try {
    fight = run(room, "fightRobber", "A", { soldierId: atk[0].id, vertexId: v });
  } finally {
    Math.random = orig;
  }
  assert.equal(fight.error, undefined, fight.error);
  assert.ok(room.battleState?.robberFight, "a robber fight is in progress");
  // The attacker rolls their die (forced 6) — the round resolves and the
  // robber fight pays out immediately.
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: atk[0].id }));
  assert.equal(room.battleState.phase, "finished");
  assert.ok(room.robberDefeatedBy, "the win left a pending post-win robber move");
  assert.equal(room.robberDefeatedBy.playerName, "A");
  // Dismiss the (finished) battle window; the pending move must survive.
  ACTIONS.exitBattle.open(room);
  assert.equal(room.battleState, null);
  assert.ok(room.robberDefeatedBy, "the post-win robber move survives dismissal");
  // The winner may move the robber to an adjacent hex.
  const adjacent = Object.values(room.board.hexes).find(
    (h) =>
      h.id !== robberHex.id &&
      h.terrain !== "Desert" &&
      common.adjacentHexIds?.(room.board, robberHex.id)?.includes(h.id),
  );
  if (adjacent) {
    const mv = run(room, "moveRobberAfterWin", "A", { hexId: adjacent.id });
    assert.equal(mv.error, undefined, mv.error);
    assert.equal(adjacent.robber, true);
    assert.equal(room.robberDefeatedBy, null);
  }
});

// ── 12. survivor placement ──────────────────────────────────────────────
test("survivors: after a battle every survivor (injured included) stays on the vertex, the dead are gone", () => {
  const { room, v, w, atk, def } = garrisonRoom(3, 3);
  startAtk(room, atk.map((s) => s.id), v);
  // Attackers 6,5,5 vs defenders 3,3,3: every pair wins by ≥ 2, so all three
  // defenders die; all attackers live and uninjured. (A margin of exactly 1
  // would INJURE the defender instead — 4 vs 3 is not a kill.)
  const battle = driveRound(room, atk, def, [6, 5, 5], [3, 3, 3]);
  assert.equal(battle.phase, "finished");
  common.applyRoundCasualties(room.board, battle);
  assert.equal(room.board.soldiers[def[0].id], undefined);
  assert.equal(room.board.soldiers[def[1].id], undefined);
  assert.equal(room.board.soldiers[def[2].id], undefined);
  for (const s of atk) {
    assert.equal(room.board.soldiers[s.id]?.vertexId, v, "survivor stays on the vertex");
    assert.equal(room.board.soldiers[s.id]?.injured, false);
  }

  // Mixed outcome with INJURED survivors: 2 attackers (6, 6) vs 2 defenders
  // (5, 5) → both pairs win by 1 → both defenders injured, none standing.
  // The battle is decided, but the injured defenders stay on the battle
  // vertex rather than being removed.
  const g = garrisonRoom(2, 2);
  const { room: r2, v: v2, atk: a2, def: d2 } = g;
  startAtk(r2, a2.map((s) => s.id), v2);
  const mixed = driveRound(r2, a2, d2, [6, 6], [5, 5]);
  assert.equal(mixed.phase, "finished", "no defender is standing");
  common.applyRoundCasualties(r2.board, mixed);
  for (const d of d2) {
    assert.equal(r2.board.soldiers[d.id]?.injured, true, "the injured defender survives");
    assert.equal(r2.board.soldiers[d.id]?.vertexId, v2, "injured stay on the battle vertex");
  }
});

// ── probes ──────────────────────────────────────────────────────────────
test("probe: an incomplete round leaves the original battleState untouched (no half-mutation)", () => {
  const { room, v, atk, def } = garrisonRoom(2, 2);
  startAtk(room, atk.map((s) => s.id), v);
  const battle = room.battleState;
  // Only the attacker rolls; the round cannot complete.
  withRoll(6, () => run(room, "rollBattleDie", "A", { soldierId: atk[0].id }));
  assert.equal(room.battleState, battle, "the same object is still installed");
  assert.equal(battle.phase, "rolling");
  assert.equal(battle.resolvedRound, undefined, "no resolved round yet");
  // The one rolled die IS recorded on the original state (that is the point).
  assert.equal(committed(battle, "A")[atk[0].id].rollNum, 6);
  // Nothing else was touched: no pair data, no phase change, no casualties.
  assert.equal(battle.round, 1);
  assert.equal(Object.keys(battle.states).length, 2);
  assert.equal(room.board.soldiers[atk[0].id]?.injured ?? false, false);
  assert.equal(room.board.soldiers[def[0].id]?.injured ?? false, false);
});

test("probe: applyContinueBattle resets every rollNum — a dead soldier's reset cannot resurrect it", () => {
  const { room, v, atk, def } = garrisonRoom(2, 2);
  startAtk(room, atk.map((s) => s.id), v);
  // Round 1: attackers 6,2 vs defenders 3,3 → pair (6,3): attacker wins by
  // 3 → defender DIES; pair (2,3): attacker injured. One dead, one injured,
  // one alive each → continue.
  driveRound(room, atk, def, [6, 2], [3, 3]);
  assert.equal(room.battleState.phase, "betweenRounds");
  const cont = run(room, "continueBattle", "A");
  assert.equal(cont.error, undefined);
  const battle = room.battleState;
  assert.equal(battle.phase, "rolling");
  assert.equal(battle.round, 2);
  assert.equal(battle.resolvedRound, undefined, "stale replay data cleared");
  // Every committed soldier — dead, injured, or not — has rollNum null.
  for (const side of Object.values(battle.states)) {
    for (const s of side.soldiers) {
      assert.equal(s.rollNum, null, "roll reset");
    }
  }
  // The dead defender stays dead: its reset did not resurrect it.
  assert.equal(committed(battle, "B")[def[0].id].dead, true);
  assert.equal(room.board.soldiers[def[0].id], undefined, "dead soldier gone from the board");
  // Injured troops are out of the front line and cannot roll.
  assert.equal(common.canRollBattleDie(battle, "A", atk[1].id), false, "injured attacker stays out");
  // The surviving defender is the only rollable defender now.
  assert.equal(common.canRollBattleDie(battle, "B", def[1].id), true);
  assert.equal(common.canRollBattleDie(battle, "B", def[0].id), false, "dead defender not rollable");
  // Healthy troops can roll again.
  assert.equal(common.canRollBattleDie(battle, "A", atk[0].id), true);
});

test("probe: battleSideDown and resolveBattleOutcome agree on the winner of every decided state", () => {
  const cases = [
    // [attacker die, defender die, expected sideDown, expected winner]
    [6, 2, true, "A"], // defender dies → side down, attacker wins
    [2, 6, true, "B"], // attacker dies → side down, defender wins
    [6, 5, true, "A"], // defender injured (not standing) → side down, attacker wins
    [5, 6, true, "B"], // attacker injured (not standing) → side down, defender wins
    [4, 4, true, "B"], // tie → attacker injured (not standing) → side down, DEFENDER wins ties
    [1, 1, true, "B"], // tie → attacker injured (not standing) → side down, DEFENDER wins ties
  ];
  for (const [a, d, wantDown, wantWinner] of cases) {
    const { room, v, atk, def } = garrisonRoom(1, 1);
    startAtk(room, atk.map((s) => s.id), v);
    const battle = driveRound(room, atk, def, [a], [d]);
    assert.equal(common.battleSideDown(battle), wantDown, `${a}v${d} sideDown`);
    // The tie is decided (attacker injured → side down), so the CONQUEROR
    // credit follows the tie-break: the DEFENDER wins ties. The battleState
    // installed in the room is the post-credit one (phase finished), so read
    // the winner from it; the pre-credit battle has no `forfeitedBy` flag.
    const credited = room.battleState;
    assert.equal(credited.phase, "finished", `${a}v${d} finished`);
    assert.equal(common.resolveBattleOutcome(credited).winner, wantWinner, `${a}v${d} winner`);
  }
});

test("probe: restoreResolvedRound cannot pair a dead troop (legacy snapshots)", () => {
  const { room, v, w, atk, def } = garrisonRoom(2, 2);
  // Hand-build a legacy-shaped finished battle: round resolved, casualties
  // already applied, rollNums still recorded — including a DEAD defender.
  startAtk(room, atk.map((s) => s.id), v);
  const battle = room.battleState;
  const cA = committed(battle, "A");
  const cB = committed(battle, "B");
  // attacker 6,2 vs defender 3,3: pair (6,3) kills nothing (injures), pair
  // (2,3) injures the attacker. Force a kill instead: 6,2 vs 2,6? Simpler:
  // set the states directly.
  cA[atk[0].id].rollNum = 6;
  cA[atk[1].id].rollNum = 2;
  cB[def[0].id].rollNum = 3;
  cB[def[1].id].rollNum = 6;
  cB[def[1].id].dead = true; // a dead defender that still carries a die
  battle.phase = "finished";
  battle.resolvedRound = undefined;
  common.restoreResolvedRound(battle);
  assert.ok(battle.resolvedRound, "pairs recomputed");
  // The dead defender must NOT appear as a pair partner.
  for (const p of battle.resolvedRound) {
    assert.notEqual(p.defenderId, def[1].id, "a dead troop is never paired");
  }
  // Only the surviving defender pairs; the second attacker pairs with
  // nobody (surplus) — pairRolls pairs min(count) index-to-index.
  assert.equal(battle.resolvedRound.length, 1);
});
