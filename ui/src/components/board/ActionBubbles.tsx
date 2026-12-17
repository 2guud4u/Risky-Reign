import React, { useEffect, useMemo, useState } from 'react';
import { BuildCheck } from 'common';
import { useGameActions } from '../../contexts/GameContext';
import GameIcon, { IconName } from '../ui/GameIcon';
import Button from '../ui/Button';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { C } from '../../theme';

/** One action shown as a bubble on the map. */
export type BubbleAction = {
  key: string;
  /** GameIcon name shown in the collapsed bubble. */
  icon: IconName;
  label: string;
  /** Cost shown when expanded (counts + resource icons, or plain text). */
  costText: React.ReactNode;
  /** The backend's own rule check: allowed, or the reason it isn't. */
  check: BuildCheck;
  /**
   * Target choices: compass direction and the arrow rotation (0 = up).
   */
  direction?: string;
  angle?: number;
  /** Choice border in the target player's color. */
  color?: string;
  /** Tutorial: a bobbing 👇 points at this bubble ("click here"). */
  coach?: boolean;
  /**
   * Group this action collapses into when the flat column can't fit the
   * viewport budget (see ActionBubbles). Untagged actions never group.
   */
  family?: 'build' | 'troops' | 'combat' | 'ship' | 'setup';
  /** Option chips: show even when blocked, with their reason on the chip. */
  pinned?: boolean;
} & (
  | {
      run: () => void;
      choices?: never;
      /** Clear selection after a successful click sends the command. */
      closeOnRun?: boolean;
      /** Run on the first click (a toggle or a view change). */
      instant?: boolean;
    }
  | {
      choices: BubbleAction[];
      run?: never;
      closeOnRun?: never;
      instant?: never;
    }
);

/** A menu bubble: expanding it shows option chips instead of a confirm. */
const isMenu = (a: BubbleAction): a is BubbleAction & { choices: BubbleAction[] } =>
  'choices' in a && !!a.choices && a.choices.length > 0;

/** Chips shown when a menu expands: eligible options plus pinned (greyed) ones. */
const visibleChoices = (a: BubbleAction) =>
  a.choices?.filter((c) => c.check.allowed || c.pinned) ?? [];

/** Why a blocked action can't run, behind a lock: the same line on pills and chips. */
const BlockedReason: React.FC<{ check: BuildCheck; size: 11 | 12 }> = ({ check, size }) => (
  <span
    className={`flex max-w-[240px] items-start gap-1 whitespace-normal text-pretty text-left font-semibold leading-snug text-ink-soft ${
      size === 12 ? 'text-[12px]' : 'text-[11px]'
    }`}
  >
    <GameIcon name="lock" size={size} className="mt-px shrink-0 text-clay" />
    {check.reason ?? 'Not allowed here'}
  </span>
);

interface ActionBubbleProps {
  action: BubbleAction;
  open: boolean;
  /** Hide the collapsed caption (a neighbor's chip stack is spread over it). */
  hideCaption?: boolean;
  onClick: () => void;
}

/**
 * One round action bubble. Collapsed it shows the icon with a short caption
 * under it (a lock badge when blocked). Expanded it grows leftward into a
 * pill: label plus cost, and the icon under the finger turns into a check —
 * tapping the same spot again confirms. A blocked pill keeps its greyed icon
 * there and shows the reason instead.
 * Choice actions (e.g. heal) are rendered as a pill of choices instead, by
 * the container; the caller owns the expand/confirm state.
 */
