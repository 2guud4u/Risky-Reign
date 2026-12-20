import React, { useEffect, useState } from 'react';
import { GameRoomPresentation, useGameActions, useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import BoardView from './BoardView';
import PendingActionSurfaces from './game/PendingActionSurfaces';
import DiceDisplay from './DiceDisplay';
import { presentPendingActions } from './game/pendingPresentation';
import ResourceGainLayer from '../components/ResourceGainLayer';
import ResourceSpendLayer from '../components/ResourceSpendLayer';
import ResourceDisplay from './ResourceDisplay';
import Dice from '../components/ui/Dice';
import GameIcon from '../components/ui/GameIcon';
import ActionBubbles from '../components/board/ActionBubbles';
import { useBoardActions } from '../board/actions';
import TradeButton from '../components/board/TradeButton';
import RecipesButton from '../components/board/RecipesButton';
import PlayersButton from '../components/board/PlayersButton';
import ChatButton from '../components/board/ChatButton';
import TutorialCoach from './TutorialCoach';
import { setTutorialHints, useTutorialHints } from '../utils/tutorial';
import { GAME_HEX_SIZE, shipStepsForTurn, type PublicGameRoom } from 'common';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import GearMenu from '../components/ui/GearMenu';
import { fieldClass } from '../components/ui/field';
import { Check, Focus, Lightbulb, Maximize, Minimize, Pause, LogOut, Wrench } from 'lucide-react';
import DevPanel, { devPayloadFor, SOLDIER_DEFAULTS } from '../components/DevPanel';
import type { DevArmed, SoldierOpts } from '../components/DevPanel';
import { DiceTrayProvider, useDiceTray } from '../dice3d/DiceTray';
import { BattleSceneProvider } from './battle/BattleScene';
import { CannonSceneProvider } from './battle/CannonScene';
import { FocusBarProvider } from './focus/FocusBar';
import { WallGateHoldProvider } from './WallGatePrompt';
import RobberFightNotice from './game/RobberFightNotice';
import VictoryOverlay from './VictoryOverlay';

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
const GameScreen: React.FC<{ rollId: string; unrevealedRoll: PublicGameRoom['roll'] | null }> = ({ rollId, unrevealedRoll }) => {
  const { gameRoom, currentPlayer } = useGameState();
  // While dice are in the air the corner pill would spoil the result.
  const { busy: diceBusy } = useDiceTray();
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
      if (target.vertexId && !devArmed.vertexId) {
        setDevArmed({ kind: 'remove', what: 'soldier', vertexId: target.vertexId });
      } else if (target.vertexId && devArmed.vertexId === target.vertexId) {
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

  // Spectators (no seat) see the same board read-only: every seat-only panel
  // (resources, trade, prompts, bubbles) renders nothing without a player.
  if (!gameRoom) {
    return <p className="text-center text-ink-faint">Loading game...</p>;
  }
  const pending = presentPendingActions(gameRoom, currentPlayer);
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
  const roll = gameRoom.roll;
  const bothRolled = roll.die1 !== null && roll.die2 !== null;
  // Wind: how many vertices any ship can sail this turn — ceil(dice/2), the
  // same allowance the server grants each ship (Rules.md "Wind Movement").
  const wind = bothRolled ? shipStepsForTurn(roll) : null;
  return (
    <div>
      {/* Corner stack: the ⚙️ menu button. The dice are white discs the same
          size as the gear, so the corner reads as one control column — the
          last-roll stack itself lives in the board wrapper below (on tall
          viewports directly above this gear, on short/landscape ones beside
          it): stacked here it would run over the 👤 Players button below
          448px viewport height. */}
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
            <span className={`ml-auto grid h-5 w-5 place-items-center rounded border ${followBattles ? 'border-sky bg-sky text-white' : 'border-ink-faint'}`} aria-hidden="true">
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
          {/* Last-roll result strip (see the corner stack). Tall viewports
              (≥448px high — where the stack above the gear clears the 👤
              Players button) get the original look: one column right above
              the gear, its bottom 8px over the gear's top. Short/landscape
              viewports move it into the empty strip beside the gear, one
              column hugging the bottom edge — a two-face result fits the
              108px there; with the wind disc it docks above the gear
              instead, clear of both the gear and the 👤 Players button
              (which ends at 224px from the top). */}
          {bothRolled && !diceBusy && (
            <div
              className={`absolute z-10 w-12 flex flex-col items-center gap-1.5 [&>*]:shrink-0
                [@media(max-height:447px)]:bottom-[max(0.75rem,env(safe-area-inset-bottom))]
                [@media(max-height:447px)]:justify-end
                [@media(max-height:447px)]:left-[calc(max(0.75rem,env(safe-area-inset-left))+3.5rem)]
                [@media(min-height:448px)]:bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+3.5rem)]
                [@media(min-height:448px)]:left-[max(0.75rem,env(safe-area-inset-left))]`}
            >
              {gameRoom.shipsEnabled && wind !== null && (
                <div
                  className="w-12 h-12 rounded-full bg-canvas-raised border-2 border-sky-soft/70 shadow-pop flex items-center justify-center relative overflow-hidden"
                  title={`Wind: ${wind} — how many vertices each ship can sail this Action phase`}
                >
                  {/* Wind glyph as the disc's background; the number sits on top. */}
                  <GameIcon name="wind" size={48} className="absolute inset-0 text-sky/25" />
                  <span className="relative text-sky font-bold text-lg leading-none">{wind}</span>
                </div>
              )}
              <Dice value={roll.die1} size={48} circle />
              <Dice value={roll.die2} size={48} circle />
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

      <DiceDisplay
        rollId={rollId}
        dice={unrevealedRoll ? { ...pending.dice, roll: unrevealedRoll, mode: 'result' } : pending.dice}
      />
      <PendingActionSurfaces presentation={pending} />
      {gameRoom.gameStatus === 'finished' && <VictoryOverlay />}
    </div>
  );
};

function GamePresentation() {
  const live = useGameState();
  const { gameRoom } = live;
  const { isUnsettled } = useDiceTray();
  const roll = gameRoom?.roll ?? null;
  const complete = !!roll && roll.die1 !== null && roll.die2 !== null;
  const epoch = useRollEpoch(!roll || (roll.die1 === null && roll.die2 === null));
  const rollId = `turn-dice:${epoch}`;
  const [beforeResult, setBeforeResult] = useState<typeof live | null>(null);
  const playing = gameRoom?.gameStatus === 'playing';
  const awaitingValues = playing && gameRoom.turnState.phase === 'Dice' && !complete;
  const held = playing && complete && isUnsettled(rollId) && beforeResult?.gameRoom?.id === gameRoom.id
    ? beforeResult
    : null;

  // Keep the board, notices, phase and hand on the same pre-result snapshot.
  // Only the dice need the live values so they can land on the server's faces.
  if (awaitingValues && beforeResult !== live) setBeforeResult(live);
  else if (!awaitingValues && !held && beforeResult) setBeforeResult(null);

  return (
    <GameRoomPresentation value={held ?? live}>
      <FocusBarProvider>
        <WallGateHoldProvider>
          <BattleSceneProvider>
            <CannonSceneProvider>
              <GameScreen rollId={rollId} unrevealedRoll={held ? roll : null} />
            </CannonSceneProvider>
          </BattleSceneProvider>
        </WallGateHoldProvider>
      </FocusBarProvider>
    </GameRoomPresentation>
  );
}

const Game: React.FC = () => (
  <DiceTrayProvider><GamePresentation /></DiceTrayProvider>
);

export default Game;
