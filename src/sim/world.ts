// The world is a grid. Every tile has a ground number and an object number
// (see tiles.ts). The grid is endless, so it is kept in 16x16 pieces that are
// filled in from the seed the first time anyone looks at them.

import { Ground, objectId, rockNumber, ROCKS } from './tiles';

export const TILE = 8;          // sim pixels per tile
export const FOOT = 0.72;       // how far down its tile an object stands
export const CHUNK = 16;        // tiles per chunk side
export const LAND = 0.645;      // lower = more land, higher = more ocean
export const SHALLOW = 0.53;     // lower = wider lagoons
export const SHELF = 0.45;       // where the deep ocean starts to rise toward them
const GRASS = 0.69, HILL = 0.765;
// The world is open sea. Islands only rise in archipelagos: one per CELL × CELL tiles at most,
// with this chance, between R_MIN and R_MAX tiles across from middle to edge.
export const CELL = 320;
const CHANCE = 0.5, R_MIN = 60, R_MAX = 170, STRETCH = 2.2;   // a chain can be up to STRETCH times longer than it is wide
const FLOOR = 0.2;              // the open sea floor, well below SHELF
// A beach runs inland from the waterline to where the waves stop, a distance that wanders slowly along the coast.
// Low ground within that distance is sand; hills meet the sea as cliffs.
const BEACH_MIN = 2, BEACH_MAX = 4;
const MAX_CHUNKS = 1024;
const OFFSET = 2 ** 24;         // keeps chunk keys positive
const REACH = 4;                // a changed tile can affect how tiles this far away look

interface Chunk { ground: Uint8Array; object: Uint8Array; edited: boolean }

export class World {
  private chunks = new Map<number, Chunk>();
  private versions = new Map<number, number>();

  constructor(readonly seed: number) {}

  // ---------- Reading and changing tiles ----------
  ground(tx: number, ty: number): Ground {
    return this.chunk(tx >> 4, ty >> 4).ground[(ty & 15) * CHUNK + (tx & 15)] as Ground;
  }

  object(tx: number, ty: number): number {
    return this.chunk(tx >> 4, ty >> 4).object[(ty & 15) * CHUNK + (tx & 15)];
  }

  setGround(tx: number, ty: number, ground: Ground) { this.change(tx, ty, 'ground', ground); }
  setObject(tx: number, ty: number, object: number) { this.change(tx, ty, 'object', object); }

  isLand(px: number, py: number): boolean {
    return this.ground(Math.floor(px / TILE), Math.floor(py / TILE)) >= Ground.Sand;
  }

  /** Land, or a rock. Things that stop a boat. */
  isSolid(px: number, py: number): boolean {
    if (this.isLand(px, py)) return true;
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    for (let j = ty - 1; j <= ty + 1; j++) for (let i = tx - 1; i <= tx + 1; i++) {
      const rock = rockNumber(this.object(i, j));
      if (rock < 0) continue;
      const [rx, ry] = ROCKS[rock], dx = (px - (i + 0.5) * TILE) / (rx + 1), dy = (py - (j + FOOT) * TILE) / (ry + 1);
      if (dx * dx + dy * dy < 1) return true;
    }
    return false;
  }

  /** Goes up whenever a chunk needs drawing again. */
  version(cx: number, cy: number): number { return this.versions.get(key(cx, cy)) ?? 0; }

  private change(tx: number, ty: number, layer: 'ground' | 'object', value: number) {
    const c = this.chunk(tx >> 4, ty >> 4), at = (ty & 15) * CHUNK + (tx & 15);
    if (c[layer][at] === value) return;
    c[layer][at] = value;
    c.edited = true;
    for (let cy = (ty - REACH) >> 4; cy <= (ty + REACH) >> 4; cy++)
      for (let cx = (tx - REACH) >> 4; cx <= (tx + REACH) >> 4; cx++)
        this.versions.set(key(cx, cy), this.version(cx, cy) + 1);
  }

