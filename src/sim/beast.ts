// The creature below. It knows the water around it: every second it maps out
// everywhere it could swim, picks the best place to be, and follows the route
// there. Its body follows the exact path its head took, so if the head fits,
// the rest of it does too.

import { Ground } from './tiles';
import { TILE, World } from './world';

export const SEGMENTS = 32;
const GAP = 8;                     // distance between segments, in sim pixels
const CRUISE = 38, CHARGE = 66;    // near the shelf: cruising, and once it has a clear run at you
// Out in the open deep, away from any shallows, it swims this much faster again, eased in and out; at night, much
// faster still. In open sea by day it cruises at about 55 (the ship rows at about 30 and runs before a gale at 77);
// at night at about 106. A charge is a third faster again than its cruise, and never slower than CHARGE.
const OPEN = 0.45, NIGHT = 1.35, BURST = 1.35;
const THROUGH = 1.6;               // seconds it holds its course once it reaches you, so it goes straight through
// At night it hunts. Each of these is how far the dark moves it, from day (0) to full night (1): how many seconds
// ahead of you it aims, how much tighter it turns, how much further off it locks on and charges, how much longer it
// keeps after you, and how much sooner it comes round again.
const LEAD = 1.4, NIGHT_TURN = 0.4, NIGHT_REACH = 0.8, NIGHT_PATIENCE = 1.0, NIGHT_RETURN = 0.6;
const LOOK = 56;                   // how far round it feels for shallower water, in sim pixels
const TIGHTEST = 20;               // smallest circle it can turn in
const CELL = 16, REACH = 38;       // its map: cell size, and how many cells it sees each way
const ROOM = [[-27, 0], [27, 0], [0, -27], [0, 44], [-19, -19], [19, -19], [-19, 32], [19, 32]];   // more to the south, where land stands tall

/** Deep enough here: its head and every barb over the shelf or the deep. The shallows by the beaches are out of its reach. */
export function roomForBeast(world: World, x: number, y: number): boolean {
  const ground = (dx: number, dy: number) => world.ground(Math.floor((x + dx) / TILE), Math.floor((y + dy) / TILE));
  return ground(0, 0) <= Ground.Shelf && ROOM.every(([dx, dy]) => ground(dx, dy) <= Ground.Shelf);
}

type Point = [number, number];

export class Beast {
  x = new Float64Array(SEGMENTS); y = new Float64Array(SEGMENTS);
  prevX = new Float64Array(SEGMENTS); prevY = new Float64Array(SEGMENTS);
  age = 0;
  leaving = false;
  private trail: Point[] = [];     // where its head has been, newest first
  private route: Point[] = [];
  private speed = CRUISE;
  private out = 0;                  // how far out in the open deep it is, eased: 0 near the shallows, 1 in open sea
  private mood = 0;                // seconds since it last changed its mind
  private through = 0;             // seconds left of going straight on, through where you are
  private open = new Map<number, boolean>();

  constructor(x: number, y: number, public heading: number) { this.layOut(x, y, heading, 0); }

  /** Put it somewhere, stretched out straight behind its head. */
  layOut(x: number, y: number, heading: number, length = SEGMENTS * GAP) {
    this.heading = heading;
    this.trail = [[x, y]];
    for (let d = 2; d <= length; d += 2) this.trail.push([x - Math.cos(heading) * d, y - Math.sin(heading) * d]);
    this.follow();
    this.prevX.set(this.x); this.prevY.set(this.y);
  }

