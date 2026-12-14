// Motion QC metrics, measured per frame from the skeleton that is actually drawn.
// Used for the "before" numbers (the original pose-based rig) and the "after" numbers (the IK rig),
// so both are measured the same way.

import { DIMS, type Pt, type Skeleton } from '../render/rig.ts';
import { deg } from '../math.ts';

export interface Ground {
  /** Ground y at x (large when there is no ground). */
  y(x: number): number;
}

export interface FootContact {
  /** Signed gap between the sole's lowest point and the ground, px: >0 floating, <0 inside. */
  clearance: number;
  /** Lowest point of the sole. */
  low: Pt;
  /** The lowest point in the foot's own frame (material coordinates along the drawn axes). */
  local: Pt;
  /** Ground tangent (unit, +x-ish) at the contact. */
  tangent: Pt;
}

/** Foot axes exactly as drawFoot draws them: local +x and local +y in world space. */
export function footAxes(facing: number, angle: number): { e1: Pt; e2: Pt } {
  const r = deg(angle - 90);
  return { e1: { x: facing * Math.cos(r), y: Math.sin(r) }, e2: { x: -facing * Math.sin(r), y: Math.cos(r) } };
}

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;

/** Upward unit normal of the ground at x (finite difference). */
export function groundNormal(g: Ground, x: number): Pt {
  const h = 2;
  const dy = g.y(x + h) - g.y(x - h);
  const tx = 2 * h;
  const len = Math.hypot(tx, dy);
  // tangent (tx, dy)/len ; upward normal is the tangent rotated to point to -y
  return { x: dy / len, y: -tx / len };
}

/** Contact of a foot ellipse (as drawn by drawFoot) with the ground. */
export function footContact(sk: Skeleton, foot: { c: Pt; angle: number }, g: Ground): FootContact {
  const s = sk.s;
  const a = (DIMS.footL / 2) * s;
  const b = (DIMS.footH / 2) * s;
  // drawFoot: translate(c) scale(facing,1) rotate(angle-90): local +x maps to this axis.
  const { e1, e2 } = footAxes(sk.facing, foot.angle);
  const n = groundNormal(g, foot.c.x);
  const k = Math.sqrt((a * dot(e1, n)) ** 2 + (b * dot(e2, n)) ** 2);
  // lowest point along -n
  const low = { x: foot.c.x - (n.x * k), y: foot.c.y - (n.y * k) };
  // recompute the support point exactly: p = c - (a^2 (e1.n) e1 + b^2 (e2.n) e2)/k
  const px = foot.c.x - ((a * a * dot(e1, n)) * e1.x + (b * b * dot(e2, n)) * e2.x) / k;
  const py = foot.c.y - ((a * a * dot(e1, n)) * e1.y + (b * b * dot(e2, n)) * e2.y) / k;
  const gy = g.y(px);
  const local = { x: (px - foot.c.x) * e1.x + (py - foot.c.y) * e1.y, y: (px - foot.c.x) * e2.x + (py - foot.c.y) * e2.y };
  const tangent = { x: -n.y, y: n.x };
  if (gy > 1e5) return { clearance: Number.NaN, low: { x: px, y: py }, local, tangent }; // over the abyss
  // signed distance of the support point above the ground line along the normal
  const clearance = (gy - py) * -n.y;
  void low;
  return { clearance, low: { x: px, y: py }, local, tangent };
}

/** Lowest point of a capsule limb segment (knee/shin) relative to the ground. */
export function segmentClearance(p: Pt, q: Pt, radius: number, g: Ground): number {
  let best = Infinity;
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const x = p.x + (q.x - p.x) * t;
    const y = p.y + (q.y - p.y) * t;
    const n = groundNormal(g, x);
    const gy = g.y(x);
    if (gy > 1e5) continue;
    const d = (gy - y) * -n.y - radius;
    best = Math.min(best, d);
  }
  return best;
}

export interface Circle {
  x: number;
  y: number;
  r: number;
  /** Drawn radius along a world direction (for a lumpy outline); defaults to r. */
  radiusAt?: (worldAngle: number) => number;
}

