// Monotone cubic curve (Fritsch–Carlson): smooth through its keys, never overshoots, eases in and
// out at the ends. Used for every animated channel of the performance.

export type Keys = Array<[number, number]>;

export class Curve {
  private readonly t: number[];
  private readonly v: number[];
  private readonly m: number[];

  constructor(keys: Keys) {
    if (keys.length === 0) throw new Error('Curve needs at least one key');
    const k = [...keys].sort((a, b) => a[0] - b[0]);
    this.t = k.map((x) => x[0]);
    this.v = k.map((x) => x[1]);
    const n = k.length;
    const d: number[] = [];
    for (let i = 0; i < n - 1; i++) d.push((this.v[i + 1] - this.v[i]) / Math.max(1e-9, this.t[i + 1] - this.t[i]));
    const m = new Array<number>(n).fill(0);
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
        continue;
      }
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        m[i] = tau * a * d[i];
        m[i + 1] = tau * b * d[i];
      }
    }
    this.m = m;
  }

  at(x: number): number {
    const { t, v, m } = this;
    const n = t.length;
    if (n === 1 || x <= t[0]) return v[0];
    if (x >= t[n - 1]) return v[n - 1];
    let i = 0;
    let hi = n - 1;
    while (hi - i > 1) {
      const mid = (i + hi) >> 1;
      if (t[mid] <= x) i = mid;
      else hi = mid;
    }
    const h = t[i + 1] - t[i];
    const s = (x - t[i]) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * v[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * v[i + 1] + (s3 - s2) * h * m[i + 1];
  }
}

/** Smoothstep window: 0 before a, 1 after b. */
export function win(x: number, a: number, b: number): number {
  if (x <= a) return 0;
  if (x >= b) return 1;
  const s = (x - a) / (b - a);
  return s * s * (3 - 2 * s);
}

/** Smootherstep (C2) 0→1. */
export function smoother(s: number): number {
  const x = Math.min(1, Math.max(0, s));
  return x * x * x * (x * (x * 6 - 15) + 10);
}
