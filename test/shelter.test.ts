import { expect, test } from 'vitest';
import { Sim } from '../src/sim/sim';
import { SWELL_WAVES } from '../src/sim/sea';
import { LAND, march } from '../src/sim/shelter';

const grid = (size: number, land: (j: number, m: number) => boolean) => { const g = new Uint8Array(size * size); for (let j = 0; j < size; j++) for (let m = 0; m < size; m++) g[j * size + m] = land(j, m) ? LAND : 0; return g; };

const erfc = (x: number) => {               // Abramowitz and Stegun 7.1.26, error under 1.5e-7
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return x >= 0 ? y : 2 - y;
};

test('behind the edge of a wall, waves spread into the shadow as ½ erfc(−n / √(2s/k))', () => {
  // A wall along the first row, covering every column left of the middle. No regrowth, no floor.
  const size = 241, step = 2, mid = 120;
  for (const k of [0.05, 0.2]) {
    const r = march(size, step, k, 1e12, grid(size, (j, m) => j === 0 && m < mid), [0]);
    for (const j of [60, 200]) {
      const s = j * step;
      let worst = 0;
      for (let m = 40; m <= 200; m += 4) {
        const n = (m - mid + 0.5) * step;           // the wall's edge falls between two columns
        worst = Math.max(worst, Math.abs(r[j * size + m] - 0.5 * erfc(-n / Math.sqrt(2 * s / k))));
      }
      expect(worst).toBeLessThan(0.02);
    }
  }
});

test('in open water past an island, the sea builds back as 1 − e^(−F/F∞)', () => {
  const size = 101, step = 8, fetch = 200;
  const r = march(size, step, 0.1, fetch, grid(size, (j) => j === 0), [0]);       // the whole first row is land
  for (const j of [1, 10, 40, 100]) expect(r[j * size + 50]).toBeCloseTo(1 - Math.exp(-j * step / fetch), 5);
});

test('over the sea floor, energy fades as e^(−βs), and land takes it all', () => {
  const size = 81, step = 8, beta = 1 / 100;
  const r = march(size, step, 0.1, 1e12, grid(size, (j, m) => j === 50 && m === 40), [beta]);
  for (const j of [1, 20, 49]) expect(r[j * size + 10]).toBeCloseTo(Math.exp(-beta * j * step), 5);
  expect(r[50 * size + 40]).toBe(0);
});

test('on a real map, the water just downwind of land is far calmer than the water just upwind of it', () => {
  const s = new Sim(1219); s.sea.scale = 2;
  s.shelter.update(s.boat.x, s.boat.y, 0);
  const amp = s.sea.swell(0);
  let ex = 0, ey = 0, total = 0;
  for (let i = 0; i < SWELL_WAVES; i++) { const e = amp[i] * amp[i]; ex += s.sea.kx[i] / s.sea.k[i] * e; ey += s.sea.ky[i] / s.sea.k[i] * e; total += e; }
  const n = Math.hypot(ex, ey); ex /= n; ey /= n;               // the way most of the energy runs
  const share = (x: number, y: number) => { let e = 0; for (let i = 0; i < SWELL_WAVES; i++) e += amp[i] * amp[i] * s.shelter.energy(i, x, y); return e / total; };
  let lee = 0, weather = 0, count = 0;
  for (let y = -400; y <= 400; y += 8) for (let x = -400; x <= 400; x += 8) {
    const px = s.boat.x + x, py = s.boat.y + y;
    if (!s.world.isLand(px, py)) continue;
    const down = [px + ex * 40, py + ey * 40], up = [px - ex * 40, py - ey * 40];
    if (s.world.isLand(down[0], down[1]) || s.world.isLand(up[0], up[1])) continue;
    lee += share(down[0], down[1]); weather += share(up[0], up[1]); count++;
  }
  expect(count).toBeGreaterThan(20);
  expect(lee / count).toBeLessThan(0.5 * weather / count);
});
