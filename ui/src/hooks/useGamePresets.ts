import { useState } from 'react';
import { DockSpec, extractDocks, HexLayout, PublicGameRoom, TurnMode } from 'common';
import { useSocket } from '../contexts/SocketContext';

/** A saved game preset: bundled rules + board layout (browser-local). */
interface GamePreset {
  name: string;
  savedAt: number;
  rules: {
    pointsToWin: number;
    turnMode: TurnMode;
    setupCities: number;
    turnTimerMs: number;
  };
  map: HexLayout[];
  /** Dock placements (coast indices); absent on older presets = reroll. */
  docks?: DockSpec[];
}

const STORAGE_KEY = 'rr.gamePresets.v1';

function readPresets(): GamePreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as GamePreset[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Browser-local presets snapshot and immediately apply the room, never the open board draft. */
export function useGamePresets(room: PublicGameRoom | null, canEdit: boolean) {
  const { updatePointsToWin, setTurnMode, setSetupCities, setTurnTimer, editBoard } = useSocket();
  const [presets, setPresets] = useState<GamePreset[]>(readPresets);

  const persist = (next: GamePreset[]) => {
    setPresets(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Quota errors are non-fatal: the in-memory list stays until reload.
    }
  };

  const save = (rawName: string): boolean => {
    const name = rawName.trim();
    if (!name || room?.gameStatus !== 'waiting' || !room.board) return false;
    if (presets.some((p) => p.name === name) && !window.confirm(`Overwrite preset "${name}"?`)) return false;
    const preset: GamePreset = {
      name,
      savedAt: Date.now(),
      rules: {
        pointsToWin: room.pointsToWin,
        turnMode: room.turnMode,
        setupCities: room.setupCities,
        turnTimerMs: room.turnTimerMs,
      },
      map: Object.values(room.board.hexes).map(({ coord, terrain, rollNumber }) => ({ coord, terrain, rollNumber })),
      docks: extractDocks(room.board),
    };
    persist([...presets.filter((p) => p.name !== name), preset]);
    return true;
  };

  const load = (name: string) => {
    if (!canEdit || room?.gameStatus !== 'waiting') return;
    const preset = presets.find((p) => p.name === name);
    if (!preset) return;
    // These are separate room commands, not an atomic preset write.
    updatePointsToWin(preset.rules.pointsToWin);
    setTurnMode(preset.rules.turnMode);
    setSetupCities(preset.rules.setupCities);
    setTurnTimer(preset.rules.turnTimerMs);
    editBoard(preset.map, preset.docks);
  };

  const remove = (name: string) => {
    if (name && window.confirm(`Delete preset "${name}"?`)) {
      persist(presets.filter((p) => p.name !== name));
    }
  };

  return { presets, save, load, remove };
}
