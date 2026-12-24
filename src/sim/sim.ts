// The rules of the game. Nothing in this folder may touch drawing, input
// devices or the network, so the same code can later run on a server.

import { Beast, roomForBeast, spike, SPIKES } from './beast';
import { Sea, SWELL_WAVES } from './sea';
import { Shelter } from './shelter';
import { Ground } from './tiles';
import { TILE, World } from './world';

export const STEP = 1 / 60;     // seconds per update, always the same
export const LOOK_AHEAD = 0.55; // seconds ahead of the boat that the player looks

/** Points around the ship's hull: along its length, then across. */
const HULL = [[0, 0], [12, 0], [8, 2], [8, -2], [3, 2.6], [3, -2.6], [-4, 2.6], [-4, -2.6], [-9, 1.6], [-9, -1.6]];   // the small ship, in sim pixels

/** Seconds it takes to go down. Then you start again. */
export const SINKING = 3.6;

export interface Input { x: number; y: number }            // steering, length 0 or 1
export interface Tuning { speed: number; glide: number; wind?: number; night?: number }   // the sliders; night: 0 day to 1 dark
export interface Pose { x: number; y: number; a: number }

/** Foam behind the boat, kept in flat arrays. The oldest is overwritten first. */
export class Wake {
  static readonly SIZE = 512;
  x = new Float64Array(Wake.SIZE);
  y = new Float64Array(Wake.SIZE);
  vx = new Float64Array(Wake.SIZE);
  vy = new Float64Array(Wake.SIZE);
  life = new Float64Array(Wake.SIZE);
  private next = 0;

  add(x: number, y: number, vx: number, vy: number, life: number) {
    const i = this.next;
    this.next = (i + 1) % Wake.SIZE;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.life[i] = life;
  }

  step(dt: number) {
    for (let i = 0; i < Wake.SIZE; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
    }
  }
}

/** Sample points for riding the swell: bow, stern, and either side, in sim pixels. */
const LENGTH = 11, BEAM = 4.5;                 // the small ship, in sim pixels
// How she moves. ROWING: the crew's own speed, as a share of the Speed slider. WIND_PUSH: sim pixels a second the wind
// adds at strength 1 with the sail full (at the default Speed). WINDAGE: what the hull and the brailed-up sail still
// catch. SAIL_TIME: seconds to let the sail down or brail it up.
const ROWING = 0.45, WIND_PUSH = 42, WINDAGE = 0.15, SAIL_TIME = 1.2;
// The anchor. RODE: how much rope, in sim pixels. HOLDING: the most push (sim pixels a second) it holds against before
// it drags. HAUL: seconds to bring it up. BOW: where it hangs from, ahead of her middle.
const RODE = 24, HOLDING = 25, HAUL = 1.2, BOW = 10;
/** The anchor down: where it lies, whether it has found the bottom, and how long until it is hauled up (0: not hauling). */
export interface Anchor { x: number; y: number; holds: boolean; dragging: boolean; haul: number }
/** Each way of moving is a spring with its own period (seconds) and damping. Roll is slow, pitch quicker, heave quickest. */
const SPRINGS = { heave: [1.6, 0.4], pitch: [2.2, 0.35], roll: [3.2, 0.22] } as const;

export class Sim {
  readonly world: World;
  readonly sea: Sea;
  /** How much of the open-ocean swell reaches each patch of sea, round the ship. */
  readonly shelter: Shelter;
  private kept = new Float64Array(SWELL_WAVES);
  /** How the ship sits on the swell. Pitch is bow down, roll is her right side down, both in radians; heave is up, in sim pixels. */
  readonly ride = { heave: 0, pitch: 0, roll: 0, vHeave: 0, vPitch: 0, vRoll: 0 };
  readonly boat = { x: 0, y: 0, vx: 0, vy: 0, a: 0, sail: 0 };     // sail: how far it is let down, 0 brailed up to 1 full
  sailSet = false;                              // whether the sail is to be let down (Space). You start with it brailed up, so you don't drift ashore
  anchor: Anchor | null = null;
  private night = 0;                            // how dark it is: the creature is quicker in the dark
  readonly prev: Pose = { x: 0, y: 0, a: 0 };   // last update's pose, for smooth drawing
  readonly wake = new Wake();
  beast: Beast | null = null;
  time = 0;
  sailed = 0;                                   // in tiles
  sunk = 0;                                     // seconds since the ship was lost, or 0 while it is afloat
  private nextBeast = 7;
  private rng: number;

  constructor(seed: number) {
    this.world = new World(seed);
    this.sea = new Sea(seed);
    this.shelter = new Shelter(this.world, this.sea);
    this.rng = seed | 0;
    this.boat.x = this.openWater() * TILE;
    this.savePose();
  }

