import React, { useState } from 'react';
import { EditorTopBarProps } from './types';
import Button from '../components/ui/Button';

/**
 * The Board tab's top bar inside Customize Game: the random-map regen and a
 * live summary of the draft (hex count, layout validity, missing numbers).
 * Map-picking (Standard/Expansion generators + the catalog) lives in the
 * Maps palette tab.
 */
const EditorTopBar: React.FC<EditorTopBarProps> = ({
  onRefreshMap,
  hexCount,
  validation,
  missingNumbers,
}) => {
  // Refresh Map replaces the room's board and loses the current draft — a
  // one-tap wipe with a hover-only warning is invisible on touch, so confirm
  // inline before regenerating.
  const [confirming, setConfirming] = useState(false);
  return (
  <div className="w-full max-w-[1200px] flex items-center gap-3 flex-wrap">
    <Button
      size="sm"
      onClick={() => (confirming ? (onRefreshMap(), setConfirming(false)) : setConfirming(true))}
      className="bg-panel-warm text-white border-white/25 hover:bg-panel-warm/80"
      title="Replace the room's board with a fresh random map (loses the current draft)"
    >
      {confirming ? 'Sure? Draft will be lost' : 'Refresh Map'}
    </Button>
    {confirming && (
      <Button size="sm" variant="ghost" className="text-white/70 hover:bg-white/10" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    )}
    <span className="text-md text-white/70">
      {hexCount} hexes · {validation.allowed ? 'valid' : `invalid: ${validation.reason}`}
      {missingNumbers > 0 ? ` · ${missingNumbers} missing number${missingNumbers > 1 ? 's' : ''}` : ''}
    </span>
  </div>
  );
};

export default EditorTopBar;
