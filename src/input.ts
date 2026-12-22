import type { Input } from './sim/sim';

const USED = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);

/** Turns keys, mouse and touch into a steering direction. */
export class Controls {
  private keys = new Set<string>();
  private pointer: { x: number; y: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      if (!USED.has(k) || e.ctrlKey || e.metaKey || e.altKey) return;
      // While a slider has focus, arrows move the slider. WASD always steers.
      if (k.startsWith('arrow') && e.target instanceof HTMLInputElement) return;
      this.keys.add(k);
      e.preventDefault();
    });
    addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => { this.keys.clear(); this.pointer = null; });

    canvas.addEventListener('pointerdown', e => {
      canvas.focus();
      canvas.setPointerCapture(e.pointerId);
      this.point(e);
    });
    canvas.addEventListener('pointermove', e => { if (this.pointer) this.point(e); });
    for (const n of ['pointerup', 'pointercancel'] as const)
      canvas.addEventListener(n, () => { this.pointer = null; });
  }

  /** `boatX`, `boatY`: where the boat is on the canvas, from 0 to 1, so you can steer toward the pointer. */
  read(boatX: number, boatY: number): Input {
    const on = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    let x = on('d', 'arrowright') - on('a', 'arrowleft');
    let y = on('s', 'arrowdown') - on('w', 'arrowup');
    if (this.pointer) {
      const r = this.canvas.getBoundingClientRect();
      x = this.pointer.x - r.left - boatX * r.width;
      y = this.pointer.y - r.top - boatY * r.height;
      if (Math.hypot(x, y) < 24) return { x: 0, y: 0 };
    }
    const m = Math.hypot(x, y);
    return m ? { x: x / m, y: y / m } : { x: 0, y: 0 };
  }

  private point(e: PointerEvent) { this.pointer = { x: e.clientX, y: e.clientY }; }
}
