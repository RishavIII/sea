import { Controls } from './input';
import { Beast } from './sim/beast';
import { Sim, STEP } from './sim/sim';
import { View } from './view/view';
import { isle, type IsleChoice } from './view/land';
import { daylight, Storms, stormSliders } from './weather';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('sea');
const speed = $<HTMLInputElement>('speed'), glide = $<HTMLInputElement>('glide'), zoom = $<HTMLInputElement>('zoom'), wind = $<HTMLInputElement>('wind');
// Weather: five separate knobs. All at the sunny end is a calm bright day; all at the far end, a black storm at night.
const sun = $<HTMLInputElement>('sun'), gloom = $<HTMLInputElement>('gloom'), rain = $<HTMLInputElement>('rain'), thunder = $<HTMLInputElement>('thunder');
// When these are on, the day and the storms move those sliders themselves
const cycle = $<HTMLInputElement>('cycle'), storms = $<HTMLInputElement>('storms');

async function main() {
  const view = await View.create(canvas);
  const controls = new Controls(canvas);
  let sim = new Sim(1219), last = performance.now(), owed = 0;
  view.reset(sim);

  $('newSea').addEventListener('click', () => {
    sim = new Sim(Math.floor(Math.random() * 1e6));
    view.reset(sim);
    setSail(false);
    canvas.focus();
  });
  // Hand the keyboard back to the boat after dragging a slider
  for (const s of [speed, glide, zoom, wind, sun, gloom, rain, thunder]) s.addEventListener('pointerup', () => canvas.focus());

  zoom.addEventListener('input', () => view.setZoom(+zoom.value));
  // Space, or the Sail button, lets the sail down or brails it up
  const sailButton = $<HTMLButtonElement>('sail'), setSail = (up: boolean) => { sim.sailSet = up; sailButton.textContent = up ? 'Take in sail' : 'Let down sail'; sailButton.setAttribute('aria-pressed', String(!up)); };
  addEventListener('keydown', e => { if (e.key === ' ' && !e.repeat && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLButtonElement)) { e.preventDefault(); setSail(!sim.sailSet); } });
  sailButton.addEventListener('click', () => { setSail(!sim.sailSet); canvas.focus(); });
  // E, or the Anchor button, lets the anchor go or hauls it up
  const anchorButton = $<HTMLButtonElement>('anchor');
  addEventListener('keydown', e => { if (e.key.toLowerCase() === 'e' && !e.repeat && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) { e.preventDefault(); sim.toggleAnchor(); } });
  anchorButton.addEventListener('click', () => { sim.toggleAnchor(); canvas.focus(); });
  // Which kind of island to draw: for now the whole world wears one look, to compare them
  const isleSelect = $<HTMLSelectElement>('isle');
  isle.now = isleSelect.value as IsleChoice;
  isleSelect.addEventListener('change', () => { isle.now = isleSelect.value as IsleChoice; view.reset(sim); canvas.focus(); });

  // The clock for the sky. It keeps running through wrecks and new seas, as the sun would.
  let clock = 0;
  const weather = new Storms();
  const follow = () => { sun.disabled = cycle.checked; for (const s of [wind, gloom, rain, thunder]) s.disabled = storms.checked; };
  for (const box of [cycle, storms]) box.addEventListener('change', () => { follow(); canvas.focus(); });
  follow();
  const sky = (dt: number) => {
    clock += dt;
    if (cycle.checked) sun.value = String(Math.round(daylight(clock) * 100));
    const stormy = weather.at(clock);                     // always kept moving, so turning storms back on picks up where it is
    if (storms.checked) {
      const s = stormSliders(stormy);
      wind.value = String(Math.round(s.wind)); gloom.value = String(Math.round(s.gloom)); rain.value = String(Math.round(s.rain)); thunder.value = String(Math.round(s.thunder));
    }
  };

  function frame(now: number) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;

    // The rules always run 60 times a second, whatever the screen's refresh rate
    const input = controls.read(view.boatOnScreen.x, view.boatOnScreen.y);
    if ((sailButton.getAttribute('aria-pressed') === 'true') === sim.sailSet) setSail(sim.sailSet);   // after a wreck you start with it brailed up
    const a = sim.anchor, anchorSays = !a ? 'Drop anchor' : a.haul ? 'Hauling up…' : !a.holds ? 'No bottom here' : a.dragging ? 'Anchor dragging!' : 'Weigh anchor';
    if (anchorButton.textContent !== anchorSays) anchorButton.textContent = anchorSays;
    sky(dt);
    const tune = { speed: +speed.value, glide: +glide.value, wind: +wind.value / 100, night: 1 - +sun.value / 100 };
    let steps = 0;
    for (owed += dt; owed >= STEP; owed -= STEP, steps++) sim.step(input, tune);

    view.draw(sim, owed / STEP, dt, steps, 1 - +sun.value / 100, +gloom.value / 100, +rain.value / 100, +thunder.value / 100);
    $('dist').textContent = Math.round(sim.sailed).toLocaleString() + ' blocks sailed';
    if (sim.sailed > 12) document.body.classList.add('sailing');
    requestAnimationFrame(frame);
  }
  let photoWind = 1;
  if (import.meta.env.MODE === 'photo') {
    // For tools/photo.py: drive the game by hand instead of in real time
    Object.assign(window, { photo: {
      go: (seed: number, x: number, y: number) => { sim = new Sim(seed); if (x !== -1) { sim.boat.x = x; sim.boat.y = y; } view.reset(sim); },
      wind: (w: number) => { photoWind = w; },
      sail: (up: boolean) => { sim.sailSet = up; },
      anchor: () => sim.toggleAnchor(),
      isle: (kind: IsleChoice) => { isle.now = kind; view.reset(sim); },
      run: (n: number, x: number, y: number, darkness: number, beast: boolean, gloom = 0, rain = 0, thunder = 0) => {
        for (let i = 0; i < n; i++) {
          sim.step({ x, y }, { speed: 72, glide: 4, wind: photoWind, night: darkness });
          if (beast && i === 0) sim.beast = new Beast(sim.boat.x - 150, sim.boat.y + 45, 0);
          view.draw(sim, 0, STEP, 1, darkness, gloom, rain, thunder);
        }
      },
      sim: () => sim,
      view: () => view,
    } });
    return;
  }
  canvas.focus();
  requestAnimationFrame(frame);
}

main().catch(err => {
  console.error(err);
  $('hint').textContent = "Couldn't start the graphics. Check that WebGL 2 is turned on in this browser.";
});
