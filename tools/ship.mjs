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
// ---------- A small open ship ----------
// A twenty-oared ship of the heroes, open and light: planked brown sides with a woven red-and-white band below a
// light rail, benches with a gangway down the middle, a long low beak at the bow, a small scroll curling in at the
// stern, one steering oar, oars stowed along the benches, one mast, and a sail of four panels that each fill
// on their own. It is drawn at full size here and shrunk by SCALE everywhere it is used.
export const SCALE = 0.6;
const BOW = 34, STERN = -33;
const halfBeam = x => x >= 0 ? 7.6 * Math.sqrt(clamp(1 - Math.pow(x / BOW, 2.2))) : 7.6 * Math.sqrt(clamp(1 - Math.pow(-x / -STERN, 2.4)));
const step3 = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const rimAt = x => 6.0 + 2.2 * step3(x, 20, 33) + 2.6 * step3(-x, 20, 32);
export const MAST = { x: -1, top: 50 }, SAIL = { z0: 16, z1: 44, w: 20 };
const STAYS = [[[MAST.x, 0, MAST.top - 2], [BOW - 1, 0, 9]], [[MAST.x, 0, MAST.top - 2], [STERN + 2, 0, 9]]];
// The sternpost: up, back a little, and curling forward into a small scroll
const POST = [[STERN + 1, 0, 6], [STERN - 1.2, 0, 10.5], [STERN - 1.8, 0, 14.5], [STERN - 0.9, 0, 17.6], [STERN + 0.9, 0, 18.1], [STERN + 1.8, 0, 16.6], [STERN + 1.1, 0, 15.3]];

