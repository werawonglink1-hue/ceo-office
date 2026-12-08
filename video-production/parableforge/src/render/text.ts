// On-screen text: speech bubbles, title slam, captions and the watermark.

import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Preset } from '../preset.ts';
import { clamp, ease, lerp, rgba } from '../math.ts';
import { fontFor, isThai } from '../fonts.ts';

/** ICU word segments; Thai has no spaces between words. */
function segments(text: string): string[] {
  const seg = new Intl.Segmenter(isThai(text) ? 'th' : 'en', { granularity: 'word' });
  return [...seg.segment(text)].map((s) => s.segment);
}

function greedy(ctx: SKRSContext2D, units: string[], maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const u of units) {
    const next = cur + u;
    if (cur.trim().length > 0 && ctx.measureText(next.trim()).width > maxWidth) {
      lines.push(cur.trim());
      cur = u.trimStart();
    } else cur = next;
  }
  if (cur.trim().length > 0) lines.push(cur.trim());
  return lines;
}

/**
 * Wrap text to maxWidth. Breaks at spaces first (Thai puts spaces between phrases), splits a
 * phrase into words only when it does not fit, then balances the line lengths.
 */
export function wrapText(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const phrases = text.split(/\s+/).filter(Boolean);
  const unitsFor = (w: number) =>
    phrases.flatMap((p, i) => {
      const sep = i === 0 ? '' : ' ';
      if (ctx.measureText(p).width <= w) return [sep + p];
      const ws = segments(p);
      return [sep + ws[0], ...ws.slice(1)];
    });
  const lines = greedy(ctx, unitsFor(maxWidth), maxWidth);
  if (lines.length <= 1) return lines;
  let lo = maxWidth * 0.35;
  let hi = maxWidth;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) / 2;
    if (greedy(ctx, unitsFor(m), m).length <= lines.length) hi = m;
    else lo = m;
  }
  return greedy(ctx, unitsFor(hi), hi);
}

/** Screen-space box of drawn text, in logical (1080x1920) units. */
export interface TextBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface BubbleArgs {
  text: string;
  anchor: { x: number; y: number }; // top of the speaker's head, in screen units
  local: number; // seconds since the bubble appeared
  remaining: number; // seconds until it disappears
  fps: number;
  W: number;
  H: number;
  preset: Preset;
}

export function drawBubble(ctx: SKRSContext2D, a: BubbleArgs): TextBox | null {
  const { preset, W, H } = a;
  const b = preset.typography.bubble;
  const pc = (k: string, d: string) => preset.palette.common?.[k] ?? d;
  const thai = isThai(a.text);
  const text = b.uppercase && !thai ? a.text.toUpperCase() : a.text;
  const size = Math.round(b.size_px * (thai ? 1.08 : 1));
  ctx.save();
  ctx.font = fontFor(text, size);
  const lines = wrapText(ctx, text, 720);
  const lh = size * (thai ? 1.5 : 1.25);
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const padX = 38;
  const padY = 26;
  const boxW = textW + padX * 2;
  const boxH = lines.length * lh + padY * 2;
  const [sx0, sx1] = preset.canvas.safe_zone.x;
  const [sy0] = preset.canvas.safe_zone.y;
  // The stroke straddles the path, so the visible edge is half a border outside the box.
  const edge = b.border_px / 2;
  const cx = clamp(a.anchor.x, W * sx0 + boxW / 2 + edge, W * sx1 - boxW / 2 - edge);
  const bottom = Math.max(H * sy0 + boxH + edge, a.anchor.y - 64);
  const top = bottom - boxH;
  const pop = b && preset.motion.bubble_pop;
  const popT = clamp(a.local / (pop.frames / a.fps));
  const scale = lerp(pop.from_scale, pop.to_scale, ease(pop.easing, popT));
  const alpha = Math.min(clamp(a.local / (3 / a.fps)), clamp(a.remaining / 0.2));
  if (alpha <= 0) {
    ctx.restore();
    return null;
  }
  const tipX = clamp(a.anchor.x, cx - boxW / 2 + 40, cx + boxW / 2 - 40);
  const tipY = Math.min(a.anchor.y - 18, bottom + 46);
  ctx.globalAlpha = alpha;
  ctx.translate(tipX, tipY);
  ctx.scale(scale, scale);
  ctx.translate(-tipX, -tipY);
  const fill = pc('bubble_fill', '#0B0B0F');
  const border = pc('bubble_border', '#FFFFFF');
  // Box with tail, one path so the border runs around both.
  const r = b.corner_radius;
  const x0 = cx - boxW / 2;
  const x1 = cx + boxW / 2;
  const tw = 22;
  const tailX = clamp(tipX, x0 + r + tw, x1 - r - tw);
  ctx.beginPath();
  ctx.moveTo(x0 + r, top);
  ctx.lineTo(x1 - r, top);
  ctx.quadraticCurveTo(x1, top, x1, top + r);
  ctx.lineTo(x1, bottom - r);
  ctx.quadraticCurveTo(x1, bottom, x1 - r, bottom);
  ctx.lineTo(tailX + tw, bottom);
  ctx.lineTo(tipX, tipY);
  ctx.lineTo(tailX - tw, bottom);
  ctx.lineTo(x0 + r, bottom);
  ctx.quadraticCurveTo(x0, bottom, x0, bottom - r);
  ctx.lineTo(x0, top + r);
  ctx.quadraticCurveTo(x0, top, x0 + r, top);
  ctx.closePath();
  ctx.fillStyle = rgba(fill, 0.96);
  ctx.fill();
  ctx.lineWidth = b.border_px;
  ctx.strokeStyle = border;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.fillStyle = pc('bubble_text', '#FFFFFF');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, cx, top + padY + lh * (i + 0.5) + (thai ? size * 0.06 : 0)));
  ctx.restore();
  return { x0: cx - boxW / 2 - edge, y0: top - edge, x1: cx + boxW / 2 + edge, y1: Math.max(bottom, tipY) + edge };
}

