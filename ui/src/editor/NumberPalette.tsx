import React from 'react';
import { NUMBER_OPTIONS } from './constants';
import { NumberPaletteProps, Tactic, Target } from './types';
import Button from '../components/ui/Button';
import { fieldClass } from '../components/ui/field';

/**
 * Number palette: click a token to set it on the selected hex, or drag it onto
 * a hex. Below it, the "Assign numbers" tactic/target controls.
 */
const NumberPalette: React.FC<NumberPaletteProps> = ({
  selectedNumber,
  numberCounts,
  tactic,
  target,
  onTacticChange,
  onTargetChange,
  onNumberClick,
  onNumberDragStart,
  onDragEnd,
  onAssign,
}) => (
  <div className="p-3 border border-white/20 rounded-lg bg-panel-warm">
    <h3 className="text-md font-semibold text-white ">
      Number
    </h3>
        <p className="w-full max-w-[1200px] text-xs text-white/60 mb-2">
          Drag to place or click hex and select a number.</p>
    <div className="flex flex-wrap gap-2">
      {NUMBER_OPTIONS.map((n) => (
        <Button
          key={n}
          variant="unstyled"
          draggable
          onDragStart={(e) => onNumberDragStart(e, n)}
          onDragEnd={onDragEnd}
          onClick={() => onNumberClick(n)}
          title={`Drag onto a hex to set ${n}`}
          className={`w-9 h-9 rounded-full border text-md font-semibold cursor-grab active:cursor-grabbing ${
            selectedNumber === n ? 'border-sky ring-1 ring-sky bg-panel-warm text-white' : 'border-white/25 bg-panel-warm/80 text-white'
          }`}
        >
          <span className="flex flex-col items-center leading-none">
            {n}
            <span className="text-2xs text-white/60">{numberCounts[n]}</span>
          </span>
        </Button>
      ))}
    </div>
    <div className="flex gap-2 mt-3">
      <div className="flex-1">
        <label className="block text-xs font-semibold text-white mb-1">Tactic</label>
        <select
          value={tactic}
          onChange={(e) => onTacticChange(e.target.value as Tactic)}
          className={`w-full cursor-pointer ${fieldClass({ surface: 'night', size: 'sm' })}`}
        >
          <option value="equal">Equal (standard ratio)</option>
          <option value="random">Random</option>
          <option value="current" disabled={target === 'all'}>
            Current (shuffle existing)
          </option>
        </select>
      </div>
      <div className="flex-1">
        <label className="block text-xs font-semibold text-white mb-1">Target</label>
        <select
          value={target}
          onChange={(e) => onTargetChange(e.target.value as Target)}
          className={`w-full cursor-pointer ${fieldClass({ surface: 'night', size: 'sm' })}`}
        >
          <option value="all" disabled={tactic === 'current'}>
            All
          </option>
          <option value="only empty">Only empty</option>
          <option value="only filled">Only filled</option>
        </select>
      </div>
    </div>
    <Button
      variant="outline"
      onClick={onAssign}
      className="w-full mt-2"
    >
      Assign numbers
    </Button>
  </div>
);

export default NumberPalette;
