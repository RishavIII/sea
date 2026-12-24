// Paints the ground grid, one chunk at a time. Tiles have real height: the top
// is pushed up the screen and the wall below it is filled in, so boats can slip
// behind an island. Each chunk is cut into thin strips that get sorted with
// the boat and plants, from back to front.

import { BufferImageSource, Rectangle, Texture } from 'pixi.js';
import { Ground, rockNumber, ROCKS } from '../sim/tiles';
import { CHUNK, FOOT, SHELF, TILE, World } from '../sim/world';
import { fineNoise, softNoise } from './noise';

export const ART = 2;                       // art pixels per sim pixel
export const CHUNK_ART = CHUNK * TILE * ART;
export const STRIP = 8;                     // ground rows per strip
/** How high each ground type stands, in art pixels. */
export const HEIGHT = [0, 0, 0, 1, 17, 33];
const TALL = 36;
export const STRIP_H = STRIP + TALL;
const DROP = 60;                            // how far down you can see the sea floor's edge
const SIZE = TILE * ART;                    // art pixels per tile

export interface Strip { row: number; color: Texture; surface: Texture }
export interface LandArt { strips: Strip[]; deep: Texture | null; field: Texture; destroy(): void }

type Rgb = [number, number, number];
const ramp = (...c: string[]) => c.map(s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) as Rgb);
// ---------- The three kinds of island, and the old tropical look ----------
// Each is a set of colour ramps, dark to light: beach, low ground, high ground, cliff faces, the sea floor under
// clear water, the floor falling away to the deep, and the colour of the little flowers (null: none; glow: they shine).
export type Isle = 'tropic' | 'dry' | 'green' | 'volcanic';
/** What the painter is told: one look everywhere, or 'mixed', each archipelago its own (see World.kind). */
export type IsleChoice = Isle | 'mixed';
export const KINDS: readonly Isle[] = ['dry', 'green', 'volcanic'];
interface Look { sand: Rgb[]; turf: Rgb[]; moss: Rgb[]; rock: Rgb[]; floor: Rgb[]; slope: Rgb[]; flower: Rgb | null; glow: boolean }
const LOOKS: Record<Isle, Look> = {
  tropic: {
    sand: ramp('#c9a083', '#ecceb0', '#fcead0', '#fff6e6', '#fffef9'),
    turf: ramp('#23602c', '#338430', '#52a836', '#82c944', '#bfe764'),
    moss: ramp('#1a502c', '#277030', '#3c9136', '#66b540', '#9fd85a'),
    rock: ramp('#4a4046', '#6f6262', '#978880', '#bcae9c', '#dbcfb9', '#f5ecd8'),
    floor: ramp('#93cfc8', '#b4e2d8', '#d3f1e5', '#e9faf1', '#fbfff9'),
    slope: ramp('#3f93a6', '#5cacb8', '#7fc4c8', '#a6dad6', '#cdeee6'),
    flower: [150, 225, 255], glow: true,
  },
  // The Cyclades: bare grey-brown rock, gold-green scrub, pale coves, thyme in flower
  dry: {
    sand: ramp('#b49a80', '#d6c0a6', '#e9d9c1', '#f4ead8', '#fbf6ec'),
    turf: ramp('#5d5938', '#7a7447', '#988f59', '#b7aa71', '#d4c792'),
    moss: ramp('#59534e', '#766d64', '#948a7d', '#b2a796', '#cfc5b1'),
    rock: ramp('#47424a', '#67615f', '#8a837b', '#ada498', '#cdc4b4', '#ebe4d5'),
    floor: ramp('#8bc5c9', '#abdadb', '#cae9e5', '#e2f5f0', '#f6fdfa'),
    slope: ramp('#2f7f9c', '#4b98b0', '#6fb2c0', '#97cbd0', '#c2e4e4'),
    flower: [190, 140, 205], glow: false,
  },
  // The Ionian side: olive-green slopes, dark woods, white limestone cliffs, the brightest shallows, poppies
  green: {
    sand: ramp('#c4a98d', '#e4cfb4', '#f4e6ce', '#fbf3e4', '#fffcf6'),
    turf: ramp('#2d5127', '#3e692f', '#55833a', '#739d49', '#97b761'),
    moss: ramp('#203e26', '#2e542f', '#406b37', '#598645', '#79a159'),
    rock: ramp('#7a7570', '#9b958c', '#bab3a7', '#d5cfc2', '#eae5da', '#faf7f0'),
    floor: ramp('#97d6cf', '#b9e8de', '#d8f5ea', '#ecfcf4', '#fcfffc'),
    slope: ramp('#3a95ab', '#55aebd', '#79c6cc', '#a1dcd8', '#cbefe8'),
    flower: [222, 66, 54], glow: false,
  },
  // Fire islands: black sand, rust and ash ground, banded red and black cliffs, a dark floor and deep water close in
  volcanic: {
    sand: ramp('#1c1a1f', '#2a272c', '#3a3539', '#4e4747', '#655c59'),
    turf: ramp('#4a2b23', '#663b2d', '#83503b', '#9f694d', '#b98766'),
    moss: ramp('#2a2527', '#3b3436', '#4f4547', '#665a59', '#817270'),
    rock: ramp('#2a1d1e', '#4a2b27', '#6d3c30', '#93563e', '#b67959', '#d4a381'),
    floor: ramp('#5d7a7e', '#718e90', '#86a1a1', '#9bb3b1', '#b0c5c1'),
    slope: ramp('#234a5c', '#305e70', '#417482', '#558a94', '#6ea2a8'),
    flower: null, glow: false,
  },
};
/** Which kind of island the painter draws: each archipelago its own ('mixed'), or one look everywhere, to compare them. */
export const isle: { now: IsleChoice } = { now: 'mixed' };
/** The look of one tile. */
export const lookAt = (world: World, tx: number, ty: number): Isle => isle.now === 'mixed' ? KINDS[world.kind(tx, ty)] : isle.now;
let SAND = LOOKS.tropic.sand, TURF = LOOKS.tropic.turf, MOSS = LOOKS.tropic.moss, ROCK = LOOKS.tropic.rock;
let FLOOR = LOOKS.tropic.floor, SLOPE = LOOKS.tropic.slope, TOPS = [FLOOR, FLOOR, FLOOR, SAND, TURF, MOSS], LOOK = LOOKS.tropic;
function useLook(kind: Isle) {
  LOOK = LOOKS[kind];
  ({ sand: SAND, turf: TURF, moss: MOSS, rock: ROCK, floor: FLOOR, slope: SLOPE } = LOOK);
  TOPS = [FLOOR, FLOOR, FLOOR, SAND, TURF, MOSS];
}

