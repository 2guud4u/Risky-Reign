/**
 * The socket.io event contract shared by client and server.
 *
 * Every client→server action is `{ roomId, ... }`; the server identifies the
 * caller by `socket.id`, not a payload field, so no event carries `playerId`.
 * Server→client events broadcast room state or one-shot results.
 *
 * Feeding these maps to socket.io's `Server`/`Socket` generics makes a typo'd
 * event name or a wrong-shaped payload a compile error on both ends.
 */
import { PublicGameRoom } from './Room';
import { DockSpec, HexLayout } from './BoardGenerator';
import { Price, ResourceKey, TurnMode } from './Logic';

/**
 * A completed trade, announced to the whole room as a chat-log line. `to` is
 * the counterparty player, or null for the bank. `gave`/`got` are from
 * `from`'s side: what they handed over and what they received.
 */
export interface TradeAnnouncement {
  from: string;
  to: string | null;
  gave: Price;
  got: Price;
}

/** One line in the room chat log (part of the broadcast room state). */
export interface ChatMessage {
  /** Display name at send time ('Spectator' when the sender has no seat). */
  from: string;
  text: string;
  /** Server clock ms — ordering + rendering only. */
  at: number;
  /**
   * Whisper recipient (a player name). Absent = the whole room. Server-side
   * the log keeps every message; sanitizeRoomFor drops whispers a viewer
   * isn't party to, so clients never see them.
   */
  to?: string;
  /**
   * Set on server-posted trade announcements (never on player messages).
   * `text` then holds a plain-text fallback of the same trade.
   */
  trade?: TradeAnnouncement;
}

/** Result of a 1v1 robber fight, broadcast to the whole room. */
export interface RobberFightResult {
  playerName: string;
  soldierId: string;
  soldierRoll: number;
  robberRoll: number;
  won: boolean;
}

/** What a persisted room code resolves to for a joiner without a seat. */
export interface PausedGameInfo {
  roomId: string;
  status: 'paused' | 'resuming';
  players: { name: string; color: string; connected: boolean }[];
  pausedAt: number | null;
  /** ms timestamp when the saved row is swept. */
  expiresAt: number;
  /** 'resuming' games that were paused with a lobby password. */
  requiresLobbyPassword: boolean;
}

/** A seat whose player dropped out, offered in the rejoin picker. */
export interface RejoinSeat {
  name: string;
  color: string;
}

/**
 * Dev-tools payload (room.devMode only; the server refuses otherwise).
 * `place`/`remove` mutate the board directly — no rules, costs, or turn
 * checks; overwriting an occupied vertex/edge replaces the piece there.
 */
export type DevSpawnPayload =
  | {
      kind: 'place';
      what: 'settlement' | 'city';
      vertexId: string;
    }
  | {
      kind: 'place';
      what: 'road';
      edgeId: string;
    }
  | {
      kind: 'place';
      what: 'soldier';
      vertexId: string;
      soldierType?: 'infantry' | 'cannon';
      injured?: boolean;
      stationed?: boolean;
      /** Aboard this ship — only honored when the ship sits on the vertex. */
      aboardShipId?: string;
    }
  | {
      kind: 'place';
      what: 'ship';
      vertexId: string;
    }
  | {
      kind: 'remove';
      what: 'settlement' | 'road' | 'ship';
      /** settlementId / roadId / shipId. */
      id: string;
    }
  | {
      kind: 'remove';
      what: 'soldier';
      vertexId: string;
      /** Which soldier on the vertex — omitted removes every soldier of the
       *  acting player standing there. */
      soldierId?: string;
    }
  | {
      kind: 'grant';
      /** Defaults to the acting player when omitted. */
      playerName?: string;
      what: 'resource' | 'devCard' | 'victoryPoint';
      /** Resource key (required for 'resource'). */
      key?: string;
      /** Development card type (required for 'devCard'). */
      card?: string;
      count?: number;
    };

