// Atmosphere and contact for the remaster, drawn through the renderer's hooks in the original's
// dark minimalist style: three depths of rain (far behind the hero, the original layer, near
// streaks in front), rain hitting the slope, mist rising from the abyss, soft contact shadows
// under the feet, the kneeling knee and the rock, and the feet's interaction with the wet ground
// (splashes on each step, dust while skidding, grit on the slip and on the knee).

import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Episode, Vfx } from '../schema.ts';
import type { Pt } from '../render/rig.ts';
import type { SceneFrame } from '../render/scenes/types.ts';
import { drawBoulder } from '../render/scenes/storm_mountain.ts';
import { h01 } from '../render/scenes/util.ts';
import { envelope, isActive } from '../render/vfx.ts';
import { ANG, EDGE, NS, U, slopeToWorld, worldToSlope } from './kin.ts';
import { BOULDER_SHAPE, type PerfEvent, type PerfFrame } from './perform.ts';

const W = 1080;
const H = 1920;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export interface LookInput {
  ep: Episode;
  /** Performance frames at the video rate. */
  frames: PerfFrame[];
  events: PerfEvent[];
  fps: number;
  scale: number;
}

const num = (v: Vfx, k: string, d: number): number => (typeof v.params[k] === 'number' ? (v.params[k] as number) : d);

export class RemasterLook {
  private steps: PerfEvent[];
  private slips: PerfEvent[];
  private knees: PerfEvent[];
  constructor(private readonly I: LookInput) {
    this.steps = I.events.filter((e) => e.kind === 'footstep');
    this.slips = I.events.filter((e) => e.kind === 'slip');
    this.knees = I.events.filter((e) => e.kind === 'knee_down');
  }

  /** Rain strength (0..1) at episode time T, from the shot's rain effect. */
  rainAt(T: number): number {
    const shot = [...this.I.ep.shots].reverse().find((s) => s.startSec <= T + 1e-9);
    if (!shot) return 0;
    const t = T - shot.startSec;
    let k = 0;
    for (const v of shot.vfx) if (v.type === 'rain' && isActive(v, t)) k = Math.max(k, envelope(v, t, num(v, 'fadeIn', 0.4), num(v, 'fadeOut', 0.6)) * num(v, 'intensity', 1));
    return k;
  }

  private slant(T: number): number {
    const shot = [...this.I.ep.shots].reverse().find((s) => s.startSec <= T + 1e-9);
    const v = shot?.vfx.find((x: Vfx) => x.type === 'rain');
    return v && typeof v.params.slant === 'number' ? v.params.slant : 0.3;
  }

  // -------------------------------------------------------------------------------------------
  // Layers
  // -------------------------------------------------------------------------------------------

  /** World layer under the characters. Draws the rock itself (the scene defers it to us). */
  underCharacters(ctx: SKRSContext2D, f: SceneFrame, frame: number) {
    const pf = this.I.frames[Math.min(frame, this.I.frames.length - 1)];
    const rain = this.rainAt(f.T);
    this.abyssMist(ctx, f);
    if (rain > 0) this.rainLayer(ctx, f, rain, 'far');
    this.rockShadow(ctx, pf);
    drawBoulder(ctx, f);
    this.feetShadows(ctx, pf);
    if (rain > 0) this.groundSplashes(ctx, f, rain);
    this.stepEffects(ctx, f, rain);
  }

  /** Screen layer before the grade: near rain streaks. */
  screen(ctx: SKRSContext2D, f: SceneFrame) {
    const rain = this.rainAt(f.T);
    if (rain > 0) this.rainLayer(ctx, f, rain, 'near');
  }

  // -------------------------------------------------------------------------------------------

  private screenSpace(ctx: SKRSContext2D, fn: () => void) {
    ctx.save();
    ctx.setTransform(this.I.scale, 0, 0, this.I.scale, 0, 0);
    fn();
    ctx.restore();
  }

