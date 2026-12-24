// The ship, afloat and going down. She is kept as a cloud of points on her surface, so she
// can roll and pitch on the swell, tip, lose a mast and slide under from any direction. Each frame the points
// are turned, shaded in the same seven hard steps as every other sprite, and
// written straight to pixels. What is under the water goes in a picture of its
// own, so the sea can tint it and bend it.

import { BufferImageSource, Rectangle, Texture } from 'pixi.js';
import { SINKING } from '../sim/sim';
import { SUN } from './sun';
import ship from '../art/ship.json';

const W = 240, H = 250, OX = 120, OY = 130, SIZE = W * H;       // the picture, and where the middle of the ship sits in it
const OUTLINE = [5, 4, 20], FOAM = [240, 252, 255];
const MAST = { main: -1 * 0.6, fore: 0 }, STEP = 13;                  // where the mast stands (the penteconter has one: the fore pieces are empty)
const TOP = { main: (50 - 2.2) * 0.6, fore: 0 };                // where the streamer flies from (the ship is drawn at 0.6, see tools/ship.mjs)
/** The sail brailed up toward the yard: let down all the way (1) it hangs full; brailed up (0) it is a bundle under the yard. */
const YARD = (44 + 0.7) * 0.6;
const furl = (sail: number): Matrix => chain(move(0, 0, YARD), squash(0.1 + 0.9 * sail), move(0, 0, -YARD));
const GONE = SINKING - 0.75;                                    // the last of her goes under
const NONE = -1e9;
/** Afloat she fits in a smaller frame, so less goes to the graphics card each time her pose changes. */
const FW = 168, FH = 176, FX = 84, FY = 116;

type Matrix = number[];                                         // 3 rows of 4: turn, then shift
const times = (a: Matrix, b: Matrix): Matrix => {
  const m: Matrix = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) m.push(a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0));
  return m;
};
const move = (x: number, y: number, z: number): Matrix => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const yaw = (a: number): Matrix => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
const pitch = (a: number): Matrix => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; };    // bow down
const squash = (s: number): Matrix => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, s, 0];
const roll = (a: number): Matrix => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0]; };     // toward +y
const chain = (...m: Matrix[]) => m.reduce(times);
const ease = (t: number, a: number, b: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };
const chance = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

export class Wreck {
  above!: { color: Texture; surface: Texture; ax: number; ay: number };
  below!: { color: Texture; surface: Texture; ax: number; ay: number };
  /** Where she meets the water, measured from her middle, and how much of her does. */
  readonly line = { x: 0, y: 0, size: 0 };
  readonly lantern = { x: 0, y: 0, z: 0 };
  private points: Uint8Array | null = null;
  private count = 0;
  private start: Record<string, number> = {};
  private color = new Uint8Array(SIZE * 4); private surface = new Uint8Array(SIZE * 4); private deep = new Uint8Array(SIZE * 4);
  private depth = new Float32Array(SIZE); private tone = new Int8Array(SIZE); private was = new Int8Array(SIZE); private ramp = new Uint8Array(SIZE);
  private depth2 = new Float32Array(SIZE);
  private sets: { source: BufferImageSource; pixels: Uint8Array; above: Wreck['above']; below: Wreck['below'] }[];
  private turn = 0;
  private floats: { source: BufferImageSource; pixels: Uint8Array; above: Wreck['above'] }[];
  private none: Wreck['below'];
  private jobs: { from: number; to: number; m: Matrix; touch: boolean }[] = [];
  private palette = new Uint8Array(ship.ramps.flat(2));          // ramp * 21 + shade * 3
  private sumX = 0; private sumY = 0; private touched = 0;

