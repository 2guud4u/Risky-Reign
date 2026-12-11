/**
 * verify-riskyreign drive — headless protocol driver for one RiskyReign room.
 *
 *   node drive.mjs --port 39001 --scenario <name> [--evidence <dir>] [--repo <path>]
 *
 * Scenarios (each exits 0 on success, 1 on any failed assertion; every
 * assertion is printed as PASS/FAIL with the observed value):
 *
 *   lobby        connect, quickPlay → joinRoom → name → roomUpdate shows the
 *                seat; second client joins; startGame moves both to playing.
 *   setup        lobby, then both clients place a settlement + road through
 *                the real action events; setup completes into the Dice phase.
 *                Uses the room board's own legal-spot data (no hard-coded ids).
 *   banktrade    lobby+setup, roll to the first Build phase (resolving a 7's
 *                discards / robber move / steal), then a real bankTrade
 *                through the socket; asserts resources moved.
 *   pauseResume  lobby+setup+start, host pauseGame with passwords, a fresh
 *                client sees pausedGameInfo, host openResumeLobby, the seat
 *                claims back in with the lobby password.
 *
 * The driver talks the same socket.io protocol the browser uses (common's
 * ClientToServerEvents); it is the harness for the protocol-level proof. For
 * the rendered UI, use the browser recipe in SKILL.md.
 *
 * Wait discipline: every `emit` is preceded by an inbox mark (emitLog does
 * it), and `until` only accepts events received after that mark — a wait can
 * never be satisfied by a pre-existing update. State reads (lastEvent) always
 * follow a completed wait, so the board/turn they see is the one the server
 * just sent.
 *
 * Evidence: with --evidence <dir>, writes <dir>/transcript.log (every emit
 * and received event, truncated payloads) and <dir>/result.json.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}
const PORT = Number(arg('port') ?? 39001);
const SCENARIO = arg('scenario');
const EVIDENCE = arg('evidence');
const REPO = arg('repo');

// socket.io-client lives in the repo's root node_modules (ui workspace dep).
const { io } = require(REPO ? require.resolve('socket.io-client', { paths: [REPO] }) : 'socket.io-client');

const logLines = [];
 /** The room a scenario left running (host socket + code); released at exit. */
 let liveRoom = null;
