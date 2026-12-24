import { SWELL_WAVES } from '../sim/sea';
import { SHALLOW } from '../sim/world';
// How far up the beach a wave runs, in elevation per sim pixel of crest height: a storm crest reaches half a tile up
const RUNUP = '0.003';
// The programs that run on the graphics card.

const HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 color;
`;

export const FULLSCREEN = `#version 300 es
in vec2 aPosition;
out vec2 vUv;
uniform float uFlip;
void main() {
  vUv = aPosition;
  if (uFlip > 0.5) vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPosition * 2.0 - 1.0, 0.0, 1.0);
}`;

// The wave equation, h_tt = c^2 * laplacian(h), one step per game update.
// Shores are walls with zero flux (Neumann), so ripples bounce off islands.
// Red: height now. Green: height one step ago. Blue: how excited the glowing plankton is.
export const WAVES = HEAD + `
uniform sampler2D uPrev;
uniform sampler2D uField;
uniform vec2 uGrid;
uniform vec2 uShift;
uniform vec4 uBoat;      // last position, new position
uniform vec4 uSpike[12];     // each spike on the creature's back: last position, new position
uniform vec4 uSpikeOut[12];  // how far it stands out of the water
uniform float uPush;
uniform vec4 uSink;      // a ship going down: where, how wide, how much foam
uniform float uHeave;    // and how hard she shoves the water
uniform float uTime;

vec3 old(ivec2 c) {
  ivec2 s = c + ivec2(uShift);
  if (s.x < 0 || s.y < 0 || s.x >= int(uGrid.x) || s.y >= int(uGrid.y)) return vec3(0.0);
  return texelFetch(uPrev, s, 0).rgb;
}
float land(ivec2 c) { return texelFetch(uField, clamp(c, ivec2(0), ivec2(uGrid) - 1), 0).b; }
float blob(vec2 d, float r) { return exp(-dot(d, d) / (r * r)); }

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 p = vec2(c) + 0.5;
  vec3 me = old(c);
  if (land(c) > 0.5) { color = vec4(0.0, 0.0, 0.0, 1.0); return; }

  float sum = 0.0, glow = 0.0;
  ivec2 dirs[4] = ivec2[4](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
  for (int i = 0; i < 4; i++) {
    ivec2 n = c + dirs[i];
    vec3 v = old(n);
    if (land(n) > 0.5) v = me;
    sum += v.r - me.r;
    glow += v.b;
  }
  const float C2 = 0.2;
  float h = (2.0 * me.r - me.g + C2 * sum);
  h = mix(h, me.r, 0.012) * 0.994;

  // Moving hulls push water aside: lift where they were, press where they are
  h += uPush * (blob(p - uBoat.xy, 3.0) - blob(p - uBoat.zw, 3.0));      // sized to the small ship's bow
  if (uHeave != 0.0) h += uHeave * blob(p - uSink.xy, uSink.z);
  float cut = 0.0, calm = 0.0;
  for (int i = 0; i < 12; i++) {
    float out_ = uSpikeOut[i].x;
    if (out_ < 0.05) continue;
    float r = 1.5 + out_ * 1.2;
    h += 0.40 * out_ * (blob(p - uSpike[i].xy, r) - blob(p - uSpike[i].zw, r));
    calm = max(calm, blob(p - uSpike[i].zw, 46.0));
    cut = max(cut, blob(p - uSpike[i].zw, r * 0.8) * smoothstep(0.05, 0.3, out_));
  }

  // Soak up waves near the edge of the simulated area
  vec2 edge = min(p, uGrid - p);
  h *= mix(0.9, 1.0, clamp(min(edge.x, edge.y) / 14.0, 0.0, 1.0));
  h = clamp(h, -4.0, 4.0);

  // Plankton light up where the water is sheared, then fade
  float stir = abs(h - me.r);
  float g = mix(me.b, glow * 0.25, 0.02) * 0.988;
  // Ripples from the spikes stay clean, so you can see what is under them
  g = max(g, smoothstep(0.022, 0.20, stir) * 0.85 * (1.0 - 0.8 * calm));
  g = max(g, blob(p - uBoat.zw, 2.3) * clamp(uPush * 4.0, 0.0, 1.0));
  if (uSink.w > 0.0) g = max(g, blob(p - uSink.xy, uSink.z) * uSink.w);
  g = max(g, cut);
  color = vec4(h, me.r, g, 1.0);
}`;

const MAX_LIGHTS = 40;
/** How strongly the swell's slope shows in the light, against the ripples'. */
const SWELL_LIGHT = '1.0';
export const LIGHTS = MAX_LIGHTS;
const SWELL = SWELL_WAVES;

// Puts water, reflections, land and light together at pixel-art resolution.
// Alpha carries how strongly each pixel should bloom.
export const SCENE = HEAD + `
uniform sampler2D uNoise;
uniform sampler2D uWaves;
uniform sampler2D uField;
uniform sampler2D uUnder;   // sea floor, shadows on it, and the creature
uniform sampler2D uLife;    // fish, rays and sharks
uniform sampler2D uMirror;
uniform sampler2D uStand;
uniform sampler2D uSurface;
uniform vec2 uSize;
uniform vec2 uCam;       // camera, wrapped to 2048
uniform vec2 uGrid;
uniform vec2 uGridAt;    // where the screen's corner sits in the wave grid
uniform float uTime;
uniform float uDark;
uniform float uLightCount;
uniform vec4 uLight[${MAX_LIGHTS}];       // x, y, height, radius
uniform vec4 uLightColor[${MAX_LIGHTS}];
uniform vec4 uSwell[${SWELL}];     // each wave of the swell: kx, ky (per sim pixel), height, phase at the screen's corner
uniform vec4 uWind;        // the way it blows (x, y), its strength, and the height of the biggest wave
uniform vec2 uDrift;       // how far the clouds have blown
uniform vec2 uSeaDir;      // the way the biggest waves run
uniform sampler2D uShelter;
uniform vec4 uShelterAt;   // where its first tile sits on screen, in pixels, and how many tiles across and down
uniform vec2 uSurf;        // phase of the breakers coming in to the beaches
uniform vec4 uBreak;       // height a crest breaks at in open water, the swell's spread σ, how rough the sea is (0..1), how far the spray has flown
uniform vec3 uShoreSand;   // the beach seen through shallow water: pale sand, or black on a fire island
uniform vec3 uShallows;    // how the island's floor tints its shallows
uniform float uGloom;      // storm cloud overhead (0..1), from the Darkness slider: dulls the light and greys the sea
uniform vec2 uStormAt;     // where the middle of the screen sits, along and across the wind
uniform vec4 uFoamAt;      // how far the wind has carried the whitecap patches (xy) and the foam lace (zw)
uniform vec3 uSun;         // the way to the sun (x east, y south, z up)
uniform float uLevel;      // the sea's level now, tide and surge, as an elevation (see src/sim/sea.ts)

