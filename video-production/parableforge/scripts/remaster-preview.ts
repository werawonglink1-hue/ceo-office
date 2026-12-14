// Render chosen moments of the remaster to a contact sheet (PNG) for review.
//   npx tsx scripts/remaster-preview.ts out.png 0.5 1.0,7.9,16,19.8 [cols]
import fs from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { loadPreset } from '../src/preset.ts';
import { loadRemasterConfig } from '../src/remaster/perform.ts';
import { RemasterRenderer } from '../src/remaster/render.ts';

const [out = 'preview.png', scaleArg = '0.4', timesArg = '1,8,16,20,24,29,31,35', colsArg = '4'] = process.argv.slice(2);
const scale = Number(scaleArg);
const cfg = loadRemasterConfig('episodes/stronger.remaster.json');
const r = new RemasterRenderer(cfg, 'episodes/stronger.episode.json', loadPreset(), { scale });
const times = timesArg.split(',').map(Number);
const cols = Number(colsArg);
const w = Math.round(1080 * scale);
const h = Math.round(1920 * scale);
const rows = Math.ceil(times.length / cols);
const sheet = createCanvas(cols * w + (cols - 1) * 8, rows * (h + 28));
const g = sheet.getContext('2d');
g.fillStyle = '#ffffff';
g.fillRect(0, 0, sheet.width, sheet.height);
times.forEach((T, i) => {
  const frame = Math.round(T * cfg.fps);
  const c = r.render(frame);
  const x = (i % cols) * (w + 8);
  const y = Math.floor(i / cols) * (h + 28);
  g.drawImage(c, x, y);
  g.fillStyle = '#000';
  g.font = '20px sans-serif';
  g.fillText(`${T.toFixed(2)}s f${frame} ${r.perf.frames[frame]?.phase ?? ''}`, x + 6, y + h + 21);
});
fs.writeFileSync(out, sheet.toBuffer('image/png'));
console.log('wrote', out);
