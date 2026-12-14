// Render the remaster and its deliverables:
//   01_Final_Cinematic.mp4   picture, Thai titles, music and sound design
//   02_Clean_NoText.mp4      the same without the titles
//   03_Thai_Subtitles.srt    the titles as captions
//   04_Music_Cue_Sheet.json  music analysis, sections compared, the edit, sync points, sound cues
//   qc/*.json                 data for the QC report (tools/remaster_qc.py writes 05_Animation_QC_Report.md)
//
//   npx tsx scripts/remaster.ts --music <track.mp3> [--out out/remaster] [--scale 1] [--start 0] [--end 38] [--data-only]
//
// --data-only rebuilds the captions, cue sheet and QC data without encoding the video.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SR } from '../src/audio/dsp.ts';
import { writeWav } from '../src/audio/wav.ts';
import { loadPreset } from '../src/preset.ts';
import { loadRemasterConfig, Performance } from '../src/remaster/perform.ts';
import { remasterMotionQc } from '../src/remaster/qc.ts';
import { RemasterRenderer } from '../src/remaster/render.ts';
import { buildSound, musicCutoff } from '../src/remaster/sound.ts';
import { titlesSrt } from '../src/remaster/typography.ts';

function arg(name: string, d?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : d;
}
const music = arg('music');
if (!music || !fs.existsSync(music)) {
  console.error('Pass the music track: --music <file>');
  process.exit(2);
}
const outDir = arg('out', 'out/remaster')!;
const scale = Number(arg('scale', '1'));
const cfgFile = arg('config', 'episodes/stronger.remaster.json')!;
const cfg = loadRemasterConfig(cfgFile);
const fps = cfg.fps;
const start = Number(arg('start', '0'));
const end = Math.min(Number(arg('end', String(cfg.durationSec))), cfg.durationSec);
const f0 = Math.round(start * fps);
const f1 = Math.round(end * fps);
const dataOnly = process.argv.includes('--data-only');
fs.mkdirSync(path.join(outDir, 'qc'), { recursive: true });
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const t0 = Date.now();
const r = new RemasterRenderer(cfg, cfg.source, loadPreset(), { scale });
log(`performance: ${r.perf.frames.length} frames, ${r.perf.events.length} events, ${r.perf.diag.warnings.length} solver warnings`);

// ---- 1. Sound
const snd = buildSound({ cfg, perf: r.perf, ep: r.ep, cams: r.cams, musicFile: music, rainAt: (T) => r.look.rainAt(T) });
const wav = path.join(outDir, 'audio_mix.wav');
const a0 = Math.round((f0 / fps) * SR);
const a1 = Math.round((f1 / fps) * SR);
if (!dataOnly) writeWav(wav, { L: snd.mix.L.subarray(a0, a1), R: snd.mix.R.subarray(a0, a1) }, SR, 'f32');
log(`sound: ${snd.report.integratedLufs.toFixed(2)} LUFS, true peak ${snd.report.truePeakDbtp.toFixed(2)} dBTP, limiter max ${snd.maxLimitDb.toFixed(2)} dB`);

