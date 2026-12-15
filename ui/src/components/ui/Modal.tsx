import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import Button from './Button';

interface ModalProps {
  /** Controls visibility; renders nothing when false. */
  open: boolean;
  /** When present the modal is dismissible: backdrop click, Escape and the
   *  header X all call it. Omit for mandatory prompts — no X is rendered. */
  onClose?: () => void;
  /** Modal title; renders the header row when present. */
  title?: React.ReactNode;
  /** Accessible label — defaults to title text when it's a string. */
  'aria-label'?: string;
  /** Max-width class (default max-w-md). */
  width?: string;
  /** Footer buttons — rendered in a bottom row. */
  footer?: React.ReactNode;
  /** Render into <body>. For modals opened from inside the game shell — a
   *  fixed, stacking-context layer — which otherwise can't rise above
   *  body-level overlays like the dice tray, whatever their z-index. Prompts
   *  stay in place: their layer wrapper (inert, z-order) must contain them. */
  portal?: boolean;
  /** Below the `sm` breakpoint the card fills the screen edge to edge instead
   *  of floating with a gutter — for long reference content on phones. */
  fullScreenOnMobile?: boolean;
  children: React.ReactNode;
}

/** Card classes for `fullScreenOnMobile`: fills the viewport below `sm`, with
 * padding that clears the notch and home indicator. */
const FULL_SCREEN_CARD =
  'max-sm:h-full max-sm:max-h-none max-sm:rounded-none max-sm:pt-[max(0.75rem,env(safe-area-inset-top))] max-sm:pr-[max(0.75rem,env(safe-area-inset-right))] max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:pl-[max(0.75rem,env(safe-area-inset-left))]';

/** Shared modal surface: backdrop, spring open/close, Escape + backdrop
 * dismiss (when `onClose` is supplied), consistent rounded/shadowed card.
 * All dialog screens render through this — never raw fixed-position divs. */
const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  'aria-label': ariaLabel,
  width = 'max-w-md',
  footer,
  portal = false,
  fullScreenOnMobile = false,
  children,
}) => {
  const reduceMotion = useReducedMotion();
  // Reduced motion keeps the fade and drops the scale/slide.
  const cardFrom = reduceMotion ? { opacity: 0 } : { scale: 0.92, opacity: 0, y: 12 };
  const cardTo = reduceMotion ? { opacity: 1 } : { scale: 1, opacity: 1, y: 0 };
  const cardExit = reduceMotion ? { opacity: 0 } : { scale: 0.95, opacity: 0, y: 8 };

  // Escape dismisses (same affordance as the backdrop click + header X).
  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const modal = (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
          className={`fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/40 ${fullScreenOnMobile ? 'max-sm:p-0' : ''}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onMouseDown={(e) => {
            if (onClose && e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            className={`w-full ${width} stone-card rounded-xl p-5 flex flex-col gap-3 max-h-[90vh] ${fullScreenOnMobile ? FULL_SCREEN_CARD : ''}`}
            initial={cardFrom}
            animate={cardTo}
            exit={cardExit}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
          >
            {title && (
              <div className="flex items-center justify-between gap-3 shrink-0">
                <h2 className="m-0 text-lg font-bold text-ink">{title}</h2>
                {onClose && (
                  <Button
                    variant="unstyled"
                    className="p-1.5 rounded-md text-ink-soft hover:bg-canvas-sunken hover:text-ink transition-colors"
                    onClick={onClose}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </Button>
                )}
              </div>
            )}
            <div className="min-h-0 overflow-y-auto flex-1">{children}</div>
            {footer && <div className="shrink-0">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
  return portal ? createPortal(modal, document.body) : modal;
};

export default Modal;
