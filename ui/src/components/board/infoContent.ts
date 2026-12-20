import {
  ADMIRAL_MIN,
  ADMIRAL_VP,
  BONUS_VP,
  CANNON_WALL_HIT,
  CONQUEROR_MIN,
  WARMONGER_MIN,
  WARMONGER_VP,
  CannonUpgradePrice,
  CityPrice,
  DEVELOPMENT_CARD_DISTRIBUTION,
  DEVELOPMENT_CARD_META,
  DevelopmentCardPrice,
  DevelopmentCardType,
  ExplosiveShotPrice,
  GREAT_WALL_HIT,
  GREAT_WALL_MIN,
  GREAT_WALL_VP,
  HealSoldierAmount,
  HealSoldierResources,
  LARGEST_ARMY_MIN,
  LONGEST_ROAD_MIN,
  MAX_PER_ROUND,
  MAX_SHIPS_PER_VERTEX,
  Price,
  RESOURCES,
  ResourceKey,
  RoadPrice,
  SHIP_CAPACITY,
  SettlementPrice,
  ShipPrice,
  ShipSettlePrice,
  SoldierPrice,
  SplashPrice,
  TOTAL_DEVELOPMENT_CARDS,
  TurnMode,
  WIN_VP,
  WallPrice,
} from 'common';
import type { IconName } from '../ui/GameIcon';
import { DEV_CARD_ICONS } from '../../utils/resourceIcons';

/** The room's piece toggles — 'soldier' and 'robber' are always in play. */
type PieceFlag = 'cannons' | 'walls' | 'ships';
export type PieceFlags = Record<PieceFlag, boolean>;

/** Info modal tabs, in display order. */
export const INFO_TABS = [
  { key: 'pieces', label: 'Pieces' },
  { key: 'turn', label: 'Turn & Battle' },
  { key: 'economy', label: 'Economy' },
  { key: 'scoring', label: 'Scoring' },
] as const;
export type InfoTab = (typeof INFO_TABS)[number]['key'];

/** The figure on an entry's right edge. */
export type InfoValue =
  | { kind: 'price'; price: Price }
  | { kind: 'oneOf'; resources: readonly ResourceKey[]; amount: number }
  | { kind: 'vp'; vp: number }
  | { kind: 'copies'; count: number };

export interface InfoEntry {
  id: string;
  tab: InfoTab;
  /** Sub-heading the entry sits under on its tab. */
  group?: string;
  icon: IconName;
  name: string;
  /** The headline rule. Bold above bullets; a plain note when there are none. `**` marks emphasis. */
  rule?: string;
  bullets?: string[];
  value?: InfoValue;
  /** Extra search terms — what a player might type that the text doesn't say. */
  keywords?: string;
}

interface InfoContext {
  flags: PieceFlags;
  turnMode: TurnMode | undefined;
}

const lower = (k: string) => k.toLowerCase();

/** Spread helper: the items when `cond`, nothing otherwise. */
const only = <T>(cond: boolean, ...items: T[]): T[] => (cond ? items : []);

