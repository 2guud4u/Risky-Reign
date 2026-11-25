# How to Run RiskyReign Project

## Problem Summary
The project had multiple issues:
1. Package.json configuration problems
2. Workspace dependency issues
3. Missing build configurations

## Solution Steps

### Step 1: Clean Installation
```bash
# Remove existing node_modules and lock files
rm -rf node_modules/ package-lock.json
rm -rf backend/node_modules/ backend/package-lock.json
rm -rf frontend/node_modules/ frontend/package-lock.json
rm -rf common/node_modules/ common/package-lock.json
```

### Step 2: Install Dependencies
```bash
# Install with yarn (recommended)
yarn install
```

### Step 3: Build Common Package First
```bash
# Build the common package
cd common
yarn build
cd ..
```

### Step 4: Run Backend and Frontend Separately (Alternative to dev command)
```bash
# Terminal 1: Run backend
cd backend
yarn dev

# Terminal 2: Run frontend  
cd frontend
yarn start
```

## Alternative: If you want to use the dev command
If you want to use the original dev command, make sure the common package builds properly first:

1. Build common package: `cd common && yarn build`
2. Then run: `yarn dev` from root

## Key Issues Fixed
1. **Path references**: Changed from `./.dist/` to `./dist/` in common/package.json
2. **Workspace names**: Added proper names to workspace packages
3. **Missing dependencies**: Added `concurrently` as dev dependency
4. **TypeScript configurations**: Fixed module resolution issues

## Troubleshooting
If you still have issues:
1. Make sure you're using Node.js version 18+
2. Verify all workspace packages have proper names
3. Check that `common` package builds successfully before other packages

The project should now be able to run properly with these changes.

## In-game controls

- Scroll over the board or double-click to zoom in, up to 6× the fitted view. Scroll down to zoom out to 0.5×. Drag empty board space to pan; **Reset view** or Shift+double-click restores the fitted view.
- Click a vertex or edge to focus it at 4× zoom (or keep your current zoom if already closer). Tune `SELECT_FOCUS_ZOOM` in `ui/src/constants.ts`; `MAX_ZOOM` controls the manual zoom limit.
- Clicking an action bubble expands it to show what it does and what it costs — then a second click on it confirms. Choice bubbles (heal, attack, move, ship settle) expand into option chips instead; picking a chip commits that option. Grey actions expand to explain why they're blocked. A second click on an expanded menu or greyed bubble just collapses it. **Close** or Escape clears the selection.
- Individual soldier SVGs render only at 4× zoom or higher; below that the board shows soldier count badges. Tune `DETAIL_ZOOM_IN` in `ui/src/constants.ts`.
- Drag your own movable soldiers from either the count badge or the individual sprite. Dragging a soldier that can’t move pans the board instead. Two fingers pinch to zoom unless a piece drag is already in progress.
- An enemy Wall is marked **Wall gate** during drag and listed as **Attempt Wall gate** in the Move choices. The soldier stays on its side until the gate roll matches.
- Select a ship to command its crew. **Sail** highlights destinations and their step costs: click a ring to sail there, or **Cancel sailing** to leave the ship in place.
- On a 7, resolve any required discards before moving the robber. The last roll stays in the corner pill while the discard prompt is in front.
- The dice panel and Combat replay show the actual opponents and outcomes of the resolved round, including after rejoining. Reduced motion skips the replay without hiding the dice or outcome.
- Open the hand tray for development cards. Click **Buy card** once to see the price or the reason it is unavailable, then again to buy or dismiss the reason.

## Customize Game

- Board edits and Marketplace maps stay local until **Save Board**. Rules-only room updates preserve your draft; a change to the applied board replaces it. Save Board preserves the draft’s Docks, even when there are none.
- Game presets save the applied room board and rules. Loading one updates the room without a separate Save Board click.

## Editing piece tint masks

Player-colored pieces are drawn from an art PNG plus a mask PNG (white = takes the player color). To repaint the settlement roof mask with a pen tablet:

```bash
npm run mask-painter   # http://localhost:5199
```

- **Roof mask** layer (`1`): paint where the player color goes. **Silhouette** layer (`2`): keep/remove pixels of the paper background (pre-filled automatically).
- Pen pressure sets brush size; the pen's eraser end (or `E`) erases. `[`/`]` size, Hardness slider softens the edge, `Tab` previews the tinted result in the swatch color, Space+drag pans, wheel zooms, `⌘Z`/`⇧⌘Z` undo/redo.
- `⌘S` saves the re-editable layers to `art-src/settlement.{mask,silhouette}.png` and rebuilds `ui/public/art/settlement.png` + `settlement_mask.png` from the untouched source `art-src/settlement.jpg` (cropped, long side 512).
- Add another piece by giving it a source in `art-src/` and an entry in `tools/mask-painter/pieces.ts`.
- Walls use the three views in `art-src/wall.png` (horizontal source + its two ±60° affine views). Their masks tint only the gate-canopy tiles; the stone keeps its drawn color. If a wall crop's content moves or resizes, update its `w`/`h` and the footing `anchorX`/`anchorY` in `ui/src/utils/tintedArt.ts`, and keep the post-to-post span in sync with `WALL_REFERENCE_LENGTH_PX`.
