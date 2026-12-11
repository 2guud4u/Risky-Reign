# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two equal audiences:

- Friends playing together remotely: they join a room by code or shared link, usually know Catan already, and often play on phones.
- Strangers who arrive through Quick Play, are new to the house rules, and have to learn while they play.

## Product Purpose

Risky Reign is a free multiplayer strategy board game that runs in the browser. It combines a Catan-style economy (resources, settlements, cities, roads, trading, development cards) with Risk-style territorial combat (soldiers, cannons, walls, ships, fights against the robber). Success means a group can start a game in seconds and finish it without leaving the game to look up a rule.

## Positioning

It is Catan and Risk merged into one board: economy feeds armies, and armies take territory, roads and buildings from rivals. Players are knocked out, and the last one standing wins. The rule set is the product's own (see `Rules.md`).

## Operating Context

- Real-time rooms over sockets: Create Game, Join Game by room code or link, and Quick Play matchmaking. A waiting room lets the host customize the game; open rooms can be joined by strangers through Quick Play.
- Turns run in phases (Dice → Build → Action) with phase timers, undo and end-turn controls.
- Battles, cannon shots and wall crossings are interactive dice duels that every involved player takes part in.
- Played on desktop and on phones, including from the home screen as a full-screen web app.

## Capabilities and Constraints

- The rules are dense and change often. `Rules.md` is the source of truth, and the backend's checks decide what is allowed.
- Domain and UI terminology lives in `GLOSSARY.md`, for example: Action bubbles, Notice rail, Hand tray, Turn timeline, Corner pill.
- Pieces can be switched on or off per room (ships, cannons, walls, and so on). The UI only shows what the room enables.
- Stack in place: React, TypeScript, Vite, Tailwind, motion; Node backend; shared `common` rules package.
- Free to play; no monetization has been decided.

## Brand Commitments

- Name: Risky Reign.
- The painted board, pieces and terrain art are the game's identity. UI chrome supports the art and does not compete with it.
- Existing design-direction decisions are in `docs/adr/0001-design-system-before-mobile.md`.

## Evidence on Hand

- Art assets: `ui/public/art/` (terrain, pieces, battle sprites, resource icons).
- Rules: `Rules.md`. Terms: `GLOSSARY.md`.
- No player testimonials, usage numbers or press exist. Future work must not invent them.

## Product Principles

1. **Self-explanatory over instructed.** Every component should show what it does. If an action is blocked or costs something, the reason or price is on screen without an extra step.
2. **Simple flow, no detours.** Controls lead naturally into the next step with as few taps as possible. Nothing should feel complicated even though the rules are.
3. **Phone-first playability.** Every action must be fully doable on a phone by touch.
4. **The art leads.** Interface layers sit lightly over the board and get out of the way.
5. **Teach in play.** New Quick Play players learn the rules from the interface itself (coach hints, reasons, costs), not from a manual.
