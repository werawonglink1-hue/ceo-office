// Sound for the remaster. The user's track is cut to the story: two beat-matched parts whose
// equal-power crossfade completes on the downbeat of the climax entrance. Under it, a sound
// design placed from the performance itself: every footstep, skid, regrip, breath and impact is
// an event of the animation, and the rock's rumble follows its speed and turn. Rain and wind
// follow the picture's weather. Mixed so the music leads, then brought to -14 LUFS integrated
// with true peaks under the ceiling.

import { execFileSync } from 'node:child_process';
import { renderAmbience } from '../audio/ambience.ts';
import {
  adEnv,
  addInto,
  addMono,
  addStereo,
  applyEnv,
  brown,
  dbToGain,
  filter,
  filterSweep,
  type Mono,
  osc,
  pink,
  reverb,
  Rng,
  secs,
  SR,
  type Stereo,
  stereo,
  TABLES,
  tanhDrive,
  white,
} from '../audio/dsp.ts';
import { boom, heartbeat, thump, whoosh } from '../audio/instruments.ts';
import { measureLoudness, normalizeLoudness, type LoudnessReport } from '../audio/loudness.ts';
import { renderSfx } from '../audio/sfx.ts';
import type { Episode, Vfx } from '../schema.ts';
import type { CamFrame } from './camera.ts';
import type { Pt } from '../render/rig.ts';
import type { PerfEvent, Performance, RemasterConfig } from './perform.ts';

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

export interface SoundCue {
  T: number;
  kind: string;
  detail?: string;
  gainDb?: number;
}

export interface SoundInput {
  cfg: RemasterConfig;
  perf: Performance;
  ep: Episode;
  cams: CamFrame[];
  musicFile: string;
  /** Rain strength (0..1) on screen at time T. */
  rainAt: (T: number) => number;
  targetLufs?: number;
  truePeakCeilingDb?: number;
}

export interface SoundResult {
  mix: Stereo;
  stems: { music: Stereo; ambience: Stereo; sfx: Stereo };
  cues: SoundCue[];
  report: LoudnessReport;
  /** Gain the master stage applied (dB). */
  gainDb: number;
  /** Loudness of each stem in the final balance (LUFS, before the master gain). */
  stemLoudness: Record<string, number>;
  /** How far the limiter had to pull the loudest peak down (dB). */
  maxLimitDb: number;
}

// ---------------------------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------------------------

/** Decode [start, start+dur) of an audio file to 48 kHz stereo float (sample-exact seek). */
export function decodeRange(file: string, start: number, dur: number): Stereo {
  const buf = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-ss', start.toFixed(6), '-t', dur.toFixed(6), '-f', 'f32le', '-ac', '2', '-ar', String(SR), 'pipe:1'],
    { maxBuffer: 1 << 29 },
  );
  const n = Math.floor(buf.length / 8);
  const s = stereo(n);
  for (let i = 0; i < n; i++) {
    s.L[i] = buf.readFloatLE(i * 8);
    s.R[i] = buf.readFloatLE(i * 8 + 4);
  }
  return s;
}

/** Cutoff of the music's low-pass: closes at the cut to the kneel, opens again into the climax. */
export function musicCutoff(T: number, cfg: RemasterConfig): number {
  const S = cfg.story;
  const close0 = S.shots[3].start;
  const close1 = close0 + 0.45;
  const open1 = S.ignite;
  const open0 = cfg.beats.filter((b) => b < open1 - 0.9).pop() ?? open1 - 1.15;
  const lo = 2800;
  const hi = 20000;
  const lerpLog = (a: number, b: number, u: number) => a * Math.pow(b / a, u);
  if (T < close0 || T >= open1) return hi;
  if (T < close1) return lerpLog(hi, lo, smooth((T - close0) / (close1 - close0)));
  if (T < open0) return lo;
  return lerpLog(lo, hi, Math.pow(clamp01((T - open0) / (open1 - open0)), 1.6));
}