/** Client → server events: name → payload the client emits. */
export interface ClientToServerEvents {
  /** `asCity`: during setup, place a city directly (room's `setupCities` setting). */
  buildSettlement: (data: { roomId: string; vertexId: string; asCity?: boolean }) => void;
  buildRoad: (data: { roomId: string; edgeId: string }) => void;
  upgradeSettlementToCity: (data: { roomId: string; vertexId: string }) => void;
  recruitSoldier: (data: { roomId: string; vertexId: string }) => void;
  moveSoldier: (data: { roomId: string; soldierId: string; targetVertexId: string }) => void;
  captureSettlement: (data: { roomId: string; soldierId: string; vertexId: string }) => void;
  upgradeCannon: (data: { roomId: string; soldierId: string }) => void;
  downgradeCannon: (data: { roomId: string; soldierId: string }) => void;
  stationCannon: (data: { roomId: string; soldierId: string }) => void;
  unstationCannon: (data: { roomId: string; soldierId: string }) => void;
  cannonAttack: (data: { roomId: string; soldierId: string; targetSoldierId: string }) => void;
  cannonSplash: (data: { roomId: string; soldierId: string; vertexId: string }) => void;
  cannonAttackWall: (data: { roomId: string; soldierId: string; edgeId: string }) => void;
  /** The shooter rolls the breach die on their pending wall shot. */
  rollWallShot: (data: { roomId: string }) => void;
  /** A roller rolls one owed die on a pending ranged shot: `soldierId` null
   *  (or omitted) is the cannon's die, otherwise that victim's die. */
  rollCannonShot: (data: { roomId: string; soldierId?: string | null }) => void;
  /** The shooter dismisses a resolved ranged shot (after the replay has
   *  played): the record clears and the board unfreezes. */
  continueCannonShot: (data: { roomId: string }) => void;
  upgradeRoadToWall: (data: { roomId: string; edgeId: string }) => void;
  /** Cross an enemy wall with multiple soldiers: opens a group gate. */
  crossWall: (data: { roomId: string; soldierIds: string[]; targetVertexId: string }) => void;
  /** The crosser submits a 1-6 guess per soldier for a pending wall gate. */
  wallGuess: (data: { roomId: string; gateId: string; guesses: number[] }) => void;
  /** The wall owner resolves the pending gate (server rolls the d6). */
  rollWallGate: (data: { roomId: string; gateId: string }) => void;
  buildShip: (data: { roomId: string; vertexId: string }) => void;
  moveShip: (data: { roomId: string; shipId: string; vertexId: string }) => void;
  embarkSoldier: (data: { roomId: string; soldierId: string; shipId: string }) => void;
  disembarkSoldier: (data: { roomId: string; soldierId: string; vertexId: string }) => void;
  convertShipToSettlement: (data: { roomId: string; shipId: string; vertexId: string }) => void;
  fightRobber: (data: { roomId: string; soldierId: string; vertexId: string }) => void;
  moveRobber: (data: { roomId: string; hexId: string }) => void;
  chooseSteal: (data: { roomId: string; victimName: string; cardIndex: number }) => void;
  resolveDiscard: (data: { roomId: string; discards: Record<string, number> }) => void;
  resolveDevCardChoice: (data: { roomId: string; resources: string[] }) => void;
  chooseKnightEffect: (data: { roomId: string; effect: 'robber' | 'spawn' | 'cancel' }) => void;
  knightSpawnSoldier: (data: { roomId: string; vertexId: string }) => void;
  healSoldier: (data: { roomId: string; soldierId: string; payWith?: ResourceKey }) => void;
  startAttack: (data: { roomId: string; soldierIds: string[]; targetVertexId: string; defenderName?: string }) => void;
  rollBattleDie: (data: { roomId: string; soldierId: string }) => void;
  moveRobberAfterWin: (data: { roomId: string; hexId: string }) => void;
  continueBattle: (data: { roomId: string }) => void;
  endBattle: (data: { roomId: string }) => void;
  exitBattle: (data: { roomId: string }) => void;
  rollDice: (data: { roomId: string }) => void;
  joinRoom: (data: { roomId: string; playerName: string; color?: string; layouts?: HexLayout[]; token?: string; password?: string }) => void;
  /** Land in an open waiting room (defaults settings, no password) or, when
      none exist, create a fresh room. The server answers with
      `quickPlayFound { roomId }`; the client then joins that code. */
  quickPlay: () => void;
  updatePlayerColor: (data: { roomId: string; color: string }) => void;
  updatePlayerName: (data: { roomId: string; name: string }) => void;
  startGame: (data: { roomId: string }) => void;
  resetGame: (data: { roomId: string }) => void;
  /** Mark or withdraw this player's interest in a rematch (finished games only). */
  setRematchReady: (data: { roomId: string; ready: boolean }) => void;
  refreshMap: (data: { roomId: string }) => void;
  /** Host only: room password (privacy). Set ⇒ private (code + password to
      join/spectate, invisible to Quick Play); empty ⇒ open room again. */
  setRoomPassword: (data: { roomId: string; password: string }) => void;
  updatePointsToWin: (data: { roomId: string; pointsToWin: number }) => void;
  setTurnMode: (data: { roomId: string; turnMode: TurnMode }) => void;
  setSetupCities: (data: { roomId: string; setupCities: number }) => void;
  /** Host only: per-phase turn timer in ms (0 = off). Waiting-lobby setting. */
  setTurnTimer: (data: { roomId: string; turnTimerMs: number }) => void;
  /** Feature toggles; each flag is independently optional — only provided ones change. */
  setPiecesEnabled: (data: {
    roomId: string;
    cannons?: boolean;
    walls?: boolean;
    ships?: boolean;
    soldiers?: boolean;
  }) => void;
  editBoard: (data: { roomId: string; layouts: HexLayout[]; docks?: DockSpec[] }) => void;
  /** Host-only: gate who may change rules/board while waiting (customization lock). */
  setRulesLock: (data: { roomId: string; locked: boolean }) => void;
  /** Dev tools: raw board/player mutation; refused unless the room is in dev mode. */
  devSpawn: (data: { roomId: string } & DevSpawnPayload) => void;
  endTurn: (data: { roomId: string }) => void;
  undoBuild: (data: { roomId: string }) => void;
  drawDevelopmentCard: (data: { roomId: string }) => void;
  playDevelopmentCard: (data: { roomId: string; cardIndex: number }) => void;
  createTradeOffer: (data: { roomId: string; to: string | null; give: Price; want: Price }) => void;
  acceptTrade: (data: { roomId: string; tradeId: string }) => void;
  declineTrade: (data: { roomId: string; tradeId: string }) => void;
  cancelTrade: (data: { roomId: string; tradeId: string }) => void;
  takeTrade: (data: { roomId: string; tradeId: string }) => void;
  bankTrade: (data: { roomId: string; giveResource: string; wantResource: string; giveCount: number }) => void;
  leaveGame: (data: { roomId: string }) => void;
  sendChat: (data: { roomId: string; text: string; to?: string }) => void;
  /** Take over a disconnected seat offered by `rejoinOptions`. The lobby
      password is required when the seat lives in a paused 'resuming' game. */
  claimSeat: (data: { roomId: string; name: string; lobbyPassword?: string }) => void;
  /** Watch a started game without a seat. Private rooms require their
      room password here too — private means invisible, not just unjoinable. */
  spectateRoom: (data: { roomId: string; password?: string }) => void;
  /** Host only: persist the running game and close the room for later resume. */
  pauseGame: (data: { roomId: string; hostPassword: string; lobbyPassword: string }) => void;
  /** Reopen a paused game into a 'resuming' lobby (host password). */
  openResumeLobby: (data: { roomId: string; hostPassword: string }) => void;
  /** Host seat only: cancel a 'resuming' lobby back to 'paused'. */
  closeResumeLobby: (data: { roomId: string }) => void;
  /** Probe the lobby password of a 'resuming' game before claiming a seat. */
  unlockResumeLobby: (data: { roomId: string; lobbyPassword: string }) => void;
}

