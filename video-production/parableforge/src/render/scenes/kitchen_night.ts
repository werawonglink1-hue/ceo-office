import type { SKRSContext2D } from '@napi-rs/canvas';
import { rgba, shade } from '../../math.ts';
import { pal } from '../../preset.ts';
import { chair, darkness, h01, lightPool, line, OUTLINE, rect, roundRect, table } from './util.ts';
import { num, type Scene, type SceneFrame } from './types.ts';

const GROUND = 1380;
const SEAT = GROUND - 146;
const TABLE = { x1: 352, x2: 660, top: 1128 };
const COUNTER = { x1: 720, x2: 1260, top: 1080 };
const BULB = { x: 470, y: 560 };

function colors(f: SceneFrame) {
  const g = (k: string, d: string) => pal(f.preset, 'kitchen_night', k, d);
  return {
    wall: g('wall', '#4A403A'),
    ceiling: g('ceiling', '#0E0C0C'),
    tile: g('wall_tile', '#5A524B'),
    floor: g('floor', '#3A2B24'),
    table: g('table', '#7A5538'),
    chair: g('chair', '#6A4A31'),
    counter: g('counter', '#5C5650'),
    counterTop: g('counter_top', '#8E877F'),
    sink: g('sink', '#A3AAB1'),
    window: g('window_night', '#172038'),
    moon: g('moon', '#E8E2C8'),
    bulb: g('bulb', '#FFE9A8'),
    light: g('bulb_light', '#F3D98A'),
    laptop: g('laptop', '#2B2F36'),
    screen: g('laptop_screen', '#9FC4FF'),
    fridge: g('fridge', '#B9BDC2'),
  };
}

