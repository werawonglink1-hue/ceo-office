// Visual effects. World-space effects take the camera-transformed context; screen-space
// effects draw over the whole frame.

import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Vfx } from '../schema.ts';
import { clamp, noise1, rgba } from '../math.ts';
import type { Skeleton } from './rig.ts';
import { h01 } from './scenes/util.ts';

export const isActive = (v: Vfx, t: number): boolean => t >= v.at && (v.durationSec === undefined || t <= v.at + v.durationSec);

/** 0→1 fade in over `fin` s and 1→0 fade out over the last `fout` s of the effect. */
export function envelope(v: Vfx, t: number, fin = 0.3, fout = 0.3): number {
  const local = t - v.at;
  if (local < 0) return 0;
  const a = fin > 0 ? clamp(local / fin) : 1;
  if (v.durationSec === undefined) return a;
  const b = fout > 0 ? clamp((v.at + v.durationSec - t) / fout) : 1;
  return Math.min(a, b);
}

const pn = (v: Vfx, k: string, d: number): number => (typeof v.params[k] === 'number' ? (v.params[k] as number) : d);
const ps = (v: Vfx, k: string, d: string): string => (typeof v.params[k] === 'string' ? (v.params[k] as string) : d);

export function drawRain(ctx: SKRSContext2D, v: Vfx, t: number, T: number, W: number, H: number) {
  // fadeIn 0 continues the rain of the shot before without a dip at the cut.
  const k = envelope(v, t, pn(v, 'fadeIn', 0.4), pn(v, 'fadeOut', 0.6)) * pn(v, 'intensity', 1);
  if (k <= 0) return;
  const n = Math.round(260 * k);
  const slant = pn(v, 'slant', 0.28);
  const speed = 2600;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(ps(v, 'color', '#A9BCD8'), 0.32);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const len = 40 + h01(i, 3) * 50;
    const y = ((h01(i, 1) * (H + 200) + T * speed * (0.8 + h01(i, 4) * 0.4)) % (H + 200)) - 100;
    const x = ((h01(i, 2) * (W + 400) - y * slant) % (W + 400) + W + 400) % (W + 400) - 200;
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * slant, y + len);
  }
  ctx.stroke();
  ctx.restore();
}

