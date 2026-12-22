// The one sun. It stands high to the left and a little in front (west, slightly south), so the
// faces you see are lit and shadows fall to the right and a little back. Everything is lit from it: the baked art (tools/bake-art.mjs keeps a copy of these numbers),
// the ship, the light on the waves, the glitter, and the length and lean of every shadow.
// x is east, y is south (down the screen), z is up.

const L = [-0.5, 0.3, 0.81], n = Math.hypot(...L);
export const SUN = L.map(v => v / n) as [number, number, number];

/** Where the shadow of a point h above the ground falls, per unit of h. */
export const SHADOW = { x: -SUN[0] / SUN[2], y: -SUN[1] / SUN[2] };
