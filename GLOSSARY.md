# Glossary

## UI surfaces

| Term | Meaning |
|------|---------|
| Corner pill | The bottom-left control unit: floating last-roll dice over a white-circle settings (⚙️) button — the same round-button look as the left-edge map controls. |
| Notice rail | The top-center column: turn status bar (phase, undo, end turn), your-turn toast, trade pop-ups, and waiting/action notices, stacked so they can't overlap. |
| Turn timeline | The dropdown under the phase button: current + next 25 turns as colored nodes; ~5 visible, rest scroll horizontally. |
| Action bubbles | The contextual buttons docked as a vertical column on the right edge when a vertex/edge/robber is selected on the board. |
| Combat replay | A replay of the actual matchups and outcomes from a resolved battle round or ranged Cannon shot, shown from the troops’ pre-impact poses. With reduced motion, the dice and results remain visible without the replay. |
| Battle focus | A temporary camera lock on a battle, cannon shot or wall gate (ADR 0003). Participants focus automatically. Others can watch one encounter or enable Follow battles. The board cuts directly to the encounter and back to the saved view. |
| Battle bar | The bottom strip shows whose roll it is and lets the attacker fight on or stop between rounds. When the fight ends, it names the winner briefly, then closes automatically. |
| Players panel | The scrollable column of player chips opened by the 👤 button on the map's left edge. |
| Player chip | One compact row per player: color dot, name, bonus glyphs (🛤️⚔️👑⛵), ⭐VP, 🃏cards. |
| Hand tray | The wood-grain bar along the bottom edge: resource cards fanned left, dev cards right with a Buy tile; collapses to a pull tab on phones. |
| Info modal | The searchable rulebook dialog from the ⓘ button on the map's left edge: a search field over four tabs (Pieces, Turn & Battle, Economy, Scoring). Full-screen on phones. Every tab and every search result shows only what the room's piece flags enable. |
| Pieces tab | The Info modal's first tab: one entry per piece (Soldier, Robber, Cannon, Wall, Ship) with cost chips, a bold one-line rule and ability bullets. |
| Players-online badge | The top-right pill on the Lobby page: live total of connected clients (in rooms or not), pushed by the server on every connect/disconnect (`onlineCount` event). Hidden while disconnected. |

## Design language

| Term | Meaning |
|------|---------|
| Warm & playful | The design direction (ADR 0001): soft palette, rounded shapes, playful type. |
| Tokens | Tailwind theme values (color, type scale, radius, spacing) all styling derives from — the single source of visual truth. |
| Primitives | Shared components built on tokens (Button, Modal, Chip) — screens compose these rather than raw classes. |
| Chrome icons | UI chrome (menu, close, players, settings) — rendered as real SVG icons, not emoji. |
| Game flavor | Emoji/art that *is* the game (resource cards, soldier/robber sprites, terrain art) — kept as-is. |

## Rooms & lobby

| Term | Meaning |
|------|---------|
| Quick Play | Server-side matchmaking: joins the fullest open lobby (waiting, default settings, no password), else creates a fresh room. |
| Open room | A room with no password set — joinable by code alone and visible to Quick Play. |
| Private room | A room whose host set a lobby password — joinable by code + password only; Quick Play skips it. |
| Resume lobby | A reopened saved game whose original seats must be claimed before play continues. Closing it returns the game to the same pause without extending its current expiry. |
| Customize Game | The pre-game configuration page entered from the waiting room. Two tabs: General Rules (points to win, turn structure, setup cities, turn timer) and Board (the map editor). The only place game rules can be changed. |
| Board draft | The working layout and Docks in the Board tab of Customize Game. Hand edits and Marketplace maps stay in this browser until Save Board publishes them to the room. |
| Game preset | A named, browser-local snapshot of the room’s applied rules and board, not the Board draft. Loading a preset applies its rules and board immediately. |
| Customization lock | A room-wide host toggle gating who may change rules and board: unlocked (default) = anyone in the room may edit; locked = host only. Independent of the lobby password, which the host alone always controls. |
| Coast vertex | A board vertex touching exactly one land hex, its other neighbors water or empty — the only place a trade port (dock) may sit. |
| Dock | One trade port on the board's coastline: a generic (3:1) or resource (2:1) harbor occupying a span of one or two adjacent coast vertices. |