const results = [];
function log(line) {
  logLines.push(line);
  if (EVIDENCE) appendFileSync(join(EVIDENCE, 'transcript.log'), line + '\n');
  else console.log(line);
}
function check(name, ok, observed) {
  results.push({ name, ok, observed });
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${observed !== undefined ? ` — ${JSON.stringify(observed)}` : ''}`);
  if (!ok) process.exitCode = 1;
}

function connect() {
  const s = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], reconnection: false });
  s.inbox = [];
  s.waiters = [];
  s.markAt = 0;
  s.onAny((event, payload) => {
    const brief = JSON.stringify(payload, (k, v) =>
      typeof v === 'string' && v.length > 120 ? v.slice(0, 120) + '…' : v
    );
     log(`  ← ${event} ${brief?.slice(0, 3000) ?? ''}`);
    s.inbox.push({ event, payload, at: Date.now() });
    for (const w of s.waiters.splice(0)) w();
  });
  /** Emit + mark: everything `until` accepts afterwards arrived after this. */
  s.emitLog = (event, payload) => {
    log(`  → ${event} ${JSON.stringify(payload ?? {}).slice(0, 200)}`);
    s.markAt = s.inbox.length;
    s.emit(event, payload);
  };
  /** Wait until `pred` matches an event received since the last emitLog. */
  s.until = async (pred, what, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = s.inbox.slice(s.markAt).find(pred);
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error(`timeout waiting for ${what}`);
      await new Promise((res) => {
        const w = () => { clearTimeout(t); res(); };
        const t = setTimeout(w, 50);
        s.waiters.push(w);
      });
    }
  };
  s.lastEvent = (name) => [...s.inbox].reverse().find((e) => e.event === name);
  /** Latest room state this socket has seen (gameUpdate wins over roomUpdate). */
  s.roomState = () =>
    s.lastEvent('gameUpdate')?.payload ?? s.lastEvent('roomUpdate')?.payload ?? null;
  return s;
}

/** Join a room as a named seat; returns the seat token and the room state. */
async function joinSeat(s, roomId, name) {
  s.emitLog('joinRoom', { roomId, playerName: name });
  const joined = await s.until((e) => e.event === 'joined', `joined token for ${name}`);
  const room = await s.until((e) => e.event === 'roomUpdate', `roomUpdate after join ${name}`);
  return { token: joined.payload.token, room: room.payload };
}

async function scenarioLobby() {
  const a = connect();
  await new Promise((r) => a.on('connect', r));
  a.emitLog('quickPlay', {});
  const found = await a.until((e) => e.event === 'quickPlayFound', 'quickPlayFound');
  const roomId = found.payload.roomId;
  check('quickPlay returns a room code', /^[A-Z2-9]{6}$/.test(roomId), roomId);

  const seatA = await joinSeat(a, roomId, 'VerifierA');
  check('host seat exists after join', seatA.room.players.some((p) => p.name === 'VerifierA'));
  check('room is waiting', seatA.room.gameStatus === 'waiting', seatA.room.gameStatus);

  const b = connect();
  await new Promise((r) => b.on('connect', r));
  const seatB = await joinSeat(b, roomId, 'VerifierB');
  check('second seat joined', seatB.room.players.length === 2, seatB.room.players.map((p) => p.name));

  // Host starts (players[0] is the host).
  a.emitLog('startGame', { roomId });
  const started = await a.until(
    (e) => (e.event === 'roomUpdate' || e.event === 'gameUpdate') && e.payload.gameStatus === 'playing',
    'gameStatus playing'
  );
  check('startGame moves room to playing', started.payload.gameStatus === 'playing');
  check('two players in playing room', started.payload.players.length === 2);
   liveRoom = { roomId, host: a };
  return { roomId, a, b };
}

/**
 * Place one settlement + road per setup turn through the real events. Reads
 * the live board from the room update the server just sent: legal settlement
 * vertices = unoccupied, no adjacent settlement; legal road edges = free and
 * touching the settlement just placed. This is the same rule the server
 * enforces, so the drive proves the wire path, not a guess at board ids.
 */
async function scenarioSetup() {
  const { roomId, a, b } = await scenarioLobby();
  const clients = [
    { s: a, name: 'VerifierA' },
    { s: b, name: 'VerifierB' },
  ];
  // SetUp runs two rounds (clockwise then counter-clockwise) over the
  // playerOrder the server shuffled at start. Every wait below is preceded by
  // its emit's mark, so the state read after a wait is the update that wait
  // matched — turn and board are always consistent.
  for (let round = 0; round < 4; round++) {
    const room = a.roomState();
    if (!room) throw new Error('no room state');
    const turn = room.turnState;
    if (turn.phase !== 'SetUp') break;
    const actor = clients.find((c) => c.name === turn.player);
    if (!actor) throw new Error(`setup turn for unknown player ${turn.player}`);

    const board = room.board;
    const occupied = new Set(
      Object.values(board.vertices).filter((v) => v.settlementId).map((v) => v.id)
    );
    const adjacentSettled = (v) =>
      v.roadIds.some((eid) => {
        const e = board.edges[eid];
        const other = e.vertexAId === v.id ? e.vertexBId : e.vertexAId;
        return board.vertices[other]?.settlementId;
      });
    const vertex = Object.values(board.vertices).find(
      (v) => !occupied.has(v.id) && !adjacentSettled(v)
    );
     if (!vertex) throw new Error('no legal settlement vertex found');
     // Waits must not be satisfiable by pre-existing state: from round 1 on
     // the actor already owns a settlement (and possibly roads), so a
     // "actor owns a settlement" predicate would match a stale update even
     // if this emit was rejected. Wait for the actor's settlement COUNT to
     // increase instead, and read the new settlement's id from the board.
     const settlementsBefore = Object.values(actor.s.roomState().board.settlements).filter(
       (s) => s.ownerId === actor.name
     ).length;
     actor.s.emitLog('buildSettlement', { roomId, vertexId: vertex.id });
     const settled = await actor.s.until(
       (e) => {
         if (e.event !== 'gameUpdate' && e.event !== 'roomUpdate') return false;
         const board = e.payload.board;
         if (!board) return false;
         return (
           Object.values(board.settlements ?? {}).filter((s) => s.ownerId === actor.name).length >
           settlementsBefore
         );
       },
       `${actor.name}'s settlement count to increase`
     );
     check(`${actor.name} settlement placed (round ${round})`, true);
 
     // Road: any free edge touching the vertex just settled (from the update
     // the settlement wait matched — the board is current).
     const board2 = actor.s.roomState().board;
     const edge = Object.values(board2.edges).find(
       (e) => !e.roadId && (e.vertexAId === vertex.id || e.vertexBId === vertex.id)
     );
     if (!edge) throw new Error('no legal road edge found');
     const roadsBefore = Object.values(board2.roads ?? {}).filter(
       (r) => r.ownerId === actor.name
     ).length;
     actor.s.emitLog('buildRoad', { roomId, edgeId: edge.id });
     await actor.s.until(
       (e) => {
         if (e.event !== 'gameUpdate' && e.event !== 'roomUpdate') return false;
         const board = e.payload.board;
         if (!board) return false;
         return (
           Object.values(board.roads ?? {}).filter((r) => r.ownerId === actor.name).length >
           roadsBefore
         );
       },
       `${actor.name}'s road count to increase`
     );
     check(`${actor.name} road placed (round ${round})`, true);
   }

  const room = a.roomState();
  check('setup phase completed (phase left SetUp)', room?.turnState?.phase !== 'SetUp', room?.turnState?.phase);
  check('phase is Dice after setup', room?.turnState?.phase === 'Dice', room?.turnState?.phase);
  const settlements = Object.values(room.board.settlements).filter((s) => s.ownerId).length;
  check('both players have a settlement', settlements >= 2, settlements);
  return { roomId, a, b, room };
}

