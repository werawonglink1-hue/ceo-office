// Camera for the remaster: follows the hero and the rock with a critically damped spring (no
// jitter, no lag spikes), keeps the original shot sizes (wide → close kneel → wide summit), cuts
// where the original cut, and adds small push-ins on the story's key beats.

import type { Cam } from '../render/scenes/types.ts';
import type { Pt } from '../render/rig.ts';
import { Curve } from './curve.ts';
import type { Performance, PerfFrame, RemasterConfig } from './perform.ts';

export interface CamFrame extends Cam {
  /** Screen-space box (1080×1920) holding the hero and the rock, for text placement. */
  subject: { x0: number; y0: number; x1: number; y1: number };
}

const W = 1080;
const H = 1920;

/** World-space box around the hero and (while it is in play) the rock. */
function subjectBox(f: PerfFrame, withRock: boolean): { x0: number; y0: number; x1: number; y1: number } {
  const pts: Pt[] = [f.sk.head, f.sk.hip, f.sk.shoulder, ...f.sk.armN, ...f.sk.armF, ...f.sk.legN, ...f.sk.legF, f.sk.footN.c, f.sk.footF.c];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const pad = 30;
  x0 -= pad;
  x1 += pad;
  y0 -= f.sk.headR + pad;
  y1 += pad;
  if (withRock) {
    const r = f.boulder.r;
    x0 = Math.min(x0, f.boulder.x - r);
    x1 = Math.max(x1, f.boulder.x + r);
    y0 = Math.min(y0, f.boulder.y - r);
    y1 = Math.max(y1, f.boulder.y + r);
  }
  return { x0, y0, x1, y1 };
}

export function planCamera(perf: Performance, cfg: RemasterConfig): CamFrame[] {
  const S = cfg.story;
  const fps = cfg.fps;
  const n = Math.round(cfg.durationSec * fps);
  const step = perf.fps / fps;
  const cutKneel = S.shots[3].start; // wide → close, as in the original
  const cutSummit = S.summitCut;
  const im = S.edgeImpact;
  const fl = S.flash;
  // Shot size. Keys either side of a cut are a frame apart.
  const zoom = new Curve([
    [0, 1.0],
    [S.shots[1].start, 1.04],
    [S.slip - 0.3, 1.085],
    [S.slip + 0.15, 1.13],
    [S.slip + 1.1, 1.1],
    [S.fallStart - 0.4, 1.14],
    [S.fallStart + 0.5, 1.12],
    [S.fallStart + 2.0, 1.0],
    [im - 0.4, 0.98],
    [im + 0.12, 1.05],
    [im + 0.9, 1.03],
    [cutKneel - 0.01, 1.03],
    [cutKneel, 1.5],
    [S.ignite, 1.66],
    [fl - 0.25, 1.86],
    [fl + 0.05, 1.84],
    [fl + 0.7, 1.32],
    [fl + 1.8, 1.06],
    [cutSummit - 0.01, 1.0],
    [cutSummit, 1.0],
    [cfg.durationSec, 1.05],
  ]);
  // Where the subject sits on screen (px below centre): leaves the sky clear for the words.
  const drop = new Curve([
    [0, 110],
    [S.fallStart, 110],
    [S.fallStart + 1.5, 70],
    [cutKneel - 0.01, 70],
    [cutKneel, 150],
    [fl, 150],
    [fl + 1.2, 90],
    [cutSummit - 0.01, 90],
    [cutSummit, 0],
  ]);
  const out: CamFrame[] = [];
  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;
  const dt = 1 / fps;
  for (let k = 0; k < n; k++) {
    const T = k / fps;
    const f = perf.frames[Math.min(perf.frames.length - 1, Math.round(k * step))];
    const z = zoom.at(T);
    let tx: number;
    let ty: number;
    let omega = 2 * Math.PI * 0.9;
    let reset = k === 0 || Math.abs(T - cutKneel) < dt / 2 || Math.abs(T - cutSummit) < dt / 2;
    if (T >= cutSummit) {
      // Summit: the original framing (hero centre, rock right of him, dawn sky above).
      tx = 1720;
      ty = 360 + 20 * Math.min(1, (T - cutSummit) / (cfg.durationSec - cutSummit));
      reset = reset || T < cutSummit + dt;
      omega = 2 * Math.PI * 2;
    } else {
      const b = subjectBox(f, true);
      const cx = (b.x0 + b.x1) / 2;
      const cy = (b.y0 + b.y1) / 2;
      // While he rides the rock up or down, lead slightly in the direction of travel.
      const lead = Math.max(-1, Math.min(1, f.boulder.v / 500)) * 60;
      tx = cx + lead;
      ty = cy - drop.at(T) / z;
      if (T >= S.fallStart && T < cutKneel) omega = 2 * Math.PI * 1.3;
      if (T >= fl) omega = 2 * Math.PI * 1.4;
    }
    if (reset) {
      x = tx;
      y = ty;
      vx = 0;
      vy = 0;
    } else {
      // Critically damped spring, integrated in small steps.
      const sub = 4;
      const h = dt / sub;
      for (let i = 0; i < sub; i++) {
        const ax = omega * omega * (tx - x) - 2 * omega * vx;
        const ay = omega * omega * (ty - y) - 2 * omega * vy;
        vx += ax * h;
        vy += ay * h;
        x += vx * h;
        y += vy * h;
      }
    }
    const cam = { x, y, zoom: z };
    const b = subjectBox(f, T < cutSummit || true);
    const sx = (p: number) => (p - cam.x) * z + W / 2;
    const sy = (p: number) => (p - cam.y) * z + H / 2;
    out.push({ ...cam, subject: { x0: sx(b.x0), y0: sy(b.y0), x1: sx(b.x1), y1: sy(b.y1) } });
  }
  return out;
}