## Game pieces

| Term | Meaning |
|------|---------|
| Injured soldier | A soldier that lost a fight by less than 2 and survived. It can still move and heal but cannot attack, and attacking it starts a separate combat the attacker must out-roll. Healing costs **1 card of the player's choice — Wheat or Sheep** (the resources that create a soldier), not the full creation price. A soldier that heals or is recruited cannot move that same turn. |
| Cannon | A healthy soldier upgraded on your settlement (1 wood + 1 ore); injured soldiers must heal first. In melee it pairs by its roll like any other troop; it cannot be injured — a lost roll kills it — and it loses its ties (the defender takes them, unless the attacker holds The Warmonger). |
| Stationed | A cannon emplaced to fire: it can attack (range: one intersection away, or splash) but cannot move until unstationed. Distinct from a freshly-spawned infantry soldier's garrisoned state. |
| Splash attack | A stationed cannon's area attack (costs 1 ore) at the vertex one intersection away or its own vertex: the cannon's die and every soldier's die are rolled by their owners like a battle — including the firer's own troops — the cannon itself is immune and each roll resolves independently. |
| Wall | A road upgraded (2 bricks, flipped 90°) that blocks enemy soldiers. Crossing requires the wall gate; a stationed cannon adjacent to it breaks it on a roll of 4+ (5+ while its owner holds The Great Wall) or outright with an Explosive shot. On capture a wall changes hands exactly like the road it sits on. |
| Explosive shot | A stationed cannon's paid wall attack (1 ore) offered beside the free breach roll: it breaks the wall back into a road outright — no die is rolled, The Great Wall's 5+ doesn't apply. Committed (action spent, undo cleared) the moment it fires. |
| Wall run | A chain of wall-edges owned by one player, linked end-to-end through vertices that are empty or hold that player's own buildings — an enemy settlement or city on the link vertex severs the run. Length is counted in walls. |
| The Great Wall | The held bonus for the longest wall run of at least 3 walls — one holder, kept through ties until a rival's run is strictly longer. Worth 1 victory point, and every wall the holder owns (run or not) needs a roll of 5+ to break instead of 4+. An eliminated player's walls are part of no run and don't count in the standings. |
| Capture spread | The roads (and walls) that change hands when a settlement is captured: every road whose chain, after the capture, runs only between the capturer's buildings and dead ends, whoever owned it. A road on a chain that reaches any other player's building keeps its owner. |
| Wall gate | The dice challenge for crossing an enemy wall: the crosser picks a number 1–6, the wall owner rolls; a match crosses. Either side that doesn't act within 30s has its number picked for it. A failed attempt still spends the soldier's action. The whole board waits while a gate (or a battle) is in progress. |
| Breach | A wall the cannon has broken. The shot is committed the moment it fires, the breach die lands on fire (or on the deadline, or for a silent shooter), and the resolved shot stays on the table for a 3-second reveal before the server clears it — nobody has to dismiss it. The whole board waits while a breach is in progress. |
| Shore vertex | A vertex touching both land and water, including sea beyond the map. Ships can build, board or unload crew, and settle at shore vertices; trade docks still require a coast vertex. |
| Ship | A vessel (1 wood + 1 sheep) that occupies a shore or sea vertex, possibly over a settlement. Carries up to 4 slots of troops (a cannon takes 2); an empty ship is claimed by whoever sails or boards it, while only the owner commands a crewed ship. A stationed cannon aboard blocks sailing and settling. Each ship can sail once per Action phase, or convert into a settlement at its shore vertex. |
| Wind | The maximum number of edges a ship can travel in one sail: half the dice total rounded up, plus one for a ship owned by The Admiral. |
| Ship stack | The ships sharing one water vertex — up to 2, any mix of owners. A build or a sail-in is refused only once the stack holds 2. Converting a ship into a settlement spends that hull and leaves any other stacked ship anchored there. |
| Fleet | The ships a player owns at a moment — every ship showing that player's color, empty or crewed, at sea or docked over a settlement. Building a ship grows it; sailing or boarding an empty ship moves it between fleets; settling a ship shrinks it. An eliminated player's ships are part of no fleet and don't count in the Admiral standings. |
| The Admiral | The held bonus for the largest fleet: the one player owning at least 3 ships and strictly more than every other eligible player — everyone else needs at least 4 to take it at 3, since the holder keeps it through ties. Worth 1 victory point, and each ship the holder owns gains one extra sailing step in every Action phase (steps already granted that phase are kept even if the title is lost mid-phase). No one holds it in a game without ships. |
| Crew panel | The rounded panel that floats above a ship's hull at detail zoom (≥ DETAIL_ZOOM_IN), showing its embarked troops as individual sprites — same art and scale as land soldiers, tinted by owner — so each can be tapped to pick for disembark, heal, or cannon orders. Replaces the ship's count badge while shown. |

