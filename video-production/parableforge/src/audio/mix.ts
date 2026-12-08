// Builds the cue sheet from an episode (music and ambience segments, SFX events, the peak) and
// renders the stereo mix, normalised to the preset's loudness target.

import type { Episode, Shot } from '../schema.ts';
import type { Preset } from '../preset.ts';
import { hashString } from '../math.ts';
import { renderAmbience, AMBIENCE_LEVEL_DB, type AmbienceId } from './ambience.ts';
import { addInto, addStereo, dbToGain, filter, reverb, secs, SR, stereo, type Stereo } from './dsp.ts';
import { normalizeLoudness, type LoudnessReport } from './loudness.ts';
import { renderMusic, type CueContext, type MusicId } from './music.ts';
import { renderSfx, SFX_INFO, type SfxId } from './sfx.ts';

export interface Segment {
  kind: 'music' | 'ambience';
  id: string;
  start: number;
  end: number;
  shots: Shot[];
  fadeIn: number;
  fadeOut: number;
  ctx: CueContext;
}

export interface SfxEvent {
  id: SfxId;
  time: number;
  gainDb: number;
  shotId: string;
  seed: number;
}

export interface CueSheet {
  durationSec: number;
  music: Segment[];
  ambience: Segment[];
  sfx: SfxEvent[];
  /** The emotional peak (title slam or the chord after the silence), if the story has one. */
  peakSec: number | null;
}

/** Crossfade length by the transition into the next shot. */
const XFADE: Record<string, number> = { cut: 0.12, dissolve: 0.4, white_flash: 0.05, match_cut: 0.12 };

function segments(ep: Episode, kind: 'music' | 'ambience'): Segment[] {
  const out: Segment[] = [];
  for (const sh of ep.shots) {
    const id = kind === 'music' ? sh.audio.music : sh.audio.ambience;
    const last = out[out.length - 1];
    if (id === 'none') continue;
    if (last && last.id === id && Math.abs(last.end - sh.startSec) < 1e-6) {
      last.end = sh.startSec + sh.durationSec;
      last.shots.push(sh);
      continue;
    }
    out.push({
      kind,
      id,
      start: sh.startSec,
      end: sh.startSec + sh.durationSec,
      shots: [sh],
      fadeIn: sh.startSec === 0 ? 0.01 : XFADE[sh.transitionIn] ?? 0.12,
      fadeOut: 0.12,
      ctx: { seed: 0 },
    });
  }
  for (const s of out) {
    const next = ep.shots.find((sh) => Math.abs(sh.startSec - s.end) < 1e-6);
    s.fadeOut = next ? XFADE[next.transitionIn] ?? 0.12 : 0.15;
    s.ctx = { seed: hashString(`${ep.settings.seed}:${kind}:${s.id}:${s.start}`) };
    for (const sh of s.shots) {
      const hb = sh.vfx.find((v) => v.type === 'heartbeat_pulse');
      if (hb && s.ctx.bpm === undefined) {
        s.ctx.bpm = typeof hb.params.bpm === 'number' ? hb.params.bpm : 56;
        s.ctx.beatAt = sh.startSec - s.start + hb.at;
      }
      if (sh.text?.kind === 'title_slam' && s.ctx.hitAt === undefined) s.ctx.hitAt = sh.startSec - s.start + sh.text.at;
    }
  }
  return out;
}

export function peakTime(ep: Episode, music: Segment[] = segments(ep, 'music')): number | null {
  for (const sh of ep.shots) if (sh.text?.kind === 'title_slam') return sh.startSec + sh.text.at;
  const chord = music.find((s) => s.id === 'silence_then_soft_chord');
  if (chord) return chord.start + 0.55 * (chord.end - chord.start);
  return null;
}

export function buildCueSheet(ep: Episode): CueSheet {
  const music = segments(ep, 'music');
  const ambience = segments(ep, 'ambience');
  const sfx: SfxEvent[] = [];
  for (const sh of ep.shots)
    for (const c of sh.audio.sfx)
      sfx.push({ id: c.id, time: sh.startSec + c.at, gainDb: c.gainDb, shotId: sh.id, seed: hashString(`${ep.settings.seed}:${sh.id}:${c.id}:${c.at}`) });
  sfx.sort((a, b) => a.time - b.time);
  return { durationSec: ep.story.durationSec, music, ambience, sfx, peakSec: peakTime(ep, music) };
}

