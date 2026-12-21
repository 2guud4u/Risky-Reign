import { useCallback, useMemo, useState } from 'react';
import { CubeCoord, Terrain, Board, DockSpec, HexNode, extractDocks, randomDocks, validateLayouts } from 'common';
import { BoardDraftChoice, BoardEditorProps, EditorMap, SidebarTab, Tactic, Target, TerrainTarget } from './types';
import {
  applyTerrain,
  assignNumbers,
  assignTerrain,
  boardToMap,
  canCarryNumber,
  computeCoastRing,
  coordKey,
  countMissingNumbers,
  dockSpanTo,
  expansionBoardMap,
  standardBoardMap,
  toHexLayouts,
} from './utils';

type Draft = { map: EditorMap; docks: DockSpec[] };

type IndexedHexes = Record<string, Pick<HexNode, 'terrain' | 'rollNumber'>>;

function sameHexes(a: IndexedHexes, b: IndexedHexes): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => {
    const other = b[key];
    return other && a[key].terrain === other.terrain && a[key].rollNumber === other.rollNumber;
  });
}

function sameDocks(a: DockSpec[], b: DockSpec[]): boolean {
  return a === b || (a.length === b.length && a.every(({ port, coast }, i) =>
    port === b[i].port && coast.length === b[i].coast.length &&
    coast.every((index, j) => index === b[i].coast[j])
  ));
}

/** Editable room content uses canonical geometry keys, not snapshot order or metadata. */
function sameRoomBoard(a: Board, b: Board): boolean {
  if (!sameHexes(a.hexes, b.hexes)) return false;
  const keys = Object.keys(a.vertices);
  return keys.length === Object.keys(b.vertices).length && keys.every((key) => {
    const other = b.vertices[key];
    return other && (a.vertices[key].port ?? null) === (other.port ?? null);
  });
}

function draftFromBoard(board: Board): Draft {
  return { map: boardToMap(board), docks: extractDocks(board) };
}

