# Reduced-motion coverage

- Severity: MEDIUM
- Status: DONE (implemented against eb07e61)
- Files: ui/src/index.css, ui/src/components/ui/Modal.tsx

## Problem
.blink-circle, .trade-halo, .pointer-finger(-side) and Modal scale/translate ignored prefers-reduced-motion.

## Change
CSS media block sets animation:none on those; .slide-in-left falls back to fade-in; Modal card uses opacity-only keyframes when useReducedMotion().

## Feel-check
Rendering panel > emulate reduced motion: open a modal (fade only), select a vertex (static).
