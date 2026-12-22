import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Board, PublicGameRoom, PublicPlayer, SoldierObj } from 'common';
import { MotionConfig } from 'motion/react';
import { boardActions, type BoardActionEmit, type BoardActionsInput } from '../../board/actions';
import { GameRoomProvider } from '../../contexts/GameContext';
import ActionBubbles, { type BubbleAction } from './ActionBubbles';

const troop = (id: string, fields: Partial<SoldierObj> = {}): SoldierObj => ({
  id, owner: 'me', type: 'infantry', stationed: false, injured: false,
  vertexId: 'dock', aboardShipId: null, ...fields,
});

const board = {
  vertices: {
    dock: { id: 'dock', position: { x: 0, y: 0 }, roadIds: ['path'], hexIds: ['land'], settlementId: null },
    hill: { id: 'hill', position: { x: 60, y: 0 }, roadIds: ['path'], hexIds: ['land'], settlementId: null },
  },
  edges: { path: { id: 'path', vertexAId: 'dock', vertexBId: 'hill', hexIds: ['land'], roadId: 'road' } },
  roads: { road: { id: 'road', edgeId: 'path', ownerId: 'me', builtAt: 0, isWall: false } },
  hexes: {
    land: { id: 'land', terrain: 'Hills', robber: false },
    robber: { id: 'robber', terrain: 'Desert', robber: true },
  },
  ships: { ship: { id: 'ship', ownerId: 'me', vertexId: 'dock' } },
  soldiers: {
    foot: troop('foot'), gun: troop('gun', { type: 'cannon', stationed: true }),
    reserve: troop('reserve', { type: 'cannon' }),
    enemy: troop('enemy', { owner: 'rival', vertexId: 'hill' }),
  },
  settlements: {},
} as unknown as Board;
const me = { name: 'me', resources: {}, developmentCards: [] } as unknown as PublicPlayer;
const room = {
  board, players: [me, { name: 'rival', color: '#778899' }],
  cannonsEnabled: true, shipsEnabled: true, wallsEnabled: false, soldiersEnabled: true, gameStatus: 'playing',
  turnState: {
    player: 'me', phase: 'Action', soldiersActedThisTurn: [], soldiersCreatedThisTurn: [],
    soldiersHealedThisTurn: [], robberFoughtThisPhase: [], shipSteps: { ship: 2 }, undoLog: [],
  },
} as unknown as PublicGameRoom;

const catalog = (emit: Partial<BoardActionEmit> = {}, selection: BoardActionsInput['selection'] = { type: 'vertex', id: 'dock' }) =>
  boardActions({ board, room, me, selection, selectedSoldierIds: ['foot', 'gun', 'reserve'], coachKey: null, emit: emit as BoardActionEmit });

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerHeight', 568);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const render = (actions: BubbleAction[]) => {
  act(() => root.render(
    <MotionConfig skipAnimations>
      <GameRoomProvider><ActionBubbles actions={actions} sailing={false} /></GameRoomProvider>
    </MotionConfig>
  ));
};

const buttons = () => [...host.querySelectorAll('button')];
const label = (button: HTMLButtonElement) => button.getAttribute('aria-label');
const labels = () => buttons().map(label);
const close = 'Close and zoom back out';

const click = (name: string) => {
  const target = buttons().find((button) => label(button) === name);
  if (!target) throw new Error(`Could not find ${name} among ${labels().join(', ')}`);
  act(() => target.click());
};

it('keeps cannon stationing under Cannoneer and unwinds one level at a time', () => {
  const unstationCannon = vi.fn();
  render(catalog({ unstationCannon }));
  expect(labels()).toEqual(['Movement', 'Combat', 'Other', close]);
  click('Combat');
  expect(labels()).toEqual(['Fire Cannon', 'Back from Combat', close]);
  click('Back from Combat');
  click('Other');
  expect(labels()).toContain('Downgrade to Infantry');
  click('Back from Other');
  click('Movement');
  expect(labels()).toEqual(['Infantry', 'Cannoneer', 'Ships', 'Back from Movement', close]);
  click('Cannoneer');
  expect(labels()).toEqual(['Station Cannon', 'Unstation Cannon', 'Back from Cannoneer', close]);
  click('Unstation Cannon');
  expect(unstationCannon).not.toHaveBeenCalled();
  for (const expected of ['Unstation Cannon', 'Cannoneer', 'Movement']) {
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(labels()).toContain(expected);
    expect(labels()).not.toContain(`Back from ${expected}`);
  }
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Movement');
  click('Movement');
  click('Cannoneer');
  click('Unstation Cannon');
  click('Confirm: Unstation Cannon');
  expect(unstationCannon.mock.calls).toEqual([['gun']]);
  expect(labels()).toEqual(['Movement', 'Combat', 'Other', close]);
});

it('offers boarding in both relevant subgroups but shows only one flat pill', () => {
  const embarkSoldier = vi.fn();
  render(catalog({ embarkSoldier }));
  for (const unit of ['Infantry', 'Ships']) {
    click('Movement');
    click(unit);
    expect(labels().filter((name) => name === 'Board Ship')).toHaveLength(1);
    click('Board Ship');
    click('Confirm: Board Ship');
  }
  expect(embarkSoldier.mock.calls).toEqual([['foot', 'ship'], ['foot', 'ship']]);
  vi.stubGlobal('innerHeight', 1800);
  act(() => window.dispatchEvent(new Event('resize')));
  expect(labels().filter((name) => name === 'Board Ship')).toHaveLength(1);
  expect(labels()).not.toContain('Movement');
  expect(labels()).toContain('Unstation Cannon');
});

it('keeps a two-pill robber selection flat on a short screen', () => {
  vi.stubGlobal('innerHeight', 360);
  render(catalog({}, { type: 'robber', id: 'robber' }));
  expect(labels()).toEqual(['Fight the Robber (unavailable)', 'Play Knight to Move Robber (unavailable)', close]);
});
