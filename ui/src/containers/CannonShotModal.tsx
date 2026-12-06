import React, { useMemo } from 'react';
import type { CannonDuelShot, CannonShotVictim, CannonWallShot, PixelCoord } from 'common';
import { cannonShotPositions } from 'common';
import { useGameState, usePlayers } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Button from '../components/ui/Button';
import GameIcon from '../components/ui/GameIcon';
import { TintedSprite } from '../components/TintedSprite';
import {
  CANNON_STATIONED_ART,
  CANNON_UNSTATIONED_ART,
  INJURED_SOLDIER_ART,
  SOLDIER_ART,
} from '../utils/tintedArt';
import { TROOP_ART, TROOP_R } from '../constants';
import { playerColorMap } from '../utils/soldierPlacement';
import MiniView from '../components/MiniView';
import { MapFightLayer } from '../components/battle/FightStage';
import { useCombatReducedMotion, computeShotFights } from '../utils/combatReplay';
import { C } from '../theme';

/**
 * Cannon-shot panel: while `room.cannonShot` is set, a shot is on the table
 * for EVERYONE, drawn over the board like a regular fight.
 *  - Duel (Single or Chain shot): firing opens it pending — the board
 *    freezes like a battle. The shooter clicks the CANNON to roll its die and
 *    fire; each victim's owner clicks their SOLDIER to roll its dodge die
 *    (the server rolls only disconnected seats and any remaining dice at the
 *    deadline). The instant the last die is in, the outcome replays
 *    sequentially on the board — cannon fires once, each victim steps up and
 *    dodges or takes it — and the shooter dismisses the result with Continue.
 *  - Wall (GLOSSARY "Wall" breach): a Single shot sits pending while the
 *    shooter owes the breach die (the server rolls at the deadline or on
 *    disconnect) and the board freezes — then everyone sees the die and
 *    BREACHED / HELD until the shooter dismisses it. An Explosive shot never
 *    rolls: it lands straight on the reveal with its guaranteed breach.
 */
