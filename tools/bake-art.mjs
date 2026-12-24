// Makes every sprite in the game and packs them into two sheets:
//   src/art/color.png   the colours
//   src/art/surface.png red/green = which way each pixel faces, blue = how much it glows
// and the ship as a cloud of points, for when she sinks: src/art/ship.json
// Run with: npm run art
//
// Palms, bushes and sea life are drawn stroke by stroke in nature.mjs. The rest
// here (boat, rocks, campfire) are small 3D shapes rendered to hard-edged pixels.
//
// Axes: x right, y toward the viewer, z up. On screen, y goes down and z goes up.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { drawNature } from './nature.mjs';
import { capsule, clamp, shipAfloat, shipPoints } from './ship.mjs';

/** The sun, as in src/view/sun.ts: high, to the left and a little in front. */
const SUN = (() => { const L = [-0.5, 0.3, 0.81], n = Math.hypot(...L); return L.map(v => v / n); })();

// ---------- Small maths ----------
let seed = 1;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const range = (a, b) => a + (b - a) * rnd();
const h3 = (x, y, z) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
function noise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const l = (a, b, t) => a + (b - a) * t, c = (a, b, d) => h3(i + a, j + b, k + d);
  return l(l(l(c(0,0,0), c(1,0,0), u), l(c(0,1,0), c(1,1,0), u), v), l(l(c(0,0,1), c(1,0,1), u), l(c(0,1,1), c(1,1,1), u), v), w);
}
const ellipsoid = (p, c, r) => (Math.hypot((p[0]-c[0])/r[0], (p[1]-c[1])/r[1], (p[2]-c[2])/r[2]) - 1) * Math.min(...r);
const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k); return b + (a - b) * h - k * h * (1 - h); };
const hex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
const ramp = (...c) => c.map(hex);

