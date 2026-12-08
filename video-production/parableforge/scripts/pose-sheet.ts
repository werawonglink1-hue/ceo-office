// Renders every pose in the library on a grid, for checking the rig by eye.
// Usage: npx tsx scripts/pose-sheet.ts out/pose-sheet.png [characterJson]
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { CharacterZ } from '../src/schema.ts';
import { POSES } from '../src/catalog.ts';
import { getPose } from '../src/render/poses.ts';
import { computeSkeleton, drawCharacter, groundedHipY } from '../src/render/rig.ts';
import { registerFonts } from '../src/fonts.ts';

registerFonts();
const out = process.argv[2] ?? 'out/pose-sheet.png';
const ch = CharacterZ.parse(
  process.argv[3]
    ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))
    : { id: 'demo', name: 'Demo', archetype: 'youth', colors: { body: '#B8BCC4', accent: '#C87F9A', pants: '#4A5A70', hair: '#4A3028' }, props: ['ponytail', 'bandage'], sleeves: 'short', pantsLength: 'shorts' },
);
const cols = 6;
const cell = { w: 360, h: 520 };
const rows = Math.ceil(POSES.length / cols);
const c = createCanvas(cols * cell.w, rows * cell.h);
const ctx = c.getContext('2d');
ctx.fillStyle = '#2A2A30';
ctx.fillRect(0, 0, c.width, c.height);
POSES.forEach((name, i) => {
  const cx = (i % cols) * cell.w + cell.w / 2;
  const groundY = Math.floor(i / cols) * cell.h + cell.h - 60;
  ctx.strokeStyle = '#55555f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - cell.w / 2 + 10, groundY);
  ctx.lineTo(cx + cell.w / 2 - 10, groundY);
  ctx.stroke();
  const pose = getPose(name);
  const scale = 0.62;
  let sk = computeSkeleton(pose, { x: cx, y: 0 }, 1, scale, ch);
  const hipY = name === 'hang' || name === 'cling_edge' ? groundY - 380 : groundedHipY(sk, cx, () => groundY);
  sk = computeSkeleton(pose, { x: cx, y: hipY }, 1, scale, ch);
  drawCharacter(ctx, ch, sk, { hold: name === 'pour_tea' ? 'teapot' : name === 'count_money' ? 'envelope' : name === 'sleep_seated' ? 'rice_bag' : name === 'offer_cup' ? 'cup' : 'none', face: name === 'offer_cup' ? 'closed_smile' : 'none' });
  ctx.fillStyle = '#ddd';
  ctx.font = '26px "PF Inter"';
  ctx.fillText(name, cx - cell.w / 2 + 14, groundY + 40);
});
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, c.toBuffer('image/png'));
console.log('wrote', out);