export function handGap(h: Pt, s: number, b: Circle): number {
  const r = b.radiusAt ? b.radiusAt(Math.atan2(h.y - b.y, h.x - b.x)) : b.r;
  return Math.hypot(h.x - b.x, h.y - b.y) - r - DIMS.handR * s;
}

export function boneLengths(sk: Skeleton): Record<string, number> {
  const L = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  return {
    torso: L(sk.hip, sk.shoulder),
    upperArmN: L(sk.armN[0], sk.armN[1]),
    foreArmN: L(sk.armN[1], sk.armN[2]),
    upperArmF: L(sk.armF[0], sk.armF[1]),
    foreArmF: L(sk.armF[1], sk.armF[2]),
    thighN: L(sk.legN[0], sk.legN[1]),
    shinN: L(sk.legN[1], sk.legN[2]),
    thighF: L(sk.legF[0], sk.legF[1]),
    shinF: L(sk.legF[1], sk.legF[2]),
  };
}

/** Absolute limb angles (degrees) for jerk measurement. */
export function jointAngles(sk: Skeleton): number[] {
  const a = (p: Pt, q: Pt) => (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
  return [
    a(sk.hip, sk.shoulder),
    a(sk.armN[0], sk.armN[1]), a(sk.armN[1], sk.armN[2]),
    a(sk.armF[0], sk.armF[1]), a(sk.armF[1], sk.armF[2]),
    a(sk.legN[0], sk.legN[1]), a(sk.legN[1], sk.legN[2]),
    a(sk.legF[0], sk.legF[1]), a(sk.legF[1], sk.legF[2]),
  ];
}

export interface FrameSample {
  T: number;
  shotId: string;
  sk: Skeleton;
  boulder: Circle | null;
  ground: Ground;
  /** Feet that are meant to carry weight this frame (known for the IK rig, inferred otherwise). */
  stance?: { N: boolean; F: boolean };
  /** Hands meant to push the boulder this frame. */
  pushing?: boolean;
  /** Per hand: meant to be on the boulder (a hand lifted to re-grip is not). Overrides `pushing`. */
  handsOn?: { N: boolean; F: boolean };
  /** Frames where a foot is allowed to slide (slip, skid). */
  slideOk?: { N: boolean; F: boolean };
  /** Knee meant to rest on the ground (kneeling). */
  kneeDown?: { N: boolean; F: boolean };
}

export interface MotionReport {
  frames: number;
  stanceFootFloat: { meanPx: number; maxPx: number; framesOver2px: number };
  footPenetration: { minPx: number; framesUnderMinus1px: number };
  limbPenetration: { minPx: number; framesUnderMinus1px: number };
  /** Movement of the lowest sole point between frames (moves when a foot rolls, even without slipping). */
  stanceFootSlide: { meanPxPerFrame: number; maxPxPerFrame: number; framesOver1px: number };
  /**
   * True sliding: how far the material point of the sole that touches the ground moves along the
   * ground in one frame. A planted or rolling foot reads ~0; a skating foot reads its speed.
   */
  stanceFootSlip: { meanPxPerFrame: number; maxPxPerFrame: number; framesOver1px: number };
  floatingFoot: { meanPx: number; maxPx: number };
  footOverAbyss: { frames: number };
  handContact: { meanAbsGapPx: number; maxAbsGapPx: number; framesOver3px: number; framesInsideBoulder: number };
  boneLength: { maxDeviationPct: number; worst: string };
  /** Largest angular acceleration of any limb (second difference of the angle, deg/frame²). */
  jointJerk: { maxDegPerFrame2: number; framesOver6: number };
  /**
   * Pops: one-frame velocity breaks. A limb angle's second difference that is both large (> 4°)
   * and isolated (more than twice the larger of the values two frames before and after).
   */
  jointPops: { count: number; worstDeg: number; frames: number[] };
  /**
   * Knee direction: how far each knee sits toward the facing side of its hip–ankle line
   * (> 0 = bent forward, < 0 = bent backward). A reversed knee is one more than 0.5 px behind the line.
   */
  kneeBend: { minForwardPx: number; reversedLegFrames: number };
}

/**
 * @param sub samples per video frame (1 = measured at the video rate). Rates and accelerations are
 *   reported per video frame either way; a finer sampling shows whether motion between frames is smooth.
 */
export function measureMotion(samples: FrameSample[], sub = 1): MotionReport {
  const floatV: number[] = [];
  const pen: number[] = [];
  const limbPen: number[] = [];
  const slide: number[] = [];
  const slip: number[] = [];
  const floating: number[] = [];
  const hands: number[] = [];
  let inside = 0;
  const bones: Record<string, number[]> = {};
  const jerks: number[] = [];
  const knees: number[] = [];
  let abyss = 0;
  let prev: FrameSample | null = null;
  let prevLow: { N: Pt; F: Pt } | null = null;
  let prevC: { N: FootContact; F: FootContact } | null = null;
  const angSeries: Array<{ shot: string; a: number[] }> = [];
  let angHist: number[][] = [];
  for (const f of samples) {
    const cN = footContact(f.sk, f.sk.footN, f.ground);
    const cF = footContact(f.sk, f.sk.footF, f.ground);
    const stance = f.stance ?? { N: cN.clearance < 6, F: cF.clearance < 6 };
    for (const [k, c] of [['N', cN], ['F', cF]] as const) {
      if (Number.isNaN(c.clearance)) {
        abyss++;
        continue;
      }
      pen.push(c.clearance);
      if (stance[k]) floatV.push(Math.max(0, c.clearance));
      else floating.push(c.clearance);
    }
    // Shins and thighs must not go through the ground; a kneeling knee may touch it.
    const legR = (DIMS.legW / 2) * f.sk.s;
    for (const k of ['N', 'F'] as const) {
      const leg = k === 'N' ? f.sk.legN : f.sk.legF;
      const kneeDown = f.kneeDown?.[k] ?? false;
      const shin = segmentClearance(leg[1], leg[2], legR, f.ground);
      const thigh = segmentClearance(leg[0], leg[1], legR, f.ground);
      limbPen.push(kneeDown ? Math.min(thigh + 2, shin + 2) : Math.min(thigh, shin));
    }
    if (prev && prevLow) {
      const same = prev.shotId === f.shotId;
      for (const [k, c] of [['N', cN], ['F', cF]] as const) {
        const wasStance = (prev.stance ?? { N: true, F: true })[k];
        if (same && stance[k] && wasStance && !Number.isNaN(c.clearance) && !(f.slideOk?.[k] ?? false)) {
          const p0 = prevLow[k];
          slide.push(Math.hypot(c.low.x - p0.x, c.low.y - p0.y) * sub);
          if (prevC) {
            // Where the sole point that touched the ground last frame is now, along the ground.
            const pc = prevC[k];
            const foot = k === 'N' ? f.sk.footN : f.sk.footF;
            const { e1, e2 } = footAxes(f.sk.facing, foot.angle);
            const now = { x: foot.c.x + pc.local.x * e1.x + pc.local.y * e2.x, y: foot.c.y + pc.local.x * e1.y + pc.local.y * e2.y };
            slip.push(Math.abs((now.x - pc.low.x) * pc.tangent.x + (now.y - pc.low.y) * pc.tangent.y) * sub);
          }
        }
      }
    }
    prevLow = { N: cN.low, F: cF.low };
    prevC = { N: cN, F: cF };
    if (f.boulder) {
      const on = f.handsOn ?? { N: f.pushing ?? true, F: f.pushing ?? true };
      for (const [k, h] of [['N', f.sk.armN[2]], ['F', f.sk.armF[2]]] as const) {
        if (!on[k]) continue;
        const gap = handGap(h, f.sk.s, f.boulder);
        hands.push(gap);
        if (gap < -2) inside++;
      }
    }
    for (const [k, v] of Object.entries(boneLengths(f.sk))) (bones[k] ??= []).push(v);
    for (const [h, k, a] of [f.sk.legN, f.sk.legF]) {
      const dx = a.x - h.x;
      const dy = a.y - h.y;
      knees.push((-(dx * (k.y - h.y) - dy * (k.x - h.x)) / (Math.hypot(dx, dy) || 1)) * f.sk.facing);
    }
    if (prev && prev.shotId !== f.shotId) angHist = [];
    angHist.push(jointAngles(f.sk));
    angSeries.push({ shot: f.shotId, a: jointAngles(f.sk) });
    if (angHist.length >= 3) {
      const [a, b, c] = angHist.slice(-3);
      let m = 0;
      for (let i = 0; i < a.length; i++) {
        const wrap = (x: number) => ((x + 540) % 360) - 180;
        const d2 = wrap(c[i] - b[i]) - wrap(b[i] - a[i]);
        m = Math.max(m, Math.abs(d2));
      }
      jerks.push(m * sub * sub);
    }
    prev = f;
  }
  // Pops: isolated one-frame velocity breaks per limb angle.
  const wrap = (x: number) => ((x + 540) % 360) - 180;
  const popFrames: number[] = [];
  let worstPop = 0;
  const nJ = angSeries.length ? angSeries[0].a.length : 0;
  const acc = (i: number, j: number) => {
    // second difference centred on i; NaN across shot cuts or out of range
    if (i < 1 || i >= angSeries.length - 1) return Number.NaN;
    if (angSeries[i - 1].shot !== angSeries[i].shot || angSeries[i + 1].shot !== angSeries[i].shot) return Number.NaN;
    return wrap(angSeries[i + 1].a[j] - angSeries[i].a[j]) - wrap(angSeries[i].a[j] - angSeries[i - 1].a[j]);
  };
  for (let i = 1; i < angSeries.length - 1; i++) {
    let popped = false;
    for (let j = 0; j < nJ; j++) {
      const a = Math.abs(acc(i, j));
      // A break of 4° per video frame in a limb's angular speed.
      if (!(a > 4 / sub)) continue;
      const nb = Math.max(Math.abs(acc(i - 2, j)) || 0, Math.abs(acc(i + 2, j)) || 0);
      if (a > 2 * nb) {
        popped = true;
        worstPop = Math.max(worstPop, a * sub);
      }
    }
    if (popped) popFrames.push(i);
  }
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
  const max = (v: number[]) => (v.length ? Math.max(...v) : 0);
  const min = (v: number[]) => (v.length ? Math.min(...v) : 0);
  let worst = '';
  let worstDev = 0;
  for (const [k, v] of Object.entries(bones)) {
    const m = mean(v);
    const dev = (Math.max(max(v) - m, m - min(v)) / m) * 100;
    if (dev > worstDev) {
      worstDev = dev;
      worst = k;
    }
  }
  return {
    frames: samples.length,
    stanceFootFloat: { meanPx: +mean(floatV).toFixed(2), maxPx: +max(floatV).toFixed(2), framesOver2px: floatV.filter((v) => v > 2).length },
    footPenetration: { minPx: +min(pen).toFixed(2), framesUnderMinus1px: pen.filter((v) => v < -1).length },
    limbPenetration: { minPx: +min(limbPen).toFixed(2), framesUnderMinus1px: limbPen.filter((v) => v < -1).length },
    stanceFootSlide: { meanPxPerFrame: +mean(slide).toFixed(3), maxPxPerFrame: +max(slide).toFixed(2), framesOver1px: slide.filter((v) => v > 1).length },
    stanceFootSlip: { meanPxPerFrame: +mean(slip).toFixed(3), maxPxPerFrame: +max(slip).toFixed(2), framesOver1px: slip.filter((v) => v > 1).length },
    floatingFoot: { meanPx: +mean(floating).toFixed(1), maxPx: +max(floating).toFixed(1) },
    footOverAbyss: { frames: abyss },
    handContact: {
      meanAbsGapPx: +mean(hands.map(Math.abs)).toFixed(2),
      maxAbsGapPx: +max(hands.map(Math.abs)).toFixed(2),
      framesOver3px: hands.filter((v) => Math.abs(v) > 3).length,
      framesInsideBoulder: inside,
    },
    boneLength: { maxDeviationPct: +worstDev.toFixed(3), worst },
    jointJerk: { maxDegPerFrame2: +max(jerks).toFixed(2), framesOver6: jerks.filter((v) => v > 6).length },
    jointPops: { count: popFrames.length, worstDeg: +worstPop.toFixed(2), frames: popFrames.slice(0, 40) },
    kneeBend: { minForwardPx: +min(knees).toFixed(2), reversedLegFrames: knees.filter((v) => v < -0.5).length },
  };
}
