// Draws the creature as a solid 3D body bent along its spine. A ribbon is laid
// over the spine, and for every pixel the shader looks down through the shape
// from the game's camera angle until it hits something. Armour, barbs, light
// and shadow all come from that shape, so they hold up in any direction.

import { Buffer, BufferUsage, Geometry, Mesh, Shader } from 'pixi.js';
import { backbone, BODY, type Beast } from '../sim/beast';

const STEPS = 150;                // slices along the body

const SPARE = 30;                 // extra ribbon past the nose and tail
const MIDDLE = 22;                // height, in art pixels, that sits exactly on the spine
const room = (s: number) => 76 - 34 * Math.max(0, Math.min(1, (s - 230) / 260));   // half the width of the ribbon

const VERTEX = `#version 300 es
in vec2 aPosition;
in vec4 aBody;          // distance from snout, distance from spine, direction
in float aShow;
out vec4 vBody;
out float vShow;
uniform vec2 uView;
void main() {
  vBody = aBody; vShow = aShow;
  gl_Position = vec4(aPosition / uView * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec4 vBody;
in float vShow;
out vec4 color;
uniform float uAlpha;
uniform float uTime;
uniform float uDark;     // 0 in full sun, 1 in the dead of night
uniform float uShadow;
uniform vec3 uWater;     // what the water above does to its colours

const float END = ${BODY.toFixed(1)};

float key(float s, float a, float b, float from, float to) { return mix(from, to, smoothstep(a, b, s)); }

// Half the width of the body: a broad flat skull, thick shoulders, then a very long taper
float girth(float s) {
  if (s < 12.0) return 15.0 * sqrt(max(0.0, 1.0 - (1.0 - s / 12.0) * (1.0 - s / 12.0)));
  if (s < 62.0) return key(s, 12.0, 62.0, 15.0, 31.0);
  if (s < 100.0) return key(s, 62.0, 100.0, 31.0, 24.0);
  if (s < 170.0) return key(s, 100.0, 170.0, 24.0, 33.0);
  return 33.0 * pow(max(0.0, 1.0 - (s - 170.0) / (END - 170.0)), 0.85) + 0.8;
}
const float BAND = 24.0, MID = ${MIDDLE.toFixed(1)};

// Height of the back above the belly line. This is the sculpture.
float back(float s, float d) {
  float w = girth(s), e = abs(d), v = e / w;
  if (v >= 1.0 || s < 0.0 || s > END) return -1.0;
  float dome = w * (s < 74.0 ? mix(0.62, 0.86, smoothstep(40.0, 74.0, s)) : 0.86) * sqrt(1.0 - v * v), h = dome, size = min(1.0, w / 24.0);
  if (s > 74.0) {
    // Each plate swells up from under the one in front and ends in a hard lip
    float at = fract((s - e * 0.42) / BAND);
    h += size * (at < 0.90 ? 4.6 * at - 0.6 : -3.6) * (1.0 - v * v * 0.4);
    h += size * 3.4 * exp(-pow((e - w * 0.60) / 3.0, 2.0)) * smoothstep(0.1, 0.8, at);      // a knuckle on each side
    h += size * 2.4 * exp(-e * e / 10.0);                                                  // the keel its spikes grow from
    h += size * 0.45 * (fract(sin(dot(floor(vec2(s / 4.0, d / 4.0)), vec2(12.99, 78.23))) * 43758.5) - 0.5);
  } else {
    h += 6.0 * exp(-pow((e - mix(5.0, 17.0, s / 74.0)) / 3.6, 2.0)) * smoothstep(8.0, 34.0, s);   // bony ridges over the eyes
    h -= 4.0 * exp(-e * e / 5.0) * smoothstep(14.0, 30.0, s);                                     // the split down the skull
    h -= 5.0 * exp(-(pow((s - 36.0) / 6.0, 2.0) + pow((e - 18.5) / 4.0, 2.0)));                   // eye sockets
  }
  return max(h, 0.0);
}
// A tapering limb from a to b, at height z. Returns how deep inside it we are, with the way out in "away".
float limb(vec3 p, vec3 a, vec3 b, float ra, float rb, inout vec3 away) {
  vec3 q = b - a; float t = clamp(dot(p - a, q) / dot(q, q), 0.0, 1.0);
  vec3 o = p - a - q * t; float in_ = mix(ra, rb, t) - length(o);
  if (in_ > 0.0) away = o;
  return in_;
}
float noise1(float n) { return fract(sin(n * 91.7) * 47.3); }

// Barbs, horns and teeth. Returns 1 for horn, 2 for tooth, 0 for nothing.
int limbs(float s, float d, float z, out vec3 away) {
  vec3 p = vec3(s, abs(d), z); float w = girth(clamp(s, 0.0, END));
  away = vec3(0.0);
  if (p.y < w * 0.55 || p.y > w + 30.0 || z > w + 8.0) return 0;
  if (s > 78.0) {
    float n = floor((s - w * 0.42) / BAND), size = smoothstep(END, 150.0, s);
    for (int i = 0; i < 2; i++) {
      float m = n - float(i), r = (m + 0.5) * BAND + w * 0.42, long_ = (11.0 + 15.0 * noise1(m)) * (0.35 + 0.65 * size), g = girth(r);
      if (r < 78.0 || r > END - 14.0) continue;
      if (limb(p, vec3(r, g - 5.0, g * 0.30), vec3(r + long_ * 1.05, g + long_, g * 0.30 + long_ * 0.35), 5.2 * (0.45 + 0.55 * size), 0.5, away) > 0.0) return 1;
    }
  }
  if (s > 36.0 && s < 106.0) {
    if (limb(p, vec3(54.0, 24.0, 12.0), vec3(100.0, 47.0, 27.0), 6.0, 0.6, away) > 0.0) return 1;
    if (limb(p, vec3(44.0, 24.0, 7.0), vec3(72.0, 40.0, 13.0), 4.2, 0.5, away) > 0.0) return 1;
  }
  if (s > 4.0 && s < 54.0) {
    float n = floor(s / 6.0), r = (n + 0.5) * 6.0, long_ = 3.5 + 4.5 * noise1(n + 3.0), g = girth(r);
    if (limb(p, vec3(r, g - 2.0, 4.0), vec3(r + 1.0, g + long_, 1.0), 2.0, 0.4, away) > 0.0) return 2;
  }
  return 0;
}

// Colours from shadow to highlight, in full sun and in the dark
const vec3 DAY[7] = vec3[7](vec3(0.012, 0.028, 0.060), vec3(0.028, 0.062, 0.110), vec3(0.050, 0.108, 0.170), vec3(0.082, 0.170, 0.240), vec3(0.135, 0.255, 0.325), vec3(0.240, 0.385, 0.440), vec3(0.560, 0.700, 0.710));
const vec3 NIGHT[7] = vec3[7](vec3(0.010, 0.008, 0.030), vec3(0.030, 0.025, 0.075), vec3(0.065, 0.055, 0.145), vec3(0.120, 0.105, 0.240), vec3(0.200, 0.185, 0.360), vec3(0.330, 0.320, 0.520), vec3(0.560, 0.580, 0.760));

void main() {
  vec2 dir = normalize(vBody.zw), side = vec2(-dir.y, dir.x);
  if (uShadow > 0.5) {
    if (vBody.x < 0.0 || vBody.x > END || abs(vBody.y) > girth(vBody.x)) discard;
    color = vec4(0.07, 0.36, 0.45, 1.0) * 0.5 * uAlpha * vShow; return;
  }

  // Look down into the shape. Higher things appear further up the screen, so as
  // we go down, the spot on the body we are looking at slides along with us.
  // Start just above the tallest thing nearby, take double steps, then step back once to land exactly.
  float s = 0.0, d = 0.0, tall = girth(clamp(vBody.x, 0.0, END)); int hit = 0; vec3 away;
  if (abs(vBody.y) > tall + 46.0) discard;
  float z = min(40.0, tall * 1.1 + 12.0);
  for (int i = 0; i < 22 && z > -2.0; i++, z -= 2.0) {
    for (int fine = 0; fine < 2; fine++) {
      float at = z + (fine == 0 ? 0.0 : 1.0), slide = (at - MID) * 0.85;
      float s2 = vBody.x - dir.y * slide, d2 = vBody.y + side.y * slide; vec3 a2;
      int found = back(s2, d2) >= max(at, 0.0) ? 3 : limbs(s2, d2, at, a2);
      if (found == 0) break;
      hit = found; s = s2; d = d2; away = a2;
      if (fine == 1) z = at;
    }
    if (hit > 0) break;
  }
  if (hit == 0) discard;

  // Which way the surface faces
  vec3 n;
  if (hit == 3) {
    float hs = back(s + 1.0, d) - back(s - 1.0, d), hd = back(s, d + 1.0) - back(s, d - 1.0);
    n = normalize(vec3(dir * clamp(hs, -5.0, 5.0) * 0.5 - side * clamp(hd, -7.0, 7.0) * 0.5, 1.0));
  } else n = normalize(vec3(-dir * away.x + side * away.y * sign(d), away.z) + vec3(0.0, 0.0, 0.001));

  vec3 sun = normalize(vec3(-0.58, -0.34, 0.74));
  float lit = max(0.0, dot(n, sun));
  // Does anything on its own back stand between here and the sun?
  float shade = 1.0;
  for (int i = 1; i < 5; i++) {
    float t = float(i) * 3.4; vec2 step_ = sun.xy / sun.z * t;
    if (back(s - dot(step_, dir), d + dot(step_, side)) > max(z, 0.0) + t + 0.8) { shade = 0.35; break; }
  }
  float low = clamp(z / 26.0, 0.0, 1.0);
  float tone = 0.25 + lit * shade * 4.3 + low * 0.9 - (1.0 - n.z) * 0.8;
  float gloss = pow(max(0.0, dot(n, normalize(sun + vec3(0.0, 0.5, 0.7)))), 38.0) * shade;
  if (gloss > 0.55) tone += 2.0; else if (gloss > 0.25) tone += 1.0;                    // wet shine

  float e = abs(d), gap = 0.0;
  bool glows = false;
  if (hit == 3 && s > 74.0) {
    float at = fract((s - e * 0.42) / BAND);
    if (at >= 0.90) { tone = min(tone, 0.6); gap = 1.0; }
  }
  int k = int(clamp(tone, 0.0, 6.0));
  vec3 c = mix(DAY[k], NIGHT[k], smoothstep(0.1, 0.8, uDark));
  if (hit == 1) c = mix(c, c * 1.25 + vec3(0.02), step(1.0, tone));
  if (hit == 2) c = mix(vec3(0.30, 0.33, 0.32), vec3(0.86, 0.86, 0.76), clamp(tone / 4.0, 0.0, 1.0));
  c += vec3(0.00, 0.10, 0.14) * max(0.0, n.y) * (1.0 - low) * (1.0 - uDark);             // light coming back up from the water

  // After dark, something burns between the plates
  float burn = smoothstep(0.30, 0.75, uDark) * (0.75 + 0.25 * sin(uTime * 1.7 - s * 0.030));
  if (gap > 0.5 && girth(s) > 5.0 && e < girth(s) * 0.82 && noise1(floor(s / BAND) + floor(d / 5.0) * 7.0) < burn) { c = vec3(1.0, 0.20, 0.06); glows = true; }

  // Four small eyes, set deep
  if (hit == 3) {
    float eyes = min(length(vec2((s - 36.0) * 0.6, e - 17.5)) - 2.1, length(vec2((s - 47.0) * 0.7, e - 21.5)) - 1.3);
    if (eyes < 0.0) { c = mix(vec3(0.90, 0.97, 0.80), vec3(1.0, 0.30, 0.08), smoothstep(0.3, 0.8, uDark)); glows = true; }
    else if (eyes < 1.4) c = DAY[0];
  }
  color = vec4(c * (glows ? vec3(1.0) : uWater) * uAlpha, uAlpha);
}`;

