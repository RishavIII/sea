// The shape of the ship, part by part. bake-art.mjs uses it twice: to draw the
// ship afloat from 48 directions, and to save it as a cloud of points that the
// game can tip over, break and sink.
//
// Here x points toward the bow, y to the side and z up, with the waterline at 0.

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const capsule = (p, a, b, ra, rb) => {
  const bx = b[0]-a[0], by = b[1]-a[1], bz = b[2]-a[2], px = p[0]-a[0], py = p[1]-a[1], pz = p[2]-a[2];
  const t = clamp((px*bx + py*by + pz*bz) / (bx*bx + by*by + bz*bz || 1));
  return Math.hypot(px - bx*t, py - by*t, pz - bz*t) - (ra + (rb - ra) * t);
};
export const sphere = (p, c, r) => Math.hypot(p[0]-c[0], p[1]-c[1], p[2]-c[2]) - r;

const tri = (x, z, [ax, az], [bx, bz], [cx, cz]) => {       // distance outside a triangle seen from the side
  const edge = (px, pz, qx, qz) => ((x - px) * (qz - pz) - (z - pz) * (qx - px)) / Math.hypot(qx - px, qz - pz);
  const s = Math.sign(edge(ax, az, bx, bz) * 0 + (cx - ax) * (bz - az) - (cz - az) * (bx - ax));
  return Math.max(-s * edge(ax, az, bx, bz), -s * edge(bx, bz, cx, cz), -s * edge(cx, cz, ax, az));
};
const halfBeam = x => x > -4 ? 12.5 * Math.sqrt(clamp(1 - Math.pow((x + 4) / 39, 2.3))) : 12.5 - 3.2 * Math.pow((-4 - x) / 30, 2);
const step3 = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const rimAt = x => 10.5 + 6.5 * step3(-x, 12, 15) + 5.5 * step3(-x, 24, 26.5) + 4.5 * step3(x, 17, 21) + Math.max(0, x - 20) * 0.12 + Math.max(0, -x - 10) * 0.06;
export const MASTS = [{ x: -5, top: 69, sails: [[21, 43, 16.5], [46, 60, 12]] }, { x: 17, top: 60, sails: [[23, 40, 14], [43, 53, 10]] }];
const SHROUDS = MASTS.map(m => [-1, 1].flatMap(side => [-5, 0, 5].map(o => [[m.x + o - 3, side * (halfBeam(m.x + o - 3) - 0.6), rimAt(m.x + o - 3)], [m.x - 0.5, side * 0.6, m.top - 15]])));
const STAYS = [[[17, 0, 57], [50, 0, 25.5]], [[-5, 0, 66], [17, 0, 46]], [[-5, 0, 64], [-33, 0, 27]]];

