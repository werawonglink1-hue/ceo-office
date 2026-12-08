// Music cues, one per catalog id. A cue is rendered for a whole segment (consecutive shots
// that share the cue), so it plays through shot cuts without restarting.

import type { MUSIC } from '../catalog.ts';
import {
  addMono,
  addStereo,
  dbToGain,
  type Mono,
  Rng,
  reverb,
  secs,
  SR,
  stereo,
  type Stereo,
  TABLES,
} from './dsp.ts';
import { bell, boom, drone, heartbeat, pad, piano, riser, thump } from './instruments.ts';

export type MusicId = Exclude<(typeof MUSIC)[number], 'none'>;

export interface CueContext {
  seed: number;
  /** Heartbeat tempo, from a heartbeat_pulse effect if the shot has one. */
  bpm?: number;
  /** Cue time of the first heartbeat, aligned with the visual pulse. */
  beatAt?: number;
  /** Cue time of the main hit (the title slam). */
  hitAt?: number;
}

// Chords as MIDI notes.
const Am = [57, 60, 64];
const F = [53, 57, 60];
const C = [48, 55, 64];
const G = [55, 59, 62];

function wet(dry: Stereo, amount: number, room = 0.86, damp = 0.4): Stereo {
  const w = reverb(dry, { room, damp, preDelay: 0.03 });
  const out = stereo(dry.L.length);
  addStereo(out, dry, 0, 1 - amount * 0.35);
  addStereo(out, w, 0, amount);
  return out;
}

function note(out: Stereo, x: Mono, at: number, gain: number, pan: number) {
  if (at >= out.L.length) return;
  addMono(out, x, at, gain, pan);
}

