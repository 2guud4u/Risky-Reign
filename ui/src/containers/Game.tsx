import React, { useEffect, useState } from 'react';
import { useGameActions, useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import BoardView from './BoardView';
import PendingActionSurfaces from './game/PendingActionSurfaces';
import DiceDisplay from './DiceDisplay';
import { presentPendingActions } from './game/pendingPresentation';
import ResourceGainLayer from '../components/ResourceGainLayer';
import ResourceSpendLayer from '../components/ResourceSpendLayer';
import ResourceDisplay from './ResourceDisplay';
import { DiePips } from '../components/ui/Dice';
import GameIcon from '../components/ui/GameIcon';
import ActionBubbles from '../components/board/ActionBubbles';
import { useBoardActions } from '../board/actions';
import TradeButton from '../components/board/TradeButton';
import RecipesButton from '../components/board/RecipesButton';
import PlayersButton from '../components/board/PlayersButton';
import ChatButton from '../components/board/ChatButton';
import TutorialCoach from './TutorialCoach';
import { setTutorialHints, useTutorialHints } from '../utils/tutorial';
import { GAME_HEX_SIZE, shipStepsForTurn } from 'common';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import GearMenu from '../components/ui/GearMenu';
import { fieldClass } from '../components/ui/field';
import { Check, Focus, Lightbulb, Maximize, Minimize, Pause, LogOut, Wrench } from 'lucide-react';
import DevPanel, { devPayloadFor, SOLDIER_DEFAULTS } from '../components/DevPanel';
import type { DevArmed, SoldierOpts } from '../components/DevPanel';
import { DiceResultFaces, DiceTrayProvider, useDiceTray } from '../dice3d/DiceTray';
import { BattleSceneProvider } from './battle/BattleScene';
import { CannonSceneProvider } from './battle/CannonScene';
import { FocusBarProvider } from './focus/FocusBar';
import { WallGateHoldProvider } from './WallGatePrompt';
import RobberFightNotice from './game/RobberFightNotice';
import VictoryOverlay from './VictoryOverlay';
import { DicePresentation, useHeldRollKind, useHeldResultFaces } from './game/dicePresentation';

const FOLLOW_KEY = 'rr.followBattles';

/**
 * The selected object's build bubbles, mounted in the bubble slot below.
 * A separate component so `GameScreen` (and everything around it) does not
 * re-render on every selection change — only this subtree does. The key
 * stays here: `useBoardActions` owns pre-pick and cleanup effects that must
 * survive the menu resets.
 */
function BoardActionBubbles() {
  const bubbles = useBoardActions();
  if (!bubbles) return null;
  return <ActionBubbles key={bubbles.resetKey} actions={bubbles.actions} sailing={bubbles.sailing} />;
}

function readFollowBattles(): boolean {
  try {
    return localStorage.getItem(FOLLOW_KEY) === 'on';
  } catch {
    return false;
  }
}

/** Counts rolls: bumps each time the dice reset to unrolled, so each turn's throw gets its own id. */
function useRollEpoch(empty: boolean): number {
  const [epoch, setEpoch] = useState(0);
  const [prevEmpty, setPrevEmpty] = useState(empty);
  if (empty !== prevEmpty) {
    setPrevEmpty(empty);
    if (empty) setEpoch(epoch + 1);
  }
  return epoch;
}

/**
 * The game screen: the board fills the whole window. Map controls (trade,
 * players, build bubbles, resources) sit on top of it; modals and overlays
 * (battle, prompts, turn status, dice) float above everything.
 */
const GameScreen: React.FC<{ rollId: string }> = ({ rollId }) => {
  const { gameRoom, currentPlayer } = useGameState();
  // While dice are in the air the corner pill would spoil the result.
  const { busy: diceBusy } = useDiceTray();
  // A held gate result: the stale "roll the gate die" rail notice would ask
  // for an input the dice have already answered.
  const heldKind = useHeldRollKind();
  const { clearRoomState } = useGameActions();
  const { leaveGame: emitLeaveGame, pauseGame: emitPauseGame, devSpawn } = useSocket();
  const [menuOpen, setMenuOpen] = useState(false);
  const [followBattles, setFollowBattles] = useState(readFollowBattles);
  const toggleFollowBattles = () => {
    setFollowBattles(!followBattles);
    try {
      localStorage.setItem(FOLLOW_KEY, followBattles ? 'off' : 'on');
    } catch {
      // The preference still applies for this game without storage.
    }
  };
  const [fullscreen, setFullscreen] = useState(false);
  // True after the user asked for full screen but the browser can't grant it
  // (iPhone Safari has no element-level fullscreen — Add to Home Screen is the
  // only way to lose its chrome there).
  const [fsHint, setFsHint] = useState(false);
  // Host's pause-for-later dialog (two passwords: reopen + seat claims).
  const [pauseOpen, setPauseOpen] = useState(false);
  const [hostPassword, setHostPassword] = useState('');
  const [lobbyPassword, setLobbyPassword] = useState('');
  // Dev panel (devMode rooms only): the armed board action, soldier spawn
  // options, and the drawer's open flag all live here so BoardView clicks
  // and the panel share them.
  const [devOpen, setDevOpen] = useState(false);
  const [devArmed, setDevArmed] = useState<DevArmed>(null);
  const [devSoldierOpts, setDevSoldierOpts] = useState<SoldierOpts>(SOLDIER_DEFAULTS);
  const hintsOn = useTutorialHints();
  // Track the real fullscreen state so the label stays right when the user
  // leaves it with a gesture or Esc.
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const leaveGame = () => {
    // The server keeps the seat (marked disconnected) like a dropped
    // connection, so keep the saved session/token: rejoining this room
    // re-attaches to the same seat instead of joining as a new player.
    if (gameRoom) emitLeaveGame();
    clearRoomState();
  };

  const toggleFullscreen = async () => {
    setFsHint(false);
    // Older Safari exposes the prefixed form only.
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
    try {
      if (document.fullscreenElement) {
        await (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else {
        setFsHint(true);
      }
    } catch {
      setFsHint(true);
    }
  };
  // Browser tab title: flag when it's the player's turn so a backgrounded tab
  // is easy to spot. Restores the app title when it isn't / on unmount.
  const APP_TITLE = 'Risky Reign';
  useEffect(() => {
    const isMyTurn =
      !!gameRoom && !!currentPlayer && gameRoom.turnState.player === currentPlayer.name;
    document.title = isMyTurn ? `Your turn — ${APP_TITLE}` : APP_TITLE;
    return () => {
      document.title = APP_TITLE;
    };
  }, [gameRoom, currentPlayer]);

  // A board click while the dev panel has an action armed: translate it to a
  // devSpawn payload (or, for remove-soldier, remember the vertex so the
  // panel's soldier picker can list who stands there).
  const handleDevTarget = (target: { vertexId?: string; edgeId?: string }) => {
    if (!devArmed || !gameRoom) return;
    if (devArmed.kind === 'remove' && devArmed.what === 'soldier') {
      if (target.vertexId && devArmed.vertexId === target.vertexId) {
        // Same vertex re-clicked: remove all of my soldiers there.
        devSpawn({
          kind: 'remove',
          what: 'soldier',
          vertexId: target.vertexId,
        });
        setDevArmed(null);
      } else if (target.vertexId) {
        setDevArmed({ kind: 'remove', what: 'soldier', vertexId: target.vertexId });
      }
      return;
    }
    const board = gameRoom.board;
    let id: string | undefined;
    if (devArmed.kind === 'remove' && target.vertexId && board) {
      const vertex = board.vertices[target.vertexId];
      if (devArmed.what === 'settlement') id = vertex?.settlementId ?? undefined;
      else if (devArmed.what === 'ship') {
        // Ships stack on a vertex; remove the first one found there.
        id = Object.values(board.ships).find((s) => s.vertexId === target.vertexId)?.id;
      }
    } else if (devArmed.kind === 'remove' && target.edgeId && board) {
      id = board.edges[target.edgeId]?.roadId ?? undefined;
    }
    const payload = devPayloadFor(devArmed, { ...target, ...(id ? { id } : {}) }, devSoldierOpts);
    if (payload) devSpawn(payload);
    setDevArmed(null);
  };

  if (!gameRoom) return null;
  const pending = presentPendingActions(gameRoom, currentPlayer);
  const notices = heldKind === 'gate'
    ? pending.notices.filter((n) => n.key !== 'wall-gate')
    : pending.notices;
  const spectating = !currentPlayer;
  const isHost = !!currentPlayer && gameRoom.players[0]?.name === currentPlayer.name;
  const canPause = isHost && gameRoom.gameStatus === 'playing';
  const submitPause = () => {
    emitPauseGame(hostPassword, lobbyPassword);
    setMenuOpen(false);
    setPauseOpen(false);
    setHostPassword('');
    setLobbyPassword('');
  };
  const { die1, die2 } = gameRoom.roll;
  // A settled turn roll: both faces known and no throw still in the air.
  const bothRolled = die1 !== null && die2 !== null;
  // Wind: how many vertices any ship can sail this turn — ceil(dice/2), the
  // same allowance the server grants each ship (Rules.md "Wind Movement").
  // Only meaningful when the room actually plays with ships.
  const wind = bothRolled && gameRoom.shipsEnabled ? shipStepsForTurn({ die1, die2 }) : null;
  return (
    <div>
      {/* Corner stack: the ⚙️ menu button. */}
      <div className={`fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] ${menuOpen ? 'z-[82]' : 'z-50'}`}>
        <GearMenu label="Menu" open={menuOpen} onOpenChange={setMenuOpen} title={`Room ${gameRoom.id}`}>
          <Button
            variant="menu"
            icon={<Focus size={15} />}
            role="switch"
            aria-checked={followBattles}
            onClick={toggleFollowBattles}
          >
            Follow battles
            <span className={`ml-auto grid h-5 w-5 place-items-center rounded border ${followBattles ? 'border-sky-on bg-sky-on text-white' : 'border-ink-faint'}`} aria-hidden="true">
              {followBattles && <Check size={14} strokeWidth={3} />}
            </span>
          </Button>
          <Button variant="menu" icon={<Lightbulb size={15} />} onClick={() => setTutorialHints(!hintsOn)}>
            {hintsOn ? 'Turn tips off' : 'Turn tips on'}
          </Button>
          <Button
            variant="menu"
            icon={fullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
            onClick={toggleFullscreen}
          >
            {fullscreen ? 'Leave full screen' : 'Full screen'}
          </Button>
          {fsHint && (
            <p className="m-0 mb-1 px-2.5 py-1.5 text-xs text-clay-deep bg-gold-pale rounded-md">
              This browser can't hide its bars. On iPhone, open the Share menu and choose{' '}
              <b>Add to Home Screen</b> for a bar-free game.
            </p>
          )}
          {canPause && (
            <Button
              variant="menu"
              icon={<Pause size={15} />}
              onClick={() => {
                setMenuOpen(false);
                setPauseOpen(true);
              }}
            >
              Pause game…
            </Button>
          )}
          {gameRoom.devMode && currentPlayer && (
            <Button
              variant="menu"
              icon={<Wrench size={15} />}
              onClick={() => {
                setMenuOpen(false);
                setDevOpen((o) => !o);
              }}
            >
              Dev tools
            </Button>
          )}
          <Button
            variant="menuDanger"
            icon={<LogOut size={15} />}
            onClick={() => {
              setMenuOpen(false);
              leaveGame();
            }}
          >
            {spectating ? 'Stop watching' : 'Leave game'}
          </Button>
        </GearMenu>
      </div>

      {/* Pause dialog: the host picks the reopen password (host) and the
          seat-claim password (lobby). The game keeps running for nobody —
          the room closes and the link shows the paused screen. */}
      <Modal
        open={pauseOpen}
        onClose={() => setPauseOpen(false)}
        title="Pause this game"
        width="max-w-[380px]"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setPauseOpen(false)} className="flex-1">
              Cancel
            </Button>
            <Button
              variant="confirm"
              onClick={submitPause}
              disabled={!hostPassword || !lobbyPassword}
              className="flex-1"
            >
              Pause game
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-ink-soft">
            The board is saved and the room closes. Reopen it later with the host password;
            players rejoin their seats with the lobby password.
          </p>
          <input
            type="password"
            value={hostPassword}
            onChange={(e) => setHostPassword(e.target.value)}
            placeholder="Host password (reopens the game)"
            aria-label="Host password"
            className={`w-full ${fieldClass()}`}
          />
          <input
            type="password"
            value={lobbyPassword}
            onChange={(e) => setLobbyPassword(e.target.value)}
            placeholder="Lobby password (players rejoin)"
            aria-label="Lobby password"
            className={`w-full ${fieldClass()}`}
          />
        </div>
      </Modal>
      <div className="fixed inset-0 flex safe-inset">
        <div className="relative flex-1 min-w-0 bg-canvas-raised">
          <BoardView
            hexSize={GAME_HEX_SIZE}
            pending={pending.board}
            followBattles={followBattles}
            devArmed={devOpen ? devArmed : null}
            onDevTarget={handleDevTarget}
          />
          <ResourceDisplay />
          {/* Last-roll readout: a passive instrument (not a roll control), so
              it renders nothing focusable and hands every gesture to the
              board. Anchored to the same viewport corner as the gear through
              a named container; `.roll-readout` in index.css fits it into the
              free space beside/above the gear without a JS resize listener. */}
          {bothRolled && !diceBusy && (
            <div className="roll-readout-anchor pointer-events-none z-10 select-none">
              <div
                role="img"
                aria-label={`Last roll: ${die1} and ${die2}.${wind !== null ? ` Wind: ${wind}.` : ''}`}
                className={`roll-readout ${wind !== null ? 'roll-readout--wind' : ''} flex w-12 flex-col items-center justify-center gap-1.5 rounded-md bg-canvas-raised shadow-card ring-1 ring-inset ring-ink-faint/40 ${
                  wind !== null ? 'h-16' : 'h-[38px]'
                }`}
              >
                <span className="flex gap-0.5">
                  <span className="w-[18px] h-[18px] bg-ink text-canvas-raised rounded-[4px] flex items-center justify-center">
                    <DiePips value={die1} size={18} fill="currentColor" />
                  </span>
                  <span className="w-[18px] h-[18px] bg-ink text-canvas-raised rounded-[4px] flex items-center justify-center">
                    <DiePips value={die2} size={18} fill="currentColor" />
                  </span>
                </span>
                {wind !== null && (
                  <span className="flex items-center gap-0.5 text-sky">
                    <GameIcon name="wind" size={20} />
                    <span className="text-lg font-bold tabular-nums leading-none">{wind}</span>
                  </span>
                )}
              </div>
            </div>
          )}
          {/* Trade window, opened from the 🔄 button in the top-left corner. */}
          <TradeButton />
          {/* Build-recipe reference, opened from the ℹ️ button under 🔄. */}
          <RecipesButton />
          {/* Room chat, toggled by the 💬 button under ℹ️ (above 👤). */}
          <ChatButton />
          {/* Player info column, toggled by the 👤 button under 💬. */}
          <PlayersButton />
          {/* Actions for the selected vertex/edge/robber, as bubbles on the map. */}
          <BoardActionBubbles />
          {/* Setup walkthrough + idle "Need help?" card (left edge of the map). */}
          <TutorialCoach />
          {/* Dev tools drawer (devMode rooms, seated players only). */}
          {gameRoom.devMode && currentPlayer && (
            <DevPanel
              open={devOpen}
              onClose={() => {
                setDevOpen(false);
                setDevArmed(null);
              }}
              armed={devArmed}
              setArmed={setDevArmed}
              soldierOpts={devSoldierOpts}
              setSoldierOpts={setDevSoldierOpts}
            />
          )}
        </div>
      </div>

      {/* Resource gain animation: cards fly from the source to the panel. */}
      <ResourceGainLayer />
      {/* Resource spend animation: cards fly from the panel to the build location. */}
      <ResourceSpendLayer />
      {/* Robber-fight verdict, held until the fight's dice land. */}
      <RobberFightNotice />

      <DiceDisplay rollId={rollId} dice={pending.dice} />
      <PendingActionSurfaces presentation={{ ...pending, notices }} />
      {gameRoom.gameStatus === 'finished' && <VictoryOverlay />}
    </div>
  );
};

function GamePresentation() {
  const live = useGameState();
  const { gameRoom } = live;
  const roll = gameRoom?.roll ?? null;
  const epoch = useRollEpoch(!roll || (roll.die1 === null && roll.die2 === null));
  const rollId = `turn-dice:${epoch}`;

  // One reveal boundary for every roll: the room is presented from the
  // pre-result frame until the dice that produced a result have landed.
  // The hidden faces bridge only to the tray, so the dice still land on
  // the server's values while their consequence stays hidden.
  return (
    <DicePresentation live={live} turnId={rollId}>
      {(shownTurnId) => (
        <HeldFacesBridge>
          <FocusBarProvider>
            <WallGateHoldProvider>
              <BattleSceneProvider>
                <CannonSceneProvider>
                  <GameScreen rollId={shownTurnId} />
                </CannonSceneProvider>
              </BattleSceneProvider>
            </WallGateHoldProvider>
          </FocusBarProvider>
        </HeldFacesBridge>
      )}
    </DicePresentation>
  );
}

/** Bridges the coordinator's hidden faces to the tray subtree only. */
const HeldFacesBridge: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <DiceResultFaces.Provider value={useHeldResultFaces()}>{children}</DiceResultFaces.Provider>
);

const Game: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  if (!gameRoom) return <p className="text-center text-white/80">Loading game...</p>;
  return (
    <DiceTrayProvider key={JSON.stringify([gameRoom.id, currentPlayer?.name])}>
      <GamePresentation />
    </DiceTrayProvider>
  );
};

export default Game;
