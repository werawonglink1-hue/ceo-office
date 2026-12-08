import type { SKRSContext2D } from '@napi-rs/canvas';
import { rgba, shade } from '../../math.ts';
import { pal } from '../../preset.ts';
import type { Character } from '../../schema.ts';
import { getPose, offsetJoint } from '../poses.ts';
import { computeSkeleton, drawCharacter, groundedHipY } from '../rig.ts';
import { chair, darkness, h01, lightPool, line, OUTLINE, rect, roundRect } from './util.ts';
import { num, type Scene, type SceneFrame } from './types.ts';

const GROUND = 1380;
const SEAT = GROUND - 146;
const TABLE = { x1: 430, x2: 900, top: 1128 };

function colors(f: SceneFrame) {
  const g = (k: string, d: string) => pal(f.preset, 'factory_floor', k, d);
  return {
    wall: g('wall', '#3B4342'),
    wallDark: g('wall_dark', '#232928'),
    floor: g('floor', '#2A2C2B'),
    table: g('table', '#6E6250'),
    machine: g('machine', '#2F3A3F'),
    machineHi: g('machine_hi', '#6D7E86'),
    neon: g('neon', '#DDF3FF'),
    fabric: g('fabric', '#B05A63'),
    worker: g('worker_shirt', '#55606E'),
    window: g('window_night', '#141A2C'),
  };
}

const WORKER_BASE: Character = {
  id: 'bg_worker',
  name: 'worker',
  archetype: 'worker',
  headScale: 1,
  heightScale: 1,
  outlinePx: 5,
  colors: { body: '#E4E4E4', accent: '#55606E', shirt: '#55606E', pants: '#2E3440', hair: '#2B2B2B' },
  props: [],
  sleeves: 'short',
  pantsLength: 'long',
  faceDetail: 'none',
  poses: [],
};

const HAIR: Array<Character['props']> = [['bun'], ['short_hair'], ['ponytail'], ['cap']];

/** A small side-view industrial sewing machine; needle x is nx, table top is y. */
function machine(ctx: SKRSContext2D, nx: number, y: number, k: number, c: ReturnType<typeof colors>, t: number, phase: number) {
  const o = 4 * k;
  rect(ctx, nx - 40 * k, y - 22 * k, 250 * k, 22 * k, c.machine, o);
  rect(ctx, nx + 150 * k, y - 140 * k, 46 * k, 120 * k, c.machine, o);
  roundRect(ctx, nx - 30 * k, y - 160 * k, 226 * k, 44 * k, 14 * k, c.machine, o);
  rect(ctx, nx - 22 * k, y - 124 * k, 40 * k, 70 * k, c.machine, o);
  ctx.beginPath();
  ctx.arc(nx + 190 * k, y - 122 * k, 26 * k, 0, Math.PI * 2);
  ctx.fillStyle = c.machineHi;
  ctx.fill();
  ctx.lineWidth = o;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  // The needle bobs while the machine runs.
  const bob = 10 * k * (0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 9 + phase));
  line(ctx, nx - 2 * k, y - 56 * k, nx - 2 * k, y - 30 * k + bob, '#C9D2D6', 4 * k);
  line(ctx, nx + 40 * k, y - 150 * k, nx + 140 * k, y - 150 * k, c.machineHi, 5 * k);
}

function workerRow(ctx: SKRSContext2D, f: SceneFrame, c: ReturnType<typeof colors>, ground: number, k: number, xs: number[], row: number) {
  const top = ground - 252 * k;
  // Bench table for the row.
  rect(ctx, -300, top, 1700, 20 * k, c.table, 3);
  rect(ctx, -300, top + 20 * k, 1700, 16 * k, shade(c.table, -0.3), 0);
  for (const [i, x] of xs.entries()) {
    const hair = HAIR[Math.floor(h01(i, row, 7) * HAIR.length)];
    const ch: Character = { ...WORKER_BASE, props: hair, colors: { ...WORKER_BASE.colors, shirt: shade(c.worker, (h01(i, row, 3) - 0.5) * 0.3) } };
    const phase = h01(i, row, 11) * 6.28;
    let pose = getPose('sew');
    pose = offsetJoint(pose, 'armN.1', 7 * Math.sin(f.T * 2 * Math.PI * 3.1 + phase));
    pose = offsetJoint(pose, 'armF.1', 6 * Math.sin(f.T * 2 * Math.PI * 2.7 + phase * 1.3));
    pose = offsetJoint(pose, 'head', 3 * Math.sin(f.T * 2 * Math.PI * 0.4 + phase));
    const probe = computeSkeleton(pose, { x, y: 0 }, 1, k, ch);
    const hipY = groundedHipY(probe, x, () => ground);
    const sk = computeSkeleton(pose, { x, y: hipY }, 1, k, ch);
    ctx.save();
    ctx.translate(x, hipY);
    ctx.scale(k, k);
    chair(ctx, 0, 0, 1, shade(c.table, -0.2), 4);
    ctx.restore();
    drawCharacter(ctx, ch, sk, { tint: -0.25 });
    machine(ctx, x + 280 * k, top, k, c, f.T, phase);
  }
}

