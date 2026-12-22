import React, { useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MotionGlobalConfig } from 'motion/react';
import type { Board, PublicGameRoom, PublicPlayer, SoldierObj } from 'common';
import { domainToPresentation } from 'common';
import BoardView from './BoardView';
import { GameRoomProvider, useChrome, useGameActions } from '../contexts/GameContext';
import ActionBubbles from '../components/board/ActionBubbles';
import { useBoardActions } from '../board/actions';
import { SocketProvider, useSocket } from '../contexts/SocketContext';
import { PROJ_SIZE } from '../constants';
import type { BoardPendingActions } from './game/pendingPresentation';
import { C } from '../theme';
import { hexPointsAt } from '../utils/hex';

const socket = vi.hoisted(() => ({ on: vi.fn(), emit: vi.fn(), close: vi.fn() }));
vi.mock('socket.io-client', () => ({ io: () => socket }));

// Count sail-plan runs (the board plans once when pick mode opens; the
// pointer-move work count must stay zero beyond that). A namespace spy
// cannot redefine the ESM export, so count through a delegating wrapper.
const planSpy = vi.hoisted(() => vi.fn());
vi.mock('common', async (importOriginal) => {
  const actual = await importOriginal<typeof import('common')>();
  return {
    ...actual,
    planShipSail: (...args: Parameters<typeof actual.planShipSail>) => {
      planSpy(...args);
      return actual.planShipSail(...args);
    },
  };
});

function soldier(id: string, owner: string, vertexId: string): SoldierObj {
  return { id, owner, vertexId, injured: false, type: 'infantry', stationed: false, aboardShipId: null };
}

