import React from 'react';
import { SavePanelProps } from './types';
import Button from '../components/ui/Button';

/** Renders the draft lifecycle's Save Board action and its blocking reason. */
const SavePanel: React.FC<SavePanelProps> = ({ blockedReason, onSave }) => {
  return (
    <div className="p-3 border border-ink-faint/50 rounded-lg bg-canvas-raised">
      <h3 className="text-md font-semibold text-ink-soft mb-2">Save Board</h3>
      <div className="flex flex-col gap-2">
        <Button variant="confirm" onClick={onSave} disabled={blockedReason !== null} className="w-full">
          Save Board
        </Button>
        {blockedReason !== null && (
          <p className="m-0 text-xs text-ink-faint">{blockedReason}</p>
        )}
      </div>
    </div>
  );
};

export default SavePanel;
