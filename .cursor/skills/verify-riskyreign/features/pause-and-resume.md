# Pause and resume a game

The host pauses a running game behind a host password and a lobby password. The game is saved to disk and leaves memory. Later the host reopens a resume lobby, each original player claims their seat back with the lobby password, and the host continues the game (or closes the lobby back to paused).

## Sub-features

- `pause` — `pauseGame{roomId, hostPassword, lobbyPassword}` (host only, game `playing`).
- `paused-screen` — anyone opening the room code sees `pausedGameInfo{status: paused}` instead of the board.
- `reopen` — `openResumeLobby{roomId, hostPassword}` hydrates the saved game as a `resuming` lobby.
- `claim` — `claimSeat{roomId, name, lobbyPassword}` re-seats an original player and issues a new token.
- `close` — `closeResumeLobby{roomId}` (host seat only) returns the lobby to paused.

## How to get to it (user POV)

- In a running game, the game menu offers pause; the paused screen (`PausedScreen`) later shows `Continue game`, a seat picker and `Close this lobby (host)`.

## Driving it with drive.mjs

Preconditions: baseline launch; a two-player game through setup (the `setup` journey).

- **Protocol journey.** `node scripts/drive.mjs --port 39001 --scenario pauseResume --repo <repo> --evidence <dir>`.
  - Host `pauseGame` → `pausedGameInfo.status === 'paused'`.
  - A fresh third client `joinRoom` with the code → also receives `pausedGameInfo` paused.
  - Host `openResumeLobby` → `pausedGameInfo.status === 'resuming'` (no `roomUpdate` yet; the room is rebuilt empty).
  - Both original players `claimSeat` with the lobby password → each gets `joined{token}`, then a `resuming` room update.
  - Host `closeResumeLobby` → `pausedGameInfo.status === 'paused'` again.
- **Proof.** `result.json` shows every transition PASS; to verify the side effect, check the saved row: `sqlite3 <workdir>/data/games.db "select id,status from games"` shows the room as `paused` after the final close.

## Gotchas

- After `hydrateRoom` every seat id is empty until a socket claims it, so the host must claim its own seat BEFORE `closeResumeLobby` — the host check is `players[0].id === socket.id`.
- `openResumeLobby` is answered with `pausedGameInfo`, not `roomUpdate`; waiting on `roomUpdate` times out.
- Password checks are rate-limited per socket (`Too many attempts`); do not loop wrong guesses.
- Not yet driven: the final `Continue game` (`startGame` from `resuming` with every seat back) and token-based silent re-attach — add them here when a journey covers them.