// The swell, as in src/sim/sea.ts: a sum of second-order Stokes waves, each kept at A∞ √r, where r is how
// much of that wave's open-ocean energy reaches this patch of sea (src/sim/shelter.ts). uShelter holds √r per
// tile, eight strips of four waves each. Returns height, slope, and the share of the swell's energy kept here.
vec4 swell(vec2 q, vec2 p) {
  float h = 0.0, kept = 0.0, all_ = 0.0; vec2 grad = vec2(0.0);
  vec2 cell = clamp((p - uShelterAt.xy) / 16.0, vec2(0.5), uShelterAt.zw - 0.5);
  for (int g = 0; g < ${SWELL / 4}; g++) {
    vec4 gain = texture(uShelter, vec2((float(g) * uShelterAt.z + cell.x) / (uShelterAt.z * ${SWELL / 4}.0), cell.y / uShelterAt.w));
    for (int c = 0; c < 4; c++) {
      vec4 s = uSwell[g * 4 + c];
      if (s.z < 0.0001) continue;
      float A = s.z * gain[c];
      all_ += s.z * s.z; kept += A * A;
      float th = dot(s.xy, q) + s.w, co = cos(th), sn = sin(th), k = length(s.xy);
      h += A * co + 0.5 * k * A * A * (co * co - sn * sn);
      grad += (-A * sn - 2.0 * k * A * A * sn * co) * s.xy;
    }
  }
  return vec4(h, grad, all_ > 0.0 ? kept / all_ : 1.0);
}

vec4 noise(vec2 p) { return texture(uNoise, p); }
vec2 grid(vec2 p) { return (p * 0.5 + uGridAt) / uGrid; }
float web(vec2 w, float t) {
  vec2 warp = vec2(noise(w / 256.0 + t * 0.008).a, noise(w.yx / 256.0 - t * 0.007).a) - 0.5;
  return noise((w + warp * 46.0) / 256.0 + vec2(t * 0.003, -t * 0.002)).g;
}

