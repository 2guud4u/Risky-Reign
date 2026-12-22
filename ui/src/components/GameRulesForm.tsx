import React, { useEffect, useState } from 'react';
import {
  DEFAULT_POINTS_TO_WIN,
  MAX_POINTS_TO_WIN,
  MAX_SETUP_CITIES,
  MIN_TURN_TIMER_S,
  MAX_TURN_TIMER_S,
  TURN_MODE_PRESETS,
  TurnMode,
  PublicGameRoom,
} from 'common';
import { useSocket } from '../contexts/SocketContext';
import { useGameActions } from '../contexts/GameContext';
import GameIcon from './ui/GameIcon';
import Button from './ui/Button';
import { fieldClass, labelClass } from './ui/field';

const inputClass = `w-full ${fieldClass({ surface: 'night' })}`;

/** Seconds-per-phase step on the turn-timer input. */
const TIMER_STEP_S = 5;
/** Milliseconds per second — the room stores the timer in ms. */
const MS_PER_S = 1000;

/** Segmented option button (turn-structure presets, setup-cities counts). */
const segClass = (active: boolean) =>
  `flex-1 py-1.5 px-1 rounded-md text-sm font-semibold border cursor-pointer transition-colors disabled:opacity-60 ${
    active ? 'border-gold bg-gold text-ink' : 'border-white/25 bg-panel-warm/80 text-white hover:bg-panel-warm'
  }`;

/**
 * The editable game rules: points to win, turn structure, setup cities, and
 * the turn timer. Lives on the Customize Game "General Rules" tab — the only
 * place rules may change (the waiting room shows a read-only summary).
 * Each group is a page-width panel; on wide screens they tile two-across so
 * the tab uses the page instead of a cramped card column.
 * `disabled` greys every control: used when the customization lock is on and
 * the viewer isn't the host. All emits are live (no staging).
 */
