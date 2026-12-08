// Minimal WAV writer and reader (32-bit float or 16-bit PCM, stereo).

import fs from 'node:fs';
import type { Stereo } from './dsp.ts';

export function encodeWav(s: Stereo, sampleRate: number, format: 'f32' | 's16' = 'f32'): Buffer {
  const n = s.L.length;
  const bytes = format === 'f32' ? 4 : 2;
  const data = n * 2 * bytes;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(format === 'f32' ? 3 : 1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2 * bytes, 28);
  b.writeUInt16LE(2 * bytes, 32);
  b.writeUInt16LE(bytes * 8, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (const v of [s.L[i], s.R[i]]) {
      if (format === 'f32') b.writeFloatLE(v, o);
      else b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), o);
      o += bytes;
    }
  }
  return b;
}

export function writeWav(file: string, s: Stereo, sampleRate: number, format: 'f32' | 's16' = 'f32'): void {
  fs.writeFileSync(file, encodeWav(s, sampleRate, format));
}

export function readWav(file: string): { s: Stereo; sampleRate: number } {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file}: not a WAV file`);
  let o = 12;
  let fmt = 0, ch = 0, rate = 0, bits = 0;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4);
    const size = b.readUInt32LE(o + 4);
    if (id === 'fmt ') {
      fmt = b.readUInt16LE(o + 8);
      ch = b.readUInt16LE(o + 10);
      rate = b.readUInt32LE(o + 12);
      bits = b.readUInt16LE(o + 22);
    } else if (id === 'data') {
      const bytes = bits / 8;
      const n = Math.floor(size / (bytes * ch));
      const s: Stereo = { L: new Float32Array(n), R: new Float32Array(n) };
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < Math.min(ch, 2); c++) {
          const p = o + 8 + (i * ch + c) * bytes;
          const v = fmt === 3 ? b.readFloatLE(p) : b.readInt16LE(p) / 32768;
          (c === 0 ? s.L : s.R)[i] = v;
        }
        if (ch === 1) s.R[i] = s.L[i];
      }
      return { s, sampleRate: rate };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error(`${file}: no data chunk`);
}
