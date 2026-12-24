import { MEAN_LEVEL, Sea, SURGE, TIDE, TIDE_PERIOD } from '../src/sim/sea';
import { FRAMES } from '../src/view/decor';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { Sim } from '../src/sim/sim';
import { Beast, SEGMENTS, spike, SPIKES } from '../src/sim/beast';
import { Ground, objectId, OBJECTS } from '../src/sim/tiles';
import { CHUNK, TILE, World } from '../src/sim/world';
import { decorate, route } from '../src/view/decor';
import { ART } from '../src/view/land';

const tune = { speed: 72, glide: 4 };
const wander = (i: number) => { const a = Math.sin(i / 97) * 4 + i / 600; return { x: Math.cos(a), y: Math.sin(a) }; };

// A window of the world, read every `step` tiles
const window = (w: World, x0: number, y0: number, size: number, step: number) => {
  const tiles: { x: number; y: number; g: Ground }[] = [];
  for (let y = 0; y < size; y += step) for (let x = 0; x < size; x += step) tiles.push({ x: x0 + x, y: y0 + y, g: w.ground(x0 + x, y0 + y) });
  return tiles;
};

test('the world is open sea, with islands only in archipelagos, here and a million blocks out', () => {
  for (const seed of [1219, 7, 999999]) for (const far of [0, -1_000_000, 1_000_000]) {
    const w = new World(seed), tiles = window(w, far - 900, far - 900, 1800, 3);
    const land = tiles.filter(t => t.g >= Ground.Sand), deep = tiles.filter(t => t.g === Ground.Deep);
    expect(land.length / tiles.length).toBeGreaterThan(0.003);
    expect(land.length / tiles.length).toBeLessThan(0.05);
    expect(deep.length / tiles.length).toBeGreaterThan(0.85);
    for (const t of land) expect(w.archipelago(t.x, t.y)).toBeGreaterThan(0);
  }
});

test('islands come in clusters, not scattered evenly', () => {
  for (const seed of [1219, 7, 999999]) {
    // Land counted in 60 × 60 tile blocks. Spread evenly, the counts would barely vary from block to block
    // (variance about equal to the mean); clustered, most blocks hold none and a few hold a great deal.
    const w = new World(seed), B = 60, per = 20, counts: number[] = [];
    for (let by = 0; by < per; by++) for (let bx = 0; bx < per; bx++) {
      let n = 0;
      for (let y = 0; y < B; y += 2) for (let x = 0; x < B; x += 2) if (w.ground(bx * B + x - 600, by * B + y - 600) >= Ground.Sand) n++;
      counts.push(n);
    }
    const mean = counts.reduce((a, b) => a + b) / counts.length, variance = counts.reduce((a, b) => a + (b - mean) ** 2, 0) / counts.length;
    expect(counts.filter(n => n > 0).length / counts.length).toBeLessThan(0.35);
    expect(variance / mean).toBeGreaterThan(20);
  }
});

test('the trade wind shapes the coasts: beaches in the lee, cliffs and rocks to windward', () => {
  for (const seed of [1219, 77, 4242]) {
    const w = new World(seed), sand = [0, 0], land = [0, 0], rocks = [0, 0], water = [0, 0];
    for (let y = -150; y < 150; y++) for (let x = -150; x < 150; x++) {
      const g = w.ground(x, y);
      // Coast: land next to water, or water next to land
      let edge = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if ((w.ground(x + dx, y + dy) >= Ground.Sand) !== (g >= Ground.Sand)) edge = true;
      if (!edge) continue;
      const e = w.exposure(x, y), side = e < 0.25 ? 0 : e > 0.75 ? 1 : -1;
      if (side < 0) continue;
      if (g >= Ground.Sand) { land[side]++; if (g === Ground.Sand) sand[side]++; }
      else { water[side]++; if (w.object(x, y) && OBJECTS[w.object(x, y)].startsWith('rock')) rocks[side]++; }
    }
    const lee = sand[0] / land[0], weather = sand[1] / land[1];
    console.log(`seed ${seed}: sand on sheltered coasts ${(lee * 100).toFixed(0)}%, on exposed ${(weather * 100).toFixed(0)}%; rocks per coastal water tile ${(rocks[0] / water[0]).toFixed(3)} vs ${(rocks[1] / water[1]).toFixed(3)}`);
    expect(lee).toBeGreaterThan(weather + 0.25);
    expect(rocks[1] / water[1]).toBeGreaterThan(3 * rocks[0] / water[0]);
  }
});

