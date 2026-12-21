# Animation plans

Plans 001–007 were implemented against `eb07e61`; verified with tsc, eslint --max-warnings 0, vitest (77 pass), vite build.
Plan 008 was implemented against `55950bb`; verified with UI typecheck, scoped ESLint, 25 gesture/selector tests, and live Chromium drags (desktop and emulated touch). No physical-phone check.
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
| 008 | [Outline the active drag destination](008-active-drop-target.md) | MEDIUM | DONE |
| 009 | [Wall fortification gets the springy build pop](009-wall-fortify-pop.md) | MEDIUM | DONE |
| 010 | [Road build animation should be the road sprite](010-road-sprite-build-animation.md) | MEDIUM | DONE |

Independent; no ordering constraints.