export interface SlamArgs {
  text: string;
  local: number;
  fps: number;
  W: number;
  H: number;
  preset: Preset;
  glow: string;
}

export function drawTitleSlam(ctx: SKRSContext2D, a: SlamArgs): TextBox | null {
  const { preset, W, H } = a;
  const ts = preset.typography.title_slam;
  const m = preset.motion.title_slam;
  if (a.local < 0) return null;
  const thai = isThai(a.text);
  const text = thai ? a.text : a.text.toUpperCase();
  let size = thai ? Math.round(ts.size_px * 0.8) : ts.size_px;
  ctx.save();
  ctx.font = fontFor(text, size);
  const spacing = thai ? 0 : size * ts.letter_spacing;
  (ctx as unknown as { letterSpacing: string }).letterSpacing = `${spacing}px`;
  const [sx0, sx1] = preset.canvas.safe_zone.x;
  const maxW = W * (sx1 - sx0) * 0.94;
  let w = ctx.measureText(text).width;
  if (w > maxW) {
    size = Math.floor((size * maxW) / w);
    ctx.font = fontFor(text, size);
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${thai ? 0 : size * ts.letter_spacing}px`;
    w = ctx.measureText(text).width;
  }
  const p = clamp(a.local / (m.frames / a.fps));
  const scale = lerp(m.overshoot_scale, 1, ease('easeOutCubic', p));
  const alpha = clamp(a.local / (2 / a.fps));
  const x = (W * (sx0 + sx1)) / 2;
  const y = H * 0.38;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = alpha;
  if (ts.glow) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.shadowColor = a.glow;
    ctx.shadowBlur = 48;
    ctx.fillStyle = rgba(a.glow, 0.85);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, 0, 0);
  ctx.restore();
  return { x0: x - (w / 2) * scale, y0: y - size * 0.6 * scale, x1: x + (w / 2) * scale, y1: y + size * 0.6 * scale };
}

export function drawCaption(ctx: SKRSContext2D, text: string, alpha: number, W: number, H: number, preset: Preset): TextBox {
  const [sx0, sx1] = preset.canvas.safe_zone.x;
  const cx = (W * (sx0 + sx1)) / 2;
  const size = 44;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = fontFor(text, size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = wrapText(ctx, text, W * (sx1 - sx0) * 0.94);
  const y0 = H * 0.29;
  let w = 0;
  lines.forEach((l, i) => {
    const y = y0 + i * 62;
    w = Math.max(w, ctx.measureText(l).width);
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineJoin = 'round';
    ctx.strokeText(l, cx, y);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(l, cx, y);
  });
  ctx.restore();
  return { x0: cx - w / 2 - 5, y0: y0 - size * 0.7, x1: cx + w / 2 + 5, y1: y0 + (lines.length - 1) * 62 + size * 0.7 };
}

export function drawWatermark(ctx: SKRSContext2D, text: string, preset: Preset, W: number, H: number) {
  if (!text) return;
  const wm = preset.canvas.watermark;
  ctx.save();
  ctx.globalAlpha = wm.opacity;
  ctx.font = fontFor(text, wm.size_px, 'mono');
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, W * wm.position[0], H * wm.position[1]);
  ctx.restore();
}