/** Roll both dice as the dice player; returns the room state after die 2. */
 async function rollDice(client, roomId) {
   client.emitLog('rollDice', { roomId });
   await client.until(
     (e) => (e.event === 'gameUpdate' || e.event === 'roomUpdate') && e.payload.roll?.die1 !== null,
     'die 1'
   );
   client.emitLog('rollDice', { roomId });
   const done = await client.until(
     (e) =>
       (e.event === 'gameUpdate' || e.event === 'roomUpdate') &&
       e.payload.roll?.die1 !== null &&
       e.payload.roll?.die2 !== null,
     'die 2'
   );
   return done.payload;
 }

async function scenarioBankTrade() {
  const { roomId, a, b, room } = await scenarioSetup();
  // The dice player rolls; a 7 holds the Dice phase behind discards, the
  // robber move and a possible steal — resolve all of it, then retry until a
  // non-7 total lands us in Build.
  let room2 = room;
  let dealer = room.turnState.player === 'VerifierA' ? a : b;
  for (let attempt = 0; attempt < 10; attempt++) {
    const rolled = await rollDice(dealer, roomId);
    const total = rolled.roll.die1 + rolled.roll.die2;
    if (total !== 7) {
      room2 = rolled;
      break;
    }
     // 7: every player with 8+ cards discards half (floor) first. The hand
     // in `rolled` is viewer-sanitized — each client only sees its OWN
     // resources — so read each player's hand from that player's own client.
     // The server caps the requirement at floor(current hand/2) and demands
     // exactly that total — pick any resources up to it.
     for (const c of [a, b]) {
       const need = c === a ? 'VerifierA' : 'VerifierB';
       const req = rolled.discards?.[need];
       if (!req) continue;
       const hand = c.roomState()?.players?.find((p) => p.name === need)?.resources;
       const handTotal = hand
         ? Object.values(hand).reduce((sum, n) => sum + n, 0)
         : 0;
       const required = Math.min(req, Math.floor(handTotal / 2));
       // Discard everything EXCEPT Wood first (the journey trades Wood for
       // Brick afterwards): a 7 can otherwise drain the trade resource to 0
       // and leave the trade loop with nothing legal to emit.
       const discards = {};
       let left = required;
       if (hand) {
         const keys = Object.keys(hand).sort((x, y) => (x === 'Wood' ? 1 : y === 'Wood' ? -1 : 0));
         for (const k of keys) {
           if (left <= 0) break;
           const take = Math.min(hand[k], left);
           if (take > 0) { discards[k] = take; left -= take; }
         }
       }
       c.emitLog('resolveDiscard', { roomId, discards });
       await c.until(
         (e) =>
           (e.event === 'gameUpdate' || e.event === 'roomUpdate') && !e.payload.discards?.[need],
         `${need} discard resolved`
       );
     }
     // Move the robber to any non-desert hex that is not the current one.
     const board = dealer.roomState().board;
     const current = Object.values(board.hexes).find((h) => h.robber)?.id;
     const target = Object.values(board.hexes).find(
       (h) => h.terrain !== 'Desert' && !h.robber && h.id !== current
     );
     dealer.emitLog('moveRobber', { roomId, hexId: target.id });
     const moved = await dealer.until(
       (e) =>
         (e.event === 'gameUpdate' || e.event === 'roomUpdate') && !e.payload.robberMove,
       'robber move resolved'
     );
     // A steal may now be pending for the thief (the dealer).
     if (moved.payload.steal) {
       const victim = moved.payload.steal.victims[0];
       dealer.emitLog('chooseSteal', { roomId, victimName: victim, cardIndex: 0 });
       await dealer.until(
         (e) =>
           (e.event === 'gameUpdate' || e.event === 'roomUpdate') && !e.payload.steal,
         'steal resolved'
       );
     }
     room2 = dealer.roomState() ?? room2;
    if (room2.turnState?.phase !== 'Dice') break;
  }
  check('a non-7 roll reached the Build phase', room2?.turnState?.phase === 'Build', room2?.turnState?.phase);
   if (room2?.turnState?.phase !== 'Build') return;

  const dealerName = room2.turnState.player;
  const dealerClient = dealerName === 'VerifierA' ? a : b;
  // Production runs without dev tools, so the hand is whatever the roll
  // payouts and setup grants left. Trade the largest legal Wood batch the
  // hand supports: the bank ratio depends on ports (2:1 special, 3:1
  // generic, 4:1 default), and the server rejects non-multiples — so try
  // the hand size down to 1 and let the server's accept/reject decide.
  const before = dealerClient.roomState().players.find((p) => p.name === dealerName);
  let traded = false;
  for (let count = before.resources.Wood; count >= 1 && !traded; count--) {
    dealerClient.emitLog('bankTrade', {
      roomId,
      giveResource: 'Wood',
      wantResource: 'Brick',
      giveCount: count,
    });
    traded = !!(await dealerClient
      .until(
        (e) =>
          e.event === 'gameUpdate' &&
          (e.payload.players?.find((p) => p.name === dealerName)?.resources?.Wood ?? 99) <
            before.resources.Wood,
        'trade to drain Wood',
        2000
      )
      .catch(() => null));
    if (!traded) {
      // Distinguish "rejected, try smaller" from "no update at all": a
      // rejection emits 'error', which the next iteration's mark skips over.
      const err = dealerClient.lastEvent('error');
      if (err && Date.now() - err.at > 2500) break;
    }
  }
  const final = dealerClient.roomState()?.players?.find((p) => p.name === dealerName);
  check('bank trade drained Wood', traded && final && final.resources.Wood < before.resources.Wood, {
    before: before.resources.Wood,
    after: final?.resources.Wood,
  });
  check(
    'bank trade granted Brick',
    traded && final && final.resources.Brick > before.resources.Brick,
    { before: before.resources.Brick, after: final?.resources.Brick }
  );
   // Sockets stay open until the final release step below.
}

 async function scenarioPauseResume() {
   // Reuse the setup journey: it drives the real setup turns to the Dice
   // phase, so the paused snapshot carries a real position.
   const { roomId, a, b } = await scenarioSetup();

  a.emitLog('pauseGame', { roomId, hostPassword: 'hostpw', lobbyPassword: 'lobbypw' });
  const paused = await a.until((e) => e.event === 'pausedGameInfo', 'pausedGameInfo');
  check('pauseGame reports the room paused', paused.payload.status === 'paused', paused.payload.status);

  // A fresh client opening the code sees the paused screen.
  const c = connect();
  await new Promise((r) => c.on('connect', r));
  c.emitLog('joinRoom', { roomId, playerName: '' });
  const info = await c.until((e) => e.event === 'pausedGameInfo', 'pausedGameInfo for fresh client');
  check('fresh client sees paused game', info.payload.status === 'paused', info.payload.status);

  // Host reopens; the room becomes a 'resuming' lobby. openResumeLobby
  // answers with pausedGameInfo(status:resuming) — no roomUpdate goes out
  // until a seat claims (the room is re-created but empty).
  a.emitLog('openResumeLobby', { roomId, hostPassword: 'hostpw' });
  await a.until(
    (e) => e.event === 'pausedGameInfo' && e.payload.status === 'resuming',
    'resuming lobby'
  );
  check('openResumeLobby reopens as resuming', true);

   // Both seats dropped when the room was paused (removeRoom); they claim
   // back through the resume lobby with the lobby password. The host must
   // claim BEFORE closing: after hydrateRoom every seat id is '' until a
   // socket claims, so closeResumeLobby's host check (players[0].id ===
   // socket.id) only passes once the host holds its seat again.
   for (const [client, name] of [[a, 'VerifierA'], [b, 'VerifierB']]) {
     client.emitLog('claimSeat', { roomId, name, lobbyPassword: 'lobbypw' });
     const claimed = await client.until((e) => e.event === 'joined', `claimSeat token for ${name}`);
     check(`seat claimed with lobby password (${name})`, !!claimed.payload.token);
   }
   const resumed = await b.until(
     (e) => (e.event === 'roomUpdate' || e.event === 'gameUpdate') && e.payload.gameStatus === 'resuming',
     'resuming state for claimed seat'
   );
   check('claimed seat sees resuming room', resumed.payload.gameStatus === 'resuming');

   // Free the room: a resumed room stays 'resuming' in memory; closing the
   // resume lobby (host) returns it to 'paused', which removes it from the
   // live room map. Without this, repeated runs accumulate rooms until
   // quickPlay hits MAX_ROOMS ("Server is full").
   a.emitLog('closeResumeLobby', { roomId });
   await a.until(
     (e) => e.event === 'pausedGameInfo' && e.payload.status === 'paused',
     'resume lobby closed'
   );
   check('resume lobby closed back to paused', true);
   liveRoom = null; // paused rooms are already out of the live room map
  a.close(); b.close(); c.close();
}

