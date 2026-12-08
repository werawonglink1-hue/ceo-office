import type { SKRSContext2D } from '@napi-rs/canvas';
import { deg, rgba, shade } from '../../math.ts';
import { pal } from '../../preset.ts';
import { darkness, h01, lightPool, line, OUTLINE, rect, roundRect } from './util.ts';
import { num, type Scene, type SceneFrame } from './types.ts';

const GROUND = 1380;
const SEAT = GROUND - 146;
const WIN = { top: 560, bottom: 980 };
const SPAN = 2400;

function colors(f: SceneFrame) {
  const g = (k: string, d: string) => pal(f.preset, 'night_bus', k, d);
  return {
    wall: g('wall', '#3E4448'),
    ceiling: g('ceiling', '#1C2023'),
    floor: g('floor', '#24272A'),
    seat: g('seat', '#2F4A55'),
    frame: g('frame', '#8D949C'),
    night: g('night', '#0D1222'),
    city: g('city', '#1A2036'),
    lamp: g('street_lamp', '#FFC872'),
    interior: g('interior_light', '#CFE3D8'),
  };
}

/** World x of passing streetlight i at time T (they move backward as the bus drives forward). */
function lampX(i: number, T: number, speed: number): number {
  const x = (i * 800 + 300 - T * 620 * speed) % SPAN;
  return (x < 0 ? x + SPAN : x) - 600;
}

function seat(ctx: SKRSContext2D, x: number, c: ReturnType<typeof colors>) {
  // Seat faces right; backrest on the left.
  roundRect(ctx, x - 96, SEAT - 300, 46, 330, 16, c.seat, 4);
  roundRect(ctx, x - 92, SEAT - 4, 180, 34, 12, shade(c.seat, 0.08), 4);
  rect(ctx, x - 10, SEAT + 30, 22, GROUND - SEAT - 30, c.frame, 4);
  rect(ctx, x - 60, GROUND - 12, 130, 12, c.frame, 3);
  line(ctx, x - 70, SEAT - 300, x - 70, SEAT - 336, c.frame, 10);
}

function drawBack(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  const speed = num(f.params, 'speed', 1);
  const sway = num(f.params, 'sway', 0.5);
  rect(ctx, -500, -400, 2100, GROUND + 400, c.wall);
  rect(ctx, -500, -400, 2100, 820, c.ceiling);
  // Windows: night city sliding past, streetlights, rain on the glass.
  ctx.save();
  ctx.beginPath();
  ctx.rect(-500, WIN.top, 2100, WIN.bottom - WIN.top);
  ctx.clip();
  rect(ctx, -500, WIN.top, 2100, WIN.bottom - WIN.top, c.night);
  for (let i = 0; i < 14; i++) {
    const w = 90 + h01(i, 1) * 140;
    const h = 120 + h01(i, 2) * 260;
    let x = (i * 190 - f.T * 160 * speed) % SPAN;
    if (x < 0) x += SPAN;
    x -= 600;
    rect(ctx, x, WIN.bottom - h, w, h, c.city);
    for (let j = 0; j < 6; j++) {
      if (h01(i, j, 4) > 0.55) rect(ctx, x + 14 + (j % 2) * 40, WIN.bottom - h + 20 + Math.floor(j / 2) * 46, 16, 20, rgba(c.lamp, 0.55));
    }
  }
  for (let i = 0; i < 3; i++) {
    const x = lampX(i, f.T, speed);
    line(ctx, x, WIN.top + 70, x, WIN.bottom, '#0A0A0A', 8);
    lightPool(ctx, x, WIN.top + 70, 160, c.lamp, 0.9);
    ctx.beginPath();
    ctx.arc(x, WIN.top + 70, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF4D8';
    ctx.fill();
  }
  ctx.strokeStyle = rgba('#B9C8E0', 0.35);
  ctx.lineWidth = 2;
  for (let i = 0; i < 70; i++) {
    const x = -400 + h01(i, 9) * 1900;
    const y = WIN.top + ((h01(i, 8) * (WIN.bottom - WIN.top) + f.T * 90 * (0.5 + h01(i, 7))) % (WIN.bottom - WIN.top));
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 18, y + 8);
    ctx.stroke();
  }
  ctx.restore();
  // Window frames and pillars.
  rect(ctx, -500, WIN.top - 20, 2100, 20, c.frame, 4);
  rect(ctx, -500, WIN.bottom, 2100, 24, c.frame, 4);
  for (let i = 0; i < 6; i++) rect(ctx, -260 + i * 420, WIN.top - 20, 34, WIN.bottom - WIN.top + 44, shade(c.wall, -0.2), 4);
  // Lower wall panel and floor.
  rect(ctx, -500, WIN.bottom + 24, 2100, GROUND - WIN.bottom - 24, shade(c.wall, -0.12));
  rect(ctx, -500, GROUND, 2100, 900, c.floor);
  for (let i = 0; i < 30; i++) line(ctx, -500 + i * 70, GROUND + 10, -540 + i * 70, GROUND + 400, rgba('#000000', 0.25), 4);
  // Handrail and swaying straps.
  line(ctx, -500, 470, 1600, 470, c.frame, 12);
  for (let i = 0; i < 12; i++) {
    const x = -300 + i * 150;
    const a = deg(sway * 7 * Math.sin((2 * Math.PI * f.T) / 2.6 + i * 0.2));
    const ex = x + Math.sin(a) * 120;
    const ey = 470 + Math.cos(a) * 120;
    line(ctx, x, 470, ex, ey, '#1A1A1A', 6);
    ctx.beginPath();
    ctx.ellipse(ex + Math.sin(a) * 18, ey + Math.cos(a) * 18, 16, 20, -a, 0, Math.PI * 2);
    ctx.lineWidth = 7;
    ctx.strokeStyle = shade(c.frame, -0.1);
    ctx.stroke();
  }
  // Ceiling light strip, a little dim.
  roundRect(ctx, -400, 420, 1900, 18, 9, c.interior, 3);
  for (const x of [-300, 120, 540, 960, 1380]) seat(ctx, x, c);
}

function drawFront(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  const speed = num(f.params, 'speed', 1);
  darkness(ctx, 540, 900, 1250, 0.5, 1080, 1920);
  lightPool(ctx, 540, 430, 700, c.interior, 0.1);
  // Each streetlight sweeps a warm band across the cabin as it passes.
  for (let i = 0; i < 3; i++) {
    const x = lampX(i, f.T, speed);
    lightPool(ctx, x + 120, 1050, 420, c.lamp, 0.2);
  }
  void OUTLINE;
}

export const nightBus: Scene = {
  id: 'night_bus',
  ground: () => GROUND,
  spots: { seat: { x: 540, facing: 1 } },
  defaultCam: { x: 540, y: 1040, zoom: 1 },
  drawBack,
  drawFront,
};