const CUES: Record<MusicId, (len: number, rng: Rng, ctx: CueContext) => Stereo> = {
  sparse_piano: (len, rng) => {
    const out = stereo(secs(len + 3));
    const prog = [Am, F, C, G];
    const step = 2.4;
    for (let k = 0, t = 0.15; t < len; k++, t += step) {
      const ch = prog[k % prog.length];
      note(out, piano(ch[0] - 12, 2.2, 0.42, rng), secs(t), 0.9, -0.15);
      note(out, piano(rng.pick(ch) + 12, 1.2, rng.range(0.32, 0.45), rng), secs(t + 0.8), 0.7, 0.2);
      if (rng.next() < 0.7) note(out, piano(rng.pick(ch) + 12, 1.2, rng.range(0.28, 0.4), rng), secs(t + 1.6), 0.6, 0.25);
    }
    return wet(out, 0.5);
  },
  soft_piano: (len, rng) => {
    const out = stereo(secs(len + 3));
    const prog = [
      [53, 57, 60, 65],
      [52, 55, 60, 64],
      [50, 57, 62, 65],
      [46, 53, 58, 62],
    ];
    const step = 1.7;
    for (let k = 0, t = 0.05; t < len; k++, t += step) {
      const ch = prog[k % prog.length];
      note(out, piano(ch[0] - 12, 1.8, 0.4, rng), secs(t), 0.85, -0.2);
      ch.slice(1).forEach((m, i) => note(out, piano(m, 1.2, 0.33 + i * 0.03, rng), secs(t + 0.28 * (i + 1)), 0.6, 0.1 * i));
      note(out, piano(ch[3] + 12, 1.4, 0.36, rng), secs(t + 1.2), 0.5, 0.3);
    }
    addStereo(out, pad([53, 60, 65, 69], len + 1, rng, { attack: 1.5, release: 1.2, cutoff: 900, table: TABLES.warm, gain: 0.25 }), 0, 1);
    return wet(out, 0.45);
  },
  silence_then_soft_chord: (len, rng) => {
    const out = stereo(secs(len + 4));
    const at = len * 0.55;
    [48, 55, 60, 64, 67, 74].forEach((m, i) => note(out, piano(m, len - at, 0.38 + (i === 5 ? 0.05 : 0), rng), secs(at + i * 0.045), 0.6, -0.3 + i * 0.12));
    addStereo(out, pad([60, 64, 67, 72], len - at + 1.5, rng, { attack: 1.4, release: 1.4, cutoff: 1100, table: TABLES.warm, gain: 0.3 }), secs(at), 1);
    note(out, bell(76, 0.22, rng), secs(at + 0.9), 0.5, 0.35);
    return wet(out, 0.5);
  },
  flashback_pad: (len, rng) => {
    const out = stereo(secs(len + 3));
    const half = len / 2;
    addStereo(out, pad([57, 60, 64, 69], half + 1.2, rng, { attack: 1.0, release: 1.2, cutoff: (t) => 750 + 250 * Math.sin(t * 0.9), vibrato: 0.004, gain: 0.55 }), 0, 1);
    addStereo(out, pad([52, 59, 64, 67], len - half + 0.6, rng, { attack: 1.2, release: 1.5, cutoff: (t) => 750 + 250 * Math.sin(t * 0.9 + 1), vibrato: 0.004, gain: 0.55 }), secs(half - 0.6), 1);
    for (let t = 0.6; t < len - 0.5; t += 2.2) note(out, bell(rng.pick([76, 81, 84, 79]), 0.22, rng), secs(t), 0.5, rng.range(-0.5, 0.5));
    return wet(out, 0.6, 0.9, 0.55);
  },
  low_drone_heartbeat: (len, rng) => {
    const out = stereo(secs(len + 1));
    addMono(out, drone(33, len + 0.5, rng), 0, 0.5, 0);
    for (let t = 0.2; t < len; t += 1.0) note(out, heartbeat(rng, 1.0), secs(t), 0.55, 0);
    return wet(out, 0.2);
  },
  heartbeat_only: (len, rng, ctx) => {
    const out = stereo(secs(len + 1));
    const period = 60 / (ctx.bpm ?? 60);
    for (let t = ctx.beatAt ?? 0.3; t < len; t += period) note(out, heartbeat(rng, period), secs(t), 0.8, 0);
    return wet(out, 0.15);
  },
  tension_pulse: (len, rng) => {
    const out = stereo(secs(len + 2));
    const beat = 60 / 112 / 2;
    let k = 0;
    for (let t = 0; t < len; t += beat, k++) {
      const n = secs(beat * 0.95);
      const p = t / len;
      const m = k % 8 === 6 ? 40 : 33;
      const x = new Float32Array(n);
      const f = 440 * Math.pow(2, (m - 69) / 12);
      const cut = 300 + (900 + 1800 * p) * (k % 4 === 0 ? 1 : 0.6);
      let ph = 0;
      let y = 0;
      for (let i = 0; i < n; i++) {
        const tt = i / SR;
        ph += f / SR;
        const saw = 2 * (ph - Math.floor(ph)) - 1;
        const fc = 120 + cut * Math.exp(-tt / 0.06);
        const a = Math.exp((-2 * Math.PI * fc) / SR);
        y = (1 - a) * saw + a * y;
        x[i] = y * Math.exp(-tt / 0.16);
      }
      note(out, x, secs(t), (0.35 + 0.35 * p) * (k % 4 === 0 ? 1.2 : 0.85), 0);
    }
    addStereo(out, pad([64, 69], len, rng, { attack: len * 0.5, release: 1, cutoff: 1600, gain: 0.25 }), 0, 1);
    for (let t = 0; t < len; t += beat * 8) note(out, thump(rng, 70, 42, 0.1, 0.4), secs(t), 0.5, 0);
    return wet(out, 0.3);
  },
  epic_rise: (len, rng) => {
    const out = stereo(secs(len + 1));
    const prog = [
      [45, 57, 60, 64],
      [41, 57, 60, 65],
      [48, 55, 60, 64],
      [43, 55, 59, 62],
    ];
    const seg = len / prog.length;
    prog.forEach((ch, i) => {
      const t0 = i * seg;
      const cut = (t: number) => 700 + 3200 * Math.min(1, (t0 + t) / len);
      addStereo(out, pad(ch, seg + 0.4, rng, { attack: 0.25, release: 0.3, cutoff: cut, gain: 0.7 + 0.15 * i }), secs(t0), 1);
      addStereo(out, pad(ch.slice(1).map((m) => m + 12), seg + 0.4, rng, { attack: 0.4, release: 0.3, cutoff: 2500, table: TABLES.square, gain: 0.2 * i }), secs(t0), 1);
      note(out, boom(rng, 0.5), secs(t0), 0.35, 0);
    });
    // Drum hits that speed up toward the end.
    for (let t = len * 0.45, gap = 0.5; t < len - 0.7; t += gap, gap = Math.max(0.12, gap * 0.82)) note(out, thump(rng, 90, 50, 0.08, 0.4), secs(t), 0.55, 0);
    const r = riser(Math.min(2.2, len * 0.4), rng);
    note(out, r, secs(len - 0.6 - r.length / SR), 0.25, 0);
    // Cut to silence just before the peak.
    const s0 = secs(len - 0.6);
    for (const ch of [out.L, out.R]) for (let i = s0; i < ch.length; i++) ch[i] *= Math.max(0, 1 - (i - s0) / secs(0.08));
    return wet(out, 0.25);
  },
  impact_boom: (len, rng, ctx) => {
    const out = stereo(secs(len + 3));
    const at = ctx.hitAt ?? 0;
    const ch = [48, 55, 60, 64, 67, 72];
    ch.forEach((m, i) => note(out, piano(m, 0.6, 0.85, rng), secs(at + i * 0.008), 0.5, -0.3 + i * 0.12));
    addStereo(out, pad(ch, Math.max(0.5, len - at) + 1.5, rng, { attack: 0.02, release: 1.5, cutoff: 2600, gain: 0.8 }), secs(at), 1);
    note(out, boom(rng, 1.2), secs(at), 0.6, 0);
    [84, 88, 91, 96].forEach((m, i) => note(out, bell(m, 0.25, rng), secs(at + 0.35 + i * 0.12), 0.45, -0.4 + i * 0.25));
    return wet(out, 0.4);
  },
  tail_pad: (len, rng) => {
    const out = stereo(secs(len + 2));
    addStereo(out, pad([48, 55, 62, 64], len + 0.8, rng, { attack: 0.5, release: 1.2, cutoff: 1000, table: TABLES.warm, gain: 0.5 }), 0, 1);
    return wet(out, 0.5);
  },
};

export function musicIds(): MusicId[] {
  return Object.keys(CUES) as MusicId[];
}

/** Level of each cue in the mix. */
export const MUSIC_LEVEL_DB: Record<MusicId, number> = {
  sparse_piano: -8,
  soft_piano: -9,
  silence_then_soft_chord: -8,
  flashback_pad: -10,
  low_drone_heartbeat: -6,
  heartbeat_only: -8,
  tension_pulse: -7,
  epic_rise: -9,
  impact_boom: -7,
  tail_pad: -12,
};

/** Render a cue for a segment of lenSec seconds (the result is longer: it includes the tail). */
export function renderMusic(id: MusicId, lenSec: number, ctx: CueContext): Stereo {
  const gen = CUES[id];
  if (!gen) throw new Error(`Music "${id}" is not implemented`);
  const s = gen(lenSec, new Rng(ctx.seed), ctx);
  const g = dbToGain(MUSIC_LEVEL_DB[id]);
  for (let i = 0; i < s.L.length; i++) {
    s.L[i] *= g;
    s.R[i] *= g;
  }
  return s;
}