  constructor() {
    // Two of everything, used in turn, so a picture is never rewritten while the graphics card may still be drawing the last one
    // The three pictures sit side by side in one texture, so each frame sends one upload
    this.sets = [0, 1].map(() => {
      const pixels = new Uint8Array(SIZE * 12), source = new BufferImageSource({ resource: pixels, width: W * 3, height: H, format: 'rgba8unorm', scaleMode: 'nearest', alphaMode: 'no-premultiply-alpha' });
      const [color, surface, deep] = [0, 1, 2].map(i => new Texture({ source, frame: new Rectangle(i * W, 0, W, H) }));
      return { source, pixels, above: { color, surface, ax: OX / W, ay: OY / H }, below: { color: deep, surface: deep, ax: OX / W, ay: OY / H } };
    });
    ({ above: this.above, below: this.below } = this.sets[0]);
    this.floats = [0, 1].map(() => {
      const pixels = new Uint8Array(FW * FH * 8), source = new BufferImageSource({ resource: pixels, width: FW * 2, height: FH, format: 'rgba8unorm', scaleMode: 'nearest', alphaMode: 'no-premultiply-alpha' });
      const [color, surface] = [0, 1].map(i => new Texture({ source, frame: new Rectangle(i * FW, 0, FW, FH) }));
      return { source, pixels, above: { color, surface, ax: FX / FW, ay: FY / FH } };
    });
    this.none = { color: Texture.EMPTY, surface: Texture.EMPTY, ax: 0, ay: 0 };
    void this.unpack();
  }

  private async unpack() {
    const packed = Uint8Array.from(atob(ship.data), c => c.charCodeAt(0));
    const bytes = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    for (const [name, n] of Object.entries(ship.counts)) { this.start[name] = this.count; this.count += n; }
    this.points = bytes;
  }

  get ready() { return !!this.points; }

  private drawn = '';

  /**
   * Draw her afloat. `down` is bow down and `over` her right side down, in radians; `brace` swings
   * the yards round; `flag` is where the pennants point, against her heading. Only draws when what
   * you would see has changed, and says whether it did.
   */
  afloat(angle: number, down: number, over: number, brace: number, flag: number, sail = 1): boolean {
    const q = (v: number, step: number) => Math.round(v / step) * step;
    angle = q(angle, Math.PI / 48); down = q(down, 0.021); over = q(over, 0.026); brace = q(brace, 0.05); flag = q(flag, 0.12); sail = q(sail, 0.1);
    const key = [angle, down, over, brace, flag, sail].join();
    if (key === this.drawn) return false;
    this.drawn = key;
    this.begin();
    const pose = chain(yaw(angle), pitch(down), roll(over)), sails = yaw(brace), streaming = yaw(flag);
    this.queue('hull', pose, true); this.queue('main', pose); this.queue('fore', pose);
    this.queue('mainSails', chain(pose, move(MAST.main, 0, 0), sails, furl(sail)));
    this.queue('foreSails', chain(pose, move(MAST.fore, 0, 0), sails));
    this.queue('mainFlag', chain(pose, move(MAST.main, 0, TOP.main), streaming));
    this.queue('foreFlag', chain(pose, move(MAST.fore, 0, TOP.fore), streaming));
    this.end(pose, 0);
    // Hand over only the frame she can fill, and nothing below the water
    const f = this.floats[this.turn ^= 1], x0 = (OX - FX) * 4;
    for (let j = 0; j < FH; j++) {
      const from = ((OY - FY + j) * W) * 4 + x0;
      f.pixels.set(this.color.subarray(from, from + FW * 4), j * FW * 8);
      f.pixels.set(this.surface.subarray(from, from + FW * 4), j * FW * 8 + FW * 4);
    }
    f.source.update();
    this.above = f.above; this.below = this.none;
    return true;
  }

  private begin() {
    this.depth.fill(NONE); this.depth2.fill(NONE); this.tone.fill(-1); this.color.fill(0); this.surface.fill(0); this.deep.fill(0);
    this.jobs.length = 0;
  }

