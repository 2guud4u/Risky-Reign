# Shorter coach card entrance

- Severity: LOW
- Status: DONE (implemented against eb07e61)
- Files: ui/src/index.css

## Problem
slide-in-left was 350ms ease-out over 24px.

## Change
200ms cubic-bezier(0.22,1,0.36,1) over 12px; fade-only under reduced motion.

## Feel-check
Start the tutorial: card arrives without delaying reading.
