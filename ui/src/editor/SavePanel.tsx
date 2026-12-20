import React from 'react';
import { SavePanelProps } from './types';
import { PALETTE_PANEL_CLASS } from './constants';
import Button from '../components/ui/Button';

/** Renders the draft lifecycle's Save Board action and its blocking reason. */
const SavePanel: React.FC<SavePanelProps> = ({ blockedReason, onSave }) => {
  return (
    <div className={PALETTE_PANEL_CLASS}>
      <div className="flex flex-col gap-2">
        <Button variant="confirm" onClick={onSave} disabled={blockedReason !== null} className="w-full">
          Save Board
        </Button>
        {blockedReason !== null && (
          <p className="m-0 text-xs text-white/60">{blockedReason}</p>
        )}
      </div>
    </div>
  );
};

export default SavePanel;
