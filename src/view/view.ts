// Draws the game. It reads the sim and never changes it.
//
// Each frame: lay out the sprites, step the waves, light the scene at pixel-art
// resolution, then scale it up with bloom on top.

import 'pixi.js/unsafe-eval';   // lets the game run on pages that forbid eval
import {
  BufferImageSource, Container, Graphics, ImageSource, Mesh, MeshGeometry, Rectangle, RenderTexture, Shader, Sprite, Texture, WebGLRenderer,
  type TextureSource,
} from 'pixi.js';
import { BODY, spike, SPIKES } from '../sim/beast';
import { angleBetween, LOOK_AHEAD, Sim } from '../sim/sim';
import { Ground } from '../sim/tiles';
import { LAND, TILE } from '../sim/world';
import colorUrl from '../art/color.png?inline';
import surfaceUrl from '../art/surface.png?inline';
import sheet from '../art/sheet.json';
import { BeastView } from './beastView';
import { decorate, route, type Decor, type Light } from './decor';
import { ART, CHUNK_ART, lookAt, paintLand, STRIP, STRIP_H, type LandArt } from './land';
import { noisePixels } from './noise';
import { SWELL_WAVES } from '../sim/sea';
import { CELL } from '../sim/shelter';
import { BLUR, BRIGHT, FINAL, FULLSCREEN, LIGHTS, SCENE, WAVES } from './shaders';
import { Wreck } from './wreck';
import { SHADOW, SUN } from './sun';

const AREA = 528 * 297;         // roughly how many art pixels fit on screen
const MARGIN = 128;             // how far off screen things are still drawn
const EDGE = 32;                // extra wave cells around the screen
const MAX_CHUNKS = 48;
const WRAP = 2048;              // the noise repeats after this many pixels
const SHADE = 0x12304a;         // colour of shadows
const SHIP = 48;                // directions the ship is drawn from
const LANTERN = [1, 0.62, 0.26] as const;
const LAMPS = 12;
const EMBER = [1.0, 0.22, 0.08] as const;      // the creature's own light
const WARM = [1.2, 0.55, 0.26] as const;       // flame light

interface Chunk { land: LandArt; decor: Decor; version: number }
interface Art { color: Texture; surface: Texture; ax: number; ay: number }
interface Standing { y: number; kind?: 'shadow' | 'ghost'; art: Art | null; strip: LandArt['strips'][0] | null; x: number; top: number }

export class View {
  private readonly cam = { x: 0, y: 0 };          // centre of the screen, in art pixels
  private boatAt = { x: 0.5, y: 0.5 };
  private chunks = new Map<string, Chunk>();
  private art: Record<string, Art> = {};

  private w = 0; private h = 0; private zoom = 1; private closer = 0; private clear = 0;
  private targets: RenderTexture[] = [];
  private under!: RenderTexture; private life!: RenderTexture; private mirror!: RenderTexture; private stand!: RenderTexture; private surface!: RenderTexture;
  private field!: RenderTexture; private scene!: RenderTexture;
  private near!: [RenderTexture, RenderTexture]; private far!: [RenderTexture, RenderTexture];
  private waves!: [RenderTexture, RenderTexture];
  private gridAt = { x: 0, y: 0 };
  private sun = 1;

  private underPool = new Pool(); private lifePool = new Pool();
  private beast = new BeastView();
  private fire = 0;                            // how much the water looks like a fire island's, eased
  private rope = new Graphics();               // the anchor rope, seen down through the water
  private underRoot = new Container(); private lifeRoot = new Container(); private mirrorPool = new Pool(); private fieldPool = new Pool();
  private colorPool = new Pool(); private surfacePool = new Pool();
  private lights: Light[] = [];
  private standing: Standing[] = [];
  private wreck = new Wreck();                      // the ship, once she is sinking
  private lightPos = new Float32Array(LIGHTS * 4);
  private lightColor = new Float32Array(LIGHTS * 4);
  private spikeNow = new Float64Array(SPIKES * 3);     // x, y in sim pixels, and how far out of the water
  private spikeWas = new Float64Array(SPIKES * 3);
  private spikeMove = new Float32Array(SPIKES * 4);
  private spikeOut = new Float32Array(SPIKES * 4);
  private swell = new Float32Array(SWELL_WAVES * 4);
  // How much of each wave reaches each tile on screen, √r, for the graphics card: eight strips of four waves
  private shelterTexture: Texture | null = null;
  private shelterPixels = new Uint8Array(0);
  private shelterMade = { x: NaN, y: NaN, version: -1, across: 0, down: 0 };
  private kept = new Float64Array(SWELL_WAVES);
  private drift = { x: 0, y: 0 };
  // Things that move with the wind are moved a step at a time. Writing them as direction × time
  // would make them leap whenever the wind turns, faster the longer the game has run.
  private foamAt = new Float32Array(4);           // whitecap patches (x, y), foam lace (x, y), in art pixels
  private streakAt: { along: number; across: number; left: number; top: number } | null = null;
  private sway = 0;                               // the palms' swing, as an angle
  private thrash = 0;                             // and their whipping in a gale, faster the harder it blows
  private gale = 0;                               // how far past a strong breeze the wind is, 0 to 1
  private frameDt = 0;
  // Leaves torn off in a gale: where they are, how high, how fast, and how long they have flown
  private leaves = { x: new Float32Array(160), y: new Float32Array(160), z: new Float32Array(160), vx: new Float32Array(160), vy: new Float32Array(160), age: new Float32Array(160), seed: new Float32Array(160), n: 0 };
  private leaf: { flat: Art; edge: Art } | null = null;
  private surf = 0;                           // phase of the breakers, which keeps running whatever the swell does
  private spray = 0;                          // how far the spray has flown
  private weather = new Float32Array(4);      // for the last pass: how stormy, lightning, how the rain leans, how far it has fallen
  private rainFall = 0; private strike = -99; private nextStrike = 0;
  private felt = -1;                          // how rough the sea is, eased
  private rough = 0; private flash = 0;       // how rough the sea is, and the lightning, this frame
  private gloom = -1; private rain = -1;      // storm cloud and rain, eased toward their sliders
  private night = 0;                          // how much a storm blacks out the night
  private lamps = new Float32Array(LAMPS * 4); // flames on screen, and how far around each you can see in a black storm
  private tints = new Float32Array(LAMPS * 4); // and their colours
  private flames: Light[] = [];               // lights that only show in a black storm, lighting nothing else             // how far the clouds have blown, in noise widths
  private noise: TextureSource;
  private wavePass: Pass; private scenePass: Pass; private brightPass: Pass; private blurPass: Pass; private finalPass: Pass;
  private canWave: boolean;