export class BeastView {
  readonly skin: Mesh<Geometry, Shader>;
  readonly shadow: Mesh<Geometry, Shader>;
  private position = [new Float32Array(STEPS * 4), new Float32Array(STEPS * 4)];
  private body = new Float32Array(STEPS * 8);
  private show = new Float32Array(STEPS * 2);

  constructor() {
    [this.skin, this.shadow] = [0, 1].map(n => {
      const index = new Uint32Array((STEPS - 1) * 6);
      for (let i = 0; i < STEPS - 1; i++) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
      const buffer = (data: Float32Array) => new Buffer({ data, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
      const geometry = new Geometry({
        attributes: {
          aPosition: { buffer: buffer(this.position[n]), format: 'float32x2' },
          aBody: { buffer: buffer(this.body), format: 'float32x4' },
          aShow: { buffer: buffer(this.show), format: 'float32' },
        },
        indexBuffer: index,
      });
      const shader = Shader.from({
        gl: { vertex: VERTEX, fragment: FRAGMENT },
        resources: { params: {
          uView: { value: new Float32Array(2), type: 'vec2<f32>' }, uAlpha: { value: 1, type: 'f32' }, uTime: { value: 0, type: 'f32' }, uDark: { value: 0, type: 'f32' },
          uShadow: { value: n, type: 'f32' }, uWater: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
        } },
      });
      const mesh = new Mesh({ geometry, shader: shader as never }) as unknown as Mesh<Geometry, Shader>;
      mesh.visible = false;
      return mesh;
    });
  }

  hide() { this.skin.visible = this.shadow.visible = false; }

  /** `floor(x, y)`: is there a sea floor here for a shadow to fall on? Returns points along the spine. */
  lay(m: Beast, between: number, art: number, left: number, top: number, w: number, h: number, time: number, sun: number, floor: (x: number, y: number) => boolean): [number, number][] {
    const points: [number, number][] = [];
    let dirX = Math.cos(m.heading), dirY = Math.sin(m.heading);
    for (let n = 0; n < STEPS; n++) {
      const [x, y] = backbone(m, n / (STEPS - 1) * BODY, time, between);
      points.push([x * art, y * art]);
    }
    for (let n = 0; n < STEPS; n++) {
      const a = points[Math.max(0, n - 1)], b = points[Math.min(STEPS - 1, n + 1)], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (d > 0.5) { dirX = (a[0] - b[0]) / d; dirY = (a[1] - b[1]) / d; }
      const past = n === 0 ? SPARE : n === STEPS - 1 ? -SPARE : 0, s = n / (STEPS - 1) * BODY - past;
      const x = points[n][0] + dirX * past, y = points[n][1] + dirY * past, r = room(s), shown = floor(x + 16, y + 30) ? 1 : 0;
      for (const k of [0, 1]) {
        const q = k ? r : -r, X = x - dirY * q - left, Y = y + dirX * q - top, v = n * 2 + k;
        this.position[0][v * 2] = X; this.position[0][v * 2 + 1] = Y;
        this.position[1][v * 2] = X + 16; this.position[1][v * 2 + 1] = Y + 30;
        this.body.set([s, q, dirX, dirY], v * 4);
        this.show[v] = shown;
      }
    }
    // By day there are a few metres of water between it and the sun
    const water = [1 - 0.30 * sun, 1 - 0.06 * sun, 1 + 0.06 * sun];
    for (const mesh of [this.skin, this.shadow]) {
      for (const name of ['aPosition', 'aBody', 'aShow']) mesh.geometry.getBuffer(name).update();
      const u = (mesh.shader!.resources as { params: { uniforms: Record<string, unknown> } }).params.uniforms;
      (u.uView as Float32Array).set([w, h]); (u.uWater as Float32Array).set(water);
      u.uTime = time; u.uDark = 1 - sun; u.uAlpha = 1;
      mesh.visible = true;
    }
    return points;
  }
}
