import React, { useEffect, useRef, useState } from 'react';
import { PLAYER_COLORS, effectiveCannonsEnabled, normalizeColor, playerColorError } from 'common';
import type { GameRoom } from 'common';
import GameIcon from './ui/GameIcon';
import { TintedImg } from './TintedSprite';
import {
  SOLDIER_ART,
  CITY_ART,
  SETTLEMENT_ART,
  SHIP_ART,
  CANNON_UNSTATIONED_ART,
  WALL_VIEWS,
} from '../utils/tintedArt';
import Button from './ui/Button';
interface OtherPlayer {
  name: string;
  color: string;
}

/** The room's piece flags — the preview shows only what this game will allow. */
type PieceFlags = Pick<
  GameRoom,
  'soldiersEnabled' | 'cannonsEnabled' | 'wallsEnabled' | 'shipsEnabled'
>;

interface ColorPickerProps {
  value: string;
  /** Other players in the room — their colors can't be reused. */
  others: OtherPlayer[];
  onChange: (color: string) => void;
  /** This room's piece toggles; the preview drops every sample they disable. */
  room: PieceFlags;
}

/** How long a custom color must stay put before it is sent to the server. */
const CUSTOM_COMMIT_DELAY_MS = 250;

const same = (a: string, b: string) => normalizeColor(a) === normalizeColor(b);



/**
 * The lobby's piece lineup, in display order (preview sizes in px). `enabled`
 * is the room flag that decides whether the sample shows at all — settlements
 * and cities are unconditional, everything else is optional.
 */
const PIECES = [
  { art: SETTLEMENT_ART, width: 42, height: 43, enabled: true },
  { art: CITY_ART, width: 47, height: 56, enabled: true },
  { art: WALL_VIEWS.vertical.art, width: 52, height: 21, enabled: 'wallsEnabled' },
  { art: SHIP_ART, width: 52, height: 34, enabled: 'shipsEnabled' },
  { art: SOLDIER_ART, width: 27, height: 62, enabled: 'soldiersEnabled' },
  { art: CANNON_UNSTATIONED_ART, width: 57, height: 48, enabled: 'cannonsEnabled' },
] as const;

const isFlag = (v: unknown): v is keyof PieceFlags => typeof v === 'string';

/**
 * Your pieces tinted with `color` — the same art and tinting as the board.
 * Every sample the room's toggles disable is left out entirely (the row
 * closes up around them) so the preview is what you will actually get.
 */
const PiecePreview: React.FC<{ color: string; label: string; room: PieceFlags }> = ({
  color,
  label,
  room,
}) => (
  <div className="flex items-center justify-center gap-2 px-2 sm:gap-4 h-24 rounded-lg bg-canvas-raised/70 border border-paper-line/25">
    {PIECES.map(({ art, width, height, enabled }) => {
      // Cannons are upgraded soldiers: off with troops regardless of the flag.
      if (enabled === 'cannonsEnabled' && !effectiveCannonsEnabled(room)) return null;
      if (isFlag(enabled) && !room[enabled]) return null;
      return (
        <TintedImg
          key={art.href}
          art={art}
          color={color}
          width={width}
          height={height}
          className="max-w-full h-auto shrink min-w-0"
        />
      );
    })}
    <span className="sr-only">{label}</span>
  </div>
);

/**
 * Lobby color picker: a live preview of your pieces, preset swatches (those
 * held by — or too close to — another player are crossed out with the owner's
 * name on hover), and a custom-color swatch backed by the native picker. The
 * same `playerColorError` rule runs on the server.
 */