void main() {
  vec2 p = floor(vUv * uSize) + 0.5, w = p + uCam;
  float t = uTime, bloom = 0.0;
  float day = 1.0 - uDark;
  vec3 ambient = mix(vec3(0.15, 0.20, 0.42), vec3(0.82, 0.9, 1.0), day * day);

  // The clouds: one field, blown along by the wind. Where it is high a cloud's shadow falls (by day); where it is
  // low the sky is clear, and the sun, or by night the moon, reaches the water. Storm cloud covers it all.
  float sky_ = noise(w / 1024.0 + uDrift).r, cover = smoothstep(0.50, 0.66, sky_), clear_ = smoothstep(0.50, 0.24, sky_);
  float overcast = (1.0 - 0.10 * cover * day) * (1.0 - 0.25 * uGloom);   // cloud shadows, and a storm's gloom

  vec4 stand = texelFetch(uStand, ivec2(p), 0);
  vec3 col;

  if (stand.a > 0.78) {
    // ---------- Land, plants and the boat ----------
    vec3 s = texelFetch(uSurface, ivec2(p), 0).rgb;
    vec3 n = vec3(s.rg * 2.0 - 1.0, 0.0);
    n.z = sqrt(max(0.05, 1.0 - dot(n.xy, n.xy)));
    n = normalize(n);
    float facing = floor((0.5 + 0.5 * dot(n, uSun)) * 5.0) / 4.0;
    vec3 sun = mix(vec3(0.60, 0.68, 0.84), vec3(1.10, 1.07, 0.98), clamp(facing, 0.0, 1.0)) * overcast;
    vec3 light = ambient;
    for (int i = 0; i < int(uLightCount); i++) {
      vec4 l = uLight[i];
      vec3 to = vec3(l.x - p.x, l.y + l.z * 0.5 - p.y, l.z + 10.0);
      float q = dot(to.xy, to.xy) / (l.w * l.w);
      if (q >= 1.0) continue;
      float fall = (1.0 - q) * (1.0 - q);
      // Light falls on sprites in three hard steps, so pixels stay pixels
      float face = floor(max(0.0, dot(n, normalize(to))) * 3.0 + 0.5) / 3.0;
      light += uLightColor[i].rgb * fall * (0.38 + 0.72 * face);
    }
    // However many lamps overlap, colours stay rich and never wash out
    float peak = max(light.r, max(light.g, light.b));
    light *= 1.36 * (1.0 - exp(-peak * 1.2)) / max(peak, 0.001);
    col = mix(stand.rgb * light, stand.rgb * 1.02, s.b * (0.9 - 0.3 * day));
    col = mix(col, stand.rgb * sun + stand.rgb * s.b * 0.25, day);
    bloom = s.b * 0.55;

    // ---------- The sea on the beach ----------
    // Sand is marked with a glow of 1/255. Where its floor lies under the water line, the sea covers it:
    // the tide and surge set the line, and each wave runs it further up the beach and draws it back.
    if (abs(s.b * 255.0 - 1.0) < 0.5) {
      float bed = 0.25 + texture(uField, grid(p)).a * 0.45;
      if (bed < uLevel + 0.016) {
        float crest = swell(p * 0.5, p).x;
        float line = uLevel + ${RUNUP} * max(0.0, crest + 0.4 * uBreak.y);     // run-up: a crest climbs, a trough draws back
        float d = line - bed;
        if (d > 0.0) {
          // A film of water over sand: clear and green-blue, thickening into the lagoon's colour
          float deep_ = smoothstep(0.0, 0.012, d);
          vec3 tint = mix(vec3(0.62, 0.94, 0.95), vec3(0.30, 0.74, 0.84), deep_) * mix(vec3(0.35, 0.42, 0.62), sun, day);
          col = mix(col * vec3(0.78, 0.86, 0.88), tint, 0.35 + 0.4 * deep_);
          // and white at its leading edge, where the swash froths
          float froth_ = texelFetch(uNoise, ivec2(mod(floor(w), 256.0)), 0).b;
          col = mix(col, vec3(0.96, 1.0, 1.0) * mix(0.45, 1.0, day), step(d, 0.0016) * step(0.25, froth_) * 0.85);
          bloom = 0.0;
        } else if (d > -0.004) {
          col *= 0.88;                                                 // sand the last wave has just left, still dark and wet
        }
      }
    }
  } else {
    // ---------- Water ----------
    vec2 cell = 1.0 / uGrid, g = grid(p);
    vec3 wave = texture(uWaves, g).rgb;
    vec2 slope = vec2(texture(uWaves, g + vec2(cell.x, 0.0)).r - texture(uWaves, g - vec2(cell.x, 0.0)).r,
                      texture(uWaves, g + vec2(0.0, cell.y)).r - texture(uWaves, g - vec2(0.0, cell.y)).r);
    vec4 field = texture(uField, g);
    float shore = field.r * 64.0;                    // distance to land, in pixels
    // Swell on top of the ripples. It shrinks over the shelf and the lagoon, and dies at the beach, where the surf takes over.
    // (Depth and islands are already in the swell's own shelter. Right at the beach the surf takes over.)
    float shoal = smoothstep(2.0, 16.0, shore);
    vec4 sw = swell(p * 0.5, p);
    sw.xyz *= shoal;
    float exposed_ = sqrt(sw.w);                    // how much of the open sea's height reaches here
    vec2 swellSlope = sw.yz * 2.0;                   // the ripple slope above is measured across two cells
    slope += swellSlope * ${SWELL_LIGHT};
    // ---------- Breaking at sea ----------
    // A crest breaks when it is too tall. In open water that happens as often as the wind makes
    // whitecaps: uBreak.x is the height only that share of the surface rises above. Over shallower
    // ground a wave goes over sooner, once it is taller than about 0.78 of the depth.
    float storm = uBreak.z;
    float froth = texelFetch(uNoise, ivec2(mod(floor(w), 256.0)), 0).b;   // the gaps in the white, one art pixel each like the lace
    // Depth under the swell, in sim pixels, from the smooth sea floor rather than the tiles, so the white never
    // takes the shape of a tile. Inside the lagoon the reef has already taken the waves, and the beach surf does the rest.
    float bed = 0.25 + field.a * 0.45;                                  // elevation, as in src/sim/world.ts
    // Deep water deepens as before; across the shelf the floor climbs steadily, through the depths the tiles had
    // at their middles (7.8 at the shelf's edge, 3.7 mid-shelf, 1.5 at the reef), but without their steps.
    float ground = bed < 0.43 ? 14.0 * pow(1.0 - 1.8 * (bed - 0.25), 1.5)
                 : max(1.5, bed < 0.49 ? mix(7.8, 3.7, (bed - 0.43) / 0.06) : mix(3.7, 1.5, (bed - 0.49) / 0.06));
    float open_ = 1.0 - smoothstep(${SHALLOW} - 0.005, ${SHALLOW} + 0.025, bed);   // fades out across the reef line
    float over = sw.x - min(uBreak.x, mix(1e3, 0.39 * ground + 0.3, open_));   // how far this crest is past breaking
    // Only stretches of a crest go over at once, so the white comes in patches that drift with the wind
    float stretch = noise((w + uFoamAt.xy) / 52.0 + vec2(t * 0.01, 0.0)).a;
    over += (stretch - 0.5) * 2.4 * uBreak.y;                         // moves the white about without adding to it
    float marble = web(w * 1.4 + uFoamAt.zw, t * 1.5);           // foam lace is a net, like the light on the sand
    float core = step(0.05 * uBreak.y, over), net = step(-0.4 * uBreak.y, over) * step(marble, 0.045 + 0.035 * storm);
    float cap = max(core * step(0.06, froth), net) * step(4.0, shore);   // a white core, with a net of lace round it
    float capNight = max(core * 0.7, net) * step(4.0, shore);           // by night, whole shapes: a lone lit pixel reads as noise
    // Foam blown into long streaks down the wind, and spray torn off the breaking crests
    vec2 pc = p - uSize * 0.5, ab = uStormAt + vec2(dot(pc, uWind.xy), dot(pc, vec2(-uWind.y, uWind.x)));      // art pixels along and across the wind
    float streak = storm * step(0.80 - 0.16 * storm + 0.3 * (1.0 - exposed_), texture(uNoise, vec2((ab.x - t * 20.0) / (60.0 * 256.0), ab.y / (2.5 * 256.0))).b) * shoal;
    vec2 sp = vec2(ab.x - uBreak.w, ab.y), cellS = floor(sp / 4.0), inCell = sp - cellS * 4.0;
    float spray = storm * exposed_ * step(1.0 - 0.55 * storm, texelFetch(uNoise, ivec2(mod(cellS * vec2(7.0, 3.0), 256.0)), 0).b)
                * step(inCell.y, 1.0) * step(inCell.x, 2.0) * step(-0.7 * uBreak.y, over);
    vec2 drift = vec2(noise(w / 256.0 + t * 0.011).a - noise(w / 256.0 + t * 0.011 + vec2(0.012, 0.0)).a,
                      noise(w / 256.0 - t * 0.009).a - noise(w / 256.0 - t * 0.009 + vec2(0.0, 0.012)).a);
    vec2 tilt = slope * 1.5 + drift * 1.3 + swellSlope * 1.2;      // the swell bends what is under it more than it shades the top

    float shallow = max(exp(-shore / 19.0) * 0.8, step(0.9, field.g) * 0.62);

    float patch_ = clear_ * (1.0 - uGloom);                         // light on the water through a gap in the clouds
    float hush = noise(w / 512.0 - t * 0.002).a;

    // Body colour: near black, with slow drifts of indigo, turning teal at the shore
    vec3 deep = vec3(0.010, 0.016, 0.070) + vec3(0.006, 0.012, 0.045) * hush;
    deep += mix(vec3(0.020, 0.026, 0.075), vec3(0.060, 0.065, 0.330), day) * patch_;   // sunlit by day; by night only a dim moonlit sheen
    deep = mix(deep, vec3(0.012, 0.150, 0.330), shallow * 0.85);
    col = deep * mix(1.0, 2.6, day);
    col += vec3(0.03, 0.12, 0.26) * day * day;

    // Light gathered from every lamp
    vec3 light = vec3(0.0), glint = vec3(0.0);
    vec3 n = normalize(vec3(-tilt * 2.2, 1.0));
    for (int i = 0; i < int(uLightCount); i++) {
      vec4 l = uLight[i];
      vec2 to = l.xy - p;
      float q = dot(to, to) / (l.w * l.w);
      // The long shimmering reflection under each lamp
      float below = p.y - l.y;
      if (below > 0.0 && below < 110.0 && abs(to.x) < 26.0) {
        float wide = 2.0 + below * 0.07;
        float x = to.x + tilt.x * 26.0 + (noise(vec2(w.y / 64.0, t * 0.06)).a - 0.5) * 9.0;
        float streak = exp(-x * x / (wide * wide)) * exp(-below / 46.0);
        float broken = smoothstep(0.50, 0.53, noise(vec2(w.x / 256.0, w.y / 40.0 - t * 0.12)).a + streak * 0.12);
        glint += uLightColor[i].rgb * floor(streak * 4.0 + 0.4) / 4.0 * broken * step(4.0, below) * 0.8 * smoothstep(40.0, 120.0, l.w);
      }
      if (q >= 1.0) continue;
      float fall = (1.0 - q) * (1.0 - q);
      light += uLightColor[i].rgb * fall;
      vec3 half_ = normalize(normalize(vec3(to, l.z + 16.0)) + vec3(0.0, 0.0, 1.0));
      glint += uLightColor[i].rgb * fall * pow(max(0.0, dot(n, half_)), 90.0) * 0.5;
    }
    col += light * vec3(0.035, 0.085, 0.16) + dot(light, vec3(0.33)) * vec3(0.004, 0.035, 0.120) * (1.0 + shallow);

    // What is under the surface, bent by the waves
    vec2 bend = tilt * 9.0 + vec2(sin(w.y * 0.21 + t * 1.7), cos(w.x * 0.17 + t * 1.3)) * 0.7;
    vec4 under = texture(uUnder, (p + bend) / uSize);
    // The sea floor by moonlight: dim, and filtered blue by the water over it
    vec3 sunk = under.rgb * (vec3(0.05, 0.10, 0.24) * (1.0 + step(0.9, field.g) * 0.25) + ambient * 0.10 + min(light, vec3(1.2)) * vec3(0.42, 0.55, 0.7));
    float rich = max(under.r, max(under.g, under.b)) - min(under.r, min(under.g, under.b));
    float alive = smoothstep(0.90, 1.0, max(under.r, max(under.g, under.b))) * step(0.35, rich) * uDark;   // the brightest marks glow
    sunk += under.rgb * under.rgb * alive * 0.8;
    col = mix(col, sunk, min(1.0, under.a) * 0.88);
    vec4 life = texture(uLife, (p + bend * 0.7) / uSize);
    // Sea life is lit the same everywhere, whatever the depth of the water beneath it
    float vivid = max(life.r, max(life.g, life.b)), marks = smoothstep(0.85, 1.0, vivid) * step(0.3, vivid - min(life.r, min(life.g, life.b))) * uDark;
    vec3 swim = life.rgb * (vec3(0.16, 0.27, 0.50) + min(light, vec3(1.2)) * vec3(0.42, 0.55, 0.7)) + life.rgb * life.rgb * marks * 0.8;
    col = col * (1.0 - life.a * 0.85) + swim * 0.85;
    alive = max(alive, marks);

    // A web of light across the surface
    float lines = smoothstep(0.052, 0.034, web(w + tilt * 30.0, t));
    lines *= smoothstep(0.50, 0.56, noise(w / 128.0 + vec2(-t * 0.01, t * 0.008)).a);
    float bright = 0.035 + patch_ * mix(0.07, 0.20, day) + shallow * 0.36 + min(0.30, dot(light, vec3(0.22)));
    col += lines * bright * mix(vec3(0.10, 0.42, 0.95), vec3(0.55, 0.85, 1.0), shallow * 0.5);

    // Reflections, shaken sideways by the ripples
    vec2 shake = vec2(sin(w.y * 0.55 + t * 2.4) * 0.9 + sin(w.y * 0.23 - t * 1.6) * 1.1, 0.0) + slope * vec2(14.0, 9.0);
    vec4 mirror = texture(uMirror, (p + shake) / uSize);
    float gaps = 0.62 + 0.38 * smoothstep(0.35, 0.65, noise(vec2(w.x / 256.0, w.y / 32.0 + t * 0.05)).a);
    col = mix(col, mirror.rgb * (ambient * 1.25 + light * 0.8) * vec3(0.72, 0.86, 1.15), mirror.a * 0.62 * gaps);
    col += glint;

    // Moonlight catching the crests
    float crest = dot(slope, normalize(-uSun.xy));            // faces tilted toward the sun
    col += vec3(0.10, 0.30, 0.78) * floor(smoothstep(0.05, 0.42, crest) * 3.0 + 0.3) / 3.0 * 0.42;
    col -= vec3(0.02, 0.03, 0.06) * floor(smoothstep(0.05, 0.4, -crest) * 3.0 + 0.3) / 3.0;

    // Plankton: strands of blue fire wherever the water was disturbed
    float strands = web(w * 2.0 + tilt * 40.0, t * 2.0);
    float wide = 0.05 + wave.b * 0.13, thread = smoothstep(wide, wide * 0.6, strands);
    float level = floor(wave.b * 6.0 + 0.5) / 6.0;
    float lit = level * level;
    vec3 fire = mix(vec3(0.02, 0.16, 0.95), vec3(0.22, 0.72, 1.0), smoothstep(0.35, 1.0, wave.b));
    float burn = level * thread * 0.95 + lit * lit * 0.32 + lit * 0.10;
    col += fire * burn;
    bloom = max(min(burn * 0.4, 0.45), alive * 0.6);          // above 0.5 means it makes its own light

    // ---------- Surf ----------
    // The swell runs in toward the beach, slowing as the water shoals (c = sqrt(g h), with the
    // depth growing with distance d from the beach), so its phase goes as sqrt(d) and the crests
    // crowd together. Each crest steepens until it is too tall for the water under it, then breaks
    // into a band of white water that runs up the beach and drains back, leaving lace behind.
    float ragged = noise(w / 64.0 + t * 0.02).a;
    vec2 ex = vec2(cell.x, 0.0), ey = vec2(0.0, cell.y);
    vec2 seaward = vec2(texture(uField, g + ex).r - texture(uField, g - ex).r, texture(uField, g + ey).r - texture(uField, g - ey).r);
    float facing = dot(seaward, seaward) > 1e-8 ? dot(-normalize(seaward), uSeaDir) : 0.0;     // 1: the waves run straight at this beach
    float exposed = 0.3 + 0.7 * smoothstep(-0.25, 0.8, facing);
    float sets = 0.78 + 0.22 * sin(uSurf.x / 6.7 + ragged * 2.0);                              // a few big ones, then a lull
    float H = (0.16 + min(1.1, uWind.w * 0.75)) * exposed * sets * mix(0.3, 1.0, exposed_);   // a sheltered beach gets less                              // breaker height here, about 0..1
    float breakAt = 3.0 + 30.0 * H;                                                            // bigger waves break further out
    float phase = uSurf.x + 2.6 * sqrt(shore + 12.0) + (ragged - 0.5) * 2.2;
    float f = fract(phase / 6.2831853);          // 0 on a crest, rising seaward behind it
    float lace = texelFetch(uNoise, ivec2(mod(floor(w / 2.0), 256.0)), 0).b;
    float inside = step(shore, breakAt) * step(1.5, shore);
    // Still unbroken: the crest stands up and catches the light, and gets taller as it comes in
    float rising = step(breakAt, shore) * (1.0 - smoothstep(breakAt + 6.0, breakAt + 30.0, shore)) * H;
    float crestLit = rising * step(f, 0.07) + rising * step(0.94, f) * 0.5;
    float trough = rising * step(0.84, f) * step(f, 0.94);
    // Breaking: a white front, a ragged tail of foam behind it, and a burst where it first goes over
    float spent = smoothstep(breakAt, 0.0, shore);                                             // the bore loses height as it runs in
    float front = 0.04 + 0.10 * H * (1.0 - spent * 0.6);
    float foam = inside * max(step(f, front), step(f, 0.5 * (1.0 - spent * 0.5)) * step(0.45 + f * 1.3, lace));
    foam = max(foam, step(abs(shore - breakAt), 2.5) * step(f, 0.16) * step(0.35, lace) * step(0.12, H));
    // The swash: each bore runs up the beach and drains back, so the white edge pulses with the sets
    float f0 = fract((uSurf.x + 2.6 * sqrt(12.0) + (ragged - 0.5) * 2.2) / 6.2831853);
    float rim = step(shore, 1.8 + (1.0 + 7.0 * H) * pow(1.0 - f0, 3.0));
    foam = max(foam, step(shore, 2.0 + 10.0 * H * (1.0 - f0)) * step(0.82 - 0.3 * (1.0 - f0), lace) * step(1.5, shore));
    // and a collar of foam round each rock, kicking up as each wave hits it
    rim = max(rim, step(0.25 - 0.08 * H * step(f, 0.25) + 0.05 * sin(t * 1.9 + ragged * 12.0), field.b) * step(3.0, shore));
    vec3 surf = vec3(0.14, 0.55, 1.0);
    // At night the breaking water glows: plankton lit up by the churn
    col += surf * rim * 0.75 + mix(surf, vec3(0.7, 0.92, 1.0), 0.4) * foam * 0.7 + surf * capNight * 0.45 * (1.0 - 0.5 * storm) + surf * streak * 0.05 * step(0.45, froth) + vec3(0.6, 0.8, 1.0) * spray * 0.15 + vec3(0.02, 0.08, 0.2) * crestLit;
    // White water is a mirror-bright surface next to the dark sea, so it throws back the lamplight far more:
    // foam reflects most of what falls on it, open water only a few percent.
    float white_ = max(max(rim * 0.95, foam * 0.85), max(capNight * 0.85, max(streak * 0.5, spray * 0.9)));
    col += min(light, vec3(1.5)) * white_ * vec3(0.75, 0.72, 0.68);
    bloom = max(bloom, capNight * 0.2 * (1.0 - 0.7 * storm));
    bloom = max(bloom, foam * 0.3);
    bloom = max(bloom, rim * 0.35);
    bloom = max(bloom, clamp(dot(glint, vec3(0.3)), 0.0, 0.45));

    // ---------- The same water under a high sun ----------
    if (day > 0.0) {
      float depth = field.g;
      vec3 sea = depth < 0.36 ? mix(vec3(0.008, 0.165, 0.540), vec3(0.012, 0.335, 0.730), depth / 0.36)
                              : mix(vec3(0.020, 0.500, 0.800), vec3(0.110, 0.740, 0.860), clamp((depth - 0.55) / 0.40, 0.0, 1.0));
      sea *= 0.93 + 0.14 * hush;

      // The sandy floor, crossed by a moving net of sunlight
      float net = web(w * 1.25 + tilt * 34.0, t * 1.6);
      float bright_ = smoothstep(0.17, 0.10, net) * 0.16 + smoothstep(0.075, 0.045, net) * 0.26;
      float clear = smoothstep(0.35, 1.0, depth);
      vec3 bed = under.rgb / max(under.a, 0.01) * mix(vec3(0.16, 0.62, 0.86), vec3(0.42, 0.93, 1.00), clear) * (0.97 + bright_ * (0.4 + 0.6 * clear));
      vec3 s = mix(sea, bed * uShallows, smoothstep(0.0, 0.7, under.a) * mix(0.45, 0.86, clear));
      // The beach carries on under the water, so sand shows through until it gets deep
      float ragged_ = noise(w / 90.0).a;
      float out_ = shore + (ragged_ - 0.5) * 7.0;                                // an uneven edge, not a ruler line
      vec3 sand = mix(uShoreSand, vec3(0.60, 0.84, 0.76) * uShallows, smoothstep(0.0, 9.0, out_));
      sand = mix(sand, vec3(0.42, 0.86, 0.88) * uShallows, smoothstep(8.0, 22.0, out_)) * (0.95 + bright_ * 0.55 * smoothstep(2.0, 10.0, out_));
      s = mix(s, sand, smoothstep(30.0, 8.0, out_) * 0.92);
      s += vec3(0.05, 0.14, 0.15) * lines * (1.0 - clear);
      s = s * (1.0 - life.a * 0.86) + life.rgb * vec3(0.80, 0.97, 1.0) * (0.96 + bright_ * 0.7) * 0.86;

      s = mix(s, mirror.rgb * vec3(0.55, 0.82, 0.95), mirror.a * 0.20 * gaps);
      s += vec3(0.50, 0.62, 0.62) * floor(smoothstep(0.04, 0.40, crest) * 3.0 + 0.3) / 3.0 * 0.45;
      s -= vec3(0.06, 0.09, 0.08) * floor(smoothstep(0.04, 0.40, -crest) * 3.0 + 0.3) / 3.0;

      // Foam: white where the hull churns the water and where it meets the land
      vec3 white = vec3(0.97, 1.0, 1.0);
      s = mix(s, white, clamp(level * thread * 0.75 + lit * lit * 0.45, 0.0, 0.92));
      s += vec3(0.10, 0.16, 0.13) * crestLit - vec3(0.03, 0.05, 0.04) * trough;
      s = mix(s, white, max(rim * 0.95, foam * 0.85));
      s = mix(s, white, step(0.93, wave.b) * 0.80);                               // a collar where something breaks the surface
      // Under storm cloud the sea turns grey and dark
      s = mix(s, vec3(dot(s, vec3(0.3, 0.5, 0.2))) * vec3(0.72, 0.84, 0.88), uGloom * 0.45);
      s = mix(s, white * 0.92, streak * 0.42);
      s = mix(s, white, cap * 0.85);
      s = mix(s, white, spray * 0.8);

      // Sun glitter: a facet flashes when it is tilted just so, halfway between the sun and your eye
      vec3 toSun = normalize(uSun + vec3(0.0, 0.7071, 0.7071));
      // Single pixels, each on its own beat, so glints never line up into dashes
      float id = texelFetch(uNoise, ivec2(mod(floor(w) * vec2(1.0, 3.0), 256.0)), 0).b;
      float twinkle = step(0.55, fract(id * 31.0 + t * (0.7 + id)));
      float flash = step(0.978 - 0.008 * id, dot(n, toSun)) * step(0.8, id) * twinkle * (1.0 - 0.85 * uGloom);
      s = mix(s, white, min(1.0, flash) * 0.9);

      col = mix(col, s * overcast, day);
      bloom = mix(bloom, flash * 0.35, day);
    }
    // Shadows and see-through palms lie over the water
    col = col * (1.0 - stand.a) + stand.rgb * mix(ambient * 1.4, vec3(1.0), day);
  }

  // Motes of light drifting over everything
  vec2 m = w + vec2(sin(t * 0.21) * 14.0, -t * 5.0), id = floor(m / 64.0);
  vec4 r = texelFetch(uNoise, ivec2(mod(id * vec2(7.0, 13.0), 256.0)), 0);
  vec2 spot = floor((vec2(r.b, texelFetch(uNoise, ivec2(mod(id * vec2(11.0, 5.0) + 3.0, 256.0)), 0).b) * 0.8 + 0.1) * 64.0);
  if (r.b > 0.45 && floor(m - id * 64.0) == spot) {
    float k = 0.5 + 0.5 * sin(t * 1.4 + r.b * 60.0);
    col += vec3(0.45, 0.7, 1.0) * k * 0.8 * uDark; bloom = max(bloom, k * 0.45 * uDark);
  }

  // Ease off near white without bleaching the colour
  float top = max(col.r, max(col.g, col.b));
  if (top > 0.78) col *= (0.78 + 0.22 * (1.0 - exp(-(top - 0.78) / 0.22))) / top;
  color = vec4(col, clamp(bloom, 0.0, 1.0));
}`;

// Keeps the glowing parts, shrunk and softened
export const BRIGHT = HEAD + `
uniform sampler2D uFrom;
uniform vec2 uStep;
void main() {
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec4 c = texture(uFrom, vUv + (vec2(i, j) - 1.5) * uStep);
    sum += c.rgb * c.a;
  }
  color = vec4(sum / 16.0, 1.0);
}`;

export const BLUR = HEAD + `
uniform sampler2D uFrom;
uniform vec2 uStep;
void main() {
  vec3 c = texture(uFrom, vUv).rgb * 0.227;
  c += (texture(uFrom, vUv + uStep * 1.385).rgb + texture(uFrom, vUv - uStep * 1.385).rgb) * 0.316;
  c += (texture(uFrom, vUv + uStep * 3.231).rgb + texture(uFrom, vUv - uStep * 3.231).rgb) * 0.0703;
  color = vec4(c, 1.0);
}`;

// Scales up to the real screen: crisp pixels underneath, soft light on top
export const FINAL = HEAD + `
uniform sampler2D uScene;
uniform sampler2D uNear;
uniform sampler2D uFar;
uniform sampler2D uNoise;
uniform vec2 uSize;
uniform vec2 uScreen;
uniform vec2 uPan;
uniform vec2 uCam;
uniform float uZoom;
uniform float uTime;
uniform float uDark;
uniform vec4 uStorm;     // storm cloud (0..1), lightning, how far the rain leans, how far it has fallen
uniform vec2 uDrift;     // how far the clouds have blown, as in the scene
uniform float uRain;     // how hard it rains (0..1)
uniform float uNight;    // how much the storm has blacked out the night (0..1)
uniform vec4 uLamps[12]; // flames on screen: x, y, how far around you can see, how bright
uniform vec4 uTints[12]; // and the colour of their light

