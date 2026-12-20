# Should the board camera move back after an action?

**Recommendation:** Don’t combine a jump with a pan. For a temporary battle close-up, restore the saved view in one cut. For ordinary selections, avoid moving the board when the relevant pieces and controls are already readable. If the player manually reframes the board, keep their view. These are design choices, not proven treatments for nausea.

## Before the camera change

The observations below describe the former jump-and-pan implementation. See [Battle focus](../docs/adr/0003-battles-on-board.md) for the current decision.

- [Battle, cannon and wall-gate focus](../ui/src/containers/BoardView.tsx#L171) takes over every player’s camera. [Closing a selection](../ui/src/containers/BoardView.tsx#L264) can also restore a saved view. A [committed sail](../ui/src/containers/BoardView.tsx#L247) already keeps the new frame.
- [Unlock](../ui/src/hooks/useBoardViewport.ts#L304) and [selection restore](../ui/src/hooks/useBoardViewport.ts#L345) set the saved zoom and **start** the pan halfway back. They still **finish** at the original center. For a nonzero displacement, the first rendered frame is already at least halfway back, then the board keeps moving. With the [cubic ease-out](../ui/src/hooks/useBoardViewport.ts#L229), at half of the [350 ms duration](../ui/src/constants/viewport.ts#L38) the center has covered 93.75% of the original distance: `0.5 + 0.5 × (1 − 0.5³)`. That’s a calculation, not a frame capture or comfort measurement.
- Reduced motion cuts directly on lock and both returns. [Selection focus and whole-board fit](../ui/src/hooks/useBoardViewport.ts#L330) still animate, including the [robber’s board fit](../ui/src/containers/BoardView.tsx#L270). [Manual pan and pinch](../ui/src/hooks/useBoardViewport.ts#L414) can interrupt an unlocked animation but don’t discard the pre-selection view. A later dismissal can undo the player’s framing.

## What the evidence supports

| Source | Relevant behavior or finding |
| --- | --- |
| [Xbox Accessibility Guideline 117](https://learn.microsoft.com/en-us/xbox/accessibility/xbox-accessibility-guidelines/117) | Calls out automatic centering and recommends letting players disable automatic camera movement. An instant cut still changes the view; it isn’t the same as opting out. |
| [Civilization VII 1.4.0](https://civilization.2k.com/civ-vii/game-update-notes/2026-may-19-patch-1-4-0) and [Wesnoth 1.18](https://github.com/wesnoth/wesnoth/blob/1.18.0/data/advanced_preferences.cfg#L66-L72) | Auto Pan to Combat and Follow unit actions are on by default but optional. |
| [Freeciv settings](https://github.com/freeciv/freeciv/blob/f1cc77375939a1b0c4ecb0f13fdf9d143f1801d0/client/options.c#L2283-L2301) and [combat handling](https://github.com/freeciv/freeciv/blob/f1cc77375939a1b0c4ecb0f13fdf9d143f1801d0/client/packhand.c#L576-L598) | Combat centering defaults off. Even when enabled, it skips recentering when both units are in view. The settings warn that players can miss combat. |
| [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion), [WebKit](https://webkit.org/blog/7551/responsive-design-for-motion/) and [WCAG 2.2 SC 2.3.3, Level AAA](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) | Both scaling and large pans can trigger discomfort. Direct manipulation lets players choose their pace. WCAG addresses disabling nonessential interaction-triggered animation, not which location to show after another player’s move. |
| [Bederson & Boltman](https://cs.umd.edu/hcil/jazz/learn/papers/CS-TR-3964.pdf) and [Shanmugasundaram & Irani](https://hci.cs.umanitoba.ca/assets/publication_files/2008-AVI-Shanmugasundaram-AnimatedTransitions.pdf) | Animated navigation helped spatial recall or task speed in controlled 2D tasks. Neither measured nausea from forced round trips. A cut can cost orientation; keep a visible cue at the action when possible. |

These precedents address **whether to follow** events, not **where to land afterward**. No reviewed source established a safe timing, a preferred halfway return, or that zoom alone caused the reported nausea. [Cinemachine](https://docs.unity3d.com/Packages/com.unity.cinemachine@3.1/manual/concept-camera-control-transitions.html) describes cuts and blends; it doesn’t prescribe a return.

## Options considered and validation plan

1. **Separate destination from motion.** A single cut to the saved center and zoom preserves [ADR 0003](../docs/adr/0003-battles-on-board.md). To test a true halfway return instead, cut once to the midpoint at the saved zoom and stop. That changes the battle destination, can drift over repeated actions, and needs Reset to remain available when off-center.
2. **Give players control.** Honor reduced motion on every automatic path. Separately offer spectators a way to turn off following, with a “View battle” action so they can find the fight. Optional spectator focus changes ADR 0003’s all-player lock. Keep required decisions reachable for participants.
3. **Validate comfort and orientation separately.** On phone and desktop, compare one cut against holding the current view with an explicit return. Include nearby and distant events, repeated actions, a manual pan before dismissal, and watching another player. Check whether players can find the outcome and resume their next move. Ask about discomfort separately and stop at the first symptom; don’t require replaying a known trigger.
