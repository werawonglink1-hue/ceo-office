import type { SKRSContext2D } from '@napi-rs/canvas';
import { clamp, mixHex, rgba, shade } from '../../math.ts';
import { pal } from '../../preset.ts';
import { h01, OUTLINE } from './util.ts';
import { num, type Params, type Scene, type SceneFrame } from './types.ts';

// Slope from the cliff edge (bottom-left) up to a flat summit (top-right).
const EDGE = { x: -700, y: 2300 };
const SUMMIT = { x: 1500, y: 830 };
const ANG = Math.atan2(EDGE.y - SUMMIT.y, SUMMIT.x - EDGE.x);
const L = Math.hypot(SUMMIT.x - EDGE.x, EDGE.y - SUMMIT.y);
const U = { x: Math.cos(ANG), y: -Math.sin(ANG) }; // along the slope, uphill
const NS = { x: -Math.sin(ANG), y: -Math.cos(ANG) }; // slope normal, pointing up

function ground(x: number): number {
  if (x < EDGE.x - 2) return 1e6; // the abyss
  if (x <= SUMMIT.x) return EDGE.y - (x - EDGE.x) * Math.tan(ANG);
  return SUMMIT.y;
}

function surfacePoint(d: number): { x: number; y: number } {
  if (d <= L) return { x: EDGE.x + U.x * d, y: EDGE.y + U.y * d };
  return { x: SUMMIT.x + (d - L), y: SUMMIT.y };
}

/** Centre of a circle of radius r rolled d px along the surface (wraps around the summit corner). */
function rolledCenter(d: number, r: number): { x: number; y: number } {
  if (d <= L) {
    const p = surfacePoint(d);
    return { x: p.x + NS.x * r, y: p.y + NS.y * r };
  }
  const e = d - L;
  const arc = r * ANG;
  if (e <= arc) {
    const th = e / r;
    const nx = Math.cos(th) * NS.x - Math.sin(th) * NS.y;
    const ny = Math.sin(th) * NS.x + Math.cos(th) * NS.y;
    return { x: SUMMIT.x + nx * r, y: SUMMIT.y + ny * r };
  }
  return { x: SUMMIT.x + (e - arc), y: SUMMIT.y - r };
}

function boulderState(p: Params) {
  const r = num(p, 'boulderR', 165);
  const d = num(p, 'boulderS', 0.3) * L;
  // A physics-driven performance may place the rock itself (centre and turn).
  const c = typeof p.boulderX === 'number' && typeof p.boulderY === 'number' ? { x: p.boulderX, y: p.boulderY } : rolledCenter(d, r);
  return { ...c, r, rot: typeof p.boulderRot === 'number' ? p.boulderRot : d / r };
}

function colors(f: SceneFrame) {
  const g = (k: string, d: string) => pal(f.preset, 'storm_mountain', k, d);
  return {
    skyTop: g('sky_top', '#05060A'),
    skyBottom: g('sky_bottom', '#141828'),
    cloud: g('cloud', '#23293A'),
    ridge: g('ridge', '#0C0E15'),
    slope: g('slope', '#3A3637'),
    slopeTop: g('slope_top', '#55504F'),
    cliff: g('cliff', '#211E20'),
    rock: g('rock', '#5A5456'),
    boulder: g('boulder', '#706769'),
    abyss: g('abyss', '#020203'),
    dawnTop: g('dawn_top', '#2B2550'),
    dawnMid: g('dawn_mid', '#C8607A'),
    dawnLow: g('dawn_low', '#FFB36B'),
    sun: g('sun', '#FFE2A0'),
    crack: g('crack_glow', '#9FD8FF'),
  };
}

