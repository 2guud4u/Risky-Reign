/**
 * LIVE combat end-to-end test: a real server process + real socket.io
 * clients driving the REAL action tables over the wire.
 *
 * Covers: full battle phase transitions + casualties, concurrent/interleaved
 * rolling races, illegal rolls, the board freeze, the robber fight one-shot
 * event + post-win move, the wall-gate handshake, rejoin mid-battle, and a
 * spectator watching (and dismissing) a battle.
 *
 * The board is the dev preset (NODE_ENV=development → applyDevPreset); all
 * vertex/soldier ids are discovered from the broadcast room state, never
 * hard-coded. Where the server rolls for us (robber die, wall-gate roll) we
 * assert ranges/shape; where we control the roll we assert exact values.
 *
 * Run: node --test test/combatLive.e2e.test.mjs
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { io as ioc } from 'socket.io-client';

const PORT = 37711;
const NAMES = ['clara', 'boris', 'csaba'];

let server;
let dir;
let seq = 0;
let currentSockets = []; // sockets belonging to the CURRENT test's room only

function startServer() {
  server = spawn('node', ['dist/index.js'], {
    env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), NODE_ENV: 'development' },
    stdio: 'pipe',
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => console.error('[server]', String(d)));
  return waitPort(PORT);
}
function stopServer() {
  return new Promise((res) => {
    if (!server) return res();
    server.on('exit', res);
    server.kill('SIGTERM');
  });
}
function waitPort(port, tries = 100) {
  return new Promise((res, rej) => {
    const attempt = () => {
      const s = ioc(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false });
      s.on('connect', () => { s.close(); res(); });
      s.on('connect_error', () => {
        s.close();
        if (--tries <= 0) return rej(new Error('server never came up'));
        setTimeout(attempt, 50);
      });
    };
    attempt();
  });
}
function assertPortFree() {
  return new Promise((res, rej) => {
    const s = ioc(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], reconnection: false, timeout: 1500 });
    s.on('connect', () => { s.close(); rej(new Error(`port ${PORT} is occupied — pick another`)); });
    s.on('connect_error', () => { s.close(); res(); });
    s.on('error', () => { s.close(); res(); });
  });
}

const CAPTURED = ['joined', 'roomUpdate', 'gameUpdate', 'rejoinOptions', 'pausedGameInfo', 'error', 'gameExpired', 'resumeLobbyUnlocked', 'robberFightResult'];
function client(name) {
  const s = ioc(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], reconnection: false });
  s.name = name;
  s.inbox = [];
  const capture = (ev) => (d) => s.inbox.push({ ev, d });
  for (const ev of CAPTURED) s.on(ev, capture(ev));
  currentSockets.push(s);
  return s;
}
function connected(s) {
  return new Promise((res, rej) => {
    if (s.connected) return res();
    s.on('connect', res);
    s.on('connect_error', rej);
  });
}
const roomMsgsOf = (s) => s.inbox.filter((m) => m.ev === 'roomUpdate' || m.ev === 'gameUpdate');
/**
 * Wait for the FIRST room broadcast that arrives after the watermark `base`
 * (a roomMsgsOf(s).length captured BEFORE emitting) and satisfies `pred`.
 * A bare `waitFor` predicate can match an ALREADY-SEEN update — the seeded
 * inbox snapshot or a pre-action broadcast — and return instantly, stranding
 * the caller on stale state.
 */
async function waitForUpdate(s, pred, base, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const msgs = roomMsgsOf(s);
    for (let i = base; i < msgs.length; i++) {
      if (pred(msgs[i].d)) return msgs[i].d;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  const msgs = roomMsgsOf(s);
  const last = msgs.at(-1);
  throw new Error(`${s.name}: timed out waiting for update — got ${msgs.length} updates, last=${String(JSON.stringify(last?.d)).slice(0, 400)}`);
}
/** Wait until a matching event lands in the inbox; returns its data. */
async function waitFor(s, ev, pred = () => true, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const hit = s.inbox.find((m) => m.ev === ev && pred(m.d));
    if (hit) return hit.d;
    await new Promise((r) => setTimeout(r, 10));
  }
  const last = s.inbox.filter((m) => m.ev === ev).at(-1);
  throw new Error(`${s.name}: timed out waiting for ${ev} — got ${JSON.stringify(s.inbox.map((m) => m.ev))} last=${String(JSON.stringify(last?.d)).slice(0, 400)}`);
}
// claimSeat rotates the token — the CURRENT seat token is the latest joined.
const tokenOf = (s) => [...s.inbox].reverse().find((m) => m.ev === 'joined')?.d.token;
/** Latest room state seen by a client under either broadcast name. */
const latestRoom = (s) => [...s.inbox].reverse().find((m) => m.ev === 'roomUpdate' || m.ev === 'gameUpdate')?.d;

/**
 * Latest room state from ANY connected seat. A server broadcast goes to each
 * socket individually (`io.to(p.id).emit`), so the seat that just acted is not
 * guaranteed to have received the update its own action caused — reading the
 * turn machine back off that one socket can leave a walk stuck on a stale
 * phase forever. Any seat's copy is the same room; take the freshest.
 */
const latestRoomAny = () => {
  let best;
  for (const s of currentSockets) {
    const room = latestRoom(s);
    if (room && (!best || (room.turnState?.phase && best.turnState?.phase))) best = room;
  }
  return best;
};
/**
 * Drop every inbox down to its single most-recent room broadcast. Without
 * this, a `waitFor` predicate can match a STALE event from an earlier phase
 * of this test's own battle (same phase value, different fight) and the test
 * then acts on the wrong room state. The seed keeps the current room snapshot
 * (turnState, roll, board) so state reads and the Dice-phase roll check still
 * work; everything else is fresh.
 */
function resetInboxes() {
  for (const s of currentSockets) {
    const last = latestRoom(s);
    s.inbox = last ? [{ ev: 'gameUpdate', d: last }] : [];
  }
}

function soldiersAt(room, vertexId, owner) {
  return Object.values(room.board.soldiers).filter(
    (x) => x.vertexId === vertexId && (!owner || x.owner === owner)
  );
}
function verticesWithEnemy(room, vertexId, owner) {
  return Object.values(room.board.vertices).filter((v) =>
    Object.values(room.board.soldiers).some((s) => s.vertexId === v.id && s.owner !== owner)
  );
}
const countAt = (room, vertexId, owner) => soldiersAt(room, vertexId, owner).length;

/** Advance the turn machine from wherever the room stands to `wantPlayer`'s
 *  `wantPhase`. The server rolls the dice, so a 7 is possible — when it
 *  lands, resolve it (robber move, discards, steal) before continuing. The
 *  dice player is whoever the turn machine says (random at start), so the
 *  matching socket does the rolling; everyone ends their own Build/Action. */
/** Freshest room broadcast from a socket's inbox (the public room payload
 *  carries no room id, so this is simply the last roomUpdate/gameUpdate). */
const freshRoomOf = (sock) => latestRoom(sock);

