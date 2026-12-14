// Frame-by-frame checks of the remaster's animation: the exact skeleton, feet, hands and rock that
// are drawn in every frame, measured against the slope, the rock's drawn outline and the beat.

import { BOULDER_SHAPE, type Performance, type RemasterConfig } from './perform.ts';
import { handGap, measureMotion, type FrameSample, type MotionReport } from './metrics.ts';
import { groundY, NS, SUMMIT, worldToSlope } from './kin.ts';
import type { Pt } from '../render/rig.ts';

const summitGround = { y: (x: number) => (x > SUMMIT.x ? SUMMIT.y : groundY(x)) };

export function motionSamples(perf: Performance): FrameSample[] {
  return perf.frames.map((f) => ({
    T: f.T,
    shotId: f.phase,
    sk: f.sk,
    boulder: f.phase === 'summit' ? null : { x: f.boulder.x, y: f.boulder.y, r: f.boulder.r, radiusAt: (a: number) => BOULDER_SHAPE.radiusAt(a, f.boulder.rot) },
    ground: f.phase === 'summit' ? summitGround : { y: groundY },
    stance: f.stance,
    handsOn: { N: f.hands.N.on, F: f.hands.F.on },
    slideOk: f.slideOk,
    kneeDown: f.kneeDown,
  }));
}

/** Gap between the rock's drawn outline and the ground under it (0 = resting on it). */
export function rockGroundGap(c: Pt, rot: number): number {
  if (c.x <= SUMMIT.x - 40) return worldToSlope(c).n - BOULDER_SHAPE.supportHeight(rot, NS);
  return SUMMIT.y - c.y - BOULDER_SHAPE.supportHeight(rot, { x: 0, y: -1 });
}

export interface RemasterMotionQc {
  /** Every video frame (30 fps). */
  video: { all: MotionReport; byPhase: Record<string, MotionReport> };
  /** Four samples per video frame: shows whether motion between frames is smooth. */
  fine: { all: MotionReport; byPhase: Record<string, MotionReport> };
  rock: { meanGapPx: number; maxAbsGapPx: number; framesOver1px: number; rotationPerDistance: number; maxSpeed: number };
  handsWhilePushing: {
    frames: number;
    bothOn: number;
    oneRegripping: number;
    /** Hand re-grips: one hand lifts and is set down again while the other keeps pushing. */
    regrips: { count: number; meanSec: number; maxLiftPx: number; minGapPx: number };
  };
  steps: { count: number; struggleOnBeat: string; surgeOnGrid: string; detail: Array<{ T: number; phase: string; nearestBeatMs: number }> };
  solver: { warnings: string[] };
}

function round(v: number, d = 2) {
  return +v.toFixed(d);
}

export function remasterMotionQc(cfg: RemasterConfig, perfVideo: Performance, perfFine: Performance): RemasterMotionQc {
  const sv = motionSamples(perfVideo);
  const sf = motionSamples(perfFine);
  const group = (ss: FrameSample[], sub: number) => {
    const by: Record<string, FrameSample[]> = {};
    for (const s of ss) (by[s.shotId] ??= []).push(s);
    return { all: measureMotion(ss, sub), byPhase: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, measureMotion(v, sub)])) };
  };
  const sub = Math.round(perfFine.fps / cfg.fps);
  // The rock on the ground, and turning with the distance it rolls.
  const gaps: number[] = [];
  let maxSpeed = 0;
  for (const f of perfVideo.frames) {
    if (f.phase === 'summit') continue;
    gaps.push(rockGroundGap({ x: f.boulder.x, y: f.boulder.y }, f.boulder.rot));
    maxSpeed = Math.max(maxSpeed, Math.abs(f.boulder.v));
  }
  const fr = perfVideo.frames.filter((f) => f.phase !== 'summit');
  const dd = fr[fr.length - 1].boulder.d - fr[0].boulder.d;
  const dr = fr[fr.length - 1].boulder.rot - fr[0].boulder.rot;
  // Hands while the rock is being pushed (everything before the summit).
  let frames = 0;
  let bothOn = 0;
  let oneRe = 0;
  const lifts: number[] = [];
  for (const f of fr) {
    frames++;
    if (f.hands.N.on && f.hands.F.on) bothOn++;
    else if (f.hands.N.mode === 'regrip' || f.hands.F.mode === 'regrip') oneRe++;
    const b = { x: f.boulder.x, y: f.boulder.y, r: f.boulder.r, radiusAt: (a: number) => BOULDER_SHAPE.radiusAt(a, f.boulder.rot) };
    for (const [k, h] of [['N', f.sk.armN[2]], ['F', f.sk.armF[2]]] as const) {
      if (f.hands[k].mode === 'regrip') lifts.push(handGap(h, f.sk.s, b));
    }
  }
  const regrips = perfVideo.events.filter((e) => e.kind === 'regrip' && e.T < cfg.story.summitCut);
  // Footsteps against the beat grid (and the half-beat grid of the run).
  const beats = cfg.beats;
  const half: number[] = [];
  for (let i = 0; i < beats.length - 1; i++) half.push(beats[i], (beats[i] + beats[i + 1]) / 2);
  const steps = perfVideo.events.filter((e) => e.kind === 'footstep').sort((a, b) => a.T - b.T);
  const detail = steps.map((e) => {
    const phase = perfVideo.frames[Math.min(perfVideo.frames.length - 1, Math.round(e.T * cfg.fps))].phase;
    const grid = phase === 'surge' || phase === 'rise' ? half : beats;
    const d = Math.min(...grid.map((b) => Math.abs(b - e.T)));
    return { T: round(e.T, 3), phase, nearestBeatMs: Math.round(d * 1000) };
  });
  const st = detail.filter((d) => d.phase === 'struggle');
  const su = detail.filter((d) => d.phase === 'surge' || d.phase === 'rise');
  return {
    video: group(sv, 1),
    fine: group(sf, sub),
    rock: {
      meanGapPx: round(gaps.reduce((a, b) => a + b, 0) / gaps.length, 3),
      maxAbsGapPx: round(Math.max(...gaps.map(Math.abs)), 3),
      framesOver1px: gaps.filter((g) => Math.abs(g) > 1).length,
      rotationPerDistance: round(Math.abs(dr / dd) * BOULDER_SHAPE.r, 4),
      maxSpeed: round(maxSpeed, 1),
    },
    handsWhilePushing: {
      frames,
      bothOn,
      oneRegripping: oneRe,
      regrips: {
        count: regrips.length,
        meanSec: regrips.length ? round(oneRe / regrips.length / cfg.fps, 3) : 0,
        maxLiftPx: lifts.length ? round(Math.max(...lifts), 2) : 0,
        minGapPx: lifts.length ? round(Math.min(...lifts), 2) : 0,
      },
    },
    steps: {
      count: steps.length,
      struggleOnBeat: `${st.filter((d) => d.nearestBeatMs <= 60).length}/${st.length} within 60 ms of a beat`,
      surgeOnGrid: `${su.filter((d) => d.nearestBeatMs <= 60).length}/${su.length} within 60 ms of a beat or half-beat`,
      detail,
    },
    solver: { warnings: perfVideo.diag.warnings },
  };
}
