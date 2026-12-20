import React, { useEffect, useMemo, useRef } from 'react';
import type { BattlePairOutcome, PixelCoord } from 'common';
import { FIGHT_GAP, TROOP_ART, TROOP_R, ROBBER_ART } from '../../constants';
import { BATTLE_ART, SOLDIER_ART, INJURED_SOLDIER_ART, CANNON_STATIONED_ART, CANNON_UNSTATIONED_ART, type TintArt } from '../../utils/tintedArt';
import { SOLDIER_ICON_HEIGHT, SOLDIER_ICON_LIFT } from './constants';
import { C } from '../../theme';

/**
 * The fight-replay stage: an SVG overlay that replays the just-resolved round
 * with the pose art from `ui/public/art/battle/`, driven by the Web
 * Animations API (same choreography as battle-animation-demo.html).
 *
 * Geometry matches the demo: 480×240 stage, a standing soldier is 110px tall
 * (K = 110/66 game units), feet on GROUND, figures face the center clash
 * line. With more than one fight the rows shrink (the demo's 3-row layout).
 */

const W = 480;
const H = 240;
const CX = 240;
const GROUND = 205;
/** Stage px per game unit: a standing soldier is 66 units tall = 110px. */
const K = 110 / 66;

/** One sprite the stage can draw: size in game units and the feet anchor
 *  (ax, ay) — the point on the troop's ground spot, so pose swaps never make
 *  the figure jump. All art faces LEFT except `facesRight` poses, which are
 *  mirrored about the feet point so they still face the clash line. */
interface Pose {
  art: TintArt;
  w: number;
  h: number;
  ax: number;
  ay: number;
  facesRight?: boolean;
  /** Full-canvas art (the standing robber): the figure inside it. */
  canvas?: { cw: number; ch: number; x: number; y: number; fw: number; fh: number };
}

const POSES: Record<string, Pose> = {
  soldier: { art: SOLDIER_ART, w: TROOP_ART.soldier.w, h: TROOP_ART.soldier.h, ax: 13.37, ay: 66 },
  injured: { art: INJURED_SOLDIER_ART, w: TROOP_ART.injured.w, h: TROOP_ART.injured.h, ax: 16.61, ay: 66 },
  cannonStationed: {
    art: CANNON_STATIONED_ART, w: TROOP_ART.cannonStationed.w, h: TROOP_ART.cannonStationed.h, ax: 41.2, ay: 69.56,
  },
  cannonUnstationed: {
    art: CANNON_UNSTATIONED_ART, w: TROOP_ART.cannonUnstationed.w, h: TROOP_ART.cannonUnstationed.h, ax: 29.21, ay: 47.74,
  },
  thrust: { art: BATTLE_ART.thrust, w: 72.48, h: 48.29, ax: 54.68, ay: 48.19 },
  slash: { art: BATTLE_ART.slash, w: 78.97, h: 52.35, ax: 37.23, ay: 52.26 },
  stabbed: { art: BATTLE_ART.stabbed, w: 48.87, h: 53.71, ax: 30.69, ay: 53.61 },
  injuredStabbed: { art: BATTLE_ART.injuredStabbed, w: 53.86, h: 62, ax: 12.31, ay: 61.9 },
  stunned: { art: BATTLE_ART.stunned, w: 39.58, h: 58.26, ax: 27.89, ay: 58.16 },
  cannonFire: { art: BATTLE_ART.cannonFire, w: 88.76, h: 58.99, ax: 61.48, ay: 58.85 },
  cannonWreck: { art: BATTLE_ART.cannonWreck, w: 61.49, h: 42.29, ax: 34.57, ay: 42.15 },
  robber: { art: { href: '/art/robber.png' }, h: 66, facesRight: true,
    canvas: { cw: ROBBER_ART.canvasW, ch: ROBBER_ART.canvasH, x: ROBBER_ART.x, y: ROBBER_ART.y, fw: ROBBER_ART.w, fh: ROBBER_ART.h }, w: 0, ax: 0, ay: 0 },
  robberStrike: { art: BATTLE_ART.robberStrike, w: 57.32, h: 75.77, ax: 38.34, ay: 75.66 },
  robberStabbed: { art: BATTLE_ART.robberStabbed, w: 52.16, h: 62.16, ax: 31.46, ay: 62.05, facesRight: true },
};

/** Every pose a troop kind may swap into during a fight. */
const TROOP_POSES: Record<string, string[]> = {
  soldier: ['thrust', 'slash', 'stabbed', 'stunned', 'injured'],
  injured: ['injuredStabbed', 'stunned'],
  cannonStationed: ['cannonFire', 'cannonWreck'],
  cannonUnstationed: ['cannonWreck'],
  robber: ['robberStrike', 'robberStabbed'],
};

// ---------------------------------------------------------------- types

export interface FightTroop {
  /** Pose kind: soldier | injured | cannonStationed | cannonUnstationed | robber. */
  kind: string;
  color: string;
  roll: number | null;
  /** Committed soldier id — lets the armies view hide this troop while it duels. */
  id?: string;
}

