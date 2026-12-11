# One entrance per action bubble

- Severity: MEDIUM
- Status: DONE (implemented against eb07e61)
- Files: ui/src/index.css, ui/src/components/board/ActionBubbles.tsx

## Problem
pill-reveal and pill-check re-ran mount keyframes on every target switch inside the bubble.

## Change
Removed .pill-reveal/.pill-check and keyframes; chip stack keeps .bubble-pop (180ms, reduced: 1ms).

## Feel-check
Rapidly switch build targets: the pill content does not re-animate.
