import type { SKRSContext2D } from '@napi-rs/canvas';
import { rgba, shade } from '../../math.ts';
import { pal } from '../../preset.ts';
import { chair, darkness, h01, lightPool, line, OUTLINE, rect, roundRect, table } from './util.ts';
import { num, type Scene, type SceneFrame } from './types.ts';

const GROUND = 1380;
const SEAT = GROUND - 146;
const TABLE = { x1: 470, x2: 780, top: 1128 };
const BULB = { x: 560, y: 600 };

function colors(f: SceneFrame) {
  const g = (k: string, d: string) => pal(f.preset, 'rented_room', k, d);
  return {
    wall: g('wall', '#4C4A3C'),
    stain: g('wall_stain', '#3E3C31'),
    floor: g('floor', '#2E2721'),
    table: g('table', '#6B5440'),
    chair: g('chair', '#5E4733'),
    window: g('window_night', '#12182A'),
    bulb: g('bulb', '#FFE9A8'),
    light: g('bulb_light', '#EED390'),
    mattress: g('mattress', '#6E6A78'),
    envelope: g('envelope', '#F0EAD8'),
    note: g('banknote', '#8FC09A'),
  };
}

function drawBack(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  rect(ctx, -500, -400, 2100, GROUND + 400, c.wall);
  // Damp stains and peeling patches.
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.ellipse(-200 + h01(i, 1) * 1500, 500 + h01(i, 2) * 700, 40 + h01(i, 3) * 90, 30 + h01(i, 4) * 60, h01(i, 5) * 3, 0, Math.PI * 2);
    ctx.fillStyle = rgba(c.stain, 0.6);
    ctx.fill();
  }
  rect(ctx, -500, GROUND - 22, 2100, 22, shade(c.wall, -0.35));
  rect(ctx, -500, GROUND, 2100, 900, c.floor);
  for (let i = 0; i < 12; i++) line(ctx, -500 + i * 180, GROUND, -560 + i * 180, GROUND + 600, rgba('#000000', 0.25), 3);
  // Window with distant city lights.
  const wx = 800;
  const wy = 560;
  rect(ctx, wx - 12, wy - 12, 264, 344, shade(c.wall, -0.4), 4, OUTLINE);
  rect(ctx, wx, wy, 240, 320, c.window);
  for (let i = 0; i < 18; i++) rect(ctx, wx + h01(i, 6) * 220, wy + 160 + h01(i, 7) * 150, 8, 10, rgba('#FFD27A', 0.5 + h01(i, 8) * 0.4));
  line(ctx, wx + 120, wy, wx + 120, wy + 320, shade(c.wall, -0.4), 8);
  // Family photo: two parents and a child, and a paper calendar.
  rect(ctx, 210, 640, 170, 140, '#2A221C', 5);
  rect(ctx, 224, 654, 142, 112, '#B9AE96');
  for (const [x, y, r] of [
    [262, 700, 16],
    [328, 700, 16],
    [296, 724, 12],
  ] as const) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#F2F2F2';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
    rect(ctx, x - r * 0.9, y + r + 2, r * 1.8, r * 2, '#5A6A7C', 3);
  }
  rect(ctx, 60, 860, 110, 140, '#E7E1D2', 4);
  rect(ctx, 60, 860, 110, 28, '#A33A3A', 4);
  for (let j = 0; j < 4; j++) line(ctx, 74, 908 + j * 22, 156, 908 + j * 22, '#9A9384', 3);
  // Thin mattress on the floor.
  roundRect(ctx, -320, GROUND - 46, 520, 46, 14, c.mattress, 4);
  roundRect(ctx, -300, GROUND - 76, 150, 34, 14, shade(c.mattress, 0.2), 4);
  // Table, chair, envelope and banknotes.
  chair(ctx, 420, SEAT, 1, c.chair, 4);
  table(ctx, TABLE.x1, TABLE.x2, TABLE.top, GROUND, c.table, 4);
  if (num(f.params, 'envelope', 1) > 0.5) {
    rect(ctx, 690, TABLE.top - 10, 74, 10, c.envelope, 3);
  }
  const notes = Math.round(num(f.params, 'notes', 2));
  for (let i = 0; i < notes; i++) rect(ctx, 560 + i * 10, TABLE.top - 6 - i * 4, 70, 6, i % 2 ? c.note : shade(c.note, 0.1), 2);
  // Bare bulb.
  line(ctx, BULB.x, -200, BULB.x, BULB.y - 30, '#111111', 4);
  rect(ctx, BULB.x - 12, BULB.y - 40, 24, 20, '#2A2A2A', 3);
  ctx.beginPath();
  ctx.arc(BULB.x, BULB.y, 22, 0, Math.PI * 2);
  ctx.fillStyle = c.bulb;
  ctx.fill();
}

function drawFront(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  darkness(ctx, BULB.x, BULB.y + 420, 1050, 0.75, 1080, 1920);
  lightPool(ctx, BULB.x, BULB.y, 820, c.light, 0.38);
  lightPool(ctx, BULB.x, BULB.y, 100, '#FFFFFF', 0.5);
}

export const rentedRoom: Scene = {
  id: 'rented_room',
  ground: () => GROUND,
  spots: { table_seat: { x: 420, facing: 1 } },
  defaultCam: { x: 540, y: 1040, zoom: 1 },
  drawBack,
  drawFront,
};
