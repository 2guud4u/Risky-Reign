# Build pop never starts at scale 0

- Severity: MEDIUM
- Status: DONE (implemented against eb07e61)
- Files: ui/src/components/board/BuildAnimationLayer.tsx

## Problem
Settlement/city started at scaleX/Y 0, flattening the sprite.

## Change
POP_FROM scale 0.85 opacity 0; POP_TO scale [0.85,1.1,0.97,1] / [0.85,0.94,1.02,1], opacity [0,1,1,1]; bottom-centre origin kept.

## Feel-check
Build a settlement and city at 10% speed: sprite grows from the ground, no flat line.
