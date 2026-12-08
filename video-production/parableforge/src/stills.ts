// Still frames and a contact sheet, for checking an episode by eye before a full render.

import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Episode } from './schema.ts';
import type { Preset } from './preset.ts';
import { FrameRenderer } from './render/renderer.ts';

export async function renderStills(ep: Episode, preset: Preset, outDir: string, times: number[], log: (m: string) => void = () => {}): Promise<string> {
  const r = new FrameRenderer(ep, preset, { scale: 0.5 });
  fs.mkdirSync(outDir, { recursive: true });
  const files: string[] = [];
  for (const T of times) {
    const c = r.render(T, Math.round(T * preset.canvas.fps));
    const f = path.join(outDir, `t${T.toFixed(2).padStart(6, '0')}.png`);
    fs.writeFileSync(f, c.toBuffer('image/png'));
    files.push(f);
    const info = r.lastInfo!;
    log(
      `${T}s ${info.shotId} cam=(${Math.round(info.cam.x)},${Math.round(info.cam.y)},${info.cam.zoom.toFixed(2)}) ` +
        info.states.map((s) => `${s.cast.characterId} hip=(${Math.round(s.sk.hip.x)},${Math.round(s.sk.hip.y)})`).join(' '),
    );
  }
  const cols = Math.min(6, files.length);
  const rows = Math.ceil(files.length / cols);
  const sheet = createCanvas(cols * 270, rows * 500);
  const sc = sheet.getContext('2d');
  sc.fillStyle = '#111';
  sc.fillRect(0, 0, sheet.width, sheet.height);
  for (let i = 0; i < files.length; i++) {
    const img = await loadImage(files[i]);
    sc.drawImage(img, (i % cols) * 270, Math.floor(i / cols) * 500, 270, 480);
    sc.fillStyle = '#ccc';
    sc.font = '16px "PF Inter"';
    sc.fillText(`${times[i]}s`, (i % cols) * 270 + 6, Math.floor(i / cols) * 500 + 496);
  }
  const out = path.join(outDir, 'sheet.png');
  fs.writeFileSync(out, sheet.toBuffer('image/png'));
  return out;
}