  private constructor(private renderer: WebGLRenderer, private canvas: HTMLCanvasElement, color: TextureSource, surface: TextureSource) {
    for (const [name, [x, y, w, h, ox, oy]] of Object.entries(sheet as unknown as Record<string, number[]>)) {
      const frame = new Rectangle(x, y, w, h);
      this.art[name] = { color: new Texture({ source: color, frame }), surface: new Texture({ source: surface, frame }), ax: ox / w, ay: oy / h };
    }
    const gl = renderer.gl as WebGL2RenderingContext;
    this.canWave = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.noise = new BufferImageSource({ resource: noisePixels(), width: 256, height: 256, format: 'rgba8unorm',
      alphaMode: 'no-premultiply-alpha', scaleMode: 'linear', addressMode: 'repeat' });

    const none = Texture.EMPTY.source, n = this.noise, f = 'f32', v2 = 'vec2<f32>', v4 = 'vec4<f32>';
    const two = () => ({ value: new Float32Array(2), type: v2 }), one = () => ({ value: 0, type: f });
    this.wavePass = new Pass(WAVES, { uPrev: none, uField: none }, {
      uGrid: two(), uShift: two(), uBoat: { value: new Float32Array(4), type: v4 },
      uSpike: { value: this.spikeMove, type: v4, size: SPIKES }, uSpikeOut: { value: this.spikeOut, type: v4, size: SPIKES }, uPush: one(), uTime: one(),
      uSink: { value: new Float32Array(4), type: v4 }, uHeave: one() });
    this.scenePass = new Pass(SCENE, { uNoise: n, uWaves: none, uField: none, uUnder: none, uLife: none, uMirror: none, uStand: none, uSurface: none, uShelter: none }, {
      uSize: two(), uCam: two(), uGrid: two(), uGridAt: two(), uTime: one(), uDark: one(), uLightCount: one(),
      uLight: { value: this.lightPos, type: v4, size: LIGHTS }, uLightColor: { value: this.lightColor, type: v4, size: LIGHTS },
      uSwell: { value: this.swell, type: v4, size: SWELL_WAVES }, uWind: { value: new Float32Array(4), type: v4 }, uDrift: two(), uSeaDir: two(), uSurf: two(), uBreak: { value: new Float32Array(4), type: v4 }, uStormAt: two(), uSun: { value: new Float32Array(SUN), type: 'vec3<f32>' }, uShelterAt: { value: new Float32Array(4), type: v4 }, uFoamAt: { value: this.foamAt, type: v4 }, uGloom: one(), uLevel: one(), uShoreSand: { value: new Float32Array([0.83, 0.76, 0.60]), type: 'vec3<f32>' }, uShallows: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' } });
    this.brightPass = new Pass(BRIGHT, { uFrom: none }, { uStep: two() });
    this.blurPass = new Pass(BLUR, { uFrom: none }, { uStep: two() });
    this.finalPass = new Pass(FINAL, { uScene: none, uNear: none, uFar: none, uNoise: n }, {
      uSize: two(), uScreen: two(), uPan: two(), uCam: two(), uZoom: one(), uTime: one(), uDark: one(), uDrift: two(), uStorm: { value: new Float32Array(4), type: v4 }, uNight: one(), uRain: one(), uLamps: { value: this.lamps, type: v4, size: LAMPS }, uTints: { value: this.tints, type: v4, size: LAMPS } }, true);

    this.underRoot.addChild(this.underPool, this.beast.shadow, this.rope);
    this.lifeRoot.addChild(this.beast.skin, this.lifePool);       // small fish pass over the creature
    this.resize();
    const watch = new ResizeObserver(([e]) => this.resize(e.devicePixelContentBoxSize?.[0]));
    try { watch.observe(canvas, { box: 'device-pixel-content-box' }); } catch { watch.observe(canvas); }
  }

  static async create(canvas: HTMLCanvasElement): Promise<View> {
    const renderer = new WebGLRenderer();
    const [color, surface] = await Promise.all([loadSheet(colorUrl), loadSheet(surfaceUrl)]);
    await renderer.init({ canvas, width: 2, height: 2, resolution: 1, antialias: false, background: 0 });
    return new View(renderer, canvas, color, surface);
  }

  /** Zoom in (above 0) or out (below 0), in whole steps. */
  setZoom(steps: number) { if (steps !== this.closer) { this.closer = steps; this.resize({ inlineSize: this.renderer.width, blockSize: this.renderer.height }); } }

  /** Where the boat is on screen, from 0 to 1. */
  get boatOnScreen() { return this.boatAt; }

  /** Forget the old world and jump the camera to the boat. */
  reset(sim: Sim) {
    this.leaves.n = 0;
    this.empty();
    for (const c of this.chunks.values()) c.land.destroy();
    this.chunks.clear();
    this.cam.x = sim.boat.x * ART; this.cam.y = sim.boat.y * ART;
    this.streakAt = null;
    this.clear = 2;
  }

  // Art pixels are always a whole number of screen pixels, so they stay square
  private resize(size?: ResizeObserverSize) {
    // Ask the browser for the exact number of screen pixels. Guessing can be one off, and that blurs everything.
    const ratio = devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
    const W = Math.max(64, size?.inlineSize ?? Math.round(r.width * ratio)), H = Math.max(64, size?.blockSize ?? Math.round(r.height * ratio));
    const zoom = Math.max(1, Math.round(Math.sqrt(W * H / AREA)) + this.closer);
    if (this.targets.length && W === this.renderer.width && H === this.renderer.height && zoom === this.zoom) return;
    this.zoom = zoom;
    this.w = Math.ceil(W / this.zoom) + 2; this.h = Math.ceil(H / this.zoom) + 2;
    this.renderer.resize(W, H);

    for (const p of [this.wavePass, this.scenePass, this.brightPass, this.blurPass, this.finalPass]) p.release();
    for (const t of this.targets) t.destroy(true);
    this.targets = [];
    const make = (w: number, h: number, smooth = false, wave = false) => {
      const t = RenderTexture.create({ width: Math.ceil(w), height: Math.ceil(h), resolution: 1, scaleMode: smooth ? 'linear' : 'nearest',
        ...(wave && this.canWave ? { format: 'rgba16float' as const } : {}) });
      this.targets.push(t);
      return t;
    };
    const { w, h } = this, gw = Math.ceil(w / 2) + EDGE * 2, gh = Math.ceil(h / 2) + EDGE * 2;
    this.under = make(w, h); this.life = make(w, h); this.mirror = make(w, h); this.stand = make(w, h); this.surface = make(w, h);
    this.field = make(gw, gh, true); this.scene = make(w, h, true);
    this.fieldPool.blendMode = 'none';               // the field's alpha is data (the sea floor's height), so it is copied, not blended
    this.near = [make(w / 4, h / 4, true), make(w / 4, h / 4, true)];
    this.far = [make(w / 16, h / 16, true), make(w / 16, h / 16, true)];
    this.waves = [make(gw, gh, true, true), make(gw, gh, true, true)];
    this.clear = 2;
  }

  /** `between`: how far we are from the last update to the next. `steps`: updates since the last frame. */
  /** `darkness` is night (1 − the Sunniness slider); `gloom`, `rain` and `thunder` are their sliders, 0 to 1. */
  draw(sim: Sim, between: number, dt: number, steps: number, darkness: number, gloom = 0, rain = 0, thunder = 0) {
    const b = sim.boat, prev = sim.prev, time = sim.time + between / 60, { w, h } = this;
    const bx = (prev.x + (b.x - prev.x) * between) * ART, by = (prev.y + (b.y - prev.y) * between) * ART;
    const angle = prev.a + angleBetween(prev.a, b.a) * between, speed = Math.hypot(b.vx, b.vy);

    // The camera looks ahead of the boat, and jumps if the boat has started again somewhere else
    const f = Math.hypot(bx - this.cam.x, by - this.cam.y) > 700 ? 1 : 1 - Math.exp(-2.2 * dt);
    this.cam.x += (bx + b.vx * ART * LOOK_AHEAD - this.cam.x) * f;
    this.cam.y += (by + b.vy * ART * LOOK_AHEAD - this.cam.y) * f;

    // Everything is drawn relative to the camera. The graphics card only ever
    // sees small numbers, so nothing jitters however far out you sail.
    // A slam's kick springs home: x'' = −ω²x − 2ζωx', about two swings a second, mostly gone after one
    const k = this.kick, om = Math.PI * 2 * 2.2, zeta = 0.35;
    for (let i = 0; i < 2; i++) {
      const h2 = dt / 2;
      k.vx += (-om * om * k.x - 2 * zeta * om * k.vx) * h2; k.vy += (-om * om * k.y - 2 * zeta * om * k.vy) * h2;
      k.x += k.vx * h2; k.y += k.vy * h2;
    }
    // Thunder's rumble: up to 7 pixels, falling as the 1.5 power of what is left of it, on a smooth wobble
    this.trauma = Math.max(0, this.trauma - dt / this.rumbleFor);
    const rumble = 7 * this.trauma * Math.sqrt(this.trauma);
    const wobble = (s: number) => (Math.sin(time * 7.1 + s) + 0.6 * Math.sin(time * 12.3 + 2.1 * s) + 0.4 * Math.sin(time * 17.9 + 3.7 * s)) / 2;
    const jolt = [Math.round(k.x + rumble * wobble(1)), Math.round(k.y + rumble * wobble(5))];
    const exactX = this.cam.x - w / 2 + 1 + jolt[0], exactY = this.cam.y - h / 2 + 1 + jolt[1], left = Math.floor(exactX), top = Math.floor(exactY);
    this.lastLeft = left; this.lastTop = top;
    this.boatAt = { x: (bx - exactX) / (w - 2), y: (by - exactY) / (h - 2) };

    // The weather comes first: while lightning strikes, the whole scene is lit as if by day
    this.sky(sim, time, dt, darkness, gloom, rain, thunder);
    darkness *= 1 - this.flash;
    this.sun = 1 - darkness;
    this.empty();
    const gx = Math.floor(left / 2) - EDGE, gy = Math.floor(top / 2) - EDGE;
    this.layOutBeast(sim, left, top, time, between);   // first, so small fish pass over it
    this.layOutWorld(sim, left, top, gx, gy, time, bx, by);

    // The boat rocks, and its lantern lights the way
    const bob = Math.sin(time * 2) * 0.9, turn = ((Math.round(angle / (Math.PI * 2) * SHIP) % SHIP) + SHIP) % SHIP;
    if (sim.sunk && this.wreck.ready) this.goDown(sim, sim.sunk + between / 60, bx - left, by - top, by, angle);
    else if (this.wreck.ready) this.ride(sim, bx - left, by - top, by, angle, time, dt);
    else {
      this.place(this.art['boat_' + turn], bx - left, by - top, by + 4, bob);
      this.lights.push({ x: bx - left - Math.cos(angle) * 36, y: by - top - Math.sin(angle) * 36, z: 30, radius: 230, color: LANTERN, flicker: 0.03 });
    }

    this.fly(dt, sim.sea.wind(time), left, top);
    this.blowLeaves(dt, sim.sea, time, sim.sea.wind(time), left, top);
    this.drawStanding();
    this.renderer.render({ container: this.fieldPool, target: this.field, clear: true, clearColor: [1, 0, 0, 1] });
    this.drawRope(sim, left, top);
    this.renderer.render({ container: this.underRoot, target: this.under, clear: true, clearColor: [0, 0, 0, 0] });
    this.renderer.render({ container: this.lifeRoot, target: this.life, clear: true, clearColor: [0, 0, 0, 0] });
    this.renderer.render({ container: this.mirrorPool, target: this.mirror, clear: true, clearColor: [0, 0, 0, 0] });
    this.renderer.render({ container: this.colorPool, target: this.stand, clear: true, clearColor: [0, 0, 0, 0] });
    this.renderer.render({ container: this.surfacePool, target: this.surface, clear: true, clearColor: [0, 0, 0, 0] });

    this.stepWaves(sim, steps, gx, gy, speed);

    this.blow(sim, left, top, time, dt);
    this.light(left, top, gx, gy, time, darkness);
    this.finish(left, top, exactX - left, exactY - top, time, darkness);
  }

  private empty() {
    for (const p of [this.underPool, this.lifePool, this.mirrorPool, this.fieldPool, this.colorPool, this.surfacePool]) p.reset();
    this.lights.length = 0; this.standing.length = 0;
  }

  private brace = 0; private flag = 0;
  // Spray thrown up when the bow buries itself in a sea: positions and speeds in art pixels, z up
  private drops = { x: new Float32Array(400), y: new Float32Array(400), z: new Float32Array(400), vx: new Float32Array(400), vy: new Float32Array(400), vz: new Float32Array(400), n: 0 };
  private dug = 0; private slam = 0; private slamAt = { x: 0, y: 0 };
  // The view shakes two ways. A slam throws it along her heading, and it springs home; thunder rumbles it,
  // smoothly, for as long as the roll lasts. Both by whole pixels.
  private kick = { x: 0, y: 0, vx: 0, vy: 0 };
  private trauma = 0; private rumbleFor = 1;
  private rumbles: { at: number; power: number; long: number }[] = [];
  private glow = 1;                            // how bright this strike's flash is: far ones are dimmer
  private dot: { big: Art; small: Art } | null = null;
  lastLeft = 0; lastTop = 0;                  // the screen's corner in the world, last frame            // the yards and pennants, which come round slowly

  /** The ship afloat, rolling and pitching on the swell, her yards braced to the wind and her pennants streaming. */
  private ride(sim: Sim, x: number, y: number, depth: number, angle: number, time: number, dt: number) {
    const { wreck } = this, r = sim.ride, wind = sim.sea.wind(time), toward = Math.atan2(wind.y, wind.x);
    const rel = angleBetween(angle, toward);              // where the wind blows to, from her point of view
    const ideal = Math.abs(rel) < Math.PI / 2 ? Math.max(-0.85, Math.min(0.85, rel)) : 0.85 * Math.sin(rel);
    // Square sails seen edge-on or from behind are just sticks, so the yards also turn to show you their faces
    let brace = ideal, best = Infinity;
    for (let b = -0.85; b <= 0.851; b += 0.034) {
      const cost = Math.abs(b - ideal) + 3 * Math.max(0, 0.7 - Math.sin(angle + b));      // positive: the bellied side faces you
      if (cost < best) { best = cost; brace = b; }
    }
    const ease = 1 - Math.exp(-dt / 1.2);
    this.brace += (brace - this.brace) * ease;
    this.flag += angleBetween(this.flag, rel) * Math.min(1, ease * 3);
    wreck.afloat(angle, r.pitch, r.roll, this.brace, this.flag, sim.boat.sail);
    this.show(x, y - r.heave * ART * 1.4, depth, true);

    // When her bow drives into a sea it throws spray up and over her, and you feel it
    const b = sim.boat, c = Math.cos(b.a), sn = Math.sin(b.a), bow = 12;
    const dig = sim.sea.at(b.x + c * bow, b.y + sn * bow, time)[0] - (r.heave - Math.sin(r.pitch) * bow);
    if (dig > 1.6 && this.dug <= 1.6 && wind.strength > 0.6) {
      const power = Math.min(1, (dig - 1) / 4) * Math.min(1, wind.strength);
      // The view is thrown on along her heading as she checks, 2 to 6 pixels, and springs back
      const throwOn = 40 + 110 * power;
      this.kick.vx += c * throwOn; this.kick.vy += sn * throwOn;
      this.trauma = Math.max(this.trauma, 0.25 * power); this.rumbleFor = Math.max(this.rumbleFor, 0.5);
      this.slam = Math.max(this.slam, 0.5 + 0.5 * power);
      const d = this.drops, bx = x + c * bow * ART, by = y + sn * bow * ART;
      this.slamAt = { x: (b.x + c * bow), y: (b.y + sn * bow) };
      for (let k = 0; k < 90 + 160 * power && d.n < 400; k++, d.n++) {
        const i = d.n, side = (Math.random() - 0.5) * 2, out = 25 + Math.random() * 90 * (0.4 + power);
        d.x[i] = bx + left0(this) + side * 8 * -sn; d.y[i] = by + top0(this) + side * 8 * c; d.z[i] = 4 + Math.random() * 8;
        d.vx[i] = c * out * 0.5 - sn * side * out + wind.x * (30 + 70 * Math.random()) * wind.strength;
        d.vy[i] = sn * out * 0.5 + c * side * out + wind.y * (30 + 70 * Math.random()) * wind.strength;
        d.vz[i] = 70 + Math.random() * 190 * (0.4 + power);
      }
    }
    this.dug = dig;
  }

  /** The anchor rope, from the bow down to the anchor on the bottom: taut and straight, or sagging when she rides up to it. */
  private drawRope(sim: Sim, left: number, top: number) {
    const g = this.rope, a = sim.anchor, b = sim.boat;
    g.clear();
    if (!a || sim.sunk) return;
    const bx = (b.x + Math.cos(b.a) * 10) * ART - left, by = (b.y + Math.sin(b.a) * 10) * ART - top;
    if (!a.holds) { g.circle(bx, by + 3, 1.5).fill({ color: 0x3a2a1c, alpha: 0.8 }); return; }      // hanging straight down, into the deep
    const ax = a.x * ART - left, ay = a.y * ART - top, slack = Math.max(0, 1 - Math.hypot(ax - bx, ay - by) / (24 * ART));
    // A little sag sideways when the rope is slack, and the anchor itself: a stone with a hole, lying on the sand
    g.moveTo(bx, by).quadraticCurveTo((bx + ax) / 2 + slack * 10, (by + ay) / 2 + slack * 14, ax, ay).stroke({ width: 1.2, color: 0x4a3524, alpha: 0.85 });
    g.roundRect(ax - 3, ay - 2.5, 6, 5, 1.5).fill({ color: 0x5c5650, alpha: 0.95 }).circle(ax, ay - 0.5, 0.9).fill({ color: 0x2a2622 });
  }

  /** Torn leaves: blown downwind with the gusts, fluttering down and tumbling end over end, gone when they land. */
  private blowLeaves(dt: number, sea: Sim['sea'], time: number, wind: { x: number; y: number; strength: number }, left: number, top: number) {
    const l = this.leaves;
    if (!this.leaf) {
      // Two greens from the palms, flat on and edge on, for the tumble
      const pixels = new Uint8Array([126, 196, 64, 255, 92, 160, 50, 255, 128, 128, 0, 255, 128, 128, 0, 255, 70, 128, 44, 255, 0, 0, 0, 0, 128, 128, 0, 255, 0, 0, 0, 0]);
      const source = new BufferImageSource({ resource: pixels, width: 4, height: 2, format: 'rgba8unorm', scaleMode: 'nearest', alphaMode: 'no-premultiply-alpha' });
      const art = (fx: number, w: number, h: number): Art => ({ color: new Texture({ source, frame: new Rectangle(fx, 0, w, h) }), surface: new Texture({ source, frame: new Rectangle(fx + 2, 0, w, h) }), ax: 0, ay: 0 });
      this.leaf = { flat: art(0, 2, 1), edge: art(0, 1, 2) };
    }
    for (let i = 0; i < l.n; i++) {
      l.age[i] += dt;
      const gust = sea.gust(l.x[i] / ART, l.y[i] / ART, time), push = (60 + 90 * gust) * wind.strength;
      l.vx[i] += (wind.x * push - l.vx[i]) * dt * 2; l.vy[i] += (wind.y * push - l.vy[i]) * dt * 2;
      const flutter = Math.sin(l.age[i] * 9 + l.seed[i]);
      l.x[i] += (l.vx[i] - wind.y * flutter * 25) * dt; l.y[i] += (l.vy[i] + wind.x * flutter * 25) * dt;
      l.z[i] += (-16 + 22 * flutter) * dt;
      if (l.z[i] < 0 || l.age[i] > 6) {                       // landed: swap in the last one
        const j = --l.n;
        for (const a of [l.x, l.y, l.z, l.vx, l.vy, l.age, l.seed]) a[i] = a[j];
        i--; continue;
      }
      const art = Math.sin(l.age[i] * 7 + l.seed[i] * 2) > 0 ? this.leaf.flat : this.leaf.edge;
      this.standing.push({ y: l.y[i] + 30, art, strip: null, x: Math.round(l.x[i] - left), top: Math.round(l.y[i] - l.z[i] - top) });
    }
  }

  /** Spray in flight: it falls, blows downwind, and is gone when it lands. */
  private fly(dt: number, wind: { x: number; y: number; strength: number }, left: number, top: number) {
    const d = this.drops;
    if (!this.dot) {
      const pixels = new Uint8Array([240, 250, 255, 255, 240, 250, 255, 255, 240, 250, 255, 255, 240, 250, 255, 255, 128, 128, 0, 255, 128, 128, 0, 255, 128, 128, 0, 255, 128, 128, 0, 255]);
      const source = new BufferImageSource({ resource: pixels, width: 4, height: 2, format: 'rgba8unorm', scaleMode: 'nearest', alphaMode: 'no-premultiply-alpha' });
      const art = (size: number): Art => ({ color: new Texture({ source, frame: new Rectangle(0, 0, size, size) }), surface: new Texture({ source, frame: new Rectangle(2, 0, size, size) }), ax: 0, ay: 0 });
      this.dot = { big: art(2), small: art(1) };
    }
    for (let i = 0; i < d.n; i++) {
      d.vz[i] -= 260 * dt;
      d.vx[i] += (wind.x * 90 * wind.strength - d.vx[i]) * dt * 1.5;
      d.vy[i] += (wind.y * 90 * wind.strength - d.vy[i]) * dt * 1.5;
      d.x[i] += d.vx[i] * dt; d.y[i] += d.vy[i] * dt; d.z[i] += d.vz[i] * dt;
      if (d.z[i] < 0) {                                         // landed: swap in the last one
        const j = --d.n;
        for (const a of [d.x, d.y, d.z, d.vx, d.vy, d.vz]) a[i] = a[j];
        i--; continue;
      }
      this.standing.push({ y: d.y[i] + 40, art: i % 3 ? this.dot.big : this.dot.small, strip: null, x: Math.round(d.x[i] - left), top: Math.round(d.y[i] - d.z[i] - top) });
    }
  }

  /** Put the ship's latest pictures in the scene: in the water, standing, as a shadow and as a reflection. */
  private show(x: number, y: number, depth: number, afloat: boolean) {
    const { wreck } = this, { lantern, line } = wreck;
    if (!afloat) this.underPool.put(wreck.below.color, Math.round(x), Math.round(y), wreck.below.ax, wreck.below.ay);
    this.standing.push({ y: depth + line.y + 8, art: wreck.above, strip: null, x, top: y });
    if (afloat) this.standing.push({ y: depth + 24, kind: 'shadow', art: wreck.above, strip: null, x, top: y });
    // Her reflection hangs from wherever she meets the water
    const foot = Math.round(y + line.y), m = this.mirrorPool.put(wreck.above.color, x, foot, wreck.above.ax, wreck.above.ay + line.y / wreck.above.color.height);
    m.scale.y = -0.92;
    if (lantern.z > 0) this.lights.push({ x: x + lantern.x, y: y + lantern.y, z: lantern.z, radius: 230 * Math.min(1, lantern.z / 14), color: LANTERN, flicker: afloat ? 0.03 : 0.2, reveal: 44 * Math.min(1, lantern.z / 14) });
  }

  private goDown(sim: Sim, t: number, x: number, y: number, depth: number, angle: number) {
    this.wreck.draw(angle, t, sim.ride, this.brace, this.flag);
    this.show(x, y - sim.ride.heave * ART * Math.max(0, 1 - t), depth, false);
  }

  // ---------- Laying out ----------
  private layOutWorld(sim: Sim, left: number, top: number, gx: number, gy: number, time: number, bx: number, by: number) {
    const x0 = Math.floor((left - MARGIN) / CHUNK_ART), x1 = Math.floor((left + this.w + MARGIN) / CHUNK_ART);
    const y0 = Math.floor((top - MARGIN) / CHUNK_ART), y1 = Math.floor((top + this.h + MARGIN) / CHUNK_ART);
    if (this.chunks.size > MAX_CHUNKS) this.forgetFar(x0, x1, y0, y1);

    const sea = sim.sea, wind = sea.wind(time);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const { land, decor } = this.chunk(sim, cx, cy), X = cx * CHUNK_ART - left, Y = cy * CHUNK_ART - top;
      this.fieldPool.put(land.field, cx * CHUNK_ART / 2 - gx, cy * CHUNK_ART / 2 - gy);
      if (land.deep) this.underPool.put(land.deep, X, Y);
      for (const s of land.strips) {
        const y = Y + s.row * STRIP + STRIP - STRIP_H;
        if (y < this.h && y + STRIP_H > 0) this.standing.push({ y: cy * CHUNK_ART + s.row * STRIP, art: null, strip: s, x: X, top: y });
      }
      for (const t of decor.things) {
        const x = t.x - left, y = t.y - top;
        if (x < -60 || x > this.w + 60 || y < -60 || y > this.h + 120) continue;
        // Plants sway by switching between drawings, never by bending the pixels of one.
        // They lean the way the wind blows, harder as each gust runs through them.
        let pose = 0;
        if (t.frames) {
          const gust = sea.gust(t.x / ART, t.y / ART, time), sway = Math.sin(this.sway + t.phase) + 0.35 * Math.sin(time * 2.9 + t.phase * 2);
          // In a gale they are bent hard over and whipped back and forth, worst as each gust goes through
          const g = this.gale, whip = g * (0.6 * Math.sin(this.thrash + t.phase * 3) + 0.4 * Math.sin(1.83 * this.thrash + t.phase * 5)) * (0.5 + gust);
          const lean = wind.x * Math.min(1 + 0.4 * g, wind.strength * 0.9 + gust * 0.7);
          pose = Math.round(Math.min(1, Math.max(0, 0.5 + 0.5 * (lean * 0.75 + sway * (0.12 + 0.25 * Math.min(1, wind.strength) + 0.3 * gust) + whip * 0.55))) * (t.frames - 1));
          // and the gusts tear leaves off them
          const l = this.leaves;
          if (t.name.startsWith('palm') && g > 0.05 && l.n < 160 && Math.random() < this.frameDt * g * g * (0.3 + gust) * 3) {
            const i = l.n++;
            l.x[i] = t.x + (Math.random() - 0.5) * 16; l.y[i] = t.y; l.z[i] = 52 + 20 * Math.random();   // from the crown
            l.vx[i] = wind.x * 40; l.vy[i] = wind.y * 40; l.age[i] = 0; l.seed[i] = Math.random() * 6.3;
          }
        }
        const art = this.art[t.name === 'fire' ? 'fire_' + Math.floor(time * 9 + t.phase) % 4 : t.frames ? `${t.name}_${pose}` : t.name];
        // A palm in front of the boat turns see-through, so you never lose yourself
        const hides = t.y > by && Math.abs(t.x - bx) < 70 && t.y - t.h - 28 > by - 80 && t.y - t.h - 104 < by + 16;
        if (t.wet && t.name.startsWith('rock')) {      // the part of it below the water
          const base = this.art['rockbase_' + t.name[5]];
          this.underPool.put(base.color, x, y, base.ax, base.ay);
        }
        this.place(art, x, y, t.y, t.h, hides && /^(palm|olive|cypress)/.test(t.name));
      }
      for (const l of decor.lights) {
        const x = l.x - left, y = l.y - top;
        if (x > -l.radius && x < this.w + l.radius && y > -l.radius && y < this.h + l.radius) this.lights.push({ ...l, x, y });
      }
      for (const s of decor.swimmers) this.swim(s, left, top, time);
    }
    // Paint one more chunk ahead of time, so sailing into new water never hitches
    ahead: for (let cy = y0 - 1; cy <= y1 + 1; cy++) for (let cx = x0 - 1; cx <= x1 + 1; cx++)
      if (!this.chunks.has(cx + ',' + cy)) { this.chunk(sim, cx, cy); break ahead; }
  }

  /** Everything that swims follows a lazy figure of eight and faces the way it is going. */
  private swim(s: Decor['swimmers'][0], left: number, top: number, time: number) {
    const big = s.kind === 'ray' || s.kind === 'shark', t = time * s.speed * (s.kind === 'shark' ? 0.24 : s.kind === 'ray' ? 0.2 : 0.4) + s.phase;
    const [wx, wy] = route(s, t), x = wx - left, y = wy - top;
    if (x < -70 || y < -70 || x > this.w + 70 || y > this.h + 70) return;
    const vx = Math.cos(t), vy = Math.cos(t * 2) * 0.8, frame = Math.floor(time * (s.kind === 'shark' ? 5 : 3) + s.phase) & 3;
    const a = this.art[big ? `${s.kind}_${frame}` : `fish_${vx > 0 ? 'r' : 'l'}${s.kind[4]}`], turn = big ? Math.atan2(vy, vx) : 0;
    const shadow = this.underPool.put(a.color, x + 7, y + (big ? 13 : 8), a.ax, a.ay);   // on the sand below
    shadow.rotation = turn; shadow.tint = 0x1b6f86; shadow.alpha = 0.42;
    this.lifePool.put(a.color, x, y, a.ax, a.ay).rotation = turn;
  }

  private layOutBeast(sim: Sim, left: number, top: number, time: number, between: number) {
    this.spikeWas.set(this.spikeNow);
    for (let i = 0; i < SPIKES; i++) this.spikeNow[i * 3 + 2] = 0;
    this.beast.hide();
    const m = sim.beast;
    if (!m) return;
    const points = this.beast.lay(m, between, ART, left, top, this.w, this.h, time, this.sun,
      (x, y) => sim.world.ground(Math.floor(x / ART / TILE), Math.floor(y / ART / TILE)) >= Ground.Shelf);
    const along = (t: number) => points[Math.round(t * (points.length - 1))];
    for (let i = 0; i < SPIKES; i++) {
      const k = spike(m, i, time, between), x = k.x * ART, y = k.y * ART;
      this.spikeNow.set([k.x, k.y, k.out], i * 3);
      const size = Math.max(0, Math.round(k.out * 5.4) - 1), turn = ((Math.round(k.heading / (Math.PI * 2) * 16) % 16) + 16) % 16;
      this.place(this.art[`spike_${Math.min(4, size)}_${turn}`], x - left, y - top, y, 0);
    }
    const [x, y] = along(38 / BODY);                  // its eyes, at night
    this.lights.push({ x: x - left, y: y - top, z: 6, radius: 74, color: [0.22, 0.34, 0.26], flicker: 0.12, reveal: 34, tint: EMBER });
    // and in a black storm, the fire between its plates is all you see of it
    for (const at of [0.3, 0.5, 0.7, 0.88]) {
      const [ex, ey] = along(at);
      this.flames.push({ x: ex - left, y: ey - top, z: 0, radius: 0, color: EMBER, flicker: 0, reveal: 26, tint: EMBER, strength: 0.55 });
    }
  }

  /** Something upright. `depth` decides what it is in front of, `lift` raises it off the water. */
  private place(art: Art, x: number, y: number, depth: number, lift: number, ghost = false) {
    this.standing.push({ y: depth, kind: ghost ? 'ghost' : undefined, art, strip: null, x, top: y - lift });
    this.standing.push({ y: depth + 20, kind: 'shadow', art, strip: null, x, top: y - lift });
    this.mirrorPool.put(art.color, x, y + lift + 1, art.ax, art.ay).scale.y = -0.92;
  }

  private drawStanding() {
    this.standing.sort((a, b) => a.y - b.y);
    for (const s of this.standing) {
      if (s.strip) { this.colorPool.put(s.strip.color, s.x, s.top); this.surfacePool.put(s.strip.surface, s.x, s.top); continue; }
      const a = s.art!, x = Math.round(s.x), y = Math.round(s.top);
      if (s.kind === 'shadow') {                      // the sprite itself, laid flat on the ground away from the sun
        const flat = this.colorPool.put(a.color, x, y, a.ax, a.ay);
        // A point h up casts its shadow h·SHADOW away along the ground: here that is a flip, a squash and a lean
        flat.scale.y = -Math.hypot(SHADOW.x, SHADOW.y); flat.skew.x = Math.atan2(SHADOW.x, SHADOW.y); flat.tint = SHADE; flat.alpha = 0.34 * this.sun;
        continue;
      }
      const up = this.colorPool.put(a.color, x, y, a.ax, a.ay);
      if (s.kind === 'ghost') { up.alpha = 0.34; continue; }
      this.surfacePool.put(a.surface, x, y, a.ax, a.ay);
    }
  }

  // ---------- The passes ----------
  private stepWaves(sim: Sim, steps: number, gx: number, gy: number, speed: number) {
    if (!this.canWave) return;
    const u = this.wavePass.set, b = sim.boat, p = sim.prev;
    if (this.clear) { for (const t of this.waves) this.renderer.render({ container: new Container(), target: t, clear: true, clearColor: [0, 0, 0, 1] }); this.gridAt = { x: gx, y: gy }; this.clear = 0; }
    const runs = Math.max(1, Math.min(3, steps));
    for (let n = 0; n < runs; n++) {
      const moved = gx !== this.gridAt.x || gy !== this.gridAt.y;
      if (!steps && !moved) return;
      // Boat positions for this step, worked back from the newest one
      const back = Math.max(0, steps - 1 - n), dx = b.x - p.x, dy = b.y - p.y;
      u.uGrid.set([this.field.width, this.field.height]);
      u.uShift.set([gx - this.gridAt.x, gy - this.gridAt.y]);
      const bow = 5, cb = Math.cos(b.a) * bow, sb = Math.sin(b.a) * bow;      // the bow does the cutting
      u.uBoat.set([p.x - dx * back + cb - gx, p.y - dy * back + sb - gy, b.x - dx * back + cb - gx, b.y - dy * back + sb - gy]);
      for (let i = 0; i < SPIKES; i++) {
        const now = i * 3, was = this.spikeWas[now + 2] > 0, k = (f: number, axis: number) => {
          const to = this.spikeNow[now + axis], from = was ? this.spikeWas[now + axis] : to;
          return from + (to - from) * f - (axis ? gy : gx);
        };
        this.spikeMove.set([k(n / runs, 0), k(n / runs, 1), k((n + 1) / runs, 0), k((n + 1) / runs, 1)], i * 4);
        this.spikeOut[i * 4] = steps ? this.spikeNow[now + 2] : 0;
      }
      u.uPush = Math.min(1.4, speed / 72) * 0.45;
      const { x, y, wide, foam, heave } = this.wreck.churn(sim.sunk);                             // a sinking ship makes the sea boil
      u.uSink.set([b.x + x / ART - gx, b.y + y / ART - gy, wide / ART, foam]); u.uHeave = heave;
      if (!sim.sunk && this.slam > 0.05) {                                                       // white water where the bow went in
        u.uSink.set([this.slamAt.x - gx, this.slamAt.y - gy, 4 + 5 * this.slam, this.slam * 0.9]); u.uHeave = n === 0 ? 0.05 * this.slam : 0;
        this.slam *= 0.82;
      }
      this.wavePass.run(this.renderer, this.waves[1], { uPrev: this.waves[0], uField: this.field });
      this.waves.reverse();
      this.gridAt = { x: gx, y: gy };
    }
  }

  /** Hand the swell and the wind to the graphics card, measured from the screen's corner so the numbers stay small. */
  private blow(sim: Sim, left: number, top: number, time: number, dt: number) {
    this.shelterMap(sim, left, top);
    const sea = sim.sea, amp = sea.swell(time), wind = sea.wind(time), x = left / ART, y = top / ART;
    let biggest = 0, dx = 0, dy = 0, energy = 0, w = 0;
    for (let i = 0; i < SWELL_WAVES; i++) {
      this.swell.set([sea.kx[i], sea.ky[i], amp[i], sea.phaseAt(i, x, y, time)], i * 4);
      biggest = Math.max(biggest, amp[i]);
      const e = amp[i] * amp[i] / sea.k[i];                 // which way the energy runs
      dx += sea.kx[i] * e; dy += sea.ky[i] * e; energy += amp[i] * amp[i]; w += sea.w[i] * amp[i] * amp[i];
    }
    // Breakers arrive at the swell's own beat, slowed a little so each one has time to run in
    this.surf = (this.surf + (energy ? w / energy : 1.6) * 0.7 * dt) % (Math.PI * 2 * 6.7 * 100);
    const u = this.scenePass.set;
    u.uWind.set([wind.x, wind.y, wind.strength, Math.max(0.02, biggest)]);
    this.drift.x = (this.drift.x + wind.x * wind.strength * dt * 0.012) % 1; this.drift.y = (this.drift.y + wind.y * wind.strength * dt * 0.012) % 1;
    u.uDrift.set([this.drift.x, this.drift.y]);
    // Patches repeat every 52·256 art pixels and the lace every 256, so wrapping there changes nothing
    this.foamAt[0] = (this.foamAt[0] + wind.x * 9 * dt) % 13312; this.foamAt[1] = (this.foamAt[1] + wind.y * 9 * dt) % 13312;
    this.foamAt[2] = (this.foamAt[2] + wind.x * 12 * dt) % 256; this.foamAt[3] = (this.foamAt[3] + wind.y * 12 * dt) % 256;
    u.uFoamAt.set(this.foamAt);
    this.sway = (this.sway + (1.1 + wind.strength) * dt) % (Math.PI * 2000);
    this.gale = Math.min(1, Math.max(0, (wind.strength - 0.6) / 0.6));     // from above a fresh breeze (Wind 150) to full at Wind 300
    this.thrash = (this.thrash + (2 + 9 * this.gale) * dt) % (Math.PI * 2000);
    this.frameDt = dt;
    const n = Math.hypot(dx, dy) || 1;
    u.uSeaDir.set([dx / n, dy / n]);
    u.uSurf.set([this.surf, 0]);
    // Whitecaps cover a share W = 3.84e-6 U^3.41 of the sea at wind speed U m/s (Monahan). Taking the surface
    // height as Gaussian with spread σ, the crests that break are the ones above z σ, where P(η > z σ) = W.
    // How rough it is comes from the sea, not the moment's wind, so the waves and the white water
    // rise and fall together. Eased, so a slider jump doesn't snap it either.
    const sigma = Math.sqrt(energy / 2), U = 14 * this.felt, W = Math.min(0.3, 3.84e-6 * U ** 3.41), rough = this.rough;
    this.spray = (this.spray + (60 + 70 * wind.strength) * dt) % 15360;
    u.uBreak.set([W > 1e-4 ? tail(W) * sigma : 1e6, Math.max(sigma, 0.01), rough, this.spray]);
    // Streaks are laid along the wind, measured from the middle of the screen. When the camera moves,
    // the middle moves through them; when the wind turns, they turn about the middle, so nothing slides.
    const cx = left + this.w / 2, cy = top + this.h / 2;
    let at = this.streakAt;
    if (!at) at = this.streakAt = { along: (cx * wind.x + cy * wind.y) % 15360, across: (-cx * wind.y + cy * wind.x) % 640, left: cx, top: cy };
    const mx = cx - at.left, my = cy - at.top;
    at.along = (at.along + mx * wind.x + my * wind.y) % 15360; at.across = (at.across - mx * wind.y + my * wind.x) % 640;
    at.left = cx; at.top = cy;
    const { along, across } = at;
    this.rainFall = (this.rainFall + (240 + 160 * this.rain) * dt) % 4864;
    this.scenePass.set.uGloom = this.gloom;
    // Black sand and a dark floor make a fire island's shallows dim and steely; elsewhere the sand is pale. It follows
    // the archipelago you are in, eased, as only one is ever on screen
    const b = sim.boat, aim = lookAt(sim.world, Math.floor(b.x / TILE), Math.floor(b.y / TILE)) === 'volcanic' ? 1 : 0;
    this.fire += (aim - this.fire) * Math.min(1, dt * 0.8);
    const f = this.fire, mix = (a: number[], c: number[]) => a.map((v, k) => v + (c[k] - v) * f);
    this.scenePass.set.uShoreSand.set(mix([0.83, 0.76, 0.60], [0.20, 0.25, 0.28]));
    this.scenePass.set.uShallows.set(mix([1, 1, 1], [0.55, 0.72, 0.80]));
    this.scenePass.set.uLevel = LAND + sim.sea.level(time);
    this.weather.set([this.gloom, this.flash, Math.max(-0.9, Math.min(0.9, wind.x * wind.strength * 0.7)), this.rainFall]);
    u.uStormAt.set([along, across]);
  }

  /** A picture of the shelter under the screen, one texel per tile and wave, redone when the view moves a tile or a field changes. */
  private shelterMap(sim: Sim, left: number, top: number) {
    const tile = CELL * ART, x0 = Math.floor(left / tile) - 1, y0 = Math.floor(top / tile) - 1;
    const across = Math.ceil(this.w / tile) + 3, down = Math.ceil(this.h / tile) + 3, groups = SWELL_WAVES / 4, made = this.shelterMade;
    if (across !== made.across || down !== made.down) {
      this.shelterTexture?.destroy(true);
      this.shelterPixels = new Uint8Array(across * groups * down * 4);
      this.shelterTexture = new Texture({ source: new BufferImageSource({ resource: this.shelterPixels, width: across * groups, height: down, format: 'rgba8unorm', scaleMode: 'linear', alphaMode: 'no-premultiply-alpha' }) });
      Object.assign(made, { across, down, version: -1 });
    }
    if (x0 !== made.x || y0 !== made.y || sim.shelter.version !== made.version) {
      const px = this.shelterPixels, row = across * groups * 4;
      for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
        const kept = sim.shelter.gains((x0 + i + 0.5) * CELL, (y0 + j + 0.5) * CELL, this.kept);
        for (let w = 0; w < SWELL_WAVES; w++) px[j * row + ((w >> 2) * across + i) * 4 + (w & 3)] = Math.round(kept[w] * 255);
      }
      // The beach gets the swell of the water beside it, two tiles in, so the drawing can run waves up it.
      // (On the water this changes nothing: the swell already fades out to nothing at the shoreline.)
      for (let pass = 0; pass < 2; pass++) {
        const before = px.slice();
        for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
          if (sim.world.ground(x0 + i, y0 + j) < Ground.Sand) continue;
          for (let c = 0; c < groups * 4; c++) {
            const at = j * row + ((c >> 2) * across + i) * 4 + (c & 3);
            let most = before[at];
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const ni = i + di, nj = j + dj;
              if (ni >= 0 && nj >= 0 && ni < across && nj < down) most = Math.max(most, before[nj * row + ((c >> 2) * across + ni) * 4 + (c & 3)]);
            }
            px[at] = most;
          }
        }
      }
      this.shelterTexture!.source.update();
      Object.assign(made, { x: x0, y: y0, version: sim.shelter.version });
    }
    this.scenePass.set.uShelterAt.set([x0 * tile - left, y0 * tile - top, across, down]);
  }

  /**
   * The weather overhead. How rough the sea is comes from the sea itself (the wind, as the waves have caught up
   * with it), and drives the white water. Storm cloud, rain and thunder come from their own sliders, the first
   * two eased so a jump doesn't snap them. By night, storm cloud blacks everything out.
   */
  private sky(sim: Sim, time: number, dt: number, darkness: number, gloom: number, rain: number, thunder: number) {
    const felt = sim.sea.state(time).strength;
    if (this.felt < 0) this.felt = felt;
    this.felt += (felt - this.felt) * (1 - Math.exp(-dt / 3));
    const storm = Math.min(1, Math.max(0, (this.felt - 0.6) / 0.7)), rough = storm * storm * (3 - 2 * storm);
    const ease = 1 - Math.exp(-dt / 2);
    this.gloom = this.gloom < 0 ? gloom : this.gloom + (gloom - this.gloom) * ease;
    this.rain = this.rain < 0 ? rain : this.rain + (rain - this.rain) * ease;
    const cloud = this.gloom, dark = Math.min(1, Math.max(0, (darkness - 0.35) / 0.55)), night = cloud * dark * dark * (3 - 2 * dark);
    // A flash, a flicker, then a second, brighter flash, and an afterglow that is longer by night
    // Each strike is somewhere between a quarter of a kilometre and three away. Its light is here at once;
    // its sound comes at 343 m/s, so about three seconds later for every kilometre: a crack and a hard shake
    // close by, a long low roll from far off. Far strikes flash dimmer.
    if (thunder > 0.02 && time > this.nextStrike) {
      const km = 0.25 + 2.75 * Math.random();
      this.strike = time; this.glow = Math.min(1, 1.15 - 0.25 * km);
      this.rumbles.push({ at: time + km * 1000 / 343, power: Math.max(0.3, Math.min(1, 1.15 - 0.33 * km)), long: 0.6 + 0.9 * km });
      this.nextStrike = time + (night > 0.3 ? 2 + Math.random() * 7 : 3 + Math.random() * 12) / thunder;
    }
    if (this.strike > time) { this.strike = -99; this.rumbles = []; }   // the clock went back (a new sea)
    if (thunder <= 0.02) this.nextStrike = Math.min(this.nextStrike, time + 1);   // turned on again, it soon strikes
    for (let i = this.rumbles.length - 1; i >= 0; i--) {
      const r = this.rumbles[i];
      if (r.at > time) continue;
      if (r.power >= this.trauma) { this.trauma = r.power; this.rumbleFor = r.long; }
      this.rumbles.splice(i, 1);
    }
    const since = time - this.strike, fade = night > 0.3 ? 4.5 : 9;
    this.flash = this.glow * (since < 0.05 ? 0.8 : since < 0.11 ? 0.15 : since < 0.17 ? 1 : since < 1.2 ? Math.exp(-(since - 0.17) * fade) * 0.75 : 0);
    this.rough = rough; this.night = night;
  }

  private light(left: number, top: number, gx: number, gy: number, time: number, darkness: number) {
    // Keep the lights that matter most: big ones and ones near the middle
    const cx = this.w / 2, cy = this.h / 2, score = (l: Light) => l.radius * 3 - Math.hypot(l.x - cx, l.y - cy);
    const list = this.lights.length > LIGHTS ? this.lights.sort((a, b) => score(b) - score(a)).slice(0, LIGHTS) : this.lights;
    const power = 0.04 + 1.16 * darkness;
    list.forEach((l, i) => {
      const k = power * (1 + Math.sin(time * 7 + l.x * 0.01 + i) * l.flicker + Math.sin(time * 13.7 + i * 2) * l.flicker * 0.6);
      this.lightPos.set([l.x, l.y, l.z, l.radius], i * 4);
      this.lightColor.set([l.color[0] * k, l.color[1] * k, l.color[2] * k, 0], i * 4);
    });
    const u = this.scenePass.set;
    u.uSize.set([this.w, this.h]); u.uCam.set([wrap(left), wrap(top)]);
    u.uGrid.set([this.field.width, this.field.height]); u.uGridAt.set([left / 2 - gx, top / 2 - gy]);
    u.uTime = time; u.uDark = darkness; u.uLightCount = list.length;
    this.scenePass.run(this.renderer, this.scene, {
      uWaves: this.waves[0], uField: this.field, uUnder: this.under, uLife: this.life, uMirror: this.mirror, uStand: this.stand, uSurface: this.surface, uShelter: this.shelterTexture! });
  }

  private finish(left: number, top: number, panX: number, panY: number, time: number, darkness: number) {
    const shrink = (from: RenderTexture, [a, b]: [RenderTexture, RenderTexture], pass: Pass) => {
      pass.set.uStep.set([1 / from.width, 1 / from.height]); pass.run(this.renderer, a, { uFrom: from });
      this.blurPass.set.uStep.set([1 / a.width, 0]); this.blurPass.run(this.renderer, b, { uFrom: a });
      this.blurPass.set.uStep.set([0, 1 / a.height]); this.blurPass.run(this.renderer, a, { uFrom: b });
    };
    shrink(this.scene, this.near, this.brightPass);
    shrink(this.near[0], this.far, this.blurPass);
    const u = this.finalPass.set;
    u.uSize.set([this.w, this.h]); u.uScreen.set([this.renderer.width, this.renderer.height]);
    u.uPan.set([panX, panY]); u.uCam.set([wrap(left), wrap(top)]);
    u.uZoom = this.zoom; u.uTime = time; u.uDark = darkness; u.uDrift.set([this.drift.x, this.drift.y]);
    u.uStorm.set(this.weather); u.uNight = this.night; u.uRain = this.rain;
    // The flames nearest the middle of the screen keep a little light round them in a black storm
    this.lamps.fill(0);
    const cx = this.w / 2, cy = this.h / 2;
    [...this.lights.filter(l => l.reveal), ...this.flames].sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy)).slice(0, LAMPS)
      .forEach((l, i) => { this.lamps.set([l.x, l.y - l.z, l.reveal!, l.strength ?? 1], i * 4); this.tints.set([...(l.tint ?? WARM), 0], i * 4); });
    this.flames.length = 0;
    this.finalPass.run(this.renderer, null, { uScene: this.scene, uNear: this.near[0], uFar: this.far[0] });
  }

  // ---------- Chunks ----------
  private chunk(sim: Sim, cx: number, cy: number): Chunk {
    const key = cx + ',' + cy;
    const version = sim.world.version(cx, cy);
    let c = this.chunks.get(key);
    if (!c || c.version !== version) {                // new, or a tile changed
      c?.land.destroy();
      this.chunks.set(key, c = { land: paintLand(sim.world, cx, cy), decor: decorate(sim.world, cx, cy), version });
    }
    return c;
  }

  private forgetFar(x0: number, x1: number, y0: number, y1: number) {
    for (const [key, c] of this.chunks) {
      const [cx, cy] = key.split(',').map(Number);
      if (cx >= x0 - 2 && cx <= x1 + 2 && cy >= y0 - 2 && cy <= y1 + 2) continue;
      c.land.destroy();
      this.chunks.delete(key);
    }
  }
}