/** Every entry the room's rules enable, in display order. */
export function buildInfoEntries({ flags, turnMode }: InfoContext): InfoEntry[] {
  const { cannons, walls, ships } = flags;
  const buildAround = turnMode?.build === 'around';
  const actionAround = turnMode?.action === 'around';
  const healWith = HealSoldierResources.map(lower).join(' or ');

  const entries: InfoEntry[] = [
    /* ── Pieces ─────────────────────────────────────────────────────── */
    {
      id: 'soldier',
      tab: 'pieces',
      icon: 'attack',
      name: 'Soldier',
      rule: 'Your fighting piece. One action per turn: move, attack, capture or heal.',
      value: { kind: 'price', price: SoldierPrice },
      keywords: 'troop knight unit recruit spawn',
      bullets: [
        'Recruit on your own settlement or city during the Action phase. A soldier recruited or healed this turn can’t move yet.',
        'Moves along your roads.',
        `Lose a fight by **1** and it’s injured; lose by **2 or more** and it dies. An injured soldier can’t attack until you heal it for ${HealSoldierAmount} ${healWith}.`,
        'Next to the robber, it can fight it. Standing on an enemy settlement, it can capture it.',
      ],
    },
    {
      id: 'robber',
      tab: 'pieces',
      icon: 'robber',
      name: 'Robber',
      rule: 'Sits on one hex and takes what that hex would pay.',
      keywords: 'thief steal seven bag discard',
      bullets: [
        'A robbed hex pays its owners nothing. Its resources go into the robber’s bag instead of your hand.',
        'Roll a **7**: anyone holding **8 or more** cards discards half (rounded down) into the bag, then the robber moves.',
        'Beat it with a soldier to steal from the bag and move it to another hex. **The robber wins ties.**',
      ],
    },
    ...only<InfoEntry>(cannons, {
      id: 'cannon',
      tab: 'pieces',
      icon: 'cannon',
      name: 'Cannon',
      rule: 'A soldier upgraded to fire at range. It never survives a lost roll.',
      value: { kind: 'price', price: CannonUpgradePrice },
      keywords: 'artillery shoot fire shot station chain',
      bullets: [
        'Upgrade a healthy soldier on your settlement or city. It starts out unstationed, and it can only move while unstationed.',
        'Station it to fire. Pick a direction to shoot an adjacent vertex: a margin of **2 or more** kills, **1** injures, and a tie misses (The Warmonger’s shots win their ties).',
        `Chain shot (${priceWords(SplashPrice)}): rolls against every soldier on the target vertex, including yours.`,
        ...only(walls, `Next to a wall, it rolls **${CANNON_WALL_HIT}+** to breach it back into a road.`),
        'Unstationing it or downgrading it back to a soldier spends its action. Shots are final and can’t be undone.',
        ...only(ships, 'Aboard a ship, it becomes naval artillery and fires 1 intersection from the ship.'),
      ],
    }),
    ...only<InfoEntry>(walls, {
      id: 'wall',
      tab: 'pieces',
      icon: 'wall',
      name: 'Wall',
      rule: 'An upgraded road that blocks enemy soldiers. Yours cross freely.',
      value: { kind: 'price', price: WallPrice },
      keywords: 'gate crossing breach',
      bullets: [
        'Upgrade one of your roads during the Build phase.',
        'An enemy crossing plays the gate: they guess **1–6**, then you roll a die. A match lets them through. Either way their action is spent.',
        ...only(
          cannons,
          `A stationed cannon beside it breaches it on **${CANNON_WALL_HIT}+**, or **${GREAT_WALL_HIT}+** against The Great Wall holder. Explosive shot (${priceWords(ExplosiveShotPrice)}) breaks it outright. The road survives.`,
        ),
        'A captured settlement keeps its wall.',
      ],
    }),
    ...only<InfoEntry>(ships, {
      id: 'ship',
      tab: 'pieces',
      icon: 'ship',
      name: 'Ship',
      rule: 'Sails the coast and open water, ferrying troops.',
      value: { kind: 'price', price: ShipPrice },
      keywords: 'boat sail wind crew board land',
      bullets: [
        'Build it where land meets water, at a vertex touched by one of your roads or settlements.',
        'Sail once per Action phase, up to ⌈roll ÷ 2⌉ edges, plus one if you hold The Admiral. Every edge must border water, including sea beyond the map. Undo reverses the whole sail.',
        `Carries **${SHIP_CAPACITY} slots**${cannons ? ' (a cannon takes 2)' : ''}. Up to ${MAX_SHIPS_PER_VERTEX} ships can share a vertex.`,
        'Troops board or land at the ship’s own vertex, where land meets water. Either costs the troop its action. The crew cannot unload in the phase the ship sailed.',
        'Boarding an empty ship claims it. A crewed ship answers only to its owner.',
        `In your Action phase, settle it at its own shore vertex (${priceWords(ShipSettlePrice)}): no road needed, no enemy troops on land, normal settlement spacing. The crew lands without spending an action and no new soldier spawns.${cannons ? ' A stationed cannon aboard must unstation first.' : ''}`,
        'Troops aboard can be attacked, but can’t capture or start fights until they land.',
      ],
    }),

    /* ── Turn & Battle ──────────────────────────────────────────────── */
    {
      id: 'turn-dice',
      tab: 'turn',
      group: 'Your turn',
      icon: 'dice',
      name: '1. Dice',
      rule: 'Roll to pay out resources.',
      keywords: 'roll seven production',
      bullets: [
        'Click each die to roll. Settlements and cities touching a hex with the rolled total collect its resource.',
        'A **7** pays nothing and activates the robber.',
        ...only(
          !!turnMode?.secondRoll,
          'This game rolls a second time after everyone builds, with its own payouts.',
        ),
      ],
    },
    {
      id: 'turn-build',
      tab: 'turn',
      group: 'Your turn',
      icon: 'build',
      name: '2. Build',
      rule: `Spend resources on roads, settlements, cities${ships ? ', ships' : ''} and development cards.`,
      bullets: [
        buildAround
          ? 'Every player takes a Build phase in turn order, starting with the player who rolled.'
          : 'Only the player who rolled may build, and the phase ends when they pass.',
      ],
    },
    {
      id: 'turn-action',
      tab: 'turn',
      group: 'Your turn',
      icon: 'attack',
      name: '3. Action',
      rule: 'Move, fight and capture. Each soldier gets one action.',
      bullets: [
        actionAround
          ? 'Every player takes an Action phase in turn order.'
          : 'Only the player who rolled may act, and the phase ends when they pass.',
        `A soldier’s action: move, attack, capture, heal${cannons ? ', fire or station a cannon' : ''}.${ships ? ' Ships sail on top of that without using troop actions.' : ''}`,
      ],
    },
    {
      id: 'turn-end',
      tab: 'turn',
      group: 'Your turn',
      icon: 'move',
      name: '4. End turn',
      rule: 'Click the phase button to pass. Unused actions don’t carry over.',
    },
    {
      id: 'battle-start',
      tab: 'turn',
      group: 'Fights',
      icon: 'attack',
      name: 'Starting a fight',
      rule: 'Select soldiers on a vertex with enemy troops, then Attack.',
      keywords: 'attack battle combat flee retreat',
      bullets: [
        'You choose how many soldiers attack; the defender fights with everything on the vertex.',
        'The board freezes until the fight resolves: nobody can move, build or fire.',
        'The attacker may keep going while they have soldiers. Ending early means fleeing, which counts as a loss.',
        'Survivors stay where they fought.',
      ],
    },
    {
      id: 'battle-rolls',
      tab: 'turn',
      group: 'Fights',
      icon: 'dice',
      name: 'Rolls and pairing',
      rule: 'Each side rolls, sorts high to low, and pairs highest against highest.',
      keywords: 'tie dice front line reserve',
      bullets: [
        `Only the first **${MAX_PER_ROUND}** standing troops per side fight each round. The rest are reserves who step up as the front line falls.`,
        'Each fighter clicks their own die.',
        `**The defender wins ties** — unless the attacker holds The Warmonger, who wins their battles’ ties.${cannons ? ' Cannons never win their ties.' : ''}`,
      ],
    },
    {
      id: 'battle-casualties',
      tab: 'turn',
      group: 'Fights',
      icon: 'capture',
      name: 'Casualties',
      rule: 'The margin of each pair decides who lives.',
      keywords: 'injured kill die margin',
      bullets: [
        'Win by **2 or more**: the loser dies. Win by **1**: the loser is injured.',
        ...only(cannons, 'Cannons are never injured. Any lost roll destroys them.'),
        'A fight ends when a side has no healthy troops left.',
      ],
    },
    {
      id: 'battle-injured',
      tab: 'turn',
      group: 'Fights',
      icon: 'heal',
      name: 'Injured troops',
      rule: 'Injured soldiers sit out mixed fights.',
      keywords: 'heal wounded',
      bullets: [
        'On a vertex with injured and healthy defenders, only the healthy ones fight. When they’re gone the fight ends and the injured stay injured.',
        'Attacking an injured soldier is its own fight, with a new action. It survives only by rolling **higher** than you. A tie or less kills it.',
      ],
    },
    {
      id: 'capture',
      tab: 'turn',
      group: 'Capture and knock-out',
      icon: 'capture',
      name: 'Capturing',
      rule: 'A healthy soldier on an enemy settlement or city can take it.',
      keywords: 'conquer steal building',
      bullets: ['Capturing costs the soldier its action. The building keeps its level.'],
    },
    {
      id: 'capture-roads',
      tab: 'turn',
      group: 'Capture and knock-out',
      icon: 'road',
      name: 'Road chains',
      rule: 'Roads change color with the capture.',
      keywords: 'recolor',
      bullets: [
        'Every road chain reachable through empty vertices becomes yours, unless it ends at another player’s building.',
        `A chain stops at any building, at a junction (an empty vertex with 3 or more roads), or at a dead end.${walls ? ' Walls count as roads and change hands with them.' : ''}`,
      ],
    },
    {
      id: 'knockout',
      tab: 'turn',
      group: 'Capture and knock-out',
      icon: 'crown',
      name: 'Knock-out',
      rule: 'No settlements, no cities and no soldiers means you’re out.',
      keywords: 'eliminated spectate last standing',
      bullets: [
        'A knocked-out player spectates for the rest of the game.',
        'The last player standing wins on the spot.',
      ],
    },

    /* ── Economy ────────────────────────────────────────────────────── */
    costRow('road', 'road', 'Road', 'Build. Connects your settlements and counts toward Longest Road.', RoadPrice),
    costRow('settlement', 'settlement', 'Settlement', 'Build. Worth 1 VP; collects from adjacent hexes.', SettlementPrice),
    costRow('city', 'city', 'City', 'Build. Upgrades a settlement. Worth 2 VP; collects double.', CityPrice),
    costRow('devcard', 'cards', 'Development card', 'Build. Draw a random card.', DevelopmentCardPrice, 'buy'),
    costRow('soldier', 'attack', 'Soldier', 'Action, on your settlement or city. Fights battles and the robber.', SoldierPrice, 'recruit spawn troop'),
    {
      id: 'cost-heal',
      tab: 'economy',
      group: 'What things cost',
      icon: 'heal',
      name: 'Heal soldier',
      rule: 'Action. Restores one injured soldier.',
      value: { kind: 'oneOf', resources: HealSoldierResources, amount: HealSoldierAmount },
      keywords: 'cost price',
    },
    ...only<InfoEntry>(
      ships,
      costRow('ship', 'ship', 'Ship', 'Build at a shore vertex your road or settlement touches.', ShipPrice, 'boat'),
      costRow('ship-settle', 'settlement', 'Settle ship', 'Action. Turns your crewed ship into a settlement where land meets water.', ShipSettlePrice),
    ),
    ...only<InfoEntry>(walls, costRow('wall', 'wall', 'Wall', 'Build. Upgrades one of your roads.', WallPrice)),
    ...only<InfoEntry>(
      cannons,
      costRow('cannon', 'cannon', 'Cannon', 'Action. Upgrades a healthy soldier on your settlement or city.', CannonUpgradePrice),
      costRow('chain', 'cannon', 'Chain shot', 'A cannon shot that hits every soldier on the vertex, including yours.', SplashPrice, 'splash'),
    ),
    ...only<InfoEntry>(
      cannons && walls,
      costRow('explosive', 'cannon', 'Explosive shot', 'A cannon shot that breaks a wall outright, no die.', ExplosiveShotPrice, 'breach'),
    ),
    {
      id: 'trade-bank',
      tab: 'economy',
      group: 'Trade',
      icon: 'cards',
      name: 'Bank',
      rule: 'Trade **4** cards of one resource for **1** of another, any time on your turn.',
      keywords: 'exchange rate 4:1',
    },
    {
      id: 'trade-ports',
      tab: 'economy',
      group: 'Trade',
      icon: 'ship',
      name: 'Ports',
      rule: 'Settle on a port’s vertex to unlock its rate.',
      keywords: 'harbor medallion rate 3:1 2:1',
      bullets: [
        '**3:1** ports trade any resource.',
        '**2:1** ports trade only their own resource.',
      ],
    },
    {
      id: 'trade-players',
      tab: 'economy',
      group: 'Trade',
      icon: 'heal',
      name: 'Players',
      rule: 'Offer a trade to the whole table, or accept a standing offer.',
      keywords: 'offer swap',
      bullets: [
        'Offers appear in the notice rail at the top.',
        'Only the player whose turn it is can trade.',
      ],
    },
    ...(Object.keys(DEVELOPMENT_CARD_META) as DevelopmentCardType[]).map<InfoEntry>((type) => ({
      id: `card-${type}`,
      tab: 'economy',
      group: `Development cards (${TOTAL_DEVELOPMENT_CARDS} in the deck)`,
      icon: DEV_CARD_ICONS[type],
      name: DEVELOPMENT_CARD_META[type].label,
      rule: DEVELOPMENT_CARD_META[type].description,
      value: { kind: 'copies', count: DEVELOPMENT_CARD_DISTRIBUTION[type] },
      keywords: 'dev card deck',
    })),

    /* ── Scoring ────────────────────────────────────────────────────── */
    {
      id: 'win',
      tab: 'scoring',
      icon: 'crown',
      name: 'Winning',
      rule: `First to **${WIN_VP} VP** wins.`,
      keywords: 'victory points',
      bullets: [
        'Each bonus goes to a single player. On a tie, the current holder keeps it.',
      ],
    },
    score('score-settlement', 'settlement', 'Settlement', 1, 'Each settlement you own.', 'Points on the board'),
    score('score-city', 'city', 'City', 2, 'Each city you own.', 'Points on the board'),
    score('score-vp', 'star', 'Victory Point card', 1, 'Counted as soon as you draw it.', 'Points on the board'),
    score('bonus-road', 'road', 'Longest Road', BONUS_VP, `The longest unbroken road chain, at least ${LONGEST_ROAD_MIN} roads.`, 'Bonuses'),
    score('bonus-army', 'knight', 'Largest Army', BONUS_VP, `The most soldiers on the board, at least ${LARGEST_ARMY_MIN}.`, 'Bonuses'),
    score('bonus-conqueror', 'crown', 'Conqueror', BONUS_VP, `The most enemy settlements/cities captured, at least ${CONQUEROR_MIN}.`, 'Bonuses'),
    score('bonus-warmonger', 'attack', 'The Warmonger', WARMONGER_VP, `The most battles initiated against players, at least ${WARMONGER_MIN}. The holder wins the dice ties of battles they initiate.`, 'Bonuses'),
    ...only<InfoEntry>(
      ships,
      score('bonus-admiral', 'ship', 'The Admiral', ADMIRAL_VP, `The largest fleet, at least ${ADMIRAL_MIN} ships. Each of your ships gains +1 wind.`, 'Bonuses'),
    ),
    ...only<InfoEntry>(
      walls,
      score('bonus-wall', 'wall', 'The Great Wall', GREAT_WALL_VP, `The longest connected wall run, at least ${GREAT_WALL_MIN}.${cannons ? ` Cannons need a ${GREAT_WALL_HIT}+ to breach the holder’s walls.` : ''}`, 'Bonuses'),
    ),
  ];
  return entries;
}

