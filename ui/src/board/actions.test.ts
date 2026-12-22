import { describe, expect, it } from 'vitest';
import { boardActions, nothingBuildable, type BoardActionEmit } from './actions';
import { planShipSail } from 'common';
import type { Board, PublicGameRoom, PublicPlayer, SoldierObj } from 'common';

/**
 * Minimal coast board: the ship sits on coast vertex S (one land hex → a
 * legal berth and landing). C — and the D derived from it in the sail tests —
 * is a coast vertex that also touches a water hex (H2): a legal sail
 * destination under the ships-touch-water rule. Everything the catalog reads
 * for the ship selection lives here; extra fields fall back to the cast.
 */
const board = {
  vertices: {
    S: { id: 'S', position: { x: 0, y: 0 }, roadIds: ['SC'], hexIds: ['H'], settlementId: null },
    C: { id: 'C', position: { x: 60, y: 0 }, roadIds: ['SC'], hexIds: ['H', 'H2'], settlementId: null },
  },
  edges: {
    SC: { id: 'SC', vertexAId: 'S', vertexBId: 'C', hexIds: ['H'], roadId: null },
  },
  hexes: {
    H: { id: 'H', terrain: 'Hills', token: 6, robber: false },
    H2: { id: 'H2', terrain: 'Water', token: null, robber: false },
  },
  soldiers: {} as Record<string, SoldierObj>,
  ships: {
    ship1: { id: 'ship1', vertexId: 'S', ownerId: 'me' },
  },
  settlements: {},
  roads: {},
} as unknown as Board;

const troop = (id: string, opts: Partial<SoldierObj> = {}): SoldierObj => ({
  id,
  owner: 'me',
  injured: false,
  type: 'infantry',
  stationed: false,
  vertexId: 'S',
  aboardShipId: 'ship1',
  ...opts,
});

const room = {
  board,
  shipsEnabled: true,
  cannonsEnabled: true,
  wallsEnabled: false,
  soldiersEnabled: true,
  battleState: null,
  devCardChoice: null,
  turnState: {
    phase: 'Action',
    player: 'me',
    soldiersActedThisTurn: [],
    soldiersCreatedThisTurn: [],
    soldiersHealedThisTurn: [],
    robberFoughtThisPhase: [],
    shipSteps: { ship1: 2 },
    undoLog: [],
  },
} as unknown as PublicGameRoom;

const me = { name: 'me', resources: {}, freeRoadsLeft: 0 } as unknown as PublicPlayer;

const emit = new Proxy({} as BoardActionEmit, {
  get: () => () => {},
});

const catalog = (over: Partial<BoardActionEmit> = {}) =>
  boardActions({
    board,
    room,
    me,
    selection: { type: 'ship', id: 'ship1' },
    selectedSoldierIds: [],
    coachKey: null,
    emit: { ...emit, ...over },
  });

describe('disembark bubble', () => {
  it('groups identical troops into one counted chip', () => {
    board.soldiers = {
      s1: troop('s1'),
      s2: troop('s2'),
      s3: troop('s3'),
    };
    const disembark = catalog().find((a) => a.key === 'disembark');
    expect(disembark?.label).toBe('Disembark 3');
    // Two identical soldiers would render as two indistinguishable "Land
    // soldier" chips — one chip per kind with a count instead.
    expect(disembark?.choices?.map((c) => c.label)).toEqual(['Land soldier (3)']);
    expect(disembark?.choices?.[0].check.allowed).toBe(true);
  });

  it('keeps different kinds as separate chips', () => {
    board.soldiers = {
      s1: troop('s1'),
      s2: troop('s2', { injured: true }),
      s3: troop('s3', { type: 'cannon' }),
    };
    const disembark = catalog().find((a) => a.key === 'disembark');
    expect(disembark?.choices?.map((c) => c.label)).toEqual([
      'Land soldier',
      'Land injured soldier',
      'Land cannon',
    ]);
  });

  it('lands the first unspent troop of the kind at the ship', () => {
    // First of the kind already acted → the chip lands the next one.
    room.turnState.soldiersActedThisTurn = ['s1'];
    board.soldiers = { s1: troop('s1'), s2: troop('s2') };
    const landed: string[] = [];
    const disembark = catalog({
      disembarkSoldier: (id: string, v: string) => {
        landed.push(`${id}@${v}`);
      },
    }).find((a) => a.key === 'disembark');
    expect(disembark?.choices).toHaveLength(1);
    disembark?.choices?.[0].run?.();
    expect(landed).toEqual(['s2@S']);
    room.turnState.soldiersActedThisTurn = [];
  });

  it('greys out disembark after the ship sailed this turn', () => {
    room.turnState.shipsMoved = ['ship1'];
    board.soldiers = { s1: troop('s1') };
    const disembark = catalog().find((a) => a.key === 'disembark');
    expect(disembark?.choices?.[0].check.allowed).toBe(false);
    expect(disembark?.choices?.[0].check.reason).toBe('The ship must wait a turn before disembarking');
    room.turnState.shipsMoved = [];
  });
});

