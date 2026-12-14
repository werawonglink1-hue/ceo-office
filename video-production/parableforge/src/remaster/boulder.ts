// Boulder physics: a solid rock ball rolling on the mountain path, driven by the hero's push.
//
// The push is a force along the path, given in units of the force that holds the boulder still on
// the slope (m·g·sinθ), so f = 1 means "just holding it". Rolling resistance and a higher breakaway
// threshold give a dead band: between about 0.88 and 1.12 the boulder does not move at all, it only
// starts uphill when the push clearly exceeds gravity, slows down when the push fades, and rolls back
// when the push drops below what gravity needs. Rotation is distance / radius, so the rock rolls
// without slipping and always keeps its contact with the ground.

import { ANG, L } from './kin.ts';

export const PHYS = {
  /** Boulder radius, px (scene default). */
  R: 165,
  /** Gravity, px/s². The hero is 461 px tall (≈1.75 m), so 1 m ≈ 263 px. */
  g: 2580,
  /** Rolling resistance coefficient (fraction of the normal force) while rolling. */
  muRoll: 0.06,
  /** Breakaway resistance coefficient: the push must beat gravity by this much to start a roll. */
  muStatic: 0.08,
  /** 1 + I/(m·R²) for a solid ball: part of the push goes into spinning it up. */
  inertia: 1.4,
  /** Below this speed (px/s) a boulder is treated as at rest. */
  vRest: 0.5,
};

/** Force unit: what it takes to hold the boulder still on the slope, as an acceleration (px/s²). */
export const G_SLOPE = PHYS.g * Math.sin(ANG);

/** Path angle (radians) at path distance d: the slope, the rounded summit corner, then the flat top. */
export function pathAngle(d: number): number {
  if (d <= L) return ANG;
  const arc = PHYS.R * ANG;
  if (d <= L + arc) return ANG - (d - L) / PHYS.R;
  return 0;
}

export interface BoulderSample {
  t: number;
  /** Path distance from the cliff edge, px. */
  d: number;
  /** Speed along the path, px/s (+ uphill). */
  v: number;
  /** Acceleration, px/s². */
  a: number;
  /** Push applied, in holding-force units. */
  f: number;
  /** Rolling (not held by the breakaway threshold). */
  moving: boolean;
}

export type ForceFn = (t: number, d: number, v: number) => number;

/** One integration step. Returns the new state. */
function step(t: number, d: number, v: number, dt: number, force: ForceFn) {
  const f = force(t, d, v);
  const th = pathAngle(d);
  const gAlong = PHYS.g * Math.sin(th);
  const N = PHYS.g * Math.cos(th);
  const net = f * G_SLOPE - gAlong;
  let a: number;
  let moving = true;
  if (Math.abs(v) < PHYS.vRest) {
    if (Math.abs(net) <= PHYS.muStatic * N) {
      a = 0;
      moving = false;
      v = 0;
    } else a = (net - Math.sign(net) * PHYS.muRoll * N) / PHYS.inertia;
  } else a = (net - Math.sign(v) * PHYS.muRoll * N) / PHYS.inertia;
  let v2 = v + a * dt;
  // Rolling resistance can stop the rock but never reverse it within a step.
  if (v !== 0 && Math.sign(v2) !== Math.sign(v) && Math.abs(net) <= PHYS.muStatic * N) v2 = 0;
  const d2 = d + 0.5 * (v + v2) * dt;
  return { d: d2, v: v2, a, f, moving };
}

/**
 * Integrate from t0 to t1, sampling at every frame boundary t0 + k/fps (k = 0..n).
 * `sub` integration steps per frame.
 */
export function simulate(force: ForceFn, t0: number, t1: number, d0: number, v0: number, fps: number, sub = 40): BoulderSample[] {
  const out: BoulderSample[] = [];
  const n = Math.round((t1 - t0) * fps);
  const dt = 1 / fps / sub;
  let d = d0;
  let v = v0;
  let last = { a: 0, f: force(t0, d0, v0), moving: Math.abs(v0) >= PHYS.vRest };
  out.push({ t: t0, d, v, ...last });
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < sub; i++) {
      const t = t0 + k / fps + i * dt;
      const r = step(t, d, v, dt, force);
      d = r.d;
      v = r.v;
      last = { a: r.a, f: r.f, moving: r.moving };
    }
    out.push({ t: t0 + (k + 1) / fps, d, v, ...last });
  }
  return out;
}

/** End state after integrating from t0 to t1 (fine steps, no sampling). */
export function integrate(force: ForceFn, t0: number, t1: number, d0: number, v0: number, dt = 1 / 2400): { d: number; v: number } {
  let d = d0;
  let v = v0;
  const n = Math.max(1, Math.round((t1 - t0) / dt));
  const h = (t1 - t0) / n;
  for (let i = 0; i < n; i++) {
    const r = step(t0 + i * h, d, v, h, force);
    d = r.d;
    v = r.v;
  }
  return { d, v };
}

/** Smooth 0→1→0 bump peaking at `c`, rising for `rise` s and falling for `fall` s (raised cosine). */
export function bump(t: number, c: number, rise: number, fall: number): number {
  if (t <= c - rise || t >= c + fall) return 0;
  if (t <= c) return 0.5 - 0.5 * Math.cos((Math.PI * (t - (c - rise))) / rise);
  return 0.5 + 0.5 * Math.cos((Math.PI * (t - c)) / fall);
}

/** Bisection on a monotonic function g(x) = target over [lo, hi]. */
export function solveMonotonic(g: (x: number) => number, target: number, lo: number, hi: number, iters = 50): number {
  let a = lo;
  let b = hi;
  const ga = g(a) - target;
  const gb = g(b) - target;
  if (ga * gb > 0) throw new Error(`solveMonotonic: target ${target} not bracketed (${g(a)}, ${g(b)})`);
  const inc = gb > ga;
  for (let i = 0; i < iters; i++) {
    const m = (a + b) / 2;
    const gm = g(m) - target;
    if (gm === 0) return m;
    if (gm < 0 === inc) a = m;
    else b = m;
  }
  return (a + b) / 2;
}