const left0 = (v: View) => v.lastLeft, top0 = (v: View) => v.lastTop;

/** The z with P(Z > z) = p for a standard normal, for small p (Abramowitz and Stegun 26.2.23). */
function tail(p: number) {
  const t = Math.sqrt(-2 * Math.log(p));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
}

const wrap = (v: number) => ((v % WRAP) + WRAP) % WRAP;

async function loadSheet(url: string): Promise<TextureSource> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return new ImageSource({ resource: image, scaleMode: 'nearest' });
}

/** A layer of sprites that is refilled every frame without creating new ones. */
class Pool extends Container {
  private used = 0;

  /** Hide everything and let go of the textures, so old chunks can be freed. */
  reset() {
    for (let i = 0; i < this.used; i++) { const s = this.children[i] as Sprite; s.visible = false; s.texture = Texture.EMPTY; }
    this.used = 0;
  }

  put(texture: Texture, x: number, y: number, ax = 0, ay = 0): Sprite {
    const s = (this.children[this.used] as Sprite | undefined) ?? this.addChild(new Sprite());
    this.used++;
    s.visible = true;
    s.texture = texture;
    s.anchor.set(ax, ay);
    s.position.set(x, y);
    s.scale.set(1);
    s.skew.set(0);
    s.tint = 0xffffff;
    s.alpha = 1;
    s.rotation = 0;
    return s;
  }
}