// Rain: one short streak per cell, leaning with the wind, the cells sliding down as it falls
float rain(vec2 px, vec2 size, float fall, float lean, float density) {
  vec2 r = floor(vec2(px.x - px.y * lean, px.y - fall));
  vec2 cell = floor(r / size), at = r - cell * size;
  float h = texelFetch(uNoise, ivec2(mod(cell * vec2(5.0, 3.0), 256.0)), 0).b;
  float top = floor(fract(h * 7.31) * size.y * 0.7);                     // each drop at its own height, so they never line up in rows
  return step(1.0 - density, h) * step(abs(at.x - floor(fract(h * 13.7) * size.x)), 0.5) * step(top, at.y) * step(at.y, top + size.y * 0.3);
}

void main() {
  vec2 art = vUv * uScreen / uZoom + uPan, uv = art / uSize;
  vec3 c = texelFetch(uScene, ivec2(art), 0).rgb;
  vec3 halo = texture(uNear, uv).rgb * 0.5 + texture(uFar, uv).rgb * 1.15;
  c += halo;

  // Faint shafts of moonlight, where it comes down through a gap in the clouds. Fixed to the world, so they
  // stay put as you sail, and gone under storm cloud.
  vec2 wf = art + uCam;
  float x = (wf.x + wf.y * 0.10) / 1024.0;
  float beam = smoothstep(0.60, 0.80, texture(uNoise, vec2(x * 2.0, uTime * 0.004)).r)
             + smoothstep(0.62, 0.80, texture(uNoise, vec2(x * 3.0 + 0.4, 0.5 - uTime * 0.005)).a) * 0.6;
  float gap = smoothstep(0.50, 0.24, texture(uNoise, wf / 1024.0 + uDrift).r);
  c += vec3(0.10, 0.13, 0.26) * beam * gap * 0.36 * (1.0 - uStorm.x) * uDark;

  vec2 v = vUv - 0.5;
  // ---------- Storm ----------
  // Night already darkens and closes in the edges. A storm only adds what night hasn't done.
  float storm = uStorm.x, flash = uStorm.y, day = 1.0 - uDark;
  float edge = max(0.75 * uDark, 1.3 * storm);
  if (storm > 0.0) {
    // The light goes grey and dull
    c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))) * vec3(0.86, 0.92, 1.0), 0.3 * storm * (0.4 + 0.6 * day));
    c *= 1.0 - 0.2 * storm * day;
  }
  c *= 1.0 - dot(v, v) * edge;
  float near = 0.0, far = 0.0;
  if (uRain > 0.0) {
    // Rain in two sheets, near and far. By night you barely see it, until the lightning or a lamp catches it.
    vec2 px = floor(art) + uCam;
    near = rain(px, vec2(7.0, 19.0), uStorm.w, uStorm.z, 0.8 * uRain);
    far = rain(px + 3.0, vec2(5.0, 13.0), mod(uStorm.w * 0.65, 3328.0), uStorm.z * 0.8, 0.6 * uRain);
    float seen = 0.08 + 0.92 * day + 0.9 * flash;
    vec3 drop = vec3(0.72, 0.80, 0.88) * min(1.0, 0.2 + 0.8 * seen);
    c = 1.0 - (1.0 - c) * (1.0 - drop * (near * 0.42 + far * 0.2 * (1.0 - near)) * min(1.0, seen));     // screen: a drop only ever lightens
  }
  // ---------- A storm at night ----------
  // No moon, no stars: nothing to see but the stern lantern and the little it lights, until the lightning comes.
  // While it strikes, the scene underneath is drawn as by day, so the flash shows you everything.
  // Anything that gives off its own light (flames, lit windows, the creature's burning cracks and eyes)
  // marks itself in the scene's alpha above 0.5, and keeps shining, halo and all.
  float black = uNight * (1.0 - flash);
  if (black > 0.0) {
    // A flame at height h lights the ground at distance d with E = h / (d² + h²)^{3/2}, which is
    // (1 + d²/h²)^{-3/2} of what lands right under it. The ground sends back E times its own
    // brightness, so dark water fades out within a lamp's reach while foam and spray, many times
    // brighter, still catch the light two or three times as far out.
    // Rain is not on the ground but filling the air from the sea up to Z. A column of it at distance d
    // gathers ∫₀^Z dz / (d² + (z − h)²) = (atan((Z − h)/d) + atan(h/d)) / d: about 1/d close by and
    // 1/d² far off, so every lamp stands in a glowing cone of falling drops.
    vec3 lit = vec3(0.0), flame = vec3(0.0), wet = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      vec4 l = uLamps[i];
      if (l.w == 0.0) continue;
      vec2 dv = art - l.xy;
      float q = 1.0 + dot(dv, dv) / (l.z * l.z);
      lit += uTints[i].rgb * l.w / (q * sqrt(q));
      flame = max(flame, uTints[i].rgb * vec3(0.5, 0.27, 0.12) * exp(-dot(dv, dv) / (l.z * l.z) * 16.0) * l.w);
      float Z = 2.5 * l.z, h = 0.4 * l.z, d = max(length(dv), 3.0);
      float air = (atan((Z - h) / d) + atan(h / d)) / d, close = (atan((Z - h) / 12.0) + atan(h / 12.0)) / 12.0;
      wet += uTints[i].rgb * l.w * air / close;                                       // 1 at 12 art pixels out
    }
    float own = smoothstep(0.47, 0.53, texture(uScene, uv).a);
    vec3 shown = c * (vec3(0.022, 0.024, 0.03) + min(lit, vec3(1.2)));              // each flame lights what is round it
    shown = mix(shown, c, own) + halo * 0.8;
    shown += flame;                                                                   // and the flames themselves
    // The drops it catches: bright streaks in the lamp's own colour
    vec3 glow = min(vec3(1.0), wet * 2.5) * (near * 0.75 + far * 0.4 * (1.0 - near));
    shown = 1.0 - (1.0 - shown) * (1.0 - glow);
    c = mix(c, shown, black);
  }
  // Lightning is cold, and by night it is all you see by
  c = mix(c, c * vec3(0.78, 0.9, 1.25) + vec3(0.015, 0.02, 0.04), flash * uNight);
  c = mix(c, vec3(0.85, 0.9, 1.0) * (0.3 + dot(c, vec3(0.33)) * 1.8), flash * mix(0.75, 0.18, day) * (1.0 - uNight));
  c += (texelFetch(uNoise, ivec2(mod(gl_FragCoord.xy, 256.0)), 0).b - 0.5) / 170.0;
  color = vec4(c, 1.0);
}`;
