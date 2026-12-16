import React, { useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board, PublicGameRoom, PublicPlayer, SoldierObj } from 'common';
import BoardView from './BoardView';
import { GameRoomProvider, useGameActions } from '../contexts/GameContext';
import { SocketProvider, useSocket } from '../contexts/SocketContext';

const socket = vi.hoisted(() => ({ on: vi.fn(), emit: vi.fn(), close: vi.fn() }));
vi.mock('socket.io-client', () => ({ io: () => socket }));

function soldier(id: string, owner: string, vertexId: string): SoldierObj {
  return { id, owner, vertexId, injured: false, type: 'infantry', stationed: false, aboardShipId: null };
}

const board: Board = {
  hexes: {}, settlements: {}, ships: {},
  vertices: {
    a: { id: 'a', position: { x: 120, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
    b: { id: 'b', position: { x: 220, y: 120 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
  },
  edges: { ab: { id: 'ab', vertexAId: 'a', vertexBId: 'b', hexIds: [], roadId: 'road' } },
  roads: { road: { id: 'road', edgeId: 'ab', builtAt: 0, ownerId: 'me', isWall: false } },
  soldiers: { mine: soldier('mine', 'me', 'a'), theirs: soldier('theirs', 'opponent', 'b') },
  metadata: { id: 'board', version: 1, generator: 'test', lastUpdated: 0 },
};
const me = { name: 'me', color: '#227766' } as PublicPlayer;
const opponent = { name: 'opponent', color: '#aa4455' } as PublicPlayer;
const room = {
  id: 'room', board, players: [me, opponent], gameStatus: 'playing',
  turnState: { player: 'me', phase: 'Action', soldiersActedThisTurn: [], soldiersHealedThisTurn: [], soldiersCreatedThisTurn: [] },
} as unknown as PublicGameRoom;

function BoardInRoom({ snapshot = room }: { snapshot?: PublicGameRoom }) {
  const { setGameRoom, setCurrentPlayer } = useGameActions();
  const { socket: connection, joinRoom } = useSocket();
  useEffect(() => {
    if (connection) joinRoom(me.name, room.id);
  }, [connection, joinRoom]);
  useEffect(() => {
    setGameRoom(snapshot);
    setCurrentPlayer(me);
  }, [snapshot, setGameRoom, setCurrentPlayer]);
  return <BoardView hexSize={60} />;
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

  const show = (snapshot?: PublicGameRoom) => act(() => root.render(
    <GameRoomProvider><SocketProvider><BoardInRoom snapshot={snapshot} /></SocketProvider></GameRoomProvider>,
  ));
  beforeEach(() => {
    vi.useFakeTimers();
    socket.emit.mockClear();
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
    container.remove();
    vi.useRealTimers();
  });

  const badge = (color: string) => svg.querySelector(`g > circle[fill="${color}"]`)!.parentElement!;
  const moves = () => socket.emit.mock.calls.filter(([event]) => event === 'moveSoldier').map(([, data]) => data);
  // One frame, then the rest that commits a moved view to the viewBox.
  const frame = () => act(() => vi.advanceTimersByTime(200));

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
    pointer(svg, 'pointerdown', 250, 260, 2, 'touch');
    pointer(svg, 'pointermove', 380, 310, 2, 'touch');
    pointer(svg, 'pointerup', 380, 310, 2, 'touch');
    frame();
    expect(svg.getAttribute('viewBox')).toBe(start);
    expect(moves()).toEqual([]);
    pointer(svg, 'pointermove', 220, 120, 1, 'touch');
    pointer(svg, 'pointerup', 220, 120, 1, 'touch');
    expect(moves()).toEqual([{ roomId: 'room', soldierId: 'mine', targetVertexId: 'b' }]);
  });

  it('marks an enemy Wall and requests a crossing without showing a landed soldier', () => {
    show({
      ...room, wallsEnabled: true,
      board: {
        ...board,
        roads: { road: { ...board.roads.road, isWall: true, ownerId: opponent.name } },
        soldiers: { ...board.soldiers, mine: { ...board.soldiers.mine, injured: true } },
      },
    });
    pointer(badge(me.color), 'pointerdown', 120, 140);
    pointer(svg, 'pointermove', 220, 120);
    expect(svg.textContent).toContain('Wall gate');
    expect(moves()).toEqual([]);
    pointer(svg, 'pointerup', 220, 120);
    expect(moves()).toEqual([{ roomId: 'room', soldierId: 'mine', targetVertexId: 'b' }]);
    expect(svg.querySelector(`circle[fill="${me.color}"][pointer-events="none"]`)).toBeNull();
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
});