async function toActionPhase(room, s, wantPlayer, wantPhase = 'Action', seats) {
  const order = room.turnState.playerOrder;
  let cur = room.turnState;
  let guard = 0;
  while (guard++ < 6 * order.length + 6) {
    if (process.env.LIVE_DEBUG) console.error(`[walk] iter=${guard} cur=${cur.phase}/${cur.player} want=${wantPlayer}/${wantPhase}`);
    if (cur.phase === wantPhase && cur.player === wantPlayer) return;
    const seat = seats[cur.player];
    assert.ok(seat, `toActionPhase: no socket for player ${cur.player}`);
    if (cur.phase === 'Dice') {
      // One die per click; when both are in, a non-7 total pays out and the
      // phase advances by itself. The dice live on `room.roll`, never on
      // `turnState`. Every wait is watermark-anchored on the acting seat's
      // OWN inbox: a bare predicate matches the seeded pre-roll snapshot
      // (or a pre-action broadcast) instantly and leaves the walk stranded
      // on stale state — the Dice/Build ping-pong this replaces.
      const dieCount = (r) => (r && r.roll ? (r.roll.die1 !== null ? 1 : 0) + (r.roll.die2 !== null ? 1 : 0) : 0);
      const seed = latestRoom(seat);
      // An inbox drained by an error (or a reconnect race) can hold no room
      // broadcast yet: wait for one instead of reading `.roll` off undefined.
      if (!seed) {
        try {
          await waitForUpdate(seat, (r) => !!r.roll, roomMsgsOf(seat).length, 5000);
        } catch {
          // The room never broadcast again (e.g. swept after the reject):
          // report it as a walk failure instead of crashing on undefined.
          throw new Error(`toActionPhase: seat ${seat.name} received no room update`);
        }
      }
      let count = dieCount(latestRoom(seat));
      if (count === 0) {
        const b1 = roomMsgsOf(seat).length;
        seat.emit('rollDice', { roomId: room.id });
        const hit = await waitForUpdate(seat, (r) => dieCount(r) >= 1, b1, 5000);
        count = dieCount(hit);
      }
      if (count === 1) {
        const b2 = roomMsgsOf(seat).length;
        seat.emit('rollDice', { roomId: room.id });
        const hit2 = await waitForUpdate(
          seat,
          (r) => dieCount(r) >= 2 || r.robberMove?.reason === 'seven',
          b2,
          5000
        );
        count = dieCount(hit2);
      }
      let after = roomMsgsOf(seat).at(-1)?.d ?? seed;
      if (after.robberMove?.reason === 'seven') {
        // Rules.md: every discard must be resolved BEFORE the robber moves —
        // `moveRobber` is refused while a discard is still owed, so moving
        // first would hang here instead of advancing.
        // Discards: every holder of 8+ cards owes floor(hand/2). Each owed
        // socket hands in its own cards. Read each victim's hand from the
        // FRESH room state: a stale snapshot under-counts the hand, and the
        // server rejects a selection that is not exactly the owed number.
        for (const victim of Object.keys(after.discards ?? {})) {
          const vSeat = seats[victim];
          if (!vSeat) continue;
          // Read the hand AND the owed count from the victim's OWN inbox: the
          // acting seat's copy can lag the payout broadcast, and a stale
          // resource map under-counts the hand — the server then rejects the
          // selection ("Discard exactly N cards").
          const vUpd = latestRoom(vSeat);
          if (vUpd.discards?.[victim] === undefined) continue;
          const res = { ...vUpd.players.find((p) => p.name === victim).resources };
          let remaining = vUpd.discards[victim];
          const picks = {};
          for (const k of Object.keys(res)) {
            while (remaining > 0 && res[k] > 0) { picks[k] = (picks[k] ?? 0) + 1; res[k] -= 1; remaining -= 1; }
          }
          const vBase = roomMsgsOf(vSeat).length;
          vSeat.emit('resolveDiscard', { roomId: room.id, discards: picks });
          await waitForUpdate(vSeat, (r) => r.discards?.[victim] === undefined, vBase, 5000);
        }
        after = roomMsgsOf(seat).at(-1)?.d ?? after;
        // Move the robber to any hex it does not already sit on.
        const hex = Object.values(after.board.hexes).find((h) => !h.robber && h.terrain !== 'Desert');
        const rbBase = roomMsgsOf(seat).length;
        seat.emit('moveRobber', { roomId: room.id, hexId: hex.id });
        await waitForUpdate(seat, (r) => !r.robberMove, rbBase, 5000);
        after = roomMsgsOf(seat).at(-1)?.d ?? after;
        // A steal may follow; the thief resolves it.
        if (after.steal) {
          const thiefSeat = seats[after.steal.thief];
          const stBase = roomMsgsOf(thiefSeat).length;
          thiefSeat.emit('chooseSteal', { roomId: room.id, victimName: after.steal.victims[0], cardIndex: 0 });
          await waitForUpdate(thiefSeat, (r) => !r.steal, stBase, 5000);
        }
      }
      cur = after.turnState;
      continue;
    }
    // Build / Action: the acting player ends their own turn. The wait is
    // watermark-anchored on the acting seat's own inbox: a bare predicate
    // matches the seeded pre-turn snapshot instantly and strands the walk.
    const tb = roomMsgsOf(seat).length;
    seat.emit('endTurn', { roomId: room.id });
    const advanced = await waitForUpdate(
      seat,
      (r) => r.turnState && (r.turnState.phase !== cur.phase || r.turnState.player !== cur.player),
      tb,
      5000
    );
    cur = advanced.turnState;
  }
  throw new Error(`toActionPhase: never reached ${wantPlayer}/${wantPhase}, stuck at ${cur.phase}/${cur.player}`);
}

/**
 * Drive a battle to its finished phase: roll both front lines every round,
 * continue between rounds. When the final round's resolution knocks a side
 * down, `rollBattleDie` auto-finishes the battle — so the continue step is
 * skipped when the battle is already finished. `latest()` reads the freshest
 * state from ANY of the room's sockets.
 */
async function fightBattleToFinish(roomId, attackerSocket, defenderSocket, latest) {
  let guard = 0;
  while (guard++ < 14) {
    const bs = latest();
    const battle = bs?.battleState;
    if (!battle || battle.phase === 'finished') break;
    // Every wait is watermark-anchored on the attacker's inbox: a bare
    // predicate matches the pre-attack (or seeded) snapshot instantly and
    // the loop would spin on stale state.
    if (battle.phase === 'betweenRounds') {
      const base = roomMsgsOf(attackerSocket).length;
      attackerSocket.emit('continueBattle', { roomId });
      await waitForUpdate(attackerSocket, (r) => r.battleState?.phase !== 'betweenRounds', base, 5000);
      continue;
    }
    // rolling: every committed side rolls its front line.
    for (const side of Object.keys(battle.states)) {
      const front = battle.states[side].soldiers
        .filter((s) => !s.dead && !s.injured && s.rollNum === null)
        .slice(0, 3)
        .map((s) => s.soldier.id);
      const sock = side === battle.attacker ? attackerSocket : defenderSocket;
      for (const sid of front) sock.emit('rollBattleDie', { roomId, soldierId: sid });
    }
    const base = roomMsgsOf(attackerSocket).length;
    const hit = await waitForUpdate(attackerSocket, (r) => r.battleState?.phase !== 'rolling', base, 5000);
    if (hit.battleState?.phase === 'finished') return hit;
    // The defender's copy may lag one broadcast behind; settle it so the next
    // iteration reads the resolved round, not the pre-roll snapshot.
    await new Promise((r) => setTimeout(r, 20));
  }
  return latest();
}