// ---------- Colours, dark to light ----------
const R = {
  rose:   ramp('#260a3a', '#551050', '#921f6a', '#cc3a80', '#f2618f', '#ff97ab', '#ffd6d6'),
  azure:  ramp('#080d42', '#0e2478', '#1445b0', '#1a74dc', '#2aa5f5', '#5fd2ff', '#c0f5ff'),
  violet: ramp('#150a40', '#2d1575', '#4c25ad', '#7440d9', '#9d68f5', '#c79bff', '#efdcff'),
  amber:  ramp('#2e0f2e', '#661f30', '#a83e22', '#dc6a1e', '#fb9a2c', '#ffcb55', '#fff0a8'),
  hull:   ramp('#160a18', '#2e1622', '#4f2a2c', '#744335', '#996041', '#c08657', '#e4b581'),
  pitch:  ramp('#09080c', '#121016', '#1c1a21', '#28252d', '#36323b', '#48434c', '#615b63'),
  clay:   ramp('#3d1c14', '#6a301e', '#94472a', '#b96338', '#d4834e', '#e8a76f', '#f6cc9a'),
  linen:  ramp('#7a7468', '#a09a8c', '#c3bcab', '#ddd6c4', '#efe9da', '#f9f5ec', '#fffefa'),
  oar:    ramp('#4a3424', '#6e5034', '#93704a', '#b49064', '#cfae80', '#e4caa0', '#f4e4c6'),
  canvas: ramp('#54567e', '#8087a8', '#adb4c8', '#d3d6de', '#eeebe6', '#fbf8f0', '#ffffff'),
  wood:   ramp('#1c0c24', '#3a1930', '#662e34', '#954c38', '#bd7542', '#e0a35c', '#f8d48c'),
  cloth:  ramp('#4a3f7d', '#7c6ba4', '#ae97bd', '#d8c3cd', '#f2e3da', '#fff6e6', '#ffffff'),
  red:    ramp('#3b0f3c', '#701c46', '#ad2d47', '#dd4d45', '#f7805a', '#ffb787', '#ffe2bd'),
  stone:  ramp('#3b3640', '#5d5558', '#857a76', '#ab9e92', '#cdc1b0', '#e8dfcf', '#fbf7ec'),
  skin:   ramp('#5a2440', '#8d3f48', '#c46f57', '#ea9f72', '#fcc793', '#ffe2b6', '#fff3d6'),
  gold:   ramp('#5a2a1e', '#95501f', '#d08a24', '#f5bd3b', '#ffe06a', '#fff4ab', '#ffffe6'),
  frond:  ramp('#173a1e', '#2a5f20', '#478a22', '#77b02a', '#acd03a', '#dbe96a', '#f8fbb4'),
  straw:  ramp('#4f371a', '#7f5a20', '#ad8128', '#d3a937', '#ebcb57', '#f8e48c', '#fff8cc'),
  husk:   ramp('#3d2319', '#613a23', '#8a5831', '#ad7645', '#cb9864', '#e5bd8f', '#f6dec2'),
  palmwood: ramp('#453a3a', '#6b5d58', '#938478', '#b5a797', '#d3c8b7', '#ebe3d5', '#fcf8ee'),
  olive:  ramp('#22301f', '#3a4b33', '#56684a', '#768761', '#99a77e', '#bcc6a0', '#e0e6c8'),
  olivewood: ramp('#2e2826', '#4a423d', '#6a5f57', '#8b7f73', '#aa9e8f', '#c8bdab', '#e2d9c8'),
  cypress: ramp('#0c1d14', '#16301e', '#22442a', '#315a35', '#447242', '#5d8b52', '#81a86c'),
  scrub:  ramp('#2d3122', '#454a32', '#606444', '#7e8058', '#9e9e72', '#bfbd92', '#dfdcb8'),
  ember:  ramp('#2b2119', '#433325', '#5e4732', '#7a5d43', '#987857', '#b7966f', '#d4b58c'),
  shrub:  ramp('#0f3d22', '#1a5f28', '#2d842d', '#50a836', '#83c948', '#bbe56c', '#ecfaae'),
  blueshark: ramp('#0a1430', '#142a5e', '#21448f', '#3463b8', '#5284d0', '#80a8e2', '#c2d8f2'),
  shark:  ramp('#1c2230', '#5f6468', '#8a8a86', '#aca79c', '#c9c2b2', '#e2dccb', '#f7f4e8'),
  ray:    ramp('#2a2c3a', '#4c4a56', '#6c6770', '#8e8686', '#b0a59f', '#d2c8bd', '#f1eadd'),
  spike:  ramp('#060a14', '#0d1826', '#17293a', '#254052', '#3d6072', '#6f919d', '#c4d8d8'),
};
const OUT = [5, 4, 20];

