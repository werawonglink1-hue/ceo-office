// The remaster performance for "stronger": boulder physics, a footstep plan and a per-frame IK
// solve, producing the same Skeleton the renderer already draws (same figure, same proportions).
//
// Pipeline (all precomputed, deterministic):
//   1. Boulder: forward physics (boulder.ts) driven by a push-force schedule tied to the music
//      grid. Pulse sizes are solved so each push moves the rock a planned distance.
//   2. Pelvis: hands are on the boulder, so the pelvis hangs off the rock through the arms and the
//      torso (push phases), or off the planted knee (kneeling phase).
//   3. Feet: planted feet are locked in world space; heel-off and landing are rolling contacts of
//      the drawn foot ellipse (no slip); swing feet follow clearance arcs; skids only where the hero
//      is overpowered (flagged as intentional slides).
//   4. Legs and arms: two-bone IK onto feet and boulder grips, so bone lengths never change.

import fs from 'node:fs';
import type { Pt, Skeleton } from '../render/rig.ts';
import { noise1 } from '../math.ts';
import { Curve, smoother, win, type Keys } from './curve.ts';
import { ANG, EDGE, L, NS, SUMMIT, U, add, bones, dist, footOnSlope, slopeToWorld, solveTwoBone, soleArc, sub, worldToSlope, type FootPose, flatFootAngle } from './kin.ts';
import { G_SLOPE, PHYS, bump, integrate, simulate, solveMonotonic, type BoulderSample } from './boulder.ts';
import { boulderShape, restingCenter } from './boulder-shape.ts';

// ---------------------------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------------------------

export interface RemasterConfig {
  id: string;
  source: string;
  durationSec: number;
  fps: number;
  music: {
    title: string;
    segments: Array<{ srcIn: number; srcOut: number; at: number }>;
    crossfadeSec: number;
    fadeInSec: number;
    fadeOutStartSec: number;
    /** Track analysis and section comparison (tools/analyze_music.py, tools/plan_music.py). */
    analysisFile?: string;
  };
  beats: number[];
  downbeats: number[];
  story: {
    shots: Array<{ id: string; beat: string; start: number; end: number }>;
    slip: number;
    fallStart: number;
    edgeImpact: number;
    ignite: number;
    flash: number;
    summitCut: number;
  };
}

export function loadRemasterConfig(file: string): RemasterConfig {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as RemasterConfig;
}

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

export const SC = 0.8; // rig scale of the hero in the source episode
const B = bones(SC);
const L_LEG = B.thigh + B.shin;
const L_ARM = B.upperArm + B.foreArm;
/** Hip–ankle distance never exceeds this: keeps knees off full lock, so IK never pops. */
export const LEG_MAX = 0.965 * L_LEG;
export const ARM_MAX = 0.975 * L_ARM;
/** The rock as drawn (lumpy outline). Hands and ground contact use it, not the ideal circle. */
export const BOULDER_SHAPE = boulderShape(PHYS.R);
const meanOf = (f: (a: number) => number) => {
  let sum = 0;
  for (let k = 0; k < 720; k++) sum += f((k / 720) * 2 * Math.PI);
  return sum / 720;
};
/** Mean drawn radius and mean resting height: the smooth rock the body plans against. */
const R_MEAN = meanOf((a) => BOULDER_SHAPE.radiusLocal(a));
const H_MEAN = meanOf((a) => BOULDER_SHAPE.supportHeight(a, NS));
const R_GRIP = R_MEAN + B.handR;
/** Hands press this far into the rock's outline stroke (reads as contact, never as a gap). */
const PRESS = 0.5;
const TORSO = B.torso;
const BACK0 = B.armRootBack;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------------------------
// Output types
// ---------------------------------------------------------------------------------------------

export type FootId = 'N' | 'F';
export type FootMode = 'flat' | 'roll' | 'swing' | 'skid' | 'toe';

export interface FootFrame {
  pose: FootPose;
  ankle: Pt;
  support: Pt;
  mode: FootMode;
  /** Slope coordinate of the support point. */
  s: number;
  /** Height of the support point above the slope. */
  lift: number;
  pitch: number;
}

export interface HandFrame {
  grip: Pt;
  on: boolean;
  mode: 'lock' | 'slide' | 'regrip' | 'free';
}

export interface PerfEvent {
  T: number;
  kind:
    | 'footstep'
    | 'heel_off'
    | 'skid_start'
    | 'skid_end'
    | 'slip'
    | 'regrip'
    | 'push'
    | 'breath_in'
    | 'breath_out'
    | 'knee_down'
    | 'edge_impact'
    | 'rise'
    | 'boulder_start'
    | 'boulder_stop';
  foot?: FootId;
  pos?: Pt;
  strength?: number;
}

