// The boulder's drawn outline. drawBoulder (storm_mountain) draws a lumpy rock: 16 points at
// radius r·(0.93…1.02) joined by quadratic curves through their midpoints. Contact has to be made
// with that outline, not with the ideal circle, or hands float or sink by up to ~11 px and the
// rock hovers above the ground when a flat side comes round.

import type { Pt } from '../render/rig.ts';
import { h01 } from '../render/scenes/util.ts';
import { ANG, L, NS, SUMMIT, U, slopeToWorld } from './kin.ts';

const N_PTS = 16;
const SAMPLES_PER_SEG = 32;
const TABLE = 1440; // radius table, 0.25° steps

export interface BoulderShape {
  r: number;
  /** Outline in the rock's own frame (rotation 0), dense polygon. */
  local: Pt[];
  /** Drawn radius along a direction given in the rock's own frame (radians). */
  radiusLocal(a: number): number;
  /** Drawn radius along a world direction for a rock turned by `rot`. */
  radiusAt(worldAngle: number, rot: number): number;
  /** Distance from the centre to the outline's lowest point along -n, for a rock turned by `rot`. */
  supportHeight(rot: number, n: Pt): number;
}

export function boulderShape(r: number): BoulderShape {
  const pts: Pt[] = [];
  for (let i = 0; i < N_PTS; i++) {
    const a = (i / N_PTS) * Math.PI * 2;
    const rr = r * (0.93 + 0.09 * h01(i, 77));
    pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr });
  }
  // Same path as drawBoulder: start at the midpoint of p0p1, then a quadratic per point through midpoints.
  const local: Pt[] = [];
  const midp = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let start = midp(pts[0], pts[1]);
  for (let i = 1; i <= N_PTS; i++) {
    const c = pts[i % N_PTS];
    const end = midp(c, pts[(i + 1) % N_PTS]);
    for (let k = 0; k < SAMPLES_PER_SEG; k++) {
      const t = k / SAMPLES_PER_SEG;
      const u = 1 - t;
      local.push({ x: u * u * start.x + 2 * u * t * c.x + t * t * end.x, y: u * u * start.y + 2 * u * t * c.y + t * t * end.y });
    }
    start = end;
  }
  // Polar table: the outline is star-shaped about the centre (lumps are mild).
  const polar = local.map((p) => ({ a: Math.atan2(p.y, p.x), r: Math.hypot(p.x, p.y) })).sort((p, q) => p.a - q.a);
  const table = new Float64Array(TABLE);
  for (let k = 0; k < TABLE; k++) {
    const a = -Math.PI + (k / TABLE) * 2 * Math.PI;
    // find the bracketing samples (wrap around)
    let j = polar.findIndex((p) => p.a >= a);
    if (j < 0) j = 0;
    const p1 = polar[j];
    const p0 = polar[(j - 1 + polar.length) % polar.length];
    let a0 = p0.a;
    let a1 = p1.a;
    if (a1 < a0) a1 += 2 * Math.PI;
    let aa = a;
    if (aa < a0) aa += 2 * Math.PI;
    const f = a1 - a0 < 1e-9 ? 0 : (aa - a0) / (a1 - a0);
    table[k] = p0.r + (p1.r - p0.r) * f;
  }
  const radiusLocal = (a: number) => {
    let x = (a + Math.PI) / (2 * Math.PI);
    x -= Math.floor(x);
    const fk = x * TABLE;
    const k0 = Math.floor(fk) % TABLE;
    const k1 = (k0 + 1) % TABLE;
    const f = fk - Math.floor(fk);
    return table[k0] + (table[k1] - table[k0]) * f;
  };
  return {
    r,
    local,
    radiusLocal,
    radiusAt: (worldAngle, rot) => radiusLocal(worldAngle - rot),
    supportHeight(rot, n) {
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      let h = 0;
      for (const p of local) {
        const x = p.x * c - p.y * s;
        const y = p.x * s + p.y * c;
        h = Math.max(h, -(x * n.x + y * n.y));
      }
      return h;
    },
  };
}

/**
 * Centre of the drawn rock rolled d px along the ground, sitting on its lowest point (so it never
 * hovers or sinks as its lumps come round). Rotation stays d/r, as the scene draws it.
 */
export function restingCenter(shape: BoulderShape, d: number): { c: Pt; rot: number } {
  const r = shape.r;
  const rot = d / r;
  if (d <= L) return { c: slopeToWorld(d, shape.supportHeight(rot, NS)), rot };
  const e = d - L;
  const arc = r * ANG;
  const up = { x: 0, y: -1 };
  if (e <= arc) {
    // Rolling over the summit corner: pivot about the corner with the ideal radius, easing the
    // lumpy correction from the slope normal to the vertical.
    const th = e / r;
    const nx = Math.cos(th) * NS.x - Math.sin(th) * NS.y;
    const ny = Math.sin(th) * NS.x + Math.cos(th) * NS.y;
    const w = th / ANG;
    const hS = shape.supportHeight(rot, NS);
    const hV = shape.supportHeight(rot, up);
    const h = hS + (hV - hS) * w;
    return { c: { x: SUMMIT.x + nx * h, y: SUMMIT.y + ny * h }, rot };
  }
  return { c: { x: SUMMIT.x + (e - arc), y: SUMMIT.y - shape.supportHeight(rot, up) }, rot };
}

export { U };
