// QA gate: checks the delivered files against the preset's standard. Everything is measured
// from the outputs (ffprobe, decoded audio, decoded frames) or from the renderer's own layout,
// not taken on trust from the episode file.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { countWords, type Episode } from './schema.ts';
import type { Preset } from './preset.ts';
import { measureLoudness } from './audio/loudness.ts';
import { buildCueSheet } from './audio/mix.ts';
import { FrameRenderer, H, W } from './render/renderer.ts';
import { textItems } from './export.ts';

const exec = promisify(execFile);

export interface QaCheck {
  id: string;
  ok: boolean;
  severity: 'error' | 'warn';
  detail: string;
}

export interface QaReport {
  ok: boolean;
  episode: string;
  file: string;
  measured: Record<string, unknown>;
  checks: QaCheck[];
}

export interface QaOptions {
  /** The render covers only part of the episode: skip whole-episode checks. */
  partial?: boolean;
  /** Draft scale of the render (1 = full size). */
  scale?: number;
}

async function probe(file: string) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { maxBuffer: 1 << 24 });
  return JSON.parse(stdout) as {
    streams: Array<Record<string, string | number | undefined>>;
    format: { duration: string };
  };
}

async function decodeAudio(file: string) {
  const { stdout } = await exec('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 'f32le', '-ac', '2', '-ar', '48000', 'pipe:1'], {
    encoding: 'buffer',
    maxBuffer: 1 << 30,
  });
  const f = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4));
  const n = f.length >> 1;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = f[2 * i];
    R[i] = f[2 * i + 1];
  }
  return { L, R };
}

