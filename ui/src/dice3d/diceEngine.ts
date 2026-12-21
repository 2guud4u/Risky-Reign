/**
 * The 3D dice engine: a transparent WebGL overlay where dice are grabbed,
 * thrown and land on values the server decided (plans/dice_roll_animation_research.md).
 *
 * Each roll is a Group with its own Rapier world, so several rolls (a battle's
 * troops, both duel sides) can fly at once without disturbing each other.
 * A throw is fast-forwarded to rest while recording every step; the pips are
 * then re-mapped — at the fastest spin, where nobody can see it — so the face
 * that lands up shows the server's value, and the recording plays back.
 *
 * Loaded lazily (three + Rapier are heavy); see DiceTray.tsx for the React side.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { PIPS } from './pips';

export interface DieLook {
  body: string;
  pip: string;
}

export interface DiceEngineCallbacks {
  /** The player grabbed or tapped an offered roll: emit it to the server now. */
  onCommit: (id: string) => void;
  /** The roll's dice came to rest showing their server values. */
  onSettled: (id: string) => void;
}

/** Per-roll presentation choices (see DiceRollSpec). */
export interface RollOptions {
  /** How long the settled dice stay before leaving; default: the engine's. */
  lingerMs?: number;
}

const STEP = 1 / 60;
const HOLD_Y = 3;
const HALF = 0.5;
const ROUND = 0.12;
const MAX_STEPS = 600;
const GRAVITY = 60;
const MAX_THROW = 35;
/** rad/s: above this a pip swap is a blur. */
const SPIN_HIDE = 12;
const TAP_MS = 220;
const TAP_PX = 8;
const SHAKE_MIN_MS = 350;
const SHAKE_MAX_MS = 2000;
const LEAVE_MS = 250;
const TILT = (62 * Math.PI) / 180;
/** Release conversion: the recorded flight rejoins the physical one this fast. */
const REJOIN_MS = 200;
/** Die size, in screen pixels per die edge. Bigger → bigger dice. The tray
 *  walls and camera scale off the same unit, so raising/lowering this resizes
 *  the dice everywhere; the clamps bound it per viewport (phones → large
 *  monitors). */
const DIE_PX = { min: 40, base: 10, max: 68 };

// BoxGeometry material order: +x, -x, +y, -y, +z, -z. Opposite faces sum to 7.
const FACE_VALUES = [3, 4, 1, 6, 2, 5];
const NORMALS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));

type Phase = 'resting' | 'holding' | 'shaking' | 'playing' | 'settled' | 'leaving';

interface SwapPlan {
  R: THREE.Quaternion;
  frame: number;
  applied: boolean;
}

interface Die {
  group: THREE.Group;
  mesh: THREE.Mesh;
  shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  rb: RAPIER.RigidBody;
  /** x,y,z,qx,qy,qz,qw per recorded step. */
  frames: Float32Array;
  spins: Float32Array;
  landed: THREE.Vector3;
  plan: SwapPlan | null;
}

interface Group {
  id: string;
  world: RAPIER.World;
  walls: RAPIER.RigidBody | null;
  dice: Die[];
  phase: Phase;
  values: number[] | null;
  committed: boolean;
  hand: THREE.Vector3;
  /** Where throwGroup released the dice from holding: the flight recording
   *  starts here and rejoins physics over REJOIN_MS. */
  launch: THREE.Vector3 | null;
  holdSpin: THREE.Vector3;
  samples: { t: number; x: number; z: number }[];
  pressAt: number;
  pressX: number;
  pressY: number;
  moved: boolean;
  shakeStart: number;
  shakeBase: THREE.Vector3;
  frameCount: number;
  playStart: number;
  settledAt: number;
  leaveAt: number;
  lingerMs: number;
  hit: HTMLButtonElement | null;
  pointerId: number | null;
}

const rand = () => Math.random() - 0.5;
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpNdc = new THREE.Vector2();