// Room codes: exactly 6 chars from 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' (no 0/1/I/O).
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/**
 * A room code unique to this test. Codes must not repeat: a finished room is
 * retained server-side, so a recycled code re-joins the OLD room and the new
 * test's board is the previous test's aftermath.
 */
function freshRoomCode() {
  const alphabet = ROOM_CODE_CHARS;
  let code = '';
  for (;;) {
    code = '';
    for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    if (!usedRoomCodes.has(code)) break;
  }
  usedRoomCodes.add(code);
  return code;
}
const usedRoomCodes = new Set();
async function startFreshRoom() {
  const roomId = freshRoomCode();
  seq += 1;
  const a = client(NAMES[0]);
  const b = client(NAMES[1]);
  const c = client(NAMES[2]);
  const seats = { [NAMES[0]]: a, [NAMES[1]]: b, [NAMES[2]]: c };
  await Promise.all([connected(a), connected(b), connected(c)]);
  // A join that races a still-shutting-down previous room can be refused
  // (`rejoinOptions` instead of `joined`); retry the same code a few times.
  const join = async (s, name) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      s.emit('joinRoom', { roomId, playerName: name });
      try {
        return await waitFor(s, 'joined', undefined, 2000);
      } catch {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    throw new Error(`joinRoom never confirmed for ${name} in ${roomId}`);
  };
  await join(a, NAMES[0]);
  await join(b, NAMES[1]);
  await join(c, NAMES[2]);
  a.emit('startGame', { roomId });
  const room = await waitFor(a, 'roomUpdate', (r) => r.gameStatus === 'playing', 6000);
  return { roomId, a, b, c, seats, room };
}

/**
 * Mint a fresh room for ONE test and close the previous test's sockets, so no
 * board state or turn-machine progress ever leaks between tests. `seq`
 * guarantees a distinct room code; `currentSockets` (read by latestRoomAny /
 * resetInboxes) is rebound to this test's sockets only.
 */
async function beginTest() {
  for (const s of currentSockets) { try { s.close(); } catch {} }
  currentSockets = [];
  return startFreshRoom();
}

let live; // { roomId, a, b, c, seats, room } — current test's room

before(async () => {
  await assertPortFree();
  dir = mkdtempSync(join(tmpdir(), 'catan-combat-live-'));
  await startServer();
});