  /** Returns false once it has gone, which only ever happens far out of sight. */
  /** `night` is how dark it is, 0 by day to 1 at night. Returns false once it has gone, which only ever happens far out of sight. */
  step(world: World, boatX: number, boatY: number, dt: number, night = 0, boatVx = 0, boatVy = 0): boolean {
    this.prevX.set(this.x); this.prevY.set(this.y);
    const before = this.age, far = Math.hypot(boatX - this.x[0], boatY - this.y[0]);
    // In the dark it aims for where you will be when it gets there, not where you are
    const ahead = night * Math.min(LEAD, far / Math.max(40, this.speed));
    const aimX = boatX + boatVx * ahead, aimY = boatY + boatVy * ahead;
    const reach = 1 + NIGHT_REACH * night;
    this.age += dt; this.mood += dt;
    if (this.leaving && far > 560) return false;
    if (before === 0 || Math.floor(this.age) !== Math.floor(before)) this.plan(world, aimX, aimY);

    // It has seen enough of you, or it has come as close as the water lets it
    // ("As close as the water lets it" only counts when you really are out of reach, in the shallows, not when it is
    // closing on you in open water and its route has simply run out)
    const end = this.route[this.route.length - 1], there = !!end && far > 90 && Math.hypot(end[0] - this.x[0], end[1] - this.y[0]) < 34;
    if (!this.leaving && (far < 40 || there || this.mood > 45 * (1 + NIGHT_PATIENCE * night))) { this.leaving = true; this.mood = 0; if (far < 40) this.through = THROUGH; this.plan(world, aimX, aimY); }
    else if (this.leaving && (there || this.mood > 24 * (1 - NIGHT_RETURN * night)) && far < 420 * reach) { this.leaving = false; this.mood = 0; this.plan(world, aimX, aimY); }

    // Head for the furthest point of the route it has a clear line to
    while (this.route.length > 1 && Math.hypot(this.route[0][0] - this.x[0], this.route[0][1] - this.y[0]) < 20) this.route.shift();
    let goal = this.route[0];
    for (let i = Math.min(9, this.route.length - 1); i > 0; i--) if (this.clearLine(world, this.route[i])) { goal = this.route[i]; break; }
    // Close in, with nothing in the way, it aims at you and nothing else; at you, it holds its course and goes straight through
    const straight = !this.leaving && far < 150 * reach && this.clearLine(world, [aimX, aimY]);
    if (this.through > 0) this.through -= dt;
    const want = this.through > 0 ? this.heading : straight ? Math.atan2(aimY - this.y[0], aimX - this.x[0])
      : goal ? Math.atan2(goal[1] - this.y[0], goal[0] - this.x[0]) : this.heading, off = turnTo(this.heading, want);

    // Open sea: deep water under it and all round it. Near the shelf it swims as it always has.
    const deepAt = (dx: number, dy: number) => world.ground(Math.floor((this.x[0] + dx) / TILE), Math.floor((this.y[0] + dy) / TILE)) === Ground.Deep;
    const deep = deepAt(0, 0) && deepAt(LOOK, 0) && deepAt(-LOOK, 0) && deepAt(0, LOOK) && deepAt(0, -LOOK) ? 1 : 0;
    this.out += (deep - this.out) * Math.min(1, dt * 0.8);
    const cruise = CRUISE * (1 + this.out * (OPEN + NIGHT * night));
    const charging = this.through > 0 || (!this.leaving && far < 170 * reach && Math.abs(off) < 0.35);
    const run = charging ? Math.max(CHARGE, cruise * BURST) : cruise * (1 - 0.35 * Math.min(1, Math.abs(off) / 1.5));
    this.speed += (run - this.speed) * Math.min(1, dt * (run > this.speed ? 1.4 : 3));
    const most = this.speed / (TIGHTEST * (1 - NIGHT_TURN * night)) * dt;
    this.heading += Math.max(-most, Math.min(most, off));

    // Swim with a slight weave. If that would touch the shore, bend away from it.
    const weave = straight || this.through > 0 ? 0 : Math.sin(this.age * 1.1) * 0.22;
    for (let i = 0; i <= 24; i++) {
      const bend = i === 0 ? weave : Math.ceil(i / 2) * 0.13 * (i % 2 === (off > 0 ? 1 : 0) ? 1 : -1) * 2 - 0.13;
      const a = this.heading + bend, go = this.speed * dt * (i > 1 ? 0.75 : 1);
      const x = this.x[0] + Math.cos(a) * go, y = this.y[0] + Math.sin(a) * go;
      if (!roomForBeast(world, x, y)) continue;
      if (i > 0) this.heading += Math.max(-0.07, Math.min(0.07, bend));
      this.trail.unshift([x, y]);
      break;
    }
    this.follow();
    return true;
  }