const board: Board = {
  hexes: {}, settlements: {}, ships: {},
  vertices: {
    a: { id: 'a', position: { x: 120, y: 120 }, hexIds: [], roadIds: ['ab', 'ac'], settlementId: null, port: null },
    b: { id: 'b', position: { x: 220, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
    c: { id: 'c', position: { x: 220, y: 200 }, hexIds: [], roadIds: ['ac'], settlementId: null, port: null },
  },
  edges: {
    ab: { id: 'ab', vertexAId: 'a', vertexBId: 'b', hexIds: [], roadId: 'road' },
    ac: { id: 'ac', vertexAId: 'a', vertexBId: 'c', hexIds: [], roadId: 'secondRoad' },
  },
  roads: {
    road: { id: 'road', edgeId: 'ab', builtAt: 0, ownerId: 'me', isWall: false },
    secondRoad: { id: 'secondRoad', edgeId: 'ac', builtAt: 0, ownerId: 'me', isWall: false },
  },
  soldiers: { mine: soldier('mine', 'me', 'a'), theirs: soldier('theirs', 'opponent', 'b') },
  metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
};
const me = { name: 'me', color: '#227766', resources: {} } as PublicPlayer;
const opponent = { name: 'opponent', color: '#aa4455' } as PublicPlayer;
const room = {
  id: 'room', board, players: [me, opponent], gameStatus: 'playing',
  discards: {},
  turnState: { player: 'me', phase: 'Action', soldiersActedThisTurn: [], soldiersHealedThisTurn: [], soldiersCreatedThisTurn: [] },
} as unknown as PublicGameRoom;

const robberBoard: Board = {
  ...board,
  hexes: {
    origin: { id: 'origin', coord: { q: 0, r: 0, s: 0 }, terrain: 'Wood', rollNumber: 6, robber: true },
    adjacent: { id: 'adjacent', coord: { q: 1, r: -1, s: 0 }, terrain: 'Brick', rollNumber: 4, robber: false },
    distant: { id: 'distant', coord: { q: 2, r: -2, s: 0 }, terrain: 'Sheep', rollNumber: 5, robber: false },
    desert: { id: 'desert', coord: { q: 0, r: -1, s: 1 }, terrain: 'Desert', rollNumber: null, robber: false },
  },
};
const robberHexes = domainToPresentation(robberBoard, PROJ_SIZE).hexes;
const placementRoom: PublicGameRoom = { ...room, board: robberBoard, robberMove: { player: me.name, reason: 'seven' } };
const wonRobberRoom: PublicGameRoom = { ...room, board: robberBoard, robberDefeatedBy: { playerName: me.name, fromHexId: 'origin' } };
const wallGate = {
  id: 'test-gate', soldierIds: ['mine'], edgeId: 'ab', targetVertexId: 'b', crosserName: me.name, wallOwnerName: opponent.name,
  guesses: null, roll: null,
};
const crewBoard: Board = {
  ...board,
  hexes: {
    origin: { ...robberBoard.hexes.origin, robber: false },
    adjacent: robberBoard.hexes.adjacent,
    distant: { ...robberBoard.hexes.distant, terrain: 'Water', rollNumber: null },
  },
  vertices: { ...board.vertices, a: { ...board.vertices.a, hexIds: ['origin', 'adjacent', 'distant'] } },
  ships: { ship: { id: 'ship', vertexId: 'a', ownerId: me.name } },
  soldiers: { ...board.soldiers, crew: { ...soldier('crew', me.name, 'a'), aboardShipId: 'ship' } },
};
const crewRoom: PublicGameRoom = { ...room, shipsEnabled: true, board: crewBoard };
/** The same room with the ship granted two wind steps this phase. */
const sailRoom: PublicGameRoom = {
  ...crewRoom,
  turnState: { ...crewRoom.turnState, shipSteps: { ship: 2 } },
};

/** The selection's action bubbles, exactly as the game screen mounts them —
 *  the sail tests drive the Sail pill through them. */
function BoardBubbles() {
  const bubbles = useBoardActions();
  if (!bubbles) return null;
  return <ActionBubbles key={bubbles.resetKey} actions={bubbles.actions} sailing={bubbles.sailing} />;
}

function BoardInRoom({ snapshot = room, robberMove = null }: {
  snapshot?: PublicGameRoom;
  robberMove?: BoardPendingActions['robberMove'];
}) {
  const { setGameRoom, setCurrentPlayer } = useGameActions();
  const { toast } = useChrome();
  const { socket: connection, joinRoom } = useSocket();
  useEffect(() => {
    if (connection) joinRoom(me.name, room.id);
  }, [connection, joinRoom]);
  useEffect(() => {
    setGameRoom(snapshot);
    setCurrentPlayer(me);
  }, [snapshot, setGameRoom, setCurrentPlayer]);
  return <><BoardView hexSize={60} pending={{ knightSpawn: false, robberMove }} /><output>{toast}</output><BoardBubbles /></>;
}

function pointer(target: EventTarget, type: string, x: number, y: number, id = 1, pointerType = 'mouse') {
  act(() => target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
    pointerType, pointerId: id, isPrimary: id === 1,
  })));
}

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('board gestures', () => {
  let container: HTMLElement;
  let root: Root;
  let svg: SVGSVGElement;
  let originalManualTiming: typeof MotionGlobalConfig.useManualTiming;

  const show = (snapshot?: PublicGameRoom, robberMove?: BoardPendingActions['robberMove']) => act(() => root.render(
    <GameRoomProvider><SocketProvider><BoardInRoom snapshot={snapshot} robberMove={robberMove} /></SocketProvider></GameRoomProvider>,
  ));
  beforeEach(() => {
    vi.useFakeTimers();
    // Keep real settle elements without Happy DOM's rejected native animation cancellations.
    originalManualTiming = MotionGlobalConfig.useManualTiming;
    MotionGlobalConfig.useManualTiming = true;
    socket.emit.mockClear();
    planSpy.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    show();
    svg = container.querySelector('svg[data-board-svg]')!;
    // Happy DOM has no SVG layout. Make board and screen coordinates coincide.
    svg.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform() { return this; } }) as DOMPoint;
    svg.getScreenCTM = () => new DOMMatrix();
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  });

  afterEach(() => {
    act(() => root.unmount());
    MotionGlobalConfig.useManualTiming = originalManualTiming;
    container.remove();
    vi.useRealTimers();
  });

  const badge = (color: string) => svg.querySelector(`g > circle[fill="${color}"]`)!.parentElement!;
  const moves = () => socket.emit.mock.calls.filter(([event]) => event === 'moveSoldier').map(([, data]) => data);
  const robberActions = () => socket.emit.mock.calls.filter(([event]) => event === 'moveRobber' || event === 'moveRobberAfterWin');
  const crewActions = () => socket.emit.mock.calls.filter(([event]) => event === 'disembarkSoldier');
  const marker = () => svg.querySelector('[data-active-drop-id]');
  const settleGhost = () => svg.querySelector('g[style*="pointer-events: none"][style*="opacity:"]');
  const expectMarker = (id: string, shape: 'circle' | 'polygon', front = C['board.checkSoft']) => {
    const markers = svg.querySelectorAll('[data-active-drop-id]');
    expect(markers).toHaveLength(1);
    const [active] = markers;
    expect(active.getAttribute('data-active-drop-id')).toBe(id);
    expect(active.getAttribute('pointer-events')).toBe('none');
    expect(active.getAttribute('aria-hidden')).toBe('true');
    expect(active.getAttribute('fill')).toBe('none');
    const strokes = [...active.children];
    expect(strokes.map((stroke) => [
      stroke.localName, stroke.getAttribute('stroke-width'), stroke.getAttribute('stroke'), stroke.getAttribute('stroke-dasharray'),
    ])).toEqual([[shape, '10', C['ink'], null], [shape, '6', front, null]]);
    return strokes;
  };
  const robberPointer = (type: 'pointerdown' | 'pointermove' | 'pointerup', id: string) => {
    const { x, y } = robberHexes[id].position;
    const target = type === 'pointerdown' ? svg.querySelector('[aria-label="Robber actions"]')! : svg;
    pointer(target, type, x, y);
  };
  const nextFrame = () => act(() => vi.advanceTimersToNextFrame());
  // One frame, then the rest that commits a moved view to the viewBox.
  const frame = () => act(() => vi.advanceTimersByTime(200));
  const selectCrew = () => {
    const title = [...svg.querySelectorAll('title')].find((node) => node.textContent === 'Ship — click for ship actions')!;
    const hull = title.parentElement!;
    act(() => hull.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    return hull.querySelector('g[style*="cursor: grab"]')!;
  };

  const view = () => svg.getAttribute('viewBox')!;
  const selectVertex = (id: string) => act(() => {
    svg.querySelector(`[data-vertex-id="${id}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  const shipMoves = () => socket.emit.mock.calls.filter(([event]) => event === 'moveShip').map(([, data]) => data);
  const sailTarget = () => svg.querySelector('circle[aria-label="Sail here"]');
  /** Click the ship, then open the Sail bubble twice (expand, then confirm). */
  const enterSailPickMode = () => {
    show(sailRoom);
    frame();
    act(() => vi.advanceTimersByTime(400));
    selectCrew();
    frame();
    act(() => vi.advanceTimersByTime(400));
    const buttons = () => [...container.querySelectorAll('button')];
    const labels = () => buttons().map((b) => b.getAttribute('aria-label')).join('|');
    // The bubbles collapse into movement/other families on a short viewport,
    // then the ships subgroup; each pill click opens one level.
    for (const group of ['Movement', 'Ships']) {
      const pill = buttons().find((b) => b.getAttribute('aria-label') === group);
      if (!pill) throw new Error(`no ${group} pill: ` + labels());
      act(() => pill.click());
      frame();
      act(() => vi.advanceTimersByTime(400));
    }
    const sail = buttons().find((b) => b.getAttribute('aria-label')?.includes('Sail'));
    if (!sail) throw new Error('no Sail pill: ' + labels());
    act(() => sail.click());
    frame();
    act(() => vi.advanceTimersByTime(400));
    const sailOpen = buttons().find((b) => b.getAttribute('aria-label')?.includes('Confirm: Sail'));
    if (!sailOpen) throw new Error('no open Sail: ' + labels());
    act(() => sailOpen.click());
    act(() => vi.advanceTimersByTime(400));
    frame();
  };

  it('leaves ordinary selections still, reveals troops once and cuts back without a trailing pan', () => {
    const original = view();
    selectVertex('c');
    frame();
    expect(view()).toBe(original);
    expect(svg.style.transform).toBe('');
    selectVertex('a');
    const closeUp = view();
    expect(Number(closeUp.split(' ')[2])).toBeLessThan(Number(original.split(' ')[2]));
    selectVertex('a');
    expect(view()).toBe(closeUp);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(view()).toBe(original);
    frame();
    expect(svg.style.transform).toBe('');
    expect(view()).toBe(original);
  });

  it.each(['wheel', 'pan', 'pinch'])('preserves manual %s framing when the selection closes', (gesture) => {
    selectVertex('a');
    const closeUp = view();
    if (gesture === 'wheel') {
      act(() => svg.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 })));
    } else if (gesture === 'pan') {
      pointer(svg, 'pointerdown', 200, 140);
      pointer(svg, 'pointermove', 220, 140);
      pointer(svg, 'pointermove', 260, 140);
      pointer(svg, 'pointerup', 260, 140);
    } else {
      pointer(svg, 'pointerdown', 350, 300, 1, 'touch');
      pointer(svg, 'pointerdown', 450, 300, 2, 'touch');
      pointer(svg, 'pointermove', 430, 300, 2, 'touch');
      pointer(svg, 'pointerup', 430, 300, 2, 'touch');
      pointer(svg, 'pointerup', 350, 300, 1, 'touch');
    }
    frame();
    const manual = view();
    expect(manual).not.toBe(closeUp);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    frame();
    expect(view()).toBe(manual);
    expect(svg.style.transform).toBe('');
  });

  it('restores the original view in one cut when a gate takes over a troop selection', () => {
    const original = view();
    selectVertex('a');
    const closeUp = view();
    show({ ...room, wallGate });
    expect(view()).not.toBe(closeUp);
    expect(view()).not.toBe(original);
    show(room);
    expect(view()).toBe(original);
    frame();
    expect(svg.style.transform).toBe('');
    expect(view()).toBe(original);
  });

  it('lets an uninvolved seat watch just one gate without changing the next one', () => {
    const original = view();
    const watching = { ...room, wallGate: { ...wallGate, crosserName: 'third' } };
    const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text)!;
    show(watching);
    expect(view()).toBe(original);
    act(() => button('View wall gate').click());
    expect(view()).not.toBe(original);
    act(() => button('Return to map').click());
    expect(view()).toBe(original);
    act(() => button('View wall gate').click());
    show(room);
    expect(view()).toBe(original);
    show(watching);
    expect(view()).toBe(original);
  });

  const viewLeft = () => Number(view().split(' ')[0]);
  const viewWidth = () => Number(view().split(' ')[2]);
  const translation = () => Number(svg.style.transform.match(/^translate\(([^,]+)px,/)?.[1]);

  it('paints the latest held mouse move, even when release precedes its frame', () => {
    const original = view();
    const left = viewLeft();
    const width = viewWidth();
    pointer(svg, 'pointerdown', 200, 140);
    pointer(svg, 'pointermove', 220, 140);
    pointer(svg, 'pointermove', 260, 140);
    pointer(svg, 'pointerup', 260, 140, 2);
    pointer(svg, 'lostpointercapture', 260, 140, 2);
    pointer(badge(opponent.color), 'lostpointercapture', 260, 140);
    nextFrame();
    expect(translation()).toBeCloseTo(60);
    expect(view()).toBe(original);
    act(() => vi.advanceTimersByTime(250));
    expect(translation()).toBeCloseTo(60);
    expect(view()).toBe(original);

    pointer(svg, 'pointermove', 180, 140);
    nextFrame();
    expect(translation()).toBeCloseTo(-20);
    pointer(svg, 'pointermove', 230, 140);
    pointer(svg, 'pointerup', 230, 140);
    nextFrame();
    expect(translation()).toBeCloseTo(30);
    frame();
    expect(viewLeft()).toBeCloseTo(left - 30 * width / 800);
    expect(viewWidth()).toBeCloseTo(width);
    expect([svg.style.transform, svg.style.willChange, svg.style.overflow]).toEqual(['', '', '']);

    const vertex = svg.querySelector('[data-vertex-id="a"]')!;
    const click = () => act(() => vertex.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    click();
    expect(viewWidth()).toBeCloseTo(width);
    pointer(vertex, 'pointerdown', 120, 120);
    pointer(vertex, 'pointermove', 122, 122);
    pointer(vertex, 'pointerup', 122, 122);
    click();
    expect(viewWidth()).toBeLessThan(width);
  });

  it('does not settle a preceding wheel zoom over a newly held pan', () => {
    const original = view();
    act(() => svg.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 })));
    nextFrame();
    expect(svg.style.transform).not.toBe('');
    act(() => vi.advanceTimersByTime(100));
    pointer(svg, 'pointerdown', 200, 140);
    pointer(svg, 'pointermove', 224, 140);
    act(() => vi.advanceTimersByTime(250));
    expect(view()).toBe(original);
    pointer(svg, 'pointerup', 224, 140);
    frame();
    expect(view()).not.toBe(original);
    expect(svg.style.transform).toBe('');
  });

  it.each(['Escape', 'blur', 'pointercancel', 'lostpointercapture'] as const)(
    'settles the last mouse move and ignores stray moves after %s',
    (event) => {
      const left = viewLeft();
      const width = viewWidth();
      pointer(svg, 'pointerdown', 200, 140);
      pointer(svg, 'pointermove', 240, 140);
      if (event === 'Escape') act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: event })));
      else if (event === 'blur') act(() => window.dispatchEvent(new Event(event)));
      else pointer(svg, event, 240, 140);
      pointer(svg, 'pointermove', 300, 140);
      pointer(svg, 'pointerup', 300, 140);
      frame();
      expect(viewLeft()).toBeCloseTo(left - 40 * width / 800);
      expect(svg.style.transform).toBe('');
      expect(moves()).toEqual([]);
    },
  );

  it('keeps Reset authoritative even if the mouse is still held', () => {
    const fit = view();
    pointer(svg, 'pointerdown', 200, 140);
    pointer(svg, 'pointermove', 224, 140);
    nextFrame();
    pointer(svg, 'pointermove', 260, 140);
    act(() => container.querySelector<HTMLButtonElement>('[title="Reset zoom and position"]')!.click());
    pointer(svg, 'pointermove', 320, 140);
    pointer(svg, 'pointerup', 320, 140);
    frame();
    expect(view()).toBe(fit);
    expect(svg.style.transform).toBe('');
  });

  it('resets to the centroid of a custom map, not the origin', () => {
    // A map placed far from the origin (Westeros-style): its hexes are not
    // symmetric around (0,0), so Reset must frame the tile centroid.
    const customBoard: Board = {
      ...board,
      hexes: {
        west: { id: 'west', coord: { q: 10, r: 0, s: -10 }, terrain: 'Wood', rollNumber: 6, robber: false },
        east: { id: 'east', coord: { q: 12, r: 0, s: -12 }, terrain: 'Brick', rollNumber: 4, robber: false },
      },
    };
    show({ ...room, board: customBoard });
    frame();
    // Pan away, then Reset: the view must return to the hex centroid.
    pointer(svg, 'pointerdown', 200, 140);
    pointer(svg, 'pointermove', 260, 200);
    nextFrame();
    pointer(svg, 'pointerup', 260, 200);
    frame();
    act(() => container.querySelector<HTMLButtonElement>('[title="Reset zoom and position"]')!.click());
    frame();
    const [x, y, w] = view().split(' ').map(Number);
    // Centroid of the two hexes at PROJ_SIZE (cubeToPixel): ((10+12)/2, 0).
    const cx = PROJ_SIZE * Math.sqrt(3) * 11;
    expect(x + w / 2).toBeCloseTo(cx, 1);
    expect(y + Number(view().split(' ')[3]) / 2).toBeCloseTo(0, 1);
  });

  it('cuts to a wall gate during a pan without replaying its pending frame', () => {
    pointer(svg, 'pointerdown', 200, 140);
    pointer(svg, 'pointermove', 224, 140);
    nextFrame();
    pointer(svg, 'pointermove', 260, 140);
    show({ ...room, wallGate });
    const locked = view();
    expect(svg.style.transform).toBe('');
    pointer(svg, 'pointermove', 320, 140);
    pointer(svg, 'pointerup', 320, 140);
    frame();
    expect(view()).toBe(locked);
    expect(svg.style.transform).toBe('');
    show(room);
    const restored = view();
    pointer(svg, 'pointermove', 340, 140);
    frame();
    expect(view()).toBe(restored);
  });

  it('pans instead of moving an opponent’s soldier when pressed on its count badge', () => {
    const start = svg.getAttribute('viewBox');
    pointer(badge(opponent.color), 'pointerdown', 220, 140);
    pointer(svg, 'pointermove', 210, 140);
    pointer(svg, 'pointermove', 120, 120);
    pointer(svg, 'pointerup', 120, 120);
    frame();
    expect(moves()).toEqual([]);
    expect(svg.getAttribute('viewBox')).not.toBe(start);
  });

  it('keeps the camera fixed and moves an owned soldier once when a second finger lifts first', () => {
    const start = svg.getAttribute('viewBox');
    pointer(badge(me.color), 'pointerdown', 120, 140, 1, 'touch');
    pointer(svg, 'pointermove', 180, 120, 1, 'touch');
    expectMarker('b', 'circle');
    pointer(svg, 'pointerdown', 250, 260, 2, 'touch');
    pointer(svg, 'pointermove', 380, 310, 2, 'touch');
    expectMarker('b', 'circle');
    pointer(svg, 'pointercancel', 380, 310, 2, 'touch');
    expectMarker('b', 'circle');
    pointer(svg, 'pointerdown', 250, 260, 2, 'touch');
    pointer(svg, 'pointerup', 380, 310, 2, 'touch');
    frame();
    expectMarker('b', 'circle');
    expect(svg.getAttribute('viewBox')).toBe(start);
    expect(moves()).toEqual([]);
    pointer(svg, 'pointermove', 220, 120, 1, 'touch');
    pointer(svg, 'pointerup', 220, 120, 1, 'touch');
    expect(moves()).toEqual([{ roomId: 'room', soldierId: 'mine', targetVertexId: 'b' }]);
    expect(marker()).toBeNull();
  });

  it.each([[175, 'b'], [174, null]] as const)('snaps at x=%i only within the inclusive 45-unit radius', (x, target) => {
    pointer(badge(me.color), 'pointerdown', 120, 140);
    expect(marker()).toBeNull();
    pointer(svg, 'pointermove', x, 120);
    if (target) {
      const strokes = expectMarker(target, 'circle');
      expect(strokes.map((stroke) => [stroke.getAttribute('cx'), stroke.getAttribute('cy'), stroke.getAttribute('r')]))
        .toEqual([['220', '120', '16'], ['220', '120', '16']]);
      expect(svg.querySelector('circle[stroke-dasharray="4,3"][cx="220"][cy="120"]')).not.toBeNull();
    } else expect(marker()).toBeNull();
    expect(moves()).toEqual([]);
    pointer(svg, 'pointerup', x, 120);
    expect(moves()).toEqual(target ? [{ roomId: 'room', soldierId: 'mine', targetVertexId: target }] : []);
    expect(marker()).toBeNull();
  });

  it('previews the first road on a tie but picks the actual release destination', () => {
    pointer(badge(me.color), 'pointerdown', 120, 140);
    pointer(svg, 'pointermove', 220, 160);
    expectMarker('b', 'circle');
    expect(moves()).toEqual([]);
    pointer(svg, 'pointerup', 220, 200);
    expect(moves()).toEqual([{ roomId: 'room', soldierId: 'mine', targetVertexId: 'c' }]);
    expect(marker()).toBeNull();
    expect(settleGhost()).not.toBeNull();
  });

  it('uses the release coordinates even before the first drag render commits', () => {
    act(() => {
      pointer(badge(me.color), 'pointerdown', 120, 140);
      pointer(svg, 'pointermove', 220, 120);
      pointer(svg, 'pointerup', 220, 200);
    });
    expect(moves()).toEqual([{ roomId: 'room', soldierId: 'mine', targetVertexId: 'c' }]);
    expect(marker()).toBeNull();
  });

  it('does not move to a previewed destination when released off-target', () => {
    pointer(badge(me.color), 'pointerdown', 120, 140);
    pointer(svg, 'pointermove', 220, 120);
    expectMarker('b', 'circle');
    pointer(svg, 'pointerup', 174, 120);
    expect(marker()).toBeNull();
    expect(moves()).toEqual([]);
  });

  it('repositions and invalidates a stationary preview when the room changes', () => {
    pointer(badge(me.color), 'pointerdown', 120, 140);
    pointer(svg, 'pointermove', 220, 120);
    expectMarker('b', 'circle');
    const shifted: PublicGameRoom = {
      ...room,
      board: { ...board, vertices: { ...board.vertices, b: { ...board.vertices.b, position: { x: 230, y: 120 } } } },
    };
    show(shifted);
    expect(expectMarker('b', 'circle').map((stroke) => stroke.getAttribute('cx'))).toEqual(['230', '230']);
    show({ ...shifted, turnState: { ...shifted.turnState, soldiersActedThisTurn: ['mine'] } });
    expect(marker()).toBeNull();
    pointer(svg, 'pointerup', 220, 120);
    expect(moves()).toEqual([]);
  });

  it.each(['Escape', 'pointercancel', 'pointerout', 'blur'] as const)('clears the preview and cancels the drop on %s', (event) => {
    pointer(badge(me.color), 'pointerdown', 120, 140);
    pointer(svg, 'pointermove', 220, 120);
    expectMarker('b', 'circle');
    if (event === 'Escape') act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: event })));
    else if (event === 'blur') act(() => window.dispatchEvent(new Event(event)));
    else pointer(svg, event, 220, 120);
    expect(marker()).toBeNull();
    pointer(svg, 'pointerup', 220, 120);
    expect(moves()).toEqual([]);
  });

  it('previews either valid robber placement hex but rejects the origin and desert', () => {
    show(placementRoom, 'place');
    robberPointer('pointerdown', 'origin');
    expect(marker()).toBeNull();
    robberPointer('pointermove', 'adjacent');
    const { x, y } = robberHexes.adjacent.position;
    const points = hexPointsAt(x, y, PROJ_SIZE);
    expect(expectMarker('adjacent', 'polygon').map((stroke) => [
      stroke.getAttribute('points'), stroke.getAttribute('stroke-linejoin'),
    ])).toEqual([[points, 'round'], [points, 'round']]);
    robberPointer('pointermove', 'origin');
    expect(marker()).toBeNull();
    robberPointer('pointermove', 'distant');
    expectMarker('distant', 'polygon');
    robberPointer('pointermove', 'desert');
    expect(marker()).toBeNull();
    expect(robberActions()).toEqual([]);
    robberPointer('pointerup', 'distant');
    expect(robberActions()).toEqual([['moveRobber', { roomId: 'room', hexId: 'distant' }]]);
    expect(marker()).toBeNull();
  });

  it('only previews eligible adjacent hexes after defeating the robber', () => {
    show(wonRobberRoom, 'afterWin');
    robberPointer('pointerdown', 'origin');
    robberPointer('pointermove', 'distant');
    expect(marker()).toBeNull();
    robberPointer('pointermove', 'desert');
    expect(marker()).toBeNull();
    robberPointer('pointermove', 'adjacent');
    expectMarker('adjacent', 'polygon');
    expect(robberActions()).toEqual([]);
    robberPointer('pointerup', 'adjacent');
    expect(robberActions()).toEqual([['moveRobberAfterWin', { roomId: 'room', hexId: 'adjacent' }]]);
    expect(marker()).toBeNull();
  });

  it('still places the robber by clicking a dashed hex', () => {
    show(placementRoom, 'place');
    const { x, y } = robberHexes.adjacent.position;
    const dashed = svg.querySelector(`polygon[stroke-dasharray="6,4"][points="${hexPointsAt(x, y, PROJ_SIZE)}"]`)!;
    pointer(dashed, 'pointerdown', x, y);
    pointer(dashed, 'pointerup', x, y);
    act(() => dashed.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(robberActions()).toEqual([['moveRobber', { roomId: 'room', hexId: 'adjacent' }]]);
    expect(marker()).toBeNull();
  });

  it('cancels the robber preview if a Wall gate locks the viewport mid-drag', () => {
    show(placementRoom, 'place');
    robberPointer('pointerdown', 'origin');
    robberPointer('pointermove', 'adjacent');
    expectMarker('adjacent', 'polygon');
    show({ ...placementRoom, wallGate }, 'place');
    expect(marker()).toBeNull();
    robberPointer('pointerup', 'adjacent');
    expect(robberActions()).toEqual([]);
  });

  it('marks an enemy Wall and requests a crossing without showing a landed soldier', () => {
    show({
      ...room, wallsEnabled: true,
      board: {
        ...board,
        roads: { ...board.roads, road: { ...board.roads.road, isWall: true, ownerId: opponent.name } },
        soldiers: { ...board.soldiers, mine: { ...board.soldiers.mine, injured: true } },
      },
    });
    pointer(badge(me.color), 'pointerdown', 120, 140);
    pointer(svg, 'pointermove', 220, 120);
    expect(svg.textContent).toContain('Wall gate');
    expectMarker('b', 'circle', C['gold.soft']);
    expect(moves()).toEqual([]);
    pointer(svg, 'pointerup', 220, 120);
    expect(moves()).toEqual([{ roomId: 'room', soldierId: 'mine', targetVertexId: 'b' }]);
    expect(marker()).toBeNull();
    expect(settleGhost()).toBeNull();
  });

  it('previews crew disembarking only at their ship’s two-land shore vertex', () => {
    show(crewRoom);
    pointer(selectCrew(), 'pointerdown', 120, 60);
    expect(marker()).toBeNull();
    pointer(svg, 'pointermove', 220, 120);
    expect(marker()).toBeNull();
    pointer(svg, 'pointermove', 120, 120);
    expectMarker('a', 'circle');
    expect(crewActions()).toEqual([]);
    pointer(svg, 'pointerup', 120, 120);
    expect(crewActions()).toEqual([['disembarkSoldier', { roomId: 'room', soldierId: 'crew', vertexId: 'a' }]]);
    expect(marker()).toBeNull();
  });

  it.each<[string, PublicGameRoom, string]>([
    ['in open water', {
      ...crewRoom,
      board: { ...crewBoard, vertices: board.vertices },
    }, 'The ship must touch land and water to unload'],
    ['after sailing', {
      ...crewRoom,
      turnState: { ...crewRoom.turnState, shipsMoved: ['ship'] },
    }, 'The ship must wait a turn before disembarking'],
  ])('does not preview disembark %s and explains the denial only on a landing attempt', (_label, denied, reason) => {
    show(denied);
    const crew = selectCrew();
    pointer(crew, 'pointerdown', 120, 60);
    pointer(svg, 'pointermove', 120, 120);
    expect(marker()).toBeNull();
    expect(crewActions()).toEqual([]);
    expect(container.querySelector('output')!.textContent).toBe('');
    pointer(svg, 'pointerup', 166, 120);
    expect(container.querySelector('output')!.textContent).toBe('');
    pointer(crew, 'pointerdown', 120, 60);
    pointer(svg, 'pointermove', 120, 120);
    pointer(svg, 'pointerup', 165, 120);
    expect(marker()).toBeNull();
    expect(crewActions()).toEqual([]);
    expect(container.querySelector('output')!.textContent).toBe(reason);
  });


  it('snaps the sail to the closest legal vertex and commits it with one click', () => {
    enterSailPickMode();
    // Planning ran while the bubbles were open (Sail's cost text + entry);
    // from here on the pointer alone must never plan again.
    const afterPrep = planSpy.mock.calls.length;
    expect(afterPrep).toBeGreaterThan(0);
    pointer(svg, 'pointermove', 215, 115);
    pointer(svg, 'pointermove', 210, 125);
    expect(sailTarget()).not.toBeNull();
    pointer(svg, 'pointermove', 500, 500);
    expect(sailTarget()).toBeNull();
    pointer(svg, 'pointermove', 220, 120);
    expect(sailTarget()).not.toBeNull();
    expect(shipMoves()).toEqual([]);
    act(() => sailTarget()!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(shipMoves()).toEqual([{ roomId: 'room', shipId: 'ship', vertexId: 'b' }]);
    expect(sailTarget()).toBeNull();
    expect(planSpy.mock.calls.length).toBe(afterPrep);
  });

  it('drops the sail target and commits nothing when the wind runs out mid-pick', () => {
    enterSailPickMode();
    pointer(svg, 'pointermove', 220, 120);
    expect(sailTarget()).not.toBeNull();
    const target = sailTarget()!;
    show({ ...sailRoom, turnState: { ...sailRoom.turnState, shipSteps: { ship: 0 } } });
    expect(sailTarget()).toBeNull();
    // The vanished target cannot commit even if a stale click still lands.
    act(() => target.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(shipMoves()).toEqual([]);
  });

  it('zooms with two empty-board touches, then pans with the remaining finger', () => {
    const width = () => Number(svg.getAttribute('viewBox')!.split(' ')[2]);
    const startWidth = width();
    pointer(svg, 'pointerdown', 350, 300, 1, 'touch');
    pointer(svg, 'pointerdown', 450, 300, 2, 'touch');
    pointer(svg, 'pointermove', 550, 300, 2, 'touch');
    frame();
    expect(width()).toBeLessThan(startWidth);
    const zoomed = svg.getAttribute('viewBox');
    const zoomedWidth = width();
    pointer(svg, 'pointerup', 550, 300, 2, 'touch');
    pointer(svg, 'pointermove', 365, 300, 1, 'touch');
    pointer(svg, 'pointermove', 450, 320, 1, 'touch');
    pointer(svg, 'pointerup', 450, 320, 1, 'touch');
    frame();
    expect(svg.getAttribute('viewBox')).not.toBe(zoomed);
    expect(width()).toBe(zoomedWidth);
  });

  it('keeps filling its container once the game is finished, instead of shrinking to the lobby preview square', () => {
    expect(svg.getAttribute('width')).toBe('100%');
    show({ ...room, gameStatus: 'finished' } as PublicGameRoom);
    expect(container.querySelector('svg[data-board-svg]')!.getAttribute('width')).toBe('100%');
  });

  // ── Wheel zoom edge cases ──────────────────────────────────────────────

  const wheel = (deltaY: number) => act(() => svg.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true, bubbles: true })));
  /** Effective displayed scale = original fit viewBox width / current viewBox width × inline transform scale.
   *  `fitW` must be captured before any zoom (the viewBox at mount = fit). */
  const liveScale = (fitW: number) => {
    const m = /scale\(([^)]+)\)/.exec(svg.style.transform || '');
    return fitW / viewWidth() * (m ? parseFloat(m[1]) : 1);
  };

  it('wheel: three in one out before a frame settles to 1.15² with unchanged center', () => {
    const fitW = Number(view().split(' ')[2]);
    const original = view();
    wheel(-100); wheel(-100); wheel(-100); wheel(100);
    nextFrame();
    // Live scale should be 1.15² (two net ticks in).
    expect(liveScale(fitW)).toBeCloseTo(1.15 * 1.15, 3);
    frame();
    // Settled: same scale, viewBox-only (no transform).
    expect(liveScale(fitW)).toBeCloseTo(1.15 * 1.15, 3);
    expect(svg.style.transform).toBe('');
    // Center unchanged: viewBox center matches original.
    const [ox, oy, ow] = original.split(' ').map(Number);
    const [nx, ny, nw] = view().split(' ').map(Number);
    expect(nx + nw / 2).toBeCloseTo(ox + ow / 2, 1);
    expect(ny + Number(view().split(' ')[3]) / 2).toBeCloseTo(oy + Number(original.split(' ')[3]) / 2, 1);
  });

  it('wheel: reversing back to fit after three in one out', () => {
    const fitW = Number(view().split(' ')[2]);
    wheel(-100); wheel(-100); wheel(-100); wheel(100);
    nextFrame();
    // Reverse the two remaining ticks to get back to fit.
    wheel(100); wheel(100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeCloseTo(1, 3);
  });

  it('wheel: fourteen in one out gives 6/1.15, not 6', () => {
    const fitW = Number(view().split(' ')[2]);
    for (let i = 0; i < 14; i++) wheel(-100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeCloseTo(6, 2);
    wheel(100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeCloseTo(6 / 1.15, 3);
  });

  it('wheel: six out one in gives 0.5 × 1.15', () => {
    const fitW = Number(view().split(' ')[2]);
    for (let i = 0; i < 6; i++) wheel(100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeCloseTo(0.5, 2);
    wheel(-100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeCloseTo(0.5 * 1.15, 3);
  });

  it('wheel: a real wheel event prevents page scrolling', () => {
    const event = new WheelEvent('wheel', { deltaY: -100, cancelable: true, bubbles: true });
    svg.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('wheel: detail crossing shows troops at tick 10 and restores badges at tick 9', () => {
    const fitW = Number(view().split(' ')[2]);
    // Count badges at fit (before any zoom). Badges stroke with fight.ball.
    const badgeCountAtFit = svg.querySelectorAll(`g > circle[stroke="${C['fight.ball']}"]`).length;
    expect(badgeCountAtFit).toBeGreaterThan(0);
    // Tick 10 from fit: 1.15^10 ≈ 4.05 ≥ DETAIL_ZOOM_IN (4).
    for (let i = 0; i < 10; i++) wheel(-100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeGreaterThanOrEqual(4);
    // At detail zoom, individual soldier SVGs replace count badges.
    const badgeCountAtDetail = svg.querySelectorAll(`g > circle[stroke="${C['fight.ball']}"]`).length;
    expect(badgeCountAtDetail).toBe(0);
    // Tick 9: 1.15^9 ≈ 3.52 < 4.
    wheel(100);
    nextFrame();
    frame();
    expect(liveScale(fitW)).toBeLessThan(4);
    // Badges return.
    const badgeCountBack = svg.querySelectorAll(`g > circle[stroke="${C['fight.ball']}"]`).length;
    expect(badgeCountBack).toBe(badgeCountAtFit);
  });

  it('wheel: lock wins immediately over a pending frame', () => {
    wheel(-100);
    nextFrame(); // frame pending, live transform active
    show({ ...room, wallGate });
    // Lock takes over: viewBox reflects the gate's framing, no live transform.
    expect(svg.style.transform).toBe('');
    // Wheel input cannot change the locked view.
    wheel(-100);
    nextFrame();
    frame();
    expect(svg.style.transform).toBe('');
    // Unlocking returns to saved framing.
    show(room);
    frame();
    expect(svg.style.transform).toBe('');
  });

  it('wheel: reset during an outstanding zoom stays at fit after timers drain', () => {
    const fitW = Number(view().split(' ')[2]);
    const fit = view();
    wheel(-100); wheel(-100); wheel(-100);
    nextFrame();
    // Reset button appears (isDirty). Click it.
    const resetBtn = container.querySelector('[title="Reset zoom and position"]') as HTMLButtonElement;
    expect(resetBtn).toBeTruthy();
    act(() => resetBtn.click());
    frame();
    expect(liveScale(fitW)).toBeCloseTo(1, 3);
    expect(svg.style.transform).toBe('');
    // The view settles back to the exact fit viewBox it started from.
    expect(view()).toBe(fit);
  });

  it('wheel: overflow and will-change are cleared after settlement', () => {
    wheel(-100);
    nextFrame();
    // During live transform, will-change should be set.
    expect(svg.style.willChange).toBe('transform');
    frame();
    // After settlement, all inline styles cleared.
    expect(svg.style.transform).toBe('');
    expect(svg.style.willChange).toBe('');
    expect(svg.style.overflow).toBe('');
  });
});