  step(input: Input, tune: Tuning) {
    const dt = STEP;
    this.time += dt;
    this.sea.scale = tune.wind ?? 1;
    this.night = tune.night ?? 0;
    this.savePose();
    if (!this.sunk) { this.sail(input, tune, dt); this.shelter.update(this.boat.x, this.boat.y, this.time); this.rock(dt); }
    else if ((this.sunk += dt) >= SINKING) this.startAgain();
    this.wake.step(dt);
    this.swim(dt);
    if (!this.sunk && (this.aground() || this.speared())) {
      this.sunk = dt;
      this.boat.vx = this.boat.vy = 0;
    }
  }

  // Two things move her: the crew's own steady way, wherever you steer, and the wind, which shoves her along with it
  // whichever way she is going, by as much sail as is let down. Velocity eases toward the sum of the two.
  private sail(input: Input, tune: Tuning, dt: number) {
    const b = this.boat, scale = tune.speed / 72;
    b.sail += Math.max(-dt / SAIL_TIME, Math.min(dt / SAIL_TIME, (this.sailSet ? 1 : 0) - b.sail));
    // The steady wind does the pushing; gusts only heel her (and so she sails the same anywhere in the world)
    const wind = this.sea.wind(this.time);
    const shove = WIND_PUSH * scale * wind.strength * (WINDAGE + (1 - WINDAGE) * b.sail);
    const own = ROWING * tune.speed;
    const f = 1 - Math.exp(-4 / (1 + tune.glide * 0.6) * dt);
    b.vx += (input.x * own + wind.x * shove - b.vx) * f;
    b.vy += (input.y * own + wind.y * shove - b.vy) * f;

    b.x += b.vx * dt; b.y += b.vy * dt;
    const held = this.moor(shove, wind, dt);
    this.sailed += Math.hypot(b.x - this.prev.x, b.y - this.prev.y) / TILE;

    // She points where you steer, even when the wind is carrying her another way; left alone, she drifts round with it,
    // or, at anchor, lies with her bow toward it
    const v = Math.hypot(b.vx, b.vy), steering = input.x !== 0 || input.y !== 0;
    const toward = steering ? Math.atan2(input.y, input.x) : held ? Math.atan2(held.y - b.y, held.x - b.x) : Math.atan2(b.vy, b.vx);
    if (steering || held || v > 4) b.a += angleBetween(b.a, toward) * (1 - Math.exp(-(steering ? 3 : 1.2) * dt));
    if (v > 12 && this.random() < v * dt * 0.5) {
      const c = Math.cos(b.a), s = Math.sin(b.a);
      for (const side of [-1, 1])
        this.wake.add(b.x - c * 14, b.y - s * 14, -s * side * 7, c * side * 7, 1.6);
    }
  }

  /** Let the anchor go, or start hauling it up. */
  toggleAnchor() {
    if (this.sunk) return;
    if (this.anchor) { if (!this.anchor.haul) this.anchor.haul = HAUL; return; }
    const b = this.boat, x = b.x + Math.cos(b.a) * BOW, y = b.y + Math.sin(b.a) * BOW;
    this.anchor = { x, y, holds: this.bottomAt(x, y), dragging: false, haul: 0 };
  }

  /** Can an anchor reach the bottom here? Over the shallows and the shelf it can; in the deep ocean it cannot. */
  private bottomAt(x: number, y: number): boolean {
    const g = this.world.ground(Math.floor(x / TILE), Math.floor(y / TILE));
    return g === Ground.Shallow || g === Ground.Shelf;
  }