// ---------- Shape to pixels ----------
// map(p) returns [distance, material]. A material is { ramp, lift, glow, flat }.
// Shading snaps to the seven colours of the ramp with no blending, and a dark
// line is drawn wherever one part passes in front of another. Both keep the
// result looking like drawn pixels and not like a 3D render.
function render({ w, h, ox, oy, top, low = 0, map, outline = true, fade = 0, crease = 2, sink = 0 }) {
  const color = new Uint8Array(w * h * 4), surf = new Uint8Array(w * h * 4);
  const tone = new Int8Array(w * h).fill(-1), depth = new Float32Array(w * h).fill(-1e9), mats = new Array(w * h);
  const L = SUN;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const X = i + 0.5 - ox, S = j + 0.5 - oy;
    let z = top, hit = null;
    for (let n = 0; n < 400 && z >= low; n++) {
      const p = [X, S + z, z], r = map(p);
      if (r[0] < 0.02) { hit = { p, m: r[1] }; break; }
      z -= Math.max(0.15, r[0] * 0.55);
    }
    if (!hit) continue;
    const { p, m } = hit, e = 0.45, d = (a, b, c) => map([p[0] + a, p[1] + b, p[2] + c])[0];
    let nx = d(e,0,0) - d(-e,0,0), ny = d(0,e,0) - d(0,-e,0), nz = d(0,0,e) - d(0,0,-e);
    const q = Math.hypot(nx, ny, nz) || 1; nx /= q; ny /= q; nz /= q;
    const ao = clamp((d(nx*3, ny*3, nz*3)) / 3, 0.2, 1);
    const lit = clamp(0.5 + 0.5 * (nx*L[0] + ny*L[1] + nz*L[2]));
    let s = m.flat ?? ((lit * lit * (0.5 + 0.5 * ao) - 0.45) * 1.3 + 0.42 + (m.lift ?? 0));
    if (fade) s *= clamp(0.4 + p[2] / fade, 0, 1);
    const at = j * w + i, o = at * 4;
    tone[at] = clamp(Math.floor(s * 7), 0, 6); depth[at] = z; mats[at] = m;
    surf[o] = Math.round((nx * 0.5 + 0.5) * 255); surf[o+1] = Math.round((ny * 0.5 + 0.5) * 255);
    surf[o+2] = Math.round(clamp(m.glow ?? 0) * 255); surf[o+3] = 255;
  }
  const near = [[1,0],[-1,0],[0,1],[0,-1]], get = (arr, i, j, none) => i >= 0 && i < w && j >= 0 && j < h ? arr[j * w + i] : none;
  // Tidy up: a lone pixel that matches none of its neighbours takes their shade
  for (let pass = 0; pass < 2; pass++) {
    const was = tone.slice();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const at = j * w + i; if (was[at] < 0 || mats[at].keep) continue;
      const by = near.map(([a, b]) => get(was, i + a, j + b, -1)).filter(v => v >= 0);
      if (by.length > 2 && !by.includes(was[at])) tone[at] = by.sort((a, b) => a - b)[by.length >> 1];
    }
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const at = j * w + i; if (tone[at] < 0) continue;
    let t = tone[at];
    const gap = Math.max(...near.map(([a, b]) => get(depth, i + a, j + b, -1e9))) - depth[at];
    if (gap > crease && !(mats[at].glow > 0.8)) t = Math.max(0, crease > 2 ? t - 1 : Math.min(t - 2, 1));
    const a = sink ? Math.round(255 * clamp(1 + depth[at] / sink) ** 1.2) : 255;       // fades away as it goes down
    color.set([...mats[at].ramp[t], a], at * 4);
  }
  if (outline) {
    const src = color.slice();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = (j * w + i) * 4; if (src[o+3]) continue;
      if (outline === 'open' && j > 0 && src[((j-1)*w + i)*4+3]) continue;        // no line underneath, where it meets the water
      if (near.some(([a, b]) => i+a >= 0 && i+a < w && j+b >= 0 && j+b < h && src[((j+b)*w + i+a)*4+3])) {
        color.set([...OUT, 255], o); surf.set([128, 128, 0, 255], o);
      }
    }
  }
  return { w, h, ox, oy, color, surf };
}
const sprites = [];
const add = (name, opts) => sprites.push({ name, ...render(opts) });
const speckle = (p, size, amount) => { const n = h3(Math.floor(p[0]/size), Math.floor(p[1]/size) , Math.floor(p[2]/size)); return n > 1 - amount ? 0.2 : n < amount * 0.6 ? -0.16 : 0; };

// ---------- Palms, bushes and sea life ----------
sprites.push(...drawNature(R, OUT));

