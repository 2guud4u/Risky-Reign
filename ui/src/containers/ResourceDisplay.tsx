import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { canBuyDevelopmentCard, pendingBlock, playableDevCardIndexes, DevelopmentCardPrice, DEVELOPMENT_CARD_META, RESOURCES, ResourceKey } from 'common';
import { useGameState } from '../contexts/GameContext';
import { useSocket } from '../contexts/SocketContext';
import { DEV_CARD_ICONS, RESOURCE_ICONS } from '../utils/resourceIcons';
import { POP_SPRING } from '../constants';
import GameIcon from '../components/ui/GameIcon';
import Button from '../components/ui/Button';
import { PriceText, priceLabel } from '../utils/price';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { C } from '../theme';

/**
 * One fanned resource card. The card body is keyed by count, so every count
 * change replays its entrance: cards spring up into the fan when the count
 * rises (roll, steal, trade) and settle back in when it drops (spending,
 * discarding). On first mount the fan deals in left to right (`delay`).
 */
const ResourceCard: React.FC<{
  resource: ResourceKey;
  count: number;
  tilt: number;
  delay: number;
}> = ({ resource, count, tilt, delay }) => {
  const reduce = useReducedMotion();
  const prevCount = useRef(count);
  const delta = count - prevCount.current;
  useEffect(() => { prevCount.current = count; }, [count]);

  const initial = reduce ? false : delta > 0
    ? { y: 16, scale: 1.1, opacity: 0.4 }
    : delta < 0
      ? { y: -8, scale: 0.9 }
      : { y: 26, scale: 0.9, opacity: 0 };

  return (
    <motion.div
      key={count}
      initial={initial}
      animate={{
        y: 0, scale: 1, opacity: 1,
        // Deal stagger belongs to the entrance only, not the hover lift.
        ...(delta === 0 && !reduce ? { transition: { ...POP_SPRING, delay: delay / 1000 } } : null),
      }}
      // Same 6px lift the dev cards get from `hover:-translate-y-1.5`; a
      // motion element's inline transform can't be overridden by classes.
      whileHover={reduce ? undefined : { y: -6 }}
      transition={POP_SPRING}
      className="flex flex-col items-center justify-center w-[52px] h-[74px] rounded-lg border-2 border-ink-faint/45 bg-canvas-raised shadow-card -ml-3.5 first:ml-0"
      data-resource-card={resource}
      style={{ rotate: tilt, transformOrigin: 'bottom center' }}
      title={`${resource}: ${count}`}
    >
      <span className="text-ink leading-none">
        <GameIcon name={RESOURCE_ICONS[resource]} size={24} />
      </span>
      <span className="mt-1 px-1.5 py-px rounded-md bg-ink text-white text-xs font-extrabold leading-tight">
        {count}
      </span>
    </motion.div>
  );
};

/**
 * The current player's hand tray: resources, playable development cards,
 * and the two-step Buy tile. Phones start collapsed to a pull-tab.
 */
