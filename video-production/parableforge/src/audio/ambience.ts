// Ambience beds, one per catalog id. Each returns stereo normalised to a reference RMS of
// -20 dBFS; the mixer sets the level.

import type { AMBIENCE } from '../catalog.ts';
import {
  adEnv,
  addInto,
  addMono,
  applyEnv,
  brown,
  dbToGain,
  filter,
  type Mono,
  osc,
  pink,
  Rng,
  secs,
  SR,
  stereo,
  type Stereo,
  TABLES,
  white,
} from './dsp.ts';
import { rainBed, rattle, windBed } from './instruments.ts';

export type AmbienceId = Exclude<(typeof AMBIENCE)[number], 'none'>;

function hum(len: number, f: number, partials: number[]): Mono {
  const n = secs(len);
  const x = new Float32Array(n);
  partials.forEach((a, k) => addInto(x, osc(n, TABLES.sine, f * (k + 1)), 0, a));
  return applyEnv(x, (t) => 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.21 * t));
}

/** The same noise recipe on both channels with different seeds, for width. */
function wide(len: number, rng: Rng, make: (n: number, r: Rng) => Mono, gain = 1): Stereo {
  const s = stereo(secs(len));
  addInto(s.L, make(s.L.length, new Rng(Math.floor(rng.next() * 1e9))), 0, gain);
  addInto(s.R, make(s.R.length, new Rng(Math.floor(rng.next() * 1e9))), 0, gain);
  return s;
}

function chirp(rng: Rng): Mono {
  const x = new Float32Array(secs(0.5));
  const reps = rng.int(2, 4);
  const f0 = rng.range(2600, 3400);
  for (let k = 0; k < reps; k++) {
    const len = rng.range(0.05, 0.09);
    const c = osc(secs(len), TABLES.sine, (t) => f0 * (1 + 0.45 * (t / len)));
    applyEnv(c, (t) => Math.sin((Math.PI * t) / len));
    addInto(x, c, secs(k * 0.11), 0.6);
  }
  return x;
}

const GEN: Record<AmbienceId, (len: number, rng: Rng) => Stereo> = {
  kitchen_night: (len, rng) => {
    const s = wide(len, rng, (n, r) => filter(filter(pink(n, r), 'lowpass', 1200), 'highpass', 140), 0.5);
    addMono(s, hum(len, 100, [0.06, 0.03, 0.015]), 0, 1, 0.3);
    for (let t = 0.37; t < len; t += 1) {
      const tick = filter(applyEnv(white(secs(0.01), rng), adEnv(0.0003, 0.0018)), 'bandpass', 3200, 3);
      addMono(s, tick, secs(t), 0.05, -0.5);
    }
    for (let t = 1.3; t < len; t += rng.range(3, 4.5)) {
      const d = osc(secs(0.05), TABLES.sine, (u) => 900 + 9000 * u);
      applyEnv(d, adEnv(0.002, 0.012));
      addMono(s, d, secs(t), 0.04, 0.5);
    }
    return s;
  },
  factory_room: (len, rng) => {
    const s = wide(len, rng, (n, r) => filter(pink(n, r), 'lowpass', 1500), 0.55);
    addMono(s, hum(len, 60, [0.04, 0.06, 0.02]), 0, 1, 0);
    const buzz = filter(osc(secs(len), TABLES.saw, 120), 'highpass', 1500);
    addMono(s, buzz, 0, 0.012, 0.2);
    for (let k = 0; k < Math.ceil(len * 0.9); k++) {
      const rl = rng.range(0.6, 1.8);
      const r = filter(rattle(rl, rng.range(17, 24), rng.range(1600, 2800), rng), 'lowpass', 3000);
      applyEnv(r, (t) => Math.min(1, t / 0.05) * Math.min(1, (rl - t) / 0.1));
      addMono(s, r, secs(rng.next() * Math.max(0.1, len - rl)), rng.range(0.05, 0.12), rng.range(-0.8, 0.8));
    }
    return s;
  },
  bus_interior: (len, rng) => {
    const s = wide(len, rng, (n, r) => filter(pink(n, r), 'lowpass', 700), 0.6);
    const n = secs(len);
    const eng = filter(brown(n, rng), 'lowpass', 130);
    const ph = rng.next() * 6;
    const tone = osc(n, TABLES.warm, (t) => 37 * (1 + 0.03 * Math.sin(2 * Math.PI * 0.18 * t + ph)));
    addMono(s, eng, 0, 0.9, 0);
    addMono(s, tone, 0, 0.35, 0);
    const rain = wide(len, rng, (m, r) => filter(rainBed(m / SR, r, 0.6), 'highpass', 1800), 0.25);
    addInto(s.L, rain.L);
    addInto(s.R, rain.R);
    for (let t = 0.8; t < len; t += rng.range(1.2, 2.6)) addMono(s, rattle(0.18, 30, 1200, rng), secs(t), 0.08, rng.range(-0.6, 0.6));
    return s;
  },
  quiet_room: (len, rng) => {
    const s = wide(len, rng, (n, r) => filter(filter(pink(n, r), 'lowpass', 900), 'highpass', 120), 0.6);
    const n = secs(len);
    const traffic = filter(filter(brown(n, rng), 'lowpass', 400), 'highpass', 60);
    const ph = rng.next() * 6;
    applyEnv(traffic, (t) => 0.25 + 0.2 * Math.sin((2 * Math.PI * t) / 6.5 + ph));
    addMono(s, traffic, 0, 0.6, 0.4);
    return s;
  },
  storm: (len, rng) => {
    const s = wide(len, rng, (n, r) => rainBed(n / SR, r, 1.3), 0.8);
    const w = wide(len, rng, (n, r) => windBed(n / SR, r, 1), 0.7);
    addInto(s.L, w.L);
    addInto(s.R, w.R);
    addMono(s, filter(filter(brown(secs(len), rng), 'lowpass', 90), 'highpass', 35), 0, 0.5, 0);
    return s;
  },
  wind_light: (len, rng) => wide(len, rng, (n, r) => windBed(n / SR, r, 0.6), 1),
  dawn_air: (len, rng) => {
    const s = wide(len, rng, (n, r) => windBed(n / SR, r, 0.35), 0.6);
    for (let t = 0.4; t < len; t += rng.range(0.9, 2.0)) addMono(s, chirp(rng), secs(t), 0.25, rng.range(-0.7, 0.7));
    return s;
  },
};

export function ambienceIds(): AmbienceId[] {
  return Object.keys(GEN) as AmbienceId[];
}

export function renderAmbience(id: AmbienceId, lenSec: number, seed: number): Stereo {
  const gen = GEN[id];
  if (!gen) throw new Error(`Ambience "${id}" is not implemented`);
  const s = gen(lenSec, new Rng(seed));
  // Normalise to -20 dBFS RMS so every bed sits at the same reference level.
  let sum = 0;
  for (let i = 0; i < s.L.length; i++) sum += s.L[i] * s.L[i] + s.R[i] * s.R[i];
  const rms = Math.sqrt(sum / (2 * Math.max(1, s.L.length)));
  const g = rms > 0 ? dbToGain(-20) / rms : 0;
  for (let i = 0; i < s.L.length; i++) {
    s.L[i] *= g;
    s.R[i] *= g;
  }
  return s;
}

/** Default level of each bed in the mix, relative to the -20 dBFS reference. */
export const AMBIENCE_LEVEL_DB: Record<AmbienceId, number> = {
  kitchen_night: -21,
  factory_room: -13,
  bus_interior: -13,
  quiet_room: -14,
  storm: -7,
  wind_light: -10,
  dawn_air: -12,
};