test('the tide covers and uncovers beaches and sandbars, never grass or hills', () => {
  const s = new Sim(77), w = s.world, low = MEAN_LEVEL - TIDE, high = MEAN_LEVEL + TIDE + SURGE;
  // The sea's level keeps within its range, and comes round again every tide
  for (let t = 0; t < 2000; t += 7) {
    const l = s.sea.level(t);
    expect(l).toBeGreaterThanOrEqual(low - 1e-9); expect(l).toBeLessThanOrEqual(high + 1e-9);
  }
  s.sea.scale = 0;
  expect(s.sea.level(123 + TIDE_PERIOD)).toBeCloseTo(s.sea.level(123), 9);
  let sand = 0, dryLow = 0, dryHigh = 0, green = 0;
  for (let y = -150; y < 150; y++) for (let x = -150; x < 150; x++) {
    const g = w.ground(x, y), px = (x + 0.5) * TILE, py = (y + 0.5) * TILE;
    if (g === Ground.Sand) { sand++; if (w.isLand(px, py, low)) dryLow++; if (w.isLand(px, py, high)) dryHigh++; }
    if (g >= Ground.Grass) { green++; expect(w.isLand(px, py, high)).toBe(true); }
  }
  console.log(`sand dry at low tide ${(dryLow / sand * 100).toFixed(0)}%, at high tide in a storm ${(dryHigh / sand * 100).toFixed(0)}%`);
  expect(dryLow / sand).toBeGreaterThan(dryHigh / sand + 0.1);
  expect(green).toBeGreaterThan(0);
});

test('you always set out among islands', () => {
  for (let seed = 0; seed < 30; seed++) {
    const s = new Sim(seed), tx = Math.floor(s.boat.x / TILE), ty = Math.floor(s.boat.y / TILE);
    let near = false;
    for (let y = -60; y <= 60 && !near; y += 2) for (let x = -60; x <= 60 && !near; x += 2) if (s.world.isLand((tx + x) * TILE, (ty + y) * TILE)) near = true;
    expect(near).toBe(true);
  }
});

test('same seed and steering give the same game', () => {
  const a = new Sim(42), b = new Sim(42);
  for (let i = 0; i < 20000; i++) { a.step(wander(i), tune); b.step(wander(i), tune); }
  expect(a.boat).toEqual(b.boat);
  expect(a.beast).toEqual(b.beast);
  expect(a.sunk).toBe(b.sunk);
  expect(a.sailed).toBe(b.sailed);
});

test('touching land or a rock sinks the ship at once, and you start again', () => {
  let lost = 0;
  for (let seed = 0; seed < 30; seed++) {
    const s = new Sim(seed), start = { x: s.boat.x, y: s.boat.y };
    for (let i = 0; i < 6000; i++) {
      const before = s.sunk;
      s.step(wander(i), { speed: 160, glide: 10 });
      let touching = false;
      for (const along of [12, 0, -9]) if (s.world.isSolid(s.boat.x + Math.cos(s.boat.a) * along, s.boat.y + Math.sin(s.boat.a) * along, s.sea.level(s.time))) touching = true;
      if (touching && !s.sunk) throw new Error(`still afloat: seed ${seed} step ${i}`);
      if (s.sunk && !before) lost++;
      if (!s.sunk && before) expect(s.boat).toMatchObject({ ...start, vx: 0, vy: 0 });
    }
  }
  console.log('ships lost on land and rocks:', lost);
  expect(lost).toBeGreaterThan(30);
});

test('the spikes sink the ship, and only when one is really in the hull', () => {
  let lost = 0;
  for (let seed = 0; seed < 40; seed++) {
    const s = new Sim(seed);
    s.world.isSolid = () => false;                                  // so nothing else can sink it
    for (let i = 0; i < 9000; i++) {
      const before = s.sunk;
      s.step({ x: 0, y: 0 }, tune);
      const nearest = s.beast ? Math.min(...Array.from({ length: SPIKES }, (_, k) => { const p = spike(s.beast!, k, s.time, 1); return Math.hypot(p.x - s.boat.x, p.y - s.boat.y); })) : Infinity;
      if (nearest < 3.5) expect(s.sunk).toBeGreaterThan(0);          // inside the small ship's hull: half a beam is 4
      if (s.sunk && !before) { lost++; expect(nearest).toBeLessThan(13); }   // and never from further than half her length
    }
  }
  console.log('ships lost to the spikes:', lost);
  expect(lost).toBeGreaterThan(10);
});

test('you never sink just by waiting where you start, before the creature comes', () => {
  for (let seed = 0; seed < 200; seed++) {
    const s = new Sim(seed);
    for (let i = 0; i < 400; i++) s.step({ x: 0, y: 0 }, tune);
    expect(s.sunk).toBe(0);
  }
});