export const ActionBubble: React.FC<ActionBubbleProps> = ({ action: a, open, hideCaption, onClick }) => {
  const ok = a.check.allowed;
  const reason = a.check.reason ?? 'Not allowed here';
  return (
    /* items-end (not items-center): an expanded pill is far wider than 56px,
       so centering would push its right edge past the column and off-screen.
       Right-anchoring keeps the pill's edge on the shared column axis. */
    <div className="relative flex flex-col items-end gap-1 w-14">
      <Button
        variant="unstyled"
        onClick={onClick}
        aria-expanded={open}
        aria-label={open ? (ok ? `Confirm: ${a.label}` : `${a.label} unavailable: ${reason}`) : ok ? a.label : `${a.label} (unavailable)`}
        // h-14 collapsed; expanded grows to fit multi-line reason/cost text
        // (it still sits centered inside its fixed 86px slot). pr-1.5 keeps
        // the trailing 40px circle centered where the 56px bubble was.
        className={`group flex shrink-0 items-center rounded-full border-2 shadow-lg transition-[background-color,border-color,transform] duration-200 ${
          open ? 'w-max gap-3 py-1.5 pl-4 pr-1.5 min-h-14' : 'w-14 h-14 justify-center'
        } ${
          ok
            ? open
              ? 'bg-sky border-sky text-white active:scale-[0.97] motion-reduce:active:scale-100'
              : 'bg-canvas-raised border-ink-faint/50 [@media(hover:hover)]:hover:scale-110 active:scale-95 motion-reduce:hover:scale-100 motion-reduce:active:scale-100 hover:border-sky'
            : open
              ? 'bg-canvas-raised border-ink-faint/50 text-ink'
              : 'bg-canvas-sunken border-ink-faint/50'
        }`}
      >
        {open && (
          <span className="flex shrink-0 flex-col items-start gap-0.5 text-left leading-tight whitespace-nowrap">
            <span className="text-[13px] font-bold">{a.label}</span>
            {ok ? (
              a.costText ? <span className="text-[12px] opacity-90">{a.costText}</span> : null
            ) : (
              <BlockedReason check={a.check} size={12} />
            )}
          </span>
        )}
        <span
          className={`flex shrink-0 items-center justify-center ${
            open ? 'w-10 h-10 rounded-full' : ''
          } ${
            open && ok
              ? 'bg-white text-sky shadow-md transition-transform duration-150 [@media(hover:hover)]:group-hover:scale-110 motion-reduce:group-hover:scale-100'
              : open
                ? 'bg-canvas-sunken'
                : ''
          }`}
          aria-hidden="true"
        >
          {open && ok ? (
            <GameIcon name="check" size={24} strokeWidth={3} />
          ) : (
            <GameIcon name={a.icon} size={24} className={ok ? '' : 'grayscale opacity-50'} />
          )}
        </span>
      </Button>
      {/* Blocked and collapsed: a lock badge, so "greyed" never reads as a
          style choice — tapping opens the reason. */}
      {!ok && !open && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-ink-faint/50 bg-canvas-raised text-clay shadow-sm"
        >
          <GameIcon name="lock" size={11} strokeWidth={2.5} />
        </span>
      )}
      {/* Collapsed: a short caption so the icon is never a guess. */}
      {!open && !hideCaption && (
        /* Out of flow: the caption is wider than the 56px bubble, so keeping
           it in flow would widen this slot and shift the button off the
           column's shared axis. Absolute under the button keeps every
           collapsed icon on one vertical line. */
        <span
          aria-hidden="true"
          className={`absolute top-full mt-1 right-0 px-1.5 py-px rounded bg-black/60 text-[10px] font-semibold text-white whitespace-nowrap ${ok ? '' : 'opacity-70'}`}
        >
          {a.label}
        </span>
      )}
    </div>
  );
};

/** Parent bubble look per group. */
const FAMILY_META: Record<
  NonNullable<BubbleAction['family']>,
  { icon: IconName; label: string }
> = {
  build: { icon: 'build', label: 'Build' },
  troops: { icon: 'users', label: 'Troops' },
  combat: { icon: 'attack', label: 'Combat' },
  ship: { icon: 'ship', label: 'Ship' },
  setup: { icon: 'knight', label: 'Setup' },
};

/** Family parent: the members open as ordinary bubbles above the parent. */
type ActionFamily = {
  key: string;
  icon: IconName;
  label: string;
  coach?: boolean;
  members: BubbleAction[];
};

/**
 * Collapse a flat action list into family parent bubbles. Parents appear at
 * the position of their first member; order inside a family follows the
 * catalog order. Only called when the flat column can't fit the viewport —
 * with room, the renderer shows the actions flat and ignores `family`.
 */