const M = 5, S = CHUNK_ART + M * 2;
const kinds = new Uint8Array(S * S);
const pick = (r: Rgb[], t: number) => r[Math.max(0, Math.min(r.length - 1, Math.round(t)))];

export function paintLand(world: World, cx: number, cy: number): LandArt {
  const gx0 = cx * CHUNK_ART, gy0 = cy * CHUNK_ART, field = fieldTexture(world, cx, cy);

  // Copy the tiles out of the grid, with one spare all round
  const n = CHUNK + 2, tiles = new Uint8Array(n * n);
  let land = false, floor = false;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const g = tiles[j * n + i] = world.ground(cx * CHUNK + i - 1, cy * CHUNK + j - 1);
    if (g >= Ground.Sand) land = true;
    if (g >= Ground.Shelf) floor = true;
  }
  // Each tile's kind of island; a chunk only ever holds one archipelago's, but the edge of the map is shared
  const looks: Isle[] = Array.from({ length: n * n }, (_, k) => lookAt(world, cx * CHUNK + (k % n) - 1, cy * CHUNK + Math.floor(k / n) - 1));
  useLook(looks[n + 1]);
  if (!floor) return { strips: [], deep: null, field, destroy: () => field.destroy(true) };

  // Tile edges are chipped by a pixel or so, so they read as stone and not as graph paper
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const gx = gx0 + i - M, gy = gy0 + j - M;
    const a = fineNoise(gx >> 1, (gy >> 1) + 40), b = fineNoise((gx >> 1) + 90, gy >> 1);
    const x = i - M + (a < 0.3 ? -1 : a > 0.7 ? 1 : 0), y = j - M + (b < 0.3 ? -1 : b > 0.7 ? 1 : 0);
    kinds[j * S + i] = tiles[(Math.floor(y / SIZE) + 1) * n + Math.floor(x / SIZE) + 1];
  }

  const W = CHUNK_ART, rows = W / STRIP, slot = new Int16Array(rows).fill(-1);
  let used = 0;
  if (land) for (let r = 0; r < rows; r++)
    for (let k = 0; k < STRIP && slot[r] < 0; k++)
      for (let i = 0; i < W; i++) if (kinds[(r * STRIP + k + M) * S + i + M] >= Ground.Sand) { slot[r] = used++; break; }

  const sheetH = Math.max(1, used) * STRIP_H;
  const color = new Uint8Array(W * sheetH * 4), surface = new Uint8Array(W * sheetH * 4), deep = new Uint8Array(W * (W + DROP) * 4);
  const put = (o: number, c: Rgb, nx: number, ny: number, glow: number) => {
    color[o] = c[0]; color[o + 1] = c[1]; color[o + 2] = c[2]; color[o + 3] = 255;
    surface[o] = nx * 127 + 128; surface[o + 1] = ny * 127 + 128; surface[o + 2] = Math.round(glow * 255); surface[o + 3] = 255;
  };
  const banks: number[] = [];       // drawn last, over the floor they fall onto
  const sink = (o: number, c: Rgb, a: number) => { deep[o] = c[0] * a; deep[o + 1] = c[1] * a; deep[o + 2] = c[2] * a; deep[o + 3] = 255 * a; };

  for (let i = 0; i < W; i++) {
    const gx = gx0 + i, inX = i % SIZE;
    // Walls are cut stone in running courses; like the tops, they carry on from tile to tile without a joint
    const post = gx >> 3, tone = fineNoise(post * 37, 12);
    const wall = (gy: number, low: boolean) => {
      // Rows of blocks: lit on the top and left, a hard dark joint on the right and underneath
      const row = Math.floor(gy / 6), y = ((gy % 6) + 6) % 6, x = i % 8, brick = fineNoise(post * 11, row * 5);
      if (y === 5 || x === 7) return 0;
      return 2 + (brick > 0.62 ? 1 : 0) + (y === 0 || x === 0 ? 1 : 0) - (low ? 1 : 0) + (tone > 0.6 ? 0.4 : 0);
    };

    for (let j = 0; j < W; j++) {
      const at = (j + M) * S + i + M, kind = kinds[at], gy = gy0 + j, inY = j % SIZE;
      if (kind === Ground.Deep) continue;
      const mine = looks[(Math.floor(j / SIZE) + 1) * n + Math.floor(i / SIZE) + 1];
      if (LOOKS[mine] !== LOOK) useLook(mine);
      const h = HEIGHT[kind], south = kinds[at + S], front = HEIGHT[south];

      // The top of the tile, in hard steps: patches of shade, small drawn marks, and worn seams
      const patch = softNoise(gx, gy);
      let t = 2 + (patch > 0.6 ? 1 : 0) - (patch < 0.36 ? 1 : 0);
      const turf = kind >= Ground.Grass, cw = turf ? 5 : 7, ch = turf ? 4 : 5;
      const ccx = Math.floor(gx / cw), ccy = Math.floor((gy + (ccx & 1) * 2) / ch), lx = gx - ccx * cw, ly = gy + (ccx & 1) * 2 - ccy * ch;
      const mark = fineNoise(ccx * 17 + 5, ccy * 31 + 9);
      if (turf && mark > 0.6) {                                  // a tuft of grass
        if (ly === 0 && (lx === 0 || lx === 3) || ly === 1 && (lx === 1 || lx === 2)) t += 1;
        else if (ly === 2 && (lx === 1 || lx === 2) || ly === 1 && (lx === 0 || lx === 3)) t -= 1;
      } else if (!turf && mark > 0.66) {                         // a ripple in the sand
        if (ly === 1 && lx > 0 && lx < 5) t += 1; else if (ly === 2 && lx > 0 && lx < 6) t -= 1;
      }
      // Connected tiles, like OptiFine's glass: a tile joins every neighbour of its own kind, so a run of them
      // is one surface. The frame is drawn only where the kind changes: lit along the top and left of a region,
      // shaded along the bottom and right, and closed at inside corners, where the two neighbours match but the
      // diagonal one between them does not.
      const ti = Math.floor(i / SIZE) + 1, tj = Math.floor(j / SIZE) + 1, own = tiles[tj * n + ti];
      if (kind === own) {
        const same = (dx: number, dy: number) => tiles[(tj + dy) * n + ti + dx] === own;
        const l = inX === 0, r = inX === SIZE - 1, u = inY === 0, d = inY === SIZE - 1;
        if ((u && !same(0, -1)) || (l && !same(-1, 0)) || (u && l && !same(-1, -1)) || (u && r && same(0, -1) && same(1, 0) && !same(1, -1))) t += turf ? 0 : 1;
        else if ((d && !same(0, 1)) || (r && !same(1, 0)) || (d && r && !same(1, 1)) || (d && l && same(0, 1) && same(-1, 0) && !same(-1, 1))) t -= 1;
      }

      if (kind <= Ground.Shallow) {
        const shadow = kinds[at - S * 3] > kind ? 2 : 0;
        sink((j * W + i) * 4, pick(FLOOR, t - shadow), 0.7);
      } else {
        const y = slot[Math.floor(j / STRIP)] * STRIP_H + j % STRIP + TALL - h;
        const edge = front < h, rim = HEIGHT[kinds[at - S]] < h || HEIGHT[kinds[at - 1]] < h || HEIGHT[kinds[at + 1]] < h;
        if (kind === Ground.Sand) {
          // The beach lies flat and gets darker where the water has just been
          const grain = fineNoise(gx * 5 + 3, gy * 7 + 1), wet = (n: number) => !HEIGHT[kinds[at + n]] || !HEIGHT[kinds[at - n]] || !HEIGHT[kinds[at + n * S]] || !HEIGHT[kinds[at - n * S]];
          if (wet(2) || wet(3) && grain > 0.35 || wet(4) && grain > 0.7) t = 1;
        } else if (edge) t = 4; else if (rim) t = 3;
        if (HEIGHT[kinds[at - S]] > h || HEIGHT[kinds[at - S * 3]] > h) t = Math.min(t, 1) - 1;   // shade at the foot of a wall
        const flower = LOOK.flower !== null && kind !== Ground.Sand && mark > 0.975 && lx === 2 && ly === 1;
        // Sand carries a glow of exactly 1/255: too faint to see, but it tells the water shader this is beach it may flood
        put((y * W + i) * 4, flower ? LOOK.flower! : pick(TOPS[kind], t), 0, 0, flower && LOOK.glow ? 1 : kind === Ground.Sand ? 1 / 255 : 0);

        // The wall below it
        for (let k = 1; k <= h - front; k++) {
          const o = ((y + k) * W + i) * 4, drip = kind > Ground.Sand && k <= 2 + Math.floor(fineNoise(gx * 3, 5) * 4);
          if (drip) put(o, pick(TOPS[kind], k === 1 ? 2 : 1), 0, 0.7, 0);
          else if (kind === Ground.Sand) put(o, pick(SAND, k === 1 ? 1 : 0), 0, 0.8, 1 / 255);
          else put(o, pick(ROCK, wall(gy - h + k, k > 8)), 0, 0.7, 0);
        }
        // The sea floor carries on underneath
        if (!front) sink((j * W + i) * 4, pick(FLOOR, t - 1), 0.7);
      }

      // Where the floor ends, sand spills over the edge: a short bank down to the shelf, or a long fall into the blue
      if (south < kind && south <= Ground.Shelf) for (let k = 0, fall = south === Ground.Shelf ? 15 : DROP; k < fall; k++) {
        const fade = Math.pow(1 - k / fall, 1.3), streak = fineNoise(gx * 2 + 9, (gy + k) >> 3), run = softNoise(gx * 3, (gy + k) >> 1);
        const o = ((j + 1 + k) * W + i) * 4, a = fade * 0.8, c = k < 2 ? FLOOR[4] : pick(SLOPE, 3.4 - k / fall * 3.6 + (streak - 0.5) * 1.6 + (run - 0.5) * 2);
        banks.push(o, c[0] * a, c[1] * a, c[2] * a, 255 * a);
      }
    }
  }

  for (let i = 0; i < banks.length; i += 5) {
    const o = banks[i], under = 1 - banks[i + 4] / 255;
    for (let k = 0; k < 4; k++) deep[o + k] = banks[i + 1 + k] + deep[o + k] * under;
  }

  const deepSource = source(deep, W, W + DROP), strips: Strip[] = [];
  const colorSource = used ? source(color, W, sheetH) : null, surfaceSource = used ? source(surface, W, sheetH) : null;
  for (let r = 0; r < rows; r++) if (slot[r] >= 0) {
    const frame = new Rectangle(0, slot[r] * STRIP_H, W, STRIP_H);
    strips.push({ row: r, color: new Texture({ source: colorSource!, frame }), surface: new Texture({ source: surfaceSource!, frame }) });
  }
  return {
    strips, field, deep: new Texture({ source: deepSource }),
    destroy() {
      for (const s of strips) { s.color.destroy(); s.surface.destroy(); }
      colorSource?.destroy(); surfaceSource?.destroy(); deepSource.destroy(); field.destroy(true);
    },
  };
}