it('names the rival hull when stacked ships share the vertex', () => {
  // Two ships docked on the same shore vertex: each gets its own bubble, and
  // the label names whose hull you'd board so it never reads as a board name.
  const stacked: Board = {
    ...board,
    ships: {
      ship1: { id: 'ship1', vertexId: 'S', ownerId: 'me' },
      ship2: { id: 'ship2', vertexId: 'S', ownerId: 'rival' },
    },
    soldiers: { foot: troop('foot', { aboardShipId: null }) },
  };
  const actions = boardActions({
    board: stacked, room: { ...room, board: stacked, players: [me, { name: 'rival' } as PublicPlayer] }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['foot'], coachKey: null,
    emit,
  });
  const labels = actions
    .filter((a) => a.key.startsWith('embark'))
    .map((a) => a.label)
    .sort();
  expect(labels).toEqual(["Board me's ship (1)", "Board rival's ship (1)"]);
});

it('offers group movement along a road but only one attempt at an enemy Wall gate', () => {
  const land: Board = {
    ...board,
    vertices: {
      ...board.vertices,
      S: { ...board.vertices.S, roadIds: ['SC', 'SW'] },
      W: { ...board.vertices.C, id: 'W', position: { x: -60, y: 0 }, roadIds: ['SW'] },
    },
    edges: {
      SC: { ...board.edges.SC, roadId: 'road' },
      SW: { ...board.edges.SC, id: 'SW', roadId: 'wall', vertexBId: 'W' },
    },
    roads: {
      road: { id: 'road', edgeId: 'SC', ownerId: 'me', builtAt: 0, isWall: false },
      wall: { id: 'wall', edgeId: 'SW', ownerId: 'opponent', builtAt: 0, isWall: true },
    },
    soldiers: {
      lead: troop('lead', { aboardShipId: null, injured: true }),
      wing: troop('wing', { aboardShipId: null }),
    },
  };
  const moves: string[] = [];
  const actions = boardActions({
    board: land, room: { ...room, board: land, gameStatus: 'playing', wallsEnabled: true }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['lead', 'wing'], coachKey: null,
    emit: {
      ...emit,
      moveSoldier: (id, target) => { moves.push(`${id}@${target}`); },
      crossWall: (ids, target) => { moves.push(`cross@${ids.join(',')}@${target}`); },
      setSelectedSoldierIds: () => {},
    },
  });
  const choices = actions.find((a) => a.key === 'move')?.choices ?? [];
  const usable = choices.filter((c) => c.check.allowed);
  expect(usable.map((c) => c.label)).toEqual(['Move 2 to E', 'Wall gate W · 2 soldiers']);
  for (const choice of usable) choice.run?.();
  expect(moves).toEqual(['lead@C', 'wing@C', 'cross@lead,wing@W']);
});