  /** Draw her `t` seconds after she was hit, starting from how she was riding the swell. */
  draw(angle: number, t: number, from = { pitch: 0, roll: 0 }, brace = 0, flag = 0) {
    this.drawn = '';
    this.begin();

    // First the shudder, then she heels over and fills at the bow, then the stern comes up and she slides under
    const side = Math.cos(angle) >= 0 ? 1 : -1, shake = Math.exp(-5 * t) * Math.sin(t * 34);
    const down = 0.20 * ease(t, 0.1, 0.9) + 0.92 * ease(t, 0.75, GONE - 0.35) + shake * 0.07;
    const over = side * (0.30 * ease(t, 0.05, 0.8) - 0.16 * ease(t, 1.1, 2.0) + shake * 0.10);
    const sunk = 5 * ease(t, 0, 0.9) + 11 * ease(t, 0.8, 1.9) + 62 * Math.pow(Math.max(0, (t - 1.45) / (GONE - 1.45)), 2.1);
    const settle = 1 - ease(t, 0, 0.6);
    const pose = chain(move(0, 0, -sunk), yaw(angle), pitch(down + from.pitch * settle), roll(over + from.roll * settle));
    const sails = yaw(brace), streaming = yaw(flag);

    // The fore mast snaps and topples over the side, slowly and then all at once
    const fall = Math.pow(Math.min(1, Math.max(0, t - 0.12) / 1.15), 2.4);
    const broken = chain(pose, move(MAST.fore, 0, STEP), roll(side * fall * 1.25), pitch(fall * 0.5), move(-MAST.fore, 0, -STEP));

    this.queue('hull', pose, true); this.queue('main', pose);
    this.queue('mainSails', chain(pose, move(MAST.main, 0, 0), sails));
    this.queue('mainFlag', chain(pose, move(MAST.main, 0, TOP.main), streaming));
    this.queue('fore', broken); this.queue('foreSails', chain(broken, move(MAST.fore, 0, 0), sails));
    this.queue('foreFlag', chain(broken, move(MAST.fore, 0, TOP.fore), streaming));
    this.flotsam(angle, t);
    this.end(pose, t);
  }

  /** Put the queued pieces on the pixels, ink them, add white water, and hand the pictures over. */
  private end(pose: Matrix, t: number) {
    this.sumX = this.sumY = this.touched = 0;
    for (const job of this.jobs) this.splat(job.from, job.to, job.m, job.touch);
    const n = this.touched, sumX = this.sumX, sumY = this.sumY;
    if (n) { const f = this.line.size ? 0.3 : 1; this.line.x += (sumX / n - this.line.x) * f; this.line.y += (sumY / n - this.line.y) * f; }
    this.line.size = Math.min(1, n / 420);
    const at = (m: Matrix, x: number, y: number, z: number) => [0, 4, 8].map(r => m[r] * x + m[r + 1] * y + m[r + 2] * z + m[r + 3]);
    [this.lantern.x, this.lantern.y, this.lantern.z] = at(pose, (-33 + 6) * 0.6, 0, 8.7 * 0.6);

    this.ink();
    if (t) this.spray(pose, t); else this.lap();
    if (!t) return;                                             // afloat: afloat() keeps the picture
    const set = this.sets[this.turn ^= 1];
    for (let j = 0; j < H; j++) [this.color, this.surface, this.deep].forEach((from, i) => set.pixels.set(from.subarray(j * W * 4, (j + 1) * W * 4), (j * 3 + i) * W * 4));
    set.source.update();
    this.above = set.above; this.below = set.below;
  }

  /** What she does to the water at that moment, in art pixels from her middle. */
  churn(t: number) {
    const { x, y } = this.line;
    if (!t) return { x: 0, y: 0, wide: 1, foam: 0, heave: 0 };
    if (t < GONE) return { x, y, wide: 7 + 13 * this.line.size, foam: 0.62, heave: t < 0.1 ? 0.16 : 0.012 * Math.sin(t * 26) };
    const after = t - GONE;                                     // the sea closes over her, then boils
    return { x, y, wide: 10 + after * 16, foam: Math.max(0, 0.85 - after * 1.6), heave: after < 0.12 ? -0.30 : after < 0.26 ? 0.26 : 0 };
  }

  /** Planks and amphorae ('barrel' and 'crate', the tall jar and the squat one) are thrown clear, splash down and float. */
  private flotsam(angle: number, t: number) {
    const kinds = ['plank', 'barrel', 'plank', 'crate', 'plank', 'barrel', 'plank'];
    kinds.forEach((kind, i) => {
      const late = i > 3, t0 = late ? GONE - 0.25 + chance(i) * 0.3 : 0.02 + chance(i + 9) * 0.1, s = t - t0;
      if (s < 0) return;
      const way = angle + (late ? i * 2.4 : Math.PI + (chance(i + 20) - 0.5) * 3.4), from = late ? 4 : 24, air = late ? 0.45 : 0.6 + chance(i + 30) * 0.3, far = late ? 13 + i * 3 : 20 + chance(i + 40) * 24;
      const f = Math.min(1, s / air), drift = Math.max(0, s - air), flying = f < 1;
      const x = Math.cos(angle) * from * (late ? -1 : 1) * 0.8 + Math.cos(way) * (far * f + drift * 4), y = Math.sin(angle) * from * 0.8 + Math.sin(way) * (far * f + drift * 4);
      const z = flying ? 10 * (1 - f) + 90 * air * air * f * (1 - f) : -0.6 + Math.sin(t * 5 + i * 2) * 1.1 - 5 * Math.exp(-drift * 5);
      const spin = flying ? s * (5 + i) : 0;
      this.queue(kind, chain(move(x, y, z), yaw(way + i * 1.7 + s * 0.5), pitch(spin + Math.sin(t * 3.4 + i) * 0.12), roll(flying ? spin * 0.7 : Math.sin(t * 2.7 + i) * 0.16)));
    });
  }