/** Every part takes a point and calls put(distance, material) for each shape in it. */
export function shipParts(R) {
  const rope = { ramp: R.hull, flat: 0.2 };

  // Hull: round sides, a high stern in two steps, a raised bow. `keel` adds the part you only see when she sinks.
  const hull = (p, put, keel = false) => {
    const [x, y, z] = p, Y = Math.abs(y);
    if (z >= 30) return;
    const rim = rimAt(x), belly = keel && z < 0 ? Math.sqrt(clamp(1 - Math.pow(-z / 9, 2.2))) : 1;
    const wide = halfBeam(x) * (0.74 + 0.26 * step3(z, -2, 9)) * belly - Math.max(0, z - 11) * 0.10;
    let long_ = Math.max(x - 34.5 - z * 0.10, -33.5 - z * 0.10 - x);
    if (keel) long_ = Math.max(long_, -9 - z);
    const shell = Math.max((Y - wide) * 0.85, z - rim, long_);
    const hollow = Math.max((Y - wide + 1.5) * 0.85, rim - 3.2 - z, x - 31, -31.5 - z * 0.10 - x);
    const deck = Math.max((Y - wide + 1.2) * 0.85, z - rim + 3.2, long_ + 1.4);
    const seam = ((z + 50) % 2.7) < 0.75, stern = x < -31 - z * 0.06 && Y < 9;
    let mat = { ramp: R.hull, lift: 0.02 + (seam ? -0.15 : 0) };
    if (z < 1.8) mat = { ramp: R.hull, lift: keel && z < 0.6 ? (seam ? -0.24 : -0.12) : -0.24 };   // wet at the waterline
    else if (rim - z < 1.5) mat = { ramp: R.wood, lift: 0.10 };                                 // pale rail
    else if (Math.abs(z - 7.6) < 0.75) mat = { ramp: R.wood, lift: -0.02 };                     // and a rubbing strake
    else if (z > 3.4 && z < 6.1 && Math.abs(((x + 60) % 8) - 4) < 1.25 && Math.abs(x) < 25) mat = { ramp: R.hull, flat: 0.02 };   // gunports
    if (stern && z > 11.5 && z < 16 && Math.abs((Y % 4.4) - 2.2) < 1.35) mat = { ramp: R.amber, flat: 0.74, glow: 0.95 };          // lit cabin windows
    put(Math.max(shell, -hollow), mat);
    put(deck, { ramp: R.wood, lift: -0.06 + (Math.abs((y + 40) % 2.6) < 0.6 ? -0.13 : 0) });
    put(Math.max(Math.abs(x + 1) - 3.4, Y - 3.2, Math.abs(z - 9) - 0.9), { ramp: R.hull, lift: -0.12 });        // cargo hatch
    if (keel) {
      put(Math.max(Math.abs(x + 1) - 33, Y - 0.9, Math.abs(z + 9.2) - 1.5), { ramp: R.hull, lift: -0.2 });      // the keel
      put(Math.max(Math.abs(x + 35.5 + z * 0.06) - 2.2, Y - 0.8, Math.abs(z + 2.5) - 7), { ramp: R.wood, lift: -0.2 });   // and the rudder
    }
  };
  const bowsprit = (p, put) => put(capsule(p, [31, 0, 15], [52, 0, 26], 1.35, 0.7), { ramp: R.wood, lift: 0.02 });

  const masts = MASTS.map((mast, i) => ({
    pole: (p, put) => {
      const [x, y, z] = p;
      put(capsule(p, [mast.x, 0, 5], [mast.x, 0, mast.top], 1.35, 0.75), { ramp: R.wood, lift: -0.04 });
      put(Math.max(Math.hypot(x - mast.x, y) - 2.9 - (z - mast.top + 13) * 0.2, Math.abs(z - mast.top + 12) - 1.7), { ramp: R.wood, lift: (z > mast.top - 11.4 ? 0.1 : -0.06) });   // crow's nest
    },
    // Yards and square sails. u runs forward from the mast and v along the yard, which swings round.
    canvas: ([u, v, z], put) => {
      for (const [z0, z1, w] of mast.sails) {
        put(capsule([u, v, z], [1.6, -w - 1.5, z1 + 0.8], [1.6, w + 1.5, z1 + 0.8], 0.95, 0.95), { ramp: R.wood, lift: 0 });   // yard
        // Canvas full of wind: pinned along the top, bellying out, scooped along the foot
        const up = clamp((z - z0) / (z1 - z0)), spread = w * (1.10 - 0.12 * up), round = Math.cos(clamp(v / spread, -1, 1) * 1.25), foot = z0 + 3.2 * Math.cos(clamp(v / spread, -1, 1) * 1.57);
        const belly = 1.8 + (z1 - z0) * 0.46 * Math.sin(Math.PI * Math.pow(1 - up, 0.8) * 0.82 + 0.06) * round;
        const cloth = Math.max(Math.abs(u - belly) * 0.55 - 0.55, (Math.abs(v) - spread) * 0.9, foot - z, z - z1);
        put(cloth, { ramp: R.canvas, lift: 0.03 + up * 0.05 + (Math.abs(((v + 42) % 7) - 3.5) > 3.1 ? -0.09 : 0) + (Math.abs(up - 0.62) < 0.035 ? -0.08 : 0) });
      }
    },
    // Streaming ahead on the same wind that fills the sails
    pennant: ([x, y, z], put) => {
      const f = x - mast.x, wave = Math.sin(f * 0.6) * 1.1;
      put(Math.max(Math.abs(y - wave) - 0.6, -f, f - 10, Math.abs(z - mast.top + 2.2) - 2.1 * (1 - f / 11)), { ramp: R.red, lift: 0.12 });
    },
    shrouds: (p, put) => { for (const [a, b] of SHROUDS[i]) put(capsule(p, a, b, 0.42, 0.36), rope); },
  }));

  const curve = z => Math.sin(clamp((z - 18) / 28) * Math.PI) * 2.2;
  const jib = ([x, y, z], put) => put(Math.max(tri(x, z, [48, 25.5], [22, 19], [19.5, 48]), Math.abs(y - curve(z)) * 0.8 - 0.6), { ramp: R.canvas, lift: 0.02 + (((x * 0.6 + z + 60) % 7) < 0.8 ? -0.08 : 0) });
  const spanker = (p, put) => {
    const [x, y, z] = p;
    put(Math.max(tri(x, z, [-7, 25], [-34, 31], [-8, 53]), Math.abs(y - curve(z)) * 0.8 - 0.6), { ramp: R.canvas, lift: 0 + (((z - x * 0.4 + 60) % 7) < 0.8 ? -0.08 : 0) });
    put(capsule(p, [-7, 0, 24], [-36, 0, 30], 0.9, 0.7), { ramp: R.wood });
  };
  const stay = n => (p, put) => put(capsule(p, STAYS[n][0], STAYS[n][1], 0.38, 0.38), rope);
  const lantern = (p, put) => {
    put(capsule(p, [-34, 0, 22], [-37, 0, 29], 0.7, 0.6), { ramp: R.wood });
    put(sphere(p, [-37.5, 0, 31], 2.1), { ramp: R.gold, flat: 0.86, glow: 1 });
  };
  return { hull, bowsprit, masts, jib, spanker, stay, lantern };
}