// Rocks: cut facets
for (let v = 0; v < 4; v++) {
  seed = 8100 + v * 7; const planes = Array.from({ length: 15 }, () => { const a = range(0, 6.28), z = range(-0.1, 1), r = Math.sqrt(1 - z * z); return [Math.cos(a) * r, Math.sin(a) * r, z, range(0.78, 1)]; });
  const R3 = [[12, 8, 12], [10, 7, 15], [14, 8, 9], [9, 7, 11]][v];
  const body = (p, grow) => {
    const q = [p[0] / R3[0] / grow, p[1] / R3[1] / grow, p[2] / R3[2]]; let d = -1e9;
    for (const n of planes) d = Math.max(d, q[0] * n[0] + q[1] * n[1] + Math.max(0, q[2]) * n[2] - n[3]);
    return d * 6;
  };
  // What shows above the water, with a dark wet band at the bottom
  add(`rock_${v}`, { w: 48, h: 42, ox: 24, oy: 30, top: 26, low: 0, outline: 'open', map: p => {
    const wet = p[2] < 1.6 + noise3(p[0] / 3, p[1] / 3, v) * 2.4;
    return [Math.max(body(p, 1), -p[2]), { ramp: R.stone, lift: (wet ? -0.3 : -0.04) + speckle(p, 1.6, 0.05) }];
  } });
  // And the rest of it, spreading out and fading as it goes down
  add(`rockbase_${v}`, { w: 72, h: 76, ox: 36, oy: 26, top: 0, low: -30, outline: false, sink: 30, map: p =>
    [body([p[0] + (noise3(p[0] / 5, p[1] / 5, p[2] / 5 + v) - 0.5) * 4, p[1], 0], 1.04 - p[2] * 0.022), { ramp: R.stone, lift: -0.16 + speckle(p, 2, 0.08) }] });
}

// ---------- Land plants ----------
for (let f = 0; f < 4; f++) {
  add(`fire_${f}`, { w: 26, h: 34, ox: 13, oy: 27, top: 26, low: -1, map: p => {
    const logs = Math.min(capsule(p, [-7, 2, 1.2], [7, -1, 2], 1.8, 1.6), capsule(p, [-6, -2, 2], [7, 3, 1.4], 1.7, 1.8));
    const sway = Math.sin(p[2] * 0.42 + f * 1.571) * p[2] * 0.11, t = p[2] / (15 + 3 * Math.sin(f * 2.1));
    const fl = Math.hypot(p[0] - sway, p[1] * 1.2) - 5 * Math.sqrt(clamp(1 - t)) * (0.55 + Math.min(t * 2.2, 0.5)); 
    const flame = t > 1 || p[2] < 1 ? Math.max(fl, 0.4) : fl;
    if (flame < logs) return [flame * 0.8, { ramp: R.amber, flat: 0.99 - t * 0.5, glow: 1 }];
    return [logs, { ramp: R.wood, lift: -0.08 }];
  } });
}
// Shells and pebbles for the beach
for (let v = 0; v < 3; v++) add(`shell_${v}`, { w: 14, h: 12, ox: 7, oy: 8, top: 5, low: -1, map: p => {
  const d = ellipsoid(p, [0, 0, 0.6], [[3.6, 3, 2.4], [2.4, 2, 1.8], [4, 2.2, 2]][v]);
  return [d, { ramp: [R.rose, R.cloth, R.azure][v], lift: 0.12 + (Math.abs(Math.sin(Math.atan2(p[1] + 3, p[0]) * 7)) < 0.4 ? -0.14 : 0) }];
} });

// ---------- The ship, seen from 48 directions ----------
for (let k = 0; k < 48; k++)
  add(`boat_${k}`, { w: 128, h: 160, ox: 64, oy: 106, top: 73, low: 0, crease: 3.4, outline: 'open', map: shipAfloat(R, k / 48 * Math.PI * 2) });

