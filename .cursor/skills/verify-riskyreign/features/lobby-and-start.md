# Lobby, joining and starting a game

A player opens the site, lands in the lobby, gets a room (Quick Play, Create Game or Join Game by code), takes a named seat, and the host starts the game once a second player has joined.

## Sub-features

- `quickplay` — Quick Play drops the player into the fullest open waiting room, or a fresh one.
- `create-join` — Create Game generates a room code; Join Game + `Enter room ID` + `Join Room` joins an existing one.
- `seat` — the joined player holds a named seat; the first joiner is the host (`players[0]`).
- `start` — only the host can start; needs at least `MIN_PLAYERS` (2).

## How to get to it (user POV)

- Open `http://127.0.0.1:<port>/`. The lobby shows `Create Game`, `Join Game` and `Quick Play`.
- `Join Game` reveals a form with an `Enter room ID` textbox and a `Join Room` button (plus a password box for private rooms).
- In the waiting room the host sees `Start Game` once enough players have joined; others see the player list.

## Driving it with drive.mjs

Preconditions: server launched by `launch.sh`, `doctor.sh` exits 0.

- **Protocol journey.** `node scripts/drive.mjs --port 39001 --scenario lobby --repo <repo> --evidence <dir>`.
  - `quickPlay` → `quickPlayFound{roomId}`; check: room code matches `/^[A-Z2-9]{6}$/`.
  - `joinRoom{roomId, playerName}` → `joined{token}` + `roomUpdate`; checks: host seat exists, `gameStatus` is `waiting`.
  - Second client `joinRoom` → two seats in the next `roomUpdate`.
  - Host `startGame` → `gameStatus: playing` with two players.
- **Proof.** `result.json` shows every check PASS; `transcript.log` shows each emit and the update it caused.
- **UI journey (rendered proof).** In a browser at the server URL: click `Quick Play`, enter a name, confirm the waiting room lists you; open a second tab, `Join Game` with the room code, then `Start Game` from the first tab and confirm the board renders.

## Gotchas

- Only `players[0]` (the first joiner) may `startGame`; a non-host gets `Only the host can start the game`.
- In production (`NODE_ENV=production`, what `launch.sh` runs) the dev preset is OFF: the room starts in `SetUp` with no pieces. In dev mode a preset board skips setup — do not mix the two when comparing results.
- Each socket sees the other players' resources masked as 0; only its own hand is real.
- Rooms live in memory until a 4-hour idle sweep and `quickPlay` refuses new rooms at 500 (`Server is full`). The driver releases its room at exit (host `resetGame`); a server hammered by other tooling may still need a relaunch.