export interface Fight {
  attacker: FightTroop;
  defender: FightTroop;
  outcome: BattlePairOutcome;
  /** Robber fight win: the sack flies to the victor. */
  sack?: boolean;
  /** The pair's clash-line row in world coords (map layout only). */
  rowY?: number;
}

export interface FightStageProps {
  fights: Fight[];
  /** Fired once the choreography has played out. */
  onDone?: () => void;
}

/** What a cannonball did. A bare target (a wall) reads 'kill' as a breach
 *  and anything else as a glancing hit. */
export type ShotOutcome = 'kill' | 'injure' | 'miss';

/** One thing a cannon shot hits: a troop standing at `at` (a TroopSlot's
 *  x/y, the figure's label center), or with no troop the impact point itself. */
export interface ShotTarget {
  troop?: FightTroop;
  at: PixelCoord;
  outcome: ShotOutcome;
}

/** A resolved cannon shot to replay on the map, in arena coords. */
export interface ShotScene {
  cannon: FightTroop;
  /** The cannon's spot (a TroopSlot's x/y). */
  cannonAt: PixelCoord;
  targets: ShotTarget[];
  /** Chain shot: one ball bursts over every target at once. */
  splash: boolean;
}

// ------------------------------------------------------------- pose layer

let uid = 0;

/**
 * One pose stacked at a troop's feet spot, tinted through its mask the same
 * way the game's bake does it (mask image filled with the owner color, art
 * drawn over). Hidden by style so the choreographer can toggle it.
 */
const PoseLayer: React.FC<{ name: string; color: string; x: number; ground: number; k: number; show: boolean }> = ({
  name,
  color,
  x,
  ground,
  k,
  show,
}) => {
  const p = POSES[name];
  const maskId = useRef(`fp${uid++}`).current;
  const flip = p.facesRight
    ? `translate(${x} ${ground}) scale(-1 1) translate(${-x} ${-ground})`
    : undefined;
  if (p.canvas) {
    // The standing robber is a full canvas: place it so its figure stands at x.
    const s = (p.h * k) / p.canvas.fh;
    const fw = p.canvas.fw * s;
    return (
      <g data-pose={name} style={{ opacity: show ? 1 : 0 }}>
        <g transform={flip}>
          <image
            href={p.art.href}
            x={x - fw / 2 - p.canvas.x * s}
            y={ground - p.h * k - p.canvas.y * s}
            width={p.canvas.cw * s}
            height={p.canvas.ch * s}
          />
        </g>
      </g>
    );
  }
  const w = p.w * k;
  const h = p.h * k;
  const x0 = x - p.ax * k;
  const y0 = ground - p.ay * k;
  return (
    <g data-pose={name} style={{ opacity: show ? 1 : 0 }}>
      <g transform={flip}>
        {p.art.maskHref && (
          <>
            <defs>
              <mask id={maskId} maskUnits="userSpaceOnUse" x={x0} y={y0} width={w} height={h}>
                <image href={p.art.maskHref} x={x0} y={y0} width={w} height={h} preserveAspectRatio="none" />
              </mask>
            </defs>
            <rect x={x0} y={y0} width={w} height={h} fill={color} mask={`url(#${maskId})`} />
          </>
        )}
        <image href={p.art.href} x={x0} y={y0} width={w} height={h} preserveAspectRatio="none" />
      </g>
    </g>
  );
};

// ------------------------------------------------------- imperative engine

/** Runtime view of one troop: the outer group moves (lunge/recoil); the
 *  inner mirror keeps every figure facing its opponent. */
interface TroopHandle {
  outer: SVGGElement;
  layers: Map<string, SVGGElement>;
  x: number;
  /** The troop's feet line, in the coords it is drawn in. */
  ground: number;
  kind: string;
  /** +1 when the troop faces right (its opponent stands to its right). */
  dir: 1 | -1;
  current: string;
}

/** Where a scene sits: the clash-line x in the scene's own row coords, plus
 *  per-row verdict label placement. */
export interface SceneLayout {
  cx: number;
  /** Sequential: each pair starts after the previous fight's beats end. */
  sequential?: boolean;
  /** Row-space x for per-row verdict labels (defaults to cx + 175). */
  labelX?: number;
  /** Label text-anchor (defaults to 'start'). */
  labelAnchor?: 'start' | 'middle' | 'end';
  /** Suppress per-row verdict labels entirely (map mode: badges carry rolls). */
  labels?: false;
}

type Pt = [number, number, number?];
type Point = { x: number; y: number };

const NS = 'http://www.w3.org/2000/svg';
const el = (tag: string, attrs: Record<string, string | number>, parent: Element) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent.appendChild(e);
  return e as SVGElement;
};

/** Wall-clock stretch on every scheduled beat: 1.5 = fights run 50% longer.
 *  Applied inside anim(), so all timings below stay in design ms. */
const SPEED = 1.5;

/** The firing pose's muzzle, from the cannon's feet spot (facing right). */
const MUZZLE_DX = 78;
const MUZZLE_DY = 56;
/** Ball flight across the demo's short arena (design ms); longer shots fly
 *  longer, up to BALL_MAX_FLIGHT. */
