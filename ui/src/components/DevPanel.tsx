import React, { useMemo, useState } from 'react';
import { DevSpawnPayload, PublicPlayer, RESOURCES, ResourceKey } from 'common';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import Button from '../components/ui/Button';
import GameIcon, { IconName } from '../components/ui/GameIcon';
import Stepper from '../components/ui/Stepper';
import { Wrench } from 'lucide-react';

/**
 * Dev-tools panel (dev mode only — Game gates rendering on
 * `gameRoom.devMode` and a seat). Two halves:
 *
 *  - Board spawn: pick an action, then click a vertex/edge on the board.
 *    The armed action lives in `Game` (passed down as `armed`/`setArmed`)
 *    because BoardView owns the clicks.
 *  - Player state: additive grants (resources / dev cards / VP) that fire
 *    immediately — no board click needed.
 */

/** What the next board click does. `vertexId` on soldier-remove remembers
 *  which vertex was clicked so the soldier picker can list its occupants. */
export type DevArmed =
  | { kind: 'place'; what: 'settlement' | 'city' | 'ship' | 'soldier' }
  | { kind: 'place'; what: 'road' }
  | { kind: 'remove'; what: 'settlement' | 'road' | 'ship' }
  | { kind: 'remove'; what: 'soldier'; vertexId?: string }
  | null;

/** Soldier spawn options carried alongside the armed soldier-place. */
export interface SoldierOpts {
  soldierType: 'infantry' | 'cannon';
  injured: boolean;
  stationed: boolean;
  aboardShipId: string | null;
}

const RESOURCE_ICON: Record<ResourceKey, IconName> = {
  Wood: 'wood',
  Brick: 'brick',
  Sheep: 'sheep',
  Wheat: 'wheat',
  Ore: 'ore',
};

export const SOLDIER_DEFAULTS: SoldierOpts = {
  soldierType: 'infantry',
  injured: false,
  stationed: true,
  aboardShipId: null,
};

const DEV_CARD_TYPES = ['knight', 'road_building', 'year_of_plenty', 'monopoly', 'victory_point'] as const;

const placeLabel = (armed: NonNullable<DevArmed>): string => {
  switch (armed.what) {
    case 'settlement':
      return 'Click a vertex: settlement';
    case 'city':
      return 'Click a vertex: city';
    case 'road':
      return 'Click an edge: road';
    case 'ship':
      return 'Click a vertex: ship';
    case 'soldier':
      return 'Click a vertex: soldier';
  }
};

const removeLabel = (armed: NonNullable<DevArmed>): string => {
  switch (armed.what) {
    case 'settlement':
      return 'Click a settlement vertex';
    case 'road':
      return 'Click a road edge';
    case 'ship':
      return 'Click a ship vertex';
    case 'soldier':
      return 'Click a vertex to remove your soldier(s)';
    default:
      return '';
  }
};

/** Board clicks translate an armed action into the wire payload. `target.id`
 *  is the resolved piece id for removes (Game looks it up from the clicked
 *  vertex/edge); `soldierOpts` fills soldier-place flags. */
export function devPayloadFor(
  armed: NonNullable<DevArmed>,
  target: { vertexId?: string; edgeId?: string; id?: string },
  soldierOpts: SoldierOpts
): DevSpawnPayload | null {
  if (armed.kind === 'place') {
    if (armed.what === 'road') {
      return target.edgeId ? { kind: 'place', what: 'road', edgeId: target.edgeId } : null;
    }
    if (!target.vertexId) return null;
    if (armed.what === 'soldier') {
      return {
        kind: 'place',
        what: 'soldier',
        vertexId: target.vertexId,
        soldierType: soldierOpts.soldierType,
        injured: soldierOpts.injured,
        stationed: soldierOpts.stationed,
        ...(soldierOpts.aboardShipId ? { aboardShipId: soldierOpts.aboardShipId } : {}),
      };
    }
    return { kind: 'place', what: armed.what, vertexId: target.vertexId };
  }
  // remove
  if (armed.what === 'soldier') {
    return target.vertexId
      ? { kind: 'remove', what: 'soldier', vertexId: target.vertexId }
      : null;
  }
  if (!target.id) return null;
  return { kind: 'remove', what: armed.what, id: target.id };
}

