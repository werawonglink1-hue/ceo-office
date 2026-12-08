// One generator per SFX id in the catalog. Each returns a mono buffer at about unit peak;
// the mixer sets the level. Same seed, same sound.

import type { SFX } from '../catalog.ts';
import {
  adEnv,
  addInto,
  applyEnv,
  brown,
  filter,
  filterSweep,
  type Mono,
  normalizePeak,
  osc,
  pink,
  Rng,
  secs,
  SR,
  TABLES,
  tanhDrive,
  white,
} from './dsp.ts';
import { boom, clink, heartbeat, rattle, riser, thump, thunder, whoosh } from './instruments.ts';

export type SfxId = (typeof SFX)[number];

export interface SfxInfo {
  /** Default level in dB before the cue's own gain. */
  levelDb: number;
  /** Stereo position, -1 left .. +1 right. */
  pan: number;
  /** Send to the reverb bus, 0..1. */
  reverb: number;
}

function bubbles(x: Mono, rng: Rng, count: number, span: number) {
  for (let k = 0; k < count; k++) {
    const len = rng.range(0.02, 0.05);
    const f0 = rng.range(350, 900);
    const b = osc(secs(len), TABLES.sine, (t) => f0 * (1 + (t / len) * 1.2));
    applyEnv(b, adEnv(0.002, len / 3));
    addInto(x, b, secs(rng.next() * span), rng.range(0.15, 0.35));
  }
}