test('sailing feels the same a million blocks out', () => {
  const near = new Sim(1219), far = new Sim(1219);
  far.boat.x += 1_000_000 * TILE;
  const x0 = near.boat.x, x1 = far.boat.x;
  near.world.isSolid = far.world.isSolid = () => false;
  for (let i = 0; i < 600; i++) { near.step(wander(i), tune); far.step(wander(i), tune); }
  expect(far.boat.x - x1).toBeCloseTo(near.boat.x - x0, 5);
});

test('tiles can be changed, and the change lasts', () => {
  const w = new World(5), tx = -17, ty = 31, tree = objectId('palm_0'), before = w.version(-2, 1);
  w.setGround(tx, ty, Ground.Hill); w.setObject(tx, ty, tree);
  expect(w.isLand((tx + 0.5) * TILE, (ty + 0.5) * TILE)).toBe(true);
  expect(w.version(-2, 1)).toBeGreaterThan(before);
  expect(w.version(-2, 2)).toBeGreaterThan(0);                    // the next chunk down touches this tile
  for (let i = 0; i < 3000; i++) w.ground(i * 16, 5000);          // wander far enough to forget untouched chunks
  expect(w.ground(tx, ty)).toBe(Ground.Hill);
  expect(OBJECTS[w.object(tx, ty)]).toBe('palm_0');
});

test('every object has a picture', () => {
  const sheet = JSON.parse(readFileSync(new URL('../src/art/sheet.json', import.meta.url), 'utf8'));
  // Swaying plants have one drawing for each step of the sway
  const pictures = (name: string) => name === 'fire' ? ['fire_0'] : FRAMES[name.split('_')[0]] ? Array.from({ length: FRAMES[name.split('_')[0]] }, (_, f) => `${name}_${f}`) : [name];
  const missing = OBJECTS.filter(name => name).flatMap(pictures).filter(p => !(p in sheet));
  expect(missing).toEqual([]);
});

test('the creature comes often, and no part of it is ever under land', () => {
  let visits = 0, close = 0, longest = 0, still = 0;
  for (let seed = 0; seed < 40; seed++) {
    const s = new Sim(seed);
    s.world.isSolid = () => false;                                  // this ship steers blind, so let it pass over land
    let here = false, near = false, last = 0;
    for (let i = 0; i < 9000; i++) {
      const lost = s.sunk > 0;
      s.step(wander(i), tune);
      if (s.beast && !here) { visits++; near = false; }
      if (!s.beast && here && !lost) expect(last).toBeGreaterThan(400);          // it only ever goes when it is far out of sight
      here = !!s.beast;
      if (!s.beast) continue;
      last = Math.hypot(s.beast.x[0] - s.boat.x, s.beast.y[0] - s.boat.y);
      still = Math.hypot(s.beast.x[0] - s.beast.prevX[0], s.beast.y[0] - s.beast.prevY[0]) < 0.05 ? still + 1 : 0;
      longest = Math.max(longest, still);
      if (!near && Math.hypot(s.beast.x[0] - s.boat.x, s.beast.y[0] - s.boat.y) < 110) { near = true; close++; }
      for (let k = 0; k < SEGMENTS; k++) for (const [dx, dy] of [[0, 0], [-10, 0], [10, 0], [0, -10], [0, 10]])
        if (s.world.isLand(s.beast.x[k] + dx, s.beast.y[k] + dy)) throw new Error(`seed ${seed} step ${i} segment ${k}`);
    }
  }
  console.log(`creature visits: ${visits}, came into view: ${close}, longest it was ever stuck: ${(longest / 60).toFixed(1)}s`);
  expect(longest).toBeLessThan(60);
  expect(visits).toBeGreaterThan(40);
  expect(close).toBeGreaterThan(visits / 3);
});

test('fish, rays and sharks never swim under land', () => {
  const seen: Record<string, number> = {};
  for (const seed of [1219, 5, 77]) {
    const w = new World(seed);
    for (let cy = -10; cy < 10; cy++) for (let cx = -10; cx < 10; cx++) for (const s of decorate(w, cx, cy).swimmers) {
      seen[s.kind] = (seen[s.kind] ?? 0) + 1;
      for (let k = 0; k < 200; k++) {
        const [x, y] = route(s, k / 200 * Math.PI * 2);
        for (const d of [-6, 0, 6]) if (w.isLand((x + d) / ART, (y + d) / ART)) throw new Error(`${s.kind} in seed ${seed}`);
      }
    }
  }
  console.log('sea life:', JSON.stringify(seen), 'in', 1200 * CHUNK * CHUNK, 'tiles');
  expect(Object.keys(seen).sort()).toEqual(['fish0', 'fish1', 'fish2', 'ray', 'shark']);
});

