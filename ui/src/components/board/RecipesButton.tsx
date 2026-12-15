import React, { useState } from 'react';
import MapIconButton from '../ui/MapIconButton';
import { Info } from 'lucide-react';
import InfoModal from './InfoModal';

/**
 * ⓘ button on the map (under the 🔄 trade button). Opens the Info modal: a
 * searchable rulebook for pieces, turns and battles, costs and trade, and
 * every way to earn victory points.
 */
const RecipesButton: React.FC = () => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <MapIconButton
        icon={<Info size={22} />}
        onClick={() => setOpen(true)}
        onMouseDown={(e) => e.stopPropagation()}
        title="Info"
        aria-label="Show game info"
        className="top-16 left-[max(0.5rem,env(safe-area-inset-left))]"
      />
      <InfoModal open={open} onClose={() => setOpen(false)} />
    </>
  );
};

export default RecipesButton;