const BALL_FLIGHT = 220;
const BALL_MAX_FLIGHT = 420;
/** Keyframes sampled along the ball's arc. */
const BALL_STEPS = 12;
/** Height where the ball strikes a troop, above its feet. */
const BODY_HIT_H = 55;
/** How far short of its target a missed ball lands. */
const MISS_SHORT = 70;
/** Separate shots at several targets: one every SHOT_INTERVAL (design ms). */
const SHOT_INTERVAL = 1000;
/** One splash burst: the targets react this far apart (design ms). */
const SPLASH_STAGGER = 60;

/**
 * The choreography toolkit shared by every scene: schedules WAAPI animations
 * and effect nodes, and plays the troop beats (pose swaps, strikes,
 * reactions, cannon fire). `finish` builds the pose toggles, fires `onDone`
 * after the last beat and returns the cancel cleanup.
 */
function createDirector() {
  let maxEnd = 0;
  const anims: Animation[] = [];
  let detachImpact: (() => void) | undefined;
  // Every node the engine appends (sparks, poofs, dead marks, cannonballs,
  // labels) — removed on cleanup so a StrictMode double-mount or remount
  // doesn't leave ghosts behind (animations revert, nodes don't).
  const spawned: Element[] = [];
  const spawn = (tag: string, attrs: Record<string, string | number>, parent: Element): SVGElement => {
    const e = el(tag, attrs, parent);
    spawned.push(e);
    return e;
  };
  const anim = (node: Element | SVGGElement, frames: Keyframe[], delay: number, dur: number, extra: KeyframeAnimationOptions = {}) => {
    const a = node.animate(frames, { delay: delay * SPEED, duration: dur * SPEED, fill: 'both', easing: 'ease-in-out', ...extra });
    anims.push(a);
    maxEnd = Math.max(maxEnd, (delay + dur) * SPEED);
    return a;
  };

  // Opacity toggles (pose swaps, labels, × marks) are collected per node and
  // built into ONE keyframe track by flushToggles(): separate show/hide
  // animations on the same node fight over which one wins.
  const TOG = new Map<SVGGElement | SVGElement, { init: number; ev: [number, number, number][] }>();
  const toggle = (n: SVGGElement | SVGElement, at: number, d: number, v: number) => {
    if (!TOG.has(n)) {
      const o = (n as SVGElement).style?.opacity;
      TOG.set(n, { init: o === '' || o === undefined ? 1 : +o, ev: [] });
    }
    TOG.get(n)!.ev.push([at, Math.max(d, 1), v]);
  };
  const show = (n: SVGGElement | SVGElement, at: number, d = 1) => toggle(n, at, d, 1);
  const hide = (n: SVGGElement | SVGElement, at: number, d = 1) => toggle(n, at, d, 0);
  const flushToggles = () => {
    for (const [n, { init, ev }] of TOG) {
      ev.sort((a, b) => a[0] - b[0]);
      const end = Math.max(...ev.map(([at, d]) => at + d)) + 1;
      const frames: Keyframe[] = [{ offset: 0, opacity: init }];
      let cur = init;
      for (const [at, d, v] of ev) {
        frames.push({ offset: at / end, opacity: cur }, { offset: (at + d) / end, opacity: v });
        cur = v;
      }
      frames.push({ offset: 1, opacity: cur });
      anim(n, frames, 0, end, { easing: 'linear' });
    }
    TOG.clear();
  };

  /** Swap the visible pose at time `at` (hard cut, like a sprite frame). */
  const setPose = (t: TroopHandle, name: string, at: number) => {
    const next = t.layers.get(name);
    const cur = t.layers.get(t.current);
    if (!next || next === cur) return;
    if (cur) hide(cur, at);
    show(next, at);
    t.current = name;
  };
  /** One movement track per troop: [timeMs, dx, dy] points, interpolated
   *  piecewise; the whole scene shares one dx frame so sequential beats
   *  (lunge, walk back) chain without jumps. */
  const track = (t: TroopHandle, pts: Pt[], easing = 'ease-in-out') => {
    const t0 = pts[0][0];
    const t1 = pts[pts.length - 1][0];
    const span = Math.max(t1 - t0, 1);
    anim(
      t.outer,
      pts.map(([ms, dx, dy = 0]) => ({ transform: `translate(${dx}px,${dy}px)`, offset: (ms - t0) / span, easing })),
      t0,
      span,
      { easing: 'linear' }
    );
  };
  /** Walking bob: small hops between `from` and `to` dx over [a, b] ms. */
  const walk = (a: number, b: number, from: number, to: number, steps = 3): Pt[] => {
    const pts: Pt[] = [];
    for (let i = 0; i <= steps * 2; i++) {
      const f = i / (steps * 2);
      pts.push([a + (b - a) * f, from + (to - from) * f, i % 2 ? -4 : 0]);
    }
    return pts;
  };

  // ---- effects ----
  const starPts = (cx: number, cy: number, R: number, r: number, n: number) => {
    const pts: string[] = [];
    for (let i = 0; i < n * 2; i++) {
      const a = (Math.PI * i) / n - Math.PI / 2;
      const rr = i % 2 ? r : R;
      pts.push(`${cx + Math.cos(a) * rr},${cy + Math.sin(a) * rr}`);
    }
    return pts.join(' ');
  };
  const hitSpark = (parent: Element, x: number, y: number, at: number) => {
    const s = spawn('polygon', { points: starPts(x, y, 15, 6, 8), fill: C['fight.spark'], stroke: C['fight.sparkEdge'], 'stroke-width': 2 }, parent);
    (s as SVGElement).style.opacity = '0';
    anim(s, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], at, 240);
  };
  /** A smoke cloud centered on (cx, cy), `size` × the poof art. */
  const poof = (parent: Element, cx: number, cy: number, at: number, size = 1) => {
    const w = 72 * size;
    const h = 58 * size;
    const g = spawn('g', {}, parent) as SVGGElement;
    el('image', { href: BATTLE_ART.poof.href, x: cx - w / 2, y: cy - h / 2, width: w, height: h }, g);
    g.style.opacity = '0';
    g.style.transformBox = 'fill-box';
    g.style.transformOrigin = 'center';
    anim(
      g,
      [
        { opacity: 0, transform: 'scale(.3)' },
        { opacity: 1, transform: 'scale(1.05)', offset: 0.3 },
        { opacity: 1, transform: 'scale(1.15)', offset: 0.6 },
        { opacity: 0, transform: 'scale(1.35) translateY(-8px)' },
      ],
      at,
      450,
      { easing: 'ease-out' }
    );
  };
  /** Center of a `size` poof resting on a ground line: 40 units up, plus half its 58-unit art. */
  const poofY = (ground: number, size: number) => ground - 69 * size;
  /** After death: the standing sprite, faded, with ×, as the armies view shows dead troops. */
  const deadMark = (parent: Element, t: TroopHandle, at: number) => {
    hide(t.layers.get(t.current)!, at);
    const g = spawn('g', {}, parent) as SVGGElement;
    const ghost = el('g', { transform: t.dir > 0 ? `translate(${2 * t.x},0) scale(-1,1)` : '', opacity: 0.4 }, g);
    // Re-draw the base pose in the ghost — cheap: reuse the same layer node
    // would move it, so clone its inner content.
    const src = t.layers.get(t.kind === 'robber' ? 'robber' : t.kind)!;
    ghost.appendChild(src.cloneNode(true));
    (ghost.firstElementChild as SVGElement).style.opacity = '1';
    const x = el('text', { x: t.x, y: t.ground - 40, 'text-anchor': 'middle', class: 'result', fill: C['white'], 'font-size': 30 }, g) as SVGTextElement;
    x.textContent = '×';
    x.setAttribute('paint-order', 'stroke');
    x.setAttribute('stroke', C['fight.outline']);
    x.setAttribute('stroke-width', '4');
    g.style.opacity = '0';
    show(g, at, 150);
  };

  // ---- the fight beats ----
  const react = (parent: Element, def: TroopHandle, at: number, outcome: 'kill' | 'injure') => {
    if (outcome === 'kill') {
      const pose = def.kind.startsWith('cannon') ? 'cannonWreck'
        : def.kind === 'robber' ? 'robberStabbed'
        : def.kind === 'injured' ? 'injuredStabbed'
        : 'stabbed';
      setPose(def, pose, at);
      track(def, [[at, 0], [at + 300, -def.dir * 10]], 'ease-out');
      const size = def.kind.startsWith('cannon') ? 1.4 : 1;
      poof(parent, def.x - def.dir * 10, poofY(def.ground, size), at + 400, size);
      if (def.kind === 'robber') hide(def.layers.get(def.current)!, at + 520);
      else deadMark(parent, def, at + 550);
    } else {
      setPose(def, 'stunned', at);
      anim(
        def.outer,
        [0, -4, 4, -3, 2, 0].map((d) => ({ transform: `translateX(${d}px)` })),
        at,
        380,
        { composite: 'add' }
      );
      setPose(def, 'injured', at + 400);
    }
  };

  /** Unharmed: a quick hop back, away from the blast. */
  const dodge = (t: TroopHandle, at: number) => {
    anim(
      t.outer,
      [
        { transform: 'translate(0px,0px)' },
        { transform: `translate(${-t.dir * 8}px,-12px)`, offset: 0.4 },
        { transform: 'translate(0px,0px)' },
      ],
      at,
      360,
      { composite: 'add', easing: 'ease-out' }
    );
  };

  /**
   * Melee strike. Returns the impact time.
   *  - thrust: drop into the stab stance and coil back (0–420), then lunge
   *    fast (420–560, impact at 560); hold, stand at 900, walk back to 1250.
   *  - slash / robber staff: walk up in the standing pose (0–420), strike
   *    (impact at 500), stand at 760, walk back to 1150.
   */
  const melee = (parent: Element, atk: TroopHandle, def: TroopHandle, t0: number, outcome: 'kill' | 'injure', strike: string) => {
    // Stop where the weapon tip just reaches the defender's front.
    const lead = POSES[strike].ax * K;
    const reach = def.x - atk.x - atk.dir * (lead + 6);
    let impact: number;
    if (strike === 'thrust') {
      impact = t0 + 560;
      setPose(atk, 'thrust', t0 + 120);
      track(atk, [
        [t0, 0], [t0 + 120, 0], [t0 + 420, -atk.dir * 10],
        [impact, reach], [t0 + 900, reach],
        ...walk(t0 + 900, t0 + 1250, reach, 0).slice(1),
      ]);
      setPose(atk, atk.kind, t0 + 900);
    } else {
      impact = t0 + 500;
      track(atk, [...walk(t0, t0 + 420, 0, reach), [t0 + 760, reach], ...walk(t0 + 760, t0 + 1150, reach, 0).slice(1)]);
      setPose(atk, strike, t0 + 420);
      setPose(atk, atk.kind, t0 + 760);
    }
    hitSpark(parent, def.x - def.dir * 6, def.ground - 60, impact);
    react(parent, def, impact, outcome);
    return impact;
  };

  /**
   * Stationed cannon fires at `aim`: firing pose 200–800 with recoil, the
   * ball leaving the muzzle at 240 on a ballistic arc (steady across, lifted
   * by a parabola), longer and higher the farther it flies. Returns the
   * impact time.
   */
  const fire = (parent: Element, can: TroopHandle, aim: Point, t0: number, onImpact?: () => void) => {
    setPose(can, 'cannonFire', t0 + 200);
    anim(
      can.outer,
      [{ transform: 'translateX(0)' }, { transform: `translateX(${-can.dir * 8}px)`, offset: 0.25 }, { transform: 'translateX(0)' }],
      t0 + 220,
      400,
      { composite: 'add' }
    );
    setPose(can, can.kind, t0 + 800);
    const mx = can.x + can.dir * MUZZLE_DX;
    const my = can.ground - MUZZLE_DY;
    const dist = Math.hypot(aim.x - mx, aim.y - my);
    const flight = Math.min(BALL_MAX_FLIGHT, BALL_FLIGHT + Math.max(0, dist - 200) * 0.3);
    const lift = Math.max(26, dist * 0.18);
    const frames: Keyframe[] = [];
    for (let i = 0; i <= BALL_STEPS; i++) {
      const f = i / BALL_STEPS;
      const x = mx + (aim.x - mx) * f;
      const y = my + (aim.y - my) * f - 4 * lift * f * (1 - f);
      frames.push({ transform: `translate(${x}px,${y}px)`, offset: f });
    }
    const launch = t0 + 240;
    const ball = spawn('circle', { r: 6, fill: C['fight.ball'], stroke: C['black'] }, parent) as SVGCircleElement;
    ball.style.opacity = '0';
    const travel = anim(ball, frames, launch, flight, { easing: 'linear' });
    // The ball's landing: the wall's fall is tied to this moment, not to a
    // timer. One attachment per travel; a cancelled animation never fires.
    if (onImpact) {
      travel.addEventListener('finish', onImpact, { once: true });
      detachImpact = () => travel.removeEventListener('finish', onImpact);
    }
    show(ball, launch);
    hide(ball, launch + flight);
    return launch + flight;
  };

  /** Fire at a troop: a hit sparks and lands the outcome; a miss falls short
   *  on the cannon's side and the target hops clear. */
  const shoot = (parent: Element, can: TroopHandle, def: TroopHandle, t0: number, outcome: ShotOutcome) => {
    if (outcome === 'miss') {
      const dx = can.x - def.x;
      const dy = can.ground - def.ground;
      const len = Math.hypot(dx, dy) || 1;
      const short = Math.min(MISS_SHORT, len / 2);
      const land = { x: def.x + (dx / len) * short, y: def.ground - 4 + (dy / len) * short };
      const at = fire(parent, can, land, t0);
      poof(parent, land.x, poofY(land.y + 4, 0.45), at, 0.45);
      dodge(def, at);
      return;
    }
    const at = fire(parent, can, { x: def.x, y: def.ground - BODY_HIT_H }, t0);
    hitSpark(parent, def.x, def.ground - BODY_HIT_H, at);
    react(parent, def, at, outcome);
  };

  const finish = (onDone?: () => void) => {
    flushToggles();
    const timer = window.setTimeout(() => onDone?.(), Math.max(maxEnd + 250, 400));
    return () => {
      window.clearTimeout(timer);
      detachImpact?.();
      for (const a of anims) a.cancel();
      for (const n of spawned) n.remove();
    };
  };

  return { spawn, anim, show, setPose, track, walk, hitSpark, poof, react, dodge, melee, fire, shoot, finish };
}