  private queue(name: string, m: Matrix, touch = false) {
    const from = this.start[name];
    this.jobs.push({ from, to: from + ship.counts[name as keyof typeof ship.counts], m, touch });
  }

  private splat(from: number, to: number, m: Matrix, touch: boolean) {
    const p = this.points!, N = this.count, palette = this.palette;
    const { depth, depth2, tone, ramp, surface, deep } = this;
    for (let i = from; i < to; i++) {
      const flags = p[N * 6 + i], u = (p[N * 3 + i] - 16) / 15, v = (p[N * 4 + i] - 16) / 15, w = Math.sqrt(Math.max(0, 1 - u * u - v * v)) * (flags & 64 ? -1 : 1);
      const ny = m[4] * u + m[5] * v + m[6] * w, nz = m[8] * u + m[9] * v + m[10] * w;
      if (ny + nz < -0.08) continue;                            // faces away from us
      const a = p[i] * 0.4 - 46, b = p[N + i] * 0.2 - 25.6, c = p[N * 2 + i] * 0.35 - 14;
      const x = m[0] * a + m[1] * b + m[2] * c + m[3], y = m[4] * a + m[5] * b + m[6] * c + m[7], z = m[8] * a + m[9] * b + m[10] * c + m[11];
      if (touch && z > -0.8 && z < 0.8) { this.sumX += x; this.sumY += y; this.touched++; }
      const px = Math.floor(x + OX), py = Math.floor(y - z + OY);
      if (px < 1 || py < 1 || px >= W - 1 || py >= H - 1) continue;
      const at = py * W + px, under = z < 0, map = under ? depth2 : depth;
      if (z <= map[at]) continue;
      map[at] = z;
      const nx = m[0] * u + m[1] * v + m[2] * w, t = p[N * 5 + i];
      let s: number;
      if (flags & 16) s = t / 100;
      else {
        const lit = Math.max(0, 0.5 + 0.5 * (nx * SUN[0] + ny * SUN[1] + nz * SUN[2]));
        s = (lit * lit * (0.5 + 0.5 * (t & 7) / 7) - 0.45) * 1.3 + 0.42 + ((t >> 3) - 16) / 50 - (z < 1.4 ? 0.16 : 0);       // wet at the waterline
      }
      const shade = Math.min(6, Math.max(0, Math.floor(s * 7)));
      if (under) {
        const c = (flags & 15) * 21 + shade * 3, fade = Math.max(0, 1 + z / 58), o = at * 4;                               // dimmer as it goes down
        deep[o] = palette[c] * fade; deep[o + 1] = palette[c + 1] * fade; deep[o + 2] = palette[c + 2] * fade; deep[o + 3] = 255 * fade;
        continue;
      }
      tone[at] = shade; ramp[at] = flags & 15;
      const o = at * 4;
      surface[o] = (nx * 0.5 + 0.5) * 255; surface[o + 1] = (ny * 0.5 + 0.5) * 255; surface[o + 2] = flags & 32 ? 250 : 0; surface[o + 3] = 255;
    }
  }

