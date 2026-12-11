import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Settings } from 'lucide-react';
import { mapDiscClass } from './MapIconButton';

interface GearMenuProps {
  /** Accessible name of the ⚙️ trigger ("Menu", "Lobby menu"). */
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Quiet header line above the rows (e.g. the room code). */
  title?: React.ReactNode;
  /** The rows: `<Button variant="menu">` (or `danger` for the exit row). */
  children: React.ReactNode;
}

/**
 * The ⚙️ disc and its popover menu, shared by the waiting room and the game
 * so both corners look and dismiss the same way. The popover opens beside the
 * disc (bottom-aligned), so it never runs off the bottom edge or covers the
 * controls stacked above it. Escape or a press anywhere outside closes it.
 */
const GearMenu: React.FC<GearMenuProps> = ({ label, open, onOpenChange, title, children }) => {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) onOpenChange(false);
    };
    // Capture + stopImmediatePropagation: the board's own Escape handler
    // (clear selection) must not also fire for the press that closes this.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onOpenChange(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, [open, onOpenChange]);

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => onOpenChange(!open)}
        className={mapDiscClass({ active: open })}
        title={label}
        aria-label={label}
        aria-expanded={open}
      >
        <Settings size={20} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="absolute bottom-0 left-full ml-2 w-52 flex flex-col gap-0.5 rounded-lg border border-ink-faint/40 bg-canvas-raised shadow-pop p-1.5 text-ink origin-bottom-left"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, x: -4 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, x: -4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
          >
            {title && <div className="px-2.5 pt-1 pb-1.5 text-xs font-semibold text-ink-faint">{title}</div>}
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default GearMenu;