/** What the water shader needs, one pixel per sim pixel. Red: distance to shore. Green: how near the surface the sea floor is, as the tiles draw it.
 *  Blue: 1 on land and rocks, and up to 0.4 right beside a rock. Alpha: the sea floor's real, smooth height, which the waves feel. */
function fieldTexture(world: World, cx: number, cy: number): Texture {
  const far = 4, wide = CHUNK + far * 2, size = wide * TILE, side = CHUNK * TILE;
  const d = new Float32Array(size * size), out = new Uint8Array(side * side * 4), kind = new Uint8Array(wide * wide);
  for (let j = 0; j < wide; j++) for (let i = 0; i < wide; i++) kind[j * wide + i] = world.ground(cx * CHUNK + i - far, cy * CHUNK + j - far);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++)
    d[j * size + i] = kind[(j >> 3) * wide + (i >> 3)] >= Ground.Sand ? 0 : 1e6;
  squaredDistance(d, size);
  // Open water shelves smoothly from deep blue up to the edge of the lagoon
  const shelf = Array.from({ length: (CHUNK + 2) ** 2 }, (_, k) => {
    const e = world.elevation(cx * CHUNK + k % (CHUNK + 2) - 1, cy * CHUNK + Math.floor(k / (CHUNK + 2)) - 1);
    return Math.max(0, Math.min(1, (e - 0.25) / (SHELF - 0.25)));
  });
  // The floor itself rises smoothly, whatever tile it is drawn as: elevation 0.25 to 0.70, read back by the shader
  const bed = Array.from({ length: (CHUNK + 2) ** 2 }, (_, k) => {
    const e = world.elevation(cx * CHUNK + k % (CHUNK + 2) - 1, cy * CHUNK + Math.floor(k / (CHUNK + 2)) - 1);
    return Math.max(0, Math.min(1, (e - 0.25) / 0.45));
  });
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const y = j + far * TILE, x = i + far * TILE, o = (j * side + i) * 4, k = kind[(y >> 3) * wide + (x >> 3)];
    out[o] = Math.min(255, Math.sqrt(d[y * size + x]) / (far * TILE) * 255);
    const u = (i + 0.5) / TILE + 0.5, v2 = (j + 0.5) / TILE + 0.5, a = Math.floor(u), b = Math.floor(v2), f = u - a, g = v2 - b, at = b * (CHUNK + 2) + a;
    const depth = (shelf[at] * (1 - f) + shelf[at + 1] * f) * (1 - g) + (shelf[at + CHUNK + 2] * (1 - f) + shelf[at + CHUNK + 3] * f) * g;
    out[o + 1] = k >= Ground.Shallow ? 255 : k === Ground.Shelf ? 150 : depth * 92;
    out[o + 2] = k >= Ground.Sand ? 255 : 0;
    out[o + 3] = Math.round(((bed[at] * (1 - f) + bed[at + 1] * f) * (1 - g) + (bed[at + CHUNK + 2] * (1 - f) + bed[at + CHUNK + 3] * f) * g) * 255);
  }
  for (let j = 0; j < wide; j++) for (let i = 0; i < wide; i++) {
    const rock = kind[j * wide + i] <= Ground.Shallow ? rockNumber(world.object(cx * CHUNK + i - far, cy * CHUNK + j - far)) : -1;
    if (rock < 0) continue;
    const [rx, ry] = ROCKS[rock], mx = (i - far + 0.5) * TILE, my = (j - far + FOOT) * TILE;
    for (let y = Math.max(0, Math.floor(my - 14)); y < Math.min(side, my + 14); y++) for (let x = Math.max(0, Math.floor(mx - 16)); x < Math.min(side, mx + 16); x++) {
      const gap = (Math.hypot((x + 0.5 - mx) / rx, (y + 0.5 - my) / ry) - 1) * (rx + ry) / 2, o = (y * side + x) * 4 + 2;
      out[o] = Math.max(out[o], gap < 0 ? 255 : 102 * Math.exp(-gap / 3));
    }
  }
  return new Texture({ source: source(out, side, side) });
}

// Exact distance transform (Felzenszwalb and Huttenlocher): lower envelope of
// parabolas along every row, then every column.
function squaredDistance(g: Float32Array, n: number) {
  const f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const line = (start: number, stride: number) => {
    for (let q = 0; q < n; q++) f[q] = g[start + q * stride];
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s: number;
      while ((s = (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k])) <= z[k]) k--;
      v[++k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; g[start + q * stride] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  for (let i = 0; i < n; i++) line(i, n);
  for (let j = 0; j < n; j++) line(j * n, 1);
}

// The colours here are already multiplied by their opacity, so Pixi must not do it again
const source = (resource: Uint8Array, width: number, height: number) =>
  new BufferImageSource({ resource, width, height, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'nearest' });