const groupIntoFamilies = (actions: BubbleAction[]): (BubbleAction | ActionFamily)[] => {
  const parents = new Map<BubbleAction['family'], ActionFamily>();
  const out: (BubbleAction | ActionFamily)[] = [];
  for (const a of actions) {
    if (!a.family) {
      out.push(a);
      continue;
    }
    let parent = parents.get(a.family);
    if (!parent) {
      const meta = FAMILY_META[a.family];
      parent = { key: `family-${a.family}`, icon: meta.icon, label: meta.label, members: [] };
      parents.set(a.family, parent);
      out.push(parent);
    }
    parent.members.push(a);
    // A coached child's finger rides on the parent so the hint survives
    // grouping.
    if (a.coach) parent.coach = true;
  }
  return out;
};

/**
 * How many 86px slots the column gets: a 70% viewport-height budget, minus
 * one slot for a coach finger that rides above a parent bubble. The result
 * already excludes the always-visible Close bubble's slot.
 */
const useMaxSlots = (): number => {
  const [height, setHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setHeight(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return Math.max(0, Math.floor((height * 0.7) / 86) - 2);
};

interface ActionBubblesProps {
  actions: BubbleAction[];
  sailing: boolean;
}

/**
 * Actions for the selected board object, docked as a vertical column on the
 * right edge of the map (vertically centered; the bottom edge stays free for
 * the hand tray). Two-step: the first click expands a bubble to show what it
 * does and what it costs; a second click on the expanded bubble confirms.
 * Unavailable actions stay visible but greyed — expanding one shows the
 * reason instead of a confirm. A trailing ✕ bubble clears the selection,
 * which zooms the board back to where it was before the click.
 */
const ActionBubbles: React.FC<ActionBubblesProps> = ({ actions, sailing }) => {
  const { setSelectedObject } = useGameActions();
  /** The open family parent: the column shows its children instead. */
  const [openFamilyKey, setOpenFamilyKey] = useState<string | null>(null);
  /** The expanded bubble in the current column (cost/reason or chip stack). */
  const [expanded, setExpanded] = useState<string | null>(null);
  /** The open chip inside a chip stack (a nested level: aim → target). */
  const [expandedGrand, setExpandedGrand] = useState<string | null>(null);
  const maxSlots = useMaxSlots();
  const reduce = useReducedMotion();

  // Flat first: while every action (plus the Close slot, already removed
  // from maxSlots) fits in the viewport budget, the column shows the actions
  // one per slot as always. Past that they collapse into group parents.
  // Tiny selections (1–2 actions) never group.
  const display = useMemo(
    () => (actions.length > 2 && actions.length > maxSlots ? groupIntoFamilies(actions) : actions),
    [actions, maxSlots]
  );

  // Grouped drill-down: opening a family hides its siblings and stacks its
  // children as circle bubbles above it; `layout` slides the parent down to
  // the bottom of that stack, just over Close. Tapping it again goes back.
  const openFamily =
    (display.find((a): a is ActionFamily => 'members' in a && a.key === openFamilyKey) ?? null);
  const column = openFamily ? [...openFamily.members, openFamily] : display;
  // A chip stack is centered on its owner's slot and spreads leftward. A
  // one-chip stack fits beside the owner; a taller one reaches over the
  // neighbors' slots, so only their captions hide (the bubble icons stay).
  const stackIdx = column.findIndex(
    (a) => !('members' in a) && expanded === a.key && isMenu(a)
  );
  const stackOwner = stackIdx >= 0 ? column[stackIdx] : null;
  const stackTall =
    !!stackOwner && !('members' in stackOwner) && visibleChoices(stackOwner).length > 1;
  const captionCovered = (i: number) => stackTall && Math.abs(i - stackIdx) === 1;

  // Column item motion: `layout` glides survivors to their new slots; new
  // bubbles pop in. No exit animation — hidden siblings vanish at once (an
  // exit that never completes would leave ghosts).
  const spring = reduce ? { duration: 0.1 } : ({ type: 'spring', stiffness: 480, damping: 34 } as const);
  const itemMotion = {
    layout: true as const,
    initial: reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 },
    animate: { opacity: 1, scale: 1 },
    transition: spring,
  };

  const collapse = () => {
    setExpanded(null);
    setExpandedGrand(null);
  };

  // Escape unwinds one level (picker, then open bubble or stack, then open
  // family) before it reaches the board's own Escape, which drops the whole
  // selection. Capture phase on window runs ahead of that listener.
  const anyOpen = expanded !== null || openFamilyKey !== null;
  useEffect(() => {
    if (!anyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (expandedGrand !== null) setExpandedGrand(null);
      else if (expanded !== null) setExpanded(null);
      else setOpenFamilyKey(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [anyOpen, expanded, expandedGrand]);

  /** After an action runs: unwind everything; placements drop the selection. */
  const finish = (a: BubbleAction) => {
    collapse();
    setOpenFamilyKey(null);
    if (a.closeOnRun) setSelectedObject(null);
  };

  const onBubbleClick = (a: BubbleAction | ActionFamily) => {
    if ('members' in a) {
      setOpenFamilyKey(openFamilyKey === a.key ? null : a.key);
      collapse();
      return;
    }
    // A toggle (e.g. pick all soldiers): runs at once, family stays open.
    if (a.instant && a.check.allowed) {
      a.run();
      collapse();
      return;
    }
    if (expanded !== a.key) {
      setExpanded(a.key);
      setExpandedGrand(null);
      return;
    }
    // An open chip stack collapses when its bubble is tapped again; a blocked
    // bubble collapses (its reason was shown); a regular bubble confirms.
    if (isMenu(a) || !a.check.allowed) {
      collapse();
      return;
    }
    a.run();
    finish(a);
  };

  /**
   * Chip face: direction arrow, color swatch or icon, then text. A bare
   * move-direction chip stays compact (arrow + "N"); every other chip names
   * itself and puts the cost on a second line, so a target chip says who,
   * not just "free". A blocked chip puts its reason there instead, so it
   * never needs a tap to explain itself.
   */
  const chipFace = (c: BubbleAction) => {
    const blocked = !c.check.allowed;
    return (
      <>
        <span className={`flex shrink-0 items-center ${blocked ? 'grayscale opacity-60' : ''}`}>
          {c.direction ? (
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              style={{ transform: `rotate(${c.angle ?? 0}deg)` }}
              aria-hidden="true"
            >
              <path d="M12 3 L17 12 L13.5 12 L13.5 21 L10.5 21 L10.5 12 L7 12 Z" fill="currentColor" />
            </svg>
          ) : c.color ? (
            <span
              className="w-6 h-6 rounded-full border-2 border-white shadow-inner"
              style={{ background: c.color }}
              aria-hidden="true"
            />
          ) : c.icon ? (
            <GameIcon name={c.icon} size={22} />
          ) : null}
        </span>
        {!blocked && c.direction && c.costText === c.direction ? (
          <span>{c.costText}</span>
        ) : (
          <span className="flex flex-col items-start gap-0.5 leading-tight">
            <span className={`text-[13px] ${blocked ? 'text-ink-soft' : ''}`}>{c.label}</span>
            {blocked ? (
              <BlockedReason check={c.check} size={11} />
            ) : c.costText ? (
              <span className="text-[11px] font-semibold text-ink-soft">{c.costText}</span>
            ) : null}
          </span>
        )}
      </>
    );
  };

  const chipClass = `bubble-pop flex w-max shrink-0 items-center gap-2 min-h-10 py-1 pl-2 pr-4 rounded-full border-2 shadow-lg text-[14px] font-bold text-ink whitespace-nowrap transition-[background-color,box-shadow,transform] duration-150`;

  /**
   * One tap on a chip. Blocked chips already show their reason, so the tap
   * does nothing; picker chips (a nested menu) open their own stack one
   * level further left; everything else runs.
   */
  const onOptionClick = (o: BubbleAction) => {
    if (!o.check.allowed) return;
    if (isMenu(o)) {
      setExpandedGrand(expandedGrand === o.key ? null : o.key);
      return;
    }
    o.run();
    finish(o);
  };

  /**
   * One chip in a leftward stack (level 2 = a bubble's options, level 3 = a
   * picker option's own picks). `open` lights an open picker.
   */
  const optionChip = (o: BubbleAction, level: 2 | 3, parentLabel: string, index: number) => {
    const blocked = !o.check.allowed;
    const open = level === 2 && expandedGrand === o.key;
    return (
      <Button
        key={o.key}
        variant="unstyled"
        onClick={() => onOptionClick(o)}
        aria-expanded={isMenu(o) ? open : undefined}
        aria-disabled={blocked || undefined}
        aria-label={
          blocked
            ? `${parentLabel}: ${o.label} unavailable: ${o.check.reason ?? 'Not allowed here'}`
            : `${parentLabel}: ${o.label}`
        }
        title={o.label}
        className={`${chipClass} ${
          blocked
            ? 'bg-canvas-sunken !cursor-not-allowed'
            : open
              ? 'bg-sky-pale'
              : 'bg-canvas-raised hover:bg-white hover:shadow-xl active:scale-[0.97] motion-reduce:active:scale-100'
        }`}
        style={{
          borderColor: open ? C['sky'] : (o.color ?? C['board.fallback']),
          animationDelay: `${index * 40}ms`,
        }}
      >
        {chipFace(o)}
      </Button>
    );
  };

  /** A chip column popped leftward off a slot: pill options at `level`
      (2 = direct children layer, 3 = nested target picks). While it is
      open, covered neighbor captions hide (see `captionCovered`) so the stack never
      collides with them. An open picker's own picks form a second grid
      column to its left, starting on the picker's row: they clear the whole
      options column (never tucking under a wider neighbor chip) and read as
      the picker's continuation. */
  const renderChipStack = (
    opts: BubbleAction[],
    level: 2 | 3,
    parentLabel: string,
  ) => {
    const openPicker = level === 2 ? opts.find((o) => expandedGrand === o.key) : undefined;
    const picks = openPicker ? visibleChoices(openPicker) : [];
    const pickerRow = openPicker ? opts.indexOf(openPicker) + 1 : 0;
    return (
      <div className="absolute right-full mr-3 top-1/2 -translate-y-1/2 z-30 grid grid-flow-row auto-rows-min items-center justify-items-end gap-x-3 gap-y-2">
        {opts.map((o, j) => (
          <div key={o.key} style={{ gridColumn: 2, gridRow: j + 1 }}>
            {optionChip(o, level, parentLabel, j)}
          </div>
        ))}
        {picks.map((x, k) => (
          <div key={x.key} style={{ gridColumn: 1, gridRow: pickerRow + k }}>
            {optionChip(x, 3, `${parentLabel}: ${openPicker!.label}`, k)}
          </div>
        ))}
      </div>
    );
  };

  /** A lit (open) bubble: open family parent or open chip-stack owner. The
      family parent keeps its caption (it names the open group); a stack
      owner drops it, since its chips sit right over that spot. */
  const litBubble = (a: BubbleAction | ActionFamily, ariaLabel: string, caption: boolean) => (
    <div className="relative flex flex-col items-end gap-1 w-14">
      <Button
        variant="unstyled"
        onClick={() => onBubbleClick(a)}
        aria-expanded="true"
        aria-label={ariaLabel}
        title={a.label}
        className={`flex items-center justify-center w-14 h-14 rounded-full border-2 border-sky bg-sky text-white ring-4 ring-sky-soft/60 shadow-lg cursor-pointer transition-[background-color,border-color,transform] duration-200`}
      >
        <GameIcon name={a.icon} size={24} />
      </Button>
      {caption && (
        <span
          aria-hidden="true"
          className="absolute top-full mt-1 right-0 px-1.5 py-px rounded bg-sky text-[10px] font-semibold text-white whitespace-nowrap"
        >
          {a.label}
        </span>
      )}
    </div>
  );

  return (
    <div
      // Right edge of the map, vertically centered — where the old resource
      // panel lived. The bottom edge stays free for the hand tray. No
      // overflow clipping here: expanded pills, captions and chip stacks
      // all extend left of the 56px column.
      className="absolute right-3 top-1/2 -translate-y-1/2 z-20 flex flex-col items-end gap-3"
      // Don't let clicks here start a board pan or clear the selection.
      onMouseDown={(e) => e.stopPropagation()}
    >
      {sailing && (
        <p
          role="status"
          className="pointer-events-none absolute bottom-full mb-3 right-0 m-0 w-max max-w-[70vw] rounded-xl bg-canvas-raised px-3 py-2 text-center text-sm font-semibold text-ink shadow-card"
        >
          Choose a highlighted sailing destination.
        </p>
      )}
      <AnimatePresence initial={false}>
        {column.map((a, i) => {
          // Open family parent: a lit circle at the bottom of its children;
          // tapping it returns to the family list.
          if ('members' in a && a === openFamily) {
            return (
              <motion.div key={a.key} {...itemMotion} className="relative h-[86px] flex items-center justify-center">
                {litBubble(a, `Back from ${a.label}`, !captionCovered(i))}
              </motion.div>
            );
          }
          if ('members' in a) {
            return (
              <motion.div key={a.key} {...itemMotion} className="relative h-[86px] flex items-center justify-center">
                {a.coach && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 drop-shadow-lg"
                  >
                    <span className="pointer-finger inline-block">
                      <GameIcon name="pointer" size={44} style={{ transform: 'scaleY(-1)' }} />
                    </span>
                  </span>
                )}
                <ActionBubble
                  action={{ key: a.key, icon: a.icon, label: a.label, costText: '', check: { allowed: true, reason: null }, run: () => onBubbleClick(a) }}
                  open={false}
                  hideCaption={captionCovered(i)}
                  onClick={() => onBubbleClick(a)}
                />
              </motion.div>
            );
          }
          // A choice bubble shows its stack of eligible options when expanded;
          // with none eligible it behaves as a normal greyed bubble (reason).
          const isPill = isMenu(a) && a.choices.some((c) => c.check.allowed) && expanded === a.key;
          // Every item lives in a fixed-height slot: the collapsed bubble +
          // its caption is ~86px tall, and the expanded pill is centered
          // inside the same slot — siblings never shift when a bubble opens.
          if (!isPill) {
            return (
              <motion.div key={a.key} {...itemMotion} className="relative h-[86px] flex items-center justify-center">
                {a.coach && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 drop-shadow-lg"
                  >
                    <span className="pointer-finger inline-block">
                      <GameIcon name="pointer" size={44} style={{ transform: 'scaleY(-1)' }} />
                    </span>
                  </span>
                )}
                <ActionBubble action={a} open={expanded === a.key} hideCaption={captionCovered(i)} onClick={() => onBubbleClick(a)} />
              </motion.div>
            );
          }
          // Expanded choice bubble: the bubble stays put (lit) and its options
          // pop leftward as a stack of chips. The bubble comes first in the
          // DOM so Tab moves from it straight into its chips (the stack is
          // absolutely placed, so the order doesn't move it).
          return (
            <motion.div key={a.key} {...itemMotion} role="group" aria-label={a.label} className="relative h-[86px] flex items-center justify-center">
              {litBubble(a, `Close ${a.label}`, false)}
              {renderChipStack(visibleChoices(a), 2, a.label)}
            </motion.div>
          );
        })}
      </AnimatePresence>
      {/* Close ✕ sits at the bottom of the column. */}
      <motion.div layout transition={spring} className="h-[86px] flex flex-col items-center justify-center gap-1">
        <Button
          variant="unstyled"
          onClick={() => setSelectedObject(null)}
          aria-label={sailing ? 'Cancel sailing' : 'Close and zoom back out'}
          title={sailing ? 'Cancel sailing' : 'Close'}
          className={`w-14 h-14 rounded-full border-2 border-ink-faint/50 bg-canvas-raised shadow-lg text-2xl leading-none text-ink-soft transition-[background-color,border-color,transform] duration-200 [@media(hover:hover)]:hover:scale-110 active:scale-95 motion-reduce:hover:scale-100 motion-reduce:active:scale-100 hover:border-ink-soft`}
        >
          <GameIcon name="x" size={24} />
        </Button>
        <span aria-hidden="true" className="px-1.5 py-px rounded bg-black/60 text-[10px] font-semibold text-white">
          {sailing ? 'Cancel sailing' : 'Close'}
        </span>
      </motion.div>
    </div>
  );
};

export default ActionBubbles;
