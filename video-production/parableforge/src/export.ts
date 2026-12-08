// Export: render every frame into ffmpeg (raw RGBA over a pipe), mux the normalised mix, and
// write the extras (preview, thumbnail, captions, metadata).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Episode } from './schema.ts';
import type { Preset } from './preset.ts';
import { FrameRenderer } from './render/renderer.ts';
import { renderMix, type MixResult } from './audio/mix.ts';
import { writeWav } from './audio/wav.ts';
import { SR } from './audio/dsp.ts';

export interface ExportOptions {
  outDir: string;
  /** 1 = 1080x1920. Lower values are for quick drafts and tests. */
  scale?: number;
  /** Render only part of the episode (seconds); for tests and drafts. */
  startSec?: number;
  endSec?: number;
  /** Override the preset's x264 settings (e.g. for fast tests). */
  crf?: number;
  x264Preset?: string;
  preview?: boolean;
  extras?: boolean;
  log?: (msg: string) => void;
}

export interface ExportResult {
  final: string;
  preview?: string;
  thumb?: string;
  captions?: string;
  metadata?: string;
  audio: string;
  mix: MixResult;
  frames: number;
  renderSec: number;
}

function run(cmd: string, args: string[], input?: (stdin: NodeJS.WritableStream) => Promise<void>): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout?.on('data', (d) => (stdout += d));
    p.stderr?.on('data', (d) => (stderr += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${cmd} exited with ${code}:\n${stderr.slice(-2000)}`))));
    if (input && p.stdin) input(p.stdin).catch((e) => {
      p.kill('SIGKILL');
      reject(e);
    });
  });
}

function write(stream: NodeJS.WritableStream, buf: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = stream.write(buf, (err) => (err ? reject(err) : undefined));
    if (ok) resolve();
    else stream.once('drain', resolve);
  });
}

const srtTime = (t: number) => {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
};

/** Every on-screen text item with its absolute start and end. */
export function textItems(ep: Episode): Array<{ kind: string; content: string; start: number; end: number; shotId: string }> {
  const out = [];
  for (const sh of ep.shots) {
    if (!sh.text) continue;
    const start = sh.startSec + sh.text.at;
    const end = sh.startSec + (sh.text.durationSec !== undefined ? sh.text.at + sh.text.durationSec : sh.durationSec);
    out.push({ kind: sh.text.kind, content: sh.text.content, start, end: Math.min(end, sh.startSec + sh.durationSec), shotId: sh.id });
  }
  return out;
}

export function captionsSrt(ep: Episode): string {
  return textItems(ep)
    .map((t, i) => `${i + 1}\n${srtTime(t.start)} --> ${srtTime(t.end)}\n${t.content}\n`)
    .join('\n');
}

/** The frame that sells the episode: the settled title slam, or the line that starts the story. */
export function thumbnailTime(ep: Episode): number {
  const items = textItems(ep);
  const slam = items.find((t) => t.kind === 'title_slam');
  if (slam) return Math.min(slam.end - 0.05, slam.start + 0.6);
  const bubble = items.find((t) => t.kind === 'bubble');
  if (bubble) return Math.min(bubble.end - 0.05, bubble.start + 1.0);
  return Math.min(ep.story.durationSec / 2, 1.5);
}

export async function exportEpisode(ep: Episode, preset: Preset, opts: ExportOptions): Promise<ExportResult> {
  const log = opts.log ?? (() => {});
  fs.mkdirSync(opts.outDir, { recursive: true });
  const fps = preset.canvas.fps;
  const scale = opts.scale ?? 1;
  const start = opts.startSec ?? 0;
  const end = Math.min(opts.endSec ?? ep.story.durationSec, ep.story.durationSec);
  const f0 = Math.round(start * fps);
  const f1 = Math.round(end * fps);
  const frames = f1 - f0;
  const t0 = Date.now();

  // 1. Audio: the whole mix is normalised once, then the requested range is cut out.
  log('audio: rendering and normalising the mix');
  const mix = renderMix(ep, preset);
  const a0 = Math.round((f0 / fps) * SR);
  const a1 = Math.round((f1 / fps) * SR);
  const audio = path.join(opts.outDir, 'audio.wav');
  writeWav(audio, { L: mix.mix.L.subarray(a0, a1), R: mix.mix.R.subarray(a0, a1) }, SR, 'f32');
  log(`audio: ${mix.report.integratedLufs.toFixed(2)} LUFS, true peak ${mix.report.truePeakDbtp.toFixed(2)} dBTP`);

  // 2. Video: frames piped straight into x264.
  const r = new FrameRenderer(ep, preset, { scale });
  const v = preset.export.video;
  const ea = preset.export.audio;
  const final = path.join(opts.outDir, 'final.mp4');
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${r.pxW}x${r.pxH}`, '-framerate', String(fps), '-i', 'pipe:0',
    '-i', audio,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v', v.codec, '-profile:v', v.profile, '-preset', opts.x264Preset ?? v.preset, '-crf', String(opts.crf ?? v.crf),
    '-pix_fmt', v.pix_fmt, '-g', String(fps * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', ea.codec, '-b:a', ea.bitrate, '-ar', String(ea.sample_rate), '-ac', String(ea.channels),
    ...(preset.export.faststart ? ['-movflags', '+faststart'] : []),
    '-t', (frames / fps).toFixed(4),
    final,
  ];
  log(`video: ${frames} frames at ${r.pxW}x${r.pxH}`);
  let lastLog = Date.now();
  await run('ffmpeg', args, async (stdin) => {
    for (let f = f0; f < f1; f++) {
      const c = r.render(f / fps, f);
      await write(stdin, c.data());
      if (Date.now() - lastLog > 10000) {
        lastLog = Date.now();
        log(`video: frame ${f - f0 + 1}/${frames}`);
      }
    }
    stdin.end();
  });
  const res: ExportResult = { final, audio, mix, frames, renderSec: (Date.now() - t0) / 1000 };
  log(`video: done in ${res.renderSec.toFixed(1)} s`);

  // 3. Extras.
  if (opts.preview !== false) {
    const pv = preset.export.preview;
    res.preview = path.join(opts.outDir, 'preview.mp4');
    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error', '-i', final,
      '-vf', `scale=${pv.width}:${pv.height}:flags=lanczos`, '-c:v', 'libx264', '-preset', pv.preset, '-crf', String(pv.crf), '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', res.preview,
    ]);
  }
  if (opts.extras !== false) {
    const tr = new FrameRenderer(ep, preset, { scale: 1 });
    const tt = thumbnailTime(ep);
    res.thumb = path.join(opts.outDir, 'thumb.jpg');
    fs.writeFileSync(res.thumb, await tr.render(tt, Math.round(tt * fps)).encode('jpeg', 90));
    res.captions = path.join(opts.outDir, 'captions.srt');
    fs.writeFileSync(res.captions, captionsSrt(ep));
    res.metadata = path.join(opts.outDir, 'metadata.json');
    fs.writeFileSync(
      res.metadata,
      JSON.stringify(
        {
          title: ep.metadata.title,
          description: ep.metadata.description,
          hashtags: ep.metadata.hashtags,
          language: ep.story.language,
          mantra: ep.story.mantra,
          storyType: ep.story.type,
          durationSec: ep.story.durationSec,
          video: { width: Math.round(1080 * scale), height: Math.round(1920 * scale), fps, codec: v.codec, crf: opts.crf ?? v.crf },
          audio: {
            integratedLufs: +mix.report.integratedLufs.toFixed(2),
            truePeakDbtp: +mix.report.truePeakDbtp.toFixed(2),
            lra: +mix.report.lra.toFixed(1),
            licensing: preset.audio.licensing,
            cues: {
              music: mix.cues.music.map((s) => ({ id: s.id, start: s.start, end: s.end })),
              ambience: mix.cues.ambience.map((s) => ({ id: s.id, start: s.start, end: s.end })),
              sfx: mix.cues.sfx.map((e) => ({ id: e.id, time: +e.time.toFixed(3) })),
            },
          },
          thumbnailSec: tt,
          range: { startSec: f0 / fps, endSec: f1 / fps },
          preset: { id: preset.id, version: preset.version },
          seed: ep.settings.seed,
        },
        null,
        2,
      ),
    );
  }
  return res;
}
