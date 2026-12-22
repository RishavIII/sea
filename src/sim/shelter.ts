// Shelter: how much of each wave of the open-ocean swell reaches each patch of sea.
//
// Each swell component i (wavenumber k, running in direction θ) carries an energy density E(x).
// Normalised by its open-ocean value, r = E / E∞, it obeys, along its direction s and across it n,
//
//     ∂r/∂s = (1 − r) / F∞  +  (1 / 2k) ∂²r/∂n²  −  β r
//
//   (1 − r) / F∞      the wind builds it back up. Alone, r(F) = 1 − e^(−F/F∞), so the height √r grows
//                     like √F at short fetch: the fetch law gH/U² ≈ 0.0016 (gF/U²)^½, saturating once
//                     the sea is fully developed. F∞ grows like U².
//   (1/2k) ∂²r/∂n²    diffraction: the parabolic wave equation 2ik ∂A/∂s + ∂²A/∂n² = 0, for the
//                     energy of a sea of random phases. Behind the edge of an island this gives
//                     r = ½ erfc(−n / √(2s/k)): long waves bend round into the lee, short chop does not.
//   β r               what the sea floor takes: friction and breaking over the shelf and in the lagoon.
//
// with r = 0 on land and r = 1 far upwind. Seen from a wave, distance s plays the part of time,
// so the field is marched row by row: the sources stepped exactly, the diffraction by Crank–Nicolson
// (implicit, so stable even for the long storm waves), one tridiagonal solve per row.
//
// The waves you see are then A∞ √r, with their phases unchanged: r varies over a Fresnel width,
// never faster than about a wavelength, so the slowly-varying picture holds.

import { Sea, SWELL_WAVES } from './sea';
import { Ground } from './tiles';
import { TILE, World } from './world';

/** Grid spacing, in sim pixels: one tile. */
export const CELL = TILE;
/** Cells from the middle of a field to its edge. */
export const REACH = 96;
const SIZE = REACH * 2 + 1;
/** What the sea floor takes, per sim pixel: deep water nothing, the shelf a little, the lagoon a lot. */
const LOSS = [0, 1 / 800, 1 / 60];
/** Fetch for the sea to become fully developed, per (wind strength)², in sim pixels, and its limits.
 *  On Earth hundreds of kilometres; here scaled to the map, so open water keeps most of a storm's height. */
const FETCH = 160, FETCH_MIN = 24, FETCH_MAX = 200;
/** Move this far from the middle of the fields, or let the wind change this much, and they are redone. */
const DRIFT = 32 * CELL, CHANGE = 0.15;

export const fetchFor = (strength: number) => Math.min(FETCH_MAX, Math.max(FETCH_MIN, FETCH * strength * strength));

/**
 * March the equation down a grid that runs along the wave. Row j is at distance j·step downwave,
 * column m across it. `ground[j·size + m]` says what is under each cell: an index into `loss`
 * (what the sea floor takes per pixel), or LAND. Row 0 is open ocean. Returns r for every cell.
 */
export const LAND = 255;
export function march(size: number, step: number, k: number, fetch: number, ground: Uint8Array, loss: ArrayLike<number>,
                      out: Float32Array<ArrayBufferLike> = new Float32Array(size * size)): Float32Array<ArrayBufferLike> {
  const grow = Math.exp(-step / fetch), a = step / (2 * k * step * step);     // diffusion number Δs / (2k Δn²)
  const keep = Array.from(loss, b => Math.exp(-b * step));
  const rhs = new Float64Array(size), c = new Float64Array(size), d = new Float64Array(size);
  for (let m = 0; m < size; m++) out[m] = ground[m] === LAND ? 0 : 1;
  // The Thomas algorithm's forward sweep depends only on the matrix, the same for every row
  const lower = -0.5 * a, diag = 1 + a;
  for (let m = 0; m < size; m++) {
    const up = m === 0 ? 2 * lower : m === size - 1 ? 0 : lower, low = m === size - 1 ? 2 * lower : lower;   // mirrored edges double their one neighbour
    c[m] = up / (diag - (m ? low * c[m - 1] : 0));
  }
  for (let j = 1; j < size; j++) {
    const before = (j - 1) * size, row = j * size;
    // Sources, stepped exactly: regrowth toward 1, then what the floor takes
    for (let m = 0; m < size; m++) {
      const g = ground[row + m];
      out[row + m] = g === LAND ? 0 : (1 - (1 - out[before + m]) * grow) * keep[g];
    }
    // Diffraction, Crank–Nicolson: (1 + a) x_m − a/2 (x_m−1 + x_m+1) = (1 − a) r_m + a/2 (r_m−1 + r_m+1)
    for (let m = 0; m < size; m++) {
      const l = out[row + (m ? m - 1 : 1)], r = out[row + (m < size - 1 ? m + 1 : size - 2)];
      rhs[m] = (1 - a) * out[row + m] + 0.5 * a * (l + r);
    }
    for (let m = 0; m < size; m++) {
      const low = m === size - 1 ? 2 * lower : lower;
      d[m] = (rhs[m] - (m ? low * d[m - 1] : 0)) / (diag - (m ? low * c[m - 1] : 0));
    }
    for (let m = size - 1; m >= 0; m--) out[row + m] = d[m] - (m < size - 1 ? c[m] * out[row + m + 1] : 0);
    // Land soaks up whatever reaches it
    for (let m = 0; m < size; m++) if (ground[row + m] === LAND) out[row + m] = 0;
  }
  return out;
}

