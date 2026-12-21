/**
 * Regression for the held-die projection: the die must follow the pointer to
 * the very bottom of the viewport (the old tray clamp cut the hold short at a
 * fraction of the screen height), and a release from a clamped hand must play
 * back from the release point without a jump.
 *
 * Exercises the real engine — three projection, Rapier physics, pointer
 * capture — behind three seams: a recording WebGLRenderer, controlled clocks,
 * and fixed randomness.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { onCommit, onSettled } = vi.hoisted(() => ({ onCommit: vi.fn(), onSettled: vi.fn() }));

// --- Three: keep everything real except a renderer that records poses -------
const recorded = vi.hoisted(() => ({
  frames: [] as { x: number; y: number; z: number }[][],
}));
/** Minimal structural view of what the engine hands WebGLRenderer.render. */
interface Renderable {
  type?: string;
  position?: { x: number; y: number; z: number; clone(): { project(camera: unknown): { x: number; y: number } } };
}
interface RenderCamera {
  updateMatrixWorld(): void;
}
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  return {
    ...actual,
    WebGLRenderer: class {
      setClearAlpha() {}
      setPixelRatio() {}
      setSize() {}
      render(scene: { children: Renderable[] }, camera: RenderCamera) {
        camera.updateMatrixWorld();
        const out: { x: number; y: number; z: number }[] = [];
        for (const child of scene.children) {
          if (child?.type !== 'Group' || !child.position) continue; // die groups only, not shadow planes
          const v = child.position.clone().project(camera);
          out.push({
            x: ((v.x + 1) / 2) * window.innerWidth,
            y: ((1 - v.y) / 2) * window.innerHeight,
            z: child.position.z,
          });
        }
        recorded.frames.push(out);
      }
      dispose() {}
    },
  };
});

import { createDiceEngine, type DiceEngine } from './diceEngine';

const LOOK = { body: '#f2c94c', pip: '#222222' };

let canvas: HTMLCanvasElement;
let hitLayer: HTMLDivElement;
let engine: DiceEngine | null = null;
let now = 0;
const rafQueue: { id: number; cb: (t: number) => void }[] = [];
let rafId = 1;
let saved: [number, number];

/** Deterministic LCG so rest poses, spins and throw speeds are stable. */
function seededRandom(): () => number {
  let s = 0x9e3779b9;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** happy-dom has no canvas raster: the drawing calls in faceMaterial and
 *  makeShadowTexture just need to exist. */
function stubCanvas2D(): void {
  const ctx = {
    fillStyle: '',
    fillRect: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    createRadialGradient: () => ({ addColorStop: () => {} }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  recorded.frames.length = 0;
  now = 1000;
  rafQueue.length = 0;
  rafId = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Math, 'random').mockImplementation(seededRandom());
  stubCanvas2D();
  vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => {
    const id = rafId++;
    rafQueue.push({ id, cb });
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    const i = rafQueue.findIndex((f) => f.id === id);
    if (i >= 0) rafQueue.splice(i, 1);
  });
  saved = [window.innerWidth, window.innerHeight];
  canvas = document.createElement('canvas');
  hitLayer = document.createElement('div');
  document.body.append(canvas, hitLayer);
});

afterEach(() => {
  engine?.destroy();
  engine = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.innerWidth = saved[0];
  window.innerHeight = saved[1];
  canvas.remove();
  hitLayer.remove();
});

/** One animation frame; the engine's tick re-queues itself when busy. */
function frame(ms = 16): void {
  const pending = rafQueue.splice(0, rafQueue.length);
  now += ms;
  for (const f of pending) f.cb(now);
}

function settleFrames(max: number): void {
  for (let i = 0; i < max && !onSettled.mock.calls.length; i++) frame();
}

async function offer(dice: number, w: number, h: number, lingerMs = 0): Promise<HTMLButtonElement> {
  window.innerWidth = w;
  window.innerHeight = h;
  engine = await createDiceEngine(canvas, hitLayer, { onCommit, onSettled }, lingerMs);
  const looks = Array.from({ length: dice }, () => LOOK);
  engine.offer('r1', looks, 'Throw your troop\u2019s die');
  frame(); // layout + rest placement + hit target
  const button = hitLayer.querySelector('button');
  expect(button, 'grab button was not offered').toBeTruthy();
  return button!;
}

const buttonCenter = (button: HTMLButtonElement) => ({
  x: parseFloat(button.style.left) + parseFloat(button.style.width) / 2,
  y: parseFloat(button.style.top) + parseFloat(button.style.height) / 2,
});

