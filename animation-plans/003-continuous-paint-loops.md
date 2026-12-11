# Remove continuous paint loops

- Severity: MEDIUM
- Status: DONE (implemented against eb07e61)
- Files: ui/src/index.css, ui/src/containers/TurnOverlay.tsx

## Problem
stroke-dashoffset road dashes, box-shadow attention-ring pulse and conic-gradient angle spin on the turn bar repaint every frame.

## Change
Road dashes static (dasharray kept); .attention-ring static ring; .turn-glow static conic gradient; dead keyframes and @property removed.

## Feel-check
Select a road / reach your turn: cue is visible, DevTools Performance shows no per-frame paint from these.
