// The sky over time: a day and night that come round on their own, and storms that blow up now and then. Both only
// set the weather sliders; turn either off in the settings and the sliders are yours again.

/**
 * Seconds for one whole day and night. A placeholder: meant to match Alto's Adventure, whose cycle length isn't
 * published anywhere I could find. Change this one number to retime everything.
 */
export const DAY_LENGTH = 480;
// How the day is shared out, in order from sunrise: full day, dusk, night, dawn
const DAY = 0.55, DUSK = 0.1, NIGHT = 0.25;
const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** How sunny it is at `t` seconds (1 full day, 0 night). You set out a little after sunrise. */
export function daylight(t: number): number {
  const p = ((t / DAY_LENGTH + 0.04) % 1 + 1) % 1;
  if (p < DAY) return 1;
  if (p < DAY + DUSK) return 1 - smooth((p - DAY) / DUSK);
  if (p < DAY + DUSK + NIGHT) return 0;
  return smooth((p - DAY - DUSK - NIGHT) / (1 - DAY - DUSK - NIGHT));
}

/** What a storm of a given strength (0 to 1) does to the four sliders it drives: wind, darkness, rain and thunder. */
export function stormSliders(s: number) {
  const over = (from: number) => Math.min(1, Math.max(0, (s - from) / (1 - from)));
  return { wind: 100 + 200 * s, gloom: 85 * s, rain: 100 * over(0.15), thunder: 100 * over(0.55) };
}

/**
 * Storms that come and go at random. Between them, four to ten minutes of fair weather; each one builds for
 * 45 to 75 seconds, blows at its height for half a minute to two minutes, and dies away over 50 to 90 seconds.
 * How bad it gets at its height is random too.
 */
export class Storms {
  private start = 0; private rise = 1; private hold = 0; private fall = 1; private peak = 0;

  constructor(private random = Math.random) { this.plan(90 + 90 * random()); }      // the first comes sooner

  private plan(at: number) {
    const r = this.random;
    this.start = at; this.rise = 45 + 30 * r(); this.hold = 30 + 90 * r(); this.fall = 50 + 40 * r(); this.peak = 0.5 + 0.5 * r();
  }

  /** How stormy it is at `t` seconds, 0 to 1. Time only goes forward. */
  at(t: number): number {
    const end = this.start + this.rise + this.hold + this.fall;
    if (t > end) this.plan(end + 240 + 360 * this.random());
    const u = t - this.start;
    if (u < 0) return 0;
    if (u < this.rise) return this.peak * smooth(u / this.rise);
    if (u < this.rise + this.hold) return this.peak;
    return this.peak * (1 - smooth((u - this.rise - this.hold) / this.fall));
  }
}