## Engine architecture

| Term | Meaning |
|------|---------|
| Action | One gameplay command a client can send (buildSettlement, rollDice, …). Lives in `backend/src/actions/` as a socket-free `(room, player, payload) → { error?, effects?, broadcast? }` rule — the unit `dispatch` runs. |
| Dispatch | The seam between transport and rules (`backend/src/dispatch.ts`): every gameplay socket event maps to one Action. The adapter owns the room, status and seat checks, then applies bonuses and requests a Room update on success. Tests can call Actions headless. |
| Pending action | A deferred resolution a room holds between events (robber move, post-win robber move, steal, dev-card choice, 7-discards, battle). `common/rules/pending.ts` lists them and owns the single blocking table every action asks. |
| Game effect | An I/O an action produces without performing it (`common/rules/effects.ts`): e.g. `robberFightResult`, `pausedInfo`. Returned by rules, performed by the dispatch adapter — keeps rules socket-free. |
| Room update | A view of settled room state sent to each connected seat and spectator. Immediate timer resolutions are included in the same update; only the owner sees their own hand. |
| Undo | Reversal of the acting player's most recent reversible Action in the current Build or Action phase. |
| Room registry | The collection of live rooms; all live room registration and eviction goes through `backend/src/store.ts`. |
| Board selectors | `ui/src/board/selectors.ts`: the UI's one read-model for "who can do what on the board" — actable/movable soldier sets, robber targets, knight spawn targets. Wraps `common`'s authoritative validators; never re-derives rules. |
| Board actions | `ui/src/board/actions/`: the catalog producing `BubbleAction` descriptors for the Action bubbles — a gate decides which bubbles appear, `check` delegates to `common`'s validators (a shown bubble can still be greyed with the server's reason), `run` emits through the room-bound socket. Choice bubbles expand into per-option chips where the first eligible option wins. The bubbles themselves are pure renderers. |
| Effect channel | `ui/src/effects.ts`: typed client-side bus (buildAnimation, openTrade, boardFit, tutorial hints) replacing ad-hoc `window.dispatchEvent` channels. |
| Build animation | `ui/src/components/board/BuildAnimationLayer.tsx` + `buildFx.ts`: cosmetic layer inside the board SVG that replays builds on every client by diffing consecutive presentation boards (`ui/src/utils/buildDiff.ts`). Settlement = scale-pop (~450ms), road = stroke grow along the edge (~350ms), city = smoke puffs then city pop (~880ms). While an animation runs it claims the location in `buildFx` so `BoardVertex`/`BoardEdge` hide the real piece; claims release on finish, unmount, or watchdog — a claim can never outlive its animation. Skipped entirely under `prefers-reduced-motion`. |

## Map marketplace

| Term | Meaning |
|------|---------|
| Marketplace map | An official prebuilt board shipped with the game, browsable and loadable from the board editor's Maps tab. |
| Maps tab | The board-editor sidebar tab (next to Terrain/Numbers/Docks) listing marketplace maps as cards with a preview and a favorites filter. |
| Map favorite | A per-browser star on a marketplace map, grouping it at the top under the ★ favorites filter. Westeros ships pre-favorited for everyone. |
| Map catalog | The bundled collection of marketplace maps, each carrying name/author/tag metadata so community-made maps can join later. |