  /**
   * Keep her on her rope. An anchor that has not found the bottom hangs under the bow and catches when she drifts
   * over the shelf; one that holds keeps her within RODE of it, and drags downwind when more pushes on her than it can
   * hold. Gives the anchor if it holds her.
   */
  private moor(shove: number, wind: { x: number; y: number }, dt: number): Anchor | null {
    const a = this.anchor, b = this.boat;
    if (!a) return null;
    if (a.haul && (a.haul -= dt) <= 0) { this.anchor = null; return null; }
    if (!a.holds) {
      a.x = b.x + Math.cos(b.a) * BOW; a.y = b.y + Math.sin(b.a) * BOW;
      a.holds = this.bottomAt(a.x, a.y);
      return null;
    }
    a.dragging = shove > HOLDING;
    if (a.dragging) { const creep = (shove - HOLDING) * 0.6 * dt; a.x += wind.x * creep; a.y += wind.y * creep; }
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > RODE) {                                    // the rope comes taut
      const nx = dx / d, ny = dy / d, out = b.vx * nx + b.vy * ny;
      b.x = a.x + nx * RODE; b.y = a.y + ny * RODE;
      if (out > 0) { b.vx -= out * nx; b.vy -= out * ny; }
    }
    return a;
  }

  /** The ship rides the swell, late and a little past it, as a heavy hull does. The wind on her sails heels her over. */
  private rock(dt: number) {
    const b = this.boat, r = this.ride, c = Math.cos(b.a), s = Math.sin(b.a), t = this.time;
    // She rides the swell that actually reaches her: calmer in an island's lee, in the lagoon, over the shelf
    const kept = this.shelter.gains(b.x, b.y, this.kept);
    const height = (along: number, across: number) => this.sea.at(b.x + c * along - s * across, b.y + s * along + c * across, t, undefined, kept)[0];
    const bow = height(LENGTH, 0), stern = height(-LENGTH, 0), right = height(0, BEAM), left = height(0, -BEAM), mid = height(0, 0);
    const wind = this.sea.wind(t), gust = this.sea.gust(b.x, b.y, t), across = -wind.x * s + wind.y * c;   // how much of the wind is on her beam
    const target = {
      heave: (bow + stern + right + left + mid * 2) / 6,
      // Both made bigger than life, so you can see them at this size
      pitch: Math.max(-0.28, Math.min(0.28, -Math.atan((bow - stern) / (2 * LENGTH)) * 1.5)),      // the surface rises ahead, so her bow lifts
      roll: Math.max(-0.34, Math.min(0.34, -Math.atan((right - left) / (2 * BEAM)) * 2.2 + across * Math.min(1.2, wind.strength * wind.strength + gust * 0.5) * 0.16 * (0.2 + 0.8 * this.boat.sail))),
    };
    for (const key of ['heave', 'pitch', 'roll'] as const) {
      const [period, damping] = SPRINGS[key], w = Math.PI * 2 / period, v = ('v' + key[0].toUpperCase() + key.slice(1)) as 'vHeave' | 'vPitch' | 'vRoll';
      r[v] += (w * w * (target[key] - r[key]) - 2 * damping * w * r[v]) * dt;
      r[key] += r[v] * dt;
    }
    // However hard it blows, she never goes over further than this
    for (const [key, v, most] of [['pitch', 'vPitch', 0.3], ['roll', 'vRoll', 0.38]] as const)
      if (Math.abs(r[key]) > most) { r[key] = Math.sign(r[key]) * most; r[v] = 0; }
  }

  /** Is any part of the hull touching land or a rock? */
  private aground(): boolean {
    const b = this.boat, c = Math.cos(b.a), s = Math.sin(b.a), level = this.sea.level(this.time);
    return HULL.some(([along, across]) => this.world.isSolid(b.x + c * along - s * across, b.y + s * along + c * across, level));
  }

  /** Has one of the creature's spikes gone through the hull? */
  private speared(): boolean {
    const b = this.boat, m = this.beast;
    if (!m) return false;
    const c = Math.cos(b.a), s = Math.sin(b.a);
    for (let i = 0; i < SPIKES; i++) {
      const k = spike(m, i, this.time, 1), dx = k.x - b.x, dy = k.y - b.y, along = (dx * c + dy * s) / 12, across = (dy * c - dx * s) / 4;   // the small ship's hull
      if (along * along + across * across < 1) return true;
    }
    return false;
  }

  /** Back to where you set out, in the same sea. */
  private startAgain() {
    Object.assign(this.boat, { x: this.openWater() * TILE, y: 0, vx: 0, vy: 0, a: 0, sail: 0 });
    this.sailSet = false;
    this.anchor = null;
    this.savePose();
    this.sunk = this.sailed = 0;
    for (const key of Object.keys(this.ride) as (keyof Sim['ride'])[]) this.ride[key] = 0;
    this.beast = null;
    this.nextBeast = this.time + 7;
  }

  // The creature comes to look at the boat now and then
  private swim(dt: number) {
    const b = this.boat;
    if (this.beast) {
      if (this.beast.step(this.world, b.x, b.y, dt, this.night, b.vx, b.vy)) return;
      this.beast = null;
      this.nextBeast = this.time + (14 + this.random() * 14) * (1 - 0.5 * this.night);   // after dark the next one comes sooner
    } else if (this.time > this.nextBeast) {
      this.nextBeast = this.time + 2;                 // if there is no room anywhere, try again soon
      for (let tries = 0; tries < 8 && !this.beast; tries++) {
        const a = this.random() * Math.PI * 2, x = b.x + Math.cos(a) * 300, y = b.y + Math.sin(a) * 300;
        if (!roomForBeast(this.world, x, y)) continue;
        const one = new Beast(x, y, a + Math.PI);
        if (one.closest(this.world, b.x, b.y) < 130) this.beast = one;      // only from somewhere it can actually reach you
      }
    }
  }

  private savePose() {
    this.prev.x = this.boat.x; this.prev.y = this.boat.y; this.prev.a = this.boat.a;
  }

  /** First tile east of the origin with clear water around it. */
  private openWater(): number {
    for (let x = 0; x < 3000; x++) {
      let clear = true;
      for (let i = -4; i < 5 && clear; i++)
        for (let j = -4; j < 5 && clear; j++)
          if (this.world.elevation(x + i, j) > 0.58 || this.world.object(x + i, j)) clear = false;
      if (clear) return x;
    }
    return 3000;
  }

  /** Seeded, so the same seed and the same steering always give the same game. */
  private random(): number {
    this.rng = (this.rng + 0x6d2b79f5) | 0;
    let t = Math.imul(this.rng ^ (this.rng >>> 15), 1 | this.rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** The short way round from one angle to another. */
export function angleBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}
