import React, { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateBoard, MAP_CATALOG, TURN_MODE_PRESETS, type PublicGameRoom } from 'common';
import { GameRoomProvider, useGameActions } from '../contexts/GameContext';
import CustomizeGame from './CustomizeGame';

const commands = vi.hoisted(() => ({
  editBoard: vi.fn(),
  refreshMap: vi.fn(),
  updatePointsToWin: vi.fn(),
  setTurnMode: vi.fn(),
  setSetupCities: vi.fn(),
  setTurnTimer: vi.fn(),
}));
vi.mock('../contexts/SocketContext', () => ({ useSocket: () => commands }));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const layouts = [
  { coord: { q: 0, r: 0, s: 0 }, terrain: 'Wood', rollNumber: 6 },
  { coord: { q: 1, r: 0, s: -1 }, terrain: 'Wheat', rollNumber: 8 },
];
const docks = [{ port: 'generic' as const, coast: [0, 1] }];
const room = {
  gameStatus: 'waiting',
  players: [],
  rulesLocked: false,
  pointsToWin: 12,
  turnMode: TURN_MODE_PRESETS.catan,
  setupCities: 1,
  turnTimerMs: 0,
  board: generateBoard(layouts, { docks }),
} as unknown as PublicGameRoom;

function PublishRoom({ snapshot }: { snapshot: PublicGameRoom }) {
  const { setGameRoom } = useGameActions();
  useLayoutEffect(() => setGameRoom(snapshot), [setGameRoom, snapshot]);
  return <CustomizeGame onBack={() => {}} />;
}

const reverseEntries = <T,>(record: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(record).reverse());

describe('Customize Game Board draft', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  const publish = (snapshot: PublicGameRoom) => act(() => root.render(
    <GameRoomProvider><PublishRoom snapshot={snapshot} /></GameRoomProvider>,
  ));
  const button = (label: string) => {
    const control = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    if (!control) throw new Error(`Missing button: ${label}`);
    return control;
  };
  const click = (label: string) => act(() => button(label).click());
  const paint = (terrain: string) => act(() => {
    container.querySelector<HTMLButtonElement>(`button[title^="Apply ${terrain} "]`)!.click();
  });

  // Happy DOM has no SVG layout. Model the browser's screen transform as the
  // identity so the origin's board coordinates are also its mouse coordinates.
  const selectOrigin = () => {
    const svg = container.querySelector<SVGSVGElement>('svg:has(polygon)')!;
    Object.defineProperties(svg, {
      createSVGPoint: { value: () => ({ x: 0, y: 0, matrixTransform() { return this; } }), configurable: true },
      getScreenCTM: { value: () => ({ inverse: () => null }), configurable: true },
    });
    act(() => {
      for (const type of ['mousedown', 'mouseup']) svg.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
    });
  };

  it('keeps hand edits through equivalent room snapshots and stages Marketplace maps until Save Board', () => {
    publish(room);
    click('Board');
    expect(button('Save Board').disabled).toBe(false);
    selectOrigin();
    paint('Desert');
    paint('Wood');
    expect(button('Save Board').disabled).toBe(true);
    expect(container.textContent).toContain('1 hex is missing a number.');

    const board = room.board!;
    const rulesUpdate = {
      ...room,
      pointsToWin: 17,
      board: { ...board, hexes: reverseEntries(board.hexes), vertices: reverseEntries(board.vertices) },
    };
    publish(rulesUpdate);
    expect(button('Save Board').disabled).toBe(true);

    const name = container.querySelector<HTMLInputElement>('input[placeholder="Preset name"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Before replacement');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click('Save as preset');

    click('Maps');
    click('Load into editor');
    click('Keep');
    expect(button('Save Board').disabled).toBe(true);
    click('Load into editor');
    click('Replace');
    expect(button('Save Board').disabled).toBe(false);

    // Neither a Marketplace load nor a generator alone counts as hand editing.
    click('Standard 19-hex');
    expect(container.textContent).toContain('19 hexes · valid');
    click('Expansion 30-hex');
    expect(container.textContent).toContain('30 hexes · valid');
    click('Load into editor');
    expect(commands.editBoard).not.toHaveBeenCalled();

    const map = MAP_CATALOG[0];
    click('Save Board');
    expect(commands.editBoard).toHaveBeenCalledExactlyOnceWith(map.layouts, map.docks);
    publish({ ...rulesUpdate, board: generateBoard(map.layouts, { docks: map.docks }) });
    expect(container.textContent).toContain(`${map.layouts.length} hexes · valid`);

    const saved = container.querySelector<HTMLSelectElement>('select[aria-label="Saved presets"]')!;
    act(() => {
      saved.value = 'Before replacement';
      saved.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(commands.updatePointsToWin).toHaveBeenCalledExactlyOnceWith(17);
    expect(commands.setTurnMode).toHaveBeenCalledExactlyOnceWith(room.turnMode);
    expect(commands.setSetupCities).toHaveBeenCalledExactlyOnceWith(room.setupCities);
    expect(commands.setTurnTimer).toHaveBeenCalledExactlyOnceWith(room.turnTimerMs);
    expect(commands.editBoard).toHaveBeenNthCalledWith(2, expect.arrayContaining(layouts), docks);
    publish(rulesUpdate);
    expect(container.textContent).toContain('2 hexes · valid');
    expect(button('Save Board').disabled).toBe(false);
  });

  it('blocks Save Board when the last hex is removed and reconciles a Dock-only room update', () => {
    const oneHex = { ...room, board: generateBoard(layouts.slice(0, 1), { docks: [] }) };
    publish(oneHex);
    click('Board');
    click('Save Board');
    expect(commands.editBoard).toHaveBeenCalledExactlyOnceWith(layouts.slice(0, 1), []);
    const token = [...container.querySelectorAll('svg text')].find((n) => n.textContent === '6')!;
    act(() => token.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(button('Save Board').disabled).toBe(true);
    expect(container.textContent).toContain('Board must have at least one hex');
    click('Save Board');
    expect(commands.editBoard).toHaveBeenCalledTimes(1);

    // Refresh Map now confirms inline (one-tap wipe guard): first tap arms,
    // second tap regenerates.
    click('Refresh Map');
    expect(commands.refreshMap).toHaveBeenCalledTimes(0);
    click('Sure? Draft will be lost');
    expect(commands.refreshMap).toHaveBeenCalledTimes(1);
    publish({ ...oneHex, board: generateBoard(layouts.slice(0, 1), { docks }) });
    expect(container.textContent).toContain('1 hexes · valid');
    expect(button('Save Board').disabled).toBe(false);
    click('Docks');
    expect(button('Randomize (1)')).toBeDefined();
  });
});
