// Coconut palms, bushes and sea life, drawn straight onto the pixel grid with
// small hand-made strokes. Used by bake-art.mjs.
// Tones run from 0 (darkest) to 6 (lightest) along a colour ramp.

/** How many drawings each plant has, from leaning one way to the other. */
export const PALM_FRAMES = 7, BUSH_FRAMES = 3, OLIVE_FRAMES = 3, CYPRESS_FRAMES = 5, SCRUB_FRAMES = 3;

export function drawNature(R, OUT) {
  const out = [];
  let seed = 1;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const range = (a, b) => a + (b - a) * rnd(), chance = p => rnd() < p;
  const hash = (x, y, s = 0) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 7, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  class Art {
    constructor(w, h, ox, oy) { Object.assign(this, { w, h, ox, oy }); this.p = new Array(w * h).fill(null); }
    at(x, y) { const i = Math.round(x) + this.ox, j = Math.round(y) + this.oy; return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i; }
    px(x, y, ramp, tone, nx = 0, ny = 0.3, glow = 0) { const k = this.at(x, y); if (k >= 0) this.p[k] = { ramp, tone: clamp(Math.round(tone), 0, 6), nx, ny, glow }; }
    shade(x, y, by) { const k = this.at(x, y); if (k >= 0 && this.p[k]) this.p[k] = { ...this.p[k], tone: clamp(this.p[k].tone + by, 0, 6) }; }
    save(name, outline = true) {
      const { w, h } = this, color = new Uint8Array(w * h * 4), surf = new Uint8Array(w * h * 4);
      for (let k = 0; k < w * h; k++) {
        const q = this.p[k], i = k % w, j = (k / w) | 0;
        if (q) { color.set([...R[q.ramp][q.tone], 255], k * 4); surf.set([q.nx * 127 + 128, q.ny * 127 + 128, q.glow * 255, 255], k * 4); }
        else if (outline && ((i > 0 && this.p[k - 1]) || (i < w - 1 && this.p[k + 1]) || (j > 0 && this.p[k - w]) || (j < h - 1 && this.p[k + w]))) {
          color.set([...OUT, 255], k * 4); surf.set([128, 128, 0, 255], k * 4);
        }
      }
      out.push({ name, w, h, ox: this.ox, oy: this.oy, color, surf });
    }
  }

  // ---------- Strokes ----------
  // Leaf clumps, drawn by hand. 4 is lit, 1 is in shadow.
  const CLUMPS = [
    ['...44....', '..4543.4.', '.35432454', '245323543', '.23124321', '..112211.', '...1..1..'],
    ['..4.44...', '.3545543.', '34543254.', '1343243 4', '.1223321.', '..11221..', '...1..1..'],
    ['.4..4..', '3543544', '2454343', '1232432', '.112211', '..1..1.'],
    ['..44..', '.3554.', '345434', '123432', '.11221', '..1.1.'],
  ];
  function clump(a, x, y, ramp, base, nx, ny) {
    const s = CLUMPS[Math.floor(rnd() * CLUMPS.length)], flip = chance(0.4), w = s[0].length;
    for (let j = 0; j < s.length; j++) for (let i = 0; i < w; i++) {
      const c = s[j][flip ? w - 1 - i : i];
      if (c >= '1') a.px(x + i - (w >> 1), y + j - 3, ramp, base + +c - 3, nx, ny);
    }
  }
  // A mass of leaves. Clumps go on from the bottom up, so each lit top sits against a dark underside.
  function foliage(a, lobes, ramp) {
    for (const { x, y, rx, ry, tone } of lobes)
      for (let v = 1; v >= -1; v -= 3.1 / ry) for (let u = -1; u <= 1; u += 4.6 / rx) {
        const lx = u + range(-1.6, 1.6) / rx, ly = v + range(-1, 1) / ry;
        if (lx * lx + ly * ly > 0.92) continue;
        clump(a, x + lx * rx, y + ly * ry, ramp, tone - ly * 1.25 - lx * 0.7, lx * 0.75, ly * 0.6 + 0.15);
      }
  }
  // A leaf pixel that matches none of its neighbours is noise, so it takes the shade beside it
  function tidy(a) {
    const was = a.p.map(q => q && q.tone);
    a.p.forEach((q, k) => {
      if (!q || q.glow > 0.5) return;
      const by = [was[k - 1], was[k + 1], was[k - a.w], was[k + a.w]].filter(v => v != null);
      if (by.length > 2 && !by.includes(q.tone)) a.p[k] = { ...q, tone: by.sort((m, n) => m - n)[by.length >> 1] };
    });
  }

  // ---------- Coconut palms ----------
  function palm(name, H, lean, bow, size, dead, swing) {
    const a = new Art(120, 116, 60, 104);
    // A slim grey trunk that flares at the foot and curves as it climbs
    const at = t => [(lean + swing) * t * t + bow * Math.sin(t * Math.PI), -H * t];      // swing bends it in the wind, root held still
    for (let k = 0; k <= H * 1.15; k += 0.4) {
      const t = k / (H * 1.15), [x, y] = at(t), w = 1.9 - t * 0.5 + (t < 0.12 ? (0.12 - t) * 20 : 0), ring = Math.floor(k) % 6 === 0;
      for (let s = -w; s <= w; s += 0.4) a.px(x + s, y, 'palmwood', (s < -w * 0.3 ? 4.6 : s < w * 0.4 ? 3.4 : 1.6) - (ring ? 1.4 : 0), s / w * 0.8, 0.3);
    }
    const [cx, cy] = at(1);
    // Old brown fronds hang straight down against the trunk
    for (let i = 0; i < dead; i++) {
      const x0 = cx + range(-6, 6), L = range(12, 22) * size;
      for (let q = 0; q < L; q++) { const x = x0 + (x0 - cx) * q * 0.035 + Math.sin(q * 0.5 + i) * 0.5; a.px(x, cy + 3 + q, 'husk', 1.5 + (i % 3) + (q % 4 === 0 ? -1 : 0), 0.1, 0.4); }
    }
    // A frond is an arching spine with long thin leaflets hanging off it
    const frond = (ang, len, ramp, tone) => {
      const dir = Math.cos(ang) >= 0 ? 1 : -1, spine = [], flat = Math.abs(Math.cos(ang));
      for (let s = 0; s <= len; s += 0.5) spine.push([cx + Math.cos(ang) * s + swing * 0.4 * (s / len) ** 2, cy + Math.sin(ang) * s * 0.95 + 0.0155 * s * s / size, s / len]);
      spine.forEach(([x, y, t], i) => {
        if (i % 2 || t < 0.06) return;
        const n = i / 2, L = (11 * Math.sin(Math.PI * Math.pow(t * 0.9 + 0.08, 0.7)) + 2.5) * size * (0.85 + hash(n, Math.round(ang * 90), 4) * 0.3);
        if (n % 3 === 2) return;                                   // gaps between leaflets keep it feathery
        for (let q = 0; q < L; q++) a.px(x + dir * q * (0.22 + t * 0.3), y + q * 0.92, ramp, tone + (n % 3 === 0 ? 0.7 : -0.5) - (q > L * 0.7 ? 1 : 0), dir * 0.45, 0.3);
        const up = L * 0.42 * flat;
        for (let q = 1; q < up; q++) a.px(x + dir * q * 0.75, y - q * 0.62, ramp, tone + 1.1, dir * 0.2, -0.3);
      });
      spine.forEach(([x, y, t]) => a.px(x, y, ramp, tone + (t < 0.7 ? 2.1 : 1.2), 0, -0.2));
    };
    const back = [-1.25, -1.95, -0.8, -2.45], side = [-0.42, -2.78, -1.6, -0.02, 3.1], low = [0.5, 2.62, 0.95, 2.2];
    for (const g of back) frond(g + range(-0.1, 0.1), range(25, 31) * size, 'frond', 1.2);
    for (const g of low) frond(g + range(-0.12, 0.12), range(17, 22) * size, chance(0.55) ? 'straw' : 'frond', 1.9);
    for (const g of side) frond(g + range(-0.1, 0.1), range(29, 35) * size, 'frond', 2.5);
    for (const g of [-1.05, -2.15]) frond(g + range(-0.1, 0.1), range(20, 25) * size, 'frond', 3.2);
    for (const [i, j, r] of [[-3, 3, 'frond'], [3, 4, 'straw'], [0, 5, 'frond']]) for (const [p, q, t] of [[0, 0, 4], [1, 0, 3], [-1, 0, 4], [0, -1, 5], [-1, -1, 5], [1, -1, 4], [0, 1, 2], [1, 1, 1], [-1, 1, 2]]) a.px(cx + i + p, cy + j + q, r, t, p * 0.5, 0.3);
    a.save(name);
  }
  [[74, 14, -5, 1, 7], [66, -18, 6, 1, 4], [54, 26, -3, 0.95, 9], [60, -9, -4, 0.92, 3], [46, -24, 2, 0.9, 6], [80, 5, 8, 1.02, 5], [30, 7, 0, 0.8, 0]]
    .forEach(([H, lean, bow, size, dead], v) => {
      // Drawn afresh at each step of the sway, so every frame is clean pixel art
      for (let f = 0; f < PALM_FRAMES; f++) { seed = 500 + v * 41; palm(`palm_${v}_${f}`, H, lean, bow, size, dead, (f - (PALM_FRAMES - 1) / 2) * Math.min(1, H / 60)); }
    });

  for (const [v, n, up] of [[0, 3, 5], [1, 2, 3], [2, 3, 8], [3, 4, 4]]) for (let f = 0; f < BUSH_FRAMES; f++) {
    seed = 900 + v * 7; const a = new Art(56, 36, 28, 30);       // the raised lobes nod in the wind
    foliage(a, Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * 9 + (i % 2 ? f - 1 : 0), y: -6 - (i % 2 ? up : 1), rx: 9.5, ry: 7, tone: i % 2 ? 3.1 : 2.6 })), v === 1 ? 'frond' : 'shrub');
    tidy(a); a.save(`bush_${v}_${f}`);
  }

  // ---------- Olive trees ----------
  // A short, thick, twisted grey trunk, often forked, under a broad ragged crown of silvery leaves
  function olive(name, H, lean, forks, spread, swing, v) {
    const a = new Art(96, 84, 48, 76);
    for (let f = 0; f < forks; f++) {
      const side = forks === 1 ? 0 : f ? 1 : -1;
      for (let k = 0; k <= H; k += 0.4) {
        const t = k / H, x = lean * t + side * 6 * Math.sin(t * Math.PI * 0.7) + Math.sin(t * 6 + v * 2 + f) * 1.4 + swing * t * t * 0.4;
        const w = 2.4 - t * 1.1 + (t < 0.12 ? (0.12 - t) * 16 : 0);
        for (let s = -w; s <= w; s += 0.4) {
          const knot = hash(Math.round(x + s), Math.round(k), v + f * 7) > 0.86 ? -1.3 : 0;
          a.px(x + s, -k, 'olivewood', (s < -w * 0.3 ? 4.4 : s < w * 0.4 ? 3 : 1.4) + knot, s / w * 0.8, 0.3);
        }
      }
    }
    const cx = lean + swing * 0.6, cy = -H - 5, sw = swing * 0.5;
    foliage(a, [
      { x: cx - 11 * spread + sw * 0.6, y: cy + 3, rx: 9 * spread, ry: 6, tone: 2.3 },
      { x: cx + 11 * spread + sw * 0.6, y: cy + 2, rx: 9 * spread, ry: 6, tone: 2.4 },
      { x: cx + sw, y: cy, rx: 13 * spread, ry: 8, tone: 2.8 },
      { x: cx + 3 + sw * 1.3, y: cy - 8, rx: 9 * spread, ry: 6, tone: 3.3 },
    ], 'olive');
    tidy(a); a.save(name);
  }
  [[20, 3, 2, 1.25, 0], [26, -4, 1, 1.1, 1], [16, 1, 2, 1.4, 2]].forEach(([H, lean, forks, spread], v) => {
    for (let f = 0; f < OLIVE_FRAMES; f++) { seed = 1300 + v * 53; olive(`olive_${v}_${f}`, H, lean, forks, spread, (f - 1) * 3, v); }
  });

  // ---------- Cypresses ----------
  // A tall dark flame of dense foliage on a stub of trunk; the wind bends the tip
  function cypress(name, H, W, swing, v) {
    const a = new Art(56, 120, 28, 110);
    for (let k = 0; k < 6; k += 0.5) for (let s = -1.4; s <= 1.4; s += 0.4) a.px(s, -k, 'olivewood', s < 0 ? 3.4 : 1.6, s, 0.3);
    const lobes = [];
    for (let k = 0; k < 10; k++) {
      const t = k / 9, r = W * (t < 0.3 ? 0.75 + t : Math.max(0.12, 1.05 - (t - 0.3) * 1.35));
      lobes.push({ x: swing * t * t, y: -5 - t * H * 0.9, rx: Math.max(3.2, r), ry: H / 10 + 3, tone: 2.4 + t * 0.9 });
    }
    foliage(a, lobes, 'cypress'); tidy(a); a.save(name);
  }
  [[58, 6], [72, 6.5], [46, 5.5]].forEach(([H, W], v) => {
    for (let f = 0; f < CYPRESS_FRAMES; f++) { seed = 1700 + v * 29; cypress(`cypress_${v}_${f}`, H, W, (f - (CYPRESS_FRAMES - 1) / 2) * 2.5, v); }
  });

  // ---------- Scrub ----------
  // Knee-high cushions of thyme, sage and spiny burnet: grey-green, low and round. The fire islands' are dry and brown.
  for (const [kind, ramp] of [['scrub', 'scrub'], ['ash', 'ember']]) for (let v = 0; v < 3; v++) for (let f = 0; f < SCRUB_FRAMES; f++) {
    seed = 2100 + v * 13; const a = new Art(40, 26, 20, 22), n = [2, 1, 3][v];
    foliage(a, Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * 7 + (i % 2 ? f - 1 : 0) * 0.7, y: -4 - (i % 2 ? 2 : 0), rx: 6.5, ry: 4.2, tone: i % 2 ? 3 : 2.6 })), ramp);
    tidy(a); a.save(`${kind}_${v}_${f}`);
  }

  // ---------- Sea life, seen from above ----------
  // Blue shark, the Mediterranean's open-water shark: long, slim, indigo on top, a pointed snout, long sickle pectorals.
  // It faces right, and the four frames sweep its tail.
  for (let f = 0; f < 4; f++) {
    const a = new Art(76, 44, 38, 22), bend = [0, 1, 0, -1][f];
    const mid = x => x < 4 ? bend * ((4 - x) / 26) ** 2 * 6 : 0;
    for (let x = -28; x <= 30; x++) {
      const t = (x + 28) / 58, w = x > 16 ? 4.4 * Math.pow(Math.max(0, 1 - (x - 16) / 14.5), 0.6) : 0.7 + 3.7 * Math.sin(Math.min(1, t * 1.3) * Math.PI / 2) ** 1.4;
      for (let s = -w; s <= w; s += 0.5) a.px(x, mid(x) + s, 'blueshark', s < -w * 0.45 ? 4.4 : s > w * 0.5 ? 2.2 : Math.abs(s) < 0.8 ? 4.8 : 3.4, 0, s / w * 0.5);
    }
    // Long, narrow pectorals swept back like scythes
    for (const d of [-1, 1]) for (let k = 0; k < 11; k++) for (let q = 0; q < 6 - k * 0.48; q += 0.5) a.px(13 - k * 1.15 - q, d * (3.6 + k * 0.85) + mid(8), 'blueshark', k > 8 ? 1.4 : d < 0 ? 4 : 2.6, 0, 0);
    // Dorsal fin, seen edge on, and the long upper lobe of the tail
    for (let q = 0; q < 7; q++) for (let s = -1; s <= 1; s++) if (Math.abs(s) < 2 - q * 0.25) a.px(5 - q, mid(0) + s * 0.6, 'blueshark', q > 4 ? 1 : 5, 0, 0);
    for (let k = 0; k < 11; k++) { a.px(-28 - k * 0.9, mid(-28) - k * 0.85 + bend * 1.5, 'blueshark', k > 8 ? 1 : 3.8, 0, 0); a.px(-27 - k * 0.9, mid(-28) - k * 0.85 + bend * 1.5, 'blueshark', k > 8 ? 1 : 3, 0, 0); if (k < 5) a.px(-28 - k * 0.8, mid(-28) + k * 0.9 + bend * 1.5, 'blueshark', 2.4, 0, 0); }
    a.px(24, -2, 'blueshark', 0); a.px(24, 2, 'blueshark', 0);
    a.save('shark_' + f, false);
  }
  // Stingray. The frames curl its wing tips.
  for (let f = 0; f < 4; f++) {
    const a = new Art(72, 52, 40, 26), curl = [1, 0.9, 0.78, 0.9][f];
    for (let y = -19; y <= 19; y++) {
      const v = Math.abs(y) / 19, front = 13 - v ** 1.5 * 12 - (1 - curl) * v * 12, rear = -11 + v ** 1.4 * 12 - (1 - curl) * v * 12;
      for (let x = Math.ceil(rear); x <= front; x++) {
        const edge = x - rear < 1.5 || front - x < 1.5, spot = hash(x >> 1, y >> 1, 6) > 0.9 && !edge;
        a.px(x, y * curl, 'ray', (edge ? 4.6 : 3.2) + (v < 0.2 ? 0.8 : 0) - (y > 0 ? v * 1.3 : v * 0.4) + (spot ? 1.6 : 0), 0, 0);
      }
    }
    for (let k = 0; k < 24; k++) { const w = k < 8 ? 1 : 0; for (let s = -w; s <= w; s++) a.px(-11 - k, Math.sin(k * 0.22 + f * 1.57) * k * 0.09 + s, 'ray', 1.6 + (s < 0 ? 1 : 0), 0, 0); }
    for (const d of [-1, 1]) { a.px(8, d * 4, 'ray', 6); a.px(9, d * 4, 'ray', 0); a.px(8, d * 5, 'ray', 5); }
    a.save('ray_' + f, false);
  }
  // Three fish of the Greek shallows, side on, facing right:
  // salema (silver, gold stripes, grazing the seagrass in shoals), two-banded seabream (silver, a black band at the
  // nape and one at the tail), and the ornate wrasse (green, with a red and blue band behind the head)
  const FISH = [
    ['....ssss.....', '..syyyyyys...', 's.swwwwwwwss.', 'ssyyyyyyyykys', 'sswwwwwwwwwss', 's.syyyyyyyss.', '..ssssssss...', '....sss......'],
    ['.....ssss....', '...sswwwwk...', 'y.kswwwwwkss.', 'yykwwwwwwkwks', 'yykwwwwwwkwws', 'y.kswwwwwkss.', '...sswwwwk...', '.....ssss....'],
    ['...GGGGGG....', 'G.GGGGGGrbGG.', 'GGGGGGGGrbGkG', 'GGhhhhhhrbhhG', 'G.hhhhhhrbhh.', '...hhhhhh....'],
  ];
  const INK = { k: ['shark', 0], w: ['cloth', 6], s: ['cloth', 4], y: ['gold', 3], o: ['gold', 2], g: ['shark', 3], G: ['frond', 2], h: ['frond', 4], r: ['red', 4], b: ['azure', 5] };
  FISH.forEach((rows, v) => { for (const side of ['r', 'l']) {
    const a = new Art(18, 12, 9, 6);
    rows.forEach((row, j) => [...row].forEach((c, i) => { if (INK[c]) a.px((side === 'r' ? i : 13 - i) - 7, j - 4, ...INK[c]); }));
    a.save(`fish_${side}${v}`, false);
  } });
  return out;
}