function pointer(type: string, button: HTMLButtonElement, x: number, y: number, id = 1): void {
  const e = new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true,
    clientX: x, clientY: y, pointerId: id, isPrimary: true,
  });
  // happy-dom has no real pointer capture; the engine only calls these.
  button.setPointerCapture = vi.fn();
  button.releasePointerCapture = vi.fn();
  button.hasPointerCapture = vi.fn(() => true);
  Object.defineProperty(e, 'timeStamp', { value: now });
  button.dispatchEvent(e);
}

const lastFrame = () => {
  const f = recorded.frames[recorded.frames.length - 1];
  expect(f, 'no frame was rendered').toBeTruthy();
  return f;
};

/** Screen pose of the dice after the latest render (world z stays available
 *  for the pair-midpoint check). */
const pose = () => lastFrame().map((p) => ({ x: p.x, y: p.y }));

describe('held die tracking', () => {
  it.each([
    [1280, 900, [630, 720, 810, 855, 899]],
    [390, 844, [590, 760, 802, 843]],
  ])('follows the pointer to the bottom edge (%sx%s)', async (w, h, ys) => {
    const button = await offer(1, w, h);
    const c = buttonCenter(button);
    pointer('pointerdown', button, c.x, c.y);
    engine!.setValues('r1', [5]);

    for (const y of [...ys, ...[...ys].reverse()]) {
      pointer('pointermove', button, w / 2, y);
      frame();
      const [die] = pose();
      expect(Math.abs(die.y - y), `die.y at pointer y=${y}`).toBeLessThan(1);
      expect(Math.abs(die.x - w / 2), `die.x at pointer y=${y}`).toBeLessThan(1);
    }
  });

  it('drops from the bottom without a jump, settles, and commits once', async () => {
    const w = 1280, h = 900;
    const button = await offer(1, w, h);
    const c = buttonCenter(button);
    pointer('pointerdown', button, c.x, c.y);
    engine!.setValues('r1', [5]);
    const bottom = h - 1;
    pointer('pointermove', button, w / 2, bottom);
    frame();
    const held = pose()[0];
    expect(Math.abs(held.y - bottom)).toBeLessThan(1);

    // Pause at the bottom (>60 ms → no fling velocity), then release.
    for (let i = 0; i < 5; i++) frame(20);
    pointer('pointerup', button, w / 2, bottom);
    frame();

    const first = pose()[0];
    expect(Math.hypot(first.x - held.x, first.y - held.y), 'first playback frame').toBeLessThan(5);

    settleFrames(700);
    expect(onSettled.mock.calls.map((c) => c[0])).toEqual(['r1']);
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual(['r1']);
    const landed = pose()[0];
    expect(landed.y, 'die settled offscreen').toBeLessThan(h);
    expect(landed.y, 'die settled above the tray').toBeGreaterThan(0);
    expect(hitLayer.querySelector('button'), 'grab button remained').toBeNull();
  });

  it('keeps the pair centered on the pointer through the old cutoff', async () => {
    const w = 1280, h = 900;
    const button = await offer(2, w, h);
    const c = buttonCenter(button);
    pointer('pointerdown', button, c.x, c.y);
    engine!.setValues('r1', [3, 4]);
    const y = 855;
    pointer('pointermove', button, w / 2, y);
    frame();
    const [a, b] = pose();
    expect(Math.abs((a.x + b.x) / 2 - w / 2), 'pair midpoint x').toBeLessThan(1);
    expect(Math.abs((a.y + b.y) / 2 - y), 'pair midpoint y').toBeLessThan(1);
    expect(Math.abs(a.x - b.x), 'pair spread x').toBeGreaterThan(1);
  });

  it('returns a cancelled drag from the bottom into the tray', async () => {
    const w = 1280, h = 900;
    const button = await offer(1, w, h);
    const c = buttonCenter(button);
    pointer('pointerdown', button, c.x, c.y);
    engine!.setValues('r1', [5]);
    const bottom = h - 1;
    pointer('pointermove', button, w / 2, bottom);
    frame(20);
    pointer('pointermove', button, w / 2, bottom - 40);
    pointer('pointercancel', button, w / 2, bottom - 40);
    frame();
    const first = pose()[0];
    expect(first.y, 'cancelled die jumped up-screen').toBeLessThan(bottom);
    settleFrames(700);
    expect(onSettled.mock.calls.map((c) => c[0])).toEqual(['r1']);
    const landed = pose()[0];
    expect(landed.y, 'cancelled die settled offscreen').toBeLessThan(h);
    expect(hitLayer.querySelector('button')).toBeNull();
  });
});
