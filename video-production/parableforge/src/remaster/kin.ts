// Kinematics for the remaster rig: slope frame, two-bone IK, and the elliptical foot that the
// renderer draws (so contact is solved against exactly what is on screen).

import { DIMS, type Pt } from '../render/rig.ts';
import { STORM_GEOMETRY } from '../render/scenes/storm_mountain.ts';

export const { EDGE, SUMMIT, ANG, L } = STORM_GEOMETRY;
/** Uphill unit vector along the slope surface. */
export const U: Pt = { x: Math.cos(ANG), y: -Math.sin(ANG) };
/** Unit normal of the slope surface, pointing out of the ground. */
export const NS: Pt = { x: -Math.sin(ANG), y: -Math.cos(ANG) };
export const ANG_DEG = (ANG * 180) / Math.PI;

export const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const len = (a: Pt): number => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** World point from slope coordinates: s = distance uphill from the cliff edge, n = height above the surface. */
export function slopeToWorld(s: number, n: number): Pt {
  return { x: EDGE.x + U.x * s + NS.x * n, y: EDGE.y + U.y * s + NS.y * n };
}

/** Slope coordinates of a world point (valid for points over the slope section). */
export function worldToSlope(p: Pt): { s: number; n: number } {
  const d = sub(p, EDGE);
  return { s: d.x * U.x + d.y * U.y, n: d.x * NS.x + d.y * NS.y };
}

/** Ground y at world x, identical to the storm_mountain scene. */
export function groundY(x: number): number {
  if (x < EDGE.x - 2) return 1e6;
  if (x <= SUMMIT.x) return EDGE.y - (x - EDGE.x) * Math.tan(ANG);
  return SUMMIT.y;
}

/**
 * Two-bone IK. Returns the middle joint for a chain root→mid→end with lengths l1, l2 reaching for
 * `target`. `bend` picks the side: +1 puts the middle joint to the left of root→target (screen
 * coordinates, y down), -1 to the right. If the target is out of reach the chain is straightened
 * toward it and `reached` is false; callers keep targets inside `maxReach` so this never shows.
 */
export function solveTwoBone(root: Pt, target: Pt, l1: number, l2: number, bend: 1 | -1): { mid: Pt; end: Pt; reached: boolean } {
  const d0 = dist(root, target);
  const maxD = l1 + l2 - 1e-6;
  const minD = Math.abs(l1 - l2) + 1e-6;
  const d = Math.min(maxD, Math.max(minD, d0));
  const dir = d0 > 1e-9 ? { x: (target.x - root.x) / d0, y: (target.y - root.y) / d0 } : { x: 0, y: 1 };
  // Law of cosines: distance from root to the foot of the perpendicular, and its height.
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // Left normal in screen coordinates (y down): rotate dir by -90 degrees.
  const nrm = { x: dir.y * bend, y: -dir.x * bend };
  const mid = { x: root.x + dir.x * a + nrm.x * h, y: root.y + dir.y * a + nrm.y * h };
  const end = { x: root.x + dir.x * d, y: root.y + dir.y * d };
  return { mid, end, reached: d0 <= maxD + 1e-6 && d0 >= minD - 1e-6 };
}

/** Bone lengths at a rig scale. */
export function bones(s: number) {
  return {
    thigh: DIMS.thigh * s,
    shin: DIMS.shin * s,
    upperArm: DIMS.upperArm * s,
    foreArm: DIMS.foreArm * s,
    torso: DIMS.torso * s,
    armRootBack: 10 * s,
    neck: DIMS.neck * s,
    headR: DIMS.headR * s,
    handR: DIMS.handR * s,
    legR: (DIMS.legW / 2) * s,
    footA: (DIMS.footL / 2) * s,
    footB: (DIMS.footH / 2) * s,
  };
}

// ---------------------------------------------------------------------------------------------
// Foot. drawFoot draws an ellipse with semi-axes a = footL/2 (along the foot) and b = footH/2,
// centred on foot.c and rotated by (angle - 90) degrees after scale(facing, 1). In the foot's local
// frame u runs heel→toe and v points out of the sole. The ankle sits 0.32·footL behind the centre
// and 0.25·footH above it, as in computeSkeleton.
// ---------------------------------------------------------------------------------------------

export interface FootPose {
  c: Pt;
  /** Rig angle (degrees) passed to drawFoot. */
  angle: number;
}