// ---------- Spikes on the creature's back: hooked blades, in 16 directions ----------
// The sizes are also how it rises: each is the tip of the next one, a little further out of the water.
[9, 17, 26, 36, 47].forEach((H, size) => { for (let k = 0; k < 16; k++) {
  const c = Math.cos(k / 16 * Math.PI * 2), s = Math.sin(k / 16 * Math.PI * 2);
  add(`spike_${size}_${k}`, { w: 80, h: 80, ox: 40, oy: 58, top: H + 1, low: 0, outline: 'open', map: q => {
    const p = [q[0] * c + q[1] * s, -q[0] * s + q[1] * c, q[2]], t = clamp(p[2] / H);
    const back = -Math.pow(t, 1.7) * H * 0.5, thin = Math.pow(1 - t, 0.75);            // it hooks toward the tail
    const x = (p[0] - back) / (1.2 + H * 0.17 * thin), y = p[1] / (1.1 + H * 0.10 * thin);
    const d = Math.max((Math.hypot(x, y) - 1) * (0.9 + H * 0.06 * thin), p[2] - H, -p[2]);
    const groove = Math.abs(Math.sin(p[2] * 0.5 + p[0] * 0.35)) < 0.22 ? -0.14 : 0;
    return [d * 0.7, { ramp: R.spike, lift: -0.04 + groove + (p[0] - back > H * 0.1 * thin ? 0.16 : 0) - (p[2] < 2.5 ? 0.2 : 0) }];
  } });
} });

// ---------- Pack and save ----------
const SIZE = 1024, TALL = 2048, PAD = 1;
sprites.sort((a, b) => b.h - a.h);
const color = new Uint8Array(SIZE * TALL * 4), surf = new Uint8Array(SIZE * TALL * 4), index = {};
let x = PAD, y = PAD, row = 0;
for (const s of sprites) {
  // Trim empty edges
  let x0 = s.w, x1 = 0, y0 = s.h, y1 = 0;
  for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) if (s.color[(j * s.w + i) * 4 + 3]) { x0 = Math.min(x0, i); x1 = Math.max(x1, i + 1); y0 = Math.min(y0, j); y1 = Math.max(y1, j + 1); }
  const w = x1 - x0, h = y1 - y0;
  if (x + w + PAD > SIZE) { x = PAD; y += row + PAD; row = 0; }
  if (y + h + PAD > TALL) throw new Error('The sheet is full');
  for (let j = 0; j < h; j++) for (let i = 0; i < w * 4; i++) {
    const from = ((j + y0) * s.w + x0) * 4 + i, to = ((y + j) * SIZE + x) * 4 + i;
    color[to] = s.color[from]; surf[to] = s.surf[from];
  }
  // Nothing underwater is lit by direction, so its surface can stay blank and take no space
  if (/^(rockbase|fish|ray|shark)/.test(s.name)) for (let j = 0; j < h; j++) surf.fill(0, ((y + j) * SIZE + x) * 4, ((y + j) * SIZE + x + w) * 4);
  index[s.name] = [x, y, w, h, s.ox - x0, s.oy - y0];
  x += w + PAD; row = Math.max(row, h);
}
const height = Math.min(TALL, y + row + PAD);
function png(data) {
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const chunk = (type, body) => { const b = Buffer.concat([Buffer.from(type), body]); let c = ~0; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(body.length, 0); b.copy(o, 4); o.writeUInt32BE(~c >>> 0, b.length + 4); return o; };
  const raw = Buffer.alloc((SIZE * 4 + 1) * height);
  for (let j = 0; j < height; j++) raw.set(data.subarray(j * SIZE * 4, (j + 1) * SIZE * 4), j * (SIZE * 4 + 1) + 1);
  const head = Buffer.alloc(13); head.writeUInt32BE(SIZE, 0); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const at = f => new URL('../src/art/' + f, import.meta.url);
writeFileSync(at('color.png'), png(color));
writeFileSync(at('surface.png'), png(surf));
writeFileSync(at('sheet.json'), '{\n' + Object.keys(index).sort().map(k => `  "${k}": ${JSON.stringify(index[k])}`).join(',\n') + '\n}\n');
console.log(`${sprites.length} sprites, sheet ${SIZE}x${height}`);
const ship = shipPoints(R), packed = deflateSync(ship.bytes, { level: 9 });
writeFileSync(at('ship.json'), JSON.stringify({ counts: ship.counts, ramps: ship.ramps, data: packed.toString('base64') }) + '\n');
console.log(`ship: ${ship.bytes.length / 7} points, ${packed.length >> 10} KB`, ship.counts);
