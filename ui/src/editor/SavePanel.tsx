import React from 'react';
import { SavePanelProps } from './types';
import Button from '../components/ui/Button';

/** Renders the draft lifecycle's Save Board action and its blocking reason. */
const SavePanel: React.FC<SavePanelProps> = ({ blockedReason, onSave }) => {
  return (
    <div className="p-3 border border-ink-faint/50 rounded-lg bg-canvas-raised">
      <h3 className="text-sm font-semibold text-ink-soft mb-2">Save Board</h3>
      <div className="flex flex-col gap-2">
        <Button
          variant="unstyled"
          onClick={onSave}
          disabled={blockedReason !== null}
          className="w-full py-2 px-3 border-0 rounded-md text-[15px] font-semibold text-white bg-sky disabled:bg-ink-faint/50"
        >
          Save Board
        </Button>
        {blockedReason !== null && (
          <p className="m-0 text-[12px] text-ink-faint">{blockedReason}</p>
        )}
      </div>
    </div>
  );
};

export default SavePanel;