const GEN: Record<SfxId, (rng: Rng) => Mono> = {
  dish_clink: (rng) => {
    const x = new Float32Array(secs(0.8));
    addInto(x, clink(1850, rng), 0, 1);
    addInto(x, clink(2350, rng, false, 0.7), secs(0.09), 1);
    const sw = filter(applyEnv(pink(secs(0.3), rng), adEnv(0.02, 0.08)), 'bandpass', 1200, 0.8);
    addInto(x, sw, secs(0.05), 0.4);
    return x;
  },
  water_splash: (rng) => {
    const n = secs(0.7);
    const x = filter(applyEnv(white(n, rng), adEnv(0.006, 0.12)), 'bandpass', 1300, 0.7);
    bubbles(x, rng, 9, 0.45);
    return x;
  },
  chair_scrape: (rng) => {
    const len = 0.5;
    const n = secs(len);
    const nz = filterSweep(white(n, rng), 'bandpass', (t) => 340 + 260 * (t / len), 7);
    // Stick-slip: rapid irregular pulses.
    let g = 0;
    for (let i = 0; i < n; i++) {
      if (i % 900 === 0) g = 0.4 + rng.next() * 0.6;
      nz[i] *= g;
    }
    return applyEnv(nz, (t) => Math.min(1, t / 0.04) * Math.min(1, (len - t) / 0.12) * 3);
  },
  bubble_pop: (rng) => {
    const x = osc(secs(0.12), TABLES.sine, (t) => 500 + 650 * Math.exp(-t / 0.02));
    applyEnv(x, adEnv(0.002, 0.035));
    addInto(x, filter(applyEnv(white(secs(0.01), rng), adEnv(0.0003, 0.002)), 'bandpass', 2000, 1), 0, 0.2);
    return x;
  },
  heartbeat: (rng) => heartbeat(rng, 1.0),
  paper_rustle: (rng) => {
    const n = secs(0.7);
    const x = new Float32Array(n);
    for (let k = 0; k < 9; k++) {
      const len = rng.range(0.03, 0.12);
      const b = filter(filter(applyEnv(white(secs(len), rng), (t) => Math.sin((Math.PI * t) / len)), 'highpass', 1800), 'lowpass', 9000);
      addInto(x, b, secs(rng.next() * 0.55), rng.range(0.3, 1));
    }
    return x;
  },
  coins: (rng) => {
    const x = new Float32Array(secs(1.2));
    for (let k = 0; k < 5; k++) addInto(x, clink(rng.range(2900, 4400), rng, true, rng.range(0.4, 1)), secs(k * 0.07 + rng.next() * 0.05), 1);
    return x;
  },
  tea_pour: (rng) => {
    const len = 1.6;
    const n = secs(len);
    const x = filter(filterSweep(pink(n, rng), 'bandpass', (t) => 650 + 700 * (t / len), 3), 'lowpass', 2600);
    const ph = rng.next() * 6.28;
    applyEnv(x, (t) => Math.min(1, t / 0.12) * Math.min(1, (len - t) / 0.2) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 11 * t + ph)) * 2);
    bubbles(x, rng, 6, len - 0.2);
    return x;
  },
  cup_set: (rng) => {
    const x = new Float32Array(secs(0.6));
    addInto(x, clink(1250, rng, false, 0.9), 0, 1);
    addInto(x, thump(rng, 160, 110, 0.03, 0.15), 0, 0.6);
    return x;
  },
  rock_scrape: (rng) => {
    const len = 0.9;
    const n = secs(len);
    const x = filter(white(n, rng), 'lowpass', 900);
    const b = filter(brown(n, rng), 'lowpass', 300);
    let g = 0;
    for (let i = 0; i < n; i++) {
      if (i % 600 === 0) g = rng.next() < 0.7 ? rng.range(0.3, 1) : 0.1;
      x[i] = (x[i] * g + b[i] * 0.5) * Math.min(1, (i / SR) / 0.05) * Math.min(1, (len - i / SR) / 0.25);
    }
    return x;
  },
  foot_slip: (rng) => {
    const x = new Float32Array(secs(0.6));
    const sc = filterSweep(white(secs(0.3), rng), 'bandpass', (t) => 1600 - 2600 * t, 2);
    applyEnv(sc, (t) => Math.min(1, t / 0.02) * Math.max(0, 1 - t / 0.3));
    addInto(x, sc, 0, 0.9);
    addInto(x, thump(rng, 110, 60, 0.05, 0.3), secs(0.24), 0.9);
    return x;
  },
  rock_crumble: (rng) => {
    const len = 1.6;
    const x = new Float32Array(secs(len + 0.3));
    for (let k = 0; k < 34; k++) {
      const at = Math.pow(rng.next(), 1.6) * len;
      const hit = filter(applyEnv(white(secs(0.06), rng), adEnv(0.001, 0.012)), 'lowpass', rng.range(300, 1600));
      addInto(x, hit, secs(at), rng.range(0.3, 1) * (1 - at / len / 1.4));
    }
    const rum = filter(brown(x.length, rng), 'lowpass', 120);
    addInto(x, applyEnv(rum, adEnv(0.05, 0.5)), 0, 0.8);
    return x;
  },
  boulder_roll: (rng) => {
    const len = 2.6;
    const n = secs(len);
    const x = filter(brown(n, rng), 'lowpass', 140);
    applyEnv(x, (t) => (0.6 + 0.4 * Math.sin(2 * Math.PI * 2.6 * t)) * Math.min(1, t / 0.2) * Math.min(1, (len - t) / 0.6) * 1.5);
    for (let t = 0.15; t < len - 0.3; t += rng.range(0.3, 0.5)) addInto(x, thump(rng, 90, 45, 0.06, 0.3), secs(t), 0.5);
    return x;
  },
  impact_boom: (rng) => boom(rng, 1),
  whoosh: (rng) => whoosh(rng, 0.75),
  thunder: (rng) => thunder(rng, 4),
  riser: (rng) => riser(2.0, rng),
  power_surge: (rng) => {
    const len = 1.7;
    const n = secs(len);
    const tone = osc(n, TABLES.saw, (t) => 55 * Math.pow(4.5, t / len));
    filterSweep(tone, 'lowpass', (t) => 200 + 3500 * (t / len), 2);
    const x = applyEnv(tone, (t) => Math.pow(Math.min(1, t / len), 1.5) * Math.min(1, (len - t) / 0.08));
    for (let k = 0; k < 40; k++) {
      const at = Math.pow(rng.next(), 0.6) * len;
      addInto(x, filter(applyEnv(white(secs(0.008), rng), adEnv(0.0002, 0.0015)), 'highpass', 3000), secs(at), rng.range(0.2, 0.6));
    }
    return tanhDrive(x, 1.5);
  },
  bus_brake: (rng) => {
    const len = 1.3;
    const n = secs(len);
    const hiss = filter(filter(white(n, rng), 'highpass', 2800), 'lowpass', 8000);
    applyEnv(hiss, (t) => (t < 0.05 ? t / 0.05 : Math.exp(-(t - 0.05) / 0.35)));
    const sq = osc(secs(0.7), TABLES.sine, (t) => 2350 * (1 + 0.01 * Math.sin(2 * Math.PI * 7 * t)));
    applyEnv(sq, (t) => Math.min(1, t / 0.1) * Math.max(0, 1 - t / 0.7) * 0.15);
    const x = new Float32Array(n);
    addInto(x, sq, 0, 1);
    addInto(x, hiss, secs(0.45), 0.8);
    return x;
  },
  sewing_burst: (rng) => {
    const len = 1.4;
    const n = secs(len);
    const x = rattle(len, 21, 3000, rng);
    const motor = osc(n, TABLES.saw, (t) => 105 + 18 * Math.min(1, t / 0.15));
    filter(motor, 'lowpass', 900);
    addInto(x, motor, 0, 0.25);
    return applyEnv(x, (t) => Math.min(1, t / 0.06) * Math.min(1, (len - t) / 0.1));
  },
};