function drawSky(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  const dawn = clamp(num(f.params, 'dawn', 0));
  const storm = clamp(num(f.params, 'storm', 1));
  const { W, H } = f;
  const par = (f.cam.y - 960) * -0.12;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, mixHex(c.skyTop, c.dawnTop, dawn));
  g.addColorStop(0.55, mixHex(c.skyBottom, c.dawnMid, dawn * 0.9));
  g.addColorStop(1, mixHex(c.skyBottom, c.dawnLow, dawn));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (dawn > 0) {
    const sx = W * 0.72;
    const sy = H * 0.5 + par;
    const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, W * 0.9);
    sg.addColorStop(0, rgba(c.sun, 0.85 * dawn));
    sg.addColorStop(0.18, rgba(c.dawnLow, 0.45 * dawn));
    sg.addColorStop(1, rgba(c.dawnLow, 0));
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, W, H);
  }
  // Distant ridges (parallax).
  for (let layer = 0; layer < 2; layer++) {
    const base = H * (0.52 + layer * 0.06) + par * (0.6 + layer * 0.4);
    const col = mixHex(shade(c.ridge, layer * 0.06), mixHex('#3A2C4A', '#1B1426', layer * 0.5), dawn * 0.8);
    ctx.beginPath();
    ctx.moveTo(-10, H + 10);
    for (let i = 0; i <= 12; i++) {
      const x = (i / 12) * (W + 20) - 10;
      const y = base - 60 - h01(i, layer, 11) * (140 - layer * 40);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W + 10, H + 10);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
  }
  // Storm clouds drifting.
  if (storm > 0.01) {
    for (let i = 0; i < 9; i++) {
      const w = 380 + h01(i, 1) * 420;
      const x = ((h01(i, 2) * (W + w) + f.T * (10 + h01(i, 3) * 14)) % (W + w)) - w / 2;
      const y = 120 + h01(i, 4) * 520 + par * 0.4;
      ctx.beginPath();
      ctx.ellipse(x, y, w / 2, 60 + h01(i, 5) * 60, 0, 0, Math.PI * 2);
      ctx.fillStyle = rgba(mixHex(c.cloud, '#6A4C6E', dawn), 0.32 * storm);
      ctx.fill();
    }
  }
}

