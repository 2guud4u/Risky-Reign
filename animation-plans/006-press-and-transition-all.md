# Explicit transitions, gated hover, gentler press

- Severity: MEDIUM
- Status: DONE (implemented against eb07e61)
- Files: ui/src/components/ui/Button.tsx, Stepper.tsx, board/ActionBubbles.tsx

## Problem
transition-all on shared controls; Stepper active:scale-90; board bubble/close hover:scale-110 on touch.

## Change
Explicit transition-[...] property lists; Stepper active:scale-95 with duration-fast; hover scale wrapped in [@media(hover:hover)].

## Feel-check
On a touch device tapping a bubble leaves no stuck enlarged state.