test('wind and swell depend only on the seed and the clock', () => {
  const a = new Sea(42), b = new Sea(42), c = new Sea(43);
  for (const t of [0, 13.5, 600, 86400]) {
    expect(a.wind(t)).toEqual(b.wind(t));
    expect(a.at(123.4, -56.7, t)).toEqual(b.at(123.4, -56.7, t));
    expect(a.gust(10, 20, t)).toBe(b.gust(10, 20, t));
  }
  expect(a.wind(100)).not.toEqual(c.wind(100));
  // Asked out of order, it still agrees: nothing is carried from one call to the next
  const late = a.at(5, 5, 300), early = a.at(5, 5, 10);
  expect(new Sea(42).at(5, 5, 10)).toEqual(early);
  expect(new Sea(42).at(5, 5, 300)).toEqual(late);
});

test('the swell is gentle in light air, bigger in a gale, and never folds over', () => {
  const height = (scale: number) => {
    const sea = new Sea(1219); sea.scale = scale;
    let biggest = 0, steepest = 0;
    for (let t = 0; t < 600; t += 11) for (let x = 0; x < 400; x += 17) {
      const [h, gx, gy] = sea.at(x * 2.3, x * 1.1, t);
      biggest = Math.max(biggest, Math.abs(h)); steepest = Math.max(steepest, Math.hypot(gx, gy));
    }
    return { biggest, steepest };
  };
  const calm = height(0.2), normal = height(1), gale = height(2);
  expect(calm.biggest).toBeLessThan(normal.biggest);
  expect(normal.biggest).toBeLessThan(gale.biggest);
  expect(gale.steepest).toBeLessThan(0.9);
  // The slope reported matches the height, checked by a small step
  const sea = new Sea(7), [, gx, gy] = sea.at(30, 40, 50), e = 0.001;
  expect((sea.at(30 + e, 40, 50)[0] - sea.at(30 - e, 40, 50)[0]) / (2 * e)).toBeCloseTo(gx, 4);
  expect((sea.at(30, 40 + e, 50)[0] - sea.at(30, 40 - e, 50)[0]) / (2 * e)).toBeCloseTo(gy, 4);
});

test('the ship rolls and pitches on the swell, within bounds, and settles in still air', () => {
  for (const wind of [0, 1, 2]) {
    const s = new Sim(77);
    let roll = 0, pitch = 0;
    for (let i = 0; i < 60 * 90; i++) {
      s.step({ x: 0, y: 0 }, { speed: 72, glide: 4, wind });
      roll = Math.max(roll, Math.abs(s.ride.roll)); pitch = Math.max(pitch, Math.abs(s.ride.pitch));
    }
    expect(roll).toBeLessThan(0.4); expect(pitch).toBeLessThan(0.3);
    if (wind === 0) expect(roll).toBeLessThan(0.01);
    if (wind === 2) expect(roll).toBeGreaterThan(0.05);
  }
});

test('the anchor holds over the shallows and the shelf, not in the deep, and drags in a gale under sail', () => {
  /** A ship anchored in the middle of a patch of this kind of water, left for 20 seconds: how many tiles does she drift? */
  const drift = (kind: Ground, wind: number, sail: boolean) => {
    const s = new Sim(77);
    s.world.isSolid = () => false; (s as unknown as { nextBeast: number }).nextBeast = 1e9;
    let found = false;
    for (let r = 5; r < 400 && !found; r++) for (let k = 0; k < 64 && !found; k++) {
      const tx = Math.round(Math.cos(k / 64 * 6.283) * r), ty = Math.round(Math.sin(k / 64 * 6.283) * r);
      let ok = true;
      for (let j = -2; j <= 2 && ok; j++) for (let i = -2; i <= 2; i++) if (s.world.ground(tx + i, ty + j) !== kind) { ok = false; break; }
      if (ok) { s.boat.x = (tx + 0.5) * TILE; s.boat.y = (ty + 0.5) * TILE; found = true; }
    }
    expect(found).toBe(true);
    s.sailSet = sail; s.boat.sail = sail ? 1 : 0;
    const x0 = s.boat.x, y0 = s.boat.y;
    s.toggleAnchor();
    for (let i = 0; i < 60 * 20; i++) s.step({ x: 0, y: 0 }, { speed: 72, glide: 4, wind });
    return Math.hypot(s.boat.x - x0, s.boat.y - y0) / TILE;
  };
  expect(drift(Ground.Shallow, 1, true)).toBeLessThan(4);
  expect(drift(Ground.Shelf, 1, true)).toBeLessThan(4);
  expect(drift(Ground.Deep, 1, true)).toBeGreaterThan(15);         // it never finds the bottom
  expect(drift(Ground.Shelf, 3, true)).toBeGreaterThan(10);        // dragging
  expect(drift(Ground.Shelf, 3, false)).toBeLessThan(4);           // sail brailed up: it holds
});