export function editMusic(file: string, cfg: RemasterConfig): Stereo {
  const m = cfg.music;
  const D = cfg.durationSec;
  const N = secs(D);
  const out = stereo(N);
  const xf = m.crossfadeSec;
  m.segments.forEach((seg, i) => {
    // The incoming part starts early so its fade-in completes exactly on its first downbeat.
    const pre = i > 0 ? xf : 0;
    const next = m.segments[i + 1];
    const src = decodeRange(file, seg.srcIn - pre, seg.srcOut - seg.srcIn + pre);
    const j0 = Math.round((seg.at - pre) * SR);
    for (let k = 0; k < src.L.length; k++) {
      const j = j0 + k;
      if (j < 0 || j >= N) continue;
      const T = j / SR;
      let g = 1;
      if (pre > 0 && T < seg.at) g *= Math.sin((Math.PI / 2) * clamp01((T - (seg.at - pre)) / pre));
      if (next) {
        if (T >= next.at) break;
        if (T > next.at - xf) g *= Math.cos((Math.PI / 2) * clamp01((T - (next.at - xf)) / xf));
      }
      out.L[j] += src.L[k] * g;
      out.R[j] += src.R[k] * g;
    }
  });
  // The world closes in at the edge and opens again as he gathers himself.
  for (const ch of [out.L, out.R]) filterSweep(ch, 'lowpass', (t) => musicCutoff(t, cfg), 0.62);
  // Fades: a short one in (the cut starts mid-bar), and out over the phrase's last half-beat.
  const fin = secs(m.fadeInSec);
  const fo0 = Math.round(m.fadeOutStartSec * SR);
  for (let j = 0; j < N; j++) {
    let g = 1;
    if (j < fin) g = Math.sin((Math.PI / 2) * (j / fin)) ** 2;
    if (j >= fo0) g *= Math.cos((Math.PI / 2) * clamp01((j - fo0) / (N - fo0))) ** 2;
    out.L[j] *= g;
    out.R[j] *= g;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Sound design voices (mono, about unit peak; the caller sets the level)
// ---------------------------------------------------------------------------------------------

function grains(x: Mono, rng: Rng, count: number, span: number, lo: number, hi: number, gain: number) {
  for (let g = 0; g < count; g++) {
    const at = Math.pow(rng.next(), 1.4) * span;
    const len = 0.012 + rng.next() * 0.012;
    const grain = filter(applyEnv(white(secs(len), rng), adEnv(0.0004, 0.003 + rng.next() * 0.004)), 'bandpass', rng.range(lo, hi), 1.3);
    addInto(x, grain, secs(at), gain * rng.range(0.35, 1));
  }
}

/** A heavy, short uphill step on wet gravel. */
function footstep(rng: Rng, kind: 'walk' | 'back' | 'run' | 'lunge', wet: number): Mono {
  const x = new Float32Array(secs(0.45));
  const heavy = kind === 'lunge' ? 1.25 : kind === 'run' ? 0.8 : 1;
  addInto(x, thump(rng, 118 + rng.range(-12, 12), 58, kind === 'run' ? 0.028 : 0.04, 0.25), 0, 0.95 * heavy);
  grains(x, rng, kind === 'run' ? 6 : 9, kind === 'run' ? 0.05 : 0.08, 1300, 3800, 0.55);
  if (wet > 0.05) {
    const slap = filter(applyEnv(white(secs(0.14), rng), adEnv(0.002, 0.028)), 'bandpass', rng.range(2100, 3200), 0.8);
    addInto(x, slap, secs(0.003), 0.6 * wet);
  }
  return tanhDrive(x, 1.2);
}

/** Exhale (a strained push) or inhale, from shaped noise; effort adds a voiced grunt. */
function breath(rng: Rng, kind: 'in' | 'out', dur: number, effort: number, fatigue: number): Mono {
  const n = secs(dur + 0.05);
  const x = new Float32Array(n);
  const flutter = 5 + rng.next() * 4;
  if (kind === 'out') {
    const a = filter(pink(n, rng), 'bandpass', 820 + rng.range(-80, 80), 0.9);
    const b = filter(pink(n, rng), 'bandpass', 1500 + rng.range(-120, 120), 1.4);
    for (let i = 0; i < n; i++) x[i] = a[i] + 0.55 * b[i];
    filter(x, 'lowpass', 4200);
    applyEnv(x, (t) => {
      const att = t < 0.05 ? t / 0.05 : 1;
      const rel = Math.pow(clamp01(1 - (t - 0.05) / dur), 1.6);
      return att * rel * (1 - 0.25 * fatigue * (0.5 + 0.5 * Math.sin(2 * Math.PI * flutter * t)));
    });
    if (effort > 0.55) {
      const f0 = 104 + rng.range(-6, 10);
      const v = osc(secs(0.3), TABLES.saw, (t) => f0 * (1 - 0.08 * t));
      filter(v, 'lowpass', 650);
      filter(v, 'peak', 480, 1.4, 6);
      applyEnv(v, (t) => (t < 0.03 ? t / 0.03 : Math.exp(-(t - 0.03) / 0.09)));
      addInto(x, v, 0, 0.32 * clamp01((effort - 0.55) / 0.45));
    }
  } else {
    const a = pink(n, rng);
    filterSweep(a, 'bandpass', (t) => 1300 + 1000 * clamp01(t / dur), 1.0);
    for (let i = 0; i < n; i++) x[i] = a[i];
    filter(x, 'highpass', 500);
    applyEnv(x, (t) => {
      const u = t / dur;
      return u < 0.75 ? Math.pow(u / 0.75, 1.3) : clamp01((1 - u) / 0.25);
    });
  }
  return x;
}

/** Palm landing on the rock. */
function pat(rng: Rng): Mono {
  const x = new Float32Array(secs(0.15));
  addInto(x, thump(rng, 230, 150, 0.012, 0.1), 0, 0.8);
  addInto(x, filter(applyEnv(white(secs(0.03), rng), adEnv(0.0005, 0.006)), 'lowpass', 1600), 0, 0.5);
  return x;
}

/** Gravel giving way as the rock breaks free (or settles). */
function crunch(rng: Rng, size: number): Mono {
  const x = new Float32Array(secs(0.5));
  grains(x, rng, Math.round(8 + 10 * size), 0.16, 500, 2600, 0.8);
  addInto(x, thump(rng, 70, 40, 0.06, 0.35), 0, 0.6 * size);
  return x;
}

/** Short electric crackle for the lightning around him. */
function crackle(rng: Rng): Mono {
  const len = rng.range(0.06, 0.16);
  const x = new Float32Array(secs(len + 0.02));
  for (let t = 0; t < len; t += rng.range(0.004, 0.014)) {
    const tick = filter(applyEnv(white(secs(0.006), rng), adEnv(0.0002, 0.0012)), 'highpass', 2500);
    addInto(x, tick, secs(t), rng.range(0.3, 1));
  }
  return x;
}

/** A pebble ticking off rock as it falls into the abyss. */
function pebble(rng: Rng, far: number): Mono {
  const x = filter(applyEnv(white(secs(0.03), rng), adEnv(0.0003, 0.004)), 'bandpass', rng.range(2200, 4200), 2);
  return filter(x, 'lowpass', 6000 - 4200 * far);
}

// ---------------------------------------------------------------------------------------------
// The mix
// ---------------------------------------------------------------------------------------------

export function buildSound(I: SoundInput): SoundResult {
  const { cfg, perf, ep, cams } = I;
  const D = cfg.durationSec;
  const N = secs(D);
  const fps = cfg.fps;
  const frames = perf.frames;
  const S = cfg.story;
  const cues: SoundCue[] = [];
  const rng = new Rng(4242);
  const frameAt = (T: number) => Math.max(0, Math.min(frames.length - 1, Math.round(T * fps)));
  const camAt = (T: number) => cams[Math.max(0, Math.min(cams.length - 1, Math.round(T * fps)))];
  /** Pan from where the sound's source is on screen. */
  const panOf = (T: number, p?: Pt) => {
    if (!p) return 0;
    const c = camAt(T);
    const sx = (p.x - c.x) * c.zoom + 540;
    return Math.max(-0.75, Math.min(0.75, ((sx - 540) / 540) * 0.7));
  };
  const heroPan = (T: number) => panOf(T, frames[frameAt(T)].sk.hip);

  // ---- music
  const music = editMusic(I.musicFile, cfg);

  // ---- ambience: storm while it rains, wind on the bare ridge, dawn air at the summit
  const amb = stereo(N);
  const storm = renderAmbience('storm', D + 0.5, 101);
  const wind = renderAmbience('wind_light', D + 0.5, 102);
  const dawn = renderAmbience('dawn_air', D + 0.5, 103);
  const ctl = 200;
  const nc = Math.ceil(D * ctl) + 2;
  const rainC = new Float32Array(nc);
  let y = 0;
  for (let k = 0; k < nc; k++) {
    const T = k / ctl;
    const target = T < S.summitCut ? I.rainAt(T) : 0;
    // ~60 ms smoothing: weather changes at a cut, but never with a click.
    y += (target - y) * (1 - Math.exp(-1 / (0.06 * ctl)));
    rainC[k] = k === 0 ? target : y;
  }
  const kneel0 = S.shots[3].start;
  const windGain = (T: number) => (T < kneel0 || T >= S.summitCut ? 0 : 0.55 * smooth((T - kneel0) / 1.2) * (1 - 0.5 * smooth((T - S.ignite) / 1.5)));
  const dawnGain = (T: number) => (T < S.summitCut ? 0 : smooth((T - S.summitCut) / 0.8));
  for (let j = 0; j < N; j++) {
    const T = j / SR;
    const u = T * ctl;
    const k = Math.floor(u);
    const r = rainC[k] + (rainC[Math.min(nc - 1, k + 1)] - rainC[k]) * (u - k);
    const w = windGain(T);
    const d = dawnGain(T);
    amb.L[j] = storm.L[j] * r + wind.L[j] * w + dawn.L[j] * d;
    amb.R[j] = storm.R[j] * r + wind.R[j] * w + dawn.R[j] * d;
  }
  cues.push({ T: 0, kind: 'ambience', detail: 'storm bed (rain, wind, low rumble), level follows the rain on screen' });
  cues.push({ T: kneel0, kind: 'ambience', detail: 'rain thins out and stops; light wind on the ridge' });
  cues.push({ T: S.summitCut, kind: 'ambience', detail: 'dawn air at the summit' });

  // ---- sound design
  const sfx = stereo(N);
  const add = (T: number, x: Mono, gainDb: number, pan: number, kind: string, detail?: string, log = true) => {
    addMono(sfx, x, Math.round(T * SR), dbToGain(gainDb), pan);
    if (log) cues.push({ T: +T.toFixed(3), kind, detail, gainDb });
  };
  const evs = (kind: PerfEvent['kind']) => perf.events.filter((e) => e.kind === kind).sort((a, b) => a.T - b.T);

  // Footsteps
  for (const e of evs('footstep')) {
    const ph = frames[frameAt(e.T)].phase;
    const kind = ph === 'surge' || ph === 'rise' ? 'run' : ph === 'fall' || ph === 'impact' ? 'back' : 'walk';
    const k = e.strength ?? 0.7;
    add(e.T, footstep(rng, kind, I.rainAt(e.T)), -5 + 6 * Math.log10(k / 0.7), panOf(e.T, e.pos), 'footstep', `${e.foot ?? ''} ${kind}`);
  }
  // Slip: the sole scrapes, then a gasp.
  for (const e of evs('slip')) {
    add(e.T, renderSfx('foot_slip', 7), 0, panOf(e.T, e.pos), 'slip', 'foot scrapes on wet gravel');
    add(e.T + 0.06, breath(rng, 'in', 0.2, 0, 0), -8, heroPan(e.T), 'gasp');
  }
  // Skids: grit while a planted foot is dragged by the rock.
  {
    const env = new Float32Array(Math.ceil(D * fps) + 2);
    for (let f = 1; f < frames.length && f < env.length; f++) {
      let v = 0;
      for (const id of ['N', 'F'] as const) {
        if (frames[f].feet[id].mode !== 'skid') continue;
        const a = frames[f - 1].feet[id].support;
        const b = frames[f].feet[id].support;
        v = Math.max(v, Math.hypot(b.x - a.x, b.y - a.y) * fps);
      }
      env[f] = Math.min(1.2, Math.pow(v / 160, 0.7));
    }
    const tex = filter(white(N, rng), 'bandpass', 1150, 0.7);
    const low = filter(brown(N, rng), 'lowpass', 260);
    let gate = 1;
    const x = new Float32Array(N);
    for (let j = 0; j < N; j++) {
      if (j % 420 === 0) gate = rng.next() < 0.75 ? rng.range(0.4, 1) : 0.15;
      const u = (j / SR) * fps;
      const f = Math.floor(u);
      const a = env[Math.min(env.length - 1, f)] + (env[Math.min(env.length - 1, f + 1)] - env[Math.min(env.length - 1, f)]) * (u - f);
      x[j] = (tex[j] * gate * 0.9 + low[j] * 0.8) * a;
    }
    addMono(sfx, x, 0, dbToGain(-9), heroPan(S.fallStart + 2));
    for (const e of evs('skid_start')) cues.push({ T: +e.T.toFixed(3), kind: 'skid', detail: `${e.foot ?? ''} foot dragged down the slope` });
  }
  // The rock: rumble and grind with its speed, a knock each time a lump of it rolls under.
  {
    const nf = frames.length;
    const speed = new Float32Array(nf);
    for (let f = 0; f < nf; f++) speed[f] = Math.abs(frames[f].boulder.v);
    const rum = filter(filter(brown(N, rng), 'lowpass', 95), 'highpass', 28);
    const grind = filter(white(N, rng), 'bandpass', 620, 0.8);
    let pk = 0;
    for (let j = 0; j < N; j++) pk = Math.max(pk, Math.abs(rum[j]));
    const x = new Float32Array(N);
    let gate = 1;
    for (let j = 0; j < N; j++) {
      if (j % 300 === 0) gate = rng.next() < 0.7 ? rng.range(0.5, 1) : 0.2;
      const u = (j / SR) * fps;
      const f = Math.min(nf - 1, Math.floor(u));
      const v = speed[f] + (speed[Math.min(nf - 1, f + 1)] - speed[f]) * (u - f);
      const a = Math.min(1.3, Math.pow(v / 340, 0.8));
      const g = Math.min(1.2, Math.pow(v / 340, 0.6));
      x[j] = (rum[j] / (pk || 1)) * 1.1 * a + grind[j] * 0.5 * g * gate;
    }
    addMono(sfx, x, 0, dbToGain(-9), 0);
    const lump = (2 * Math.PI) / 16;
    let last = Math.floor(frames[0].boulder.rot / lump);
    for (let f = 1; f < Math.min(nf, Math.round(S.summitCut * fps)); f++) {
      const b = frames[f].boulder;
      const cur = Math.floor(b.rot / lump);
      if (cur !== last && speed[f] > 25) {
        const T = f / fps;
        add(T, thump(rng, 64, 36, 0.05, 0.3), -9 + 6 * Math.min(1, speed[f] / 300), panOf(T, { x: b.x, y: b.y }), 'rock_knock', undefined, false);
      }
      last = cur;
    }
    cues.push({ T: 0, kind: 'rock_rumble', detail: 'continuous rumble and grind driven by the rock speed; knocks as its lumps roll under' });
    for (const e of evs('boulder_start')) add(e.T, crunch(rng, 0.8), -6, panOf(e.T, frames[frameAt(e.T)].boulder), 'rock_breaks_free');
    for (const e of evs('boulder_stop')) if (e.T < S.summitCut) add(e.T, crunch(rng, 0.35), -13, panOf(e.T, frames[frameAt(e.T)].boulder), 'rock_settles', undefined, false);
  }
  // Hands re-gripping the rock.
  for (const e of evs('regrip')) add(e.T + 0.27, pat(rng), -15, heroPan(e.T), 'regrip', 'palm lands on the rock');
  // Breaths
  for (const e of [...evs('breath_in'), ...evs('breath_out')].sort((a, b) => a.T - b.T)) {
    const pf = frames[frameAt(e.T)];
    const out = e.kind === 'breath_out';
    const fat = pf.fatigue ?? 0;
    const dur = out ? 0.45 + 0.3 * fat : 0.38 + 0.12 * fat;
    const kneeling = pf.phase === 'kneel';
    const gain = (out ? -10 : -15) + 3 * fat + (kneeling ? 2 : 0);
    add(e.T, breath(rng, out ? 'out' : 'in', dur, pf.effort ?? 0, fat), gain, heroPan(e.T), out ? 'breath_out' : 'breath_in');
  }
  // Knee on the gravel.
  for (const e of evs('knee_down')) {
    const x = new Float32Array(secs(0.5));
    addInto(x, thump(rng, 88, 48, 0.06, 0.35), 0, 1);
    grains(x, rng, 10, 0.1, 700, 2600, 0.5);
    add(e.T, x, -3, panOf(e.T, e.pos), 'knee_down', 'knee drops onto the gravel');
  }
  // The rock hits the lip of the cliff; stones break off and fall into the abyss.
  for (const e of evs('edge_impact')) {
    const p = panOf(e.T, e.pos);
    add(e.T, boom(rng, 0.7), 0, p, 'edge_impact', 'rock slams to a stop at the cliff edge');
    add(e.T + 0.02, renderSfx('rock_crumble', 19), -4, p - 0.15, 'crumble', 'the lip crumbles');
    for (let k = 0; k < 11; k++) {
      const dt = 0.3 + Math.pow(k / 10, 1.3) * 1.9;
      const far = k / 10;
      add(e.T + dt, pebble(rng, far), -14 - 14 * far, -0.6, 'pebble', undefined, false);
    }
  }
  // Episode effects: thunder after the lightning, the heartbeat, the ignition and the cut to dawn.
  for (const sh of ep.shots) {
    for (const v of sh.vfx as Vfx[]) {
      const T0 = sh.startSec + v.at;
      if (v.type === 'sky_lightning') add(T0 + 0.32, renderSfx('thunder', Math.round(T0 * 100)), 0, -0.25, 'thunder', 'follows the lightning flash');
      if (v.type === 'heartbeat_pulse') {
        const bpm = typeof v.params.bpm === 'number' ? v.params.bpm : 56;
        const P = 60 / bpm;
        const end = T0 + (v.durationSec ?? 3);
        for (let T = T0, k = 0; T < end - 0.25; T += P, k++) add(T, heartbeat(rng, P), -7 + Math.min(3, k * 0.8), 0, 'heartbeat', `${bpm} bpm, in time with the visual pulse`);
      }
    }
  }
  {
    const fl = S.flash;
    add(fl - 2.0, renderSfx('riser', 23), -9, 0, 'riser', 'builds into the white flash');
    add(fl, renderSfx('impact_boom', 29), -1, 0, 'flash_impact', 'he rises; the music climax enters');
    for (let T = fl + 0.08; T < S.summitCut - 0.1; T += rng.range(0.18, 0.55)) add(T, crackle(rng), -17, heroPan(T) + rng.range(-0.2, 0.2), 'crackle', undefined, false);
    cues.push({ T: +(fl + 0.08).toFixed(3), kind: 'crackle', detail: 'electric crackles around him until the summit cut' });
    add(S.summitCut - 0.375, whoosh(rng, 0.75), -4, 0, 'whoosh', 'into the white flash to the summit');
  }
  // Outdoor space: one shared reverb for the whole sound design.
  const wet = reverb(sfx, { room: 0.78, damp: 0.45, width: 1, preDelay: 0.03 });
  addStereo(sfx, wet, 0, 0.35);

  // ---- balance: music leads; the weather sits well under it; the sound design in between.
  const seg = (s: Stereo, a: number, b: number): Stereo => ({ L: s.L.subarray(secs(a), secs(b)), R: s.R.subarray(secs(a), secs(b)) });
  const lm = measureLoudness(music).integratedLufs;
  const la = measureLoudness(seg(amb, 0.5, kneel0)).integratedLufs;
  const gA = dbToGain(lm - 13 - la);
  // The sound design's levels above are relative to each other; the bus sits 12.4 dB down for
  // music at -18 LUFS (about 10 LU under the music overall) and follows the track's level.
  const gS = dbToGain(lm + 18 - 12.4);
  const mix = stereo(N);
  for (let j = 0; j < N; j++) {
    amb.L[j] *= gA;
    amb.R[j] *= gA;
    sfx.L[j] *= gS;
    sfx.R[j] *= gS;
    mix.L[j] = music.L[j] + amb.L[j] + sfx.L[j];
    mix.R[j] = music.R[j] + amb.R[j] + sfx.R[j];
  }
  const stemLoudness = {
    music: +lm.toFixed(2),
    ambienceWhileRaining: +measureLoudness(seg(amb, 0.5, kneel0)).integratedLufs.toFixed(2),
    soundDesign: +measureLoudness(sfx).integratedLufs.toFixed(2),
    mixBeforeMaster: +measureLoudness(mix).integratedLufs.toFixed(2),
  };
  const pre: Stereo = { L: Float32Array.from(mix.L), R: Float32Array.from(mix.R) };
  const { gainDb, report } = normalizeLoudness(mix, I.targetLufs ?? -14, I.truePeakCeilingDb ?? -1.5);
  // Largest gain reduction the limiter applied, for the report.
  const g = dbToGain(gainDb);
  let maxLimitDb = 0;
  for (let j = 0; j < N; j++) {
    const a = Math.max(Math.abs(pre.L[j] * g), Math.abs(pre.R[j] * g));
    const b = Math.max(Math.abs(mix.L[j]), Math.abs(mix.R[j]));
    if (a > 0.05) maxLimitDb = Math.max(maxLimitDb, 20 * Math.log10(a / Math.max(b, 1e-9)));
  }
  cues.sort((a, b) => a.T - b.T);
  return { mix, stems: { music, ambience: amb, sfx }, cues, report, gainDb, stemLoudness, maxLimitDb };
}