/** Every part takes a point and calls put(distance, material) for each shape in it. */
export function shipParts(R) {
  const rope = { ramp: R.hull, flat: 0.2 };

  // Hull: open, with benches across it and a gangway along it. `keel` adds the part you only see when she sinks.
  const hull = (p, put, keel = false) => {
    const [x, y, z] = p, Y = Math.abs(y);
    if (z >= 26) return;
    const rim = rimAt(x), belly = keel && z < 0 ? Math.sqrt(clamp(1 - Math.pow(-z / 6, 2.2))) : 1;
    const wide = halfBeam(x) * (0.7 + 0.3 * step3(z, -2, 5)) * belly;
    let long_ = Math.max(x - BOW - z * 0.05, STERN - z * 0.12 - x);
    if (keel) long_ = Math.max(long_, -6 - z);
    const shell = Math.max((Y - wide) * 0.85, z - rim, long_);
    const hollow = Math.max((Y - wide + 1.0) * 0.85, 2.2 - z, long_ + 1.8);
    const plank = ((z + 50) % 1.6) < 0.4;
    let mat = { ramp: R.hull, lift: 0.04 + (plank ? -0.12 : 0) };
    if (z < 1.2) mat = { ramp: R.hull, lift: -0.22 };                                          // wet at the waterline
    else if (rim - z < 0.8) mat = { ramp: R.wood, lift: 0.08 };                                // the top of the side
    else if (rim - z > 1.4 && rim - z < 2.8) {                                                 // the woven band: red and white
      const weave = Math.abs((((x + z * 1.2) % 2.4) + 2.4) % 2.4 - 1.2) < 0.45 !== Math.abs((((x - z * 1.2) % 2.4) + 2.4) % 2.4 - 1.2) < 0.45;
      mat = weave ? { ramp: R.linen, lift: 0.06 } : { ramp: R.red, lift: -0.06 };
    }
    put(Math.max(shell, -hollow), mat);
    put(Math.max((Y - wide + 1.0) * 0.85, Math.abs(z - 2.4) - 0.5, long_ + 1.6), { ramp: R.hull, lift: -0.08 });      // the bottom boards
    // Benches, thin and plain, and the gangway over them down the middle
    const k = Math.round((x + 18) / 4.2), bx = -18 + clamp(k, 0, 9) * 4.2;
    put(Math.max(Math.abs(x - bx) - 0.55, Y - wide + 0.5, Math.abs(z - rim + 1.8) - 0.35), { ramp: R.wood, lift: -0.02 });
    put(Math.max(Math.abs(x - 1) - 26, Y - 1.1, Math.abs(z - rim + 1.2) - 0.3), { ramp: R.wood, lift: 0.1 });
    // A light rail on short posts, standing just inside the sides
    if (x > STERN + 5 && x < BOW - 5) {
      const railY = wide - 0.5;
      put(Math.max(Math.abs(Y - railY) - 0.3, Math.abs(z - rim - 2.2) - 0.3), { ramp: R.wood, lift: 0.1 });
      const post = (((x + 60) % 3.4) + 3.4) % 3.4 - 1.7;
      put(Math.max(Math.abs(Y - railY) - 0.28, Math.abs(post) - 0.28, Math.abs(z - rim - 1.1) - 1.1), { ramp: R.hull, lift: 0 });
    }
    // Oars, stowed: lying along the benches on each side, blades aft
    for (const s of [-1, 1]) for (const o of [0, 1]) {
      const yy = s * (3.6 + o * 1.1), zz = rim - 1.2 + o * 0.5;
      put(capsule(p, [16 - o * 3, yy, zz], [-15 - o * 3, yy, zz], 0.3, 0.3), { ramp: R.oar, lift: 0.04 });
      put(capsule(p, [-14 - o * 3, yy, zz], [-19 - o * 3, yy, zz], 0.75, 0.75), { ramp: R.oar, lift: -0.04 });
    }
    // One steering oar, on the right quarter
    put(capsule(p, [STERN + 6, 5.4, 9], [STERN - 2, 7.6, -1.5], 0.5, 0.5), { ramp: R.wood, lift: -0.04 });
    put(capsule(p, [STERN, 7.2, 1.2], [STERN - 2.4, 7.7, -2.2], 1.2, 1.0), { ramp: R.oar, lift: -0.04 });
    // The scroll at the stern
    for (let n = 0; n + 1 < POST.length; n++) put(capsule(p, POST[n], POST[n + 1], 1.25 - n * 0.1, 1.15 - n * 0.1), { ramp: R.hull, lift: 0.06 });
    // The beak: the stem sweeps forward and down into a long low point, tipped with bronze
    put(capsule(p, [BOW - 2, 0, 7.5], [BOW + 9, 0, 1.0], 1.7, 0.55), { ramp: R.hull, lift: 0.04 });
    put(sphere(p, [BOW + 9.6, 0, 0.8], 0.95), { ramp: R.gold, lift: 0.0 });
    if (keel) put(Math.max(Math.abs(x - 1) - 32, Y - 0.8, Math.abs(z + 6.2) - 1.2), { ramp: R.hull, lift: -0.3 });      // the keel
  };

  const mast = {
    pole: (p, put) => put(capsule(p, [MAST.x, 0, 2.4], [MAST.x, 0, MAST.top], 1.0, 0.7), { ramp: R.wood, lift: -0.04 }),
    // The yard and the sail. u runs forward from the mast and v along the yard, which swings round.
    canvas: ([u, v, z], put) => {
      const { z0, z1, w } = SAIL;
      put(capsule([u, v, z], [1.2, -w - 1.6, z1 + 0.7], [1.2, w + 1.6, z1 + 0.7], 0.8, 0.8), { ramp: R.wood, lift: 0 });
      // Four panels, laced to the yard side by side, each filling with wind on its own and loose at the foot
      const panel = w / 2, i = clamp(Math.floor((v + w) / panel), 0, 3), mid = -w + (i + 0.5) * panel, half = panel * 0.47;
      const across = clamp((v - mid) / half, -1, 1), up = clamp((z - z0) / (z1 - z0));
      const round = Math.cos(across * 1.3), foot = z0 + 3.4 * (1 - round) + (i % 2) * 0.8;
      const belly = 1.4 + (z1 - z0) * 0.30 * Math.sin(Math.PI * Math.pow(1 - up, 0.75) * 0.85 + 0.05) * round;
      const cloth = Math.max(Math.abs(u - belly) * 0.55 - 0.5, (Math.abs(v - mid) - half) * 0.9, foot - z, z - z1);
      put(cloth, { ramp: R.linen, lift: 0.0 + up * 0.04 + across * across * -0.06 });
    },
    // A streamer at the masthead, on the same wind that fills the sail
    pennant: ([x, y, z], put) => {
      const f = x - MAST.x, wave = Math.sin(f * 0.6) * 1.1;
      put(Math.max(Math.abs(y - wave) - 0.5, -f, f - 12, Math.abs(z - MAST.top + 2.2) - 1.6 * (1 - f / 13)), { ramp: R.red, lift: 0.12 });
    },
  };
  const stay = n => (p, put) => put(capsule(p, STAYS[n][0], STAYS[n][1], 0.32, 0.32), rope);
  // A small fire pot at the stern, for the lamp at night
  const lantern = (p, put) => {
    put(capsule(p, [STERN + 6, 0, 4], [STERN + 6, 0, 7.5], 0.7, 1.3), { ramp: R.gold, lift: -0.1 });
    put(sphere(p, [STERN + 6, 0, 8.7], 1.5), { ramp: R.amber, flat: 0.86, glow: 1 });
  };
  return { hull, mast, stay, lantern };
}