/** Grey 54x96 thumbnails at 10 fps, for motion, loop and black-frame checks. */
async function decodeThumbs(file: string) {
  const w = 54;
  const h = 96;
  const { stdout } = await exec('ffmpeg', ['-v', 'error', '-i', file, '-vf', `fps=10,scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], {
    encoding: 'buffer',
    maxBuffer: 1 << 28,
  });
  const size = w * h;
  const frames: Uint8Array[] = [];
  for (let o = 0; o + size <= stdout.length; o += size) frames.push(stdout.subarray(o, o + size));
  return frames;
}

const meanAbsDiff = (a: Uint8Array, b: Uint8Array) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
};
const mean = (a: Uint8Array) => a.reduce((s, v) => s + v, 0) / a.length;

export async function runQa(ep: Episode, preset: Preset, outDir: string, opts: QaOptions = {}): Promise<QaReport> {
  const checks: QaCheck[] = [];
  const add = (id: string, ok: boolean, detail: string, severity: 'error' | 'warn' = 'error') => checks.push({ id, ok, severity, detail });
  const measured: Record<string, unknown> = {};
  const file = path.join(outDir, 'final.mp4');
  const q = preset.qa;
  const scale = opts.scale ?? 1;
  const fps = preset.canvas.fps;

  if (!fs.existsSync(file)) {
    add('file', false, `${file} does not exist`);
    return { ok: false, episode: ep.story.id, file, measured, checks };
  }

  // 1. Container and streams.
  const info = await probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video') ?? {};
  const a = info.streams.find((s) => s.codec_type === 'audio') ?? {};
  const wantW = Math.round(q.require.width * scale);
  const wantH = Math.round(q.require.height * scale);
  measured.video = { codec: v.codec_name, profile: v.profile, width: v.width, height: v.height, fps: v.r_frame_rate, pix_fmt: v.pix_fmt, color_space: v.color_space };
  measured.audio = { codec: a.codec_name, sample_rate: a.sample_rate, channels: a.channels };
  add('video_codec', v.codec_name === q.require.vcodec && v.pix_fmt === 'yuv420p', `${v.codec_name} ${v.profile} ${v.pix_fmt} (want ${q.require.vcodec}, yuv420p)`);
  add('resolution', v.width === wantW && v.height === wantH, `${v.width}x${v.height} (want ${wantW}x${wantH})`, scale === 1 ? 'error' : 'warn');
  add('frame_rate', v.r_frame_rate === `${q.require.fps}/1`, `${v.r_frame_rate} (want ${q.require.fps}/1)`);
  add('color_tags', v.color_space === 'bt709' && v.color_primaries === 'bt709' && v.color_transfer === 'bt709', `${v.color_space}/${v.color_primaries}/${v.color_transfer} (want bt709)`, 'warn');
  add(
    'audio_codec',
    a.codec_name === q.require.acodec && Number(a.sample_rate) === preset.export.audio.sample_rate && Number(a.channels) === preset.export.audio.channels,
    `${a.codec_name} ${a.sample_rate} Hz ${a.channels} ch`,
  );

  // 2. Duration.
  const vDur = Number(v.duration ?? info.format.duration);
  const aDur = Number(a.duration ?? info.format.duration);
  const expect = opts.partial ? vDur : ep.story.durationSec;
  measured.durationSec = { video: vDur, audio: aDur };
  add('duration', Math.abs(vDur - expect) <= 1.5 / fps && Math.abs(aDur - vDur) <= 0.05, `video ${vDur.toFixed(3)} s, audio ${aDur.toFixed(3)} s (want ${expect} s)`);
  if (!opts.partial) {
    const { min, max } = preset.canvas.duration_sec;
    add('duration_range', ep.story.durationSec >= min && ep.story.durationSec <= max, `${ep.story.durationSec} s (want ${min}–${max} s)`);
  }

  // 3. Loudness, measured on the decoded AAC.
  const audio = await decodeAudio(file);
  const lr = measureLoudness(audio);
  const lo = preset.audio.loudness;
  measured.loudness = { integratedLufs: +lr.integratedLufs.toFixed(2), truePeakDbtp: +lr.truePeakDbtp.toFixed(2), lra: +lr.lra.toFixed(1) };
  add(
    'loudness',
    Math.abs(lr.integratedLufs - lo.integrated_lufs) <= q.loudness_tolerance_lu,
    `${lr.integratedLufs.toFixed(2)} LUFS (want ${lo.integrated_lufs} ± ${q.loudness_tolerance_lu})`,
    opts.partial ? 'warn' : 'error',
  );
  add('true_peak', lr.truePeakDbtp <= lo.true_peak_dbtp, `${lr.truePeakDbtp.toFixed(2)} dBTP (want <= ${lo.true_peak_dbtp})`);

  // 4. Silence before the peak.
  const cues = buildCueSheet(ep);
  if (q.check_silence_before_peak && cues.peakSec !== null && !opts.partial) {
    const P = cues.peakSec;
    const at = lr.momentary.reduce((best, m) => (Math.abs(m[0] - (P - 0.05)) < Math.abs(best[0] - (P - 0.05)) ? m : best), lr.momentary[0]);
    const gap = lr.integratedLufs - at[1];
    measured.peak = { sec: P, momentaryBefore: +at[1].toFixed(1) };
    add('silence_before_peak', gap >= 10, `momentary loudness just before the peak at ${P.toFixed(2)} s is ${at[1].toFixed(1)} LUFS, ${gap.toFixed(1)} LU under the programme (want >= 10)`);
  }

  // 5. Hook: the first beat is a hook inside the limit, and the picture moves from the start.
  const thumbs = await decodeThumbs(file);
  if (!opts.partial) {
    const hook = ep.story.beats[0];
    add('hook_beat', hook.name === 'hook' && hook.endSec <= q.hook_within_sec, `first beat "${hook.name}" ends at ${hook.endSec} s (want a hook within ${q.hook_within_sec} s)`);
    const first = thumbs.slice(0, Math.round(q.hook_within_sec * 10));
    let motion = 0;
    for (let i = 1; i < first.length; i++) motion = Math.max(motion, meanAbsDiff(first[i], first[0]));
    measured.hookMotion = +motion.toFixed(2);
    add('hook_motion', motion >= 0.3, `largest change from the first frame within ${q.hook_within_sec} s: ${motion.toFixed(2)} grey levels (want >= 0.3)`, 'warn');
  }

  // 6. Black frames: no 0.5 s run of near-black picture.
  let run = 0;
  let worst = 0;
  for (const f of thumbs) {
    run = mean(f) < 4 ? run + 1 : 0;
    worst = Math.max(worst, run);
  }
  add('black_frames', worst < 5, `longest near-black run: ${(worst / 10).toFixed(1)} s (want < 0.5 s)`, 'warn');

  // 7. Loop: a struggle-rise tail returns to the first image.
  const loopBeat = ep.story.type === 'struggle_rise';
  if (loopBeat && !opts.partial && thumbs.length > 2) {
    const d = meanAbsDiff(thumbs[0], thumbs[thumbs.length - 1]);
    measured.loopDiff = +d.toFixed(2);
    add('loop', d < 12, `first and last frames differ by ${d.toFixed(2)} grey levels (want < 12)`, 'warn');
  }

  // 8. Text: reading time, count, safe zone (from the renderer's own layout).
  const tt = preset.text_timing;
  const items = textItems(ep);
  for (const t of items) {
    const words = countWords(t.content, ep.story.language);
    const need = tt.min_hold_sec + tt.per_word_sec * words;
    add(`reading_time:${t.shotId}`, t.end - t.start >= need - 1e-6, `"${t.content}" shows for ${(t.end - t.start).toFixed(2)} s; ${words} words need ${need.toFixed(2)} s`);
  }
  const st = (preset.story_types as Record<string, { max_bubbles?: number; title_slam_words?: number }>)[ep.story.type] ?? {};
  const bubbles = items.filter((t) => t.kind === 'bubble').length;
  if (st.max_bubbles !== undefined) add('bubble_count', bubbles <= st.max_bubbles, `${bubbles} bubbles (max ${st.max_bubbles})`);
  for (const t of items.filter((x) => x.kind === 'title_slam')) {
    const words = countWords(t.content, ep.story.language);
    if (st.title_slam_words !== undefined) add('title_slam_words', words <= st.title_slam_words, `"${t.content}" has ${words} words (max ${st.title_slam_words})`);
  }
  const [sx0, sx1] = preset.canvas.safe_zone.x;
  const [sy0, sy1] = preset.canvas.safe_zone.y;
  // Half a pixel of slack for float rounding at the clamp.
  const inside = (x: number, y: number) => x >= W * sx0 - 0.5 && x <= W * sx1 + 0.5 && y >= H * sy0 - 0.5 && y <= H * sy1 + 0.5;
  const layout = new FrameRenderer(ep, preset, { scale: 0.25 });
  if (q.check_safe_zone) {
    for (const t of items) {
      const T = Math.min(t.end - 0.05, t.start + 0.5);
      layout.render(T, Math.round(T * fps));
      const box = layout.lastInfo?.text?.box;
      if (!box) {
        add(`text_safe_zone:${t.shotId}`, false, `"${t.content}" was not drawn at ${T.toFixed(2)} s`);
        continue;
      }
      const ok = inside(box.x0, box.y0) && inside(box.x1, box.y1);
      add(
        `text_safe_zone:${t.shotId}`,
        ok,
        `"${t.content}" box x ${box.x0.toFixed(0)}–${box.x1.toFixed(0)}, y ${box.y0.toFixed(0)}–${box.y1.toFixed(0)} (safe x ${W * sx0}–${W * sx1}, y ${H * sy0}–${H * sy1})`,
      );
    }
    // Main action: every character's head and hip in the safe zone at the middle of each shot.
    for (const sh of ep.shots) {
      if (opts.partial) break;
      const T = sh.startSec + sh.durationSec / 2;
      layout.render(T, Math.round(T * fps));
      const li = layout.lastInfo!;
      const out: string[] = [];
      for (const s of li.states) {
        for (const [name, p] of [
          ['head', s.sk.head],
          ['hip', s.sk.hip],
        ] as const) {
          const x = (p.x - li.cam.x) * li.cam.zoom + W / 2;
          const y = (p.y - li.cam.y) * li.cam.zoom + H / 2;
          if (!inside(x, y)) out.push(`${s.cast.characterId} ${name} at (${x.toFixed(0)}, ${y.toFixed(0)})`);
        }
      }
      add(`action_safe_zone:${sh.id}`, out.length === 0, out.length ? out.join('; ') : 'all characters inside', 'warn');
    }
  }

  // 9. Deliverables and metadata.
  if (!opts.partial) {
    for (const f of ['preview.mp4', 'thumb.jpg', 'captions.srt', 'metadata.json']) add(`file:${f}`, fs.existsSync(path.join(outDir, f)), f, 'warn');
    const titleWords = countWords(ep.metadata.title, ep.story.language);
    add('title_length', titleWords <= 6, `"${ep.metadata.title}" has ${titleWords} words (max 6)`, 'warn');
    add('hashtags', ep.metadata.hashtags.length > 0 && ep.metadata.hashtags.length <= 15, `${ep.metadata.hashtags.length} hashtags`, 'warn');
  }

  // 10. Originality: nothing that names or copies the reference channel.
  const ref = q.reference ?? { handles: [], titles: [] };
  const texts = [ep.metadata.title, ep.metadata.description, ep.settings.watermark, ...items.map((t) => t.content)].map((s) => s.toLowerCase());
  const hits = ref.handles.filter((h) => texts.some((t) => t.includes(h.toLowerCase())));
  const slamCopies = items.filter((t) => t.kind === 'title_slam' && ref.titles.some((r) => r.toLowerCase() === t.content.trim().toLowerCase()));
  add(
    'originality',
    hits.length === 0 && slamCopies.length === 0,
    hits.length || slamCopies.length ? `uses ${[...hits, ...slamCopies.map((t) => t.content)].join(', ')}` : 'no reference handles or titles',
  );

  const ok = checks.every((c) => c.ok || c.severity === 'warn');
  return { ok, episode: ep.story.id, file, measured, checks };
}