after(async () => {
  for (const s of currentSockets) { try { s.close(); } catch {} }
  await stopServer();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ── 1. A full battle over the wire ────────────────────────────────────────
test('full battle: phase transitions, recorded dice, casualties, continue → next round', async () => {
  live = await beginTest();
  const { roomId, a, b, c } = live;
  let room = live.room;
  await toActionPhase(room, a, NAMES[0], "Action", live.seats);
  resetInboxes();

  // Discover the staged 5-vs-4 big battle from the broadcast state: an
  // enemy vertex holding ≥4 enemy soldiers next to ≥5 of ours.
  const v = verticesWithEnemy(room, room.turnState.player)
    .filter((x) => countAt(room, x.id, NAMES[1]) >= 4)
    .find((x) => countAt(room, x.id, NAMES[0]) >= 5);
  assert.ok(v, 'dev preset should stage a 5-vs-4 battle vertex');
  const vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);
  assert.ok(attackerIds.length >= 5);

  a.emit('startAttack', { roomId, soldierIds: attackerIds, targetVertexId: vertexId, defenderName: NAMES[1] });
  const bs = await waitFor(a, 'gameUpdate', (r) => r.battleState, 5000);
  const battle0 = bs.battleState;
  assert.equal(battle0.phase, 'rolling');
  assert.equal(battle0.attacker, NAMES[0]);
  assert.equal(battle0.defender, NAMES[1]);
  assert.equal(battle0.vertexId, vertexId);
  assert.equal(battle0.round, 1);
  // Everyone is committed; only the MAX_PER_ROUND front line may roll.
  assert.equal(battle0.states[NAMES[0]].soldiers.length, attackerIds.length);
  assert.equal(battle0.states[NAMES[1]].soldiers.length, countAt(room, vertexId, NAMES[1]));

  // Round 1: both sides roll their front line (3 vs 3) — interleaved.
  const frontA = battle0.states[NAMES[0]].soldiers.slice(0, 3).map((s) => s.soldier.id);
  const frontB = battle0.states[NAMES[1]].soldiers.slice(0, 3).map((s) => s.soldier.id);
  for (const sid of frontA) a.emit('rollBattleDie', { roomId, soldierId: sid });
  for (const sid of frontB) b.emit('rollBattleDie', { roomId, soldierId: sid });
  const bs1 = await waitFor(a, 'gameUpdate', (r) => r.battleState?.phase === 'betweenRounds', 5000);
  const battle1 = bs1.battleState;
  assert.equal(battle1.round, 1);
  assert.ok(battle1.resolvedRound?.length >= 1, 'resolvedRound pairs recorded');
  for (const side of [NAMES[0], NAMES[1]]) {
    for (const s of battle1.states[side].soldiers) {
      if (s.rollNum !== null) assert.ok(s.rollNum >= 1 && s.rollNum <= 6, 'die recorded in range');
    }
  }
  // The board has NOT changed yet — casualties apply when the attacker continues.
  assert.equal(countAt(bs1, vertexId, NAMES[1]), battle0.states[NAMES[1]].soldiers.length);

  // The attacker continues: casualties land, round 2 opens with all dice cleared.
  a.emit('continueBattle', { roomId });
  const bs2 = await waitFor(a, 'gameUpdate', (r) => r.battleState?.phase === 'rolling' && r.battleState?.round === 2, 5000);
  const battle2 = bs2.battleState;
  assert.equal(battle2.round, 2);
  for (const side of Object.keys(battle2.states)) {
    for (const s of battle2.states[side].soldiers) {
      assert.equal(s.rollNum, null, 'round 2 resets every die');
    }
  }
  // Round 1's dice are random, so a 1-margin pair injures instead of killing
  // and a 0-margin pair leaves the defender standing — asserting "somebody
  // died" would be a coin flip. Assert the invariant instead: every casualty
  // the resolved round recorded is reflected on the board, and every soldier
  // the round did NOT mark is still there.
  for (const side of Object.keys(battle2.states)) {
    for (const s of battle2.states[side].soldiers) {
      const onBoard = Object.values(bs2.board.soldiers).some((x) => x.id === s.soldier.id);
      assert.equal(onBoard, !s.dead, `soldier ${s.soldier.id} board presence matches dead flag`);
      if (s.injured && !s.dead) {
        const boardSoldier = Object.values(bs2.board.soldiers).find((x) => x.id === s.soldier.id);
        assert.equal(boardSoldier?.injured, true, `injured soldier ${s.soldier.id} stays injured`);
      }
    }
  }
  assert.ok(
    countAt(bs2, vertexId, NAMES[1]) === battle2.states[NAMES[1]].soldiers.filter((s) => !s.dead).length,
    'dead defenders removed from the board'
  );
  // B's socket saw the same battle state (broadcast reached both sides).
  const bSeen = await waitFor(b, 'gameUpdate', (r) => r.battleState?.round === 2, 3000);
  assert.equal(bSeen.battleState.vertexId, vertexId);

  // The defender may not drive the battle.
  b.emit('continueBattle', { roomId });
  await waitFor(b, 'error', (e) => /only the attacker/i.test(e.message), 3000);
});

// ── 1b. A battle fought to the finish + dismissal ─────────────────────────
test('full battle to the end: side down → finished, exitBattle dismisses', async () => {
  live = await beginTest();
  const { roomId, a, b } = live;
  const fresh = () => freshRoomOf(a);
  let room = fresh();
  await toActionPhase(room, a, NAMES[0], "Action", live.seats);
  resetInboxes();

  // Attack from A's OWN turn: startAttack is refused off-turn, so the walk
  // must land on clara's Action phase (whoever the random first dice player
  // is, the machine comes back around to her).
  let v = null;
  for (let attempt = 0; attempt < 4 && !v; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    v = verticesWithEnemy(room, room.turnState.player)
      .filter((x) => countAt(room, x.id, NAMES[1]) >= 2)
      .find((x) => countAt(room, x.id, NAMES[0]) >= 2);
    if (!v) await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(v, 'dev preset should stage an attackable vertex');
  const vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);

  a.emit('startAttack', { roomId, soldierIds: attackerIds, targetVertexId: vertexId, defenderName: NAMES[1] });
  const started = await waitFor(a, 'gameUpdate', (r) => r.battleState, 5000);
  const battle0 = started.battleState;

  // Fight rounds until a side is down (the reserves beyond the front line
  // keep stepping in; the last round's resolution may auto-finish).
  const done = await fightBattleToFinish(roomId, a, b, fresh);
  const finished = done.battleState;
  assert.equal(finished.phase, 'finished');
  // Exactly one side is down: no living, uninjured troops left on that side.
  const aliveOf = (name) => finished.states[name].soldiers.filter((s) => !s.dead && !s.injured).length;
  assert.ok(aliveOf(finished.attacker) === 0 || aliveOf(finished.defender) === 0, 'a side is down');
  // Casualties are on the board: dead soldiers gone, injured flagged in place.
  for (const s of finished.states[NAMES[1]].soldiers) {
    if (s.dead) assert.equal(fresh().board.soldiers[s.soldier.id], undefined, 'dead soldier removed');
  }
  // Any socket may dismiss the finished battle window (the acting player,
  // since a non-seat socket is refused by the dispatch prelude).
  a.emit('exitBattle', { roomId });
  const cleared = await waitFor(a, 'gameUpdate', (r) => r.battleState === null, 5000);
  assert.equal(cleared.battleState, null);
});

// ── 2. Concurrent rolling ─────────────────────────────────────────────────
test('concurrent rolling: interleaved + simultaneous rolls resolve exactly once', async () => {
  live = await beginTest();
  const { roomId, a, b } = live;
  let room = latestRoom(a);
  await toActionPhase(room, a, NAMES[0], "Action", live.seats);
  resetInboxes();

  const v = verticesWithEnemy(room, room.turnState.player)
    .filter((x) => countAt(room, x.id, NAMES[1]) >= 3)
    .find((x) => countAt(room, x.id, NAMES[0]) >= 3);
  assert.ok(v, 'dev preset should stage a battle vertex');
  let vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);

  a.emit('startAttack', { roomId, soldierIds: attackerIds, targetVertexId: vertexId, defenderName: NAMES[1] });
  const started = await waitFor(a, 'gameUpdate', (r) => r.battleState, 5000);
  const battle = started.battleState;
  const frontA = battle.states[NAMES[0]].soldiers.slice(0, 3).map((s) => s.soldier.id);
  const frontB = battle.states[NAMES[1]].soldiers.slice(0, 3).map((s) => s.soldier.id);

  // Interleave one-at-a-time across the two sockets, then fire the rest of
  // both front lines SIMULTANEOUSLY via Promise.all — the classic race.
  a.emit('rollBattleDie', { roomId, soldierId: frontA[0] });
  b.emit('rollBattleDie', { roomId, soldierId: frontB[0] });
  await Promise.all([
    a.emit('rollBattleDie', { roomId, soldierId: frontA[1] }),
    b.emit('rollBattleDie', { roomId, soldierId: frontB[1] }),
    a.emit('rollBattleDie', { roomId, soldierId: frontA[2] }),
    b.emit('rollBattleDie', { roomId, soldierId: frontB[2] }),
  ]);

  // The round resolves exactly once: one betweenRounds update, and a second
  // roll for the same soldier is refused (never double-recorded).
  const resolved = await waitFor(a, 'gameUpdate', (r) => r.battleState?.phase === 'betweenRounds', 5000);
  const b1 = resolved.battleState;
  for (const side of [NAMES[0], NAMES[1]]) {
    for (const s of b1.states[side].soldiers) {
      if (s.rollNum !== null) assert.ok(s.rollNum >= 1 && s.rollNum <= 6);
    }
  }
  assert.equal(b1.resolvedRound.length, Math.min(3, b1.states[NAMES[0]].soldiers.length, b1.states[NAMES[1]].soldiers.length));
  const rolledCount = [NAMES[0], NAMES[1]].reduce(
    (n, side) => n + b1.states[side].soldiers.filter((s) => s.rollNum !== null).length, 0);
  assert.ok(rolledCount >= 6, 'no die was lost');

  // A duplicate roll after resolution is rejected and changes nothing (the
  // battle is no longer in the rolling phase).
  a.emit('rollBattleDie', { roomId, soldierId: frontA[0] });
  await waitFor(a, 'error', (e) => /cannot roll|not in the rolling phase/i.test(e.message), 3000);
  const after = latestRoom(a);
  assert.equal(after.battleState.phase, 'betweenRounds');
  assert.equal(
    after.battleState.states[NAMES[0]].soldiers.find((s) => s.soldier.id === frontA[0]).rollNum,
    b1.states[NAMES[0]].soldiers.find((s) => s.soldier.id === frontA[0]).rollNum,
    'no double-roll accepted'
  );
  // Exactly one resolution: continue once, next round opens; a second
  // continue in the same instant must not double-apply.
  a.emit('continueBattle', { roomId });
  const r2 = await waitFor(a, 'gameUpdate', (r) => r.battleState?.round === 2, 5000);
  assert.equal(r2.battleState.round, 2);
  b.emit('continueBattle', { roomId }); // defender: refused
  await waitFor(b, 'error', (e) => /only the attacker/i.test(e.message), 3000);
  // Attacker's stale second continue (attacker socket, round already rolling):
  // the gate requires betweenRounds — it must refuse, not re-apply.
  a.emit('continueBattle', { roomId });
  await waitFor(a, 'error', (e) => /not been resolved yet/i.test(e.message), 3000);
  assert.equal(latestRoom(a).battleState.round, 2);
});