interface DevPanelProps {
  open: boolean;
  onClose: () => void;
  armed: DevArmed;
  setArmed: (a: DevArmed) => void;
  /** Soldier spawn options — lifted to Game so board clicks can read them. */
  soldierOpts: SoldierOpts;
  setSoldierOpts: (o: SoldierOpts) => void;
}

/** Chip-button class shared by every toggle in the panel. */
const chipCls = (active: boolean) =>
  `px-2.5 py-1.5 rounded-md border text-[13px] font-semibold cursor-pointer transition-colors ${
    active
      ? 'border-sky bg-sky-pale text-ink'
      : 'border-ink-faint/40 bg-canvas-raised text-ink-soft hover:border-sky'
  }`;

/** Same board action picked twice disarms — except remove-soldier, which
 *  keeps its vertexId so the picker can list that vertex's soldiers. */
const sameAction = (a: NonNullable<DevArmed>, b: NonNullable<DevArmed>) =>
  a.kind === b.kind && a.what === b.what;

const DevPanel: React.FC<DevPanelProps> = ({ open, onClose, armed, setArmed, soldierOpts, setSoldierOpts }) => {
  const { gameRoom, currentPlayer } = useGameState();

  const { devSpawn } = useSocket();
  const board = gameRoom?.board ?? null;

  const [grantPlayer, setGrantPlayer] = useState<string>('');
  const [grantAmount, setGrantAmount] = useState(1);
  const [grantCard, setGrantCard] = useState<string>('knight');

  const players = gameRoom?.players ?? [];
  const grantTarget = grantPlayer || currentPlayer?.name || '';

  /** Soldiers of mine on the armed remove-vertex (for the picker). */
  const vertexSoldiers = useMemo(() => {
    if (!board || !armed || armed.kind !== 'remove' || armed.what !== 'soldier' || !armed.vertexId) {
      return [];
    }
    return Object.values(board.soldiers).filter(
      (s) => s.vertexId === armed.vertexId && s.owner === currentPlayer?.name
    );
  }, [board, armed, currentPlayer?.name]);

  if (!open || !gameRoom) return null;

  const send = (payload: DevSpawnPayload) => devSpawn(payload);

  /** Pick a board action; picking the armed one again disarms. */
  const toggle = (a: NonNullable<DevArmed>) => setArmed(armed && sameAction(armed, a) ? null : a);

  const placeActions: { key: string; label: string; icon: IconName; armedKey: NonNullable<DevArmed> }[] = [
    { key: 'settlement', label: 'Settlement', icon: 'settlement', armedKey: { kind: 'place', what: 'settlement' } },
    { key: 'city', label: 'City', icon: 'city', armedKey: { kind: 'place', what: 'city' } },
    { key: 'road', label: 'Road', icon: 'road', armedKey: { kind: 'place', what: 'road' } },
    { key: 'soldier', label: 'Soldier', icon: 'recruit', armedKey: { kind: 'place', what: 'soldier' } },
    { key: 'ship', label: 'Ship', icon: 'ship', armedKey: { kind: 'place', what: 'ship' } },
  ];
  const removeActions: { key: string; label: string; icon: IconName; armedKey: NonNullable<DevArmed> }[] = [
    { key: 'settlement', label: 'Settlement', icon: 'settlement', armedKey: { kind: 'remove', what: 'settlement' } },
    { key: 'road', label: 'Road', icon: 'road', armedKey: { kind: 'remove', what: 'road' } },
    { key: 'soldier', label: 'Soldier', icon: 'recruit', armedKey: { kind: 'remove', what: 'soldier' } },
    { key: 'ship', label: 'Ship', icon: 'ship', armedKey: { kind: 'remove', what: 'ship' } },
  ];

  return (
    <div className="fixed top-0 right-0 h-full w-[300px] z-40 flex flex-col bg-canvas-raised border-l-2 border-ink-faint/40 shadow-xl">
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-ink-faint/30">
        <span className="flex items-center gap-1.5 text-[14px] font-bold text-ink">
          <Wrench size={15} className="text-clay" /> Dev panel
        </span>
        <Button variant="unstyled" onClick={onClose} className="text-ink-faint hover:text-ink text-lg leading-none px-1" aria-label="Close dev panel">
          ×
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-4 text-ink">
        {/* Armed status */}
        {armed ? (
          <div className="rounded-md bg-gold-pale border border-gold/40 px-2.5 py-2 text-[13px] font-semibold text-ink">
            {armed.kind === 'place' ? placeLabel(armed) : removeLabel(armed)}
            <Button variant="unstyled" className="ml-2 text-clay underline" onClick={() => setArmed(null)}>
              cancel
            </Button>
          </div>
        ) : (
          <p className="m-0 text-[12px] text-ink-faint">
            Pick an action, then click the board. Spawns ignore rules — no cost, no distance, no turn checks.
          </p>
        )}

        {/* Place */}
        <section>
          <h3 className="m-0 mb-1.5 text-[12px] font-bold uppercase tracking-wide text-ink-faint">Place</h3>
          <div className="flex flex-wrap gap-1.5">
            {placeActions.map((a) => (
              <Button
                key={a.key}
                variant="unstyled"
                className={`${chipCls(!!armed && sameAction(armed, a.armedKey))} flex items-center gap-1`}
                onClick={() => toggle(a.armedKey)}
              >
                <GameIcon name={a.icon} size={13} /> {a.label}
              </Button>
            ))}
          </div>
          {/* Soldier options only matter when soldier-place is armed. */}
          {armed?.kind === 'place' && armed.what === 'soldier' && (
            <div className="mt-2 flex flex-col gap-1.5">
              <div className="flex gap-1.5">
                {(['infantry', 'cannon'] as const).map((t) => (
                  <Button
                    key={t}
                    variant="unstyled"
                    className={chipCls(soldierOpts.soldierType === t)}
                    onClick={() => setSoldierOpts({ ...soldierOpts, soldierType: t })}
                  >
                    {t === 'infantry' ? 'Infantry' : 'Cannon'}
                  </Button>
                ))}
              </div>
              <div className="flex gap-1.5">
                <Button
                  variant="unstyled"
                  className={chipCls(soldierOpts.injured)}
                  onClick={() => setSoldierOpts({ ...soldierOpts, injured: !soldierOpts.injured })}
                >
                  Injured
                </Button>
                <Button
                  variant="unstyled"
                  className={chipCls(soldierOpts.stationed)}
                  onClick={() => setSoldierOpts({ ...soldierOpts, stationed: !soldierOpts.stationed })}
                >
                  Stationed
                </Button>
              </div>
              <select
                className="px-2 py-1.5 rounded-md border border-ink-faint/40 bg-canvas-raised text-[13px]"
                value={soldierOpts.aboardShipId ?? ''}
                onChange={(e) =>
                  setSoldierOpts({ ...soldierOpts, aboardShipId: e.target.value || null })
                }
              >
                <option value="">On foot</option>
                {Object.values(board?.ships ?? {}).map((s) => (
                    <option key={s.id} value={s.id}>
                      Aboard {s.id} @{s.vertexId}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </section>

        {/* Remove */}
        <section>
          <h3 className="m-0 mb-1.5 text-[12px] font-bold uppercase tracking-wide text-ink-faint">Remove</h3>
          <div className="flex flex-wrap gap-1.5">
            {removeActions.map((a) => (
              <Button
                key={a.key}
                variant="unstyled"
                className={`${chipCls(!!armed && sameAction(armed, a.armedKey))} flex items-center gap-1`}
                onClick={() => toggle(a.armedKey)}
              >
                <GameIcon name={a.icon} size={13} /> {a.label}
              </Button>
            ))}
          </div>
          {/* Soldier picker: armed remove-soldier remembered its vertex. */}
          {armed?.kind === 'remove' && armed.what === 'soldier' && armed.vertexId && (
            <div className="mt-2 flex flex-col gap-1">
              <p className="m-0 text-[12px] text-ink-faint">
                Your soldiers on that vertex — pick one, or remove all:
              </p>
              {vertexSoldiers.length === 0 && (
                <p className="m-0 text-[12px] text-clay">None of yours there.</p>
              )}
              {vertexSoldiers.map((s) => (
                <Button
                  key={s.id}
                  variant="unstyled"
                  className="flex items-center justify-between w-full px-2 py-1 rounded-md border border-ink-faint/40 bg-canvas-sunken text-[13px] text-left hover:border-clay"
                  onClick={() => send({ kind: 'remove', what: 'soldier', vertexId: s.vertexId, soldierId: s.id })}
                >
                  <span>
                    {s.type}
                    {s.injured ? ' (injured)' : ''}
                    {s.aboardShipId ? ' (embarked)' : ''}
                  </span>
                  <span className="text-[11px] text-ink-faint">{s.id}</span>
                </Button>
              ))}
              {vertexSoldiers.length > 1 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    send({ kind: 'remove', what: 'soldier', vertexId: armed.vertexId! })
                  }
                  className="!justify-start !text-clay !text-[13px]"
                >
                  Remove all {vertexSoldiers.length} of mine here
                </Button>
              )}
            </div>
          )}
        </section>

        {/* Player state grants */}
        <section>
          <h3 className="m-0 mb-1.5 text-[12px] font-bold uppercase tracking-wide text-ink-faint">
            Player state
          </h3>
          <select
            className="w-full mb-2 px-2 py-1.5 rounded-md border border-ink-faint/40 bg-canvas-raised text-[13px]"
            value={grantTarget}
            onChange={(e) => setGrantPlayer(e.target.value)}
          >
            {players.map((p: PublicPlayer) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {p.name === currentPlayer?.name ? ' (you)' : ''}
              </option>
            ))}
          </select>

          <p className="m-0 mb-1 text-[12px] font-semibold text-ink-soft">Resources</p>
          <div className="flex flex-col gap-1 mb-2">
            {RESOURCES.map((r) => (
              <div key={r} className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[13px]">
                  <GameIcon name={RESOURCE_ICON[r]} size={15} /> {r}
                </span>
                <Stepper
                  size="sm"
                  value={grantAmount}
                  onDecrement={() => setGrantAmount((n) => Math.max(1, n - 1))}
                  onIncrement={() => setGrantAmount((n) => n + 1)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    send({ kind: 'grant', playerName: grantTarget, what: 'resource', key: r, count: grantAmount })
                  }
                  className="!text-[12px] !px-2"
                >
                  +{grantAmount}
                </Button>
              </div>
            ))}
          </div>

          <p className="m-0 mb-1 text-[12px] font-semibold text-ink-soft">Dev cards</p>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {DEV_CARD_TYPES.map((c) => (
              <Button
                key={c}
                variant="unstyled"
                className={chipCls(grantCard === c)}
                onClick={() => setGrantCard(c)}
              >
                {c.replace(/_/g, ' ')}
              </Button>
            ))}
          </div>
          <Button
            size="sm"
            onClick={() =>
              send({ kind: 'grant', playerName: grantTarget, what: 'devCard', card: grantCard, count: grantAmount })
            }
            className="w-full mb-3 !text-[13px]"
          >
            Grant {grantAmount}× {grantCard.replace(/_/g, ' ')}
          </Button>

          <p className="m-0 mb-1 text-[12px] font-semibold text-ink-soft">Victory points</p>
          <div className="flex items-center gap-2">
            <Stepper
              size="sm"
              value={grantAmount}
              onDecrement={() => setGrantAmount((n) => Math.max(1, n - 1))}
              onIncrement={() => setGrantAmount((n) => n + 1)}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                send({ kind: 'grant', playerName: grantTarget, what: 'victoryPoint', count: grantAmount })
              }
              className="!text-[13px]"
            >
              +{grantAmount} VP
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
};

export default DevPanel;
