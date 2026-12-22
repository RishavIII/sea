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
      for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) {
        const tx = cx * CHUNK + i, ty = cy * CHUNK + j, e = this.elevation(tx, ty);
        const ground = e > HILL ? Ground.Hill : e > GRASS ? Ground.Grass : e > LAND ? Ground.Sand : e > SHALLOW ? Ground.Shallow : e > SHELF ? Ground.Shelf : Ground.Deep;
        c.ground[j * CHUNK + i] = ground;
        c.object[j * CHUNK + i] = this.grow(tx, ty, e, ground);
      }
      this.chunks.set(k, c);
    }
    return c;
  }

  private grow(tx: number, ty: number, e: number, ground: Ground): number {
    const roll = this.hash(tx, ty, 7), pick = this.hash(tx, ty, 23), one = (name: string, n: number) => objectId(name + '_' + Math.floor(pick * n));
    if (ground <= Ground.Shallow) return roll > 0.996 ? one('rock', 4) : 0;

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
    return 0.7 * this.noise(tx / 20, ty / 20, 1)   // 20 = island size
         + 0.3 * this.noise(tx / 7, ty / 7, 2);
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