test('the day comes round, and storms come and go and drive the weather together', async () => {
  const { daylight, Storms, stormSliders, DAY_LENGTH } = await import('../src/weather');
  const light = Array.from({ length: 400 }, (_, i) => daylight(i * DAY_LENGTH / 400));
  expect(Math.max(...light)).toBe(1); expect(Math.min(...light)).toBe(0);
  expect(daylight(0)).toBeCloseTo(daylight(DAY_LENGTH * 3), 9);                         // the same every day
  let seed = 3; const s = new Storms(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
  let storms = 0, was = 0;
  for (let t = 0; t < 3 * 3600; t += 5) { const v = s.at(t); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); if (v > 0.05 && was <= 0.05) storms++; was = v; }
  expect(storms).toBeGreaterThan(6); expect(storms).toBeLessThan(30);                   // a few an hour, never constant
  expect(stormSliders(0)).toEqual({ wind: 100, gloom: 0, rain: 0, thunder: 0 });      // fair weather: everything calm
  const worst = stormSliders(1);
  expect(worst.wind).toBe(300); expect(worst.rain).toBe(100); expect(worst.thunder).toBe(100);
});

test('every archipelago is one of the three kinds, about 60 / 30 / 10, and you set out among dry islands', () => {
  const w = new World(11), seen = [0, 0, 0];
  for (let j = -40; j <= 40; j++) for (let i = -40; i <= 40; i++) { const tx = i * 120, ty = j * 120; if (w.archipelago(tx, ty) > 0.5) seen[w.kind(tx, ty)]++; }
  const all = seen[0] + seen[1] + seen[2];
  expect(seen[0] / all).toBeGreaterThan(0.45); expect(seen[1] / all).toBeGreaterThan(0.18); expect(seen[2] / all).toBeGreaterThan(0.03);
  expect(seen[2] / all).toBeLessThan(0.2);
  expect(w.kind(20, 0)).toBe(0);
});

test('in open water the creature runs a fleeing ship down, and at night it is quicker and never misses', () => {
  const base = new Sim(77);
  let ox = 0, oy = 0;
  outer: for (let r = 10; r < 900; r += 3) for (let k = 0; k < 64; k++) {
    const tx = Math.round(Math.cos(k / 64 * 6.283) * r), ty = Math.round(Math.sin(k / 64 * 6.283) * r);
    let all = true;
    for (let j = -70; j <= 70 && all; j += 2) for (let i = -70; i <= 70; i += 2) if (base.world.ground(tx + i, ty + j) !== Ground.Deep) { all = false; break; }
    if (all) { ox = (tx + 0.5) * TILE; oy = (ty + 0.5) * TILE; break outer; }
  }
  /** Ships fleeing straight away from it, from eight directions: how many it catches, and how long it takes on average. */
  const hunt = (night: number) => {
    let caught = 0, time = 0;
    for (let trial = 0; trial < 8; trial++) {
      const s = new Sim(77), a = trial / 8 * 6.283;
      s.world.isSolid = () => false; (s as unknown as { nextBeast: number }).nextBeast = 1e9;
      s.boat.x = ox; s.boat.y = oy;
      s.beast = new Beast(ox - Math.cos(a) * 260, oy - Math.sin(a) * 260, a);
      for (let i = 0; i < 60 * 30 && !s.sunk && s.beast; i++) {
        const m = s.beast, dx = s.boat.x - m.x[0], dy = s.boat.y - m.y[0], d = Math.hypot(dx, dy);
        s.step({ x: dx / d, y: dy / d }, { speed: 72, glide: 4, wind: 0.01, night });
        if (s.sunk) { caught++; time += i / 60; }
      }
    }
    return { caught, time: time / Math.max(1, caught) };
  };
  const day = hunt(0), night = hunt(1);
  expect(day.caught).toBeGreaterThanOrEqual(6);
  expect(night.caught).toBe(8);
  expect(night.time).toBeLessThan(day.time);
});
