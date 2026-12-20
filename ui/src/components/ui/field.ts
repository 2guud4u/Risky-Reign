/** Which surface a field sits on: the in-game cream card, pre-game paper,
 * or the Customize Game night backdrop (dark fields, white text). */
export type FieldSurface = 'card' | 'paper' | 'night';

const surfaceClass: Record<FieldSurface, string> = {
  card: 'border-ink-faint/40 bg-canvas-raised',
  paper: 'border-paper-line/60 bg-canvas/90',
  night: 'border-white/25 bg-panel-warm/80 text-white placeholder:text-white/60 focus:border-gold',
};

/** Field sizes. Both render 16px text on phones — anything smaller makes iOS
 *  zoom the page on focus; `sm` tightens to the dense scale from md up. */
const sizeClass = {
  md: 'px-3 py-2 text-base',
  sm: 'px-2 py-1.5 text-base md:text-sm',
};

/**
 * Classes for every text input and select, so fields look the same on every
 * screen. Width is the caller's (`w-full`, `flex-1`, `w-32`…).
 */
export const fieldClass = ({
  surface = 'card',
  size = 'md',
}: { surface?: FieldSurface; size?: keyof typeof sizeClass } = {}) =>
  // `focus:border-gold-deep` is 3.12:1 on canvas-raised (the 3:1 non-text
  // focus-indicator bar); plain `gold` is only 2.28:1. Placeholder uses
  // `ink-muted` (≥4.5:1) — `ink-faint` is borders/ghost strokes only.
  `rounded-md border text-ink placeholder:text-ink-muted focus:border-gold-deep focus:outline-none disabled:opacity-60 ${surfaceClass[surface]} ${sizeClass[size]}`;

/** The label above a field. */
export const labelClass = 'block text-sm font-semibold mb-1.5';
