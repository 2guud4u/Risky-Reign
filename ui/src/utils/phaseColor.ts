/** Tailwind class helpers for the phase colors, keyed to the current phase. */

/** Dot/badge background color for a phase (timeline chips, turn-bar dot). */
export const phaseColor = (phase: string): string => {
  switch (phase) {
    case 'SetUp':
      return 'bg-phase-setup';
    case 'Dice':
      return 'bg-phase-dice';
    case 'Build':
      return 'bg-phase-build';
    case 'Action':
      return 'bg-phase-action';
    default:
      return 'bg-ink-soft';
  }
};