const ResourceDisplay: React.FC = () => {
  const { gameRoom, currentPlayer } = useGameState();
  const { drawDevelopmentCard, playDevelopmentCard } = useSocket();
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  );
  const [choice, setChoice] = useState<{ hand: string; item: 'buy' | number } | null>(null);
  const me = currentPlayer;
  // A battle, cannon shot or wall gate draws its own bottom bar over the
  // board; the hand tray steps aside so the two never stack.
  const combatOpen = !!gameRoom && (gameRoom.battleState !== null || gameRoom.cannonShot !== null || gameRoom.wallGate !== null);
  const hidden = collapsed || combatOpen;
  if (!gameRoom || !me) return null;

  const turn = gameRoom.turnState;
  const canAct = gameRoom.gameStatus === 'playing' && !me.eliminated;
  const isMyTurn = canAct && turn.player === me.name;
  // Playing a Knight from the board can shift card indexes. Only confirm a
  // card still in the hand it was selected from.
  const hand = JSON.stringify([gameRoom.id, turn.phase, turn.player, me.developmentCards, me.devCardsBoughtThisTurn]);
  const open = choice?.hand === hand ? choice.item : null;
  const buyOpen = open === 'buy';
  const buyCheck = canAct
    ? canBuyDevelopmentCard(turn, me)
    : { allowed: false, reason: 'You cannot buy cards now' };
  const playBlock = pendingBlock(gameRoom, me.name, 'playDevelopmentCard');
  const playableIndexes = playableDevCardIndexes(me);

  return (
    <div
      data-resource-section="true"
      aria-hidden={hidden}
      className={`fixed left-1/2 -translate-x-1/2 bottom-0 z-20 transition-transform duration-200 ${
        hidden ? 'translate-y-full' : ''
      }`}
    >
      {/* Pull tab: phones start collapsed so the board keeps the height.
          Hidden while a combat bar owns the bottom of the screen. */}
      {!combatOpen && (
        <Button
          variant="unstyled"
          onClick={() => {
            setCollapsed(!collapsed);
            setChoice(null);
          }}
          aria-label={collapsed ? 'Show your hand' : 'Hide your hand'}
          title={collapsed ? 'Show your hand' : 'Hide your hand'}
          className="absolute bottom-full left-1/2 -translate-x-1/2 w-16 h-7 rounded-t-lg bg-canvas-raised border border-b-0 border-ink-faint/40 text-ink-faint shadow-card hover:text-ink"
        >
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </Button>
      )}

      {/* Wood tray: warm brown base + horizontal grain + knots. */}
      <div
        className="relative flex items-end gap-4 px-4 pt-2.5 pb-2 rounded-t-2xl"
        style={{
          background:
            'radial-gradient(ellipse 10px 26px at 22% 40%, rgba(70,40,15,.4), transparent 60%),' +
            'radial-gradient(ellipse 8px 20px at 74% 60%, rgba(70,40,15,.3), transparent 60%),' +
            'repeating-linear-gradient(to bottom, rgba(0,0,0,.10) 0 1px, transparent 1px 9px),' +
            `linear-gradient(to bottom, ${C['wood.from']}, ${C['wood.to']})`,
          boxShadow: 'var(--tw-shadow, 0 4px 12px rgba(45,37,32,.12)), inset 0 2px 0 rgba(255,255,255,.15)',
        }}
      >
        {/* Resource cards, fanned like a physical hand: dealt in left to
            right, springing up when a count rises and dipping when it drops. */}
        <div className="flex items-end" data-resource-cards="true">
          {RESOURCES.map((resource, i) => (
            <ResourceCard
              key={resource}
              resource={resource}
              count={me.resources[resource] ?? 0}
              tilt={i % 2 === 0 ? -4 : 4}
              delay={i * 60}
            />
          ))}
        </div>

        <div className="self-stretch w-px my-1 bg-canvas-raised/20" />

        {/* Dev cards: tap a playable card to reveal its Play chip. */}
        <div className="flex items-end gap-1.5">
          {me.developmentCards.length === 0 && (
            <div className="w-14 h-[68px] flex items-center justify-center rounded-lg border-2 border-dashed border-white/40 text-xs text-white/70 text-center px-1">
              No dev cards
            </div>
          )}
          {me.developmentCards.map((card, i) => {
            const meta = DEVELOPMENT_CARD_META[card];
            const lockedThisTurn = !playableIndexes.includes(i);
            const playable = isMyTurn && !lockedThisTurn && !playBlock;
            const selected = open === i;
            return (
              <Button
                key={`${card}-${i}`}
                variant="unstyled"
                disabled={!playable}
                onClick={() => {
                  if (selected) {
                    playDevelopmentCard(i);
                    setChoice(null);
                    return;
                  }
                  setChoice({ hand, item: i });
                }}
                title={`${meta.label}${lockedThisTurn ? ' — playable next turn' : playBlock ? ` — ${playBlock}` : playable ? ' — tap to select, tap again to play' : ''}`}
                className={`relative flex flex-col items-center justify-center w-14 h-[68px] rounded-lg border-2 shadow-card transition-transform ${
                  selected ? '-translate-y-2 ring-2 ring-gold' : ''
                } ${lockedThisTurn ? 'opacity-50' : 'hover:-translate-y-1.5'} bg-gold-pale border-gold-soft`}
              >
                {selected && playable && (
                  <span className="absolute -top-5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-gold-deep text-white text-2xs font-extrabold whitespace-nowrap pointer-events-none">
                    Play
                  </span>
                )}
                <GameIcon name={DEV_CARD_ICONS[card]} size={22} />
                <span className="mt-0.5 text-2xs font-bold text-gold-deep">{meta.label}</span>
              </Button>
            );
          })}
          {/* Buy tile: first tap expands to the cost + confirm; second buys. */}
          <Button
            variant="unstyled"
            onClick={() => {
              if (!buyOpen) {
                setChoice({ hand, item: 'buy' });
                return;
              }
              setChoice(null);
              if (buyCheck.allowed) drawDevelopmentCard();
            }}
            aria-expanded={buyOpen}
            aria-label={buyOpen && buyCheck.allowed ? 'Confirm: Buy development card' : 'Buy development card'}
            title={buyOpen ? (buyCheck.allowed ? `Buy for ${priceLabel(DevelopmentCardPrice)} — tap again` : buyCheck.reason ?? "Can't buy") : `Buy a development card (${priceLabel(DevelopmentCardPrice)})`}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border-2 text-xs font-bold transition-[background-color,border-color,color] duration-fast ${
              buyOpen ? 'w-auto px-2 h-[68px]' : 'w-14 h-[68px]'
            } ${
              buyOpen
                ? buyCheck.allowed
                  ? 'bg-gold border-gold-deep text-white border-solid'
                  : 'bg-canvas-raised/80 border-ink-faint/50 border-dashed text-ink-soft'
                : 'border-dashed border-white/60 text-white/85 cursor-pointer hover:bg-canvas-raised/10'
            }`}
          >
            {buyOpen ? (
              buyCheck.allowed ? (
                <>
                  <span><PriceText price={DevelopmentCardPrice} size={12} /></span>
                  <span className="text-2xs opacity-90">tap to buy</span>
                </>
              ) : (
                <span className="text-2xs leading-tight text-center px-1 max-w-[140px]">
                  {buyCheck.reason ?? "Can't buy"}
                </span>
              )
            ) : (
              <>
                <span className="leading-none"><GameIcon name="cards" size={18} /></span>
                <span>Buy card</span>
              </>
            )}
          </Button>
        </div>

        {/* Free roads from a played Road Building card — pinned above the tray's right edge. */}
        {me.freeRoadsLeft > 0 && (
          <div
            className="absolute bottom-full right-3 mb-1.5 px-2 py-0.5 rounded-md bg-canvas-raised text-xs font-extrabold text-moss shadow-card"
            title="Free roads from Road Building card"
          >
            <GameIcon name="road" size={12} className="inline -mt-0.5" /> {me.freeRoadsLeft} free road{me.freeRoadsLeft > 1 ? 's' : ''}
          </div>
        )}
      </div>
    </div>
  );
};

export default ResourceDisplay;