  // ---------- Filling in new chunks ----------
  private chunk(cx: number, cy: number): Chunk {
    const k = key(cx, cy);
    let c = this.chunks.get(k);
    if (!c) {
      if (this.chunks.size >= MAX_CHUNKS) for (const [old, v] of this.chunks) if (!v.edited) this.chunks.delete(old);
      c = { ground: new Uint8Array(CHUNK * CHUNK), object: new Uint8Array(CHUNK * CHUNK), edited: false };
      // Heights for the chunk and a beach's width all round it, so every tile can see the water near it
      const B = BEACH_MAX + 1, n = CHUNK + 2 * B, height = new Float32Array(n * n), reach = new Float32Array(n * n);
      let any = false;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const tx = cx * CHUNK + i - B, ty = cy * CHUNK + j - B, m = this.archipelago(tx, ty);
        height[j * n + i] = this.raise(tx, ty, m); reach[j * n + i] = m;
        if (m > 0) any = true;
      }
      // Grass is low ground that stays grass after the beach: the water further off than this stretch of coast's beach width
      const green = (i: number, j: number) => {
        const at = (j + B) * n + i + B, e = height[at];
        if (e <= GRASS || e > HILL) return false;
        const tx = cx * CHUNK + i, ty = cy * CHUNK + j;
        const w = BEACH_MIN + (BEACH_MAX - BEACH_MIN) * this.noise(tx / 18, ty / 18, 81), r = Math.ceil(w), w2 = w * w;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
          if (dx * dx + dy * dy <= w2 && height[at + dy * n + dx] <= LAND) return false;
        return true;
      };
      // Worked out for the chunk and one tile round it, so a tile can count its grassy neighbours
      const lawn = new Uint8Array((CHUNK + 2) * (CHUNK + 2));
      if (any) for (let j = -1; j <= CHUNK; j++) for (let i = -1; i <= CHUNK; i++) lawn[(j + 1) * (CHUNK + 2) + i + 1] = green(i, j) ? 1 : 0;
      for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) {
        const tx = cx * CHUNK + i, ty = cy * CHUNK + j, at = (j + B) * n + i + B, e = height[at], m = reach[at];
        let ground = e > HILL ? Ground.Hill : e > GRASS ? Ground.Grass : e > LAND ? Ground.Sand : e > SHALLOW ? Ground.Shallow : e > SHELF ? Ground.Shelf : Ground.Deep;
        if (ground === Ground.Grass) {
          // Grass needs a patch to grow in: a tile with fewer than 3 grassy neighbours is just more beach
          const k = (j + 1) * (CHUNK + 2) + i + 1, row = CHUNK + 2;
          const around = lawn[k - row - 1] + lawn[k - row] + lawn[k - row + 1] + lawn[k - 1] + lawn[k + 1] + lawn[k + row - 1] + lawn[k + row] + lawn[k + row + 1];
          if (!lawn[k] || around < 3) ground = Ground.Sand;
        }
        c.ground[j * CHUNK + i] = ground;
        c.object[j * CHUNK + i] = this.grow(tx, ty, e, ground, m);
      }
      this.chunks.set(k, c);
    }
    return c;
  }

  private grow(tx: number, ty: number, e: number, ground: Ground, m: number): number {
    const roll = this.hash(tx, ty, 7), pick = this.hash(tx, ty, 23), one = (name: string, n: number) => objectId(name + '_' + Math.floor(pick * n));
    if (ground <= Ground.Shallow) return roll > 0.996 && m > 0.15 ? one('rock', 4) : 0;   // rocks keep to the archipelagos too

    // Palms keep a little distance from each other: loose along the beach, thicker inland
    const grove = this.noise(tx / 7, ty / 7, 43);
    if (ground === Ground.Sand) {
      if (roll < 0.008) return objectId('fire');
      if (grove > 0.46 && this.peak(tx, ty, 51, 2)) return one('palm', 7);
      if (e > 0.672 && roll < 0.1) return one('bush', 4);
      return roll > 0.955 ? one('shell', 3) : roll > 0.948 ? one('rock', 4) : 0;
    }
    if (grove > 0.3 && this.peak(tx, ty, 51, grove > 0.6 ? 1 : 2)) return one('palm', 7);
    return roll < 0.1 + grove * 0.22 ? one('bush', 4) : 0;
  }

  /** True for a few tiles that are never within `gap` tiles of each other. */
  private peak(tx: number, ty: number, salt: number, gap: number): boolean {
    const mine = this.hash(tx, ty, salt);
    for (let j = -gap; j <= gap; j++) for (let i = -gap; i <= gap; i++)
      if ((i || j) && this.hash(tx + i, ty + j, salt) >= mine) return false;
    return true;
  }

  /** Height of a tile before it is sorted into a ground type, from 0 (deep water) to 1 (hilltop). */
  elevation(tx: number, ty: number): number {
    return this.raise(tx, ty, this.archipelago(tx, ty));
  }

  /** The islands themselves, rising out of the floor only as far as the archipelago lets them:
   *  e = FLOOR + (islands − FLOOR)·m, so open sea where m = 0 and the full island field where m = 1. */
  private raise(tx: number, ty: number, m: number): number {
    if (m <= 0) return FLOOR;
    const islands = 0.7 * this.noise(tx / 20, ty / 20, 1)   // 20 = island size
                  + 0.3 * this.noise(tx / 7, ty / 7, 2);
    return FLOOR + (islands - FLOOR) * m;
  }

  /** How strongly islands may rise here, 0 to 1: 1 through the middle of an archipelago,
   *  falling smoothly to 0 at its edge, and 0 in the open sea between. */
  archipelago(tx: number, ty: number): number {
    const i0 = Math.floor(tx / CELL), j0 = Math.floor(ty / CELL);
    let best = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const a = this.centre(i, j);
      if (!a) continue;
      // Measured along the chain and across it, each against its own radius: an ellipse of area πr²
      const dx = tx - a.x, dy = ty - a.y, along = (dx * a.c + dy * a.s) / a.long, across = (dy * a.c - dx * a.s) / a.wide;
      const d2 = along * along + across * across;
      if (d2 >= 1.5625) continue;                                              // past 1.25 radii nothing can rise
      // Ragged, not smooth: the edge is pushed in and out by up to a quarter of the radius
      const q = Math.sqrt(d2) / (1 + 0.5 * (this.noise(tx / 45, ty / 45, 61) - 0.5));
      if (q >= 1) continue;
      const u = Math.max(0, (q - 0.45) / 0.55), m = 1 - u * u * (3 - 2 * u);   // flat middle, smooth fall to the edge
      if (m > best) best = m;
    }
    return best;
  }

  /** The archipelago of one cell, if it has one. You always set out in one. */
  private centre(i: number, j: number): { x: number; y: number; long: number; wide: number; c: number; s: number } | null {
    if (i === 0 && j === 0) return { x: 20, y: 0, long: 140, wide: 120, c: 1, s: 0 };
    if (this.hash(i, j, 71) >= CHANCE) return null;
    // Anywhere in the cell, so they never line up in rows. The longest reach, 1.25·R_MAX·√STRETCH ≈ 315 tiles,
    // stays under one cell, so looking in the 3 × 3 cells round a tile always finds every archipelago that touches it.
    const r = R_MIN + (R_MAX - R_MIN) * this.hash(i, j, 72), k = Math.sqrt(1 + (STRETCH - 1) * this.hash(i, j, 75));
    // A unit direction from two numbers in [-1, 1], scaled by its length: only + − × ÷ and √, so every machine agrees
    const ux = this.hash(i, j, 76) * 2 - 1, uy = this.hash(i, j, 77) * 2 - 1, n = Math.sqrt(ux * ux + uy * uy) || 1;
    return { x: (i + this.hash(i, j, 73)) * CELL, y: (j + this.hash(i, j, 74)) * CELL, long: r * k, wide: r / k, c: ux / n, s: uy / n };
  }

  /** A repeatable random number in [0, 1) for a tile. `salt` picks an independent one. */
  hash(x: number, y: number, salt: number): number {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(this.seed + salt, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  /** Smooth random hills between 0 and 1. `salt` picks an independent set. */
  noise(x: number, y: number, salt: number): number {
    const i = Math.floor(x), j = Math.floor(y);
    let u = x - i, v = y - j;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const p = this.hash(i, j, salt), q = this.hash(i + 1, j, salt);
    const r = this.hash(i, j + 1, salt), t = this.hash(i + 1, j + 1, salt);
    return (p + (q - p) * u) * (1 - v) + (r + (t - r) * u) * v;
  }
}

const key = (cx: number, cy: number) => (cx + OFFSET) * 2 * OFFSET + (cy + OFFSET);
