# Shorten resource flights; reduced-motion skip

- Severity: HIGH
- Status: DONE (implemented against eb07e61)
- Files: ui/src/constants/timing.ts, ui/src/components/FlyIcon.tsx

## Problem
GAIN/SPEND_DURATION 5000ms with 1100ms stagger; FlyIconView had no reduced-motion branch.

## Change
Duration 600ms, stagger 70ms (gain and spend). FlyIconView calls onDone immediately when useReducedMotion() is true.

## Feel-check
Gain 3 resources: all land within ~0.8s; next action never overlaps. Toggle prefers-reduced-motion: no icons travel, tray count still updates.