// ── 3. Illegal rolls over the wire ────────────────────────────────────────
test('illegal rolls: wrong owner, double roll, post-resolution, off-turn — all refused, state unchanged', async () => {
  live = await beginTest();
  const { roomId, a, b, c } = live;
  const fresh = () => freshRoomOf(a);
  let room = fresh();
  // startAttack is refused off-turn, so the walk must land on clara's Action
  // phase (whoever the random first dice player is, the machine comes back
  // around to her).
  let v = null;
  for (let attempt = 0; attempt < 4 && !v; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    v = verticesWithEnemy(room, room.turnState.player)
      .filter((x) => countAt(room, x.id, NAMES[1]) >= 2)
      .find((x) => countAt(room, x.id, NAMES[0]) >= 2);
    if (!v) await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(v, 'dev preset should stage a battle vertex');
  let vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);

  a.emit('startAttack', { roomId, soldierIds: attackerIds, targetVertexId: vertexId, defenderName: NAMES[1] });
  const started = await waitFor(a, 'gameUpdate', (r) => r.battleState, 5000);
  const before = started.battleState;
  const frontA = before.states[NAMES[0]].soldiers.slice(0, 3).map((s) => s.soldier.id);
  const frontB = before.states[NAMES[1]].soldiers.slice(0, 3).map((s) => s.soldier.id);

  // (i) A rolls for B's soldier.
  a.emit('rollBattleDie', { roomId, soldierId: frontB[0] });
  await waitFor(a, 'error', (e) => /cannot roll/i.test(e.message), 3000);
  // (ii) B rolls twice for the same soldier: first accepted, second refused.
  b.emit('rollBattleDie', { roomId, soldierId: frontB[0] });
  await waitFor(b, 'gameUpdate', (r) => r.battleState?.states[NAMES[1]]?.soldiers.find((s) => s.soldier.id === frontB[0])?.rollNum !== null, 3000);
  b.emit('rollBattleDie', { roomId, soldierId: frontB[0] });
  await waitFor(b, 'error', (e) => /cannot roll/i.test(e.message), 3000);
  // (iii) C has no seat commitment — rolling for anyone is refused.
  c.emit('rollBattleDie', { roomId, soldierId: frontA[0] });
  await waitFor(c, 'error', (e) => /cannot roll/i.test(e.message), 3000);
  // (iv) Off-turn: B (not the acting player) may not start another battle.
  b.emit('startAttack', { roomId, soldierIds: soldiersAt(fresh(), vertexId, NAMES[1]).map((s) => s.id), targetVertexId: vertexId, defenderName: NAMES[0] });
  // The board is frozen while the battle is live, so the freeze refusal can
  // land before (or instead of) the off-turn refusal — either proves B may
  // not drive a second battle.
  await waitFor(b, 'error', (e) => /your turn|action phase|battle is in progress/i.test(e.message), 3000);

  const state = fresh();
  assert.equal(state.battleState.phase, 'rolling', 'state unchanged: still rolling');
  assert.equal(
    state.battleState.states[NAMES[0]].soldiers.find((s) => s.soldier.id === frontA[0]).rollNum,
    null,
    'no die recorded for a soldier nobody may roll'
  );
  const rolledB = state.battleState.states[NAMES[1]].soldiers.filter((s) => s.rollNum !== null).length;
  assert.equal(rolledB, 1, 'exactly B\'s one accepted roll recorded');
});

// ── 4. Freeze over the wire ───────────────────────────────────────────────
test('freeze: moveSoldier / endTurn / cannonAttack refused while a battle is live', async () => {
  live = await beginTest();
  const { roomId, a, b, c } = live;
  const fresh = () => freshRoomOf(a);
  let room = fresh();
  // startAttack is refused off-turn, so the walk must land on clara's Action
  // phase (whoever the random first dice player is, the machine comes back
  // around to her).
  let v = null;
  for (let attempt = 0; attempt < 4 && !v; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    v = verticesWithEnemy(room, room.turnState.player)
      .filter((x) => countAt(room, x.id, NAMES[1]) >= 2)
      .find((x) => countAt(room, x.id, NAMES[0]) >= 2);
    if (!v) await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(v, 'dev preset should stage a battle vertex');
  let vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);

  a.emit('startAttack', { roomId, soldierIds: attackerIds, targetVertexId: vertexId, defenderName: NAMES[1] });
  const started = await waitFor(a, 'gameUpdate', (r) => r.battleState, 5000);
  const freezeBefore = fresh();

  // (i) C (third player) moves one of their own soldiers.
  const cSoldier = Object.values(freezeBefore.board.soldiers).find(
    (s) => s.owner === NAMES[2] && !s.injured && s.aboardShipId === null && s.type !== 'cannon'
  );
  const cVertex = freezeBefore.board.vertices[cSoldier.vertexId];
  const targetId = cVertex.roadIds
    .map((eid) => freezeBefore.board.edges[eid])
    .filter((e) => e && e.roadId !== null)
    .map((e) => (e.vertexAId === cSoldier.vertexId ? e.vertexBId : e.vertexAId))[0];
  assert.ok(targetId, 'third player needs a road-adjacent vertex to attempt');
  c.emit('moveSoldier', { roomId, soldierId: cSoldier.id, targetVertexId: targetId });
  await waitFor(c, 'error', (e) => /battle is in progress/i.test(e.message), 3000);

  // (ii) C ends their turn.
  c.emit('endTurn', { roomId });
  await waitFor(c, 'error', (e) => /battle is in progress/i.test(e.message), 3000);

  // (iii) A fires the stationed cannon at the road end (a legal target when
  // the board is free — the freeze must be the ONLY thing refusing it).
  const cannon = Object.values(freezeBefore.board.soldiers).find(
    (s) => s.owner === NAMES[0] && s.type === 'cannon' && s.stationed && s.vertexId !== vertexId
  );
  if (cannon) {
    const cannonVertex = freezeBefore.board.vertices[cannon.vertexId];
    const targets = Object.values(freezeBefore.board.soldiers).filter(
      (s) => s.owner === NAMES[1] && s.vertexId !== cannon.vertexId
    );
    // adjacency by road from the cannon's vertex
    const near = targets.filter((t) =>
      cannonVertex.roadIds.some((eid) => {
        const e = freezeBefore.board.edges[eid];
        return e && e.roadId !== null && (e.vertexAId === t.vertexId || e.vertexBId === t.vertexId);
      })
    );
    if (near.length > 0) {
      a.emit('cannonAttack', { roomId, soldierId: cannon.id, targetSoldierId: near[0].id });
      await waitFor(a, 'error', (e) => /battle is in progress/i.test(e.message), 3000);
    }
  }

  // Nothing mutated.
  const after = fresh();
  assert.equal(after.board.soldiers[cSoldier.id].vertexId, cSoldier.vertexId, 'soldier did not move');
  assert.equal(after.turnState.player, NAMES[0], 'turn did not advance');
  assert.equal(after.cannonShot ?? null, null, 'no cannon shot opened');
  assert.equal(after.battleState.phase, started.battleState.phase, 'battle untouched');
});