export interface PerfFrame {
  T: number;
  sk: Skeleton & { chest: number };
  boulder: { d: number; v: number; a: number; f: number; x: number; y: number; r: number; rot: number; moving: boolean };
  feet: Record<FootId, FootFrame>;
  hands: Record<FootId, HandFrame>;
  kneeDown: Record<FootId, boolean>;
  stance: Record<FootId, boolean>;
  slideOk: Record<FootId, boolean>;
  fatigue: number;
  effort: number;
  breath: number;
  phase: 'struggle' | 'fall' | 'impact' | 'kneel' | 'rise' | 'surge' | 'summit';
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

/**
 * Smoothed boulder centre for path distance d: the rock's mean resting height, without the bob of
 * its lumps. The body plans against this; hands then find the actual drawn outline.
 */
export function boulderCenter(d: number): Pt {
  const R = H_MEAN;
  if (d <= L) return slopeToWorld(d, R);
  const e = d - L;
  const arc = R * ANG;
  if (e <= arc) {
    const th = e / R;
    const nx = Math.cos(th) * NS.x - Math.sin(th) * NS.y;
    const ny = Math.sin(th) * NS.x + Math.cos(th) * NS.y;
    return { x: SUMMIT.x + nx * R, y: SUMMIT.y + ny * R };
  }
  return { x: SUMMIT.x + (e - arc), y: SUMMIT.y - R };
}

/** Unit vector from the boulder centre toward a grip at angle β (deg) above the "directly behind" point. */
function gripDir(betaDeg: number): Pt {
  const b = betaDeg * DEG;
  return { x: -U.x * Math.cos(b) + NS.x * Math.sin(b), y: -U.y * Math.cos(b) + NS.y * Math.sin(b) };
}
const screenAngle = (v: Pt) => Math.atan2(v.y, v.x);
const fromAngle = (a: number): Pt => ({ x: Math.cos(a), y: Math.sin(a) });
/** Lean direction for a torso angle (0 = up, + toward facing +1). */
const upDir = (a: number): Pt => ({ x: Math.sin(a * DEG), y: -Math.cos(a * DEG) });
const vSlope = (ds: number, dn: number): Pt => ({ x: U.x * ds + NS.x * dn, y: U.y * ds + NS.y * dn });
const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

// ---------------------------------------------------------------------------------------------
// Foot timeline
// ---------------------------------------------------------------------------------------------

interface PlantSeg {
  type: 'plant';
  t0: number;
  t1: number;
  /** Support point (slope s) when the foot is flat. */
  s: number;
  /** Landing roll: starts at pitch pLand at t0 and rolls flat over rollDur. */
  pLand: number;
  rollDur: number;
  /** Heel-off before t1: pitch rises to pOff over heelDur. */
  pOff: number;
  heelDur: number;
}
interface SwingSeg {
  type: 'swing';
  t0: number;
  t1: number;
  s0: number;
  s1: number;
  p0: number;
  pMid: number;
  p1: number;
  clear: number;
  kind: 'walk' | 'run' | 'back' | 'lunge' | 'recover';
  /** Speed along the slope at lift-off (px/s), e.g. a skidding foot that is snatched up. */
  v0?: number;
}
interface SkidSeg {
  type: 'skid';
  t0: number;
  t1: number;
  /** Support s over time (sampled). */
  sAt: (t: number) => number;
  /** Pitch left over from a landing, rolled flat over rollDur. */
  pLand: number;
  rollDur: number;
}
interface ToeSeg {
  type: 'toe';
  t0: number;
  t1: number;
  /** Flat support s; the foot rolls from pitch p0 onto its toes (pitch → p) over [t0, tRoll]. */
  s: number;
  p0: number;
  p: number;
  tRoll: number;
  /** Rolls back down to flat over [tFlat0, t1] (for the rise). */
  tFlat0: number;
}
type FootSeg = PlantSeg | SwingSeg | SkidSeg | ToeSeg;

function evalFoot(segs: FootSeg[], t: number): { s: number; lift: number; pitch: number; mode: FootMode } {
  let seg = segs[0];
  for (const g of segs) {
    if (t >= g.t0 - 1e-9) seg = g;
    else break;
  }
  const A = B.footA;
  const Bb = B.footB;
  switch (seg.type) {
    case 'plant': {
      let p = 0;
      let mode: FootMode = 'flat';
      if (seg.rollDur > 0 && t < seg.t0 + seg.rollDur) {
        p += seg.pLand * (1 - smoother((t - seg.t0) / seg.rollDur));
        mode = 'roll';
      }
      if (seg.heelDur > 0 && t > seg.t1 - seg.heelDur) {
        // Heel rises and peaks at toe-off (zero pitch speed at both ends: no pop at lift-off).
        const u = Math.min(1, (t - (seg.t1 - seg.heelDur)) / seg.heelDur);
        p += seg.pOff * u * u * (3 - 2 * u);
        mode = 'roll';
      }
      return { s: seg.s + soleArc(A, Bb, p), lift: 0, pitch: p, mode };
    }
    case 'swing': {
      const tau = Math.min(1, Math.max(0, (t - seg.t0) / (seg.t1 - seg.t0)));
      const e = smoother(tau);
      // Quintic Hermite: leaves with the speed it had (v0), arrives at rest, no acceleration jumps.
      const t2 = tau * tau;
      const t3 = t2 * tau;
      const h10 = tau - 6 * t3 + 8 * t3 * tau - 3 * t3 * t2;
      const s = seg.s0 + (seg.s1 - seg.s0) * e + (seg.v0 ?? 0) * (seg.t1 - seg.t0) * h10;
      // Clearance peaks early (the foot picks up, then reaches); zero vertical speed at lift-off
      // and at contact, so the leg never kinks there.
      const w = Math.sin(Math.PI * Math.pow(tau, 0.8));
      const lift = seg.clear * w * w;
      const p = (1 - e) * (1 - e) * seg.p0 + 2 * e * (1 - e) * seg.pMid + e * e * seg.p1;
      return { s, lift, pitch: p, mode: 'swing' };
    }
    case 'skid': {
      let p = 0;
      if (seg.rollDur > 0 && t < seg.t0 + seg.rollDur) p = seg.pLand * (1 - smoother((t - seg.t0) / seg.rollDur));
      return { s: seg.sAt(t) + soleArc(A, Bb, p), lift: 0, pitch: p, mode: 'skid' };
    }
    case 'toe': {
      let p = seg.p;
      if (t < seg.tRoll) p = seg.p0 + (seg.p - seg.p0) * smoother((t - seg.t0) / (seg.tRoll - seg.t0));
      if (t > seg.tFlat0) p = seg.p * (1 - smoother((t - seg.tFlat0) / (seg.t1 - seg.tFlat0)));
      return { s: seg.s + soleArc(A, Bb, p), lift: 0, pitch: p, mode: 'toe' };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The performance
// ---------------------------------------------------------------------------------------------

interface Channels {
  lean: Curve;
  head: Curve;
  eArm: Curve;
  alpha: Curve;
  betaN: Curve;
  betaF: Curve;
  hipN: Curve;
  fatigue: Curve;
  breathRate: Curve;
  breathAmp: Curve;
  tremble: Curve;
}

export interface PerfDiagnostics {
  warnings: string[];
  dKneel: number;
  dImpact: number;
  sDig: number;
  pulses: Array<{ c: number; target: number; amp: number; moved: number }>;
  fall: { tDig: number; bDig: number; bAbs: number; vImpact: number; dStop: number };
  surge: { vCruise: number; dAtCut: number };
  steps: Array<{ foot: FootId; t0: number; t1: number; s0: number; s1: number; kind: string }>;
}

export class Performance {
  /** Sample rate of `frames` (not necessarily the video rate). */
  readonly fps: number;
  readonly n: number;
  readonly frames: PerfFrame[] = [];
  readonly events: PerfEvent[] = [];
  readonly diag: PerfDiagnostics;
  private boulder: BoulderSample[] = [];
  private feet: Record<FootId, FootSeg[]> = { N: [], F: [] };
  private ch!: Channels;
  private breathPhase: number[] = [];
  private surgeStartD = 0;
  /** Footsteps in time order (for weight acceptance and head nods). */
  private steps: PerfEvent[] = [];
  /** Push force as the body feels it: low-passed (muscles respond with a lag). */
  private fBody: number[] = [];

  /**
   * @param rate samples per second for the precomputed frames. The video rate (cfg.fps) is what is
   *   rendered; a multiple of it (e.g. 4×) is used to check smoothness between video frames.
   */
  constructor(readonly cfg: RemasterConfig, rate = cfg.fps) {
    this.fps = rate;
    this.n = Math.round(cfg.durationSec * rate);
    this.diag = {
      warnings: [],
      dKneel: 0,
      dImpact: 0,
      sDig: 0,
      pulses: [],
      fall: { tDig: 0, bDig: 0, bAbs: 0, vImpact: 0, dStop: 0 },
      surge: { vCruise: 0, dAtCut: 0 },
      steps: [],
    };
    this.build();
  }

  // -------------------------------------------------------------------------------------------
  // Timing helpers
  // -------------------------------------------------------------------------------------------

  private get S() {
    return this.cfg.story;
  }
  /** Beat at or after t. */
  private beatAfter(t: number): number {
    return this.cfg.beats.find((b) => b >= t - 1e-6) ?? t;
  }
  private T(k: number) {
    return k / this.fps;
  }

  // -------------------------------------------------------------------------------------------
  // Build
  // -------------------------------------------------------------------------------------------

  private build() {
    this.ch = this.channels();
    this.precomputeBreath();
    const kneel = this.kneelGeometry();
    this.diag.dKneel = kneel.dKneel;
    this.diag.sDig = kneel.sDig;
    this.simulateBoulder(kneel);
    const hip = this.pushHipTrack();
    this.planFeet(hip, kneel);
    this.solveFrames(kneel);
  }

  // Channels: lean, head, arm extension etc. over the whole film (summit is handled separately).
  private channels(): Channels {
    const S = this.S;
    const fi = S.fallStart;
    const im = S.edgeImpact;
    const fl = S.flash;
    const ig = S.ignite;
    const k = (pairs: Keys) => new Curve(pairs);
    return {
      // Torso lean from vertical (deg). 52 ≈ the source's push_heavy.
      lean: k([
        [0, 50], [7.6, 52], [7.95, 44], [8.6, 47], [9.2, 54], [14.6, 55],
        [fi + 0.2, 52], [fi + 0.6, 40], [fi + 2.5, 46], [im - 1.2, 55], [im, 56],
        [im + 0.55, 34], [ig, 33], [fl - 0.4, 30], [fl, 32], [fl + 0.35, 47], [fl + 1.2, 49], [S.summitCut, 48],
      ]),
      // Head relative to torso (deg): negative = looking forward/up, positive = hanging.
      head: k([
        [0, -22], [7.6, -18], [7.95, -34], [8.6, -6], [9.4, -14], [14.6, -8],
        [fi + 0.6, -34], [fi + 2.5, -26], [im, -10], [im + 0.6, 4], [S.shots[3].start, 8], [24.6, 16], [ig, 12],
        [ig + 0.9, 2], [fl - 0.35, -30], [fl + 0.3, -34], [fl + 1.5, -26], [S.summitCut, -24],
      ]),
      // Arm extension as a fraction of full reach (drives the pelvis distance from the boulder).
      eArm: k([
        [0, 0.85], [7.6, 0.845], [7.95, 0.8], [8.6, 0.82], [9.2, 0.845], [14.6, 0.84],
        [fi + 0.6, 0.78], [fi + 2.5, 0.84], [im - 1.2, 0.83], [im, 0.86], [S.summitCut, 0.9],
      ]),
      // Arm line tilt below the slope direction (deg).
      alpha: k([[0, 6], [fi, 6], [fi + 0.6, -2], [im, 2], [fl, 2], [fl + 0.4, 5], [S.summitCut, 4]]),
      betaN: k([[0, 3], [fi, 3], [fi + 0.6, 10], [im, 6], [im + 0.6, 18], [fl, 18], [fl + 0.5, 3], [S.summitCut, 2]]),
      betaF: k([[0, 10], [fi, 10], [fi + 0.6, 19], [im, 15], [im + 0.6, 27], [fl, 27], [fl + 0.5, 11], [S.summitCut, 10]]),
      // Extra pelvis height along the slope normal (px): crouches lower in the brace and the run.
      hipN: k([[0, 0], [7.8, 0], [7.95, -14], [8.6, -6], [9.4, 0], [fi + 0.4, 0], [fi + 1.2, -6], [im - 1.3, -12], [im - 0.6, -26], [im, -46], [fl, -6], [fl + 0.6, -14], [S.summitCut, -12]]),
      fatigue: k([[0, 0.25], [7.8, 0.4], [8.2, 0.6], [10, 0.5], [15, 0.62], [im, 0.9], [im + 0.6, 1], [25.6, 1], [ig, 0.95], [fl - 0.3, 0.4], [fl + 0.2, 0], [S.summitCut, 0.1]]),
      // Breaths per second and depth (0..1).
      breathRate: k([[0, 0.42], [7.8, 0.5], [8.3, 0.75], [10, 0.55], [15, 0.6], [fi + 0.5, 0.9], [im, 1.0], [im + 1, 0.7], [23.5, 0.48], [26, 0.34], [ig + 0.8, 0.3], [fl - 0.9, 0.33], [fl, 0.9], [fl + 0.5, 1.4], [S.summitCut, 1.4]]),
      breathAmp: k([[0, 0.45], [7.8, 0.5], [8.3, 0.8], [10, 0.6], [15, 0.65], [fi + 0.5, 0.4], [im, 0.4], [im + 0.8, 1], [ig, 1], [fl - 0.3, 1.1], [fl + 0.15, 0.35], [S.summitCut, 0.3]]),
      // Muscle tremble amplitude (px at the pelvis and shoulder girdle).
      tremble: k([[0, 0.25], [7.8, 0.4], [8.0, 1.0], [8.8, 0.6], [15, 0.7], [fi + 0.5, 1.0], [im, 1.1], [im + 0.6, 1.2], [25.5, 1.35], [ig, 1.0], [fl - 0.5, 0.5], [fl, 0], [S.summitCut, 0]]),
    };
  }

  private precomputeBreath() {
    // Integrate the breathing rate so frequency changes never jump the phase.
    let ph = -Math.PI / 2;
    const dt = 1 / this.fps;
    let prev = Math.sin(ph);
    for (let k = 0; k <= this.n; k++) {
      this.breathPhase.push(ph);
      const t = this.T(k);
      ph += 2 * Math.PI * this.ch.breathRate.at(t) * dt;
      const now = Math.sin(ph);
      // Inhale starts at the trough, exhale at the crest.
      const d0 = Math.cos(ph - 2 * Math.PI * this.ch.breathRate.at(t) * dt);
      const d1 = Math.cos(ph);
      if (d0 < 0 && d1 >= 0 && t < this.S.summitCut) this.events.push({ T: t, kind: 'breath_in', strength: this.ch.breathAmp.at(t) });
      if (d0 > 0 && d1 <= 0 && t < this.S.summitCut) this.events.push({ T: t, kind: 'breath_out', strength: this.ch.breathAmp.at(t) });
      prev = now;
    }
    void prev;
  }

  private breathAt(t: number): number {
    const k = Math.min(this.n, Math.max(0, Math.round(t * this.fps)));
    return Math.sin(this.breathPhase[k]);
  }

  // -------------------------------------------------------------------------------------------
  // Kneel geometry: far knee on the ground near the cliff edge, toes tucked, near foot forward.
  // -------------------------------------------------------------------------------------------

  private kneelGeometry() {
    const sDig = 70; // where the far foot digs in, px from the cliff edge
    const pToe = 1.0; // toes tucked: heel lifted ~57°
    const sToe = sDig + soleArc(B.footA, B.footB, pToe);
    const far = footOnSlope(sToe, pToe, 0, SC, 1);
    const ankleSl = worldToSlope(far.ankle);
    const nKnee = B.legR;
    const sKnee = ankleSl.s + Math.sqrt(B.shin * B.shin - (nKnee - ankleSl.n) ** 2);
    const knee = slopeToWorld(sKnee, nKnee);
    const thighBack = -6 * DEG; // thigh tilted slightly back from vertical
    const hip = add(knee, { x: Math.sin(thighBack), y: -Math.cos(thighBack) }, B.thigh);
    const leanK = 33;
    const armRoot = add(hip, upDir(leanK), TORSO - BACK0);
    const sNear = sKnee + 118;
    const eK = 0.8;
    const betaK = 18;
    // Boulder distance that puts the near hand at eK·reach from the shoulder girdle.
    const gap = (d: number) => dist(armRoot, add(boulderCenter(d), gripDir(betaK), R_GRIP)) - eK * L_ARM;
    // Search where the grip is ahead of the shoulder girdle, so the distance grows with d.
    const sA = worldToSlope(armRoot).s + R_GRIP * Math.cos(betaK * DEG);
    const dKneel = solveMonotonic((d) => gap(d), 0, sA, sA + 600);
    return { sDig, pToe, sToe, knee, kneeSl: { s: sKnee, n: nKnee }, hip, leanK, armRoot, sNear, eK, betaK, dKneel };
  }

  // -------------------------------------------------------------------------------------------
  // Boulder
  // -------------------------------------------------------------------------------------------

  private simulateBoulder(kneel: ReturnType<Performance['kneelGeometry']>) {
    const S = this.S;
    const fps = this.fps;
    const HOLD = 0.97;
    const db = this.cfg.downbeats;
    const beats = this.cfg.beats;

    // ---- Struggle: push pulses on downbeats (strong) and on beat 3 (smaller). ----
    const D = (i: number) => db[i];
    const b3 = (i: number) => beats[beats.findIndex((b) => Math.abs(b - D(i)) < 1e-3) + 2];
    const pulses: Array<{ c: number; rise: number; fall: number; target: number; amp: number }> = [
      { c: 0.1, rise: 0.32, fall: 0.3, target: 9, amp: 0 },
      { c: D(0), rise: 0.36, fall: 0.3, target: 29, amp: 0 },
      { c: b3(0), rise: 0.32, fall: 0.28, target: 17, amp: 0 },
      { c: D(1), rise: 0.36, fall: 0.3, target: 28, amp: 0 },
      { c: b3(1), rise: 0.32, fall: 0.28, target: 16, amp: 0 },
      { c: D(2), rise: 0.36, fall: 0.3, target: 26, amp: 0 },
      { c: b3(2), rise: 0.32, fall: 0.28, target: 15, amp: 0 },
      // bar 3 is the slip (handled below)
      { c: beats[beats.findIndex((b) => Math.abs(b - D(3)) < 1e-3) + 2], rise: 0.4, fall: 0.3, target: 24, amp: 0 },
      { c: beats[beats.findIndex((b) => Math.abs(b - D(3)) < 1e-3) + 3], rise: 0.28, fall: 0.26, target: 12, amp: 0 },
      { c: D(4), rise: 0.36, fall: 0.3, target: 26, amp: 0 },
      { c: b3(4), rise: 0.32, fall: 0.28, target: 16, amp: 0 },
      { c: D(5), rise: 0.36, fall: 0.3, target: 23, amp: 0 },
      { c: b3(5), rise: 0.32, fall: 0.28, target: 13, amp: 0 },
    ];
    const slipT = S.slip;
    // The slip: a push builds, the back foot slips, the push collapses, the hero catches the rock.
    const slipForce = (t: number, v: number): number | null => {
      if (t < slipT - 0.33 || t > slipT + 0.75) return null;
      const build = HOLD + 0.2 * win(t, slipT - 0.33, slipT - 0.08);
      if (t < slipT - 0.07) return build;
      const collapse = 0.66;
      if (t < slipT + 0.28) return build + (collapse - build) * win(t, slipT - 0.07, slipT - 0.01);
      // Catch: the hero brakes against the roll-back; braking fades as the rock stops.
      const brake = v < 0 ? Math.min(0.32, 0.0048 * -v) : 0;
      return 1.0 + brake * win(t, slipT + 0.28, slipT + 0.36) + (collapse - 1.0) * (1 - win(t, slipT + 0.28, slipT + 0.36));
    };
    const struggleForce = (t: number, _d: number, v: number) => {
      const sf = slipForce(t, v);
      if (sf !== null) return sf;
      let f = HOLD;
      for (const p of pulses) {
        f += p.amp * bump(t, p.c, p.rise, p.fall);
        // Anticipation: the body sinks a little before each push, easing the load for a moment.
        f -= 0.025 * bump(t, p.c - p.rise - 0.05, 0.12, 0.1);
      }
      return f;
    };
    let d0 = 1620;
    let v0 = 24;
    // Solve pulse amplitudes in order, each from the state the previous one leaves.
    let tCursor = 0;
    let st = { d: d0, v: v0 };
    for (const p of pulses) {
      const tStart = Math.max(tCursor, p.c - p.rise);
      const pre = integrate(struggleForce, tCursor, tStart, st.d, st.v);
      const tEnd = p.c + p.fall + 0.9;
      const moved = (amp: number) => {
        const old = p.amp;
        p.amp = amp;
        const r = integrate(struggleForce, tStart, tEnd, pre.d, pre.v);
        p.amp = old;
        return r.d - pre.d;
      };
      // Solve for the extra travel this push adds over what the rock would coast anyway.
      const coast = moved(0);
      p.amp = solveMonotonic((a) => moved(a) - coast, p.target, 0, 1.5, 40);
      const after = integrate(struggleForce, tStart, p.c + p.fall, pre.d, pre.v);
      this.diag.pulses.push({ c: p.c, target: p.target, amp: +p.amp.toFixed(3), moved: +moved(p.amp).toFixed(1) });
      tCursor = p.c + p.fall;
      st = after;
    }

    // ---- Fall: a failing push, the rock wins, the hero is driven down to the cliff edge. ----
    const fi = S.fallStart;
    const im = S.edgeImpact;
    const dKneel = kneel.dKneel;
    const ABSORB = 30; // px the rock still travels while the hero folds into the kneel
    const dImpact = dKneel + ABSORB;
    this.diag.dImpact = dImpact;
    let tDig = im - 1.3;
    let bDig = 0.003;
    let bAbs = 0.006;
    const F_FALL = 0.74;
    const fallForce = (t: number, _d: number, v: number) => {
      if (t < fi) return struggleForce(t, _d, v);
      if (t < fi + 0.24) return HOLD + (1.09 - HOLD) * win(t, fi, fi + 0.2);
      if (t < fi + 0.52) return 1.09 + (F_FALL - 1.09) * win(t, fi + 0.24, fi + 0.5);
      const slip = F_FALL + 0.03 * Math.sin((2 * Math.PI * (t - fi)) / 0.55);
      if (t < tDig) return slip;
      // Dig-in: the hero brakes harder the faster the rock rolls.
      const brake = 1.0 + Math.min(0.6, bDig * Math.max(0, -v));
      const wDig = win(t, tDig, tDig + 0.3);
      if (t < im) return slip * (1 - wDig) + brake * wDig;
      // Impact and fold into the kneel: strong braking until the rock rests, then a plain hold.
      return 1.0 + Math.min(0.9, bAbs * Math.max(0, -v));
    };
    // State at the failing push, shared by every trial.
    const atFall = integrate(fallForce, 0, fi, d0, v0);
    const stateAt = (t: number) => integrate(fallForce, fi, t, atFall.d, atFall.v, 1 / 1200);
    const vImpactTarget = -105;
    // Earliest dig-in that still arrives at the impact speed: with no extra braking the rock must
    // still be rolling at least that fast.
    const vNoBrake = (td: number) => {
      tDig = td;
      bDig = 0;
      return stateAt(im).v;
    };
    const tDigMin = solveMonotonic(vNoBrake, vImpactTarget, fi + 0.8, im - 0.35, 40) + 0.01;
    const solveB = () => {
      bDig = solveMonotonic(
        (b) => {
          bDig = b;
          return stateAt(im).v;
        },
        vImpactTarget,
        0,
        0.05,
        32,
      );
    };
    // Latest dig-in that full braking can still slow to the impact speed.
    const vFullBrake = (td: number) => {
      tDig = td;
      bDig = 0.05;
      return stateAt(im).v;
    };
    const tDigMax = solveMonotonic(vFullBrake, vImpactTarget, tDigMin, im - 0.3, 40) - 0.01;
    tDig = solveMonotonic(
      (td) => {
        tDig = td;
        solveB();
        return stateAt(im).d;
      },
      dImpact,
      tDigMin,
      tDigMax,
      32,
    );
    solveB();
    const atImpact = stateAt(im);
    const tEndFall = im + 0.45;
    bAbs = solveMonotonic(
      (b) => {
        bAbs = b;
        return integrate(fallForce, im, tEndFall, atImpact.d, atImpact.v, 1 / 2400).d;
      },
      dKneel,
      0.0005,
      0.2,
      40,
    );
    const stop = integrate(fallForce, im, tEndFall, atImpact.d, atImpact.v, 1 / 2400);
    this.diag.fall = { tDig: +tDig.toFixed(3), bDig: +bDig.toFixed(5), bAbs: +bAbs.toFixed(5), vImpact: +atImpact.v.toFixed(1), dStop: +stop.d.toFixed(1) };

    // Sample struggle + fall up to the kneel, on exact frame times.
    const kKneel = Math.round((im + 0.62) * fps);
    const SUBS = Math.max(1, Math.round(1200 / fps));
    const first = simulate(fallForce, 0, kKneel / fps, d0, v0, fps, SUBS);
    // Kneel: quasi-static hold (the per-frame solve turns it into the elbow-yield creep).
    const fl = S.flash;
    const kFl = Math.round(fl * fps);
    const dEnd = first[first.length - 1].d;
    const kneelSamples: BoulderSample[] = [];
    for (let k = kKneel + 1; k <= kFl; k++) kneelSamples.push({ t: k / fps, d: dEnd, v: 0, a: 0, f: 1, moving: false });
    // Surge: an explosive push, then a steady drive that crests the summit at the cut.
    const cut = S.summitCut;
    const half: number[] = [];
    for (let i = 0; i < beats.length - 1; i++) if (beats[i] >= fl - 1e-3 && beats[i] < cut) half.push(beats[i], (beats[i] + beats[i + 1]) / 2);
    let vCruise = 500;
    const F_PUSH = 1.62;
    const fCruise = 1 + (PHYS.muRoll * PHYS.g * Math.cos(ANG)) / G_SLOPE + 0.012;
    let tReach = Infinity;
    const surgeForce = (t: number, _d: number, v: number) => {
      if (t < fl + 0.06) return 1.0 + (F_PUSH - 1.0) * win(t, fl - 0.02, fl + 0.06);
      // Near cruising speed the drive eases off to the force that just keeps the rock rolling.
      if (tReach === Infinity && v >= 0.88 * vCruise) tReach = t;
      const w = tReach === Infinity ? 0 : win(t, tReach, tReach + 0.4);
      let f = F_PUSH + (fCruise - F_PUSH) * w;
      for (const h of half) f += 0.07 * bump(t, h + 0.04, 0.07, 0.11);
      return f;
    };
    const t0s = kFl / fps;
    const runTo = (vc: number, t1: number) => {
      vCruise = vc;
      tReach = Infinity;
      return integrate(surgeForce, t0s, t1, dEnd, 0, 1 / 1200);
    };
    vCruise = solveMonotonic((vc) => runTo(vc, cut).d, L + 6, 250, 1200, 40);
    tReach = Infinity;
    const kCut = Math.round(cut * fps);
    const surge = simulate(surgeForce, t0s, kCut / fps, dEnd, 0, fps, SUBS);
    this.diag.surge = { vCruise: +vCruise.toFixed(1), dAtCut: +surge[surge.length - 1].d.toFixed(1) };
    this.surgeStartD = dEnd;
    const all = [...first, ...kneelSamples, ...surge.slice(1)];
    while (all.length <= this.n) all.push({ t: all.length / fps, d: 1.2 * L, v: 0, a: 0, f: 0, moving: false });
    this.boulder = all.slice(0, this.n + 1);
    for (let k = 0; k < this.boulder.length; k++) this.boulder[k].t = k / fps;
    // Boulder start/stop events.
    for (let k = 1; k < this.boulder.length; k++) {
      const a = this.boulder[k - 1];
      const b = this.boulder[k];
      if (!a.moving && b.moving && b.t < cut) this.events.push({ T: b.t, kind: 'boulder_start', strength: Math.abs(b.a) });
      if (a.moving && !b.moving && b.t < cut) this.events.push({ T: b.t, kind: 'boulder_stop', strength: Math.abs(a.v) });
    }
    void d0;
  }

  // -------------------------------------------------------------------------------------------
  // Pelvis attached to the boulder through arms and torso (push phases)
  // -------------------------------------------------------------------------------------------

  /** Nominal pelvis (no breath, tremble or gait offsets) for the boulder at distance d. */
  private pushHipNominal(t: number, d: number): { hip: Pt; lean: number } {
    const ch = this.ch;
    const c = boulderCenter(d);
    const grip = add(c, gripDir(ch.betaN.at(t)), R_GRIP);
    const al = ch.alpha.at(t) * DEG;
    const aDir = { x: U.x * Math.cos(al) - NS.x * Math.sin(al), y: U.y * Math.cos(al) - NS.y * Math.sin(al) };
    const armRoot = add(grip, aDir, -ch.eArm.at(t) * L_ARM);
    const lean = ch.lean.at(t);
    const hip = add(add(armRoot, upDir(lean), -(TORSO - BACK0)), NS, ch.hipN.at(t));
    return { hip, lean };
  }

  private pushHipTrack(): Array<{ s: number; n: number }> {
    const out: Array<{ s: number; n: number }> = [];
    for (let k = 0; k <= this.n; k++) {
      const t = this.T(k);
      const h = this.pushHipNominal(t, this.boulder[k].d).hip;
      out.push(worldToSlope(h));
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Feet
  // -------------------------------------------------------------------------------------------

  private planFeet(hip: Array<{ s: number; n: number }>, kneel: ReturnType<Performance['kneelGeometry']>) {
    const S = this.S;
    const fps = this.fps;
    const hipS = (t: number) => {
      const x = Math.min(this.n, Math.max(0, t * fps));
      const i = Math.floor(x);
      const f = x - i;
      const a = hip[i].s;
      const b = hip[Math.min(this.n, i + 1)].s;
      return a + (b - a) * f;
    };
    const hipN = (t: number) => hip[Math.min(this.n, Math.max(0, Math.round(t * fps)))].n;
    const db = this.cfg.downbeats;
    const beats = this.cfg.beats;
    const beatAfterDb = (i: number, k: number) => beats[beats.findIndex((b) => Math.abs(b - db[i]) < 1e-3) + k];
    const segs: Record<FootId, FootSeg[]> = { N: [], F: [] };
    const steps = this.diag.steps;
    const A = B.footA;
    const Bb = B.footB;
    const arc = (p: number) => soleArc(A, Bb, p);
    // Per foot: where it is planted, since when, and the landing roll still to be done.
    const cur: Record<FootId, { s: number; since: number; pend: { p: number; dur: number } }> = {
      N: { s: 0, since: 0, pend: { p: 0, dur: 0 } },
      F: { s: 0, since: 0, pend: { p: 0, dur: 0 } },
    };
    const takeRoll = (foot: FootId) => {
      const r = cur[foot].pend;
      cur[foot].pend = { p: 0, dur: 0 };
      return r;
    };
    /** Plant the foot from `since` until t1 (with any pending landing roll and an optional heel-off). */
    const plant = (foot: FootId, t1: number, pOff = 0, heelDur = 0) => {
      // A zero-length plant (a skidding foot snatched straight up) would hide the skid's speed.
      if (t1 - cur[foot].since <= 1e-6) return;
      const r = takeRoll(foot);
      segs[foot].push({ type: 'plant', t0: cur[foot].since, t1, s: cur[foot].s, pLand: r.p, rollDur: r.dur, pOff, heelDur });
    };
    const swing = (foot: FootId, sw0: Omit<SwingSeg, 'type'>, rollDur: number, strength: number) => {
      // Lift off exactly where the previous segment leaves the foot (position and pitch).
      const prev = segs[foot][segs[foot].length - 1];
      const sw = { ...sw0 };
      if (prev) {
        const e = evalFoot([prev], sw.t0);
        const eb = evalFoot([prev], sw.t0 - 1e-3);
        sw.s0 = e.s;
        sw.p0 = e.pitch;
        sw.v0 = (e.s - eb.s) / 1e-3;
      }
      segs[foot].push({ type: 'swing', ...sw });
      steps.push({ foot, t0: +sw.t0.toFixed(3), t1: +sw.t1.toFixed(3), s0: +sw.s0.toFixed(1), s1: +sw.s1.toFixed(1), kind: sw.kind });
      const sFlat = sw.s1 - arc(sw.p1);
      cur[foot] = { s: sFlat, since: sw.t1, pend: { p: sw.p1, dur: rollDur } };
      this.events.push({ T: sw.t0, kind: 'heel_off', foot, strength: strength * 0.7 });
      this.events.push({ T: sw.t1, kind: 'footstep', foot, strength, pos: slopeToWorld(sFlat, 0) });
    };

    // ---- Struggle: one short, heavy step per bar; the rear foot comes through after the push. ----
    const s0 = hipS(0);
    cur.N.s = s0 - 50;
    cur.F.s = s0 - 112;
    const REL_FRONT = -40;
    const walkStep = (foot: FootId, tLift: number, tLand: number, rel: number, kind: SwingSeg['kind'], clear: number) => {
      const pOff = kind === 'recover' ? 0.34 : 0.46;
      const heel = kind === 'recover' ? 0.16 : 0.26;
      const pLand = 0.1;
      plant(foot, tLift, pOff, heel);
      const sLand = hipS(tLand + 0.2) + rel;
      swing(foot, { t0: tLift, t1: tLand, s0: cur[foot].s + arc(pOff), s1: sLand + arc(pLand), p0: pOff, pMid: -0.05, p1: pLand, clear, kind }, 0.16, kind === 'recover' ? 0.9 : 0.7);
    };
    const barStep = (i: number, foot: FootId) => walkStep(foot, db[i] + 0.12, beatAfterDb(i, 1) + 0.02, REL_FRONT, 'walk', 20);
    barStep(0, 'F');
    barStep(1, 'N');
    barStep(2, 'F');
    // Bar 3, the slip: the rear (near) foot shoots back during the push; the hero recovers it.
    {
      const foot: FootId = 'N';
      const skid0 = S.slip - 0.07;
      const skid1 = S.slip + 0.2;
      plant(foot, skid0);
      const sStart = cur[foot].s;
      const sEnd = sStart - 44;
      segs[foot].push({ type: 'skid', t0: skid0, t1: skid1, sAt: (t) => sStart + (sEnd - sStart) * smoother((t - skid0) / (skid1 - skid0)), pLand: 0, rollDur: 0 });
      cur[foot] = { s: sEnd, since: skid1, pend: { p: 0, dur: 0 } };
      this.events.push({ T: skid0, kind: 'slip', foot, strength: 1, pos: slopeToWorld(sStart, 0) });
      this.events.push({ T: skid0, kind: 'skid_start', foot, strength: 1 });
      this.events.push({ T: skid1, kind: 'skid_end', foot, strength: 0.8 });
      walkStep(foot, beatAfterDb(3, 1) + 0.24, beatAfterDb(3, 2) + 0.16, REL_FRONT + 2, 'recover', 24);
    }
    barStep(4, 'F');
    barStep(5, 'N');

    // ---- Fall: feet skid and back-step as the rock drives the hero down the slope. ----
    const fi = S.fallStart;
    const im = S.edgeImpact;
    const tSkid0 = fi + 0.5;
    const tRuleEnd = im - 0.95;
    const dig = this.diag.fall.tDig;
    const skidK = (t: number) => 0.62 * win(t, tSkid0, tSkid0 + 0.3) * (1 - win(t, dig, dig + 0.35));
    const vHip = (t: number) => (hipS(t + 0.01) - hipS(t - 0.01)) / 0.02;
    const mode: Record<FootId, 'plant' | 'skid' | 'swing'> = { N: 'plant', F: 'plant' };
    const swingEnd: Record<FootId, number> = { N: 0, F: 0 };
    const skidPts: Record<FootId, Array<[number, number]>> = { N: [], F: [] };
    const skidRoll: Record<FootId, { p: number; dur: number }> = { N: { p: 0, dur: 0 }, F: { p: 0, dur: 0 } };
    const skidT0: Record<FootId, number> = { N: 0, F: 0 };
    const startSkid = (foot: FootId, t: number) => {
      plant(foot, t);
      mode[foot] = 'skid';
      skidPts[foot] = [[t, cur[foot].s]];
      skidRoll[foot] = { p: 0, dur: 0 };
      skidT0[foot] = t;
    };
    const endSkid = (foot: FootId, t: number) => {
      const pts = skidPts[foot].slice();
      if (pts.length >= 2) {
        const r = skidRoll[foot];
        segs[foot].push({
          type: 'skid',
          t0: pts[0][0],
          t1: t,
          sAt: (tt) => {
            if (tt <= pts[0][0]) return pts[0][1];
            for (let i = 1; i < pts.length; i++) if (tt <= pts[i][0]) return pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * (tt - pts[i - 1][0])) / (pts[i][0] - pts[i - 1][0]);
            return pts[pts.length - 1][1];
          },
          pLand: r.p,
          rollDur: r.dur,
        });
        this.events.push({ T: pts[0][0], kind: 'skid_start', foot, strength: 0.7 });
        this.events.push({ T: t, kind: 'skid_end', foot, strength: 0.5 });
      }
      mode[foot] = 'plant';
      cur[foot].since = t;
    };
    let lastStepEnd = 0;
    const dtS = 1 / 240;
    for (let t = Math.max(cur.N.since, cur.F.since, fi); t < tRuleEnd; t += dtS) {
      const k = skidK(t);
      const vh = vHip(t);
      for (const foot of ['N', 'F'] as FootId[]) {
        if (mode[foot] === 'swing') {
          if (t >= swingEnd[foot]) mode[foot] = 'plant';
          else continue;
        }
        const skidding = k > 0.02 && vh < -20 && t - cur[foot].since > 0.12;
        if (skidding && mode[foot] === 'plant') startSkid(foot, t);
        else if (!skidding && mode[foot] === 'skid') endSkid(foot, t);
        if (mode[foot] === 'skid') {
          const u = Math.min(1, (t - skidT0[foot]) / 0.1);
          cur[foot].s += k * vh * dtS * u * u * (3 - 2 * u);
          skidPts[foot].push([t, cur[foot].s]);
        }
      }
      // Back-step: the foot nearest the pelvis steps back behind it.
      const rel = (f: FootId) => cur[f].s - hipS(t);
      const cand: FootId = rel('N') > rel('F') ? 'N' : 'F';
      const other: FootId = cand === 'N' ? 'F' : 'N';
      if (mode[cand] !== 'swing' && mode[other] !== 'swing' && rel(cand) > -64 && t - lastStepEnd > 0.05 && vh < -30) {
        const dur = 0.3;
        const tLand = t + dur;
        if (tLand > tRuleEnd + 0.22) continue;
        if (mode[cand] === 'skid') endSkid(cand, t);
        plant(cand, t, 0.05, Math.min(0.06, t - cur[cand].since));
        const sLand = hipS(tLand) - 118;
        swing(cand, { t0: t, t1: tLand, s0: cur[cand].s + arc(0.05), s1: sLand + arc(0.16), p0: 0.05, pMid: 0.08, p1: 0.16, clear: 13, kind: 'back' }, 0.14, 0.85);
        mode[cand] = 'swing';
        swingEnd[cand] = tLand;
        lastStepEnd = tLand;
      }
    }
    for (const foot of ['N', 'F'] as FootId[]) if (mode[foot] === 'skid') endSkid(foot, tRuleEnd);
    // Scripted end: the near foot braces under the hips, then the far foot jams onto the ball of the
    // foot against the cliff lip: that contact is the impact that stops the slide.
    const finish = (foot: FootId, tLand: number, sLand: number, pLand: number, dur: number, clear: number) => {
      const tLift = Math.max(tLand - dur, cur[foot].since + 0.1);
      plant(foot, tLift, 0.06, Math.min(0.08, tLift - cur[foot].since));
      swing(foot, { t0: tLift, t1: tLand, s0: cur[foot].s + arc(0.06), s1: sLand + arc(pLand), p0: 0.06, pMid: 0.1, p1: pLand, clear, kind: 'back' }, 0.13, 0.95);
    };
    finish('N', im - 0.62, hipS(im - 0.62) - 128, 0.18, 0.3, 14);
    const P_JAM = 0.5;
    finish('F', im, kneel.sDig, P_JAM, 0.32, 12);
    cur.F.pend = { p: 0, dur: 0 };
    this.events.push({ T: im, kind: 'edge_impact', foot: 'F', strength: 1, pos: slopeToWorld(kneel.sDig - 22, 0) });

    // ---- Impact → kneel: the near foot lunges forward, the far foot curls onto its toes. ----
    const kneelT1 = im + 0.55;
    const fl = S.flash;
    const lungeLift = im + 0.06;
    const lungeLand = im + 0.36;
    plant('N', lungeLift, 0.25, 0.06);
    swing('N', { t0: lungeLift, t1: lungeLand, s0: cur.N.s + arc(0.25), s1: kneel.sNear + arc(0.06), p0: 0.25, pMid: -0.1, p1: 0.06, clear: 30, kind: 'lunge' }, 0.1, 1);
    this.events.push({ T: kneelT1 - 0.06, kind: 'knee_down', foot: 'F', strength: 1, pos: kneel.knee });

    // ---- Rise and surge: running steps on the half-beat grid, stepping only when a foot must. ----
    const cut = S.summitCut;
    // The far foot keeps its toes tucked from the impact until its first running step.
    const farToeFrom = im;
    let farTucked = true;
    const grid: number[] = [];
    for (let i = 0; i < beats.length - 1; i++) if (beats[i] >= fl - 1e-3 && beats[i] < cut + 0.5) grid.push(beats[i], (beats[i] + beats[i + 1]) / 2);
    const reachS = (t: number) => {
      const dn = Math.max(0, hipN(t) - 13);
      return Math.sqrt(Math.max(0, LEG_MAX * LEG_MAX - dn * dn));
    };
    const relAt = (f: FootId, t: number) => cur[f].s - hipS(t);
    let lastFoot: FootId = 'N';
    let lastLand = fl;
    const cands = grid.filter((g) => g > fl + 0.22);
    for (let gi = 0; gi < cands.length; gi++) {
      const g = cands[gi];
      if (g > cut + 0.1) break;
      const gNext = cands[gi + 1] ?? g + 0.29;
      const order: FootId[] = relAt('N', g) < relAt('F', g) ? ['N', 'F'] : ['F', 'N'];
      for (const foot of order) {
        const sw = Math.min(0.3, Math.max(0.2, (g - lastLand) * 0.95 + 0.02));
        const tLift = g - sw;
        const behindSoon = relAt(foot, gNext + 0.05) < -0.84 * reachS(gNext);
        const mustGo = relAt(foot, gNext + 0.12) < -0.97 * reachS(gNext + 0.12);
        if (!(behindSoon || mustGo) || (foot === lastFoot && !mustGo)) continue;
        if (tLift < cur[foot].since + 0.1) continue;
        if (foot === 'F' && farTucked && tLift < fl + 0.14) continue;
        const sLand = hipS(g) - 6;
        if (sLand < cur[foot].s + 20) continue;
        const pOff = 0.62;
        let s0: number;
        let p0: number;
        if (foot === 'F' && farTucked) {
          segs.F.push({ type: 'toe', t0: farToeFrom, t1: tLift, s: kneel.sDig, p0: P_JAM, p: kneel.pToe, tRoll: kneelT1, tFlat0: tLift + 10 });
          s0 = kneel.sDig + arc(kneel.pToe);
          p0 = kneel.pToe;
          farTucked = false;
        } else {
          plant(foot, tLift, pOff, Math.min(0.12, (tLift - cur[foot].since) * 0.6));
          s0 = cur[foot].s + arc(pOff);
          p0 = pOff;
        }
        swing(foot, { t0: tLift, t1: g, s0, s1: sLand + arc(0.12), p0, pMid: -0.12, p1: 0.12, clear: 40, kind: 'run' }, 0.1, 1);
        lastFoot = foot;
        lastLand = g;
        break;
      }
    }
    if (farTucked) segs.F.push({ type: 'toe', t0: farToeFrom, t1: this.cfg.durationSec + 1, s: kneel.sDig, p0: P_JAM, p: kneel.pToe, tRoll: kneelT1, tFlat0: 1e9 });
    for (const foot of ['N', 'F'] as FootId[]) {
      if (foot === 'F' && farTucked) continue;
      plant(foot, this.cfg.durationSec + 1);
    }
    for (const foot of ['N', 'F'] as FootId[]) segs[foot].sort((a, b) => a.t0 - b.t0);
    this.feet = segs;
    this.events.push({ T: fl, kind: 'rise', strength: 1 });
  }

  // -------------------------------------------------------------------------------------------
  // Hands: locked to the rock's surface while it is still, re-gripped when they drift, sliding
  // when the rock rolls fast (fall and surge).
  // -------------------------------------------------------------------------------------------

  private handTrack(): Array<Record<FootId, { ang: number; lift: number; mode: HandFrame['mode'] }>> {
    const S = this.S;
    type Rec = { ang: number; lift: number; mode: HandFrame['mode'] };
    const out: Array<Record<FootId, Rec>> = [];
    interface HandState {
      mode: 'lock' | 'slide' | 'regrip';
      mat: number;
      t0: number;
      from: number;
      last: number;
      ang: number;
      slideFrom: number;
      slideT0: number;
    }
    const mk = (): HandState => ({ mode: 'lock', mat: 0, t0: 0, from: 0, last: -9, ang: 0, slideFrom: 0, slideT0: 0 });
    const state: Record<FootId, HandState> = { N: mk(), F: mk() };
    const REGRIP = 0.3;
    /** Re-grip a little below the nominal grip, so the next heave rolls the hand through it. */
    const OFF = 4 * DEG;
    /** Entering a slide, the hand slides from where it is to the nominal grip over this long. */
    const BLEND = 0.25;
    const nomAng = (foot: FootId, t: number) => screenAngle(gripDir(foot === 'N' ? this.ch.betaN.at(t) : this.ch.betaF.at(t)));
    const armRootNom = (t: number, d: number) => {
      const p = this.pushHipNominal(t, d);
      return add(p.hip, upDir(p.lean), TORSO - BACK0);
    };
    const kneelQuiet = (t: number) => t > S.edgeImpact + 0.75 && t < S.flash - 0.6;
    for (let k = 0; k <= this.n; k++) {
      const t = this.T(k);
      const b = this.boulder[k];
      const rot = b.d / PHYS.R;
      const c = boulderCenter(b.d);
      const slidePhase = (t >= S.fallStart + 0.35 && t < S.edgeImpact + 0.1) || (t >= S.flash && t < S.summitCut);
      const rec = {} as Record<FootId, Rec>;
      for (const foot of ['N', 'F'] as FootId[]) {
        const h = state[foot];
        const nom = nomAng(foot, t);
        const target = nom - OFF;
        if (k === 0) {
          h.mat = nom - rot;
          h.ang = nom;
        }
        const emit = (r: Rec) => {
          rec[foot] = r;
          h.ang = r.ang;
        };
        if (slidePhase) {
          if (h.mode !== 'slide') {
            h.mode = 'slide';
            h.slideFrom = h.ang;
            h.slideT0 = t;
          }
          const w = smoother((t - h.slideT0) / BLEND);
          emit({ ang: h.slideFrom + wrapPi(nom - h.slideFrom) * w, lift: 0, mode: 'slide' });
          continue;
        }
        if (h.mode === 'slide') {
          // Leaving a slide: the palm sticks where it is.
          h.mode = 'lock';
          h.mat = h.ang - rot;
        }
        if (h.mode === 'regrip') {
          const u = (t - h.t0) / REGRIP;
          if (u >= 1) {
            h.mode = 'lock';
            h.mat = target - rot;
            h.last = t;
          } else {
            const e = smoother(u);
            emit({ ang: h.from + wrapPi(target - h.from) * e, lift: 7 * Math.sin(Math.PI * u) ** 2, mode: 'regrip' });
            continue;
          }
        }
        const cur = h.mat + rot;
        const drift = wrapPi(cur - target);
        const other = state[foot === 'N' ? 'F' : 'N'];
        const free = other.mode !== 'regrip' && t - h.last > 0.45 && t - other.t0 > REGRIP + 0.08;
        let go = false;
        if (t < S.fallStart - REGRIP) {
          // Struggle: re-set a hand between heaves once it has rolled up the rock, and at once if it
          // is running out of reach.
          const reach = dist(armRootNom(t, b.d), add(c, fromAngle(cur), R_GRIP)) / L_ARM;
          const calm = Math.abs(b.v) < 40 && b.f < 1.06;
          go = free && ((drift > 9 * DEG && calm) || reach > 0.935);
          if (go && reach > 0.935 && !(drift > 9 * DEG && calm)) this.diag.warnings.push(`info: urgent regrip ${foot} t=${t.toFixed(2)} reach ${reach.toFixed(3)}`);
        } else if (kneelQuiet(t)) {
          go = free && Math.abs(drift) > 6 * DEG;
        }
        if (go) {
          h.mode = 'regrip';
          h.t0 = t;
          h.from = cur;
          this.events.push({ T: t, kind: 'regrip', foot, strength: 0.5 });
          emit({ ang: cur, lift: 0, mode: 'regrip' });
          continue;
        }
        emit({ ang: cur, lift: 0, mode: 'lock' });
      }
      out.push(rec);
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Per-frame solve
  // -------------------------------------------------------------------------------------------

  private solveFrames(kneel: ReturnType<Performance['kneelGeometry']>) {
    const S = this.S;
    const ch = this.ch;
    const hands = this.handTrack();
    const im = S.edgeImpact;
    const fl = S.flash;
    const kneelBlend0 = im + 0.06;
    const kneelBlend1 = im + 0.6;
    const riseBlend0 = fl;
    const riseBlend1 = fl + 0.42;
    // Kneel creep: elbows yield and the boulder creeps back a few px over the breaking point.
    const eKneel = new Curve([
      [kneelBlend1, kneel.eK],
      [S.shots[3].start, kneel.eK - 0.01],
      [25.4, kneel.eK - 0.05],
      [S.ignite, kneel.eK - 0.045],
      [fl - 0.45, kneel.eK - 0.075],
      [fl, kneel.eK - 0.08],
    ]);
    const kneelLean = new Curve([[kneelBlend1, kneel.leanK], [S.shots[3].start, kneel.leanK + 2], [25.5, kneel.leanK + 6], [S.ignite, kneel.leanK + 4], [fl - 0.4, kneel.leanK - 2], [fl, kneel.leanK]]);
    const kneelHipDrop = new Curve([[kneelBlend1, 0], [25.5, 5], [S.ignite, 3], [fl - 0.4, 8], [fl, 6]]);
    // Boulder distance during the kneel follows the near arm's yield (hip is fixed by the knee).
    const kneelArmRoot = (t: number) => {
      const lean = kneelLean.at(t);
      const hip = add(this.kneelHip(kneel, t, kneelHipDrop.at(t)), { x: 0, y: 0 });
      return { hip, armRoot: add(hip, upDir(lean), TORSO - BACK0), lean };
    };
    const kneelD = (t: number) => {
      const { armRoot } = kneelArmRoot(t);
      const beta = ch.betaN.at(t);
      const g = (d: number) => dist(armRoot, add(boulderCenter(d), gripDir(beta), R_GRIP)) - eKneel.at(t) * L_ARM;
      const s0 = worldToSlope(armRoot).s + R_GRIP * Math.cos(beta * DEG);
      return solveMonotonic(g, 0, s0, s0 + 600, 40);
    };
    // Replace the kneel placeholders with the yield-driven creep (quasi-static, a few px/s at most).
    const kStart = Math.round(kneelBlend1 * this.fps);
    const kEnd = Math.round(fl * this.fps);
    const dAtStart = this.boulder[kStart].d;
    const dKneel0 = kneelD(kneelBlend1);
    for (let k = kStart; k <= kEnd; k++) {
      const t = this.T(k);
      const d = kneelD(t) - dKneel0 + dAtStart;
      const prev = this.boulder[k - 1].d;
      this.boulder[k] = { t, d, v: (d - prev) * this.fps, a: 0, f: 1, moving: false };
    }
    // Keep the surge continuous with the end of the creep.
    const shift = this.boulder[kEnd].d - this.surgeStartD;
    if (Math.abs(shift) > 1e-6) {
      for (let k = kEnd + 1; k < this.boulder.length && this.T(k) < S.summitCut; k++) this.boulder[k] = { ...this.boulder[k], d: this.boulder[k].d + shift };
    }

    this.steps = this.events.filter((e) => e.kind === 'footstep').sort((a, b) => a.T - b.T);
    // Critically damped (two-pole) response to the push force, so posture never jumps with it.
    {
      const tau = 0.06;
      const a = 1 - Math.exp(-1 / (this.fps * tau));
      let y1 = this.boulder[0].f;
      let y2 = y1;
      this.fBody = this.boulder.map((b) => {
        y1 += (b.f - y1) * a;
        y2 += (y1 - y2) * a;
        return y2;
      });
    }

    let prevPhase = '';
    for (let k = 0; k < this.n; k++) {
      const t = this.T(k);
      const b = this.boulder[k];
      if (t >= S.summitCut) {
        this.frames.push(this.summitFrame(t, k, b));
        continue;
      }
      const rest = restingCenter(BOULDER_SHAPE, b.d);
      const c = rest.c;
      const rot = rest.rot;
      const fat = ch.fatigue.at(t);
      const br = this.breathAt(t) * ch.breathAmp.at(t);
      const trem = ch.tremble.at(t);
      const tr = (seed: number) => noise1(t * 9.3 + seed * 17.1, 300 + seed) * trem;

      // ---- Pelvis and torso ----
      let hip: Pt;
      let lean: number;
      let phase: PerfFrame['phase'];
      const push = this.pushHipNominal(t, b.d);
      // Gait offsets: sink after each landing (weight acceptance), drive up through each push.
      const gait = this.gaitOffset(t);
      const pushHip = add(add(push.hip, NS, gait.n + br * 1.2), U, gait.s);
      // Kneeling pelvis: the far thigh pivots about the planted knee, so breathing and tremble
      // never lift the knee off the ground or push it into it.
      const kneelHipAt = () => this.kneelHip(kneel, t, kneelHipDrop.at(t) - 2.2 * br + 0.8 * tr(1));
      let kneelW = 0; // 1 = fully kneeling (no free pelvis tremble)
      const leanPush = push.lean + gait.lean - br * 1.2;
      if (t < kneelBlend0 || t >= riseBlend1) {
        hip = pushHip;
        lean = leanPush;
        phase = t < S.fallStart ? 'struggle' : t < im ? 'fall' : t >= fl ? 'surge' : 'impact';
      } else {
        const kn = kneelArmRoot(t);
        const kh = kneelHipAt();
        const leanKneel = kn.lean - br * 2.0;
        if (t < kneelBlend1) {
          const w = smoother((t - kneelBlend0) / (kneelBlend1 - kneelBlend0));
          hip = { x: pushHip.x + (kh.x - pushHip.x) * w, y: pushHip.y + (kh.y - pushHip.y) * w };
          lean = leanPush + (leanKneel - leanPush) * w;
          phase = 'impact';
          kneelW = w;
        } else if (t < riseBlend0) {
          hip = kh;
          lean = leanKneel;
          phase = 'kneel';
          kneelW = 1;
        } else {
          const w = smoother((t - riseBlend0) / (riseBlend1 - riseBlend0));
          hip = { x: kh.x + (pushHip.x - kh.x) * w, y: kh.y + (pushHip.y - kh.y) * w };
          lean = leanKneel + (leanPush - leanKneel) * w;
          phase = 'rise';
          kneelW = 1 - w;
        }
      }
      hip = { x: hip.x + tr(1) * (1 - kneelW), y: hip.y + tr(2) * (1 - kneelW) };
      lean += tr(3) * 0.35;
      const tDir = upDir(lean);
      // Shoulder girdle lifts on the inhale (no bone changes length).
      const back = BACK0 - 2.6 * br + tr(4) * 0.6;
      const armRoot = add(hip, tDir, TORSO - back);
      const shoulder = add(hip, tDir, TORSO);
      const headRel = ch.head.at(t) - 2.2 * br + this.headNod(t);
      const headDir = upDir(lean + headRel);
      const head = add(shoulder, headDir, B.neck + B.headR);

      // ---- Hands ----
      const hk = hands[k];
      const handOut = {} as Record<FootId, HandFrame>;
      const arms = {} as Record<FootId, [Pt, Pt, Pt]>;
      for (const foot of ['N', 'F'] as FootId[]) {
        const h = hk[foot];
        const grip = add(c, fromAngle(h.ang), BOULDER_SHAPE.radiusAt(h.ang, rot) + B.handR - PRESS + h.lift);
        const ik = solveTwoBone(armRoot, grip, B.upperArm, B.foreArm, -1);
        if (dist(armRoot, grip) > ARM_MAX + 0.5) this.warn(k, `${foot} hand out of reach (${(dist(armRoot, grip) / L_ARM).toFixed(3)})`);
        arms[foot] = [armRoot, ik.mid, ik.end];
        handOut[foot] = { grip, on: h.lift < 0.5, mode: h.mode };
      }

      // ---- Feet and legs ----
      const feetOut = {} as Record<FootId, FootFrame>;
      const legs = {} as Record<FootId, [Pt, Pt, Pt]>;
      const kneeDown: Record<FootId, boolean> = { N: false, F: false };
      for (const foot of ['N', 'F'] as FootId[]) {
        const fs0 = evalFoot(this.feet[foot], t);
        const fp = footOnSlope(fs0.s, fs0.pitch, fs0.lift, SC, 1);
        let ankle = fp.ankle;
        const d = dist(hip, ankle);
        if (d > LEG_MAX + 0.5 && fs0.mode !== 'swing') this.warn(k, `${foot} foot out of reach (${(d / L_LEG).toFixed(3)}) mode ${fs0.mode}`);
        if (d > LEG_MAX && fs0.mode === 'swing') {
          // A swing foot may trail; pull it toward the pelvis rather than over-stretch.
          ankle = add(hip, sub(ankle, hip), LEG_MAX / d);
        }
        let ik = solveTwoBone(hip, ankle, B.thigh, B.shin, 1);
        if (fs0.mode === 'swing') {
          // A swinging knee never brushes the ground: lift the foot until the knee clears.
          for (let it = 0; it < 6; it++) {
            const kn = worldToSlope(ik.mid).n;
            if (kn >= B.legR + 0.3) break;
            ankle = add(ankle, NS, B.legR + 0.6 - kn);
            ik = solveTwoBone(hip, ankle, B.thigh, B.shin, 1);
            if (it === 0) this.warn(k, `info: ${foot} knee guard lifted the swing foot`);
          }
        }
        legs[foot] = [hip, ik.mid, ik.end];
        feetOut[foot] = { pose: fs0.mode === 'swing' && ankle !== fp.ankle ? { c: add(fp.foot.c, sub(ankle, fp.ankle)), angle: fp.foot.angle } : fp.foot, ankle, support: fp.support, mode: fs0.mode, s: fs0.s, lift: fs0.lift, pitch: fs0.pitch };
        if (foot === 'F' && fs0.mode === 'toe') {
          const kn = worldToSlope(ik.mid);
          kneeDown.F = kn.n < B.legR + 3;
        }
      }

      const effort = Math.min(1, Math.max(0, (b.f - 0.9) / 0.6));
      const sk = {
        facing: 1 as const,
        s: SC,
        headR: B.headR,
        hip,
        shoulder,
        armRoot,
        head,
        headAngle: lean + headRel,
        torsoAngle: lean,
        armN: arms.N,
        armF: arms.F,
        legN: legs.N,
        legF: legs.F,
        footN: feetOut.N.pose,
        footF: feetOut.F.pose,
        chest: 1 + 0.045 * br,
      };
      const stance = { N: feetOut.N.mode !== 'swing', F: feetOut.F.mode !== 'swing' };
      const slideOk = { N: feetOut.N.mode === 'skid', F: feetOut.F.mode === 'skid' };
      this.frames.push({
        T: t,
        sk,
        boulder: { d: b.d, v: b.v, a: b.a, f: b.f, x: c.x, y: c.y, r: PHYS.R, rot, moving: b.moving },
        feet: feetOut,
        hands: handOut,
        kneeDown,
        stance,
        slideOk,
        fatigue: fat,
        effort,
        breath: br,
        phase,
      });
      if (phase !== prevPhase) prevPhase = phase;
    }
    this.events.sort((a, b) => a.T - b.T);
  }

  /** Pelvis in the kneel: far thigh from the planted knee, sinking a little as he tires. */
  private kneelHip(kneel: ReturnType<Performance['kneelGeometry']>, _t: number, drop: number): Pt {
    // Keep the thigh length exact: rotate the thigh back about the knee instead of moving the hip down.
    const base = sub(kneel.hip, kneel.knee);
    const ang = Math.atan2(base.y, base.x) - (drop / B.thigh);
    return add(kneel.knee, { x: Math.cos(ang), y: Math.sin(ang) }, B.thigh);
  }

  /** Pelvis offsets from the gait: settle after foot contact, sink before a push, drive during it. */
  private gaitOffset(t: number): { n: number; s: number; lean: number } {
    let n = 0;
    let s = 0;
    let lean = 0;
    for (const e of this.steps) {
      if (e.T > t) break;
      if (e.T < t - 0.6) continue;
      const k = e.strength ?? 0.7;
      n -= 5.5 * k * bump(t, e.T + 0.12, 0.12, 0.38);
    }
    // Push drive from the force: the legs extend as the push rises.
    const k = Math.min(this.n, Math.max(0, Math.round(t * this.fps)));
    const f = this.fBody[k] ?? this.boulder[k]?.f ?? 1;
    const x = f - 0.97;
    const drive = x >= 0 ? 0.6 * Math.tanh(x / 0.6) : 0.1 * Math.tanh(x / 0.1);
    n += 9 * drive;
    s += 6 * drive;
    lean += 6 * drive;
    return { n, s, lean };
  }

  /** Small head nods with effort and with each step. */
  private headNod(t: number): number {
    let a = 0;
    for (const e of this.steps) {
      if (e.T > t) break;
      if (e.T < t - 0.5) continue;
      a += 3 * bump(t, e.T + 0.1, 0.1, 0.3);
    }
    return a;
  }

  private warn(k: number, msg: string) {
    if (this.diag.warnings.length < 200) this.diag.warnings.push(`f${k} t=${(k / this.fps).toFixed(2)} ${msg}`);
  }

  // -------------------------------------------------------------------------------------------
  // Summit: power stance on the flat top at dawn, breathing hard and settling.
  // -------------------------------------------------------------------------------------------

  private summitFrame(t: number, k: number, b: BoulderSample): PerfFrame {
    const S = this.S;
    const local = t - S.summitCut;
    const x0 = 1640;
    const groundYTop = SUMMIT.y;
    const rate = 0.55 - 0.22 * win(local, 0, 4);
    const amp = 0.95 - 0.5 * win(local, 0, 4.2);
    const ph = 2 * Math.PI * (0.55 * local - (0.11 * Math.max(0, local) ** 2) / 4.2);
    void rate;
    const br = Math.sin(ph) * amp;
    // Feet flat on the summit.
    const toe = { x: 1, y: 0 };
    const footAt = (x: number) => {
      const c = { x, y: groundYTop - B.footB };
      const ankle = { x: c.x - B.footA * 0.64, y: c.y - B.footB * 0.5 };
      return { c, angle: flatFootAngle(toe, 1), ankle };
    };
    const fN = footAt(x0 + 34);
    const fF = footAt(x0 - 30);
    const settle = 3 * (1 - win(local, 0, 1.2));
    const hip = { x: x0 + 2 + 2 * Math.sin(ph * 0.5), y: groundYTop - 229 + settle - 2.2 * br };
    const lean = 2 - 1.2 * br;
    const tDir = upDir(lean);
    const back = BACK0 - 2.8 * br;
    const armRoot = add(hip, tDir, TORSO - back);
    const shoulder = add(hip, tDir, TORSO);
    const headRel = -8 - 2 * br;
    const head = add(shoulder, upDir(lean + headRel), B.neck + B.headR);
    const limbDir = (a: number): Pt => ({ x: Math.sin(a * DEG), y: Math.cos(a * DEG) });
    const arm = (a0: number, a1: number): [Pt, Pt, Pt] => {
      const e = add(armRoot, limbDir(a0), B.upperArm);
      return [armRoot, e, add(e, limbDir(a1), B.foreArm)];
    };
    const sway = 1.5 * br;
    const legN = solveTwoBone(hip, fN.ankle, B.thigh, B.shin, 1);
    const legF = solveTwoBone(hip, fF.ankle, B.thigh, B.shin, 1);
    if (dist(hip, fN.ankle) > LEG_MAX || dist(hip, fF.ankle) > LEG_MAX) this.warn(k, 'summit leg reach');
    const sk = {
      facing: 1 as const,
      s: SC,
      headR: B.headR,
      hip,
      shoulder,
      armRoot,
      head,
      headAngle: lean + headRel,
      torsoAngle: lean,
      armN: arm(22 + sway, 16 + sway),
      armF: arm(-22 - sway, -16 - sway),
      legN: [hip, legN.mid, legN.end] as [Pt, Pt, Pt],
      legF: [hip, legF.mid, legF.end] as [Pt, Pt, Pt],
      footN: { c: fN.c, angle: fN.angle },
      footF: { c: fF.c, angle: fF.angle },
      chest: 1 + 0.05 * br,
    };
    const rest = restingCenter(BOULDER_SHAPE, b.d);
    const c = rest.c;
    const ff = (f: typeof fN, s: number): FootFrame => ({ pose: { c: f.c, angle: f.angle }, ankle: f.ankle, support: { x: f.c.x, y: groundYTop }, mode: 'flat', s, lift: 0, pitch: 0 });
    return {
      T: t,
      sk,
      boulder: { d: b.d, v: 0, a: 0, f: 0, x: c.x, y: c.y, r: PHYS.R, rot: rest.rot, moving: false },
      feet: { N: ff(fN, fN.c.x), F: ff(fF, fF.c.x) },
      hands: { N: { grip: arm(22, 16)[2], on: false, mode: 'free' }, F: { grip: arm(-22, -16)[2], on: false, mode: 'free' } },
      kneeDown: { N: false, F: false },
      stance: { N: true, F: true },
      slideOk: { N: false, F: false },
      fatigue: 0.3,
      effort: 0,
      breath: br,
      phase: 'summit',
    };
  }
}

export { EDGE };