function costRow(
  id: string,
  icon: IconName,
  name: string,
  rule: string,
  price: Price,
  keywords = '',
): InfoEntry {
  return { id: `cost-${id}`, tab: 'economy', group: 'What things cost', icon, name, rule, value: { kind: 'price', price }, keywords: `cost price ${keywords}` };
}

function score(
  id: string,
  icon: IconName,
  name: string,
  vp: number,
  rule: string,
  group: string,
): InfoEntry {
  return { id, tab: 'scoring', group, icon, name, rule, value: { kind: 'vp', vp }, keywords: 'victory points vp bonus' };
}

/** "2 wheat, 3 ore" for a price: search text and accessible labels. */
export function priceWords(price: Price): string {
  return RESOURCES.filter((k) => price[k] > 0)
    .map((k) => `${price[k]} ${lower(k)}`)
    .join(', ');
}

function searchText(entry: InfoEntry): string {
  const tab = INFO_TABS.find((t) => t.key === entry.tab)?.label ?? '';
  const value = entry.value;
  const valueWords =
    value?.kind === 'price'
      ? priceWords(value.price)
      : value?.kind === 'oneOf'
        ? value.resources.map((r) => `${value.amount} ${lower(r)}`).join(' or ')
        : '';
  return [entry.name, tab, entry.group, entry.rule, ...(entry.bullets ?? []), entry.keywords, valueWords]
    .filter(Boolean)
    .map((s) => s!.replaceAll('**', ''))
    .join(' ')
    .toLowerCase();
}

/** Entries containing every whitespace-separated word of `query`, in display order. */
export function searchEntries(entries: InfoEntry[], query: string): InfoEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries.filter((e) => {
    const text = searchText(e);
    return words.every((w) => text.includes(w));
  });
}
