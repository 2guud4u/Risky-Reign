import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DiceEngine, DieLook } from './diceEngine';
import { useCombatReducedMotion } from '../utils/combatReplay';
import { DICE_RESULT_LINGER_MS } from '../constants';

export type { DieLook };

/** One roll a surface wants thrown: the server decides `values`; the tray only shows them. */
export interface DiceRollSpec {
  /** Unique per roll; a new id is a new throw. */
  id: string;
  /** Server values per die; null while not rolled yet. */
  values: readonly (number | null)[];
  looks: DieLook[];
  /** The local player owes this roll: offer the dice to grab and throw. */
  canThrow: boolean;
  /** Emit the roll to the server; called once, when the dice are grabbed or tapped. */
  onThrow: () => void;
  /** Accessible name of the grab target. */
  label: string;
  /** How long the settled dice stay before leaving; default DICE_RESULT_LINGER_MS. */
  lingerMs?: number;
}

/** Longest shake (2 s) + longest recorded flight (10 s), with slack. */
const SETTLE_DEADLINE_MS = 13000;
/** A committed 3D throw with no server answer this long after the grab (the
 *  longest shake is 2 s) was likely rejected: a tap may emit it again. */
const ENGINE_RETRY_MS = 4000;
/** Same for a flat throw; short, so a double click doesn't emit twice. */
const FLAT_RETRY_MS = 1000;

interface Entry {
  spec: DiceRollSpec;
  /** Animating: the result must stay hidden until the dice settle. */
  live: boolean;
  committed: boolean;
  /** performance.now() of the last emit to the server. */
  committedAt: number;
  inEngine: boolean;
  /** Set once values are known: results unblock by then even if no frame ran (hidden tab). */
  deadline: number | null;
}

interface Snapshot {
  enabled: boolean;
  busy: boolean;
  inFlight: ReadonlySet<string>;
}

const allKnown = (values: readonly (number | null)[]) => values.every((v) => v !== null);

/** Thrown (or its values are in) and still animating: its result stays hidden. */
const isInFlight = (e: Entry) => e.live && (e.committed || allKnown(e.spec.values));

/**
 * Bridges declarative rolls (DiceRoll) to the imperative engine and tracks
 * which rolls are still in the air. A roll first seen with every value
 * already known (a reload, a late join) never animates.
 */
class DiceStore {
  private entries = new Map<string, Entry>();
  private engine: DiceEngine | null = null;
  private listeners = new Set<() => void>();
  private snapshot: Snapshot;

  constructor(private enabled: boolean) {
    this.snapshot = { enabled, busy: false, inFlight: new Set() };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snapshot;

  // Includes offered dice: a watching client must gate the arriving result
  // before DiceRoll's layout effect hands the values to the engine.
  isUnsettled = (id: string): boolean => this.entries.get(id)?.live === true;

  // Whether any surface currently renders this roll (an offered or flying
  // die — not merely one whose stale entry the watchdog still lingers on).
  isRegistered = (id: string): boolean => this.entries.has(id);

  sync(spec: DiceRollSpec): void {
    const known = allKnown(spec.values);
    let e = this.entries.get(spec.id);
    if (!e) {
      e = { spec, live: this.enabled && !known, committed: false, committedAt: 0, inEngine: false, deadline: null };
      this.entries.set(spec.id, e);
    } else {
      e.spec = spec;
    }
    this.drive(e);
    this.emit();
  }

  unregister(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    if (e.deadline !== null) window.clearTimeout(e.deadline);
    if (e.inEngine) this.engine?.withdraw(id);
    this.emit();
  }

  /** Tap path for existing buttons: commit and auto-throw, or just emit without 3D.
   *  A committed throw the server never answered (rejected) may be emitted again. */
  throwNow = (id: string): void => {
    const e = this.entries.get(id);
    if (!e || !e.spec.canThrow) return;
    if (e.committed) {
      if (allKnown(e.spec.values)) return;
      const retryAfter = this.enabled && e.inEngine ? ENGINE_RETRY_MS : FLAT_RETRY_MS;
      if (performance.now() - e.committedAt < retryAfter) return;
      this.commit(e);
    } else if (e.live && e.inEngine && this.engine) {
      this.engine.tap(id);
    } else {
      this.commit(e);
    }
  };

  attach(engine: DiceEngine): void {
    this.engine = engine;
    for (const e of this.entries.values()) this.drive(e);
    this.emit();
  }

  /** The engine went away (unmount, StrictMode re-run): its groups died with it. */
  detach(): void {
    this.engine = null;
    for (const e of this.entries.values()) e.inEngine = false;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.detach();
      for (const e of this.entries.values()) e.live = false;
    }
    this.emit();
  }

  onCommit = (id: string): void => {
    const e = this.entries.get(id);
    if (!e || e.committed) return;
    this.commit(e);
  };

  onSettled = (id: string): void => {
    const e = this.entries.get(id);
    if (!e) return;
    e.live = false;
    this.emit();
  };

  private commit(e: Entry): void {
    e.committed = true;
    e.committedAt = performance.now();
    e.spec.onThrow();
    this.emit();
  }

