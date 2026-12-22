// What a tile can hold. The world stores these as numbers in two grids:
// one for the ground, one for whatever stands on it.

export const Ground = { Deep: 0, Shelf: 1, Shallow: 2, Sand: 3, Grass: 4, Hill: 5 } as const;
export type Ground = (typeof Ground)[keyof typeof Ground];

const numbered = (name: string, n: number) => Array.from({ length: n }, (_, i) => name + '_' + i);

/** Object number = position in this list. 0 means nothing. Once worlds are saved, only ever add to the end. */
export const OBJECTS: readonly string[] = [
  '', 'fire',
  ...numbered('rock', 4), ...numbered('shell', 3), ...numbered('bush', 4), ...numbered('palm', 7),
];

const numbers = new Map(OBJECTS.map((name, i) => [name, i]));
export function objectId(name: string): number {
  const id = numbers.get(name);
  if (id === undefined) throw new Error('Unknown object: ' + name);
  return id;
}

/** Half the width and depth of each rock where it meets the water, in sim pixels. */
export const ROCKS = [[5.5, 3.8], [4.8, 3.4], [6.5, 3.8], [4.3, 3.4]];
export const rockNumber = (object: number) => { const n = object - objectId('rock_0'); return n >= 0 && n < ROCKS.length ? n : -1; };