/** World direction of the foot's toe axis for a rig angle and facing. */
export function footAxes(angle: number, facing: 1 | -1): { e1: Pt; e2: Pt } {
  const r = ((angle - 90) * Math.PI) / 180;
  // drawFoot: translate(c) · scale(f,1) · rotate(r). Local +x → (f cos r, sin r); local +y (sole) → (-f sin r, cos r).
  return { e1: { x: facing * Math.cos(r), y: Math.sin(r) }, e2: { x: -facing * Math.sin(r), y: Math.cos(r) } };
}

/** Rig angle (degrees, as drawFoot takes it) for a foot whose toe axis points along `toe` (unit, screen space). */
export function flatFootAngle(toe: Pt, facing: 1 | -1): number {
  // drawFoot maps local +x to (facing·cos r, sin r) with r = angle - 90.
  const r = Math.atan2(toe.y, facing * toe.x);
  return (r * 180) / Math.PI + 90;
}

/**
 * Support point of the foot ellipse in local (u, v) coordinates when the foot is pitched toe-down
 * by `pitch` radians relative to the ground (positive = heel up). v > 0 is toward the sole.
 */
export function supportLocal(a: number, b: number, pitch: number): { u: number; v: number } {
  // Direction into the ground, in the foot's frame.
  const du = Math.sin(pitch);
  const dv = Math.cos(pitch);
  const k = Math.sqrt(a * a * du * du + b * b * dv * dv);
  return { u: (a * a * du) / k, v: (b * b * dv) / k };
}

/** Arc length along the sole from the bottom centre (pitch 0) to the support point at `pitch`. */
export function soleArc(a: number, b: number, pitch: number): number {
  const n = 48;
  let acc = 0;
  let prev = supportLocal(a, b, 0);
  for (let i = 1; i <= n; i++) {
    const p = supportLocal(a, b, (pitch * i) / n);
    acc += Math.hypot(p.u - prev.u, p.v - prev.v);
    prev = p;
  }
  return pitch >= 0 ? acc : -acc;
}

/**
 * Foot resting on the slope with its support point at slope coordinate `s` (n = lift) and pitched by
 * `pitch` radians (heel up > 0, toe up < 0), facing uphill (+1). Returns the drawn foot pose, its
 * ankle and the support point.
 */
export function footOnSlope(s: number, pitch: number, lift: number, sc: number, facing: 1 | -1): { foot: FootPose; ankle: Pt; support: Pt } {
  const B = bones(sc);
  const sup = supportLocal(B.footA, B.footB, pitch);
  // Foot frame in slope coordinates: toe axis rotated from U toward the ground by `pitch` (toe down).
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // e1 (toe axis) = U*cos(p) - NS*sin(p); e2 (sole direction) = -NS*cos(p) - U*sin(p)
  const e1 = { x: U.x * cp - NS.x * sp, y: U.y * cp - NS.y * sp };
  const e2 = { x: -NS.x * cp - U.x * sp, y: -NS.y * cp - U.y * sp };
  const support = slopeToWorld(s, lift);
  const c = { x: support.x - e1.x * sup.u - e2.x * sup.v, y: support.y - e1.y * sup.u - e2.y * sup.v };
  const angle = flatFootAngle(e1, facing);
  const ankle = { x: c.x - e1.x * (DIMS.footL * 0.32 * sc) - e2.x * (DIMS.footH * 0.25 * sc), y: c.y - e1.y * (DIMS.footL * 0.32 * sc) - e2.y * (DIMS.footH * 0.25 * sc) };
  return { foot: { c, angle }, ankle, support };
}

/** Foot pose from an ankle position and a free toe-axis direction (used in swing). */
export function footFromAnkle(ankle: Pt, toeAxis: Pt, sc: number, facing: 1 | -1): FootPose {
  const e1 = toeAxis;
  // Sole direction: e1 rotated +90 degrees in screen space for facing +1 (toward the ground when e1 is level).
  const e2 = { x: -e1.y * facing, y: e1.x * facing };
  const c = { x: ankle.x + e1.x * (DIMS.footL * 0.32 * sc) + e2.x * (DIMS.footH * 0.25 * sc), y: ankle.y + e1.y * (DIMS.footL * 0.32 * sc) + e2.y * (DIMS.footH * 0.25 * sc) };
  return { c, angle: flatFootAngle(e1, facing) };
}

/** Toe-axis unit vector for a pitch relative to the slope (heel up > 0). */
export function toeAxis(pitch: number): Pt {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return { x: U.x * cp - NS.x * sp, y: U.y * cp - NS.y * sp };
}