/**
 * Play one scene: collect every scheduled animation, then fire `onDone`
 * after the last one. Returns the cancel cleanup.
 */
export function playFights(svg: SVGElement, fights: Fight[], onDone?: () => void, scene: SceneLayout = { cx: CX }): () => void {
  const d = createDirector();
  const resultLabel = (parent: Element, at: number, str: string, color: string) => {
    const t = d.spawn('text', { x: scene.cx, y: H - 10, 'text-anchor': 'middle', fill: color, 'font-size': 15, 'font-weight': 700 }, parent) as SVGTextElement;
    t.textContent = str;
    t.setAttribute('paint-order', 'stroke');
    t.setAttribute('stroke', C['fight.outline']);
    t.setAttribute('stroke-width', '4');
    t.style.opacity = '0';
    d.show(t, at, 120);
  };

  // ---- build each fight ----
  const multi = fights.length > 1;
  const single = fights.length === 1;

  // Troop handles are bound from the refs the React layer reported.
  const troops = troopsIn(svg);

  fights.forEach((f, i) => {
    const row = multi ? svg.querySelector<SVGGElement>(`[data-row="${i}"]`)! : svg;
    const a = troops.get(`${i}-a`)!;
    const b = troops.get(`${i}-d`)!;
    // Sequential (map): each pair walks in from its side, fights, then the
    // next pair steps forward. Overlay: the demo's 250ms stagger.
    const tF = scene.sequential ? i * 1750 : i * 250;
    const severity = (side: 'a' | 'd') =>
      (side === 'a' ? f.outcome === 'killAttacker' : f.outcome === 'killDefender')
        ? ('kill' as const)
        : ('injure' as const);

    if (f.outcome === 'escape') {
      // Attacker thrusts at air; the injured defender scuttles away.
      const reach = b.x - a.x - (POSES.thrust.ax * K + 6);
      d.setPose(a, 'thrust', tF + 120);
      d.track(a, [
        [tF, 0], [tF + 120, 0], [tF + 420, -a.dir * 10],
        [tF + 560, reach], [tF + 900, reach],
        ...d.walk(tF + 900, tF + 1250, reach, 0).slice(1),
      ]);
      d.setPose(a, a.kind, tF + 900);
      d.anim(
        b.outer,
        [
          { transform: 'translateX(0)' },
          { transform: 'translateX(10px) translateY(-6px)', offset: 0.25 },
          { transform: 'translateX(80px)' },
        ],
        tF + 380,
        450,
        { easing: 'ease-out' }
      );
      if (single) resultLabel(row, tF + 1200, 'Defender escapes', C['fight.flee']);
      return;
    }

    const atkWins = f.outcome === 'killDefender' || f.outcome === 'injureDefender';
    const atk = atkWins ? a : b;
    const def = atkWins ? b : a;
    const out = severity(atkWins ? 'd' : 'a');

    let label: string;
    let color = C['fight.kill'];
    if (atk.kind === 'cannonStationed') {
      // Stationed cannon wins: it fires rather than closing to melee.
      d.shoot(row, atk, def, tF, out);
      label = out === 'kill' ? 'Target killed' : 'Target injured';
      if (out === 'injure') color = C['fight.wound'];
    } else {
      // Melee: the robber swings its staff; kills read as thrusts, wounds as slashes.
      const strike = atk.kind === 'robber' ? 'robberStrike' : out === 'kill' ? 'thrust' : 'slash';
      const hit = d.melee(row, atk, def, tF, out, strike);
      label = f.sack ? 'Robber defeated'
        : out === 'kill' ? `${atkWins ? 'Defender' : 'Attacker'} killed`
        : `${atkWins ? 'Defender' : 'Attacker'} injured`;
      if (f.sack) color = C['fight.sack'];
      else if (out === 'injure') color = C['fight.wound'];
      if (f.sack) {
        // The sack appears where the robber fell and flies to the victor.
        const sack = d.spawn('image', { href: BATTLE_ART.sack.href, x: -16, y: -40, width: 32, height: 40 }, row) as SVGImageElement;
        sack.style.opacity = '0';
        d.anim(
          sack,
          [
            { transform: `translate(${b.x - 10}px,${GROUND}px) scale(.4)`, opacity: 0 },
            { transform: `translate(${b.x - 10}px,${GROUND}px) scale(1)`, opacity: 1, offset: 0.2 },
            { transform: `translate(${b.x - 10}px,${GROUND}px) scale(1)`, opacity: 1, offset: 0.5 },
            { transform: `translate(${(b.x + a.x) / 2}px,${GROUND - 90}px) scale(1)`, opacity: 1, offset: 0.75 },
            { transform: `translate(${a.x}px,${GROUND - 30}px) scale(.6)`, opacity: 0 },
          ],
          hit + 450,
          1100
        );
      }
    }
    if (scene.labels === false) { /* map mode: badges show rolls, × marks show outcomes */ }
    else if (single) resultLabel(row, tF + 1200, label, color);
    else {
      const lbl = d.spawn('text', { x: scene.labelX ?? scene.cx + 175, y: GROUND - 40, 'text-anchor': scene.labelAnchor ?? 'start', fill: color, 'font-size': 26, 'font-weight': 700 }, row) as SVGTextElement;
      lbl.textContent = label;
      lbl.setAttribute('paint-order', 'stroke');
      lbl.setAttribute('stroke', C['fight.outline']);
      lbl.setAttribute('stroke-width', '4');
      lbl.style.opacity = '0';
      d.show(lbl, tF + 1200, 120);
    }
  });

  return d.finish(onDone);
}