  private drive(e: Entry): void {
    if (!e.live) return;
    const { id, values, looks, canThrow, label, lingerMs } = e.spec;
    const known = allKnown(values) ? (values as number[]) : null;
    if (known && e.deadline === null) {
      e.deadline = window.setTimeout(() => this.onSettled(id), SETTLE_DEADLINE_MS);
    }
    const engine = this.engine;
    if (!engine) return;
    if (e.inEngine) {
      if (known) engine.setValues(id, known);
      else if (!canThrow && !e.committed) {
        // Lost the right to throw before grabbing (turn moved on): put the dice away.
        engine.withdraw(id);
        e.inEngine = false;
      }
    } else if (known) {
      engine.throwIn(id, looks, known, { lingerMs });
      e.inEngine = true;
    } else if (canThrow && !e.committed) {
      engine.offer(id, looks, label, { lingerMs });
      e.inEngine = true;
    }
  }

  private emit(): void {
    // Keep the snapshot (and its set) referentially stable unless something changed.
    const prev = this.snapshot.inFlight;
    let n = 0;
    let changed = false;
    for (const [id, e] of this.entries) {
      if (!isInFlight(e)) continue;
      n++;
      if (!prev.has(id)) changed = true;
    }
    if (n !== prev.size) changed = true;
    if (changed || this.enabled !== this.snapshot.enabled) {
      const inFlight = changed
        ? new Set([...this.entries].filter(([, e]) => isInFlight(e)).map(([id]) => id))
        : prev;
      this.snapshot = { enabled: this.enabled, busy: inFlight.size > 0, inFlight };
    }
    for (const fn of this.listeners) fn();
  }
}

/** Without a provider (tests, editor) rolls stay flat and instant. */
const DiceTrayContext = createContext<DiceStore>(new DiceStore(false));

/**
 * The reveal coordinator's bridge: while a completed result is held back,
 * the hidden faces ride here so `DiceRoll` can land the dice on the server's
 * values instead of deadlock-waiting for a result the store never receives.
 * Null whenever nothing is held.
 */
export const DiceResultFaces = createContext<ReadonlyMap<string, readonly number[]> | null>(null);

/** White or near-black pips, whichever reads on the die body (#rgb / #rrggbb). */
export function dieLook(body: string): DieLook {
  const h = body.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.substring(i, i + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { body, pip: lum > 0.45 ? '#2b2418' : '#f6efe0' };
}

/** The classic table pair for the turn roll. */
export const TURN_DICE_LOOKS: DieLook[] = [dieLook('#f2c94c'), dieLook('#c8372d')];

/**
 * Hosts the 3D dice overlay for the game screen. The engine (three + Rapier)
 * loads as soon as the game mounts, so the first roll doesn't wait on it;
 * reduced motion, or a failed WebGL/wasm start, keeps every roll flat.
 */
export const DiceTrayProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const reduce = useCombatReducedMotion();
  const [store] = useState(() => new DiceStore(!reduce));
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    store.setEnabled(!reduce);
    if (reduce) return;
    let cancelled = false;
    let engine: DiceEngine | null = null;
    import('./diceEngine')
      .then(({ createDiceEngine }) =>
        createDiceEngine(canvasRef.current!, hitRef.current!, { onCommit: store.onCommit, onSettled: store.onSettled }, DICE_RESULT_LINGER_MS)
      )
      .then((e) => {
        if (cancelled) return e.destroy();
        engine = e;
        store.attach(e);
      })
      .catch((err) => {
        console.warn('3D dice unavailable, falling back to flat dice', err);
        if (!cancelled) store.setEnabled(false);
      });
    return () => {
      cancelled = true;
      engine?.destroy();
      store.detach();
    };
  }, [reduce, store]);

  return (
    <DiceTrayContext.Provider value={store}>
      {children}
      <canvas ref={canvasRef} aria-hidden className="fixed inset-0 w-full h-full pointer-events-none z-[95]" />
      <div ref={hitRef} className="fixed inset-0 pointer-events-none z-[96]" />
    </DiceTrayContext.Provider>
  );
};

/**
 * `enabled`: 3D dice are on — surfaces hide their flat dice controls.
 * `busy`: some die is in the air — hold results (totals, replays, payouts).
 *   Dice offered but not thrown yet don't count.
 * `inFlight`: ids of the rolls in the air (thrown, or values known and not
 *   settled yet) — hide those results only.
 * `throwNow(id)`: tap path for a surface's own roll button.
 * `isUnsettled(id)`: also counts offered dice, before a complete result
 *   reaches this store.
 */
export function useDiceTray(): Snapshot & Pick<DiceStore, 'isUnsettled' | 'throwNow' | 'isRegistered'> {
  const store = useContext(DiceTrayContext);
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return {
    ...snap,
    isUnsettled: store.isUnsettled,
    isRegistered: store.isRegistered,
    throwNow: store.throwNow,
  };
}

/** Registers one roll with the tray for as long as it is rendered. Synced
 *  before paint, so `busy` flips with the commit that brings the values and
 *  the result never shows for a frame before the dice take off. */
export function DiceRoll(spec: DiceRollSpec): null {
  const store = useContext(DiceTrayContext);
  const faces = useContext(DiceResultFaces);
  const values = faces?.get(spec.id);
  useLayoutEffect(() => {
    // A held result lands on the server's faces: the die must still reach
    // the engine (and settle) even though its consequence is hidden.
    store.sync(values ? { ...spec, values, canThrow: false } : spec);
  });
  // Same phase as the sync: a roll handed to a new DiceRoll in one commit is
  // unregistered by the old one before the new one syncs it.
  useLayoutEffect(() => () => store.unregister(spec.id), [store, spec.id]);
  return null;
}