/** A shape drawn at full size, shrunk to SCALE. */
const shrink = f => (p, put) => f([p[0] / SCALE, p[1] / SCALE, p[2] / SCALE], (d, m) => put(d * SCALE, m));

/** The whole ship afloat, heading `a`, as one shape to draw. */
export function shipAfloat(R, a) {
  const part = shipParts(R), c = Math.cos(a), s = Math.sin(a);
  const swing = -0.58 * c, bc = Math.cos(swing), bs = Math.sin(swing);       // the yard swings round as she changes course
  const whole = shrink((p, put) => {
    part.hull(p, put);
    const dx = p[0] - MAST.x;
    part.mast.pole(p, put); part.mast.canvas([dx * bc - p[1] * bs, dx * bs + p[1] * bc, p[2]], put); part.mast.pennant(p, put);
    part.stay(0)(p, put); part.stay(1)(p, put);
    part.lantern(p, put);
  });
  return q => {
    const p = [q[0] * c + q[1] * s, -q[0] * s + q[1] * c, q[2]];
    let d = 1e9, m = null;
    whole(p, (dist, mat) => { if (dist < d) { d = dist; m = mat; } });
    return [d, m];
  };
}

/** A clay jar lying on its side along x: pointed foot, round belly, narrow neck, a lip, and a dark painted band. */
const jar = (k, R) => ([x, y, z], put) => {
  const X = x / k, r = X < -4.6 ? 0.9 * (X + 6.4) / 1.8 : X < 3.4 ? 3.3 * Math.sin(Math.PI * (X + 4.6) / 8.4) ** 0.55 + 0.6 : X < 5.6 ? 1.05 : 1.45;
  put(Math.max(Math.hypot(y, z) - r * k, Math.abs(x) - 6.4 * k), { ramp: R.clay, lift: Math.abs(X + 0.4) < 0.9 ? -0.3 : 0.02 });
  for (const s of [-1, 1]) put(capsule([x, y, z], [3.6 * k, s * 1.2 * k, 0], [1.4 * k, s * 2.8 * k, 0], 0.45 * k, 0.45 * k), { ramp: R.clay, lift: -0.06 });   // handles
};

/** The same ship as points on its surface, sorted into pieces that move together. */
export function shipPoints(R) {
  const part = shipParts(R), main = part.mast, none = () => {};
  const all = (...fs) => (p, put) => { for (const f of fs) f(p, put); };
  const box = (x, y, z, mat) => (p, put) => put(Math.max(Math.abs(p[0]) - x, Math.abs(p[1]) - y, Math.abs(p[2]) - z), mat(p));
  const pieces = {
    // The ship's own pieces are drawn at full size and shrunk; the boxes are in shrunk measure
    hull: [shrink(all((p, put) => part.hull(p, put, true), part.lantern)), [-45 * SCALE, 46 * SCALE], [-10 * SCALE, 10 * SCALE], [-9 * SCALE, 21 * SCALE]],
    main: [shrink(all(main.pole, part.stay(0), part.stay(1))), [-32 * SCALE, 34 * SCALE], [-3 * SCALE, 3 * SCALE], [2 * SCALE, 52 * SCALE]],
    mainSails: [shrink(main.canvas), [-3 * SCALE, 14 * SCALE], [-24 * SCALE, 24 * SCALE], [14 * SCALE, 47 * SCALE]],        // measured from the mast
    // One mast only: the second set of pieces stays empty
    fore: [none, [0, 0], [0, 0], [0, 0]],
    foreSails: [none, [0, 0], [0, 0], [0, 0]],
    // The streamer, measured from the masthead, so it can stream whichever way the wind blows
    mainFlag: [shrink((p, put) => main.pennant([p[0] + MAST.x, p[1], p[2] + MAST.top - 2.2], put)), [-1, 14 * SCALE], [-3, 3], [-3, 3]],
    foreFlag: [none, [0, 0], [0, 0], [0, 0]],
    // Things that float away
    plank: [box(5, 1.1, 0.5, p => ({ ramp: R.wood, lift: Math.abs(p[0]) > 5.6 ? -0.1 : 0.02 })), [-9, 9], [-3, 3], [-2, 2]],
    // Amphorae: tall wine jars with a pointed foot, and a squat oil jar. (Named as before, for the game's sake.)
    barrel: [jar(0.8, R), [-7, 7], [-4, 4], [-4, 4]],
    crate: [jar(0.62, R), [-6, 6], [-4, 4], [-4, 4]],
  };
  const ramps = [...new Set([R.pitch, R.wood, R.linen, R.red, R.gold, R.amber, R.stone, R.hull, R.clay, R.oar])];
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