/**
 * Play a cannon shot. The scene drew the cannon as troop `cannon` and each
 * troop target as `target-<i>`; a target without a troop is struck at its
 * stage `point`. Separate shots go one after another; a splash fires one
 * ball that bursts over the targets' center, each then meeting its own roll.
 * Returns the cancel cleanup.
 */
function playShot(
  svg: Element,
  targets: { outcome: ShotOutcome; point: Point }[],
  splash: boolean,
  onDone?: () => void,
  onImpact?: () => void
): () => void {
  const d = createDirector();
  const troops = troopsIn(svg);
  const can = troops.get('cannon');
  if (!can || targets.length === 0) return d.finish(onDone);
  const handles = targets.map((_, i) => troops.get(`target-${i}`));

  if (splash) {
    const aim = {
      x: targets.reduce((sum, t) => sum + t.point.x, 0) / targets.length,
      y: targets.reduce((sum, t) => sum + t.point.y, 0) / targets.length,
    };
    const hit = d.fire(svg, can, aim, 0);
    d.hitSpark(svg, aim.x, aim.y, hit);
    d.poof(svg, aim.x, aim.y, hit, 1.5);
    targets.forEach(({ outcome }, i) => {
      const t = handles[i];
      if (!t) return;
      const at = hit + i * SPLASH_STAGGER;
      if (outcome === 'miss') d.dodge(t, at);
      else d.react(svg, t, at, outcome);
    });
    return d.finish(onDone);
  }

  targets.forEach(({ outcome, point }, i) => {
    const t0 = i * SHOT_INTERVAL;
    const t = handles[i];
    if (t) {
      d.shoot(svg, can, t, t0, outcome);
      return;
    }
    // A bare target (a wall): a breach bursts it, anything else glances off.
    // The impact callback rides this ball's travel only — duel shots and
    // melee animations are untouched.
    const hit = d.fire(svg, can, point, t0, outcome === 'kill' ? onImpact : undefined);
    d.hitSpark(svg, point.x, point.y, hit);
    d.poof(svg, point.x, point.y, hit, outcome === 'kill' ? 1.4 : 0.45);
  });
  return d.finish(onDone);
}

