---
name: Risky Reign
description: Tactile game pieces and warm materials around a painted strategy board.
colors:
  gold: '#d4a017'
  gold-soft: '#e8c547'
  gold-deep: '#b8860b'
  gold-pale: '#fdf2d0'
  sky: '#4a7ea8'
  sky-pale: '#e3f0f8'
  clay: '#c06b4a'
  clay-deep: '#a04a2a'
  phase-build: '#3f9924'
  phase-dice: '#c2921a'
  canvas: '#faf6ef'
  canvas-raised: '#fdfaf4'
  canvas-sunken: '#f2ead8'
  ink: '#2d2520'
  ink-soft: '#5c5248'
  ink-faint: '#9b9183'
  paper-ink: '#3a2c1a'
  paper-edge: '#9e772d'
  panel-warm: '#221c16'
  night: '#05070f'
  white: '#ffffff'
typography:
  body:
    fontFamily: 'ui-rounded, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '1rem'
    lineHeight: 1.5
  control:
    fontSize: '0.875rem'
    fontWeight: 600
  label:
    fontSize: '0.75rem'
rounded:
  md: '12px'
  lg: '16px'
  xl: '24px'
  full: '9999px'
spacing:
  gap: '6px'
  field-inline: '12px'
  modal-inset: '20px'
components:
  button-primary:
    backgroundColor: '{colors.gold}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '8px 14px'
  button-secondary:
    backgroundColor: '{colors.canvas-raised}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '8px 14px'
  field:
    backgroundColor: '{colors.canvas-raised}'
    textColor: '{colors.ink}'
    rounded: '{rounded.md}'
    padding: '8px 12px'
    typography: '{typography.body}'
  chip:
    backgroundColor: '{colors.canvas-raised}'
    textColor: '{colors.ink}'
    rounded: '{rounded.full}'
    padding: '4px 10px 4px 6px'
    typography: '{typography.control}'
  map-control:
    backgroundColor: '{colors.canvas-raised}'
    textColor: '{colors.ink-soft}'
    rounded: '{rounded.full}'
    size: '48px'
---

# Design System: Risky Reign

## Overview

**Creative North Star: "The Painted War Table"**

The board is a hand-painted map; the interface is the set of pieces and tools laid on top of it. Controls feel like tactile game tokens: visibly shaped, quick to press, and easy to identify without instructions. Keep the warmth and playfulness even where the rules are complex.

Materials distinguish contexts. Before the game, parchment and a starry backdrop frame the room. During play, painted terrain leads; wood holds the hand, pale weathered surfaces hold dialogs, and the gold-rimmed turn bar stays legible over the map.

**Key Characteristics:**
- Painted terrain and pieces lead the composition.
- Cream, warm ink, and restrained state accents keep controls readable.
- Round map controls feel tactile without making every surface a pill.

## Colors

- **Primary:** Gold marks primary actions and turn emphasis. Soft, deep, and pale variants handle hover, press, and quieter emphasis.
- **Secondary:** Sky marks focus, open controls, and informational selection. Clay is the warning accent; use deep clay for error text on paper.
- **Status:** The phase bar distinguishes Setup (sky), Dice (dice gold), Build (phase green), and Action (clay). Player colors belong to ownership, not generic UI state.
- **Neutral:** Raised cream is the control face, sunken cream is the recessed or muted state, and warm ink carries text. Paper ink and the printed edge belong to parchment. The turn bar uses warm near-black; the night backdrop is a separate surface.

`ui/src/theme.js` is the implementation source; Tailwind consumes its palette and SVG code uses the flat `C` lookup.

## Typography

Use the rounded system stack from `ui/tailwind.config.js`; there is no separate display font. Headings use weight and size for hierarchy. Controls use compact semibold or bold labels; costs and statuses use the smaller label scale. Keep field text at 16px on phones to avoid iOS focus zoom; compact fields may step down at the medium breakpoint.

## Layout

- **In play:** The board occupies the viewport. Keep the notice rail top-center, map tools to the left, contextual actions to the right, and the hand tray along the bottom. The tray can collapse to a pull tab on phones.
- **Before play:** Center the parchment scroll around the primary task. Use the framed paper treatment for supporting room information.
- **At device edges:** Respect safe-area insets. The map owns pan and zoom; controls remain outside the transformed board layer.

## Elevation & Depth

Use soft, warm shadows to separate controls from art. `shadow-card` is the light resting shadow for buttons and chips; `shadow-pop` gives floating map tools and turn chrome stronger separation. Material surfaces contribute their own depth: parchment has a printed inner frame, and in-game dialogs use the pale moss-stained driftwood treatment.

## Shapes

Map tools are discs (48px); action bubbles use a larger 56px disc and expand into right-anchored pills. Chips use full rounding. Fields and standard buttons use the 12px radius; larger soft containers can use 16px or 24px. Preserve the framed shape of parchment rather than rounding it into a generic card.

## Components

- **Button:** Use the shared primitive. Gold primary, cream secondary, clay danger, and ghost or outline for lower emphasis. The shared keyboard outline is sky; fields use a gold focus border.
- **Field:** Match the containing material: raised cream on cards, translucent canvas with a paper-toned border on parchment. Keep the label above the field.
- **Chip:** Compact pill with optional leading icon and trailing count. Use the sky tint for emphasis and a sunken face for muted rows. Do not make wide choice chips grow into their neighbors.
- **Map control:** Cream disc with a clear SVG icon. A sky tint and ring mark the active state; a green face marks a live trade action. Discs lift on hover and compress on press; suppress that scaling for reduced motion.
- **Action bubble:** Keep the confirmation target where the player first pressed. Show cost in the expanded pill; pair a blocked action with a lock and a reason. Blocked options in an open picker show the reason alongside the label.
- **Dialog:** Use the shared modal with its dim backdrop, weathered pale surface, and clear header. Show a close control only when the dialog is dismissible.

## Do's and Don'ts

- Do keep the painted board legible beneath floating controls.
- Do use shared tokens and primitives on desktop and phone.
- Do pair state color with a label, icon, or other readable cue.
- Don't use emoji for interface chrome; keep painted assets and game-specific imagery for game content.
- Don't use parchment, woodgrain, or gold borders indiscriminately. Each has an established role.