/** Die k's offset from a group center: pairs spread ±0.65 in x, ±0.15 in z. */
function setHeldPosition(out: THREE.Vector3, center: THREE.Vector3, index: number, count: number): void {
  out.set(
    center.x + (index - (count - 1) / 2) * 1.3,
    HOLD_Y,
    center.z + (count === 1 ? 0 : index % 2 ? 0.15 : -0.15)
  );
}

export class DiceEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  private geom = new RoundedBoxGeometry(1, 1, 1, 4, ROUND);
  private materials = new Map<string, THREE.MeshStandardMaterial[]>();
  private shadowTex: THREE.Texture;
  private groups = new Map<string, Group>();
  private tray = { hx: 8, hz: 5, halfW: 8, halfH: 5 };
  private raf = 0;
  private last = 0;
  private acc = 0;
  private ray = new THREE.Raycaster();
  private holdPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -HOLD_Y);
  /** Throws waiting for their frame: each one simulates a whole flight, so
   *  at most one runs per frame. */
  private pending: (() => void)[] = [];
  private threw = false;
  private timers = new Set<number>();

  constructor(
    private canvas: HTMLCanvasElement,
    private hitLayer: HTMLElement,
    private cb: DiceEngineCallbacks,
    private lingerMs: number
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setClearAlpha(0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.camera.up.set(0, 0, -1);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4a55, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(4, 10, 6);
    this.scene.add(sun);
    this.shadowTex = makeShadowTexture();
    this.layout();
    window.addEventListener('resize', this.layout);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    for (const t of this.timers) window.clearTimeout(t);
    window.removeEventListener('resize', this.layout);
    for (const id of [...this.groups.keys()]) this.dispose(id);
    this.geom.dispose();
    this.shadowTex.dispose();
    for (const mats of this.materials.values()) mats.forEach((m) => { m.map?.dispose(); m.dispose(); });
    this.renderer.dispose();
  }

  has(id: string): boolean {
    return this.groups.has(id);
  }

  /** Offer dice to the local player: they rest in the tray, grabbable. */
  offer(id: string, looks: DieLook[], label: string, opts: RollOptions = {}): void {
    this.dropLeaving(id);
    if (this.groups.has(id)) return;
    const g = this.createGroup(id, looks, opts);
    // The new group already counts as resting; later offers sit to its right.
    const offset = (this.countPhase('resting') - 1) * 2.6;
    looks.forEach((_, k) => {
      const x = THREE.MathUtils.clamp(offset + (k - (looks.length - 1) / 2) * 1.4, -this.tray.hx + 1, this.tray.hx - 1);
      g.dice[k].rb.setTranslation({ x, y: 1.6 + k * 0.4, z: this.tray.hz * 0.3 }, true);
      g.dice[k].rb.setRotation(new THREE.Quaternion().random(), true);
    });
    g.phase = 'resting';
    g.hit = this.createHitTarget(g, label);
    this.kick();
  }

  /** Someone else's (or the server's) roll: throw it in from an edge. */
  throwIn(id: string, looks: DieLook[], values: number[], opts: RollOptions = {}): void {
    this.dropLeaving(id);
    let g = this.groups.get(id);
    if (g && g.phase !== 'resting') {
      this.setValues(id, values);
      return;
    }
    if (!g) g = this.createGroup(id, looks, opts);
    this.removeHitTarget(g);
    g.values = values;
    const side = Math.random() < 0.5 ? -1 : 1;
    const z = rand() * this.tray.hz;
    const sx = side * (this.tray.hx - 1.2);
    // Held at the edge until its throw gets a frame.
    g.dice.forEach((d, k) => {
      d.rb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      d.rb.setTranslation({ x: sx, y: HOLD_Y, z: z + (k - (g.dice.length - 1) / 2) * 1.3 }, true);
      d.rb.setRotation(new THREE.Quaternion().random(), true);
    });
    const thrown = g;
    this.pending.push(() => {
      if (this.groups.get(id) !== thrown || thrown.phase !== 'resting') return;
      const tx = rand() * this.tray.hx, tz = rand() * this.tray.hz;
      const len = Math.hypot(tx - sx, tz - z) || 1;
      const speed = 16 + Math.random() * 6;
      this.throwGroup(thrown, ((tx - sx) / len) * speed, ((tz - z) / len) * speed);
    });
    this.kick();
  }

  /** Tap path for an offered roll (keyboard / button / quick tap). */
  tap(id: string): void {
    const g = this.groups.get(id);
    if (!g || g.phase !== 'resting' || g.values) return;
    this.commit(g);
    this.startShake(g);
  }

  setValues(id: string, values: number[]): void {
    const g = this.groups.get(id);
    if (!g || g.values) return;
    // The server rolled for an offer nobody grabbed (deadline, disconnect): throw it in.
    if (g.phase === 'resting') {
      this.throwIn(id, [], values);
      return;
    }
    g.values = values;
    if (g.phase === 'playing') this.planSwaps(g, this.currentFrame(g));
    else if (g.phase === 'settled') {
      this.planSwaps(g, Infinity);
      this.settle(g);
      this.kick();
    }
  }

  /** Drop a roll that is no longer wanted. A throw already in the air plays out. */
  withdraw(id: string): void {
    const g = this.groups.get(id);
    if (!g) return;
    if (g.phase === 'resting' || g.phase === 'holding' || (g.phase === 'shaking' && !g.values)) this.leave(g);
  }

  /** A roll withdrawn and then wanted again: the shrinking dice make way for fresh ones. */
  private dropLeaving(id: string): void {
    if (this.groups.get(id)?.phase === 'leaving') this.dispose(id);
  }

  // ------------------------------------------------------------ groups

  private countPhase(p: Phase): number {
    let n = 0;
    for (const g of this.groups.values()) if (g.phase === p) n++;
    return n;
  }

  private createGroup(id: string, looks: DieLook[], opts: RollOptions): Group {
    const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    world.timestep = STEP;
    const dice = looks.map((look) => {
      const group = new THREE.Group();
      const mesh = new THREE.Mesh(this.geom, this.facesFor(look));
      group.add(mesh);
      this.scene.add(group);
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false })
      );
      shadow.rotation.x = -Math.PI / 2;
      this.scene.add(shadow);
      const rb = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.3).setAngularDamping(0.6).setCcdEnabled(true)
      );
      world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(HALF - ROUND, HALF - ROUND, HALF - ROUND, ROUND)
          .setRestitution(0.35)
          .setFriction(0.5)
          .setDensity(1),
        rb
      );
      return {
        group, mesh, shadow, rb,
        frames: new Float32Array(MAX_STEPS * 7),
        spins: new Float32Array(MAX_STEPS),
        landed: new THREE.Vector3(0, 1, 0),
        plan: null,
      };
    });
    const g: Group = {
      id, world, walls: null, dice, phase: 'resting', values: null, committed: false,
      hand: new THREE.Vector3(), launch: null, holdSpin: new THREE.Vector3(), samples: [],
      pressAt: 0, pressX: 0, pressY: 0, moved: false,
      shakeStart: 0, shakeBase: new THREE.Vector3(),
      frameCount: 0, playStart: 0, settledAt: 0, leaveAt: 0, lingerMs: opts.lingerMs ?? this.lingerMs,
      hit: null, pointerId: null,
    };
    this.buildWalls(g);
    this.groups.set(id, g);
    return g;
  }

  private dispose(id: string): void {
    const g = this.groups.get(id);
    if (!g) return;
    this.removeHitTarget(g);
    for (const d of g.dice) {
      this.scene.remove(d.group, d.shadow);
      d.shadow.geometry.dispose();
      d.shadow.material.dispose();
    }
    g.world.free();
    this.groups.delete(id);
  }

  private leave(g: Group): void {
    this.removeHitTarget(g);
    g.phase = 'leaving';
    g.leaveAt = performance.now();
    this.kick();
  }

  private commit(g: Group): void {
    if (g.committed) return;
    g.committed = true;
    this.cb.onCommit(g.id);
  }

  private facesFor(look: DieLook): THREE.MeshStandardMaterial[] {
    const key = `${look.body}|${look.pip}`;
    let mats = this.materials.get(key);
    if (!mats) {
      mats = FACE_VALUES.map((v) => faceMaterial(v, look));
      this.materials.set(key, mats);
    }
    return mats;
  }

  // ------------------------------------------------------------ layout

  private layout = (): void => {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    // One world unit = one die edge, sized to the viewport (see DIE_PX).
    const diePx = THREE.MathUtils.clamp(Math.min(w, h) / DIE_PX.base, DIE_PX.min, DIE_PX.max);
    const halfH = h / 2 / diePx, halfW = w / 2 / diePx;
    Object.assign(this.camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH, near: 0.1, far: 200 });
    this.camera.position.set(0, 50 * Math.sin(TILT), 50 * Math.cos(TILT));
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.tray = { hx: halfW - 0.6, hz: halfH / Math.sin(TILT) - 0.9, halfW, halfH };
    for (const g of this.groups.values()) this.buildWalls(g);
    this.kick();
  };

  private buildWalls(g: Group): void {
    if (g.walls) g.world.removeRigidBody(g.walls);
    const walls = g.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const { hx, hz } = this.tray;
    const box = (bx: number, by: number, bz: number, x: number, y: number, z: number) =>
      g.world.createCollider(
        RAPIER.ColliderDesc.cuboid(bx, by, bz).setTranslation(x, y, z).setRestitution(0.3).setFriction(0.6),
        walls
      );
    box(60, 0.5, 60, 0, -0.5, 0);
    box(60, 0.5, 60, 0, 12.5, 0);
    box(0.5, 12, 60, -hx - 0.5, 6, 0);
    box(0.5, 12, 60, hx + 0.5, 6, 0);
    box(60, 12, 0.5, 0, 6, -hz - 0.5);
    box(60, 12, 0.5, 0, 6, hz + 0.5);
    g.walls = walls;
  }

  // ------------------------------------------------------------ input

  private createHitTarget(g: Group, label: string): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.setAttribute('aria-label', label);
    el.title = label;
    el.style.cssText =
      'position:absolute;width:0;height:0;border-radius:12px;background:transparent;border:0;padding:0;' +
      'pointer-events:auto;touch-action:none;cursor:grab;outline-offset:2px;';
    el.addEventListener('pointerdown', (e) => this.onDown(g, e));
    el.addEventListener('pointermove', (e) => this.onMove(g, e));
    el.addEventListener('pointerup', (e) => this.onUp(g, e, false));
    el.addEventListener('pointercancel', (e) => this.onUp(g, e, true));
    el.addEventListener('click', (e) => {
      // Keyboard activation (detail 0) is the tap path; pointer clicks were handled on up.
      if (e.detail === 0) this.tap(g.id);
    });
    this.hitLayer.appendChild(el);
    return el;
  }

  private removeHitTarget(g: Group): void {
    g.hit?.remove();
    g.hit = null;
  }

  private placeHitTarget(g: Group): void {
    if (!g.hit) return;
    const box = new THREE.Box2(new THREE.Vector2(Infinity, Infinity), new THREE.Vector2(-Infinity, -Infinity));
    for (const d of g.dice) {
      tmpV.copy(d.group.position).project(this.camera);
      box.expandByPoint(new THREE.Vector2(((tmpV.x + 1) / 2) * window.innerWidth, ((1 - tmpV.y) / 2) * window.innerHeight));
    }
    const pad = (window.innerHeight / (this.tray.halfH * 2)) * 0.9;
    const s = g.hit.style;
    s.left = `${box.min.x - pad}px`;
    s.top = `${box.min.y - pad}px`;
    s.width = `${box.max.x - box.min.x + pad * 2}px`;
    s.height = `${box.max.y - box.min.y + pad * 2}px`;
  }

  /**
   * The pointer's ray against the hold plane — the die follows the pointer to
   * the very bottom of the viewport, not to a tray wall (the tray walls only
   * bound the physical flight; clamping the hand here cut the hold short and
   * flattened the velocity samples). NDC is only clamped to the viewport, so
   * captured pointers dragged beyond the window keep tracking.
   */
  private handPoint(e: PointerEvent, out: THREE.Vector3): THREE.Vector3 {
    tmpNdc.set(
      THREE.MathUtils.clamp((e.clientX / window.innerWidth) * 2 - 1, -1, 1),
      THREE.MathUtils.clamp(-(e.clientY / window.innerHeight) * 2 + 1, -1, 1)
    );
    this.ray.setFromCamera(tmpNdc, this.camera);
    this.ray.ray.intersectPlane(this.holdPlane, out);
    return out;
  }

  private onDown(g: Group, e: PointerEvent): void {
    if (g.phase !== 'resting' || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    g.hit?.setPointerCapture(e.pointerId);
    g.pointerId = e.pointerId;
    g.phase = 'holding';
    g.holdSpin.set(rand(), rand(), rand()).normalize();
    for (const d of g.dice) d.rb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    g.pressAt = e.timeStamp;
    g.pressX = e.clientX;
    g.pressY = e.clientY;
    g.moved = false;
    const p = this.handPoint(e, g.hand);
    g.samples = [{ t: e.timeStamp, x: p.x, z: p.z }];
    if (g.hit) g.hit.style.cursor = 'grabbing';
    this.commit(g);
    this.kick();
  }

  private onMove(g: Group, e: PointerEvent): void {
    if (g.phase !== 'holding' || e.pointerId !== g.pointerId) return;
    if (Math.hypot(e.clientX - g.pressX, e.clientY - g.pressY) > TAP_PX) g.moved = true;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ce of events.length ? events : [e]) {
      const p = this.handPoint(ce, g.hand);
      g.samples.push({ t: ce.timeStamp, x: p.x, z: p.z });
    }
    const cutoff = e.timeStamp - 150;
    while (g.samples.length > 2 && g.samples[0].t < cutoff) g.samples.shift();
  }

  private onUp(g: Group, e: PointerEvent, cancelled: boolean): void {
    if (g.phase !== 'holding' || e.pointerId !== g.pointerId) return;
    g.pointerId = null;
    this.removeHitTarget(g);
    if (!g.moved && e.timeStamp - g.pressAt < TAP_MS) {
      this.startShake(g);
      return;
    }
    let vx = 0, vz = 0;
    const last = g.samples[g.samples.length - 1];
    if (!cancelled && last && e.timeStamp - last.t <= 60) {
      const first = g.samples.find((s) => last.t - s.t <= 80) ?? last;
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.005) {
        vx = ((last.x - first.x) / dt) * 0.7;
        vz = ((last.z - first.z) / dt) * 0.7;
      }
    }
    // Any exit from holding converts to a safe launch — a cancelled drag too.
    this.throwGroup(g, vx, vz, true);
  }

  private startShake(g: Group): void {
    this.removeHitTarget(g);
    for (const d of g.dice) d.rb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    const c = new THREE.Vector3();
    for (const d of g.dice) {
      const p = d.rb.translation();
      c.x += p.x / g.dice.length;
      c.z += p.z / g.dice.length;
    }
    g.shakeBase.set(c.x, HOLD_Y, c.z);
    g.holdSpin.set(rand(), rand(), rand()).normalize();
    g.shakeStart = performance.now();
    g.phase = 'shaking';
    this.kick();
  }

  // ------------------------------------------------------------ throw

  /**
   * `fromHand`: entered from holding, so the dice start exactly where the
   * player let go — the physical tray walls may sit far from the pointer (at
   * the bottom of the screen), and a teleport there would read as a jump. The
   * launch point is clamped to what the rotating cubes fit in; the recording
   * carries the release-to-launch difference for the first REJOIN_MS so the
   * playback starts at the pointer with no jump.
   */
  private throwGroup(g: Group, vx: number, vz: number, fromHand = false): void {
    this.threw = true;
    let speed = Math.hypot(vx, vz);
    if (speed > MAX_THROW) {
      vx *= MAX_THROW / speed;
      vz *= MAX_THROW / speed;
      speed = MAX_THROW;
    }
    const drop = speed < 1.5;
    g.launch = null;
    if (fromHand) {
      const n = g.dice.length;
      const cx = THREE.MathUtils.clamp(g.hand.x, -(this.tray.hx - Math.sqrt(3) * HALF - 0.65 * (n - 1)), this.tray.hx - Math.sqrt(3) * HALF - 0.65 * (n - 1));
      const cz = THREE.MathUtils.clamp(g.hand.z, -(this.tray.hz - Math.sqrt(3) * HALF - (n > 1 ? 0.15 : 0)), this.tray.hz - Math.sqrt(3) * HALF - (n > 1 ? 0.15 : 0));
      g.dice.forEach((d, k) => {
        setHeldPosition(tmpV, tmpV2.set(cx, HOLD_Y, cz), k, n);
        d.rb.setTranslation({ x: tmpV.x, y: tmpV.y, z: tmpV.z }, true);
      });
      g.launch = new THREE.Vector3(cx, HOLD_Y, cz);
    }
    for (const d of g.dice) {
      d.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      d.rb.setLinvel({ x: vx * (1 + rand() * 0.2) + rand(), y: rand() * 2, z: vz * (1 + rand() * 0.2) + rand() }, true);
      const s = drop ? 0 : (1 / (2 * HALF)) * 0.8;
      d.rb.setAngvel({ x: vz * s + rand() * 10, y: rand() * 8, z: -vx * s + rand() * 10 }, true);
    }
    // Fast-forward to rest, recording every step.
    let calm = 0, steps = 0;
    while (steps < MAX_STEPS) {
      g.world.step();
      let moving = false;
      for (const d of g.dice) {
        const p = d.rb.translation(), q = d.rb.rotation(), w = d.rb.angvel(), v = d.rb.linvel();
        d.frames.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], steps * 7);
        const spin = Math.hypot(w.x, w.y, w.z);
        d.spins[steps] = spin;
        if (spin > 0.08 || Math.hypot(v.x, v.y, v.z) > 0.08) moving = true;
      }
      if (g.launch) {
        const rejoin = 1 - THREE.MathUtils.smoothstep(steps, 0, REJOIN_MS / 1000 / STEP);
        if (rejoin > 0) {
          const dx = (g.hand.x - g.launch.x) * rejoin, dz = (g.hand.z - g.launch.z) * rejoin;
          if (dx || dz) for (const d of g.dice) { d.frames[steps * 7] += dx; d.frames[steps * 7 + 2] += dz; }
        }
      }
      steps++;
      calm = moving ? 0 : calm + 1;
      if (calm >= 10) break;
    }
    g.frameCount = steps;
    for (const d of g.dice) {
      d.plan = null;
      const f = (steps - 1) * 7;
      tmpQ.set(d.frames[f + 3], d.frames[f + 4], d.frames[f + 5], d.frames[f + 6]);
      let best = 0, bestY = -2;
      NORMALS.forEach((n, k) => {
        const y = tmpV.copy(n).applyQuaternion(tmpQ).y;
        if (y > bestY) { bestY = y; best = k; }
      });
      d.landed = NORMALS[best];
    }
    g.phase = 'playing';
    g.playStart = performance.now();
    if (g.values) this.planSwaps(g, 0);
    this.kick();
  }

  /** The dice landed on their server values: report it, then leave after the linger. */
  private settle(g: Group): void {
    this.applyAllSwaps(g);
    this.cb.onSettled(g.id);
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      if (this.groups.get(g.id) === g && g.phase === 'settled') this.leave(g);
    }, g.lingerMs);
    this.timers.add(t);
  }

  /** Something is still moving. Dice asleep in the tray, or lingering on
   *  their result, need no frames: input and timers restart the loop. */
  private needsFrame(): boolean {
    if (this.pending.length > 0) return true;
    for (const g of this.groups.values()) {
      if (g.phase === 'settled') continue;
      if (g.phase !== 'resting' || g.dice.some((d) => !d.rb.isSleeping())) return true;
    }
    return false;
  }

  private currentFrame(g: Group): number {
    return Math.floor((performance.now() - g.playStart) / 1000 / STEP);
  }

  /** Value the mesh shows on a group-local normal: R⁻¹·n. */
  private shownValue(d: Die, n: THREE.Vector3): number {
    tmpV.copy(n).applyQuaternion(tmpQ.copy(d.mesh.quaternion).invert());
    let best = 0, bestDot = -2;
    NORMALS.forEach((m, k) => {
      const dot = m.dot(tmpV);
      if (dot > bestDot) { bestDot = dot; best = k; }
    });
    return FACE_VALUES[best];
  }

  private planSwaps(g: Group, fromFrame: number): void {
    if (!g.values) return;
    const last = g.frameCount - 1;
    g.dice.forEach((d, i) => {
      const target = g.values![i];
      if (this.shownValue(d, d.landed) === target) { d.plan = null; return; }
      // Axis-aligned normals → setFromUnitVectors yields a cube symmetry.
      const R = new THREE.Quaternion().setFromUnitVectors(NORMALS[FACE_VALUES.indexOf(target)], d.landed);
      let best = Math.min(Math.max(fromFrame, 2), last);
      const start = best;
      for (let k = start; k <= last; k++) if (d.spins[k] > d.spins[best]) best = k;
      // Too slow to hide anywhere after the value arrived: swap now.
      if (d.spins[best] < SPIN_HIDE) best = start;
      d.plan = { R, frame: best, applied: false };
    });
  }

  private applyAllSwaps(g: Group): void {
    for (const d of g.dice) if (d.plan && !d.plan.applied) {
      d.mesh.quaternion.copy(d.plan.R);
      d.plan.applied = true;
    }
  }

  // ------------------------------------------------------------ loop

  private kick(): void {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP) { this.acc -= STEP; steps++; }

    this.threw = false;
    this.pending.shift()?.();
    for (const g of [...this.groups.values()]) this.advance(g, steps, now);

    this.renderer.render(this.scene, this.camera);
    if (this.needsFrame()) this.kick();
  };

  private advance(g: Group, steps: number, now: number): void {
    switch (g.phase) {
      case 'resting':
      case 'holding':
      case 'shaking': {
        for (let s = 0; s < steps; s++) {
          if (g.phase === 'shaking') {
            const age = now - g.shakeStart;
            g.hand.copy(g.shakeBase).add(tmpV.set(Math.sin(age / 25) * 0.35, 0, Math.cos(age / 31) * 0.2));
            if (!this.threw && ((g.values && age >= SHAKE_MIN_MS) || age >= SHAKE_MAX_MS)) {
              const tx = rand() * this.tray.hx * 1.4, tz = rand() * this.tray.hz * 1.4;
              const len = Math.hypot(tx - g.hand.x, tz - g.hand.z) || 1;
              const speed = 16 + Math.random() * 6;
              this.throwGroup(g, ((tx - g.hand.x) / len) * speed, ((tz - g.hand.z) / len) * speed);
              this.advance(g, 0, now);
              return;
            }
          }
          if (g.phase !== 'resting') {
            g.dice.forEach((d, k) => {
              const q = d.rb.rotation();
              tmpQ.set(q.x, q.y, q.z, q.w).premultiply(tmpQ2.setFromAxisAngle(g.holdSpin, STEP * (k % 2 ? 3 : -3)));
              d.rb.setNextKinematicRotation(tmpQ);
              if (g.phase === 'holding') {
                // The hand follows the pointer anywhere on screen, past the
                // tray walls: the kinematic body must not be dragged through
                // them (the walls would shove it back up-screen). Rotate the
                // body in place; the displayed pose is set from the hand below.
                d.rb.setNextKinematicTranslation(d.rb.translation());
              } else {
                const p = d.rb.translation();
                const off = (k - (g.dice.length - 1) / 2) * 1.3;
                const tx = g.hand.x + off, tz = g.hand.z + (k % 2 ? 0.15 : -0.15);
                const a = 0.35;
                d.rb.setNextKinematicTranslation({ x: p.x + (tx - p.x) * a, y: p.y + (HOLD_Y - p.y) * a, z: p.z + (tz - p.z) * a });
              }
            });
          }
          g.world.step();
        }
        for (const d of g.dice) {
          const q = d.rb.rotation();
          d.group.quaternion.set(q.x, q.y, q.z, q.w);
          if (g.phase === 'holding') setHeldPosition(d.group.position, g.hand, g.dice.indexOf(d), g.dice.length);
          else {
            const p = d.rb.translation();
            d.group.position.set(p.x, p.y, p.z);
          }
        }
        if (g.phase === 'resting') this.placeHitTarget(g);
        break;
      }
      case 'playing': {
        const f = this.currentFrame(g);
        const k = Math.min(f, g.frameCount - 1);
        for (const d of g.dice) {
          const o = k * 7, fr = d.frames;
          d.group.position.set(fr[o], fr[o + 1], fr[o + 2]);
          d.group.quaternion.set(fr[o + 3], fr[o + 4], fr[o + 5], fr[o + 6]);
          if (d.plan && !d.plan.applied && k >= d.plan.frame) {
            d.mesh.quaternion.copy(d.plan.R);
            d.plan.applied = true;
          }
        }
        if (f >= g.frameCount - 1) {
          g.phase = 'settled';
          g.settledAt = now;
          if (g.values) this.settle(g);
        }
        break;
      }
      case 'settled':
        break;
      case 'leaving': {
        const t = Math.min((now - g.leaveAt) / LEAVE_MS, 1);
        const s = 1 - t * t;
        for (const d of g.dice) d.group.scale.setScalar(Math.max(s, 0.001));
        if (t >= 1) {
          this.dispose(g.id);
          return;
        }
        break;
      }
    }
    for (const d of g.dice) placeShadow(d);
  }
}