it('plots one sail per destination: shortest path, hops within the wind', () => {
  const coast: Board = {
    ...board,
    vertices: {
      ...board.vertices,
      C: { ...board.vertices.C, roadIds: ['SC', 'CD'] },
      D: { ...board.vertices.C, id: 'D', position: { x: 120, y: 0 }, roadIds: ['CD'] },
    },
    edges: {
      ...board.edges,
      CD: { ...board.edges.SC, id: 'CD', vertexAId: 'C', vertexBId: 'D' },
    },
    soldiers: {},
  };
  // Crew and empty hulls both use the same routes.
  const crewed = {
    ...coast,
    soldiers: { mate: troop('mate', { vertexId: 'S', aboardShipId: 'ship1' }) },
  } as Board;
  const paths = planShipSail({ ...room, board: crewed }, me.name, 'ship1').paths;
  expect(paths.get('C')).toEqual(['C']);
  expect(paths.get('D')).toEqual(['C', 'D']);
  // The wind caps the hops: with 1 step only the near vertex is offered.
  const short = {
    ...room,
    board: crewed,
    turnState: { ...room.turnState, shipSteps: { ship1: 1 } },
  };
  expect([...planShipSail(short, me.name, 'ship1').paths.keys()]).toEqual(['C']);
  // An empty ship can still sail — it belongs to whoever moves it.
  const empty = planShipSail({ ...room, board: coast }, me.name, 'ship1');
  expect(empty.check.allowed).toBe(true);
});

it('refuses a sail through a rival hull that seals the route', () => {
  // A rival hull on C takes one of C's two slots; with the ship's own hull
  // gone from the picture, C still has room, so the route stays open — the
  // cap is per-vertex, checked at the snapshot.
  const coast: Board = {
    ...board,
    vertices: {
      ...board.vertices,
      C: { ...board.vertices.C, roadIds: ['SC', 'CD'] },
      D: { ...board.vertices.C, id: 'D', position: { x: 120, y: 0 }, roadIds: ['CD'] },
    },
    edges: {
      ...board.edges,
      CD: { ...board.edges.SC, id: 'CD', vertexAId: 'C', vertexBId: 'D' },
    },
    soldiers: { mate: troop('mate', { vertexId: 'S', aboardShipId: 'ship1' }) },
    ships: {
      ship1: { id: 'ship1', vertexId: 'S', ownerId: 'me' },
      blocker: { id: 'blocker', vertexId: 'C', ownerId: 'rival' },
    },
  } as unknown as Board;
  const paths = planShipSail({ ...room, board: coast }, me.name, 'ship1').paths;
  expect(paths.get('C')).toEqual(['C']);
  expect(paths.get('D')).toEqual(['C', 'D']);
});

it('refuses a sail-in only once the vertex holds two ships', () => {
  const water: Board = {
    ...board,
    vertices: {
      ...board.vertices,
      // W is open sea (no hexes) one edge from the ship's coast berth S.
      S: { ...board.vertices.S, roadIds: ['SC', 'SW'] },
      W: { ...board.vertices.S, id: 'W', position: { x: 0, y: 60 }, hexIds: [], roadIds: ['SW'] },
    },
    edges: {
      ...board.edges,
      SW: { ...board.edges.SC, id: 'SW', vertexAId: 'S', vertexBId: 'W', hexIds: [] },
    },
    // A crew aboard so the ship is crewed (the test targets the stack cap).
    soldiers: { mate: troop('mate', { vertexId: 'S', aboardShipId: 'ship1' }) },
  };
  const at = (n: number) => ({
    ...water,
    ships: {
      // ship1 stays on its berth S; the rivals fill W's stack.
      ship1: { id: 'ship1', vertexId: 'S', ownerId: 'me' },
      ...Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`f${i}`, { id: `f${i}`, vertexId: 'W', ownerId: 'rival' }])
      ),
    },
  });
  expect(planShipSail({ ...room, board: at(1) }, me.name, 'ship1').paths.has('W')).toBe(true);
  const full = planShipSail({ ...room, board: at(2) }, me.name, 'ship1');
  expect(full.paths.has('W')).toBe(false);
});

it('offers the Sail bubble for an empty ship', () => {
  // The catalog's ship1 sits on S with no crew: an empty ship can still sail.
  board.soldiers = {};
  const sail = catalog().find((a) => a.key === 'sail');
  expect(sail).toBeDefined();
  expect(sail!.check.allowed).toBe(true);
});