  /** How near it could get to a point, by swimming. */
  closest(world: World, x: number, y: number): number {
    this.plan(world, x, y);
    const end = this.route[this.route.length - 1];
    return end ? Math.hypot(end[0] - x, end[1] - y) : Infinity;
  }

  /** Lay every segment along the path the head took. */
  private follow() {
    const t = this.trail;
    let k = 0, done = 0;
    for (let i = 0; i < SEGMENTS; i++) {
      const want = i * GAP;
      while (k < t.length - 1) {
        const d = Math.hypot(t[k + 1][0] - t[k][0], t[k + 1][1] - t[k][1]);
        if (done + d >= want) break;
        done += d; k++;
      }
      const a = t[k], b = t[Math.min(k + 1, t.length - 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]), f = d ? Math.min(1, (want - done) / d) : 0;
      this.x[i] = a[0] + (b[0] - a[0]) * f; this.y[i] = a[1] + (b[1] - a[1]) * f;
    }
    if (t.length > k + 3) t.length = k + 3;
  }

  // ---------- Finding the way ----------
  private cellOpen(world: World, cx: number, cy: number): boolean {
    const key = (cx + 2 ** 24) * 2 ** 26 + (cy + 2 ** 24);
    let open = this.open.get(key);
    if (open === undefined) {
      const x = (cx + 0.5) * CELL, y = (cy + 0.5) * CELL;
      open = [[0, 0], [-9, 0], [9, 0], [0, -9], [0, 9]].every(([dx, dy]) => roomForBeast(world, x + dx, y + dy));   // and a little to spare
      this.open.set(key, open);
    }
    return open;
  }

  private clearLine(world: World, to: Point): boolean {
    const dx = to[0] - this.x[0], dy = to[1] - this.y[0], n = Math.ceil(Math.hypot(dx, dy) / 10);
    for (let i = 1; i <= n; i++) if (!roomForBeast(world, this.x[0] + dx * i / n, this.y[0] + dy * i / n)) return false;
    return true;
  }

  /** Spread out from where it is through all the open water, then pick the best spot found. */
  private plan(world: World, boatX: number, boatY: number) {
    if (this.open.size > 40000 || Math.floor(this.age) % 15 === 0) this.open.clear();       // the map may have changed
    const side = REACH * 2 + 1, x0 = Math.floor(this.x[0] / CELL), y0 = Math.floor(this.y[0] / CELL);
    const from = new Int32Array(side * side).fill(-1), start = REACH * side + REACH, queue = [start];
    const middle = (k: number): Point => [(x0 + k % side - REACH + 0.5) * CELL, (y0 + Math.floor(k / side) - REACH + 0.5) * CELL];
    from[start] = start;
    let best = start, score = -Infinity;
    for (let q = 0; q < queue.length; q++) {
      const k = queue[q], i = k % side, j = Math.floor(k / side), [x, y] = middle(k), gap = Math.hypot(x - boatX, y - boatY);
      // Hunting, it wants to be where you are. Leaving, it wants to be far away, and would rather not turn round.
      const ahead = Math.cos(turnTo(this.heading, Math.atan2(y - this.y[0], x - this.x[0])));
      const value = this.leaving ? gap + ahead * 120 : -gap;
      if (value > score) { score = value; best = k; }
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj, n = b * side + a;
        if (a < 0 || b < 0 || a >= side || b >= side || from[n] >= 0 || !this.cellOpen(world, x0 + a - REACH, y0 + b - REACH)) continue;
        if (di && dj && !(this.cellOpen(world, x0 + a - REACH, y0 + j - REACH) && this.cellOpen(world, x0 + i - REACH, y0 + b - REACH))) continue;
        from[n] = k; queue.push(n);
      }
    }
    this.route = [];
    for (let k = best; k !== start; k = from[k]) this.route.unshift(middle(k));
    // Once there is nothing in the way, go straight for the boat itself
    if (!this.leaving && roomForBeast(world, boatX, boatY) && Math.hypot(middle(best)[0] - boatX, middle(best)[1] - boatY) < CELL * 1.5) this.route.push([boatX, boatY]);
  }
}

