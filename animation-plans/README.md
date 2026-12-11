# Animation plans

Stamped at eb07e61. All DONE; verified with tsc, eslint --max-warnings 0, vitest (77 pass), vite build.
Test note: BuildAnimationLayer.test.tsx sets MotionGlobalConfig.skipAnimations because happy-dom rejects WAAPI cancel for the new opacity keyframes.

| # | Title | Severity | Status |
|---|---|---|---|
| 001 | Shorten resource flights | HIGH | DONE |
| 002 | Reduced-motion coverage | MEDIUM | DONE |
| 003 | Remove continuous paint loops | MEDIUM | DONE |
| 004 | One entrance per action bubble | MEDIUM | DONE |
| 005 | Build pop never starts at scale 0 | MEDIUM | DONE |
| 006 | Explicit transitions, gated hover | MEDIUM | DONE |
| 007 | Shorter coach card entrance | LOW | DONE |

Independent; no ordering constraints.