/** Collect the troop layer refs the render pass placed under data-* hooks. */
function troopsIn(svg: Element): Map<string, TroopHandle> {
  const map = new Map<string, TroopHandle>();
  for (const outer of svg.querySelectorAll<SVGGElement>('[data-troop]')) {
    const { troop: key, x, ground, dir, kind } = outer.dataset;
    const layers = new Map<string, SVGGElement>();
    for (const l of outer.querySelectorAll<SVGGElement>('[data-pose]')) layers.set(l.dataset.pose!, l);
    map.set(key!, { outer, layers, x: +x!, ground: +ground!, kind: kind!, dir: dir === '1' ? 1 : -1, current: kind! });
  }
  return map;
}

// ---------------------------------------------------------------- component

/**
 * One troop's pose stack at its feet spot (x, ground), mirrored to face
 * right when `dir` is +1, tagged with the data-* hooks the engine binds.
 */
const TroopPoses: React.FC<{ id: string; troop: FightTroop; x: number; ground: number; dir: 1 | -1; k: number }> = ({
  id,
  troop,
  x,
  ground,
  dir,
  k,
}) => (
  <g data-troop={id} data-x={x} data-ground={ground} data-dir={dir} data-kind={troop.kind}>
    <g transform={dir > 0 ? `translate(${2 * x},0) scale(-1,1)` : undefined}>
      {[troop.kind, ...(TROOP_POSES[troop.kind] ?? [])].map((name, j) => (
        <PoseLayer key={name} name={name} color={troop.color} x={x} ground={ground} k={k} show={j === 0} />
      ))}
    </g>
  </g>
);