type Uniforms = Record<string, { value: unknown; type: string; size?: number }>;

/** One shader run over a whole texture, or over the screen. */
class Pass {
  private root = new Container();
  private used = new Set<string>();
  private shader: Shader;
  readonly set: any;

  constructor(fragment: string, textures: Record<string, TextureSource>, uniforms: Uniforms, flip = false) {
    const geometry = new MeshGeometry({ positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), uvs: new Float32Array(8), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) });
    this.shader = Shader.from({
      gl: { vertex: FULLSCREEN, fragment },
      resources: { ...textures, params: { ...uniforms, uFlip: { value: flip ? 1 : 0, type: 'f32' } } } as never,
    });
    this.set = (this.shader.resources as { params: { uniforms: unknown } }).params.uniforms;
    const mesh = new Mesh({ geometry, shader: this.shader as never });
    mesh.state.blend = false;
    this.root.addChild(mesh);
  }

  /** Let go of the textures from the last run, so they can be destroyed. */
  release() {
    for (const name of this.used) (this.shader.resources as Record<string, unknown>)[name] = Texture.EMPTY.source;
    this.used.clear();
  }

  run(renderer: WebGLRenderer, target: RenderTexture | null, textures: Record<string, Texture>) {
    for (const [name, t] of Object.entries(textures)) { (this.shader.resources as Record<string, unknown>)[name] = t.source; this.used.add(name); }
    renderer.render(target ? { container: this.root, target, clear: false } : { container: this.root, clear: false });
  }
}