/** The whole ship afloat, heading `a`, as one shape to draw. */
export function shipAfloat(R, a) {
  const part = shipParts(R), c = Math.cos(a), s = Math.sin(a);
  const swing = -0.58 * c, bc = Math.cos(swing), bs = Math.sin(swing);       // the yards swing round as she changes course
  return q => {
    const p = [q[0] * c + q[1] * s, -q[0] * s + q[1] * c, q[2]];
    let d = 1e9, m = null;
    const put = (dist, mat) => { if (dist < d) { d = dist; m = mat; } };
    part.hull(p, put); part.bowsprit(p, put);
    part.masts.forEach((mast, i) => {
      const dx = p[0] - MASTS[i].x;
      mast.pole(p, put); mast.canvas([dx * bc - p[1] * bs, dx * bs + p[1] * bc, p[2]], put); mast.pennant(p, put);
    });
    part.jib(p, put); part.spanker(p, put);
    for (const mast of part.masts) mast.shrouds(p, put);
    for (let n = 0; n < 3; n++) part.stay(n)(p, put);
    part.lantern(p, put);
    return [d, m];
  };
}

/** The same ship as points on its surface, sorted into pieces that move together. */
export function shipPoints(R) {
  const part = shipParts(R), [main, fore] = part.masts;
  const all = (...fs) => (p, put) => { for (const f of fs) f(p, put); };
  const box = (x, y, z, mat) => (p, put) => put(Math.max(Math.abs(p[0]) - x, Math.abs(p[1]) - y, Math.abs(p[2]) - z), mat(p));
  const pieces = {
    hull: [all((p, put) => part.hull(p, put, true), part.bowsprit, part.lantern), [-42, 54], [-15, 15], [-12, 34]],
    main: [all(main.pole, main.shrouds, part.spanker, part.stay(2)), [-40, 14], [-14, 14], [4, 72]],
    mainSails: [main.canvas, [-4, 18], [-22, 22], [18, 64]],                                  // these two are measured from their mast
    fore: [all(fore.pole, fore.shrouds, part.jib, part.stay(0), part.stay(1)), [-8, 53], [-14, 14], [4, 69]],
    foreSails: [fore.canvas, [-4, 16], [-18, 18], [20, 56]],
    // Pennants, measured from the masthead, so they can stream whichever way the wind blows
    mainFlag: [(p, put) => main.pennant([p[0] + MASTS[0].x, p[1], p[2] + MASTS[0].top - 2.2], put), [-1, 12], [-3, 3], [-3, 3]],
    foreFlag: [(p, put) => fore.pennant([p[0] + MASTS[1].x, p[1], p[2] + MASTS[1].top - 2.2], put), [-1, 12], [-3, 3], [-3, 3]],
    // Things that float away
    plank: [box(7, 1.5, 0.7, p => ({ ramp: R.wood, lift: Math.abs(p[0]) > 5.6 ? -0.1 : 0.02 })), [-9, 9], [-3, 3], [-2, 2]],
    barrel: [([x, y, z], put) => put(Math.max(Math.hypot(y, z) - 3.1 - 0.7 * Math.cos(x * 0.42), Math.abs(x) - 4), { ramp: Math.abs(Math.abs(x) - 2.4) < 0.5 ? R.stone : R.wood, lift: Math.abs(Math.abs(x) - 2.4) < 0.5 ? -0.2 : 0 }), [-6, 6], [-5, 5], [-5, 5]],
    crate: [box(3.4, 3.4, 3.4, ([x, y, z]) => ({ ramp: R.wood, lift: [x, y, z].filter(v => Math.abs(v) > 2.4).length > 1 ? 0.06 : -0.12 })), [-5, 5], [-5, 5], [-5, 5]],
  };
  const ramps = [...new Set([R.hull, R.wood, R.canvas, R.red, R.gold, R.amber, R.stone])];
  const STEP = 0.62, counts = {}, planes = Array.from({ length: 7 }, () => []);
  for (const [name, [map, X, Y, Z]] of Object.entries(pieces)) {
    const at = (x, y, z) => { let d = 1e9, m = null; map([x, y, z], (dist, mat) => { if (dist < d) { d = dist; m = mat; } }); return [d, m]; };
    const before = planes[0].length, seen = new Set();
    for (let z = Z[0]; z <= Z[1]; z += STEP) for (let y = Y[0]; y <= Y[1]; y += STEP) for (let x = X[0]; x <= X[1]; x += STEP) {
      const d0 = at(x, y, z)[0];
      if (Math.abs(d0) > STEP) continue;
      let p = [x, y, z], n = [0, 0, 1];
      for (let k = 0; k < 3; k++) {                  // walk onto the surface
        const e = 0.3, D = at(...p)[0], g = [at(p[0]+e,p[1],p[2])[0] - at(p[0]-e,p[1],p[2])[0], at(p[0],p[1]+e,p[2])[0] - at(p[0],p[1]-e,p[2])[0], at(p[0],p[1],p[2]+e)[0] - at(p[0],p[1],p[2]-e)[0]].map(v => v / (2 * e));
        const l2 = g[0]**2 + g[1]**2 + g[2]**2 || 1, l = Math.sqrt(l2);
        n = g.map(v => v / l); p = p.map((v, i) => v - g[i] * D / l2);
      }
      const [d, m] = at(...p);
      if (Math.abs(d) > 0.12 || Math.hypot(p[0]-x, p[1]-y, p[2]-z) > STEP) continue;
      const q = [Math.round((p[0] + 46) / 0.4), Math.round((p[1] + 25.6) / 0.2), Math.round((p[2] + 14) / 0.35)];
      if (seen.has(q.join())) continue;
      seen.add(q.join());
      const ao = clamp(at(p[0] + n[0]*1.35, p[1] + n[1]*1.35, p[2] + n[2]*1.35)[0] / 1.35, 0.2, 1);
      const tone = m.flat !== undefined ? Math.round(m.flat * 100) : Math.round((m.lift ?? 0) * 50 + 16) * 8 + Math.round(ao * 7);
      const flags = ramps.indexOf(m.ramp) | (m.flat !== undefined ? 16 : 0) | (m.glow ? 32 : 0) | (n[2] < 0 ? 64 : 0);
      [...q, Math.round(n[0] * 15 + 16), Math.round(n[1] * 15 + 16), tone, flags].forEach((v, i) => planes[i].push(v));
    }
    counts[name] = planes[0].length - before;
  }
  return { counts, ramps, bytes: Uint8Array.from(planes.flat()) };
}
