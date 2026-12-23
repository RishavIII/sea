// Wind and swell. Both are worked out from the seed and the clock alone, with
// nothing remembered from one update to the next, so every player (and later a
// server) sees the same sea, and someone joining late sees it too.
//
// Distances are sim pixels, times seconds, heights sim pixels.

const TAU = Math.PI * 2;

/** Deep water: a wave of wavenumber k runs at frequency sqrt(G k). Chosen for looks, not for metres. */
export const G = 45;
/** How long the sea takes to catch up with the wind, in seconds. */
const LAG = 25;
/** Gusts travel downwind at this speed, so you can watch one cross an island. */
const GUST_SPEED = 60;
/** Sea level, in the world's elevation units (a beach climbs about 0.015 a tile), measured from the line
 *  the coast is drawn at. Mean a little below it, so the lee's sandbars stand mostly dry; a tide of ±TIDE
 *  every TIDE_PERIOD seconds (twice a day on Earth, every 8 minutes here); and up to SURGE more in a storm,
 *  as the wind piles water against the coast. */
export const MEAN_LEVEL = -0.012, TIDE = 0.014, TIDE_PERIOD = 480, SURGE = 0.02;

/** The swell is 4 wavelengths, each arriving from 8 directions. The longest only builds in a storm. */
const BANDS = [124, 76, 46, 28];
const HEADINGS = 8;
export const SWELL_WAVES = BANDS.length * HEADINGS;

/** A slow wobble: a sum of sines, each with its own period and phase. */
interface Sine { a: number; w: number; p: number }
/** The same sum, run through the lag 1/(1 + LAG s): each sine shrinks by 1/sqrt(1 + (wτ)²) and falls behind by atan(wτ). */
const lagged = (s: Sine): Sine => ({ a: s.a / Math.hypot(1, s.w * LAG), w: s.w, p: s.p - Math.atan(s.w * LAG) });
const sum = (list: Sine[], t: number) => list.reduce((v, s) => v + s.a * Math.sin(s.w * t + s.p), 0);

export interface Wind {
  /** The way it blows toward, as a unit vector. */
  x: number; y: number;
  /** 0 is a flat calm, 1 a strong breeze. */
  strength: number;
}

