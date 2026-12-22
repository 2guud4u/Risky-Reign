import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Board, PublicGameRoom, PublicPlayer, TurnState } from 'common';
import { canBuildRoadOn, canBuildSettlementAt } from 'common';
import { GameRoomProvider, useGameActions, useGameState } from '../contexts/GameContext';
import { useSetupPlacement, useSetupCoach } from './useSetupCoach';

// ── Minimal board: three vertices in a line, two edges ──────────────────────
const emptyBoard = {
  hexes: {},
  vertices: {
    a: { id: 'a', position: { x: 0, y: 0 }, hexIds: [], roadIds: ['ab'], settlementId: null, port: null },
    b: { id: 'b', position: { x: 60, y: 0 }, hexIds: [], roadIds: ['ab', 'bc'], settlementId: null, port: null },
    c: { id: 'c', position: { x: 120, y: 0 }, hexIds: [], roadIds: ['bc'], settlementId: null, port: null },
  },
  edges: {
    ab: { id: 'ab', vertexAId: 'a', vertexBId: 'b', hexIds: [], roadId: null },
    bc: { id: 'bc', vertexAId: 'b', vertexBId: 'c', hexIds: [], roadId: null },
  },
  settlements: {},
  roads: {},
  soldiers: {},
  ships: {},
  metadata: { id: 'test', version: 1, generator: 'test', lastUpdated: 0 },
} as unknown as Board;

// Board with a settlement on vertex a (so road check can touch it).
const boardWithSettlement = {
  ...emptyBoard,
  vertices: {
    ...emptyBoard.vertices,
    a: { ...emptyBoard.vertices.a, settlementId: 's1' },
  },
  settlements: {
    s1: { id: 's1', vertexId: 'a', ownerId: 'me', level: 'settlement', builtAt: 0 },
  },
} as unknown as Board;

const me = { name: 'me', color: '#227766', resources: {}, eliminated: false } as unknown as PublicPlayer;
const opponent = { name: 'opponent', color: '#aa4455', eliminated: false } as unknown as PublicPlayer;

const setupTurn = (over: Partial<TurnState> = {}): TurnState => ({
  phase: 'SetUp',
  player: 'me',
  playerOrder: ['me', 'opponent'],
  offset: 0,
  dicePlayerIndex: 0,
  placedSettlement: null,
  placedRoad: null,
  soldiersActedThisTurn: [],
  soldiersCreatedThisTurn: [],
  soldiersHealedThisTurn: [],
  robberFoughtThisPhase: [],
  shipSteps: {},
  shipsMoved: [],
  undoLog: [],
  ...over,
});

const room = (turnState: TurnState = setupTurn(), board: Board = emptyBoard, over: Partial<PublicGameRoom> = {}) =>
  ({
    id: 'room',
    board,
    players: [me, opponent],
    gameStatus: 'playing',
    turnState,
    setupCities: 0,
    cannonsEnabled: false,
    shipsEnabled: false,
    wallsEnabled: false,
    soldiersEnabled: true,
    ...over,
  }) as unknown as PublicGameRoom;

// ── Harness ──────────────────────────────────────────────────────────────────

interface ProbeResult {
  placement: { key: 'settlement' | 'road'; bubbleOpen: boolean } | null;
  coach: { key: 'settlement' | 'road'; targetId: string; caption: string; bubbleOpen: boolean } | null;
}

function Probe({ onResult }: { onResult: (r: ProbeResult) => void }) {
  const placement = useSetupPlacement();
  const coach = useSetupCoach(useGameState().gameRoom?.board ?? null);
  onResult({ placement, coach });
  return null;
}

let host: HTMLDivElement;
let root: Root;
let latest: ProbeResult;