const CannonShotModal: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const { rollCannonShot, continueCannonShot } = useSocket();

  const shot = gameRoom?.cannonShot ?? null;
  const { colorOf } = usePlayers();
  const colors = useMemo(() => playerColorMap(gameRoom), [gameRoom]);
  const me = currentPlayer?.name;
  const reduce = useCombatReducedMotion();
  const duel = shot?.kind === 'wall' ? null : shot;
  const pending = !!duel && (duel.cannonRoll === null || duel.victims.some((v) => v.roll === null));
  // A shot replays the moment its last die lands (reduced motion: dice and
  // verdicts show directly instead).
  const replay = duel && !pending && duel.victims.length > 0;
  const positions = duel && gameRoom?.board ? cannonShotPositions(gameRoom) : null;
  const fights = duel ? computeShotFights(duel, colorOf) : null;

  if (shot?.kind === 'wall') {
    return <WallShotPanel shot={shot} me={me} onContinue={() => continueCannonShot()} />;
  }
  if (!duel || !gameRoom?.board || !positions) return null;
  const { center, cannon } = positions;
  const cannonColor = colors[duel.shooterName] ?? C['board.fallback'];
  // A pending shot from an older snapshot may lack targetVertexId — fall back
  // to the cannon's own vertex.
  const targetId = duel.targetVertexId ?? duel.vertexId;

  return (
    <div className="fixed inset-0 z-[81] bg-black/50 flex items-center justify-center p-2 md:p-4">
      <div className="bg-canvas-raised rounded-xl shadow-pop w-full max-w-5xl h-full max-h-[860px] p-2 md:p-4 flex flex-col gap-3 overflow-hidden">
        {/* Header: shooter vs the victims' owners, plus the shot type. */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shrink-0">
          <h2 className="m-0 flex items-center gap-2 text-lg font-bold min-w-0">
            <SideName name={duel.shooterName} color={cannonColor} you={duel.shooterName === me} />
            <GameIcon name="cannon" size={16} className="text-ink-faint" />
            {[...new Set(duel.victims.map((v) => v.ownerName))].map((name) => (
              <SideName key={name} name={name} color={colors[name] ?? C['board.fallback']} you={name === me} align="right" />
            ))}
          </h2>
          <div className="text-[12px] font-semibold text-ink-soft">
            {duel.chained ? 'Chain shot' : 'Single shot'}
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-4 overflow-y-auto md:overflow-visible">
          {/* The arena: the victims' vertex, the cannon beside it, and the
              fight replay when the dice are in. */}
          <div className="relative min-w-0 min-h-[260px] md:flex-1 md:min-h-0">
            <MiniView
              type="vertex"
              board={gameRoom.board}
              id={targetId}
              playerColors={colors}
              showGarrisonedSoldiers={false}
              minViewSize={300}
              className="h-full w-full"
            >
              {/* While the dice are owed, the cannon and each victim stand on
                  the board — clicking them rolls their die. */}
              {pending && (
                <>
                  <CannonSeat
                    shot={duel}
                    cannon={cannon}
                    center={center}
                    color={cannonColor}
                    mine={duel.shooterName === me}
                    onFire={() => rollCannonShot(null)}
                  />
                  {duel.victims.map((v) => (
                    <VictimSeat
                      key={v.soldierId}
                      victim={v}
                      center={center}
                      cannon={cannon}
                      color={colors[v.ownerName] ?? C['board.fallback']}
                      mine={v.ownerName === me}
                      onRoll={() => rollCannonShot(v.soldierId)}
                    />
                  ))}
                </>
              )}
              {/* The resolved shot: fire, ball flight, each victim steps up
                  and dodges or takes it — over the board like a regular fight. */}
              {replay && !reduce && fights && (
                <MapFightLayer fights={fights} x={center.x} />
              )}
            </MiniView>
          </div>

          {/* Side panel: the dice readout and what to do right now. */}
          <div className="w-full md:w-72 shrink-0 flex flex-col gap-3 min-h-0 md:overflow-y-auto">
            {pending ? (
              <RollingPanel shot={duel} me={me} onFire={() => rollCannonShot(null)} onRoll={(id) => rollCannonShot(id)} />
            ) : (
              <ResolvedPanel shot={duel} me={me} reduce={reduce} onContinue={() => continueCannonShot()} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default CannonShotModal;

// ---------------------------------------------------------------- pieces

/** A player name with their color dot, for the shot header. */
const SideName: React.FC<{ name: string; color?: string; you: boolean; align?: 'left' | 'right' }> = ({
  name,
  color,
  you,
  align = 'left',
}) => (
  <span className={`flex items-center gap-1.5 min-w-0 ${align === 'right' ? 'flex-row-reverse text-right' : ''}`}>
    <span
      className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/10"
      style={{ background: color ?? C['board.fallback'] }}
    />
    <span className="truncate">
      {name}
      {you && <span className="text-ink-faint font-normal"> (you)</span>}
    </span>
  </span>
);

/** How big a troop is on the mini-view: the same scale as board soldiers. */
const ARENA_TROOP_SCALE = 2.3;

/** The cannon on the board: its sprite, the shooter's die seat, and the
 *  click target that rolls + fires. */
const CannonSeat: React.FC<{
  shot: CannonDuelShot;
  cannon: PixelCoord;
  center: PixelCoord;
  color: string;
  mine: boolean;
  onFire: () => void;
}> = ({ shot, cannon, center, color, mine, onFire }) => {
  const art = CANNON_STATIONED_ART;
  const scale = (TROOP_R * ARENA_TROOP_SCALE) / TROOP_ART.soldier.h;
  const w = TROOP_ART.cannonStationed.w * scale;
  const h = TROOP_ART.cannonStationed.h * scale;
  const facesTarget = cannon.x < center.x;
  return (
    <g style={{ cursor: mine ? 'pointer' : undefined }} onClick={mine ? onFire : undefined}>
      {mine && (
        <rect
          x={cannon.x - w / 2 - 4}
          y={cannon.y - h - 4}
          width={w + 8}
          height={h + 8}
          rx={6}
          fill="transparent"
          pointerEvents="all"
        />
      )}
      <TintedSprite
        art={art}
        color={color}
        x={cannon.x - w / 2}
        y={cannon.y - h}
        width={w}
        height={h}
        transform={facesTarget ? undefined : `translate(${2 * cannon.x}, 0) scale(-1, 1)`}
        pointerEvents="none"
      />
      {shot.cannonRoll !== null ? (
        <DieBadge x={cannon.x} y={cannon.y - h - 12} value={shot.cannonRoll} />
      ) : (
        mine && <RollCue x={cannon.x} y={cannon.y - h - 12} />
      )}
      {mine && (
        <text
          x={cannon.x}
          y={cannon.y + 16}
          textAnchor="middle"
          fontSize={11}
          fontWeight={700}
          fill={C['fight.kill']}
          stroke={C['fight.outline']}
          strokeWidth={3}
          paintOrder="stroke"
          pointerEvents="none"
        >
          Click to fire
        </text>
      )}
    </g>
  );
};

/** One victim on the board: its sprite, the owner's die seat, and the click
 *  target that rolls its dodge die. */
const VictimSeat: React.FC<{
  victim: CannonShotVictim;
  center: PixelCoord;
  cannon: PixelCoord;
  color: string;
  mine: boolean;
  onRoll: () => void;
}> = ({ victim, center, cannon, color, mine, onRoll }) => {
  const { injured, stationed } = victim.atFire ?? { injured: false, stationed: false };
  const art =
    victim.type === 'cannon'
      ? stationed
        ? CANNON_STATIONED_ART
        : CANNON_UNSTATIONED_ART
      : injured
        ? INJURED_SOLDIER_ART
        : SOLDIER_ART;
  const scale = (TROOP_R * ARENA_TROOP_SCALE) / TROOP_ART.soldier.h;
  const base = victim.type === 'cannon' ? TROOP_ART.cannonStationed : TROOP_ART.soldier;
  const w = base.w * scale;
  const h = base.h * scale;
  const facesCannon = center.x < cannon.x;
  return (
    <g style={{ cursor: mine ? 'pointer' : undefined }} onClick={mine ? onRoll : undefined}>
      {mine && (
        <rect
          x={center.x - w / 2 - 4}
          y={center.y - h - 4}
          width={w + 8}
          height={h + 8}
          rx={6}
          fill="transparent"
          pointerEvents="all"
        />
      )}
      <TintedSprite
        art={art}
        color={color}
        x={center.x - w / 2}
        y={center.y - h}
        width={w}
        height={h}
        transform={facesCannon ? undefined : `translate(${2 * center.x}, 0) scale(-1, 1)`}
        pointerEvents="none"
      />
      {victim.roll !== null ? (
        <DieBadge x={center.x} y={center.y - h - 12} value={victim.roll} />
      ) : (
        mine && <RollCue x={center.x} y={center.y - h - 12} />
      )}
      {mine && (
        <text
          x={center.x}
          y={center.y + 16}
          textAnchor="middle"
          fontSize={11}
          fontWeight={700}
          fill={C['fight.kill']}
          stroke={C['fight.outline']}
          strokeWidth={3}
          paintOrder="stroke"
          pointerEvents="none"
        >
          Click to dodge
        </text>
      )}
    </g>
  );
};

/** A rolled die value as a dark disc with the number. */
const DieBadge: React.FC<{ x: number; y: number; value: number }> = ({ x, y, value }) => (
  <g pointerEvents="none">
    <circle cx={x} cy={y} r={11} fill={C['fight.badge']} stroke={C['fight.panelEdge']} strokeWidth={1.5} />
    <text
      x={x}
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={13}
      fontWeight={700}
      fill={C['white']}
    >
      {value}
    </text>
  </g>
);

/** The bobbing "click me" cue above a seat the viewer owes. */
const RollCue: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <text
    x={x}
    y={y}
    textAnchor="middle"
    dominantBaseline="central"
    fontSize={20}
    pointerEvents="none"
    className="pointer-finger select-none"
    style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.45))' }}
  >
    👆
  </text>
);

/** The pending side panel: whose dice are owed, and the click cues. */
const RollingPanel: React.FC<{
  shot: CannonDuelShot;
  me: string | undefined;
  onFire: () => void;
  onRoll: (soldierId: string) => void;
}> = ({ shot, me, onFire, onRoll }) => {
  const cannonOwed = shot.shooterName === me && shot.cannonRoll === null;
  const myVictims = shot.victims.filter((v) => v.ownerName === me && v.roll === null);
  const waitingOn = [
    ...(shot.cannonRoll === null ? [shot.shooterName] : []),
    ...shot.victims.filter((v) => v.roll === null).map((v) => v.ownerName),
  ];
  return (
    <>
      <div className="rounded-lg bg-canvas-sunken border border-ink-faint/40 px-3 py-2">
        <div className="text-[12px] font-bold text-ink-soft mb-1">The dice</div>
        <div className="flex flex-col gap-1.5">
          <DieRow
            label={`${shot.shooterName}'s cannon`}
            roll={shot.cannonRoll}
            owed={cannonOwed}
            onRoll={onFire}
          />
          {shot.victims.map((v) => (
            <DieRow
              key={v.soldierId}
              label={`${v.ownerName}'s ${v.type === 'cannon' ? 'cannon' : 'soldier'}`}
              roll={v.roll}
              owed={v.ownerName === me && v.roll === null}
              onRoll={() => onRoll(v.soldierId)}
            />
          ))}
        </div>
      </div>
      {cannonOwed || myVictims.length > 0 ? (
        <div className="rounded-lg bg-gold-pale border-2 border-gold px-3 py-2 text-gold-deep attention-ring">
          <div className="text-[14px] font-bold">
            <GameIcon name="dice" size={14} className="inline -mt-0.5" /> Your roll
          </div>
          <div className="text-[12px]">
            {cannonOwed && myVictims.length > 0
              ? 'Click the cannon to fire, then click your soldiers to dodge.'
              : cannonOwed
                ? 'Click the cannon on the board to roll its die and fire.'
                : 'Click your soldier on the board to roll its dodge die.'}
          </div>
        </div>
      ) : (
        <div className="rounded-lg bg-canvas-sunken border border-ink-faint/40 px-3 py-2 text-[13px] text-ink-soft">
          Waiting for {[...new Set(waitingOn)].join(', ')} to roll…
        </div>
      )}
      <p className="m-0 text-[12px] text-ink-faint">
        The cannon wins ties; a margin of 2+ destroys.
      </p>
    </>
  );
};

/** The resolved side panel: the dice readout, the verdict, and Continue. */
const ResolvedPanel: React.FC<{
  shot: CannonDuelShot;
  me: string | undefined;
  reduce: boolean;
  onContinue: () => void;
}> = ({ shot, me, reduce, onContinue }) => {
  const banner = bannerFor(shot);
  return (
    <>
      <div className="rounded-lg bg-canvas-sunken border border-ink-faint/40 px-3 py-2">
        <div className="text-[12px] font-bold text-ink-soft mb-1">The dice</div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-ink-soft">{shot.shooterName}'s cannon</span>
            <span className="text-[14px] font-bold text-ink">{shot.cannonRoll}</span>
          </div>
          {shot.victims.map((v) => (
            <div key={v.soldierId} className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-ink-soft">
                {v.ownerName}'s {v.type === 'cannon' ? 'cannon' : 'soldier'}
              </span>
              <span className="flex items-center gap-2">
                <span className="text-[14px] font-bold text-ink">{v.roll}</span>
                {v.outcome && (
                  <span
                    className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                      v.outcome === 'kill'
                        ? 'bg-clay-pale text-clay'
                        : v.outcome === 'injure'
                          ? 'bg-gold-pale text-gold-deep'
                          : 'bg-moss-pale text-moss'
                    }`}
                  >
                    {v.outcome === 'miss' ? 'dodged' : v.outcome}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
      {banner && (
        <div className={`text-center rounded-md py-1.5 font-extrabold text-[15px] ${banner.cls}`}>
          {banner.text}
        </div>
      )}
      {shot.shooterName === me ? (
        <Button
          onClick={onContinue}
          className="w-full !bg-sky !text-white !font-semibold hover:!bg-sky-soft"
        >
          Continue
        </Button>
      ) : (
        <p className="m-0 text-[13px] text-ink-faint text-center italic">
          Waiting for {shot.shooterName} to continue…
        </p>
      )}
      {reduce && (
        <p className="m-0 text-[12px] text-ink-faint text-center">
          Reduced motion: the replay is skipped — the dice above are the result.
        </p>
      )}
    </>
  );
};

/** The overall verdict banner for a resolved duel. */
function bannerFor(shot: CannonDuelShot): { text: string; cls: string } | null {
  const outcomes = shot.victims.map((v) => v.outcome);
  if (outcomes.some((o) => o === null)) return null;
  if (outcomes.every((o) => o === 'miss'))
    return { text: 'DODGED — the defenders rolled higher', cls: 'bg-moss-pale text-moss' };
  if (outcomes.every((o) => o === 'kill'))
    return { text: 'DESTROYED', cls: 'bg-clay-pale text-clay' };
  if (shot.victims.length === 1) {
    const o = outcomes[0];
    return o === 'kill'
      ? { text: 'DESTROYED', cls: 'bg-clay-pale text-clay' }
      : o === 'injure'
        ? { text: 'INJURED', cls: 'bg-gold-pale text-gold-deep' }
        : { text: 'DODGED — the defender rolled higher', cls: 'bg-moss-pale text-moss' };
  }
  return { text: 'HIT — see each soldier', cls: 'bg-gold-pale text-gold-deep' };
}

/** One owed/landed die row in the side panel. */
const DieRow: React.FC<{
  label: string;
  roll: number | null;
  owed: boolean;
  onRoll: () => void;
}> = ({ label, roll, owed, onRoll }) => (
  <div className="flex items-center justify-between gap-2">
    <span className="text-[12px] text-ink-soft">{label}</span>
    {roll !== null ? (
      <span className="text-[14px] font-bold text-ink">{roll}</span>
    ) : owed ? (
      <Button
        variant="unstyled"
        onClick={onRoll}
        className="rounded-full border-2 border-sky grid place-items-center text-sky font-bold animate-pulse hover:bg-sky-pale"
        style={{ width: 28, height: 28, fontSize: 14 }}
        aria-label={`Roll ${label}'s die`}
      >
        ?
      </Button>
    ) : (
      <span
        className="rounded-full border-2 border-dashed border-ink-faint/50 grid place-items-center text-ink-faint font-bold"
        style={{ width: 28, height: 28, fontSize: 14 }}
      >
        ?
      </span>
    )}
  </div>
);

/** The wall-shot panel: pending die for a Single shot, banners once resolved,
 *  dismissed by the shooter. */
const WallShotPanel: React.FC<{
  shot: CannonWallShot;
  me: string | undefined;
  onContinue: () => void;
}> = ({ shot, me, onContinue }) => {
  const pending = !shot.explosive && shot.roll === null;
  const isShooter = shot.shooterName === me;
  const resolved = shot.explosive || shot.roll !== null;
  const dismissed = shot.dismissed === true;
  const banner = shot.explosive
    ? { text: 'EXPLOSIVE SHOT — the wall falls', cls: 'bg-gold-pale text-gold-deep' }
    : shot.breached
      ? { text: 'BREACHED — the wall falls', cls: 'bg-clay-pale text-clay' }
      : { text: 'HELD — the wall stands', cls: 'bg-moss-pale text-moss' };

  return (
    <div className="fixed inset-0 z-[81] bg-black/50 flex items-center justify-center p-4">
      <div className="bg-canvas-raised rounded-xl shadow-pop w-full max-w-[440px] p-5 flex flex-col gap-3">
        <div className="flex items-center justify-center gap-2">
          <SideName name={shot.shooterName} you={isShooter} />
          <GameIcon name="wall" size={18} className="text-ink-faint" />
          <SideName name={shot.wallOwnerName} you={shot.wallOwnerName === me} align="right" />
        </div>
        <div className="flex items-center justify-center gap-6 rounded-lg bg-canvas-sunken border border-ink-faint/40 px-4 py-3">
          <div className="flex flex-col items-center gap-1">
            <GameIcon name="cannon" size={48} className="text-ink-soft" />
            <span className="text-[11px] font-semibold text-ink-soft">Cannon</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <GameIcon name="wall" size={48} className={shot.breached ? 'text-clay-soft' : 'text-ink-faint'} />
            <span className="text-[11px] font-semibold text-ink-soft">Wall</span>
          </div>
        </div>
        {!shot.explosive && (
          <div className="flex flex-col items-center gap-1">
            <span className="text-[10px] uppercase tracking-wide text-ink-faint font-semibold">
              Needs {shot.threshold}+
            </span>
            {shot.roll !== null ? (
              <span className="w-12 h-12 rounded-full bg-canvas-raised border-2 border-ink-faint/50 grid place-items-center text-xl font-bold text-ink">
                {shot.roll}
              </span>
            ) : (
              <span className="w-12 h-12 rounded-full border-2 border-dashed border-ink-faint/50 grid place-items-center text-ink-faint text-xl font-bold">
                ?
              </span>
            )}
          </div>
        )}
        {resolved && (
          <div className={`text-center rounded-md py-1.5 font-extrabold text-[15px] ${banner.cls}`}>
            {banner.text}
          </div>
        )}
        {pending &&
          (isShooter ? (
            <p className="m-0 text-[13px] text-ink-soft text-center">
              Roll {shot.threshold}+ to breach {shot.wallOwnerName}&rsquo;s wall.
            </p>
          ) : (
            <p className="m-0 text-[13px] text-ink-faint text-center italic">
              Waiting for {shot.shooterName} to roll the breach die…
            </p>
          ))}
        {resolved && !dismissed && isShooter && (
          <Button
            onClick={onContinue}
            className="w-full !bg-sky !text-white !font-semibold hover:!bg-sky-soft"
          >
            Continue
          </Button>
        )}
        {resolved && !dismissed && !isShooter && (
          <p className="m-0 text-[13px] text-ink-faint text-center italic">
            Waiting for {shot.shooterName} to continue…
          </p>
        )}
      </div>
    </div>
  );
};