function placeShadow(d: Die): void {
  const y = d.group.position.y;
  d.shadow.position.set(d.group.position.x + y * 0.15, 0.01, d.group.position.z + y * 0.1);
  const s = (1.3 + y * 0.2) * d.group.scale.x;
  d.shadow.scale.set(s, s, 1);
  d.shadow.material.opacity = THREE.MathUtils.clamp(1 - y * 0.18, 0.2, 1) * 0.8;
}

function faceMaterial(value: number, look: DieLook): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = look.body;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = look.pip;
  for (const [x, y] of PIPS[value]) {
    g.beginPath();
    g.arc(x * 128, y * 128, 11, 0, Math.PI * 2);
    g.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.45, metalness: 0 });
}

function makeShadowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * RAPIER.init() re-instantiates the wasm module on every call; a second call
 * racing the first (StrictMode re-running the provider effect) swaps the
 * module under worlds already created, and their bodies trap ("index out of
 * bounds"). Initialize once per page.
 */
let rapierReady: Promise<void> | null = null;

/** Load Rapier's wasm and build the engine; throws when WebGL is unavailable. */
export async function createDiceEngine(
  canvas: HTMLCanvasElement,
  hitLayer: HTMLElement,
  cb: DiceEngineCallbacks,
  lingerMs: number
): Promise<DiceEngine> {
  await (rapierReady ??= RAPIER.init());
  return new DiceEngine(canvas, hitLayer, cb, lingerMs);
}
