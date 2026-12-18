import React from 'react';
import { SavePanelProps } from './types';
import Button from '../components/ui/Button';

/** Renders the draft lifecycle's Save Board action and its blocking reason. */
const SavePanel: React.FC<SavePanelProps> = ({ blockedReason, onSave }) => {
  return (
    <div className="p-3 border border-white/20 rounded-lg bg-panel-warm">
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