interface Field { x: number; y: number; cos: number; sin: number; r: Float32Array<ArrayBufferLike> }

/** The shelter fields around the ship: one per swell wave, redone a wave at a time as she sails on or the wind changes. */
export class Shelter {
  private fields: (Field | null)[] = new Array(SWELL_WAVES).fill(null);
  private want = { x: 0, y: 0, fetch: 0, ready: false };
  private left = 0;                 // waves still to redo for what is wanted
  private next = 0;
  /** Goes up whenever a field changes, so pictures made from them know to be redone. */
  version = 0;
  // The ground under the fields, as a square of tiles, made once for each place wanted
  private ground = new Uint8Array(0);
  private groundAt = { tx: 0, ty: 0, size: 0 };
  private cells = new Uint8Array(SIZE * SIZE);

  constructor(private world: World, private sea: Sea) {}

  /** Each step: keep the fields round the ship, and redo one of them if they are out of date. */
  update(x: number, y: number, t: number) {
    const fetch = fetchFor(this.sea.state(t).strength), w = this.want;
    if (!w.ready || Math.hypot(x - w.x, y - w.y) > DRIFT || Math.abs(fetch - w.fetch) > CHANGE * w.fetch) {
      const first = !w.ready;
      Object.assign(w, { x: Math.round(x / CELL) * CELL, y: Math.round(y / CELL) * CELL, fetch, ready: true });
      this.left = SWELL_WAVES;
      this.startGround();
      if (first) { while (this.reading >= 0) this.readGround(1 << 30); while (this.left) this.redo(); }   // at the start, all at once
      return;
    }
    // Afterwards, a little at a time: first the ground, a slice per step, then one wave per step
    if (this.reading >= 0) this.readGround(40);
    else if (this.left) this.redo();
  }

  private reading = -1;             // the next row of ground to read, or -1 once it is all in

  private startGround() {
    const span = Math.ceil(REACH * 1.5) + 2, size = span * 2 + 1;
    if (this.ground.length !== size * size) this.ground = new Uint8Array(size * size);
    this.groundAt = { tx: Math.floor(this.want.x / TILE) - span, ty: Math.floor(this.want.y / TILE) - span, size };
    this.reading = 0;
  }

  private readGround(rows: number) {
    const { tx, ty, size } = this.groundAt, end = Math.min(size, this.reading + rows);
    for (let j = this.reading; j < end; j++) for (let i = 0; i < size; i++) this.ground[j * size + i] = this.world.ground(tx + i, ty + j);
    this.reading = end < size ? end : -1;
  }

  private redo() {
    const i = this.next, w = this.want, a = Math.atan2(this.sea.ky[i], this.sea.kx[i]), cos = Math.cos(a), sin = Math.sin(a);
    // What is under each cell of a grid turned to face the wave, walked across by adding steps
    const { tx, ty, size } = this.groundAt, ground = this.ground, cells = this.cells;
    const sx = cos * CELL / TILE, sy = sin * CELL / TILE, nx = -sin * CELL / TILE, ny = cos * CELL / TILE;
    for (let j = 0; j < SIZE; j++) {
      let gx = w.x / TILE - tx + (j - REACH) * sx - REACH * nx, gy = w.y / TILE - ty + (j - REACH) * sy - REACH * ny;
      for (let m = 0; m < SIZE; m++, gx += nx, gy += ny) {
        const ix = Math.floor(gx), iy = Math.floor(gy), g = ix < 0 || iy < 0 || ix >= size || iy >= size ? Ground.Deep : ground[iy * size + ix];
        cells[j * SIZE + m] = g >= Ground.Sand ? LAND : g;
      }
    }
    const r = march(SIZE, CELL, this.sea.k[i], w.fetch, cells, LOSS, this.fields[i]?.r);
    this.fields[i] = { x: w.x, y: w.y, cos, sin, r };
    this.next = (i + 1) % SWELL_WAVES; this.left--; this.version++;
  }

  /** How much of wave i's open-ocean energy reaches a point: r, from 0 to 1. */
  energy(i: number, x: number, y: number): number {
    const f = this.fields[i];
    if (!f) return 1;
    const dx = x - f.x, dy = y - f.y;
    const j = (dx * f.cos + dy * f.sin) / CELL + REACH, m = (-dx * f.sin + dy * f.cos) / CELL + REACH;
    if (j < 0 || m < 0 || j >= SIZE - 1 || m >= SIZE - 1) return 1;
    const j0 = Math.floor(j), m0 = Math.floor(m), fj = j - j0, fm = m - m0, r = f.r, o = j0 * SIZE + m0;
    return (r[o] * (1 - fm) + r[o + 1] * fm) * (1 - fj) + (r[o + SIZE] * (1 - fm) + r[o + SIZE + 1] * fm) * fj;
  }

  /** The height each wave keeps at a point, √r, for all of them at once. */
  gains(x: number, y: number, out = new Float64Array(SWELL_WAVES)): Float64Array {
    for (let i = 0; i < SWELL_WAVES; i++) out[i] = Math.sqrt(Math.max(0, this.energy(i, x, y)));
    return out;
  }
}
