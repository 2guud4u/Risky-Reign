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
      className="relative flex flex-col items-center justify-center w-[56px] h-[80px] rounded-md border border-ink-faint/60 bg-white shadow-card -ml-4 first:ml-0"
      data-resource-card={resource}
      style={{ rotate: tilt, transformOrigin: 'bottom center' }}
      title={`${resource}: ${count}`}
    >
      {/* Poker-card face: rank-style count top-left, big centered art,
          mirrored count bottom-right. */}
      <span className="absolute top-1 left-1.5 text-sm font-extrabold leading-none text-ink">
        {count}
      </span>
      <span className="flex items-center justify-center w-full h-full pt-1 text-ink leading-none">
        <GameIcon name={RESOURCE_ICONS[resource]} size={30} />
      </span>
      <span className="absolute bottom-1 right-1.5 text-sm font-extrabold leading-none text-ink rotate-180">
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
  // Index of the dev card that just refused a tap (can't be played): drives
  // the one-shot red shake. Bumped per tap so repeat taps replay it.
  const [noShake, setNoShake] = useState<{ index: number; tick: number } | null>(null);
  const me = currentPlayer;
  // A battle, cannon shot or wall gate draws its own bottom bar over the
  // board; the hand tray steps aside so the two never stack.
  const combatOpen = !!gameRoom && (gameRoom.battleState !== null || gameRoom.cannonShot !== null || gameRoom.wallGate !== null);
  const hidden = collapsed || combatOpen;
  const held = gameRoom && me ? RESOURCES.filter((resource) => (me.resources[resource] ?? 0) > 0) : [];
  const devCount = me?.developmentCards.length ?? 0;
  const turn = gameRoom?.turnState;
  const canAct = !!gameRoom && !!me && gameRoom.gameStatus === 'playing' && !me.eliminated;
  const isMyTurn = canAct && turn?.player === me?.name;
  // Playing a Knight from the board can shift card indexes. Only confirm a
  // card still in the hand it was selected from.
  const hand = gameRoom && me && turn ? JSON.stringify([gameRoom.id, turn.phase, turn.player, me.developmentCards, me.devCardsBoughtThisTurn]) : '';
  const open = choice?.hand === hand ? choice.item : null;
  const buyOpen = open === 'buy';
  const buyCheck = canAct && turn && me
    ? canBuyDevelopmentCard(turn, me)
    : { allowed: false, reason: 'You cannot buy cards now' };
  if (!gameRoom || !me || !turn) return null;
  const playBlock = pendingBlock(gameRoom, me.name, 'playDevelopmentCard');
  const playableIndexes = playableDevCardIndexes(me);
  // Midpoint of the card indexes: the fan rotates 5° per step outward from
  // here, so the outer card leans off its vertical centerline by
  // mid * 5°, up to half the fan width on each side.
  const mid = (held.length + devCount) / 2;
  // Symmetric side clearance: 4px focus room plus the outer card's rotation
  // about its bottom center — 8px when Buy alone, growing as cards join.
  const fanClearance = 4 + Math.ceil(80 * Math.sin(mid * 5 * Math.PI / 180));
  // Cap the tray so the toggle keeps its lane and the opposite corner menu
  // stays reachable on narrow boards.
  const handCap = 'calc(100vw - 2 * (4.5rem + max(env(safe-area-inset-left), env(safe-area-inset-right))))';

  return (
    <div
      className="fixed left-1/2 -translate-x-1/2 bottom-0 z-20 w-max pointer-events-none"
      style={{ maxWidth: handCap }}
    >
      {/* Pull tab: outside the sliding region, so it stays put when the hand
          hides. Beside the Buy card while open; pinned to the bottom center
          (above the safe inset) while hidden. Margin offsets rather than a
          transform, so the shared button transition never slides the hit
          target across the board. Hidden while a combat bar owns the
          bottom of the screen. */}
      {!combatOpen && (
        <Button
          variant="unstyled"
          data-hand-pull-tab="true"
          onClick={() => {
            setCollapsed(!collapsed);
            setChoice(null);
          }}
          aria-label={collapsed ? 'Show your hand' : 'Hide your hand'}
          title={collapsed ? 'Show your hand' : 'Hide your hand'}
          aria-controls="resource-hand"
          aria-expanded={!collapsed}
          className={`absolute z-10 pointer-events-auto size-8 pointer-coarse:size-11 rounded-full bg-canvas-raised border border-ink-faint/40 shadow-card text-ink-soft hover:text-ink ${
            collapsed
              ? 'left-1/2 -ml-4 pointer-coarse:-ml-[22px] bottom-[max(0.75rem,env(safe-area-inset-bottom))]'
              : 'left-full ml-1 pointer-coarse:bottom-[18px] bottom-6'
          }`}
        >
          {collapsed ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </Button>
      )}

      {/* Sliding region: the whole hand slides out together while the
          toggle stays put. The scroll wrapper is inert when hidden so a
          focused card can't be tabbed into offscreen; it scrolls wide
          hands instead of shrinking them. pt-10/-mt-10 buys the raised
          Play label 40px of headroom. */}
      <div
        className={`w-full overflow-x-auto overscroll-x-contain pt-10 -mt-10 [scrollbar-width:none] transition-transform duration-200 motion-reduce:duration-0 ${
          hidden ? 'translate-y-full' : 'pointer-events-auto'
        }`}
        {...{ inert: hidden }}
      >
      {/* The hand: one fan of poker cards held over the board — no tray.
          Resource cards (white faces, corner indices) then development
          cards, each tilted progressively outward from the center so the
          whole hand reads as a real grip. Resources you don't hold are not
          dealt; dev cards render one per card held (two Knights = two). */}
      <div
        id="resource-hand"
        className="relative flex w-max shrink-0 items-end"
        style={{ paddingInline: fanClearance }}
        data-resource-cards="true"
        data-resource-section="true"
        aria-hidden={hidden}
        {...{ inert: hidden }}
      >
        {(() => {
          // The Buy card is the last card of the hand: a card back that
          // flips to the cost + confirm on first tap, buys on the second.
          let index = 0;
          const cards: React.ReactNode[] = [];
          for (const resource of held) {
            cards.push(
              <ResourceCard
                key={resource}
                resource={resource}
                count={me.resources[resource] ?? 0}
                tilt={(index - mid) * 5}
                delay={index * 60}
              />,
            );
            index++;
          }
          for (let i = 0; i < devCount; i++) {
            const card = me.developmentCards[i];
            const meta = DEVELOPMENT_CARD_META[card];
            const lockedThisTurn = !playableIndexes.includes(i);
            const playable = isMyTurn && !lockedThisTurn && !playBlock;
            const selected = open === i;
            cards.push(
              <Button
                key={`${card}-${i}`}
                variant="unstyled"
                // Not disabled: a card you can't play yet must still answer a
                // tap with the red shake, so it stays clickable and explains
                // itself through the animation.
                onClick={() => {
                  if (!playable) {
                    setNoShake({ index: i, tick: (noShake?.tick ?? 0) + 1 });
                    return;
                  }
                  if (selected) {
                    playDevelopmentCard(i);
                    setChoice(null);
                    return;
                  }
                  setChoice({ hand, item: i });
                }}
                title={`${meta.label}${lockedThisTurn ? ' — playable next turn' : playBlock ? ` — ${playBlock}` : playable ? ' — tap to select, tap again to play' : ''}`}
                className={`relative flex flex-col items-center justify-center w-[56px] h-[80px] rounded-md border bg-white shadow-card transition-transform -ml-4 first:ml-0 ${
                  selected ? '-translate-y-2 ring-2 ring-gold' : ''
                } hover:-translate-y-1.5 border-gold-soft ${noShake?.index === i ? 'card-no' : ''}`}
                style={{ rotate: `${(index - mid) * 5}deg`, transformOrigin: 'bottom center' }}
                onAnimationEnd={() => setNoShake((s) => (s?.index === i ? null : s))}
              >
                {selected && playable && (
                  <span className="absolute -top-5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-gold-deep text-ink text-2xs font-extrabold whitespace-nowrap pointer-events-none">
                    Play
                  </span>
                )}
                {/* Poker-card face: corner rank mark, centered art,
                    mirrored bottom-right rank mark. */}
                <span className="absolute top-1 left-1.5 text-2xs font-extrabold leading-none text-gold-deep">
                  {meta.label.charAt(0)}
                </span>
                <span className="flex items-center justify-center w-full h-full pt-1 text-ink leading-none">
                  <GameIcon name={DEV_CARD_ICONS[card]} size={28} />
                </span>
                <span className="absolute bottom-1 right-1.5 text-2xs font-extrabold leading-none text-gold-deep rotate-180">
                  {meta.label.charAt(0)}
                </span>
              </Button>,
            );
            index++;
          }
          // Buy card: full-size card back, last in the fan.
          cards.push(
            <Button
              key="buy"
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
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-md border text-xs font-bold transition-[background-color,border-color,color,width] duration-fast -ml-4 first:ml-0 ${
                buyOpen ? 'w-auto px-2 h-[80px]' : 'w-[56px] h-[80px]'
              } ${
                buyOpen
                  ? buyCheck.allowed
                    ? 'bg-gold border-gold-deep text-ink border-solid shadow-card'
                    : 'bg-white border-ink-faint/60 border-dashed text-ink-soft shadow-card'
                  : // Card back: gold-pale face, inner frame + corner pips,
                    // the printed back of a playing card.
                    'bg-gold-pale border-gold-soft border-solid shadow-card cursor-pointer hover:-translate-y-1.5'
              }`}
              style={{ rotate: `${(index - mid) * 5}deg`, transformOrigin: 'bottom center' }}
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
                  {/* The buy card's face is one big plus: add a card to your
                      hand. Corner pips echo it at the indices. */}
                  <span className="absolute inset-1 rounded-sm border border-gold-soft/70 pointer-events-none" />
                  <span className="absolute top-1 left-1.5 text-2xs font-extrabold text-gold-deep leading-none">+</span>
                  <span className="absolute bottom-1 right-1.5 text-2xs font-extrabold text-gold-deep leading-none rotate-180">+</span>
                  <span className="flex items-center justify-center w-full h-full text-gold-deep leading-none" aria-hidden>
                    <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
                      <path d="M13 3v20M3 13h20" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
                    </svg>
                  </span>
                </>
              )}
            </Button>,
          );
          return cards;
        })()}
      </div>
      </div>

      {/* Free roads from a played Road Building card — pinned above the
          hand's right edge. */}
      {me.freeRoadsLeft > 0 && !hidden && (
        <div
          className="absolute bottom-full right-3 mb-1.5 px-2 py-0.5 rounded-md bg-canvas-raised text-xs font-extrabold text-moss shadow-card"
          title="Free roads from Road Building card"
        >
          <GameIcon name="road" size={12} className="inline -mt-0.5" /> {me.freeRoadsLeft} free road{me.freeRoadsLeft > 1 ? 's' : ''}
        </div>
      )}
    </div>
  );
};

export default ResourceDisplay;