export function drawSkyLightning(ctx: SKRSContext2D, v: Vfx, t: number, frame: number, W: number, H: number) {
  const local = t - v.at;
  if (local < 0 || local > 0.6) return;
  // Two quick flickers, then fade.
  const flick = local < 0.07 ? 1 : local < 0.12 ? 0.25 : local < 0.2 ? 0.9 : Math.max(0, 0.7 - (local - 0.2) * 1.8);
  if (flick <= 0) return;
  const bx = pn(v, 'x', W * (0.25 + h01(Math.round(v.at * 100), 9) * 0.5));
  ctx.save();
  ctx.fillStyle = `rgba(200,215,255,${0.28 * flick})`;
  ctx.fillRect(0, 0, W, H);
  if (local < 0.25) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.shadowColor = '#BFD4FF';
    ctx.shadowBlur = 30;
    ctx.strokeStyle = `rgba(235,240,255,${flick})`;
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let x = bx;
    let y = -10;
    ctx.moveTo(x, y);
    const seed = Math.round(v.at * 1000) + Math.floor(frame / 3);
    for (let i = 0; i < 12; i++) {
      x += (h01(seed, i, 1) - 0.5) * 120;
      y += H * 0.045 + h01(seed, i, 2) * 30;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function drawWhiteFlash(ctx: SKRSContext2D, v: Vfx, t: number, W: number, H: number) {
  const d = v.durationSec ?? 0.25;
  const local = t - v.at;
  if (local < 0 || local > d) return;
  const a = 1 - local / d;
  ctx.fillStyle = `rgba(255,255,255,${a * a})`;
  ctx.fillRect(0, 0, W, H);
}

export function drawHeartbeatPulse(ctx: SKRSContext2D, v: Vfx, t: number, W: number, H: number) {
  const k = envelope(v, t, 0.5, 0.5);
  if (k <= 0) return;
  const bpm = pn(v, 'bpm', 56);
  const ph = ((t - v.at) * bpm) / 60;
  const beat = ph % 1;
  const pulse = Math.exp(-beat * 9) + 0.6 * Math.exp(-Math.max(0, beat - 0.18) * 9) * (beat > 0.18 ? 1 : 0);
  const a = (0.35 + 0.25 * pulse) * k;
  const g = ctx.createRadialGradient(W / 2, H * 0.48, H * 0.18, W / 2, H * 0.48, H * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

export function drawGodRays(ctx: SKRSContext2D, v: Vfx, t: number, W: number, H: number) {
  const k = envelope(v, t, 0.8, 0.4) * pn(v, 'intensity', 1);
  if (k <= 0) return;
  const cx = pn(v, 'x', W * 0.72);
  const cy = pn(v, 'y', H * 0.5);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 9; i++) {
    const a0 = -Math.PI * 0.95 + i * 0.22 + Math.sin(t * 0.3 + i) * 0.02;
    const w = 0.05 + h01(i, 55) * 0.06;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, H);
    g.addColorStop(0, `rgba(255,214,150,${0.22 * k})`);
    g.addColorStop(1, 'rgba(255,214,150,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, H * 1.2, a0, a0 + w);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Embers or sparks rising through the frame (screen space). */
export function drawEmbers(ctx: SKRSContext2D, v: Vfx, t: number, W: number, H: number, color: string) {
  const k = envelope(v, t, 0.5, 0.5) * pn(v, 'intensity', 1);
  if (k <= 0) return;
  const n = Math.round(70 * k);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const life = 2.5 + h01(i, 61) * 2.5;
    const age = ((t + h01(i, 62) * life) % life) / life;
    const x = h01(i, 63) * W + Math.sin(t * 1.3 + i) * 30;
    const y = H * (0.95 - age * 0.9) + h01(i, 64) * 120;
    const r = 2 + h01(i, 65) * 4;
    ctx.fillStyle = rgba(color, (1 - age) * 0.9 * k);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Rocks falling from a point (world space), with gravity. */
export function drawDebris(ctx: SKRSContext2D, v: Vfx, t: number, color: string) {
  const local = t - v.at;
  if (local < 0 || (v.durationSec !== undefined && local > v.durationSec)) return;
  const x0 = pn(v, 'x', 200);
  const y0 = pn(v, 'y', 1600);
  const n = pn(v, 'count', 14);
  const dir = pn(v, 'dir', -1);
  ctx.save();
  for (let i = 0; i < n; i++) {
    const delay = h01(i, 71) * 0.6;
    const tt = local - delay;
    if (tt < 0) continue;
    const vx = dir * (60 + h01(i, 72) * 220);
    const vy = -120 - h01(i, 73) * 260;
    const x = x0 + vx * tt + (h01(i, 74) - 0.5) * 60;
    const y = y0 + vy * tt + 0.5 * 1400 * tt * tt;
    const r = 5 + h01(i, 75) * 16;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tt * (h01(i, 76) - 0.5) * 12);
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.4);
    ctx.lineTo(-r * 0.2, -r);
    ctx.lineTo(r, -r * 0.3);
    ctx.lineTo(r * 0.6, r * 0.8);
    ctx.lineTo(-r * 0.7, r * 0.6);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#141414';
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** Puffs of dust (world space). */
export function drawDust(ctx: SKRSContext2D, v: Vfx, t: number) {
  const local = t - v.at;
  const d = v.durationSec ?? 1.2;
  if (local < 0 || local > d) return;
  const x0 = pn(v, 'x', 400);
  const y0 = pn(v, 'y', 1500);
  const p = local / d;
  ctx.save();
  for (let i = 0; i < 7; i++) {
    const ang = Math.PI + (h01(i, 81) - 0.5) * 1.6;
    const dist = 30 + p * (90 + h01(i, 82) * 120);
    const r = 20 + p * (40 + h01(i, 83) * 40);
    ctx.fillStyle = `rgba(150,140,140,${0.35 * (1 - p)})`;
    ctx.beginPath();
    ctx.arc(x0 + Math.cos(ang) * dist, y0 + Math.sin(ang) * dist * 0.4 - p * 40, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export interface AuraColors {
  core: string;
  mid: string;
  outer: string;
}

/** Flame-like aura behind a character (world space). */
export function drawAuraBack(ctx: SKRSContext2D, sk: Skeleton, v: Vfx, t: number, c: AuraColors) {
  const k = envelope(v, t, pn(v, 'fadeIn', 0.8), 0.6) * pn(v, 'intensity', 1);
  if (k <= 0) return;
  const s = sk.s;
  const cx = (sk.hip.x + sk.shoulder.x) / 2;
  const cy = (sk.hip.y + sk.shoulder.y) / 2;
  const R = 260 * s * (0.75 + 0.25 * k);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.5);
  g.addColorStop(0, rgba(c.core, 0.55 * k));
  g.addColorStop(0.35, rgba(c.mid, 0.35 * k));
  g.addColorStop(1, rgba(c.outer, 0));
  ctx.fillStyle = g;
  ctx.fillRect(cx - R * 1.5, cy - R * 1.5, R * 3, R * 3);
  ctx.filter = `blur(${Math.round(10 * s)}px)`;
  for (let i = 0; i < 14; i++) {
    const a = -Math.PI / 2 + (i - 6.5) * 0.17;
    const flick = 0.65 + 0.35 * noise1(t * 6 + i * 3.1, i);
    const len = R * (0.8 + 0.6 * h01(i, 91)) * flick;
    const bx = cx + Math.cos(a) * R * 0.25;
    const by = cy + 60 * s;
    const tx = cx + Math.cos(a) * len * 0.75 + noise1(t * 3 + i, 4) * 30 * s;
    const ty = cy - len * 1.1;
    const w = 46 * s;
    const fg = ctx.createLinearGradient(bx, by, tx, ty);
    fg.addColorStop(0, rgba(c.mid, 0.7 * k));
    fg.addColorStop(0.6, rgba(c.outer, 0.45 * k));
    fg.addColorStop(1, rgba(c.outer, 0));
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(bx - w, by);
    ctx.quadraticCurveTo((bx + tx) / 2 - w, (by + ty) / 2, tx, ty);
    ctx.quadraticCurveTo((bx + tx) / 2 + w, (by + ty) / 2, bx + w, by);
    ctx.closePath();
    ctx.fill();
  }
  ctx.filter = 'none';
  ctx.restore();
}

/** Glowing cracks of light across the body (world space, drawn over the character). */
export function drawLightCracks(ctx: SKRSContext2D, sk: Skeleton, v: Vfx, t: number, c: AuraColors) {
  const grow = clamp((t - v.at) / pn(v, 'growSec', 1.2));
  const k = envelope(v, t, 0.05, 0.5) * pn(v, 'intensity', 1);
  if (k <= 0) return;
  const s = sk.s;
  const center = { x: (sk.hip.x + sk.shoulder.x) / 2, y: (sk.hip.y + sk.shoulder.y) / 2 };
  const targets = [sk.head, sk.armN[2], sk.armF[2], sk.legN[2], sk.legF[2], sk.armN[1], sk.legN[1]];
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = c.mid;
  ctx.shadowBlur = 22 * s;
  targets.forEach((tg, i) => {
    const steps = 6;
    const shown = Math.max(1, Math.round(steps * grow));
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    for (let j = 1; j <= shown; j++) {
      const p = j / steps;
      const jx = (h01(i, j, 101) - 0.5) * 26 * s;
      const jy = (h01(i, j, 102) - 0.5) * 26 * s;
      ctx.lineTo(center.x + (tg.x - center.x) * p + jx, center.y + (tg.y - center.y) * p + jy);
    }
    ctx.strokeStyle = rgba(c.core, 0.95 * k);
    ctx.lineWidth = 5 * s;
    ctx.stroke();
    ctx.strokeStyle = rgba(c.mid, 0.5 * k);
    ctx.lineWidth = 12 * s;
    ctx.stroke();
  });
  ctx.restore();
}

/** Crackling arcs around the body (world space). */
export function drawLightningArcs(ctx: SKRSContext2D, sk: Skeleton, v: Vfx, t: number, frame: number, c: AuraColors) {
  const k = envelope(v, t, 0.1, 0.3) * pn(v, 'intensity', 1);
  if (k <= 0) return;
  const s = sk.s;
  const cx = (sk.hip.x + sk.shoulder.x) / 2;
  const cy = (sk.hip.y + sk.shoulder.y) / 2 - 40 * s;
  const seed = Math.floor(frame / 2);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = '#FFFFFF';
  ctx.shadowBlur = 16 * s;
  ctx.lineJoin = 'round';
  for (let a = 0; a < 3; a++) {
    if (h01(seed, a, 111) > 0.75) continue;
    const ang = h01(seed, a, 112) * Math.PI * 2;
    const r0 = 120 * s;
    const r1 = 300 * s;
    ctx.beginPath();
    let x = cx + Math.cos(ang) * r0;
    let y = cy + Math.sin(ang) * r0 * 1.3;
    ctx.moveTo(x, y);
    for (let j = 1; j <= 6; j++) {
      const rr = r0 + ((r1 - r0) * j) / 6;
      const aj = ang + (h01(seed, a, j) - 0.5) * 0.5;
      x = cx + Math.cos(aj) * rr;
      y = cy + Math.sin(aj) * rr * 1.3;
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = rgba('#FFFFFF', 0.95 * k);
    ctx.lineWidth = 3.5 * s;
    ctx.stroke();
    ctx.strokeStyle = rgba(c.mid, 0.6 * k);
    ctx.lineWidth = 8 * s;
    ctx.stroke();
  }
  ctx.restore();
}

/** Camera shake offset in screen px from all active shake effects. */
export function shakeOffset(effects: Vfx[], t: number, base: number): { x: number; y: number } {
  let amp = base;
  for (const v of effects) {
    if (v.type !== 'shake') continue;
    const local = t - v.at;
    const d = v.durationSec ?? 0.5;
    if (local < 0 || local > d) continue;
    amp += pn(v, 'amp', 16) * (1 - local / d);
  }
  if (amp <= 0) return { x: 0, y: 0 };
  return { x: noise1(t * 28, 1) * amp, y: noise1(t * 31, 2) * amp };
}