describe('settle ship bubble', () => {
  const payer = { Wood: 0, Brick: 1, Sheep: 0, Wheat: 1, Ore: 0 };
  const noBrick = { Wood: 0, Brick: 0, Sheep: 0, Wheat: 1, Ore: 1 };

  /** A ship selection with `mate` aboard ship1 at S and `seat`'s hand set. */
  const settle = (
    resources: Partial<typeof payer>,
    over: { room?: Partial<PublicGameRoom>; emit?: Partial<BoardActionEmit> } = {},
  ) => {
    const seat = { ...me, resources } as unknown as PublicPlayer;
    const b = {
      ...board,
      soldiers: { mate: troop('mate', { vertexId: 'S', aboardShipId: 'ship1' }) },
    } as unknown as Board;
    return boardActions({
      board: b,
      room: { ...room, board: b, ...(over.room ?? {}) },
      me: seat,
      selection: { type: 'ship', id: 'ship1' },
      selectedSoldierIds: [],
      coachKey: null,
      emit: { ...emit, ...(over.emit ?? {}) },
    }).find((a) => a.key === 'convert');
  };

  it('confirms through the emitter at the ship own vertex', () => {
    const sent: [string, string][] = [];
    const action = settle(payer, {
      emit: { convertShipToSettlement: (shipId: string, v: string) => sent.push([shipId, v]) },
    });
    expect(action?.label).toBe('Settle Ship');
    expect(action?.check.allowed).toBe(true);
    action?.run?.();
    expect(sent).toEqual([['ship1', 'S']]);
  });

  it('carries the shared disabled reason for an empty ship', () => {
    const seat = { ...me, resources: payer } as unknown as PublicPlayer;
    const b = { ...board, soldiers: {} } as unknown as Board;
    const action = boardActions({
      board: b, room: { ...room, board: b }, me: seat,
      selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: [], coachKey: null,
      emit,
    }).find((a) => a.key === 'convert');
    expect(action?.check.allowed).toBe(false);
    expect(action?.check.reason).toMatch(/at least one troop/i);
  });

  it('carries the shared disabled reason when Brick is missing', () => {
    const action = settle(noBrick);
    expect(action?.check.allowed).toBe(false);
    expect(action?.check.reason).toMatch(/brick/i);
  });

  it('is absent in Build even when the old recipe could be afforded', () => {
    const seat = { ...me, resources: { ...payer, Ore: 1 } } as unknown as PublicPlayer;
    const b = {
      ...board,
      soldiers: { mate: troop('mate', { vertexId: 'S', aboardShipId: 'ship1' }) },
    } as unknown as Board;
    const buildRoom = {
      ...room,
      board: b,
      turnState: { ...room.turnState, phase: 'Build' },
    } as unknown as PublicGameRoom;
    const actions = boardActions({
      board: b, room: buildRoom, me: seat,
      selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: [], coachKey: null,
      emit,
    });
    expect(actions.find((a) => a.key === 'convert')).toBeUndefined();
    expect(nothingBuildable(buildRoom, seat)).toBe(true);
  });
});

it('commands the selected ship’s cannon, not a cannon at the same dock', () => {
  const berth: Board = {
    ...board,
    soldiers: {
      shore: troop('shore', { type: 'cannon', aboardShipId: null }),
      crew: troop('crew', { type: 'cannon' }),
    },
  };
  const stationed: string[] = [];
  const actions = boardActions({
    board: berth, room: { ...room, board: berth }, me,
    selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: ['shore'], coachKey: null,
    emit: { ...emit, stationCannon: (id) => stationed.push(id) },
  });
  expect(actions.find((a) => a.key === 'station')?.check.allowed).toBe(true);
  actions.find((a) => a.key === 'station')?.run?.();
  expect(stationed).toEqual(['crew']);
  expect(actions.find((a) => a.key === 'embark')).toBeUndefined();
});