const ColorPicker: React.FC<ColorPickerProps> = ({ value, others, onChange, room }) => {
  const current = normalizeColor(value);
  const otherColors = others.map((o) => o.color);
  const isPreset = PLAYER_COLORS.some((c) => same(c, current));

  // The native picker fires on every drag step; show the color immediately
  // but only commit once the user pauses, so the server isn't flooded. The
  // latest `onChange` lives in a ref so parent re-renders (room updates)
  // don't restart the delay.
  const [draft, setDraft] = useState<string | null>(null);
  const draftError = draft ? playerColorError(draft, otherColors) : null;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (!draft || draftError || same(draft, current)) return;
    const t = window.setTimeout(() => onChangeRef.current(draft), CUSTOM_COMMIT_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [draft, draftError, current]);
  // Drop the draft once the server confirms it (or another color is chosen).
  useEffect(() => {
    if (draft && same(draft, current)) setDraft(null);
  }, [draft, current]);

  const shown = draft ?? current;
  // A rejected draft is never sent, so your committed color stays selected.
  const pending = draft !== null && draftError === null;
  const customActive = pending || (!isPreset && draft === null);
  /** Name of the player whose color blocks `c`, if any. */
  const blockerOf = (c: string) =>
    others.find((o) => playerColorError(c, [o.color]) !== null)?.name ?? null;

  return (
    <div className="flex flex-col gap-2.5">
      <PiecePreview
        color={draftError ? current : shown}
        label="Preview of your pieces in the selected color"
        room={room}
      />

      <div className="flex flex-wrap gap-2">
        {PLAYER_COLORS.map((c) => {
          const selected = !pending && same(c, current);
          const blocker = selected ? null : blockerOf(c);
          return (
            <Button
              key={c}
              variant="unstyled"
              onClick={() => {
                if (selected) return;
                setDraft(null);
                onChange(c);
              }}
              // The selected swatch stays enabled (no disabled fade) — clicking it is a no-op.
              disabled={blocker !== null}
              title={blocker ? `Taken by ${blocker}` : selected ? 'Your color' : 'Pick this color'}
              aria-label={blocker ? `${c} (taken by ${blocker})` : c}
              aria-pressed={selected}
              className={`relative w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md transition-transform ${
                selected
                  ? 'ring-2 ring-offset-2 ring-ink scale-105'
                  : blocker
                    ? 'cursor-not-allowed'
                    : 'hover:scale-110 hover:shadow-pop'
              }`}
              style={{ background: c }}
            >
              {selected && (
                <span className="absolute inset-0 flex items-center justify-center text-white text-lg font-bold drop-shadow">
                  <GameIcon name="check" size={18} strokeWidth={3} />
                </span>
              )}
              {blocker && (
                <span className="absolute inset-0 flex items-center justify-center rounded-md bg-canvas-raised/70 text-ink-soft text-lg font-bold">
                  <GameIcon name="x" size={18} strokeWidth={3} />
                </span>
              )}
            </Button>
          );
        })}

        {/* Custom color: opens the native picker. */}
        <label
          title="Pick any color"
          className={`relative w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md cursor-pointer overflow-hidden transition-transform hover:scale-110 hover:shadow-pop focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-gold-deep ${
            draftError
              ? 'ring-2 ring-offset-2 ring-clay'
              : customActive
                ? 'ring-2 ring-offset-2 ring-ink scale-105'
                : ''
          }`}
          style={{
            background:
              customActive || draftError
                ? shown
                : 'conic-gradient(#e6194b, #f58231, #bfef45, #3cb44b, #42d4f4, #4363d8, #911eb4, #f032e6, #e6194b)',
          }}
        >
          <input
            type="color"
            aria-label="Custom color"
            value={shown}
            onChange={(e) => setDraft(normalizeColor(e.target.value))}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
          <span className="absolute inset-0 flex items-center justify-center text-white text-lg font-bold drop-shadow pointer-events-none">
            {draftError ? '!' : customActive ? <GameIcon name="check" size={18} strokeWidth={3} /> : '+'}
          </span>
        </label>
      </div>

      {draftError && (
        <p role="alert" className="m-0 text-xs text-clay-deep font-medium">
          {draftError} — pick another.
        </p>
      )}
    </div>
  );
};

export default ColorPicker;