function Harness({ snapshot, player, selection }: {
  snapshot: PublicGameRoom;
  player: PublicPlayer | null;
  selection: { type: 'vertex' | 'edge' | 'ship' | 'robber'; id: string } | null;
}) {
  const { setGameRoom, setCurrentPlayer, setSelectedObject } = useGameActions();
  React.useEffect(() => {
    setGameRoom(snapshot);
    setCurrentPlayer(player);
    setSelectedObject(selection);
  }, [snapshot, player, selection, setGameRoom, setCurrentPlayer, setSelectedObject]);
  return (
    <Probe
      onResult={(r) => {
        latest = r;
      }}
    />
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  latest = { placement: null, coach: null };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function show(
  snapshot: PublicGameRoom,
  player: PublicPlayer | null = me,
  selection: { type: 'vertex' | 'edge' | 'ship' | 'robber'; id: string } | null = null,
) {
  act(() => {
    root.render(
      <GameRoomProvider>
        <Harness snapshot={snapshot} player={player} selection={selection} />
      </GameRoomProvider>,
    );
  });
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('useSetupPlacement', () => {
  it('returns settlement step on first setup turn', () => {
    show(room());
    expect(latest.placement).toEqual({ key: 'settlement', bubbleOpen: false });
  });

  it('returns road step after settlement placed', () => {
    show(room(setupTurn({ placedSettlement: true }), boardWithSettlement));
    expect(latest.placement).toEqual({ key: 'road', bubbleOpen: false });
  });

  it('returns null when both pieces placed', () => {
    show(room(setupTurn({ placedSettlement: true, placedRoad: true }), boardWithSettlement));
    expect(latest.placement).toBeNull();
  });

  it('returns null when not my turn', () => {
    show(room(setupTurn({ player: 'opponent' })));
    expect(latest.placement).toBeNull();
  });

  it('returns null for spectator (no currentPlayer)', () => {
    show(room(), null);
    expect(latest.placement).toBeNull();
  });

  it('returns null for eliminated player', () => {
    const eliminated = { ...me, eliminated: true };
    show(room(), eliminated);
    expect(latest.placement).toBeNull();
  });

  it('returns null when phase is not SetUp', () => {
    show(room(setupTurn({ phase: 'Build' })));
    expect(latest.placement).toBeNull();
  });

  it('returns null when board is busy', () => {
    show(room(setupTurn(), emptyBoard, { battleState: { phase: 'rolling' } as unknown as PublicGameRoom['battleState'] }));
    expect(latest.placement).toBeNull();
  });

  it('shows bubbleOpen when a legal vertex is selected', () => {
    show(room(), me, { type: 'vertex', id: 'a' });
    expect(latest.placement).toEqual({ key: 'settlement', bubbleOpen: true });
  });

  it('shows bubbleOpen=false when a wrong-kind object is selected', () => {
    show(room(), me, { type: 'edge', id: 'ab' });
    expect(latest.placement).toEqual({ key: 'settlement', bubbleOpen: false });
  });

  it('shows bubbleOpen when a legal edge is selected on road step', () => {
    show(room(setupTurn({ placedSettlement: true }), boardWithSettlement), me, { type: 'edge', id: 'ab' });
    expect(latest.placement).toEqual({ key: 'road', bubbleOpen: true });
  });

  it('shows bubbleOpen=false when a wrong-kind object is selected on road step', () => {
    show(room(setupTurn({ placedSettlement: true }), boardWithSettlement), me, { type: 'vertex', id: 'a' });
    expect(latest.placement).toEqual({ key: 'road', bubbleOpen: false });
  });

  it('restores prompt when selection is cleared', () => {
    show(room(), me, { type: 'vertex', id: 'a' });
    expect(latest.placement!.bubbleOpen).toBe(true);
    show(room(), me, null);
    expect(latest.placement).toEqual({ key: 'settlement', bubbleOpen: false });
  });
});

describe('useSetupCoach', () => {
  it('returns coach with settlement key on first turn', () => {
    show(room());
    expect(latest.coach).not.toBeNull();
    expect(latest.coach!.key).toBe('settlement');
    expect(latest.coach!.caption).toBe('Click here');
    expect(latest.coach!.bubbleOpen).toBe(false);
  });

  it('returns coach with road key after settlement placed', () => {
    show(room(setupTurn({ placedSettlement: true }), boardWithSettlement));
    expect(latest.coach).not.toBeNull();
    expect(latest.coach!.key).toBe('road');
    expect(latest.coach!.caption).toBe('Click here');
  });

  it('returns null coach when both pieces placed', () => {
    show(room(setupTurn({ placedSettlement: true, placedRoad: true }), boardWithSettlement));
    expect(latest.coach).toBeNull();
  });

  it('returns null coach when not my turn', () => {
    show(room(setupTurn({ player: 'opponent' })));
    expect(latest.coach).toBeNull();
  });

  it('returns null coach for spectator', () => {
    show(room(), null);
    expect(latest.coach).toBeNull();
  });

  it('bubbleOpen reflects selection in coach result', () => {
    show(room(), me, { type: 'vertex', id: 'a' });
    expect(latest.coach!.bubbleOpen).toBe(true);
  });
});

describe('shared checks', () => {
  it('canBuildSettlementAt allows legal vertex', () => {
    const turn = setupTurn();
    expect(canBuildSettlementAt(emptyBoard, turn, 'me', 'a').allowed).toBe(true);
  });

  it('canBuildRoadOn requires touching a settlement', () => {
    const turn = setupTurn({ placedSettlement: true });
    // No settlement exists on the empty board, so the road check fails.
    const check = canBuildRoadOn(emptyBoard, turn, 'me', 'ab');
    expect(check.allowed).toBe(false);
  });

  it('canBuildRoadOn allows edge touching a settlement', () => {
    const turn = setupTurn({ placedSettlement: true });
    // boardWithSettlement has a settlement on vertex a, edge ab touches a.
    const check = canBuildRoadOn(boardWithSettlement, turn, 'me', 'ab');
    expect(check.allowed).toBe(true);
  });
});