const scenarios = {
  lobby: scenarioLobby,
  setup: scenarioSetup,
  banktrade: scenarioBankTrade,
  pauseResume: scenarioPauseResume,
};

if (!SCENARIO || !scenarios[SCENARIO]) {
  console.error(
    `usage: drive.mjs --port <p> --scenario <${Object.keys(scenarios).join('|')}> [--evidence <dir>] [--repo <path>]`
  );
  process.exit(2);
}
if (EVIDENCE) mkdirSync(EVIDENCE, { recursive:true });

try {
  await scenarios[SCENARIO]();
} catch (err) {
  check(`scenario ${SCENARIO} completed`, false, err.message);
 } finally {
   // Release the room: the server keeps rooms in memory until a 4h idle
   // sweep, and quickPlay refuses new rooms at 500 ("Server is full"). The
   // host's resetGame returns it to 'waiting'; with every socket gone the
   // disconnect handler then removes the empty lobby.
   if (liveRoom && liveRoom.host.connected) {
     liveRoom.host.emitLog('resetGame', { roomId: liveRoom.roomId });
     await liveRoom.host
       .until(
         (e) => (e.event === 'gameUpdate' || e.event === 'roomUpdate') && e.payload.gameStatus === 'waiting',
         'room released',
         2000
       )
       .catch(() => log('  (warning: room release not confirmed — the room may linger until the idle sweep)'));
   }
  if (EVIDENCE) {
    writeFileSync(
      join(EVIDENCE, 'result.json'),
      JSON.stringify({ scenario: SCENARIO, port: PORT, at: new Date().toISOString(), results }, null, 2)
    );
  }
  const failed = results.filter((r) => !r.ok).length;
  log(`\n${SCENARIO}: ${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}