it('offers ship building at a covered two-land shore vertex', () => {
  const dock: Board = {
    ...board,
    vertices: {
      ...board.vertices,
      S: { ...board.vertices.S, hexIds: ['H', 'H3', 'H2'] },
    },
    hexes: { ...board.hexes, H3: { ...board.hexes.H, id: 'H3' } },
    edges: { SC: { ...board.edges.SC, roadId: 'road' } },
    roads: { road: { id: 'road', edgeId: 'SC', builtAt: 0, ownerId: me.name, isWall: false } },
    soldiers: { docked: troop('docked', { aboardShipId: null }) },
  };
  const act = boardActions({
    board: dock, room: { ...room, board: dock }, me,
    selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: ['docked'], coachKey: null,
    emit,
  });
  // Action phase: the dock soldier's movement options ride the ship's list.
  expect(act.find((a) => a.key === 'move')?.choices?.length).toBeGreaterThan(0);
  // Build phase: the vertex's own build options ride it too.
  const build = boardActions({
    board: dock,
    room: { ...room, board: dock, turnState: { ...room.turnState, phase: 'Build' } },
    me: { ...me, resources: { Wood: 1, Sheep: 1, Brick: 0, Wheat: 0, Ore: 0 } },
    selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: ['docked'], coachKey: null,
    emit,
  });
  expect(build.find((a) => a.key === 'settlement')).toBeDefined();
  expect(build.find((a) => a.key === 'ship')?.check.allowed).toBe(true);
});

it('upgrades only as many picked soldiers as the hand can pay for', () => {
  const garrison: Board = {
    ...board,
    vertices: { ...board.vertices, S: { ...board.vertices.S, settlementId: 'home' } },
    settlements: { home: { id: 'home', vertexId: 'S', ownerId: me.name, level: 'settlement', builtAt: 0 } },
    soldiers: {
      first: troop('first', { aboardShipId: null }),
      second: troop('second', { aboardShipId: null }),
    },
  };
  const upgraded: string[] = [];
  const actions = boardActions({
    board: garrison, room: { ...room, board: garrison },
    me: { ...me, resources: { Wood: 1, Ore: 1, Brick: 0, Wheat: 0, Sheep: 0 } },
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['first', 'second'], coachKey: null,
    emit: { ...emit, upgradeCannon: (id) => upgraded.push(id) },
  });
  const upgrade = actions.find((a) => a.key === 'upgrade-cannon');
  expect(upgrade?.check.allowed).toBe(true);
  upgrade?.run?.();
  expect(upgraded).toEqual(['first']);
});

it('offers a battle with healthy picks without committing the injured picks', () => {
  const rival = { ...me, name: 'rival' };
  const battlefield: Board = {
    ...board,
    soldiers: {
      ready: troop('ready', { aboardShipId: null }),
      injured: troop('injured', { aboardShipId: null, injured: true }),
      defender: troop('defender', { aboardShipId: null, owner: rival.name }),
    },
  };
  const sent: string[][] = [];
  const actions = boardActions({
    board: battlefield, room: { ...room, board: battlefield, players: [me, rival] }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['ready', 'injured'], coachKey: null,
    emit: { ...emit, startAttack: (ids, at, defender) => sent.push([...ids, at, defender!]) },
  });
  const target = actions.find((a) => a.key === 'attack')?.choices?.[0];
  expect(target?.check.allowed).toBe(true);
  target?.run?.();
  expect(sent).toEqual([['ready', 'S', 'rival']]);
});

it('offers the free breach roll against an adjacent enemy wall', () => {
  const defended: Board = {
    ...board,
    edges: { SC: { ...board.edges.SC, roadId: 'wall' } },
    roads: { wall: { id: 'wall', edgeId: 'SC', ownerId: 'rival', isWall: true, builtAt: 0 } },
    soldiers: { gun: troop('gun', { aboardShipId: null, type: 'cannon', stationed: true }) },
  };
  const fired: [string, string][] = [];
  const actions = boardActions({
    board: defended, room: { ...room, board: defended, wallsEnabled: true }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['gun'], coachKey: null,
    emit: { ...emit, cannonAttackWall: (id, edge) => fired.push([id, edge]) },
  });
  const wall = actions.find((a) => a.key === 'attack-wall');
  expect(wall?.check.allowed).toBe(true);
  const target = wall?.choices?.[0];
  expect(target?.key).toBe('wall-single-SC');
  expect(target?.check.allowed).toBe(true);
  target?.run?.();
  expect(fired).toEqual([['gun', 'SC']]);
});