const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

// ---------- The shape of its back ----------
// This is here and not with the drawing because its spikes sink ships, so the
// rules and the picture have to agree on exactly where they are. Distances
// along the body are in art pixels, two to a sim pixel.

const SNOUT = 58;                                  // from the tip of the nose to the middle of the head
export const BODY = SNOUT + (SEGMENTS - 1) * GAP * 2;
export const SPIKES = 12;

/** A point on the spine, in sim pixels. `between` runs from the last update (0) to this one (1). */
export function backbone(m: Beast, s: number, time: number, between: number): [number, number] {
  const a = bare(m, s + 1.9, between), b = bare(m, s - 1.9, between), [x, y] = bare(m, s, between), d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  // A slow wave runs down the body, growing toward the tail
  const swing = Math.sin(time * 1.5 - s * 0.017) * 7.5 * Math.pow(Math.max(0, s - 60) / (BODY - 60), 0.9);
  return [x + (a[1] - b[1]) / d * swing, y - (a[0] - b[0]) / d * swing];
}

function bare(m: Beast, s: number, between: number): [number, number] {
  const at = (i: number): [number, number] => [m.prevX[i] + (m.x[i] - m.prevX[i]) * between, m.prevY[i] + (m.y[i] - m.prevY[i]) * between];
  const last = SEGMENTS - 1, fx = Math.cos(m.heading), fy = Math.sin(m.heading), u = Math.min(last - 0.001, (s - SNOUT) / (GAP * 2));
  if (u <= 0) { const [x, y] = at(0); return [x - fx * u * GAP, y - fy * u * GAP]; }      // straight from the nose to the skull
  const i = Math.floor(u), f = u - i, b = at(i), c = at(i + 1), d = at(Math.min(last, i + 2)), a = i ? at(i - 1) : [b[0] + fx * GAP, b[1] + fy * GAP];
  const blend = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f);
  return [blend(0), blend(1)];
}

/** How far up the screen the ridge of its back is from the spine, in art pixels. Matches girth() and the body's height in the shader. */
function ridge(s: number): number {
  const smooth = (a: number, b: number) => { const t = Math.max(0, Math.min(1, (s - a) / (b - a))); return t * t * (3 - 2 * t); };
  const w = s < 100 ? 31 - 7 * smooth(62, 100) : s < 170 ? 24 + 9 * smooth(100, 170) : 33 * Math.pow(Math.max(0, 1 - (s - 170) / (BODY - 170)), 0.85) + 0.8;
  return w * 0.86 + 2 - 22;
}

export interface Spike { x: number; y: number; out: number; heading: number }      // where it breaks the surface, and how tall it stands, 0 to 1

/** Tallest over the shoulders, shrinking toward the tail. */
export function spike(m: Beast, i: number, time: number, between: number): Spike {
  const s = 100 + i * 34, [x, y] = backbone(m, s, time, between), [ax, ay] = backbone(m, s - 11, time, between);
  const out = Math.sin(Math.min(1, (i + 1.3) / 4) * Math.PI / 2) * (1 - i / (SPIKES + 2)) * (0.92 + 0.08 * Math.sin(time * 1.3 + i));
  return { x, y: y - ridge(s) * 0.85 / 2, out, heading: Math.atan2(ay - y, ax - x) };
}