  private rainLayer(ctx: SKRSContext2D, f: SceneFrame, k: number, depth: 'far' | 'near') {
    const far = depth === 'far';
    const n = Math.round((far ? 360 : 34) * k);
    const speed = far ? 1700 : 3800;
    const slant = this.slant(f.T);
    // Parallax: near drops move with the world when the camera travels, far ones barely.
    const par = far ? 0.12 : 0.9;
    const ox = -f.cam.x * f.cam.zoom * par;
    const oy = -f.cam.y * f.cam.zoom * par;
    const draw = () => {
      ctx.lineCap = 'round';
      ctx.strokeStyle = far ? 'rgba(150,168,200,0.16)' : 'rgba(190,205,230,0.2)';
      ctx.lineWidth = far ? 1.3 : 4.2;
      ctx.beginPath();
      const span = H + 400;
      for (let i = 0; i < n; i++) {
        const seed = far ? 300 + i : 900 + i;
        const len = far ? 22 + h01(seed, 3) * 30 : 150 + h01(seed, 3) * 90;
        const y = ((((h01(seed, 1) * span + f.T * speed * (0.85 + h01(seed, 4) * 0.3) + oy) % span) + span) % span) - 200;
        const x = ((((h01(seed, 2) * (W + 600) - y * slant + ox) % (W + 600)) + W + 600) % (W + 600)) - 300;
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * slant, y + len);
      }
      ctx.stroke();
    };
    if (far) this.screenSpace(ctx, draw);
    else draw();
  }

  /** Tiny crowns where drops hit the slope, near the action. */
  private groundSplashes(ctx: SKRSContext2D, f: SceneFrame, k: number) {
    const view = worldToSlope({ x: f.cam.x, y: f.cam.y });
    const range = 1300 / f.cam.zoom;
    const life = 0.16;
    const slots = Math.round(70 * k);
    ctx.save();
    ctx.strokeStyle = 'rgba(185,200,225,0.42)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < slots; i++) {
      const period = 0.5 + h01(i, 61) * 0.6;
      const phase = h01(i, 62) * period;
      const cyc = Math.floor((f.T + phase) / period);
      const age = (f.T + phase) % period;
      if (age > life) continue;
      const s = view.s + (h01(i, 63, cyc) - 0.5) * range;
      if (s < 4) continue;
      const p = slopeToWorld(s, 0);
      const u = age / life;
      const r = 3 + 9 * u;
      ctx.globalAlpha = 1 - u;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y - 1, r, r * 0.32, -ANG, Math.PI, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Mist breathing up out of the abyss beyond the cliff edge (depth behind the hero). */
  private abyssMist(ctx: SKRSContext2D, f: SceneFrame) {
    const left = f.cam.x - (W / 2) / f.cam.zoom;
    if (left > EDGE.x) return;
    ctx.save();
    for (let i = 0; i < 9; i++) {
      const drift = (f.T * (14 + h01(i, 71) * 10) + h01(i, 72) * 600) % 600;
      const x = EDGE.x - 120 - h01(i, 73) * 900;
      const y = EDGE.y + 520 - drift;
      const rx = 260 + h01(i, 74) * 260;
      const ry = 70 + h01(i, 75) * 60;
      const a = 0.07 * Math.sin(Math.PI * (drift / 600));
      const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
      g.addColorStop(0, `rgba(120,130,155,${a})`);
      g.addColorStop(1, 'rgba(120,130,155,0)');
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.translate(-x, -y);
      ctx.beginPath();
      ctx.arc(x, y, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private softShadow(ctx: SKRSContext2D, c: Pt, rx: number, ry: number, angle: number, alpha: number) {
    if (alpha <= 0.002) return;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(angle);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, `rgba(0,0,0,${alpha})`);
    g.addColorStop(0.55, `rgba(0,0,0,${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private groundAngle(x: number): number {
    return x <= 1500 ? -ANG : 0;
  }

  private rockShadow(ctx: SKRSContext2D, pf: PerfFrame) {
    const b = pf.boulder;
    const onSlope = b.x <= 1500 - 40;
    const n = onSlope ? NS : { x: 0, y: -1 };
    const h = BOULDER_SHAPE.supportHeight(b.rot, n);
    const contact = { x: b.x - n.x * h, y: b.y - n.y * h };
    const ang = onSlope ? -ANG : 0;
    // Wide ambient occlusion on the ground, then a tight contact core.
    this.softShadow(ctx, { x: contact.x - n.x * 4, y: contact.y - n.y * 4 }, b.r * 1.05, 26, ang, 0.32);
    this.softShadow(ctx, { x: contact.x - n.x * 2, y: contact.y - n.y * 2 }, b.r * 0.42, 9, ang, 0.55);
  }

  private feetShadows(ctx: SKRSContext2D, pf: PerfFrame) {
    for (const id of ['N', 'F'] as const) {
      const ft = pf.feet[id];
      const lift = Math.max(0, ft.lift);
      const k = clamp01(1 - lift / 38);
      const sup = ft.support;
      // Shadow sits on the ground under the support point, even when the foot is in the air.
      const onSlope = sup.x <= 1500;
      const ground = onSlope ? slopeToWorld(worldToSlope(sup).s, 0) : { x: sup.x, y: 830 };
      const ang = this.groundAngle(ground.x);
      // A little longer than the 42 px sole so it reads either side of the foot.
      const rx = (22 + 14 * k) * (pf.sk.s / 0.8);
      const c = onSlope ? { x: ground.x - NS.x * 2, y: ground.y - NS.y * 2 } : { x: ground.x, y: ground.y + 2 };
      this.softShadow(ctx, c, rx, 7, ang, 0.5 * k);
      if (pf.kneeDown[id]) {
        const knee = (id === 'N' ? pf.sk.legN : pf.sk.legF)[1];
        const g = slopeToWorld(worldToSlope(knee).s, 0);
        this.softShadow(ctx, g, 20, 6, -ANG, 0.45);
      }
    }
  }

  /** Splashes on each footstep, dust while a foot skids, grit on the slip and the knee. */
  private stepEffects(ctx: SKRSContext2D, f: SceneFrame, rain: number) {
    const T = f.T;
    const g = 1800; // px/s² for droplets and grit
    ctx.save();
    // Footsteps
    for (let i = 0; i < this.steps.length; i++) {
      const e = this.steps[i];
      const age = T - e.T;
      if (age < 0 || age > 0.55 || !e.pos) continue;
      const k = e.strength ?? 0.7;
      const p = e.pos;
      if (rain > 0.05) {
        // droplets thrown up and out of the wet ground
        ctx.fillStyle = `rgba(190,205,228,${0.75 * (1 - age / 0.55) * rain})`;
        for (let j = 0; j < 7; j++) {
          const up = 140 + 200 * h01(i, j, 1) * k;
          const side = (h01(i, j, 2) - 0.5) * 320 * k;
          const x = p.x + U.x * side * age + NS.x * up * age;
          const y = p.y + U.y * side * age + NS.y * up * age + 0.5 * g * age * age;
          if (age > 0.05 && worldToSlope({ x, y }).n < 0) continue;
          ctx.beginPath();
          ctx.arc(x, y, 1.6 + 1.6 * h01(i, j, 3), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // soft scuff of spray/dust hugging the ground
      const u = age / 0.55;
      for (let j = 0; j < 3; j++) {
        const s = (h01(i, j, 4) - 0.5) * 30 + (j - 1) * 14 * u;
        const c = { x: p.x + U.x * s + NS.x * (5 + 10 * u), y: p.y + U.y * s + NS.y * (5 + 10 * u) };
        const r = (7 + 22 * u) * (0.7 + 0.5 * k);
        const gr = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
        const a = 0.16 * k * (1 - u);
        gr.addColorStop(0, rain > 0.05 ? `rgba(170,180,200,${a})` : `rgba(150,140,140,${a})`);
        gr.addColorStop(1, 'rgba(150,150,160,0)');
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Skids: a trail of grit and spray from the sliding sole.
    const fps = this.I.fps;
    const k0 = Math.round(T * fps);
    for (let j = 0; j <= 14; j++) {
      const k = k0 - j;
      if (k < 0) break;
      const pf = this.I.frames[k];
      const age = j / fps;
      for (const id of ['N', 'F'] as const) {
        if (pf.feet[id].mode !== 'skid') continue;
        const p = pf.feet[id].support;
        const u = age / (15 / fps);
        const r = 6 + 20 * u;
        const c = { x: p.x + NS.x * (4 + 14 * u), y: p.y + NS.y * (4 + 14 * u) };
        const gr = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
        const a = 0.2 * (1 - u);
        gr.addColorStop(0, `rgba(160,150,150,${a})`);
        gr.addColorStop(1, 'rgba(160,150,150,0)');
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.fill();
        // a couple of pebbles kicked back down the slope
        if (j % 4 === 0) {
          const q = { x: p.x - U.x * (40 * age) + NS.x * (60 * age), y: p.y - U.y * (40 * age) + NS.y * (60 * age) + 0.5 * g * age * age };
          if (worldToSlope(q).n > -2) {
            ctx.fillStyle = `rgba(90,84,86,${1 - u})`;
            ctx.beginPath();
            ctx.ellipse(q.x, q.y, 3.2, 2.4, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
    // Slip and knee: a burst of grit.
    for (const e of [...this.slips, ...this.knees]) {
      const age = T - e.T;
      if (age < 0 || age > 0.9 || !e.pos) continue;
      const base = e.kind === 'knee_down' ? slopeToWorld(worldToSlope(e.pos).s, 0) : e.pos;
      for (let j = 0; j < 8; j++) {
        const vx = (h01(j, e.T * 100, 5) - 0.7) * 260;
        const vy = -(120 + 220 * h01(j, e.T * 100, 6));
        const x = base.x + vx * age;
        const y = base.y + vy * age + 0.5 * g * age * age;
        if (worldToSlope({ x, y }).n < -1) continue;
        ctx.fillStyle = `rgba(95,88,90,${1 - age / 0.9})`;
        ctx.beginPath();
        ctx.ellipse(x, y, 2.6 + 2 * h01(j, 7), 2 + 1.5 * h01(j, 8), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}
