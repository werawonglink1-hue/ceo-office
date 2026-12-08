import type { SKRSContext2D } from '@napi-rs/canvas';
import { rgba, shade } from '../../math.ts';

export const OUTLINE = '#141414';

/** Stateless hash to [0, 1), stable across frames. */
export function h01(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x165667b1, 0x85ebca6b) ^ Math.imul((c | 0) + 0x9e3779b9, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function rect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, fill: string, outline = 0, oc = OUTLINE) {
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline > 0) {
    ctx.lineWidth = outline;
    ctx.strokeStyle = oc;
    ctx.stroke();
  }
}

export function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, outline = 0, oc = OUTLINE) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline > 0) {
    ctx.lineWidth = outline;
    ctx.strokeStyle = oc;
    ctx.stroke();
  }
}

export function poly(ctx: SKRSContext2D, pts: Array<[number, number]>, fill: string, outline = 0, oc = OUTLINE) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline > 0) {
    ctx.lineWidth = outline;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = oc;
    ctx.stroke();
  }
}

export function line(ctx: SKRSContext2D, x1: number, y1: number, x2: number, y2: number, color: string, width: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/** Soft additive pool of light. */
export function lightPool(ctx: SKRSContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(0.45, rgba(color, alpha * 0.45));
  g.addColorStop(1, rgba(color, 0));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

/** Darkness that falls off away from a light, multiplied over the scene. */
export function darkness(ctx: SKRSContext2D, x: number, y: number, r: number, strength: number, W: number, H: number) {
  const g = ctx.createRadialGradient(x, y, r * 0.25, x, y, r);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(-W, -H, W * 4, H * 4);
}

export function chair(ctx: SKRSContext2D, x: number, seatY: number, facing: 1 | -1, color: string, o = 4) {
  // Side view: back rest on the side opposite the facing direction.
  const back = x - facing * 58;
  const front = x + facing * 70;
  const legW = 12;
  const dark = shade(color, -0.25);
  rect(ctx, Math.min(back, front) + 6, seatY + 14, 10, 130, dark, o);
  rect(ctx, Math.max(back, front) - 16, seatY + 14, 10, 130, dark, o);
  rect(ctx, back - legW / 2, seatY - 190, legW, 334, color, o);
  rect(ctx, back - legW / 2 - 2, seatY - 150, legW + 4, 18, shade(color, 0.08), o);
  rect(ctx, back - legW / 2 - 2, seatY - 95, legW + 4, 18, shade(color, 0.08), o);
  rect(ctx, Math.min(back, front), seatY, Math.abs(front - back), 16, shade(color, 0.1), o);
}

export function table(ctx: SKRSContext2D, x1: number, x2: number, topY: number, groundY: number, color: string, o = 4) {
  const dark = shade(color, -0.25);
  rect(ctx, x1 + 14, topY + 18, 16, groundY - topY - 18, dark, o);
  rect(ctx, x2 - 30, topY + 18, 16, groundY - topY - 18, dark, o);
  rect(ctx, x1 + 30, topY + 18, x2 - x1 - 60, 22, shade(color, -0.12), o);
  rect(ctx, x1, topY, x2 - x1, 22, color, o);
}

export function linearV(ctx: SKRSContext2D, y0: number, y1: number, stops: Array<[number, string]>) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}
