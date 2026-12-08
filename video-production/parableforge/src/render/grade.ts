// Color grades, vignette, top band and film grain, applied to the finished world image.

import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { rgba } from '../math.ts';

interface Grade {
  filter: string;
  tint?: { color: string; alpha: number; mode: GlobalCompositeOperation };
  vignette: number;
  grain: number;
}

type GlobalCompositeOperation = 'soft-light' | 'multiply' | 'screen' | 'overlay' | 'color';

const GRADES: Record<string, Grade> = {
  neutral: { filter: 'none', vignette: 0.45, grain: 0 },
  warm_night: { filter: 'saturate(1.05) contrast(1.04)', tint: { color: '#FFB060', alpha: 0.1, mode: 'soft-light' }, vignette: 0.55, grain: 0 },
  warm_room: { filter: 'saturate(1.08) brightness(1.02)', tint: { color: '#FFB868', alpha: 0.12, mode: 'soft-light' }, vignette: 0.5, grain: 0 },
  cool_night: { filter: 'saturate(0.85) brightness(0.95)', tint: { color: '#3A4E7A', alpha: 0.18, mode: 'soft-light' }, vignette: 0.6, grain: 0 },
  flashback_desat: { filter: 'grayscale(0.82) contrast(1.1) brightness(0.94)', tint: { color: '#8FA3C2', alpha: 0.3, mode: 'multiply' }, vignette: 0.68, grain: 0.09 },
  storm_night: { filter: 'saturate(0.9) contrast(1.08)', tint: { color: '#2A3A60', alpha: 0.22, mode: 'soft-light' }, vignette: 0.6, grain: 0 },
  hell_slope: { filter: 'saturate(1.1) contrast(1.1)', tint: { color: '#B3261E', alpha: 0.15, mode: 'soft-light' }, vignette: 0.6, grain: 0 },
  aura_peak: { filter: 'saturate(1.2) contrast(1.06)', vignette: 0.5, grain: 0 },
  dawn: { filter: 'saturate(1.12) brightness(1.04)', tint: { color: '#FFB070', alpha: 0.18, mode: 'soft-light' }, vignette: 0.42, grain: 0 },
};

export const gradeNames = Object.keys(GRADES);

let grainTiles: Canvas[] | null = null;
function grain(): Canvas[] {
  if (grainTiles) return grainTiles;
  grainTiles = [];
  for (let k = 0; k < 4; k++) {
    const c = createCanvas(256, 256);
    const g = c.getContext('2d');
    const img = g.createImageData(256, 256);
    let s = 1234 + k * 999;
    for (let i = 0; i < img.data.length; i += 4) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const v = (s >> 16) & 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grainTiles.push(c);
  }
  return grainTiles;
}

/** Draw `src` onto `ctx` with the grade applied. W and H are logical (1080x1920) units. */
export function applyGrade(ctx: SKRSContext2D, src: Canvas, gradeName: string, W: number, H: number, frame: number, topBand: number, extraVignette = 0) {
  const g = GRADES[gradeName] ?? GRADES.neutral;
  ctx.save();
  ctx.filter = g.filter;
  ctx.drawImage(src, 0, 0, W, H);
  ctx.filter = 'none';
  if (g.tint) {
    ctx.globalCompositeOperation = g.tint.mode;
    ctx.fillStyle = rgba(g.tint.color, g.tint.alpha);
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (g.grain > 0) {
    const tile = grain()[frame % 4];
    ctx.globalAlpha = g.grain;
    ctx.globalCompositeOperation = 'overlay';
    const pat = ctx.createPattern(tile, 'repeat');
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  const v = Math.min(0.95, g.vignette + extraVignette);
  const vg = ctx.createRadialGradient(W / 2, H * 0.5, H * 0.28, W / 2, H * 0.5, H * 0.78);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, `rgba(0,0,0,${v})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  if (topBand > 0) {
    const tb = ctx.createLinearGradient(0, 0, 0, H * (topBand + 0.06));
    tb.addColorStop(0, 'rgba(0,0,0,0.92)');
    tb.addColorStop(0.55, 'rgba(0,0,0,0.6)');
    tb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = tb;
    ctx.fillRect(0, 0, W, H * (topBand + 0.06));
  }
  ctx.restore();
}