/**
 * One fight row: the clash-line marker plus the pair's pose stacks. Used by
 * both the modal overlay stage (own <svg>) and the in-map layer (fragment
 * inside MiniView). `x0`/`x1` are the pair's fight spots in row coords.
 */
const FightRow: React.FC<{
  f: Fight;
  i: number;
  x0: number;
  x1: number;
  cx: number;
  showLine: boolean;
  k: number;
  ground: number;
}> = ({ f, i, x0, x1, cx, showLine, k, ground }) => (
  <>
    {showLine && <line x1={cx} y1={46} x2={cx} y2={ground} stroke={C['fight.line']} strokeWidth={2} strokeDasharray="6 5" opacity={0.6} />}
    {(['a', 'd'] as const).map((side) => {
      const x = side === 'a' ? x0 : x1;
      return (
        <TroopPoses
          key={side}
          id={`${i}-${side}`}
          troop={side === 'a' ? f.attacker : f.defender}
          x={x}
          ground={ground}
          dir={x < cx ? 1 : -1}
          k={k}
        />
      );
    })}
  </>
);

/**
 * The stage itself: rows of troop pairs on a shared ground, playing the
 * choreography from `fights`. Pairs are positioned like the demo: attacker
 * left, defender right of the center line.
 */
export const FightStage: React.FC<FightStageProps> = ({ fights, onDone }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const multi = fights.length > 1;
  const sc = multi ? 0.46 : 1;
  // Demo spacing: attacker left, defender right of the center line.
  const AX = 120;
  const DX = 360;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    return playFights(svg, fights, onDone);
  }, [fights, onDone]);

  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet">
      <rect x={0} y={GROUND - 4} width={W} height={H - GROUND + 4} fill={C['fight.ground']} />
      {fights.map((f, i) => {
        const rowY = multi ? 80 + i * 66 : GROUND;
        const inner = (
          <FightRow
            f={f}
            i={i}
            x0={AX}
            x1={DX}
            cx={CX}
            showLine
            k={K}
            ground={GROUND}
          />
        );
        return multi ? (
          <g key={i} data-row={i} transform={`translate(${W * (1 - sc) / 2},${rowY - GROUND * sc}) scale(${sc})`}>
            {inner}
          </g>
        ) : (
          <g key={i} data-row={i}>
            {inner}
          </g>
        );
      })}
    </svg>
  );
};

