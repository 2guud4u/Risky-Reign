import React, { useState } from 'react';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import { useGamePresets } from '../hooks/useGamePresets';
import GameRulesForm from '../components/GameRulesForm';
import BoardEditorPage from './BoardEditor';
import BoardView from '../containers/BoardView';
import GameIcon from '../components/ui/GameIcon';
import Button from '../components/ui/Button';
import TabBar from '../components/ui/TabBar';
import { fieldClass } from '../components/ui/field';

/**
 * Customize Game: the room's pre-game configuration page (waiting-room only).
 * Two tabs — General Rules (points/turn/setup/timer, live-applied) and Board
 * (the map editor). The only place game rules may change. Who may change them
 * is gated by the room's customization lock (header toggle, host only):
 * unlocked = anyone; locked = host only (others get a view-only board).
 *
 * Game presets live in the header: named rules+map bundles saved to
 * localStorage, loadable in one click.
 */
const CustomizeGamePage: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { gameRoom, currentPlayer } = useGameState();
  const { setRulesLock, editBoard, refreshMap } = useSocket();
  const [tab, setTab] = useState<'rules' | 'board'>('rules');
  const [presetName, setPresetName] = useState('');

  const room = gameRoom;
  const isHost = !!room && room.players[0]?.id === currentPlayer?.id;
  const canEdit = !!room && (!room.rulesLocked || isHost);
  const board = room?.board ?? null;

  const { presets, save, load, remove } = useGamePresets(room, canEdit);

  if (!room || room.gameStatus !== 'waiting') {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4">
        <div className="bg-canvas-raised rounded-xl shadow-card p-6 text-center flex flex-col gap-3">
          <p className="text-ink">Customize Game is only available before the game starts.</p>
          <Button variant="secondary" onClick={onBack}>Back</Button>
        </div>
      </div>
    );
  }

  const savePreset = () => {
    if (save(presetName)) setPresetName('');
  };

  return (
    <div className="min-h-dvh w-full flex flex-col items-center p-4 gap-4 bg-starry-night">
      {/* Header: back, lock toggle, presets, tabs. */}
      <div className="w-full max-w-[1200px] flex items-center gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-white">Customize Game</h1>
        <Button variant="ghost" size="sm" onClick={onBack} className="text-white hover:bg-white/10">
          <GameIcon name="arrowLeft" size={14} className="inline -mt-0.5" /> Back to waiting room
        </Button>

        {/* Customization lock: host flips it; everyone sees the state. */}
        <Button
          size="sm"
          className="bg-panel-warm text-white border-white/25 hover:bg-panel-warm/80"
          onClick={() => isHost && setRulesLock(!room.rulesLocked)}
          disabled={!isHost}
          title={
            isHost
              ? room.rulesLocked
                ? 'Unlock: let everyone change rules and board'
                : 'Lock: only you can change rules and board'
              : room.rulesLocked
                ? 'Locked by the host — rules and board are view only'
                : 'Unlocked — anyone may change rules and board'
          }
        >
          <GameIcon name="lock" size={13} className="inline -mt-0.5" />{' '}
          {room.rulesLocked ? 'Host only' : 'Anyone can edit'}
        </Button>

        {/* The lock's meaning is visible text, not a hover-only tooltip: touch
            users never hover, and a disabled button with no explanation just
            reads as broken. */}
        <p className="w-full text-xs text-white/60">
          {room.rulesLocked
            ? isHost
              ? 'Only you can change rules and the board.'
              : 'Locked by the host — rules and board are view only.'
            : 'Anyone in the room can change rules and the board.'}
        </p>

        {/* Presets: named rules+map bundles, browser-local. Below md the row
            stacks (select+delete, then name+save) — squeezed into one line it
            wraps the Save button into a 60px two-line chip. */}
        <div className="flex flex-col gap-1.5 ml-auto md:flex-row md:items-center">
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Saved presets"
              value=""
              disabled={presets.length === 0}
              onChange={(e) => load(e.target.value)}
              className={fieldClass({ surface: 'night', size: 'sm' })}
            >
              <option value="">{presets.length ? 'Load preset…' : 'No presets saved'}</option>
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
            {presets.length > 0 && (
              <select
                aria-label="Delete a preset"
                value=""
                onChange={(e) => remove(e.target.value)}
                className={fieldClass({ surface: 'night', size: 'sm' })}
              >
                <option value="">Delete…</option>
                {presets.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Preset name"
              aria-label="Preset name"
              maxLength={40}
              className={`flex-1 md:flex-none md:w-32 ${fieldClass({ surface: 'night', size: 'sm' })}`}
            />
            <Button variant="secondary" size="sm" onClick={savePreset} disabled={!presetName.trim()} className="bg-panel-warm text-white border-white/25 hover:bg-panel-warm/80 whitespace-nowrap">
              Save as preset
            </Button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <TabBar
        className="w-full max-w-[1200px]"
        surface="night"
        idPrefix="customize"
        tabs={[
          { key: 'rules', label: 'General Rules' },
          { key: 'board', label: 'Board' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'rules' ? (
        // Page-wide panels, not a card: the rules are the content of the
        // General Rules tab, so they take the full width like the board does.
        <div role="tabpanel" id="customize-panel-rules" aria-labelledby="customize-rules" className="w-full max-w-[1200px]">
          <GameRulesForm room={room} disabled={!canEdit} />
        </div>
      ) : canEdit && board ? (
        <div role="tabpanel" id="customize-panel-board" aria-labelledby="customize-board" className="w-full">
          <BoardEditorPage roomBoard={board} onSaveBoard={editBoard} onRefreshMap={refreshMap} />
        </div>
      ) : (
        // Locked out or no board yet: the room's board as a static preview.
        <div role="tabpanel" id="customize-panel-board" aria-labelledby="customize-board" className="w-full max-w-[1200px] flex flex-col items-center gap-2">
          {!canEdit && (
            <p className="text-xs text-white/70 flex items-center gap-1.5">
              <GameIcon name="lock" size={12} /> Locked by the host — view only.
            </p>
          )}
          <div className="w-full max-w-[900px]">
            <BoardView hexSize={60} />
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomizeGamePage;
