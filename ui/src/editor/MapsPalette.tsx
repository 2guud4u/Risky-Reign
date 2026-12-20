import React, { useState } from 'react';
import { MapsPaletteProps } from './types';
import { PALETTE_PANEL_CLASS } from './constants';
import MapThumbnail from './MapThumbnail';
import Button from '../components/ui/Button';

const GENERATORS = [
  { kind: 'standard', label: 'Standard 19-hex' },
  { kind: 'expansion', label: 'Expansion 30-hex' },
] as const;

/** The Replace/Keep prompt shown where a generator or catalog entry would
 *  load, while a replacement choice is pending. */
const ReplacePrompt: React.FC<{ prompt: NonNullable<MapsPaletteProps['pendingReplacement']>; label: string }> = ({
  prompt,
  label,
}) => (
  <div className="flex items-center gap-1.5">
    <span className="text-xs text-white/80">{label}</span>
    <Button variant="confirm" size="sm" onClick={prompt.replace}>
      Replace
    </Button>
    <Button size="sm" variant="secondary" onClick={prompt.keep}>
      Keep
    </Button>
  </div>
);

/**
 * Maps palette: the Maps tab of the board editor sidebar — the marketplace.
 * Lists catalog maps as cards (thumbnail, name, author/tags, ★ favorite).
 * Renders a replacement prompt when the draft lifecycle requests one.
 */
const MapsPalette: React.FC<MapsPaletteProps> = ({
  maps,
  favorites,
  pendingReplacement,
  onToggleFavorite,
  onChoose,
}) => {
  const [favsOnly, setFavsOnly] = useState(false);

  const shown = favsOnly ? maps.filter((m) => favorites.includes(m.id)) : maps;
  const sorted = [...shown].sort(
    (a, b) =>
      Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)) ||
      a.name.localeCompare(b.name)
  );

  return (
    <div className={PALETTE_PANEL_CLASS}>
      <div className="flex items-center justify-between mb-2">
        <div className="flex flex-col">
          <h3 className="text-md font-semibold text-white">Maps</h3>
          <p className="text-xs text-white/60">Prebuilt boards — load one, tweak it, Save Board.</p>
        </div>
        <label className="flex items-center gap-1 text-xs text-white/80 cursor-pointer whitespace-nowrap">
          <input
            type="checkbox"
            checked={favsOnly}
            onChange={(e) => setFavsOnly(e.target.checked)}
            className="cursor-pointer"
          />
          ★ favorites
        </label>
      </div>

      <div className="flex gap-2 mb-2">
        {GENERATORS.map(({ kind, label }) =>
          pendingReplacement?.choice === kind ? (
            <ReplacePrompt key={kind} prompt={pendingReplacement} label="Replace draft?" />
          ) : (
            <Button
              key={kind}
              size="sm"
              onClick={() => onChoose(kind)}
              className="flex-1"
            >
              {label}
            </Button>
          )
        )}
      </div>

      <div className="flex flex-col gap-2">
        {sorted.map((m) => {
          const fav = favorites.includes(m.id);
          const replacement = typeof pendingReplacement?.choice === 'object' && pendingReplacement.choice.id === m.id
            ? pendingReplacement
            : null;
          const land = m.layouts.filter((l) => l.terrain !== 'Water').length;
          return (
            <div key={m.id} className="border border-white/20 rounded-md overflow-hidden">
              <div className="bg-sky-pale p-1">
                <MapThumbnail layouts={m.layouts} />
              </div>
              <div className="px-2 py-1.5">
                <div className="flex items-center gap-1">
                  <span className="text-md font-semibold text-white">{m.name}</span>
                  <Button
                    variant="unstyled"
                    onClick={() => onToggleFavorite(m.id)}
                    title={fav ? 'Remove from favorites' : 'Add to favorites'}
                    className={`ml-auto text-base leading-none ${fav ? 'text-gold' : 'text-white/60 hover:text-gold'}`}
                  >
                    ★
                  </Button>
                </div>
                <div className="text-xs text-white/60">
                  {m.author} · {land} hexes
                  {m.tags.length > 0 ? ` · ${m.tags.join(', ')}` : ''}
                </div>
                {replacement ? (
                  <div className="mt-1.5">
                    <ReplacePrompt prompt={replacement} label="Replace your draft?" />
                  </div>
                ) : (
                  <Button
                    variant="confirm"
                    size="sm"
                    onClick={() => onChoose(m)}
                    className="mt-1.5 w-full"
                  >
                    Load into editor
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {sorted.length === 0 && (
          <p className="text-xs text-white/60 text-center py-3">No favorited maps yet.</p>
        )}
      </div>
    </div>
  );
};

export default MapsPalette;
