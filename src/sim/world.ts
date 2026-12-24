// The world is a grid. Every tile has a ground number and an object number
// (see tiles.ts). The grid is endless, so it is kept in 16x16 pieces that are
// filled in from the seed the first time anyone looks at them.

import { Ground, objectId, rockNumber, ROCKS } from './tiles';
import { trade } from './sea';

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
// Coasts are shaped by the trade wind. A coast's exposure is how far open water runs upwind of it,
// from 0 (sheltered: land just upwind) to 1 (open sea for FETCH tiles or more).
// Sheltered coasts get wide beaches (up to BEACH tiles inland) and sandbars out over the shallowest water;
// exposed ones get stretches of low rocky cliff where the beach would be, and rocks in the shallows.
const BEACH = 6, FETCH = 24, SHELTER = 6, SANDBAR = 0.035, CLIFF = 0.62;
const UPWIND = [1, 2, 3, 5, 7, 10, 14, 19, 25, 32];          // tiles out along the wind at which to look for land
const MAX_CHUNKS = 1024;
const OFFSET = 2 ** 24;         // keeps chunk keys positive
const REACH = 4;                // a changed tile can affect how tiles this far away look

interface Chunk { ground: Uint8Array; object: Uint8Array; height: Float32Array; edited: boolean }

export class World {
  private chunks = new Map<number, Chunk>();
  private versions = new Map<number, number>();

  /** Directions to look upwind: straight up the trade wind and either side of it, since it swings about. */
  private upwind: [number, number][];

  constructor(readonly seed: number) {
    // Rounded to 1/1024, so a last-digit difference in cos or sin between machines can never move a tile
    const a = trade(seed), r = (v: number) => Math.round(v * 1024) / 1024, ux = -Math.cos(a), uy = -Math.sin(a);
    const c = 0.9004471, s = 0.4349655;                          // cos and sin of 0.45 rad
    this.upwind = [[ux, uy], [ux * c - uy * s, ux * s + uy * c], [ux * c + uy * s, -ux * s + uy * c]].map(([x, y]) => [r(x), r(y)] as [number, number]);
  }

  /** How exposed a tile is to the trade wind's sea, 0 to 1, averaged over the three directions the wind mostly
   *  comes from. Walking upwind, first across L tiles of the tile's own land, then over F tiles of open water
   *  to the next land: x = min(1, F / FETCH) · e^(−L / SHELTER). Its own island shelters a tile as much as another one does. */
  exposure(tx: number, ty: number): number {
    let sum = 0;
    for (const [ux, uy] of this.upwind) {
      let land = 0;
      while (land < SHELTER * 3 && this.elevation(tx + Math.round(ux * land), ty + Math.round(uy * land)) > LAND) land++;
      if (land >= SHELTER * 3) continue;                         // deep inland: no sea reaches it from here
      let open = UPWIND[UPWIND.length - 1];
      for (const d of UPWIND) if (this.elevation(tx + Math.round(ux * (land + d)), ty + Math.round(uy * (land + d))) > LAND) { open = d; break; }
      sum += Math.min(1, open / FETCH) * Math.exp(-Math.max(0, land - 1) / SHELTER);
    }
    return sum / this.upwind.length;
  }

  // ---------- Reading and changing tiles ----------
  ground(tx: number, ty: number): Ground {
    return this.chunk(tx >> 4, ty >> 4).ground[(ty & 15) * CHUNK + (tx & 15)] as Ground;
  }

  object(tx: number, ty: number): number {
    return this.chunk(tx >> 4, ty >> 4).object[(ty & 15) * CHUNK + (tx & 15)];
  }

  setGround(tx: number, ty: number, ground: Ground) { this.change(tx, ty, 'ground', ground); }
  setObject(tx: number, ty: number, object: number) { this.change(tx, ty, 'object', object); }

  /** A tile's elevation, as it was raised (see `elevation`), remembered with its chunk. */
  height(tx: number, ty: number): number {
    return this.chunk(tx >> 4, ty >> 4).height[(ty & 15) * CHUNK + (tx & 15)];
  }