function drawBack(ctx: SKRSContext2D, f: SceneFrame) {
  const c = colors(f);
  rect(ctx, -500, -400, 2100, GROUND + 400, c.wall);
  // High windows and wall panels.
  for (let i = 0; i < 6; i++) {
    const x = -260 + i * 300;
    rect(ctx, x, 560, 190, 130, c.window, 5, c.wallDark);
    line(ctx, x + 95, 560, x + 95, 690, c.wallDark, 6);
  }
  rect(ctx, -500, 760, 2100, 14, c.wallDark);
  for (let i = 0; i < 16; i++) line(ctx, -500 + i * 140, 774, -500 + i * 140, GROUND, rgba('#000000', 0.12), 3);
  rect(ctx, -500, GROUND, 2100, 900, c.floor);
  for (let i = 0; i < 8; i++) line(ctx, -500, GROUND + 30 + i * i * 10, 1600, GROUND + 30 + i * i * 10, rgba('#000000', 0.3), 3);

  // Neon tubes across the ceiling. One of them flickers.
  const flicker = num(f.params, 'flicker', 0.4);
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 5; i++) {
      const x = -320 + i * 380 + r * 190;
      const y = 380 + r * 90;
      const bad = i === 3 && r === 0;
      const on = bad && flicker > 0 ? (h01(Math.floor(f.T * 14), 5) < flicker * 0.6 ? 0.15 : 1) : 1;
      line(ctx, x, y - 40, x, y - 8, '#111111', 3);
      line(ctx, x + 220, y - 40, x + 220, y - 8, '#111111', 3);
      roundRect(ctx, x - 10, y - 10, 240, 20, 10, on > 0.5 ? c.neon : shade(c.neon, -0.6), 3);
      if (on > 0.5) lightPool(ctx, x + 110, y + 40, 360, c.neon, 0.16);
    }
  }

  // Background rows of workers, smaller and dimmer with distance.
  const n = Math.round(num(f.params, 'workers', 8));
  const back = Math.min(4, Math.ceil(n / 2));
  const front = Math.min(4, n - back);
  workerRow(ctx, f, c, 1120, 0.42, [0, 1, 2, 3].slice(0, back).map((i) => -40 + i * 300), 2);
  rect(ctx, -500, 600, 2100, GROUND, rgba(c.wall, 0.42));
  workerRow(ctx, f, c, 1240, 0.58, [0, 1, 2, 3].slice(0, front).map((i) => -180 + i * 380 + 120), 1);
  rect(ctx, -500, 600, 2100, GROUND, rgba(c.wall, 0.3));

  // Front machine and its operator's chair.
  chair(ctx, 360, SEAT, 1, shade(c.table, -0.15), 4);
  rect(ctx, TABLE.x1, TABLE.top, TABLE.x2 - TABLE.x1, 22, c.table, 4);
  rect(ctx, TABLE.x1 + 20, TABLE.top + 22, 18, GROUND - TABLE.top - 22, shade(c.table, -0.3), 4);
  rect(ctx, TABLE.x2 - 40, TABLE.top + 22, 18, GROUND - TABLE.top - 22, shade(c.table, -0.3), 4);
  // Fabric pile and the piece under the needle.
  for (let i = 0; i < 3; i++) roundRect(ctx, 780 + i * 8, TABLE.top - 26 - i * 16, 100, 18, 8, shade(c.fabric, -0.1 * i), 3);
  roundRect(ctx, 520, TABLE.top - 12, 220, 12, 4, c.fabric, 3);
  machine(ctx, 640, TABLE.top, 1, c, f.T, 0);
}

function drawFront(ctx: SKRSContext2D, f: SceneFrame) {
  darkness(ctx, 560, 1000, 1300, 0.55, 1080, 1920);
  lightPool(ctx, 640, 980, 520, colors(f).neon, 0.12);
}

export const factoryFloor: Scene = {
  id: 'factory_floor',
  ground: () => GROUND,
  spots: { machine_seat: { x: 360, facing: 1 } },
  defaultCam: { x: 540, y: 1040, zoom: 1 },
  drawBack,
  drawFront,
};
