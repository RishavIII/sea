// Turns the object grid into sprites and lights, and adds the life underwater.

import { Ground, OBJECTS, rockNumber } from '../sim/tiles';
import { CHUNK, FOOT, TILE, World } from '../sim/world';
import { ART, HEIGHT, lookAt, type Isle } from './land';

type Rgb = readonly [number, number, number];
/** A light. `reveal`, for a flame, is how far around it you can still see in a storm's black night. */
export interface Light { x: number; y: number; z: number; radius: number; color: Rgb; flicker: number; reveal?: number; tint?: Rgb; strength?: number }
export interface Thing { name: string; x: number; y: number; h: number; frames: number; phase: number; wet: boolean }
export interface Swimmer { kind: 'fish0' | 'fish1' | 'fish2' | 'ray' | 'shark'; x: number; y: number; phase: number; reach: number; speed: number }
export interface Decor { things: Thing[]; lights: Light[]; swimmers: Swimmer[] }

const FIRE = [1, 0.52, 0.18] as const;
const SIZE = { fish0: 8, fish1: 8, fish2: 8, ray: 24, shark: 32 };
export const FRAMES: Record<string, number> = { palm: 7, bush: 3, olive: 3, cypress: 5, scrub: 3, ash: 3 };   // drawings of each plant swaying, made in tools/nature.mjs

/** What grows where the world put a palm or a bush, on each kind of island ('' for nothing). */
function plant(name: string, r: number, look: Isle): string {
  const [kind, v] = name.split('_'), n = +v;
  switch (look) {
    case 'dry':                         // olives here and there, a few cypresses, scrub everywhere else
      if (kind === 'palm') return r < 0.45 ? '' : n % 3 === 0 ? `cypress_${n % 2}` : `olive_${n % 3}`;
      if (kind === 'bush') return r < 0.3 ? '' : `scrub_${n % 3}`;
      break;
    case 'green':                       // olive groves and dark cypresses; the lush bushes stay
      if (kind === 'palm') return n % 2 ? `cypress_${n % 3}` : `olive_${n % 3}`;
      break;
    case 'volcanic':                    // bare
      if (kind === 'palm' || kind === 'bush') return '';                   // bare rock and ash
      if (kind === 'shell') return '';        // nothing washes up pretty on black sand
      break;
  }
  return name;
}

/** Where a swimmer is at a point on its lazy figure of eight, in art pixels. */
export const route = (s: { x: number; y: number; reach: number }, t: number): [number, number] =>
  [s.x + Math.sin(t) * s.reach, s.y + Math.sin(t * 2) * s.reach * 0.4];

/** True if the whole route stays in open water, with `size` art pixels to spare. */
export function clearRoute(world: World, s: { x: number; y: number; reach: number }, size: number): boolean {
  const tile = TILE * ART;
  for (let k = 0; k < 32; k++) {
    const [x, y] = route(s, k / 32 * Math.PI * 2);
    // Further to the south, because tall land there would cover it
    for (let ty = Math.floor((y - size) / tile); ty <= Math.floor((y + size + 34) / tile); ty++)
      for (let tx = Math.floor((x - size) / tile); tx <= Math.floor((x + size) / tile); tx++) {
        const ground = world.ground(tx, ty);
        if (ground >= Ground.Grass || (ground === Ground.Sand && ty * tile < y + size + 4)) return false;
        if (ground <= Ground.Shallow && rockNumber(world.object(tx, ty)) >= 0 && ty * tile < y + size + 4) return false;
      }
  }
  return true;
}

export function decorate(world: World, cx: number, cy: number): Decor {
  const out: Decor = { things: [], lights: [], swimmers: [] }, size = TILE * ART;
  for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) {
    const tx = cx * CHUNK + i, ty = cy * CHUNK + j, r = (salt: number) => world.hash(tx, ty, salt);
    const ground = world.ground(tx, ty), h = HEIGHT[ground], wet = h === 0, phase = r(24) * 6.28;
    const x = (tx + 0.5) * size;

    const name = plant(OBJECTS[world.object(tx, ty)], r(41), lookAt(world, tx, ty));
    if (name) {
      // Each object stands in the middle of its own tile
      const y = (ty + FOOT) * size, kind = name.split('_')[0];
      out.things.push({ name, x, y, h, frames: FRAMES[kind] ?? 0, phase, wet });
      if (kind === 'fire') out.lights.push({ x, y, z: h + 12, radius: 150, color: FIRE, flicker: 0.12, reveal: 60 });
    }

    // Sea life likes the bright lagoons, where you can see it against the sand
    const y = (ty + 0.5) * size, life = r(31), add = (kind: Swimmer['kind'], dx: number, dy: number, reach: number, late = 0) => {
      const s: Swimmer = { kind, x: x + dx, y: y + dy, phase: phase + late, reach, speed: 0.75 + r(34) * 0.5 };
      // Try smaller and smaller loops, and give up if there is no room at all
      for (; s.reach > 14; s.reach *= 0.75) if (clearRoute(world, s, SIZE[kind])) { out.swimmers.push(s); return; }
    };
    if (ground === Ground.Shallow) {
      // Shoals of salema or seabream; the wrasse goes about alone or in twos
      if (life < 0.008) { const kind = r(32) < 0.55 ? 'fish0' : 'fish1'; for (let n = 0; n < 7; n++) add(kind, (n * 29 % 50) - 25, (n * 37 % 40) - 20, 46, n * 0.16); }
      else if (life < 0.011) for (let n = 0; n < 1 + (r(36) > 0.5 ? 1 : 0); n++) add('fish2', n * 14 - 7, n * 9, 38, n * 0.9);
      else if (life > 0.9955) add('ray', 0, 0, 60 + r(33) * 50);
    }
    if (wet && world.elevation(tx, ty) > 0.47 && r(35) > 0.9975) add('shark', 0, 0, 90 + r(33) * 70);
  }
  return out;
}