  /** Fill pinholes, tidy stray pixels, and draw the dark lines: the same steps the other sprites went through. */
  private ink() {
    const { depth, tone, was, ramp, color, surface } = this, near = [1, -1, W, -W];
    was.set(tone);
    for (let at = W + 1; at < SIZE - W - 1; at++) {
      // A gap between points shows what is behind it, or nothing at all
      let nearer = 0, best = -1;
      for (const n of near) if (was[at + n] >= 0 && depth[at + n] > depth[at] + 2.5) { nearer++; if (best < 0 || depth[at + n] < depth[best]) best = at + n; }
      if (nearer < 3) continue;
      tone[at] = was[best]; ramp[at] = ramp[best]; depth[at] = depth[best];
      for (let k = 0; k < 4; k++) surface[at * 4 + k] = surface[best * 4 + k];
    }
    for (let pass = 0; pass < 2; pass++) {
      was.set(tone);
      for (let at = W + 1; at < SIZE - W - 1; at++) {
        if (was[at] < 0) continue;
        let n = 0, sum = 0, same = false;
        for (const d of near) { const v = was[at + d]; if (v < 0) continue; n++; sum += v; if (v === was[at]) same = true; }
        if (n > 2 && !same) tone[at] = Math.round(sum / n);
      }
    }
    for (let at = W + 1; at < SIZE - W - 1; at++) {
      const o = at * 4;
      if (tone[at] < 0) {
        if (tone[at - W] >= 0) continue;                        // no line underneath, where she meets the water
        if (tone[at + 1] < 0 && tone[at - 1] < 0 && tone[at + W] < 0) continue;
        color[o] = OUTLINE[0]; color[o + 1] = OUTLINE[1]; color[o + 2] = OUTLINE[2]; color[o + 3] = 255;
        surface[o] = surface[o + 1] = 128; surface[o + 2] = 0; surface[o + 3] = 255;
        continue;
      }
      const gap = Math.max(depth[at + 1], depth[at - 1], depth[at + W], depth[at - W]) - depth[at];
      const c = ramp[at] * 21 + (gap > 3.4 && surface[o + 2] < 200 ? Math.max(0, tone[at] - 1) : tone[at]) * 3;
      color[o] = this.palette[c]; color[o + 1] = this.palette[c + 1]; color[o + 2] = this.palette[c + 2]; color[o + 3] = 255;
    }
  }

  private dot(x: number, y: number, size: number) {
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const px = Math.floor(x + OX) + i, py = Math.floor(y + OY) + j;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const o = (py * W + px) * 4;
      for (let k = 0; k < 3; k++) this.color[o + k] = FOAM[k];
      this.color[o + 3] = 255; this.surface[o] = this.surface[o + 1] = 128; this.surface[o + 2] = 0; this.surface[o + 3] = 255;
    }
  }

  /** Afloat, the sea only laps at her: a broken white line along the waterline. */
  private lap() {
    const { depth, tone } = this;
    for (let at = W; at < SIZE - W; at++) {
      if (tone[at] < 0 || depth[at] > 1.6 || tone[at + W] >= 0) continue;
      const x = at % W, y = (at - x) / W;
      if (chance((x >> 2) * 7 + y) < 0.35) this.dot(x - OX, y + 1 - OY, 1);
    }
  }

  /** White water: a line of it where the sea climbs her sides, and drops thrown up by the blow and by the last plunge. */
  private spray(pose: Matrix, t: number) {
    const { depth, tone } = this, beat = Math.floor(t * 10), angle = Math.atan2(pose[4], pose[0]);
    for (let at = W; at < SIZE - W; at++) {
      if (tone[at] < 0 || depth[at] > 2.2 || tone[at + W] >= 0) continue;
      const x = at % W, y = (at - x) / W, r = chance((x >> 1) * 7 + beat * 13 + y);
      if (r < 0.8) this.dot(x - OX, y + 1 - OY, r < 0.2 ? 2 : 1);
    }
    const burst = (t0: number, n: number, x: number, y: number, up: number, out: number, key: number) => {
      for (let i = 0; i < n; i++) {
        const s = t - t0 - chance(i + key) * 0.12; if (s < 0) continue;
        const way = chance(i + key + 50) * Math.PI * 2, v = up * (0.45 + 0.55 * chance(i + key + 100)), z = v * s - 130 * s * s; if (z < 0) continue;
        const far = out * (0.3 + 0.7 * chance(i + key + 150)) * s;
        this.dot(x + Math.cos(way) * far, y + Math.sin(way) * far * 0.7 - z, i % 3 ? 1 : 2);
      }
    };
    burst(0, 46, Math.cos(angle) * 27, Math.sin(angle) * 27, 105, 60, 0);
    burst(1.0, 26, Math.cos(angle) * 20, Math.sin(angle) * 20 + 12, 70, 50, 300);               // the mast hits the water
    burst(GONE - 0.12, 70, this.line.x, this.line.y, 118, 44, 600);
  }
}