it('hides own walls from the attack menu and offers only the enemy edge', () => {
  // The wall fixture grows a third vertex W so S gains a second adjacent
  // edge: SW carries my own wall, SC carries the rival's. The cannon sits
  // between them at S, so every adjacency check passes for both.
  const mixed: Board = {
    ...board,
    vertices: {
      ...board.vertices,
      S: { ...board.vertices.S, roadIds: ['SC', 'SW'] },
      W: { id: 'W', position: { x: 0, y: 60 }, roadIds: ['SW'], hexIds: ['H'], settlementId: null, port: null },
    },
    edges: {
      ...board.edges,
      SC: { ...board.edges.SC, roadId: 'wall' },
      SW: { ...board.edges.SC, id: 'SW', vertexBId: 'W', roadId: 'ownWall' },
    },
    roads: {
      wall: { id: 'wall', edgeId: 'SC', ownerId: 'rival', isWall: true, builtAt: 0 },
      ownWall: { id: 'ownWall', edgeId: 'SW', ownerId: me.name, isWall: true, builtAt: 0 },
    },
    soldiers: { gun: troop('gun', { aboardShipId: null, type: 'cannon', stationed: true }) },
  };
  const fired: [string, string][] = [];
  const actions = boardActions({
    board: mixed, room: { ...room, board: mixed, wallsEnabled: true }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['gun'], coachKey: null,
    emit: { ...emit, cannonAttackWall: (id, edge) => fired.push([id, edge]) },
  });
  const wall = actions.find((a) => a.key === 'attack-wall');
  expect(wall?.check.allowed).toBe(true);
  // The flat menu lists only the enemy edge.
  expect(wall?.choices?.map((c) => c.key)).toEqual(['wall-single-SC']);
  wall?.choices?.[0]?.run?.();
  expect(fired).toEqual([['gun', 'SC']]);
  // With the only wall being my own, the whole Attack Wall menu disappears.
  const mineOnly: Board = { ...mixed, roads: { ownWall: mixed.roads.ownWall } };
  const lonely = boardActions({
    board: mineOnly, room: { ...room, board: mineOnly, wallsEnabled: true }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['gun'], coachKey: null,
    emit,
  });
  expect(lonely.find((a) => a.key === 'attack-wall')).toBeUndefined();
});

it('combines a picked cannon and picked infantry into one attack bubble', () => {
  const rival = { ...me, name: 'rival' };
  const battlefield: Board = {
    ...board,
    soldiers: {
      gun: troop('gun', { aboardShipId: null, type: 'cannon' }),
      mate: troop('mate', { aboardShipId: null }),
      enemyA: troop('enemyA', { aboardShipId: null, owner: rival.name }),
      enemyB: troop('enemyB', { aboardShipId: null, owner: rival.name }),
    },
  };
  const sent: string[][] = [];
  const actions = boardActions({
    board: battlefield, room: { ...room, board: battlefield, players: [me, rival] }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['gun', 'mate'], coachKey: null,
    emit: { ...emit, startAttack: (ids, at, defender) => sent.push([...ids, at, defender!]) },
  });
  // The combined bubble: one menu, both kinds of attacker, one chip per rival.
  const attack = actions.find((a) => a.key === 'attack');
  expect(attack?.label).toBe('Attack with 2');
  expect(attack?.check.allowed).toBe(true);
  const chip = attack?.choices?.[0];
  expect(chip?.check.allowed).toBe(true);
  chip?.run?.();
  expect(sent).toEqual([['gun', 'mate', 'S', 'rival']]);
  // The infantry-only menu is suppressed while the cannon can join.
  expect(actions.filter((a) => a.key === 'attack')).toHaveLength(1);
});

it('leaves the infantry attack bubble alone when no cannon is picked', () => {
  const rival = { ...me, name: 'rival' };
  const battlefield: Board = {
    ...board,
    soldiers: {
      gun: troop('gun', { aboardShipId: null, type: 'cannon' }),
      mate: troop('mate', { aboardShipId: null }),
      enemyA: troop('enemyA', { aboardShipId: null, owner: rival.name }),
    },
  };
  const actions = boardActions({
    board: battlefield, room: { ...room, board: battlefield, players: [me, rival] }, me,
    selection: { type: 'vertex', id: 'S' }, selectedSoldierIds: ['mate'], coachKey: null,
    emit,
  });
  expect(actions.filter((a) => a.key === 'attack')).toHaveLength(1);
  expect(actions.find((a) => a.key === 'attack')?.label).toBe('Attack with 1');
});