/** Figure heights: map troops stand TROOP_R·SOLDIER_ICON_HEIGHT tall; the
 *  stage's standing soldier is 110 row units (66 game units × K). Scaling
 *  by this makes replay troops the same size as the armies' troops. */
const MAP_K = (TROOP_R * SOLDIER_ICON_HEIGHT) / 110;
/** A TroopSlot's y is its label center; its feet stand this far below (see BattleTroop). */
const FEET_BELOW_LABEL = TROOP_R * (SOLDIER_ICON_HEIGHT - SOLDIER_ICON_LIFT);

/**
 * In-map replay: the same choreography, drawn as world-coords <g> rows inside
 * MiniView. Each row is anchored on the clash line at (`x`, `f.rowY`) — the
 * row the pair actually stood on — and scaled so the soldier figure matches
 * the armies' troop sprites (TROOP_R·SOLDIER_ICON_HEIGHT world px ≙ 125 row
 * units). The caller (BattleScene) hides the paired troops in the armies
 * view for the duration — unpaired troops stay put as the waiting columns.
 *
 * The pair fights in place: ±MAP_GAP row units from the line (matching the
 * lineup's FIGHT_GAP so lunges have room). Each troop carries its roll badge
 * overhead; pairs resolve one after another.
 */
export const MapFightLayer: React.FC<{
  fights: Fight[];
  /** Clash-line x in world coords (the vertex). */
  x: number;
  onDone?: () => void;
}> = ({ fights, x, onDone }) => {
  const gRef = useRef<SVGGElement>(null);
  // Fight spots match the resolved lineup's FIGHT_GAP so the armies' troops
  // already stand where the animation starts — no shuffle on hand-off.
  const gap = Math.round(FIGHT_GAP / MAP_K);

  useEffect(() => {
    const g = gRef.current;
    if (!g) return;
    return playFights(g, fights, onDone, { cx: CX, sequential: true, labels: false });
  }, [fights, onDone]);

  return (
    <g ref={gRef}>
      {fights.map((f, i) => {
        const feetY = (f.rowY ?? 0) + FEET_BELOW_LABEL;
        return (
          <g key={i} data-row={i} transform={`translate(${x - CX * MAP_K},${feetY - GROUND * MAP_K}) scale(${MAP_K})`}>
            <FightRow f={f} i={i} x0={CX - gap} x1={CX + gap} cx={CX} showLine={false} k={K} ground={GROUND} />
          </g>
        );
      })}
    </g>
  );
};

/**
 * In-map cannon shot replay, in arena coords: the cannon fires from its spot,
 * each troop target stands on its own spot facing it, and a bare target (a
 * wall) is struck where it stands. Troops are drawn at the armies' size, so
 * the caller hides the same troops in its lineup for the duration.
 */
export const MapShotLayer: React.FC<{
  shot: ShotScene;
  onDone?: () => void;
  /** The ball's landing on a bare target (a wall): the wall may fall then. */
  onImpact?: () => void;
}> = ({ shot, onDone, onImpact }) => {
  const gRef = useRef<SVGGElement>(null);
  const { cannon, cannonAt, targets } = shot;
  // Stage coords: arena / MAP_K; troops stand on their slot's feet line and
  // take the ball in the body, a bare target where it stands.
  const aimX = targets.reduce((sum, t) => sum + t.at.x, 0) / Math.max(1, targets.length);
  const stage = useMemo(
    () =>
      shot.targets.map((t) => {
        const x = t.at.x / MAP_K;
        if (!t.troop) return { x, ground: t.at.y / MAP_K, point: { x, y: t.at.y / MAP_K } };
        const ground = (t.at.y + FEET_BELOW_LABEL) / MAP_K;
        return { x, ground, point: { x, y: ground - BODY_HIT_H } };
      }),
    [shot]
  );

  useEffect(() => {
    const g = gRef.current;
    if (!g) return;
    return playShot(
      g,
      shot.targets.map((t, i) => ({ outcome: t.outcome, point: stage[i].point })),
      shot.splash,
      onDone,
      onImpact
    );
  }, [shot, stage, onDone, onImpact]);

  return (
    <g ref={gRef} transform={`scale(${MAP_K})`} pointerEvents="none">
      <TroopPoses
        id="cannon"
        troop={cannon}
        x={cannonAt.x / MAP_K}
        ground={(cannonAt.y + FEET_BELOW_LABEL) / MAP_K}
        dir={aimX > cannonAt.x ? 1 : -1}
        k={K}
      />
      {targets.map((t, i) =>
        t.troop ? (
          <TroopPoses
            key={i}
            id={`target-${i}`}
            troop={t.troop}
            x={stage[i].x}
            ground={stage[i].ground}
            dir={cannonAt.x > t.at.x ? 1 : -1}
            k={K}
          />
        ) : null
      )}
    </g>
  );
};