/** Gain automation for a segment: per-shot gain with short ramps, fades at both ends. */
function segmentGain(seg: Segment, levelDb: number): (t: number) => number {
  const ramp = 0.25;
  return (t: number) => {
    const T = seg.start + t;
    let db = levelDb;
    for (let i = 0; i < seg.shots.length; i++) {
      const sh = seg.shots[i];
      const g = seg.kind === 'music' ? sh.audio.musicGainDb : sh.audio.ambienceGainDb;
      const prev = i === 0 ? g : seg.kind === 'music' ? seg.shots[i - 1].audio.musicGainDb : seg.shots[i - 1].audio.ambienceGainDb;
      if (T >= sh.startSec - 1e-9) db = levelDb + (i > 0 ? prev + (g - prev) * Math.min(1, (T - sh.startSec) / ramp) : g);
    }
    let k = dbToGain(db);
    if (t < seg.fadeIn) k *= t / seg.fadeIn;
    const len = seg.end - seg.start;
    if (t > len) k *= Math.max(0, 1 - (t - len) / seg.fadeOut);
    return k;
  };
}

function placeSegment(bus: Stereo, seg: Segment, cue: Stereo, levelDb: number) {
  const gain = segmentGain(seg, levelDb);
  const at = secs(seg.start);
  const len = Math.min(cue.L.length, secs(seg.end - seg.start + seg.fadeOut));
  for (let i = 0; i < len; i++) {
    const j = at + i;
    if (j >= bus.L.length) break;
    const g = gain(i / SR);
    bus.L[j] += cue.L[i] * g;
    bus.R[j] += cue.R[i] * g;
  }
}

export interface MixResult {
  mix: Stereo;
  cues: CueSheet;
  report: LoudnessReport;
  gainDb: number;
  /** Pre-normalisation stems, for debugging. */
  stems: { music: Stereo; ambience: Stereo; sfx: Stereo };
}

export function renderMix(ep: Episode, preset: Preset): MixResult {
  const cues = buildCueSheet(ep);
  const n = secs(cues.durationSec);
  const music = stereo(n);
  const amb = stereo(n);
  const sfxDry = stereo(n);
  const sfxSend = stereo(n);

  for (const seg of cues.music) {
    const len = seg.end - seg.start;
    placeSegment(music, seg, renderMusic(seg.id as MusicId, len, seg.ctx), 0);
  }
  for (const seg of cues.ambience) {
    const len = seg.end - seg.start;
    placeSegment(amb, seg, renderAmbience(seg.id as AmbienceId, len + seg.fadeOut + 0.1, seg.ctx.seed), AMBIENCE_LEVEL_DB[seg.id as AmbienceId]);
  }

  // Silence before the peak: duck everything that is already playing when the peak lands.
  const P = cues.peakSec;
  const [dMin, dMax] = preset.audio.silence_before_peak_sec;
  const duckLen = Math.min(dMax, Math.max(dMin, 0.7));
  const duck = (T: number) => {
    if (P === null || ep.story.type !== 'struggle_rise') return 1;
    const a = P - duckLen;
    if (T < a - 0.08 || T >= P) return 1;
    const depth = dbToGain(-20);
    if (T < a) return 1 - (1 - depth) * ((T - (a - 0.08)) / 0.08);
    return depth;
  };

  for (const e of cues.sfx) {
    const info = SFX_INFO[e.id];
    const x = renderSfx(e.id, e.seed);
    const g = dbToGain(info.levelDb + e.gainDb);
    const at = secs(e.time);
    const ducked = P !== null && e.time < P - 0.05;
    if (ducked) for (let i = 0; i < x.length; i++) x[i] *= duck(e.time + i / SR);
    const a = ((info.pan + 1) * Math.PI) / 4;
    addInto(sfxDry.L, x, at, g * Math.cos(a));
    addInto(sfxDry.R, x, at, g * Math.sin(a));
    addInto(sfxSend.L, x, at, g * info.reverb);
    addInto(sfxSend.R, x, at, g * info.reverb);
  }
  for (const bus of [music, amb])
    for (let i = 0; i < n; i++) {
      const k = duck(i / SR);
      bus.L[i] *= k;
      bus.R[i] *= k;
    }

  const mix = stereo(n);
  addStereo(mix, music);
  addStereo(mix, amb);
  addStereo(mix, sfxDry);
  addStereo(mix, reverb(sfxSend, { room: 0.78, damp: 0.45, preDelay: 0.015 }), 0, 0.9);
  // Remove sub-sonic rumble and DC, then fade the last frames so the loop point has no click.
  filter(mix.L, 'highpass', 24, 0.7);
  filter(mix.R, 'highpass', 24, 0.7);
  const tail = secs(0.12);
  for (let i = 0; i < tail; i++) {
    mix.L[n - 1 - i] *= i / tail;
    mix.R[n - 1 - i] *= i / tail;
  }
  const lo = preset.audio.loudness;
  const { gainDb, report } = normalizeLoudness(mix, lo.integrated_lufs, lo.true_peak_dbtp - 0.5);
  return { mix, cues, report, gainDb, stems: { music, ambience: amb, sfx: sfxDry } };
}