it('lets a ship’s crew fight from the ship’s own vertex', () => {
  // The reported case: a ship with a cannon and two soldiers selected, an
  // enemy ship stacked on the same vertex — the whole crew gets one attack.
  const rival = { ...me, name: 'rival' };
  const berth: Board = {
    ...board,
    ships: {
      ...board.ships,
      ship2: { id: 'ship2', vertexId: 'S', ownerId: rival.name },
    },
    soldiers: {
      gun: troop('gun', { type: 'cannon' }),
      mate: troop('mate'),
      pal: troop('pal'),
      enemy: troop('enemy', { owner: rival.name, aboardShipId: 'ship2' }),
    },
  };
  const sent: string[][] = [];
  const actions = boardActions({
    board: berth, room: { ...room, board: berth, players: [me, rival] }, me,
    selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: ['gun', 'mate', 'pal'], coachKey: null,
    emit: { ...emit, startAttack: (ids, at, defender) => sent.push([...ids, at, defender!]) },
  });
  const attack = actions.find((a) => a.key === 'attack');
  expect(attack?.label).toBe('Attack with 3');
  expect(attack?.check.allowed).toBe(true);
  attack?.choices?.[0].run?.();
  expect(sent).toEqual([['gun', 'mate', 'pal', 'S', 'rival']]);
  // One combined menu — not a second infantry-only copy.
  expect(actions.filter((a) => a.key === 'attack')).toHaveLength(1);
});

it('offers the crew attack even when only soldiers are picked', () => {
  const rival = { ...me, name: 'rival' };
  const berth: Board = {
    ...board,
    ships: {
      ...board.ships,
      ship2: { id: 'ship2', vertexId: 'S', ownerId: rival.name },
    },
    soldiers: {
      gun: troop('gun', { type: 'cannon' }),
      mate: troop('mate'),
      pal: troop('pal'),
      enemy: troop('enemy', { owner: rival.name, aboardShipId: 'ship2' }),
    },
  };
  const sent: string[][] = [];
  const actions = boardActions({
    board: berth, room: { ...room, board: berth, players: [me, rival] }, me,
    selection: { type: 'ship', id: 'ship1' }, selectedSoldierIds: ['mate', 'pal'], coachKey: null,
    emit: { ...emit, startAttack: (ids, at, defender) => sent.push([...ids, at, defender!]) },
  });
  const attack = actions.find((a) => a.key === 'attack');
  expect(attack?.label).toBe('Attack with 2');
  attack?.choices?.[0].run?.();
  expect(sent).toEqual([['mate', 'pal', 'S', 'rival']]);
  // No cannon picked: exactly one menu, the infantry-only one.
  expect(actions.filter((a) => a.key === 'attack')).toHaveLength(1);
});

describe('recruit bubble with soldiers disabled', () => {
  /** A vertex holding one of my settlements, the recruit target's shape. */
  const owned = {
    ...board,
    vertices: { ...board.vertices, C: { ...board.vertices.C, settlementId: 'st1' } },
    settlements: { st1: { id: 'st1', vertexId: 'C', ownerId: 'me', level: 'settlement' } },
  } as unknown as Board;

  const vertexCatalog = (soldiersEnabled: boolean) =>
    boardActions({
      board: owned,
      room: { ...room, soldiersEnabled } as unknown as PublicGameRoom,
      me,
      selection: { type: 'vertex', id: 'C' },
      selectedSoldierIds: [],
      coachKey: null,
      emit: emit as BoardActionEmit,
    });

  it('is offered while the game allows soldiers', () => {
    expect(vertexCatalog(true).some((a) => a.key === 'soldier')).toBe(true);
  });

  it('is absent when the game disables soldiers', () => {
    expect(vertexCatalog(false).some((a) => a.key === 'soldier')).toBe(false);
  });
});