/** Owns the working map, its edit baseline, and reconciliation with the applied room board. */
export function useEditorMap(roomBoard: Board, onSaveBoard: BoardEditorProps['onSaveBoard']) {
  const [seenRoomBoard, setSeenRoomBoard] = useState(roomBoard);
  const [roomBoardRevision, setRoomBoardRevision] = useState(0);
  const [baseline, setBaseline] = useState(() => draftFromBoard(roomBoard));
  const [map, setMap] = useState(baseline.map);
  const [docks, setDocks] = useState(baseline.docks);
  const [selectedCoord, setSelectedCoord] = useState<string | null>(null);
  const [selectedDock, setSelectedDock] = useState<number | null>(null);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('terrain');
  const [pendingChoice, setPendingChoice] = useState<BoardDraftChoice | null>(null);

  const replaceDraft = (next: Draft) => {
    setMap(next.map);
    setDocks(next.docks);
    setBaseline(next);
    setSelectedCoord(null);
    setSelectedDock(null);
    setPendingChoice(null);
  };

  if (roomBoard !== seenRoomBoard) {
    setSeenRoomBoard(roomBoard);
    if (!sameRoomBoard(roomBoard, seenRoomBoard)) {
      // Only an actual change to the applied board invalidates the draft.
      // Reconcile before rendering children, including stale selections.
      replaceDraft(draftFromBoard(roomBoard));
      setRoomBoardRevision(roomBoardRevision + 1);
      setSidebarTab('terrain');
    }
  }

  const changeSidebarTab = (next: SidebarTab) => {
    setSidebarTab(next);
    if (next !== 'maps') setPendingChoice(null);
  };

  const { layouts, validation, missingNumbers } = useMemo(() => {
    const layouts = toHexLayouts(map);
    return { layouts, validation: validateLayouts(layouts), missingNumbers: countMissingNumbers(map) };
  }, [map]);
  const blockedReason = !validation.allowed
    ? validation.reason ?? 'Invalid board layout'
    : missingNumbers > 0
      ? `${missingNumbers} hex${missingNumbers > 1 ? 'es are' : ' is'} missing a number.`
      : null;
  const saveBoard = () => {
    if (blockedReason === null) onSaveBoard(layouts, docks);
  };

  // The coast ring follows the map; dock indices are positions along it.
  const { coast, pairStarts } = useMemo(() => computeCoastRing(map), [map]);
  const coastLen = coast.length;

  /** Move dock `i` so its span starts at coast index `to` (width kept). */
  const moveDock = useCallback(
    (i: number, to: number) => {
      if (coastLen === 0) return;
      setDocks((ds) =>
        ds.map((d, idx) =>
          idx !== i
            ? d
            : { ...d, coast: d.coast.slice(0, 2).map((_, j) => (to + j) % coastLen) }
        )
      );
    },
    [coastLen]
  );

  /** Drag dock `i`'s span end (0|1) to coast index `to` — stretch, shrink,
      or (on a distant drop) re-anchor the span there. */
  const stretchDock = useCallback(
    (i: number, end: 0 | 1, to: number) => {
      if (coastLen === 0) return;
      setDocks((ds) =>
        ds.map((d, idx) => {
          if (idx !== i) return d;
          const s = d.coast[end === 0 ? 1 : 0] ?? d.coast[0]; // the fixed end
          return { ...d, coast: dockSpanTo(s, to, coastLen, d) };
        })
      );
    },
    [coastLen]
  );

  /** Re-roll the dock layout over the current coast (same 9-dock mix the
      server uses for fresh maps). */
  const randomizeDocks = useCallback(() => {
    setDocks(randomDocks(pairStarts));
    setSelectedDock(null); // indices churn; nothing to point at
  }, [pairStarts]);

  /** Place a new dock at coast index `to` (len-1 span; occupied/invalid no-op). */
  const addDock = useCallback(
    (to: number, port: DockSpec['port']) => {
      if (coastLen === 0) return;
      const t = ((to % coastLen) + coastLen) % coastLen;
      setDocks((ds) =>
        ds.some((d) => d.coast.includes(t)) ? ds : [...ds, { port, coast: [t] }]
      );
    },
    [coastLen]
  );

  /** Remove dock `i` (trash drop / Delete button). */
  const removeDock = useCallback((i: number) => {
    setDocks((ds) => ds.filter((_, idx) => idx !== i));
    setSelectedDock((s) => (s === i ? null : s !== null && s > i ? s - 1 : s));
  }, []);

  /** Set dock `i`'s port type (palette click while selected). */
  const setDockPort = useCallback((i: number, port: DockSpec['port']) => {
    setDocks((ds) => ds.map((d, idx) => (idx === i ? { ...d, port } : d)));
  }, []);

  const selectedHex = selectedCoord ? map[selectedCoord] : null;

  const addHex = useCallback((coord: CubeCoord, terrain: Terrain) => {
    setMap((m) => {
      const key = coordKey(coord);
      if (m[key]) return m; // already placed
      return { ...m, [key]: { coord, terrain, rollNumber: null } };
    });
  }, []);

  const removeHex = useCallback((key: string) => {
    setMap((m) => {
      const next = { ...m };
      delete next[key];
      return next;
    });
    setSelectedCoord((c) => (c === key ? null : c));
  }, []);

  const clearNumber = useCallback((key: string) => {
    setMap((m) => {
      const hex = m[key];
      if (!hex) return m;
      return { ...m, [key]: { ...hex, rollNumber: null } };
    });
  }, []);

  /** Apply a terrain to the currently selected hex (palette click). */
  const setTerrain = (terrain: Terrain) => {
    if (!selectedCoord) return;
    setMap((m) => {
      const hex = m[selectedCoord];
      if (!hex) return m;
      return { ...m, [selectedCoord]: applyTerrain(hex, terrain) };
    });
  };

  /** Set (or clear) the roll number on the currently selected hex. */
  const setNumber = (n: number | null) => {
    if (!selectedCoord) return;
    setMap((m) => {
      const hex = m[selectedCoord];
      if (!hex) return m;
      if (!canCarryNumber(hex.terrain)) return m; // no numbers on Desert/Water
      return { ...m, [selectedCoord]: { ...hex, rollNumber: n } };
    });
  };

  /** Assign roll numbers across the map per the chosen tactic/target. */
  const assign = (tactic: Tactic, target: Target) => {
    setMap((m) => assignNumbers(m, tactic, target));
  };

  /** Assign terrain across the map per the chosen tactic/target/water rule. */
  const assignTerrainDraft = (tactic: Tactic, target: TerrainTarget, excludeWater: boolean) => {
    setMap((m) => assignTerrain(m, tactic, target, excludeWater));
  };

  const moveHex = useCallback((from: CubeCoord, to: CubeCoord) => {
    setMap((m) => {
      const fromKey = coordKey(from);
      const toKey = coordKey(to);
      const hex = m[fromKey];
      if (!hex || m[toKey]) return m;
      const next = { ...m };
      delete next[fromKey];
      next[toKey] = { ...hex, coord: to };
      return next;
    });
  }, []);

  const moveNumber = useCallback((from: CubeCoord, to: CubeCoord) => {
    setMap((m) => {
      const fromKey = coordKey(from);
      const toKey = coordKey(to);
      const src = m[fromKey];
      const dst = m[toKey];
      if (!src || src.rollNumber === null || !dst) return m;
      if (!canCarryNumber(dst.terrain)) return m;
      const next = { ...m };
      // Swap the numbers: the source takes the target's number (null if the
      // target has none, i.e. a plain move), the target takes the source's.
      next[fromKey] = { ...src, rollNumber: dst.rollNumber };
      next[toKey] = { ...dst, rollNumber: src.rollNumber };
      return next;
    });
  }, []);

  const placeNumber = useCallback((coord: CubeCoord, number: number) => {
    setMap((m) => {
      const key = coordKey(coord);
      const hex = m[key];
      if (!hex) return m;
      if (!canCarryNumber(hex.terrain)) return m;
      return { ...m, [key]: { ...hex, rollNumber: number } };
    });
  }, []);

  /** Paint mode: apply the given terrain to the hex at `coord`. */
  const paintHex = useCallback((coord: CubeCoord, terrain: Terrain) => {
    setMap((m) => {
      const key = coordKey(coord);
      const hex = m[key];
      if (!hex) return m;
      return { ...m, [key]: applyTerrain(hex, terrain) };
    });
  }, []);

  const applyChoice = (choice: BoardDraftChoice) => {
    if (typeof choice === 'string') {
      const next = choice === 'standard' ? standardBoardMap() : expansionBoardMap();
      const { pairStarts } = computeCoastRing(next);
      replaceDraft({ map: next, docks: randomDocks(pairStarts) });
    } else {
      const next: EditorMap = {};
      for (const { coord, terrain, rollNumber } of choice.layouts) {
        next[coordKey(coord)] = { coord, terrain: terrain as Terrain, rollNumber };
      }
      replaceDraft({ map: next, docks: choice.docks });
    }
  };

  const chooseMap = (choice: BoardDraftChoice) => {
    // A loaded or generated draft is a new hand-edit baseline, even if it
    // has never been submitted to the room.
    if (sameHexes(map, baseline.map) && sameDocks(docks, baseline.docks)) applyChoice(choice);
    else setPendingChoice(choice);
  };

  const pendingReplacement = pendingChoice === null ? null : {
    choice: pendingChoice,
    replace: () => applyChoice(pendingChoice),
    keep: () => setPendingChoice(null),
  };

  return {
    map,
    docks,
    coast,
    roomBoardRevision,
    sidebarTab,
    changeSidebarTab,
    selectedCoord,
    setSelectedCoord,
    selectedHex,
    selectedDock,
    setSelectedDock,
    addHex,
    removeHex,
    clearNumber,
    setTerrain,
    setNumber,
    assign,
    moveHex,
    moveNumber,
    moveDock,
    stretchDock,
    randomizeDocks,
    addDock,
    removeDock,
    setDockPort,
    placeNumber,
    paintHex,
    chooseMap,
    pendingReplacement,
    assignTerrainDraft,
    hexCount: layouts.length,
    validation,
    missingNumbers,
    saveBoard,
    blockedReason,
  };
}