export const SFX_INFO: Record<SfxId, SfxInfo> = {
  dish_clink: { levelDb: -14, pan: 0.45, reverb: 0.25 },
  water_splash: { levelDb: -18, pan: 0.45, reverb: 0.2 },
  chair_scrape: { levelDb: -16, pan: -0.35, reverb: 0.2 },
  bubble_pop: { levelDb: -20, pan: -0.2, reverb: 0.1 },
  heartbeat: { levelDb: -8, pan: 0, reverb: 0.15 },
  paper_rustle: { levelDb: -18, pan: 0.1, reverb: 0.15 },
  coins: { levelDb: -20, pan: 0.15, reverb: 0.25 },
  tea_pour: { levelDb: -15, pan: 0.15, reverb: 0.2 },
  cup_set: { levelDb: -15, pan: 0, reverb: 0.25 },
  rock_scrape: { levelDb: -13, pan: 0, reverb: 0.3 },
  foot_slip: { levelDb: -11, pan: 0, reverb: 0.3 },
  rock_crumble: { levelDb: -9, pan: -0.2, reverb: 0.35 },
  boulder_roll: { levelDb: -8, pan: 0, reverb: 0.3 },
  impact_boom: { levelDb: -4, pan: 0, reverb: 0.45 },
  whoosh: { levelDb: -12, pan: 0, reverb: 0.3 },
  thunder: { levelDb: -9, pan: -0.25, reverb: 0.4 },
  riser: { levelDb: -12, pan: 0, reverb: 0.3 },
  power_surge: { levelDb: -10, pan: 0, reverb: 0.35 },
  bus_brake: { levelDb: -20, pan: 0.3, reverb: 0.1 },
  sewing_burst: { levelDb: -15, pan: 0.2, reverb: 0.2 },
};

export function sfxIds(): SfxId[] {
  return Object.keys(GEN) as SfxId[];
}

export function renderSfx(id: SfxId, seed: number): Mono {
  const gen = GEN[id];
  if (!gen) throw new Error(`SFX "${id}" is not implemented`);
  return normalizePeak(gen(new Rng(seed)), 0.95);
}