function drawBack(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  // Wall, ceiling shadow and floor.
  rect(ctx, -400, 200, 1900, GROUND - 200, c.wall);
  for (let i = 0; i < 14; i++) line(ctx, -400 + i * 140, 200, -400 + i * 140, GROUND, rgba('#000000', 0.08), 3);
  const cg = ctx.createLinearGradient(0, 200, 0, 560);
  cg.addColorStop(0, c.ceiling);
  cg.addColorStop(1, rgba(c.ceiling, 0));
  ctx.fillStyle = cg;
  ctx.fillRect(-400, 200, 1900, 360);
  rect(ctx, -400, -400, 1900, 600, c.ceiling);
  rect(ctx, -400, GROUND - 26, 1900, 26, shade(c.wall, -0.35));
  rect(ctx, -400, GROUND, 1900, 900, c.floor);
  for (let i = 0; i < 9; i++) line(ctx, -400, GROUND + 40 + i * i * 9, 1500, GROUND + 40 + i * i * 9, rgba('#000000', 0.25), 3);
  // Backsplash tiles behind the counter.
  for (let y = 820; y < COUNTER.top; y += 52)
    for (let x = COUNTER.x1; x < COUNTER.x2; x += 52) rect(ctx, x, y, 52, 52, h01(x, y) > 0.85 ? shade(c.tile, 0.06) : c.tile, 2, shade(c.tile, -0.3));
  // Window over the sink, with the moon and rain on the glass.
  const wx = 760;
  const wy = 520;
  const ww = 300;
  const wh = 270;
  rect(ctx, wx - 12, wy - 12, ww + 24, wh + 24, shade(c.wall, -0.4), 4, OUTLINE);
  const wg = ctx.createLinearGradient(0, wy, 0, wy + wh);
  wg.addColorStop(0, c.window);
  wg.addColorStop(1, shade(c.window, 0.12));
  ctx.fillStyle = wg;
  ctx.fillRect(wx, wy, ww, wh);
  ctx.save();
  ctx.beginPath();
  ctx.rect(wx, wy, ww, wh);
  ctx.clip();
  ctx.beginPath();
  ctx.arc(wx + 210, wy + 80, 28, 0, Math.PI * 2);
  ctx.fillStyle = c.moon;
  ctx.fill();
  lightPool(ctx, wx + 210, wy + 80, 120, c.moon, 0.25);
  ctx.strokeStyle = rgba('#B9C8E0', 0.35);
  ctx.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    const x = wx + h01(i, 1) * ww;
    const y = wy + ((h01(i, 2) * wh + f.T * 520) % wh);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 6, y + 22);
    ctx.stroke();
  }
  ctx.restore();
  line(ctx, wx + ww / 2, wy, wx + ww / 2, wy + wh, shade(c.wall, -0.4), 10);
  line(ctx, wx, wy + wh / 2, wx + ww, wy + wh / 2, shade(c.wall, -0.4), 10);
  // Wall clock.
  ctx.beginPath();
  ctx.arc(250, 700, 56, 0, Math.PI * 2);
  ctx.fillStyle = '#E9E2D2';
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#3B2E26';
  ctx.stroke();
  line(ctx, 250, 700, 250 + 28, 700 - 18, OUTLINE, 6);
  line(ctx, 250, 700, 250 - 6, 700 - 40, OUTLINE, 4);
  // Fridge at the far left.
  roundRect(ctx, -160, 560, 230, GROUND - 560, 18, c.fridge, 5);
  line(ctx, -160, 900, 70, 900, OUTLINE, 4);
  line(ctx, 40, 640, 40, 840, '#6E7378', 10);
  line(ctx, 40, 960, 40, 1160, '#6E7378', 10);
  // Counter with sink and faucet.
  rect(ctx, COUNTER.x1, COUNTER.top, COUNTER.x2 - COUNTER.x1, GROUND - COUNTER.top, c.counter, 5);
  for (let x = COUNTER.x1 + 20; x < COUNTER.x2 - 40; x += 180) {
    rect(ctx, x, COUNTER.top + 60, 160, GROUND - COUNTER.top - 90, shade(c.counter, 0.06), 4);
    line(ctx, x + 130, COUNTER.top + 110, x + 130, COUNTER.top + 170, '#9A948C', 8);
  }
  rect(ctx, COUNTER.x1 - 10, COUNTER.top - 24, COUNTER.x2 - COUNTER.x1 + 20, 30, c.counterTop, 5);
  rect(ctx, 960, COUNTER.top - 30, 170, 14, c.sink, 4);
  ctx.beginPath();
  ctx.moveTo(1120, COUNTER.top - 28);
  ctx.lineTo(1120, COUNTER.top - 150);
  ctx.quadraticCurveTo(1120, COUNTER.top - 190, 1080, COUNTER.top - 190);
  ctx.lineTo(1050, COUNTER.top - 170);
  ctx.lineWidth = 16;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.lineWidth = 10;
  ctx.strokeStyle = c.sink;
  ctx.stroke();
  // A stack of dishes on the counter.
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.ellipse(800, COUNTER.top - 34 - i * 12, 46, 9, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#E7E9EC';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
  // Table and the daughter's chair.
  chair(ctx, 300, SEAT, 1, c.chair, 4);
  table(ctx, TABLE.x1, TABLE.x2, TABLE.top, GROUND, c.table, 4);
  // Laptop: base on the table, screen opened toward the chair.
  const lap = num(f.params, 'laptop', 1);
  if (lap >= 0) {
    rect(ctx, 470, TABLE.top - 12, 130, 12, c.laptop, 4);
    ctx.beginPath();
    ctx.moveTo(596, TABLE.top - 10);
    ctx.lineTo(626, TABLE.top - 120);
    ctx.lineTo(640, TABLE.top - 116);
    ctx.lineTo(610, TABLE.top - 8);
    ctx.closePath();
    ctx.fillStyle = c.laptop;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
    if (lap > 0) lightPool(ctx, 600, TABLE.top - 70, 260, c.screen, 0.32 * lap);
  }
  // Tea set.
  const cups = num(f.params, 'cups', 0);
  for (let i = 0; i < cups; i++) rect(ctx, 503 - i * 70, TABLE.top - 34, 34, 34, '#EDE6D6', 4);
  if (num(f.params, 'teapot', 0) > 0.5) {
    ctx.beginPath();
    ctx.ellipse(610, TABLE.top - 32, 38, 30, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#C9D6CF';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
  }
  // Bulb on its cord.
  line(ctx, BULB.x, -200, BULB.x, BULB.y - 30, '#111111', 4);
  rect(ctx, BULB.x - 14, BULB.y - 40, 28, 22, '#2A2A2A', 3);
  ctx.beginPath();
  ctx.arc(BULB.x, BULB.y, 26, 0, Math.PI * 2);
  ctx.fillStyle = c.bulb;
  ctx.fill();
}

function drawFront(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  // One warm bulb: light near it, darkness away from it.
  darkness(ctx, BULB.x, BULB.y + 360, 1150, 0.72, 1080, 1920);
  lightPool(ctx, BULB.x, BULB.y, 900, c.light, 0.42);
  lightPool(ctx, BULB.x, BULB.y, 120, '#FFFFFF', 0.5);
}

export const kitchenNight: Scene = {
  id: 'kitchen_night',
  ground: () => GROUND,
  spots: {
    table_seat: { x: 300, facing: 1 },
    sink: { x: 832, facing: 1 },
    table_stand: { x: 760, facing: -1 },
  },
  defaultCam: { x: 540, y: 1040, zoom: 1 },
  drawBack,
  drawFront,
};