const GameRulesForm: React.FC<{ room: PublicGameRoom; disabled: boolean }> = ({ room, disabled }) => {
  const {
    updatePointsToWin,
    setTurnMode,
    setSetupCities,
    setTurnTimer,
    setPiecesEnabled,
  } = useSocket();
  const mode = room.turnMode;

  // Live-apply gives zero confirmation: a mis-tap on a 32px segment silently
  // rewrites the room for every player. A brief "Applied" toast tells the
  // player the change landed (the room's own toast channel).
  const { showToast } = useGameActions();
  const applied = (message: string) => showToast(message);

  // Local draft for Points to Win: the controlled value ignores the empty
  // intermediate state while typing, so every keystroke appends to the old
  // number (clear + "3" → 103). Commit on valid parse or blur; sync down
  // when the room changes underneath (preset load, another player's edit).
  const [pointsDraft, setPointsDraft] = useState(String(room.pointsToWin));
  useEffect(() => setPointsDraft(String(room.pointsToWin)), [room.pointsToWin]);
  const commitPoints = () => {
    const value = parseInt(pointsDraft, 10);
    if (!Number.isNaN(value) && value >= 1 && value <= MAX_POINTS_TO_WIN) {
      updatePointsToWin(value);
      applied(`${value} points to win`);
    } else {
      setPointsDraft(String(room.pointsToWin));
    }
  };

  const panel = 'bg-panel-warm/80 border border-white/20 rounded-xl shadow-card p-5';
  const heading = 'block text-base font-bold mb-3 text-white';

  const scopeSelect = (
    key: 'build' | 'action',
    label: string,
    hint: string,
  ) => (
    <div>
      <label className={`${labelClass} text-white`}>{label}</label>
      <select
        value={mode[key]}
        disabled={disabled}
        onChange={(e) => {
          setTurnMode({ ...mode, [key]: e.target.value as TurnMode['build'] });
          applied(`${label} updated`);
        }}
        className={inputClass}
      >
        <option value="around">Around the table — every player</option>
        <option value="single">Single — only the roller</option>
      </select>
      <p className="mt-1 text-xs text-white/60">{hint}</p>
    </div>
  );
  const presetBtn = (label: string, preset: TurnMode, active: boolean) => (
    <Button
      variant="unstyled"
      onClick={() => !disabled && (setTurnMode({ ...preset }), applied(`${label} turns applied`))}
      disabled={disabled}
      className={segClass(active)}
    >
      {label}
    </Button>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
      <div className={panel}>
        <span className={heading}>Points to Win</span>
        <input
          type="number"
          min={1}
          max={MAX_POINTS_TO_WIN}
          value={pointsDraft}
          disabled={disabled}
          onChange={(e) => setPointsDraft(e.target.value)}
          onBlur={commitPoints}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitPoints();
          }}
          className={inputClass}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => (updatePointsToWin(DEFAULT_POINTS_TO_WIN), applied('Points to win reset'))}
          disabled={disabled}
          className="mt-3 w-full"
        >
          Reset to Default
        </Button>
      </div>


      {/* Turn structure: which phases act once per round vs go around the
          whole table. */}
      <div className={`${panel} md:row-span-2`}>
        <span className={heading}>Turn Structure</span>
        <div className="flex gap-1.5">
          {presetBtn(
            'Regular',
            TURN_MODE_PRESETS.catan,
            mode.build === 'single' && mode.action === 'single',
          )}
          {presetBtn(
            'Expanded',
            TURN_MODE_PRESETS.expanded,
            mode.build === 'around' && mode.action === 'around' && !mode.secondRoll,
          )}
        </div>
        {scopeSelect('build', 'Build phase', 'Around the table: every player builds each round. Single: only the player who rolled dice builds.')}
        {/* The second roll only exists after an around-the-table Build. */}
        {mode.build === 'around' && (
          <label className="flex items-start gap-2 text-sm cursor-pointer text-white">
            <input
              type="checkbox"
              checked={mode.secondRoll}
              disabled={disabled}
              onChange={(e) => setTurnMode({ ...mode, secondRoll: e.target.checked })}
              className="mt-0.5 accent-gold"
            />
            <span>
              <span className="font-semibold text-white">Second roll</span>
              <span className="block text-xs text-white/60">
                After everyone builds, the same player rolls again before the Action phase.
              </span>
            </span>
          </label>
        )}
        {scopeSelect('action', 'Action phase', 'Around the table: every player takes an action each round. Single: only the player who rolled dice acts.')}
      </div>

      {/* Setup cities: how many of each player's two setup placements may
          be a city (the player chooses which). */}
      <div className={panel}>
        <span className={heading}>Setup Cities</span>
        <div className="flex gap-1.5">
          {Array.from({ length: MAX_SETUP_CITIES + 1 }, (_, n) => (
            <Button
              key={n}
              variant="unstyled"
              onClick={() => (setSetupCities(n), applied(`${n} setup ${n === 1 ? 'city' : 'cities'}`))}
              disabled={disabled}
              className={segClass(room.setupCities === n)}
            >
              {n}
            </Button>
          ))}
        </div>
        <p className="mt-1 text-xs text-white/60">
          How many setup placements each player may make a city instead of a settlement.
        </p>
      </div>

      {/* Turn timer: a per-phase clock for Build and Action (seconds;
          0/off = no limit). Fights pause it. */}
      <div className={panel}>
        {(() => {
          const on = room.turnTimerMs > 0;
          return (
            <>
              <label className="flex items-center gap-2 text-base font-bold cursor-pointer text-white">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={disabled}
                  onChange={(e) => {
                    setTurnTimer(e.target.checked ? MIN_TURN_TIMER_S * MS_PER_S : 0);
                    applied(e.target.checked ? 'Turn timer on' : 'Turn timer off');
                  }}
                />
                <span className="font-semibold text-white">Turn Timer</span>
              </label>
              {on && (
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="number"
                    min={MIN_TURN_TIMER_S}
                    max={MAX_TURN_TIMER_S}
                    step={TIMER_STEP_S}
                    value={Math.round(room.turnTimerMs / MS_PER_S)}
                    disabled={disabled}
                    onChange={(e) => {
                      const s = parseInt(e.target.value, 10);
                      if (!Number.isNaN(s) && s >= MIN_TURN_TIMER_S && s <= MAX_TURN_TIMER_S) {
                        setTurnTimer(s * MS_PER_S);
                      }
                    }}
                    className="w-24 px-2 py-1.5 border border-white/25 rounded-md text-sm bg-panel-warm/80 text-white disabled:opacity-60 focus:border-gold focus:outline-none"
                  />
                  <span className="text-sm text-white/80">seconds per phase</span>
                </div>
              )}
              <p className="mt-1 text-xs text-white/60">
                Build and Action phases auto-end when the clock runs out. Pauses during fights.
              </p>
            </>
          );
        })()}
      </div>


      {/* Pieces: which pieces the game allows — troops, cannon upgrades, wall
          fortification, ships. Each flips the matching room flag. Cannons are
          upgraded soldiers, so with troops off there is nothing to upgrade:
          the row goes unchecked and unclickable and keeps its own preference
          for when troops come back. */}
      <div className={panel}>
        <span className={heading}>Pieces</span>
        {(
          [
            { key: 'soldiers' as const, on: room.soldiersEnabled, label: 'Soldiers', hint: 'Garrison settlements and cities and recruit soldiers.' },
            {
              key: 'cannons' as const,
              // A room with soldiers off cannot run cannons at all (a cannon
              // is an upgraded soldier), so the row shows off and is blocked —
              // `cannonsEnabled` itself is left alone as the remembered choice.
              on: room.cannonsEnabled && room.soldiersEnabled,
              disabled: !room.soldiersEnabled,
              hint: room.soldiersEnabled
                ? 'Upgrade soldiers into stationed cannons that fire one intersection away.'
                : 'Requires soldiers.',
              label: 'Cannons',
            },
            { key: 'walls' as const, on: room.wallsEnabled, label: 'Walls', hint: 'Fortify roads into walls that gate enemy crossings.' },
            { key: 'ships' as const, on: room.shipsEnabled, label: 'Ships', hint: 'Build ships on the coast, sail troops, and settle new shores.' },
          ]
        ).map(({ key, on, label, hint, disabled: blocked = false }) => (
          <label key={key} className={`flex items-start gap-2 text-sm py-1 ${blocked ? 'cursor-not-allowed' : 'cursor-pointer text-white'}`}>
            <input
              type="checkbox"
              checked={on}
              disabled={disabled || blocked}
              onChange={(e) => {
                setPiecesEnabled({ [key]: e.target.checked });
                applied(`${label} ${e.target.checked ? 'enabled' : 'disabled'}`);
              }}
              className="mt-0.5 accent-gold"
            />
            <span>
              <span className={`font-semibold ${blocked ? 'text-white/40' : 'text-white'}`}>{label}</span>
              <span className="block text-xs text-white/60">{hint}</span>
            </span>
          </label>
        ))}
      </div>
      {disabled && (
        <p className="md:col-span-2 text-xs text-white/60 flex items-center gap-1.5">
          <GameIcon name="lock" size={12} /> The host locked game customization — view only.
        </p>
      )}
    </div>
  );
};

export default GameRulesForm;