/** Server → client events: name → payload the server emits. */
export interface ServerToClientEvents {
  /** Full sanitized room after any change (in-game). */
  gameUpdate: (room: PublicGameRoom) => void;
  /** Full sanitized room during lobby/setup (same payload as gameUpdate). */
  roomUpdate: (room: PublicGameRoom) => void;
  /** Rejected action or fatal request; `{ message }` shown to the user. */
  error: (error: { message: string; code?: 'PASSWORD_REQUIRED' }) => void;
  /** Seat token for a just-joined socket, used to re-attach after reload. */
  joined: (data: { token: string }) => void;
  /** The room code Quick Play landed on (existing open room, or a fresh one). */
  quickPlayFound: (data: { roomId: string }) => void;
  /** Total connected clients, pushed to every socket on connect/disconnect. */
  onlineCount: (data: { count: number }) => void;
  /** One-shot robber-fight dice result, broadcast to the room. */
  robberFightResult: (result: RobberFightResult) => void;
  /**
   * Sent instead of a room when someone without a seat token joins a game
   * that already started: the disconnected seats they may reclaim (empty =
   * nobody left, so spectating is the only option).
   */
  rejoinOptions: (data: { roomId: string; seats: RejoinSeat[] }) => void;
  /**
   * Sent instead of a room when the room code resolves to a persisted game:
   * 'paused' = waiting for the host to reopen it; 'resuming' = the lobby is
   * open and original seats can claim back in (lobby password required).
   */
  pausedGameInfo: (data: PausedGameInfo) => void;
  /** The persisted game this socket was watching was swept for expiry. */
  gameExpired: (data: { roomId: string }) => void;
  /** The submitted lobby password matched — the picker may claim seats. */
  resumeLobbyUnlocked: (data: { roomId: string }) => void;
}