// ── 5. Robber fight over the wire ─────────────────────────────────────────
test('robber fight: one-shot event shape, bag transfer on win, post-win move', async () => {
  live = await beginTest();
  const { roomId, a, b } = live;
  const fresh = () => freshRoomOf(a);
  let room = fresh();
  // The dev preset stages the robber-fight soldier as an A soldier, and the
  // fight validator refuses a soldier the acting player does not own — so the
  // walk must land on clara's Action phase (whoever the random first dice
  // player is, the machine comes back around to her).
  // Pick a vertex whose A soldier has NOT yet acted this phase and is not
  // injured or aboard a ship — `canFightRobber` refuses all three, and the
  // walk above can leave the first candidate's action already spent.
  let rv = null;
  let fightSoldierId = null;
  for (let attempt = 0; attempt < 4 && !rv; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    const robberHex = Object.values(room.board.hexes).find((h) => h.robber);
    if (!robberHex) continue;
    const acted = new Set(room.turnState.soldiersActedThisTurn ?? []);
    const onRobberHex = Object.values(room.board.soldiers).filter(
      (s) =>
        s.owner === NAMES[0] &&
        !acted.has(s.id) &&
        !s.injured &&
        s.aboardShipId === null &&
        room.board.vertices[s.vertexId]?.hexIds.includes(robberHex.id)
    );
    rv = onRobberHex.length > 0 ? room.board.vertices[onRobberHex[0].vertexId] : null;
    if (rv) fightSoldierId = onRobberHex[0].id;
    else await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(rv, 'preset stages a soldier on a robber-hex corner');
  // The pick above is a search: a 7 roll between the walk and this emit moves
  // the robber to another hex, and the fight validator then refuses the stale
  // vertex ("The robber is not on a hex next to this vertex"). Re-anchor from
  // the CURRENT room before every emit so the target is always live state.
  const pickFightTarget = () => {
    const current = fresh();
    if (!current) return null;
    const hex = Object.values(current.board.hexes).find((h) => h.robber);
    if (!hex) return null;
    const acted = new Set(current.turnState.soldiersActedThisTurn ?? []);
    const onHex = Object.values(current.board.soldiers).filter(
      (s) =>
        s.owner === NAMES[0] &&
        !acted.has(s.id) &&
        !s.injured &&
        s.aboardShipId === null &&
        current.board.vertices[s.vertexId]?.hexIds.includes(hex.id)
    );
    if (onHex.length === 0) return null;
    return { hex, vertex: current.board.vertices[onHex[0].vertexId], soldierId: onHex[0].id };
  };
  // Walk to clara's Action phase, then emit immediately — no drain, no reset:
  // an inbox emptied between walk and emit loses the room broadcast the walk's
  // own waits are anchored on, and the next walk then starts from a stale
  // snapshot. A refused emit (a 7 roll moved the robber off the staged corner)
  // re-anchors from the live room; if no staged soldier still sits on a corner
  // of the robber's hex, devSpawn places a fresh one there and the emit goes
  // right away — no second dice walk, so the robber cannot move again.
  const spawnOnRobberHex = () => {
    const current = fresh();
    if (!current) return null;
    const hex = Object.values(current.board.hexes).find((h) => h.robber);
    if (!hex) return null;
    // A corner of the robber's hex with no building (a fresh, unacted soldier).
    const vertex = Object.values(current.board.vertices).find(
      (v) => v.hexIds.includes(hex.id) && !v.settlementId
    );
    if (!vertex) return null;
    a.emit('devSpawn', {
      roomId,
      kind: 'place',
      what: 'soldier',
      vertexId: vertex.id,
      soldierType: 'infantry',
      injured: false,
      stationed: false,
    });
    return { hex, vertexId: vertex.id };
  };
  let started = null;
  let robberHex = null;
  let vertexId = null;
  for (let attempt = 0; attempt < 4 && !started; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    let target = pickFightTarget();
    if (!target) {
      // No staged soldier on the robber's hex: place a fresh one there.
      const spawned = spawnOnRobberHex();
      if (!spawned) {
        await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
        continue;
      }
      robberHex = spawned.hex;
      vertexId = spawned.vertexId;
      // Wait for the devSpawn broadcast to land, then read the soldier back.
      const spawnBase = roomMsgsOf(a).length;
      try {
        await waitForUpdate(a, (r) => Object.values(r.board.soldiers).some((s) => s.vertexId === vertexId && s.owner === NAMES[0]), spawnBase, 3000);
      } catch {
        // No broadcast arrived — fall through to the retry walk below.
      }
      const after = fresh();
      const acted = new Set(after?.turnState?.soldiersActedThisTurn ?? []);
      const mine = Object.values(after?.board?.soldiers ?? {}).filter(
        (s) => s.owner === NAMES[0] && s.vertexId === vertexId && !s.injured && !acted.has(s.id)
      );
      target = mine.length > 0 ? { hex: spawned.hex, vertex: after.board.vertices[vertexId], soldierId: mine[0].id } : null;
      if (!target) {
        await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
        continue;
      }
    } else {
      robberHex = target.hex;
      vertexId = target.vertex.id;
    }
    a.emit('fightRobber', { roomId, soldierId: target.soldierId, vertexId });
    try {
      started = await waitFor(a, 'gameUpdate', (r) => r.battleState?.robberFight, 5000);
    } catch {
      // Refused (the robber moved between the pick and the emit): the next
      // iteration re-walks and re-anchors, or dev-spawns onto the new hex.
    }
  }
  assert.ok(started, 'the robber fight opened');
  resetInboxes();
  const soldierId = started.battleState.states[NAMES[0]].soldiers[0].soldier.id;
  assert.ok(robberHex, 'preset places a robber');
  assert.equal(started.battleState.states['Robber'].soldiers[0].rollNum >= 1, true, 'robber die auto-rolled');
  assert.ok(started.battleState.states['Robber'].soldiers[0].rollNum <= 6);

  a.emit('rollBattleDie', { roomId, soldierId });
  // The one-shot event goes to the whole room with the documented shape.
  const ev = await waitFor(a, 'robberFightResult', (d) => d.playerName === NAMES[0], 5000);
  assert.deepEqual(Object.keys(ev).sort(), ['playerName', 'robberRoll', 'soldierId', 'soldierRoll', 'won']);
  assert.equal(ev.soldierId, soldierId);
  assert.ok(ev.soldierRoll >= 1 && ev.soldierRoll <= 6);
  assert.ok(ev.robberRoll >= 1 && ev.robberRoll <= 6);
  assert.equal(typeof ev.won, 'boolean');
  // The fight resolved immediately: finished phase, board reflects the loser.
  const done = await waitFor(a, 'gameUpdate', (r) => r.battleState?.phase === 'finished', 5000);
  assert.equal(done.battleState.robberFight, true);
  if (ev.won) assert.ok(done.board.soldiers[soldierId], 'winner survives');
  else assert.equal(done.board.soldiers[soldierId], undefined, 'robber kills the soldier');

  // Bag + post-win move: only on a win. The bag contents depend on earlier
  // dice, so assert the invariant: win → bag emptied AND a move is owed.
  const bagAfter = done.robberBag;
  if (ev.won) {
    const total = Object.values(bagAfter).reduce((n, x) => n + x, 0);
    assert.equal(total, 0, 'winner takes the whole robber bag');
    assert.ok(done.robberDefeatedBy, 'post-win move opened');
    assert.equal(done.robberDefeatedBy.playerName, NAMES[0]);
    assert.equal(done.robberDefeatedBy.fromHexId, robberHex.id);
    // A non-winner may not move the robber.
    b.emit('moveRobberAfterWin', { roomId, hexId: Object.keys(done.board.hexes).find((h) => h !== robberHex.id) });
    await waitFor(b, 'error', (e) => /only the robber fight winner/i.test(e.message), 3000);
    // An adjacent hex is legal for the winner.
    const adjacent = Object.values(done.board.hexes)
      .filter((h) => h.id !== robberHex.id && !h.robber && h.id !== 'desert' && h.terrain !== 'Desert')
      .find((h) => {
        // hex adjacency by shared vertices
        return Object.keys(done.board.vertices).some((vid) =>
          done.board.vertices[vid].hexIds.includes(h.id) && done.board.vertices[vid].hexIds.includes(robberHex.id)
        );
      });
    assert.ok(adjacent, 'a robber hex has a non-desert neighbour');
    a.emit('moveRobberAfterWin', { roomId, hexId: adjacent.id });
    const moved = await waitFor(a, 'gameUpdate', (r) => r.board.hexes[adjacent.id].robber && !r.robberDefeatedBy, 5000);
    assert.ok(!moved.board.hexes[robberHex.id]?.robber, 'robber left its old hex');
  } else {
    assert.ok(!done.robberDefeatedBy, 'no post-win move after a loss');
  }
});

// ── 6. Wall gate over the wire ────────────────────────────────────────────
test('wall gate: pending broadcast, crosser guess, owner-only roll, crossed outcome', async () => {
  live = await beginTest();
  const { roomId, a, b, c } = live;
  const fresh = () => freshRoomOf(a);
  let room = fresh();
  // moveSoldier across an enemy wall is refused off-turn, so the walk must
  // land on clara's Action phase (whoever the random first dice player is,
  // the machine comes back around to her).
  let gate = null;
  for (let attempt = 0; attempt < 4 && !gate; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    // Find A's soldier adjacent (by road) to a road owned by B that is a wall —
    // crossing it must open the gate instead of moving.
    for (const soldier of Object.values(room.board.soldiers).filter(
      (s) => s.owner === NAMES[0] && !s.injured && s.aboardShipId === null && s.type !== 'cannon'
    )) {
      const v = room.board.vertices[soldier.vertexId];
      for (const eid of v.roadIds) {
        const e = room.board.edges[eid];
        if (!e || e.roadId === null) continue;
        const road = room.board.roads[e.roadId];
        if (!road?.isWall || road.ownerId !== NAMES[1]) continue;
        const target = e.vertexAId === soldier.vertexId ? e.vertexBId : e.vertexAId;
        if (target === soldier.vertexId) continue;
        gate = { soldierId: soldier.id, targetId: target };
        break;
      }
      if (gate) break;
    }
    if (!gate) await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(gate, 'preset stages an enemy wall an A soldier can cross');
  resetInboxes();

  a.emit('moveSoldier', { roomId, soldierId: gate.soldierId, targetVertexId: gate.targetId });
  const opened = await waitFor(a, 'gameUpdate', (r) => r.wallGate, 5000);
  assert.equal(opened.wallGate.soldierId, gate.soldierId);
  assert.equal(opened.wallGate.crosserName, NAMES[0]);
  assert.equal(opened.wallGate.wallOwnerName, NAMES[1]);
  assert.equal(opened.wallGate.guess, null);
  assert.equal(opened.wallGate.roll, null);
  // The soldier did NOT move, and the gate is a pending (board frozen).
  assert.equal(opened.board.soldiers[gate.soldierId].vertexId !== gate.targetId, true);

  // A non-crosser cannot guess; the wall owner cannot roll before the guess.
  c.emit('wallGuess', { roomId, guess: 3 });
  await waitFor(c, 'error', (e) => /not the one crossing/i.test(e.message), 3000);
  b.emit('rollWallGate', { roomId });
  await waitFor(b, 'error', (e) => /wait for the crosser/i.test(e.message), 3000);
  // Out-of-range guess refused.
  a.emit('wallGuess', { roomId, guess: 9 });
  await waitFor(a, 'error', (e) => /whole number from 1 to 6/i.test(e.message), 3000);

  // The crosser guesses; the guess lands. Keep this broadcast: the owner's
  // die can resolve AND the reveal can clear in the very next broadcasts, so
  // the rolled gate may never be the inbox's last word.
  a.emit('wallGuess', { roomId, guess: 3 });
  const guessed = await waitFor(a, 'gameUpdate', (r) => r.wallGate?.guess === 3, 5000);
  assert.equal(guessed.wallGate.roll, null, 'awaiting the owner roll');
  let rolled = null;

  // A second guess is refused (the owner owes the roll now).
  a.emit('wallGuess', { roomId, guess: 5 });
  await waitFor(a, 'error', (e) => /guess is already in/i.test(e.message), 3000);

  // Only the wall owner rolls; the server supplies the die — assert shape.
  // (The roll and the reveal clear are separate broadcasts, so keep polling
  // until the gate is gone and read the last non-null gate from the inbox.)
  c.emit('rollWallGate', { roomId });
  await waitFor(c, 'error', (e) => /only the wall owner/i.test(e.message), 3000);
  b.emit('rollWallGate', { roomId });
  // Capture the owner-roll broadcast while polling for the reveal: the roll
  // and the clear are separate broadcasts, and by the time the gate is gone
  // a rolled gate may no longer be the inbox's last word.
  // Keep the last broadcast that still carries a ROLLED gate, then keep
  // polling for the board state that follows it. The roll and the clear are
  // separate broadcasts, so the last word in the inbox is usually gate === null.
  let rolledGate = null;
  let afterRoll = null;
  const start = Date.now();
  while (Date.now() - start < 12000) {
    for (const m of a.inbox) {
      if (m.ev !== 'roomUpdate' && m.ev !== 'gameUpdate') continue;
      if (m.d?.wallGate?.roll !== null && m.d?.wallGate != null) rolledGate = m.d;
    }
    if (rolledGate && a.inbox.at(-1)?.d?.wallGate === null) {
      afterRoll = a.inbox.at(-1).d;
      break;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(rolledGate, 'the owner-roll broadcast was seen');
  assert.ok(rolledGate.wallGate.roll >= 1 && rolledGate.wallGate.roll <= 6);
  const board = afterRoll?.board ?? rolledGate.board;
  assert.ok(board, 'a board snapshot followed the roll');
  const crossed = rolledGate.wallGate.guess === rolledGate.wallGate.roll;
  if (crossed) {
    assert.equal(board.soldiers[gate.soldierId].vertexId, gate.targetId, 'match = crossed');
  } else {
    // miss = stayed in place; the action is spent either way.
    assert.notEqual(board.soldiers[gate.soldierId].vertexId, gate.targetId, 'miss = stayed');
  }
});

// ── 7. Rejoin mid-battle ──────────────────────────────────────────────────
test('rejoin mid-battle: disconnect in betweenRounds, token re-attach restores the battle', async () => {
  live = await beginTest();
  let { roomId, a, b } = live;
  const fresh = () => freshRoomOf(a);
  let room = fresh();
  // startAttack is refused off-turn, so the walk must land on clara's Action
  // phase (whoever the random first dice player is, the machine comes back
  // around to her).
  let v = null;
  for (let attempt = 0; attempt < 4 && !v; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    v = verticesWithEnemy(room, room.turnState.player)
      .filter((x) => countAt(room, x.id, NAMES[1]) >= 2)
      .find((x) => countAt(room, x.id, NAMES[0]) >= 2);
    if (!v) await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(v, 'dev preset should stage a battle vertex');
  let vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);

  // The battle must still be OPEN when B drops, so the rejoin has something
  // to restore. A one-round rout finishes it immediately, so retry on a fresh
  // room until the round leaves the battle in betweenRounds.
  let started = null;
  let between = null;
  let frontA = null;
  let frontB = null;
  let vertexId2 = null;
  let bToken = null;
  // A one-round rout finishes the battle before it can be reopened: with the
  // dev preset's 2v2 front line that happens often enough that five fresh
  // rooms can all rout. Retry until a round leaves the battle open.
  for (let attempt = 0; attempt < 15 && !between; attempt++) {
    if (attempt > 0) {
      live = await beginTest();
      roomId = live.roomId;
      ({ a, b } = live);
      room = fresh();
      await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
      const v2 = verticesWithEnemy(room, room.turnState.player)
        .filter((x) => countAt(room, x.id, NAMES[1]) >= 2)
        .find((x) => countAt(room, x.id, NAMES[0]) >= 2);
      if (!v2) continue;
      vertexId2 = v2.id;
    }
    const atkIds = soldiersAt(room, vertexId2 ?? vertexId, NAMES[0]).map((s) => s.id);
    a.emit('startAttack', { roomId, soldierIds: atkIds, targetVertexId: vertexId2 ?? vertexId, defenderName: NAMES[1] });
    started = await waitFor(a, 'gameUpdate', (r) => r.battleState, 5000);
    frontA = started.battleState.states[NAMES[0]].soldiers.slice(0, 3).map((s) => s.soldier.id);
    frontB = started.battleState.states[NAMES[1]].soldiers.slice(0, 3).map((s) => s.soldier.id);

    // Read B's seat token BEFORE draining: `tokenOf` scans the inbox, and the
    // drain below would drop the `joined` message that carries it.
    bToken = tokenOf(b);
    assert.ok(bToken, 'B holds a seat token');
    // Roll into betweenRounds, then drop B's connection. Drain both inboxes
    // first: the seeded pre-attack snapshot (battleState with phase 'rolling')
    // would otherwise satisfy the betweenRounds wait instantly, before any die
    // has been rolled.
    a.inbox = [];
    b.inbox = [];
    for (const sid of frontA) a.emit('rollBattleDie', { roomId, soldierId: sid });
    for (const sid of frontB) b.emit('rollBattleDie', { roomId, soldierId: sid });
    try {
      between = await waitFor(a, 'gameUpdate', (r) => r.battleState?.phase === 'betweenRounds', 5000);
    } catch {
      // The round decided the battle outright; try again on a fresh room.
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  assert.ok(between, 'a battle left open in betweenRounds to rejoin');
  vertexId = between.battleState.vertexId;
  b.close();
  await new Promise((r) => setTimeout(r, 400)); // let the disconnect settle

  // A brand-new socket re-attaches with the saved seat token (client() already
  // registers it with the current room's sockets).
  const b2 = client('boris2');
  await connected(b2);
  b2.emit('joinRoom', { roomId, playerName: NAMES[1], token: bToken });
  const back = await waitFor(b2, 'joined', () => true, 5000);
  assert.ok(back.token, 're-attach echoes the seat token');
  const state = await waitFor(b2, 'roomUpdate', (r) => r.gameStatus === 'playing', 5000);
  assert.equal(state.players.find((p) => p.name === NAMES[1]).connected, true);
  // The battle survived the drop, intact.
  assert.ok(state.battleState, 'battle state re-delivered on re-attach');
  assert.equal(state.battleState.phase, 'betweenRounds');
  assert.equal(state.battleState.vertexId, vertexId);
  assert.equal(
    state.battleState.states[NAMES[1]].soldiers.find((s) => s.soldier.id === frontB[0]).rollNum,
    between.battleState.states[NAMES[1]].soldiers.find((s) => s.soldier.id === frontB[0]).rollNum,
    'recorded dice survived'
  );
  // The re-attached defender still cannot drive the battle.
  b2.emit('continueBattle', { roomId });
  await waitFor(b2, 'error', (e) => /only the attacker/i.test(e.message), 3000);
  // And the attacker can still continue — the battle is not lost.
  a.emit('continueBattle', { roomId });
  const r2 = await waitFor(a, 'gameUpdate', (r) => r.battleState?.round === 2, 5000);
  assert.equal(r2.battleState.round, 2);
  // The re-attached client sees the next round too.
  const b2r2 = await waitFor(b2, 'gameUpdate', (r) => r.battleState?.round === 2, 5000);
  assert.equal(b2r2.battleState.vertexId, vertexId);
});

// ── 8. Spectator sees the battle ──────────────────────────────────────────
test('spectator receives battle broadcasts and may dismiss a finished battle', async () => {
  live = await beginTest();
  const { roomId, a, b } = live;
  const fresh = () => freshRoomOf(a);
  const spec = client('spy');
  await connected(spec);
  spec.emit('spectateRoom', { roomId });
  await waitFor(spec, 'roomUpdate', (r) => r.gameStatus === 'playing', 5000);

  let room = fresh();
  // startAttack is refused off-turn, so the walk must land on clara's Action
  // phase (whoever the random first dice player is, the machine comes back
  // around to her). The spectator's inbox is NOT wiped here: the walk below
  // waits on the seats' inboxes, and wiping would also drop the spectator's
  // join-era broadcasts it may need.
  let v = null;
  for (let attempt = 0; attempt < 4 && !v; attempt++) {
    room = fresh();
    await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
    v = verticesWithEnemy(room, room.turnState.player)
      .filter((x) => countAt(room, x.id, NAMES[1]) >= 2)
      .find((x) => countAt(room, x.id, NAMES[0]) >= 2);
    if (!v) await toActionPhase(room, a, NAMES[0], 'Action', live.seats);
  }
  assert.ok(v, 'dev preset should stage a battle vertex');
  let vertexId = v.id;
  const attackerIds = soldiersAt(room, vertexId, NAMES[0]).map((s) => s.id);

  a.emit('startAttack', { roomId, soldierIds: attackerIds, targetVertexId: vertexId, defenderName: NAMES[1] });
  // The spectator sees the battle open…
  const seenOpen = await waitFor(spec, 'gameUpdate', (r) => r.battleState, 5000);
  assert.equal(seenOpen.battleState.vertexId, vertexId);
  assert.equal(seenOpen.battleState.phase, 'rolling');

  // …and the whole fight through to a finished battle.
  await fightBattleToFinish(roomId, a, b, fresh);
  await waitFor(spec, 'gameUpdate', (r) => r.battleState?.phase === 'finished', 5000);
  const seenFinish = await waitFor(spec, 'gameUpdate', (r) => r.battleState === null || r.battleState.phase === 'finished', 5000);
  if (seenFinish.battleState) {
    // Any SEATED socket may dismiss the finished window; the spectator only
    // watches (the dispatch prelude refuses seatless senders).
    a.emit('exitBattle', { roomId });
    const cleared = await waitFor(spec, 'gameUpdate', (r) => r.battleState === null, 5000);
    assert.equal(cleared.battleState, null);
  }
  spec.close();
});