const generator = (seed: number) => {
  let s = (seed * 2654435761) | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

/** The trade wind: the way the wind blows toward on average, as an angle. It swings about this
 *  (by up to ±0.85 rad) but always comes back, so islands are shaped by it. Shared with the world. */
export function trade(seed: number): number {
  const rnd = generator(seed);
  rnd();                                            // the same draws, in the same order, as the Sea below
  return rnd() * TAU;
}

export class Sea {
  /** From the Wind slider: 0 stills the air, 1 is as nature made it, 2 a gale, 3 a storm. */
  scale = 1;
  private strength: Sine[];
  private heading: Sine[];
  private calmer: Sine[];       // the same two, as the sea feels them
  private turning: Sine[];
  private base: number;
  private from: number;
  private gusts: Sine[];
  // One entry per wave: direction, wavenumber, frequency, phase
  readonly kx = new Float64Array(SWELL_WAVES);
  readonly ky = new Float64Array(SWELL_WAVES);
  readonly k = new Float64Array(SWELL_WAVES);
  readonly w = new Float64Array(SWELL_WAVES);
  readonly phase = new Float64Array(SWELL_WAVES);
  private dirs = new Float64Array(SWELL_WAVES);
  /** Heights of each wave at the time last asked for, by `swell`. */
  readonly amp = new Float64Array(SWELL_WAVES);
  private ampAt = NaN;
  private tidePhase: number;

  constructor(seed: number) {
    const rnd = generator(seed);
    const sine = (a: number, period: number): Sine => ({ a, w: TAU / period, p: rnd() * TAU });
    this.base = 0.4 + rnd() * 0.1;
    this.from = rnd() * TAU;
    this.strength = [sine(0.2, 240), sine(0.1, 97)];        // swings of at most ±30%, so a lull never undoes the weather you chose
    this.heading = [sine(0.6, 300), sine(0.25, 130)];
    this.calmer = this.strength.map(lagged);
    this.turning = this.heading.map(lagged);
    this.gusts = [sine(1, 4.9), sine(1, 8.3), sine(0.8, 2.7)];
    BANDS.forEach((length, b) => {
      for (let h = 0; h < HEADINGS; h++) {
        const i = b * HEADINGS + h, a = (h + (b % 2) * 0.5) / HEADINGS * TAU + (rnd() - 0.5) * 0.3, k = TAU / (length * (0.92 + rnd() * 0.16));
        this.dirs[i] = a; this.k[i] = k; this.kx[i] = Math.cos(a) * k; this.ky[i] = Math.sin(a) * k;
        this.w[i] = Math.sqrt(G * k); this.phase[i] = rnd() * TAU;
      }
    });
    this.tidePhase = rnd() * TAU;
  }

  /** The sea's level at time t, above the coast's drawn line: tide plus storm surge. Waves come on top of this. */
  level(t: number): number {
    const s = Math.min(1, Math.max(0, (this.state(t).strength - 0.6) / 0.7));
    return MEAN_LEVEL + TIDE * Math.sin(TAU * t / TIDE_PERIOD + this.tidePhase) + SURGE * s * s * (3 - 2 * s);
  }

  /** The wind at time t. */
  wind(t: number): Wind {
    const a = this.from + sum(this.heading, t);
    return { x: Math.cos(a), y: Math.sin(a), strength: this.scaled(this.base * (1 + sum(this.strength, t))) };
  }

  /** How hard it is gusting at a place, from 0 to 1. Each gust runs downwind across the map. */
  gust(x: number, y: number, t: number): number {
    const wind = this.wind(t), u = t - (x * wind.x + y * wind.y) / GUST_SPEED;
    const g = Math.max(0, sum(this.gusts, u) - 1.3);
    return Math.min(1, g * g * 0.6) * Math.min(1, wind.strength * 1.6);
  }

  private scaled(v: number) { return Math.min(2, Math.max(0.04, v) * this.scale); }

  /** The wind as the sea feels it: the same, but late. Everything about how rough it looks follows this. */
  state(t: number): Wind {
    const a = this.from + sum(this.turning, t);
    return { x: Math.cos(a), y: Math.sin(a), strength: this.scaled(this.base * (1 + sum(this.calmer, t))) };
  }

  /** Work out the height of every wave at time t. */
  swell(t: number) {
    if (t === this.ampAt) return this.amp;
    this.ampAt = t;
    const sea = this.state(t), strength = sea.strength, toward = Math.atan2(sea.y, sea.x);
    const peak = 24 + 66 * Math.min(1, strength) + 55 * Math.max(0, strength - 1), height = 0.3 * Math.min(1, this.scale) + 1.5 * strength + 0.6 * strength * strength;      // a little old swell, unless the wind is turned right off
    for (let i = 0; i < SWELL_WAVES; i++) {
      const band = Math.log(TAU / this.k[i] / peak) / 0.45;
      const facing = Math.max(0, Math.cos(this.dirs[i] - toward));
      // Long waves carry little height in light air. Steepness kA is kept below 0.3 so crests never fold over.
      this.amp[i] = Math.min(0.3 / this.k[i], height * Math.exp(-band * band) * (facing ** 10 + 0.02) * 0.7);
    }
    return this.amp;
  }

  /**
   * Height of the swell at a point, and its slope, as [height, d/dx, d/dy]. In open ocean, unless
   * `kept` says how much of each wave reaches the point.
   * Each wave is a second-order Stokes wave, A cos θ + ½ k A² cos 2θ: sharper crests, flatter troughs.
   */
  at(x: number, y: number, t: number, out = [0, 0, 0], kept?: ArrayLike<number>): number[] {
    const amp = this.swell(t);
    let h = 0, gx = 0, gy = 0;
    for (let i = 0; i < SWELL_WAVES; i++) {
      const A = amp[i] * (kept ? kept[i] : 1), k = this.k[i];          // `kept`: how much of each wave gets here (see shelter.ts)
      if (A < 1e-4) continue;
      const th = this.kx[i] * x + this.ky[i] * y - this.w[i] * t + this.phase[i], c = Math.cos(th), s = Math.sin(th);
      h += A * c + 0.5 * k * A * A * (c * c - s * s);
      const d = -A * s - k * A * A * 2 * s * c;           // dη/dθ
      gx += d * this.kx[i]; gy += d * this.ky[i];
    }
    out[0] = h; out[1] = gx; out[2] = gy;
    return out;
  }

  /** Each wave's phase at a point, for the graphics card, which only has small numbers to work with. */
  phaseAt(i: number, x: number, y: number, t: number): number {
    const th = this.kx[i] * x + this.ky[i] * y - this.w[i] * t + this.phase[i];
    return th - Math.floor(th / TAU) * TAU;
  }
}