  /** The sea floor's smooth height at a point: tile heights blended between tile middles, as the drawing does. */
  bedAt(px: number, py: number): number {
    const u = px / TILE - 0.5, v = py / TILE - 0.5, i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j;
    return (this.height(i, j) * (1 - f) + this.height(i + 1, j) * f) * (1 - g) + (this.height(i, j + 1) * (1 - f) + this.height(i + 1, j + 1) * f) * g;
  }

  /** Land. Without a sea level, every land tile counts. With one, sand counts only where it stands above the
   *  water: a beach's foot and the lee's sandbars go under at high tide and come out at low. Grass and hills never do. */
  isLand(px: number, py: number, level?: number): boolean {
    const g = this.ground(Math.floor(px / TILE), Math.floor(py / TILE));
    if (level === undefined || g !== Ground.Sand) return g >= Ground.Sand;
    return this.bedAt(px, py) > LAND + level;
  }

  /** Land, or a rock. Things that stop a boat. */
  isSolid(px: number, py: number, level?: number): boolean {
    if (this.isLand(px, py, level)) return true;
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
      c = { ground: new Uint8Array(CHUNK * CHUNK), object: new Uint8Array(CHUNK * CHUNK), height: new Float32Array(CHUNK * CHUNK), edited: false };
      // Heights for the chunk and a beach's width all round it, so every tile can see the water near it
      const B = BEACH + 1, n = CHUNK + 2 * B, height = new Float32Array(n * n), reach = new Float32Array(n * n);
      let any = false;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const tx = cx * CHUNK + i - B, ty = cy * CHUNK + j - B, m = this.archipelago(tx, ty);
        height[j * n + i] = this.raise(tx, ty, m); reach[j * n + i] = m;
        if (m > 0) any = true;
      }
      // What the coast makes of the ground, for the chunk and one tile round it (so grass can count its neighbours).
      // Exposure is only worked out near the waterline, where it matters.
      const row = CHUNK + 2, shore = new Uint8Array(row * row), open = new Float32Array(row * row).fill(-1);
      const exposed = (i: number, j: number) => {
        const k = (j + 1) * row + i + 1;
        if (open[k] < 0) open[k] = this.exposure(cx * CHUNK + i, cy * CHUNK + j);
        return open[k];
      };
      const shape = (i: number, j: number): Ground => {
        const at = (j + B) * n + i + B, e = height[at], tx = cx * CHUNK + i, ty = cy * CHUNK + j;
        const plain = e > HILL ? Ground.Hill : e > GRASS ? Ground.Grass : e > LAND ? Ground.Sand : e > SHALLOW ? Ground.Shallow : e > SHELF ? Ground.Shelf : Ground.Deep;
        if (!any || plain === Ground.Hill || e <= LAND - SANDBAR) return plain;
        const x = exposed(i, j);
        // Cliffs come in stretches, not single tiles: the exposure is nudged by a slow noise before the cut
        const cliff = x + 0.24 * (this.noise(tx / 10, ty / 10, 83) - 0.5) > CLIFF;
        if (e <= LAND) return e > LAND - SANDBAR * (1 - x) * (1 - x) ? Ground.Sand : plain;      // a sandbar in the lee
        if (plain === Ground.Sand) return cliff ? Ground.Grass : Ground.Sand;
        if (cliff) return Ground.Grass;
        // Low ground within the beach's width of the water is sand; the width shrinks as the coast gets rougher
        const w = BEACH * Math.pow(1 - x, 1.2) * (0.75 + 0.5 * this.noise(tx / 18, ty / 18, 81)), r = Math.ceil(w), w2 = w * w;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
          if (dx * dx + dy * dy <= w2 && height[at + dy * n + dx] <= LAND) return Ground.Sand;
        return Ground.Grass;
      };
      if (any) for (let j = -1; j <= CHUNK; j++) for (let i = -1; i <= CHUNK; i++) shore[(j + 1) * row + i + 1] = shape(i, j);
      for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) {
        const tx = cx * CHUNK + i, ty = cy * CHUNK + j, at = (j + B) * n + i + B, e = height[at], m = reach[at], k = (j + 1) * row + i + 1;
        let ground = any ? shore[k] as Ground : e > SHELF ? Ground.Shelf : Ground.Deep;
        if (ground === Ground.Grass) {
          // Grass needs a patch to grow in: a tile with fewer than 3 grassy neighbours is just more beach
          let around = 0;
          for (const d of [-row - 1, -row, -row + 1, -1, 1, row - 1, row, row + 1]) if (shore[k + d] >= Ground.Grass) around++;
          if (around < 3) ground = Ground.Sand;
        }
        // Rocks gather just off the rough side's shore, where the open sea breaks on it
        let coastal = false;
        if (m > 0.15 && (ground === Ground.Shallow || ground === Ground.Shelf))
          for (let dy = -2; dy <= 2 && !coastal; dy++) for (let dx = -2; dx <= 2; dx++) if (height[at + dy * n + dx] > LAND) { coastal = true; break; }
        const rough = coastal ? exposed(i, j) : 0;
        c.ground[j * CHUNK + i] = ground;
        c.height[j * CHUNK + i] = e;
        c.object[j * CHUNK + i] = this.grow(tx, ty, e, ground, m, rough);
      }
      this.chunks.set(k, c);
    }
    return c;
  }

  private grow(tx: number, ty: number, e: number, ground: Ground, m: number, rough: number): number {
    const roll = this.hash(tx, ty, 7), pick = this.hash(tx, ty, 23), one = (name: string, n: number) => objectId(name + '_' + Math.floor(pick * n));
    // Rocks keep to the archipelagos, and crowd the shallows where the open sea breaks on them
    if (ground <= Ground.Shallow) return m > 0.15 && roll > 0.997 - 0.06 * rough * rough * rough ? one('rock', 4) : 0;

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
  archipelago(tx: number, ty: number): number { return this.strongest(tx, ty).m; }

  /**
   * Which kind of island this archipelago has: 0 dry (the Cyclades), 1 green (the Ionian side), 2 volcanic.
   * Each archipelago rolls its own, 60 / 30 / 10; the one you set out in is always dry. Open sea counts as dry.
   */
  kind(tx: number, ty: number): number {
    const { i, j } = this.strongest(tx, ty);
    if (i === 0 && j === 0) return 0;
    const r = this.hash(i, j, 79);
    return r < 0.6 ? 0 : r < 0.9 ? 1 : 2;
  }

  /** The archipelago that rises most at this tile: how much (m), and which cell it belongs to. */
  private strongest(tx: number, ty: number): { m: number; i: number; j: number } {
    const i0 = Math.floor(tx / CELL), j0 = Math.floor(ty / CELL);
    let best = 0, bi = 0, bj = 0, near = 1e9;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const a = this.centre(i, j);
      if (!a) continue;
      // Measured along the chain and across it, each against its own radius: an ellipse of area πr²
      const dx = tx - a.x, dy = ty - a.y, along = (dx * a.c + dy * a.s) / a.long, across = (dy * a.c - dx * a.s) / a.wide;
      const d2 = along * along + across * across;
      if (d2 < near) { near = d2; if (best === 0) { bi = i; bj = j; } }       // the nearest, for open water
      if (d2 >= 1.5625) continue;                                              // past 1.25 radii nothing can rise
      // Ragged, not smooth: the edge is pushed in and out by up to a quarter of the radius
      const q = Math.sqrt(d2) / (1 + 0.5 * (this.noise(tx / 45, ty / 45, 61) - 0.5));
      if (q >= 1) continue;
      const u = Math.max(0, (q - 0.45) / 0.55), m = 1 - u * u * (3 - 2 * u);   // flat middle, smooth fall to the edge
      if (m > best) { best = m; bi = i; bj = j; }
    }
    return { m: best, i: bi, j: bj };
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