export function drawBoulder(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  if (num(f.params, 'boulderVisible', 1) < 0.5) return;
  const b = boulderState(f.params);
  const pts: Array<[number, number]> = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + b.rot;
    const rr = b.r * (0.93 + 0.09 * h01(i, 77));
    pts.push([b.x + Math.cos(a) * rr, b.y + Math.sin(a) * rr]);
  }
  const g = ctx.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.45, b.r * 0.1, b.x, b.y, b.r * 1.1);
  g.addColorStop(0, shade(c.boulder, 0.18));
  g.addColorStop(0.6, c.boulder);
  g.addColorStop(1, shade(c.boulder, -0.45));
  ctx.beginPath();
  // Smooth the outline with quadratic curves through midpoints.
  for (let i = 0; i <= n; i++) {
    const p0 = pts[i % n];
    const p1 = pts[(i + 1) % n];
    const mx = (p0[0] + p1[0]) / 2;
    const my = (p0[1] + p1[1]) / 2;
    if (i === 0) ctx.moveTo(mx, my);
    else ctx.quadraticCurveTo(p0[0], p0[1], mx, my);
  }
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  // Cracks rotate with the boulder.
  const cracks = clamp(num(f.params, 'boulderCracks', num(f.params, 'cracks', 0.35)));
  const glow = clamp(num(f.params, 'boulderCrack', 0));
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.rot);
  const crackPaths: Array<Array<[number, number]>> = [
    [[-0.2, -0.55], [-0.05, -0.25], [-0.18, 0.05], [0.05, 0.3]],
    [[0.45, -0.3], [0.2, -0.12], [0.3, 0.18]],
    [[-0.6, 0.25], [-0.35, 0.3], [-0.3, 0.55]],
    [[0.1, 0.6], [0.2, 0.42], [0.45, 0.4]],
  ];
  const shown = Math.ceil(cracks * crackPaths.length);
  for (let k = 0; k < shown; k++) {
    const path = crackPaths[k];
    ctx.beginPath();
    ctx.moveTo(path[0][0] * b.r, path[0][1] * b.r);
    for (const [x, y] of path.slice(1)) ctx.lineTo(x * b.r, y * b.r);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba('#1A1617', 0.9);
    ctx.lineWidth = 6;
    ctx.stroke();
    if (glow > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = c.crack;
      ctx.shadowBlur = 24;
      ctx.strokeStyle = rgba(c.crack, glow);
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawBack(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  const dawn = clamp(num(f.params, 'dawn', 0));
  // Abyss below the cliff edge.
  const ag = ctx.createLinearGradient(0, EDGE.y - 200, 0, EDGE.y + 900);
  ag.addColorStop(0, rgba(c.abyss, 0));
  ag.addColorStop(1, rgba(c.abyss, 0.96));
  ctx.fillStyle = ag;
  ctx.fillRect(EDGE.x - 2400, EDGE.y - 200, 2440, 4000);
  ctx.fillStyle = c.abyss;
  ctx.fillRect(EDGE.x - 2400, EDGE.y + 900, 2440, 3000);
  // Mountain body.
  const body: Array<[number, number]> = [
    [EDGE.x, EDGE.y],
    [SUMMIT.x, SUMMIT.y],
    [3400, SUMMIT.y],
    [3400, 4600],
    [EDGE.x + 40, 4600],
  ];
  const face: Array<[number, number]> = [];
  for (let i = 0; i < 18; i++) face.push([EDGE.x - 18 + h01(i, 5) * 46 + i * 2, 4600 - (i + 1) * ((4600 - EDGE.y) / 19)]);
  const all = body.concat(face);
  const bg = ctx.createLinearGradient(0, SUMMIT.y, 0, EDGE.y + 900);
  bg.addColorStop(0, mixHex(c.slope, '#5B4650', dawn * 0.6));
  bg.addColorStop(0.5, mixHex(shade(c.slope, -0.25), '#3A2C36', dawn * 0.6));
  bg.addColorStop(1, c.cliff);
  ctx.beginPath();
  ctx.moveTo(all[0][0], all[0][1]);
  for (const [x, y] of all.slice(1)) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  // Pebbles inside the body.
  for (let i = 0; i < 220; i++) {
    const d = h01(i, 21) * (L + 1600);
    const depth = 30 + h01(i, 22) * 520;
    const p = surfacePoint(d);
    const x = p.x - NS.x * depth * (d <= L ? 1 : 0);
    const y = p.y + depth;
    if (x < EDGE.x + 10) continue;
    ctx.beginPath();
    ctx.ellipse(x, y, 4 + h01(i, 23) * 10, 3 + h01(i, 24) * 6, 0, 0, Math.PI * 2);
    ctx.fillStyle = rgba(shade(c.rock, -0.2), 0.55);
    ctx.fill();
  }
  // Surface rim.
  ctx.beginPath();
  ctx.moveTo(EDGE.x, EDGE.y);
  ctx.lineTo(SUMMIT.x, SUMMIT.y);
  ctx.lineTo(3400, SUMMIT.y);
  ctx.lineWidth = 16;
  ctx.strokeStyle = mixHex(c.slopeTop, '#B8868A', dawn * 0.7);
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  // Loose rocks sitting on the surface.
  for (let i = 0; i < 64; i++) {
    const d = 30 + h01(i, 31) * (L + 1500);
    const p = surfacePoint(d);
    const r = 7 + h01(i, 32) * 16;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - r * 0.55, r, r * 0.7, 0, 0, Math.PI * 2);
    ctx.fillStyle = mixHex(c.rock, '#8A6A70', dawn * 0.5);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
  // boulderDeferred: the caller draws the rock later (e.g. over a contact shadow).
  if (num(f.params, 'boulderDeferred', 0) < 0.5) drawBoulder(ctx, f);
}

export const stormMountain: Scene = {
  id: 'storm_mountain',
  ground: (x) => ground(x),
  spots: { slope: { x: EDGE.x + 0.3 * (SUMMIT.x - EDGE.x), facing: 1 } },
  defaultCam: { x: 450, y: 1380, zoom: 1 },
  slope(s) {
    const p = surfacePoint(s * L);
    return { ...p, angle: s * L <= L ? -ANG : 0 };
  },
  propCircle(name, p) {
    if (name !== 'boulder') return undefined;
    const b = boulderState(p);
    return { x: b.x, y: b.y, r: b.r };
  },
  drawSky,
  drawBack,
};

export const STORM_GEOMETRY = { EDGE, SUMMIT, ANG, L };