// ---- 2. Picture: one render per frame feeds both encoders.
function encoder(file: string): { stdin: NodeJS.WritableStream; done: Promise<void> } {
  const W = Math.round(1080 * scale);
  const H = Math.round(1920 * scale);
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-framerate', String(fps), '-i', 'pipe:0',
    '-i', wav,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.1', '-preset', 'slow',
    '-b:v', '18M', '-maxrate', '20M', '-bufsize', '36M',
    '-pix_fmt', 'yuv420p', '-g', String(fps * 2), '-bf', '2',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    '-t', ((f1 - f0) / fps).toFixed(4),
    file,
  ];
  const p = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  const done = new Promise<void>((res, rej) => {
    p.on('error', rej);
    p.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg ${file} exited ${code}: ${err.slice(-1500)}`))));
  });
  return { stdin: p.stdin, done };
}
const write = (s: NodeJS.WritableStream, b: Buffer) =>
  new Promise<void>((res, rej) => {
    if (s.write(b, (e) => (e ? rej(e) : undefined))) res();
    else s.once('drain', res);
  });

if (!dataOnly) {
  const finalFile = path.join(outDir, '01_Final_Cinematic.mp4');
  const cleanFile = path.join(outDir, '02_Clean_NoText.mp4');
  const encF = encoder(finalFile);
  const encC = encoder(cleanFile);
  let last = Date.now();
  for (let f = f0; f < f1; f++) {
    const { clean, titled } = r.renderPair(f);
    await Promise.all([write(encC.stdin, clean), write(encF.stdin, titled)]);
    if (Date.now() - last > 15000) {
      last = Date.now();
      log(`video: frame ${f - f0 + 1}/${f1 - f0}`);
    }
  }
  encF.stdin.end();
  encC.stdin.end();
  await Promise.all([encF.done, encC.done]);
  log(`video: ${f1 - f0} frames encoded in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

// ---- 3. Captions
fs.writeFileSync(path.join(outDir, '03_Thai_Subtitles.srt'), titlesSrt(r.titles.cues, cfg.durationSec), 'utf8');

// ---- 4. Music cue sheet
const musicInfo = JSON.parse(fs.readFileSync(cfg.music.analysisFile ?? 'episodes/stronger.music.json', 'utf8'));
const S = cfg.story;
const segs = cfg.music.segments;
const grid = [...new Set([...cfg.beats, ...cfg.downbeats])].sort((a, b) => a - b);
const nearestBeat = (T: number) => grid.reduce((a, b) => (Math.abs(b - T) < Math.abs(a - T) ? b : a));
const firstLine = r.titles.cues[0].lineIn[0];
const sync = [
  { T: 0, event: 'Storm opens on the struggle', music: 'part 1 starts mid-bar (0.12 s fade-in)' },
  { T: firstLine, event: 'Hook: first line of text', music: 'first beat' },
  { T: S.slip, event: 'He slips: foot scrape and a gasp', music: 'downbeat' },
  { T: S.fallStart, event: 'The rock wins: it pushes him back down the slope', music: 'downbeat' },
  { T: S.edgeImpact, event: 'Rock slams to a stop at the cliff edge', music: 'downbeat' },
  { T: S.shots[3].start, event: 'Cut to the kneeling close-up; rain dies away; heartbeat', music: 'downbeat; low-pass closes (exhaustion)' },
  { T: S.ignite, event: 'He gathers himself (light cracks, aura)', music: 'downbeat; edit point: part 2 enters (0.25 s equal-power crossfade completes on the downbeat); low-pass fully open' },
  { T: S.flash, event: 'White flash: he rises; climax', music: 'climax entrance of the track (downbeat)' },
  { T: +(segs[1].at + (musicInfo.analysis.peaks.find((p: { time: number }) => p.time > segs[1].srcIn && p.time < segs[1].srcOut)?.time - segs[1].srcIn)).toFixed(3), event: 'Key word of the peak line turns gold', music: 'loudest moment of the cue' },
  { T: S.summitCut, event: 'White flash to the summit at dawn', music: 'downbeat' },
  { T: cfg.durationSec, event: 'End on the final message', music: 'downbeat and phrase boundary of the track (fade over the last 0.45 s)' },
].map((s) => ({ ...s, T: +s.T.toFixed(3), nearestBeat: nearestBeat(s.T), offsetMs: Math.round((s.T - nearestBeat(s.T)) * 1000) }));
const chosen = musicInfo.plan.candidates[musicInfo.plan.chosenIndex];
const cueSheet = {
  title: 'Stronger (remaster): music cue sheet',
  durationSec: cfg.durationSec,
  fps,
  track: { ...musicInfo.track, note: 'Supplied by the user; not stored in the repository.' },
  analysis: {
    method: 'librosa beat tracking with tempo curve, downbeat phase from bar-level onset accents, sections and phrases from bar chroma/energy novelty, BS.1770 loudness curves (momentary and short-term), peaks, crescendos and climax entrances (tools/analyze_music.py)',
    tempo: musicInfo.analysis.tempo,
    meter: musicInfo.analysis.meter,
    dynamicRange: musicInfo.analysis.dynamicRange,
    sections: musicInfo.analysis.sections,
    crescendos: musicInfo.analysis.crescendos,
    climaxEntrances: musicInfo.plan.entrances,
    peaks: musicInfo.analysis.peaks,
  },
  sectionComparison: {
    storyTarget: musicInfo.plan.story,
    note: 'Each candidate puts a climax entrance of the track on the white flash and is scored on its energy against the story curve, the quiet at the kneel, the surge after the flash, the hook, the ending on a phrase boundary and (for edits) the harmonic match at the cut.',
    candidates: musicInfo.plan.candidates.map((c: Record<string, unknown>, i: number) => ({ rank: i + 1, ...c })),
    chosen: musicInfo.plan.chosenIndex + 1,
    why: 'Best score: strongest climax entrance in the track (prominence 13.4 LU) lands on the white flash, the quietest kneel (energy 0.07) against the loudest surge (1.0), and the cue ends exactly on a phrase boundary. Continuous windows that do this start in a loud section and cannot give the quiet breaking point.',
  },
  edit: {
    parts: segs.map((s, i) => ({ part: i + 1, sourceIn: s.srcIn, sourceOut: s.srcOut, at: s.at, until: i + 1 < segs.length ? segs[i + 1].at : cfg.durationSec })),
    crossfade: { type: 'equal-power', seconds: cfg.music.crossfadeSec, completesOn: segs[1].at, note: 'part 2 starts 0.25 s early so the new downbeat is clean; both cut points are downbeats (beat- and phrase-matched)' },
    fadeInSec: cfg.music.fadeInSec,
    fadeOut: { from: cfg.music.fadeOutStartSec, to: cfg.durationSec },
    lowPass: { closes: [S.shots[3].start, S.shots[3].start + 0.45], minHz: musicCutoff(S.shots[3].start + 1, cfg), opensUntil: S.ignite, note: 'the world closes in at the edge and opens as he gathers himself; no time-stretch or speed change anywhere' },
    chosenScore: chosen?.score,
  },
  beats: cfg.beats,
  downbeats: cfg.downbeats,
  syncPoints: sync,
  titles: r.titles.cues.map((c) => ({ id: c.id, role: c.role, lines: c.lines, highlight: c.highlight, lineIn: c.lineIn, emphasisOnBeat: c.emphasisAt, out: Number.isFinite(c.out) ? c.out : cfg.durationSec })),
  soundDesign: snd.cues,
  mix: {
    stemLoudness: snd.stemLoudness,
    masterGainDb: +snd.gainDb.toFixed(2),
    limiterMaxReductionDb: +snd.maxLimitDb.toFixed(2),
    integratedLufs: +snd.report.integratedLufs.toFixed(2),
    truePeakDbtp: +snd.report.truePeakDbtp.toFixed(2),
    lraLu: +snd.report.lra.toFixed(1),
  },
};
fs.writeFileSync(path.join(outDir, '04_Music_Cue_Sheet.json'), JSON.stringify(cueSheet, null, 1), 'utf8');

// ---- 5. QC data
const fine = new Performance(cfg, cfg.fps * 4);
const motion = remasterMotionQc(cfg, r.perf, fine);
fs.writeFileSync(path.join(outDir, 'qc', 'motion.json'), JSON.stringify(motion, null, 1));
fs.writeFileSync(
  path.join(outDir, 'qc', 'titles.json'),
  JSON.stringify(
    {
      safeArea: { top: 250, bottom: 1440, left: 90, right: 930 },
      titles: r.titles.laid.map((l) => ({ id: l.cue.id, lines: l.cue.lines, sizePx: l.size, top: Math.round(l.top), height: l.height, widths: l.widths.map(Math.round), placement: l.placement, clearanceToSubjectPx: Math.round(l.clearancePx) })),
      subjects: r.cams.map((c) => [Math.round(c.subject.x0), Math.round(c.subject.y0), Math.round(c.subject.x1), Math.round(c.subject.y1)]),
    },
    null,
    1,
  ),
);
fs.writeFileSync(path.join(outDir, 'qc', 'sound.json'), JSON.stringify({ ...cueSheet.mix, momentary: snd.report.momentary.filter((_, i) => i % 2 === 0) }, null, 1));
log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${outDir}`);
