// A 256x256 tile of noise that repeats without a seam, shared by the land
// painter and the water shader.

const N = 256;
const rand = (x: number, y: number, s: number) => {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

function smooth(cells: number, salt: number): Float32Array {
  const out = new Float32Array(N * N), size = N / cells;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = Math.floor(x / size), j = Math.floor(y / size);
    let u = x / size - i, v = y / size - j;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const a = rand(i, j, salt), b = rand((i + 1) % cells, j, salt);
    const c = rand(i, (j + 1) % cells, salt), d = rand((i + 1) % cells, (j + 1) % cells, salt);
    out[y * N + x] = (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  }
  return out;
}

function clouds(cells: number, salt: number): Float32Array {
  const out = new Float32Array(N * N);
  let amp = 0.5;
  for (let o = 0; o < 4; o++, amp /= 2) {
    const n = smooth(cells << o, salt + o);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
  }
  for (let i = 0; i < out.length; i++) out[i] /= 0.9375;
  return out;
}

/** Distance between the two nearest random points: zero along a web of thin lines, like light on a pool floor. */
function web(cells: number, salt: number): Float32Array {
  const out = new Float32Array(N * N), size = N / cells;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const ci = Math.floor(x / size), cj = Math.floor(y / size);
    let f1 = 9e9, f2 = 9e9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const a = (ci + i + cells) % cells, b = (cj + j + cells) % cells;
      const d = Math.hypot(x / size - (ci + i + rand(a, b, salt)), y / size - (cj + j + rand(a, b, salt + 1)));
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    out[y * N + x] = Math.min(1, f2 - f1);
  }
  return out;
}

const soft = clouds(4, 11), fine = smooth(64, 31);
export const softNoise = (x: number, y: number) => soft[(y & 255) * N + (x & 255)];
export const fineNoise = (x: number, y: number) => fine[(y & 255) * N + (x & 255)];

/** Red: soft clouds. Green: the web. Blue: grain. Alpha: more clouds. */
export function noisePixels(): Uint8Array {
  const lines = web(12, 51), other = clouds(8, 71), out = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    out[i * 4] = soft[i] * 255; out[i * 4 + 1] = lines[i] * 255;
    out[i * 4 + 2] = rand(i & 255, i >> 8, 91) * 255; out[i * 4 + 3] = other[i] * 255;
  }
  return out;
}
