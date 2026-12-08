// Synthesised voices used by the music, ambience and SFX generators.

import {
  adEnv,
  addInto,
  addMono,
  applyEnv,
  brown,
  filter,
  filterSweep,
  midiHz,
  type Mono,
  osc,
  pink,
  Rng,
  secs,
  SR,
  stereo,
  type Stereo,
  TABLES,
  tanhDrive,
  white,
} from './dsp.ts';

/** Add a decaying sinusoid into x (phasor recurrence, no per-sample sin()). */
function partial(x: Mono, freq: number, amp: number, tau: number, phase: number, offOrNull: number | null, relTau: number, from = 0) {
  if (freq <= 0 || freq >= SR * 0.45 || amp === 0) return;
  const w = (2 * Math.PI * freq) / SR;
  const c2 = 2 * Math.cos(w);
  let y1 = Math.sin(phase - w);
  let y2 = Math.sin(phase - 2 * w);
  let e = amp;
  const d = Math.exp(-1 / (tau * SR));
  const r = Math.exp(-1 / (relTau * SR));
  const off = offOrNull === null ? Infinity : offOrNull;
  for (let i = from; i < x.length; i++) {
    const y = c2 * y1 - y2;
    y2 = y1;
    y1 = y;
    x[i] += e * y;
    e *= i >= off ? d * r : d;
    if (e < 1e-5 * amp && i > off) break;
  }
}

/** Soft upright-piano note: inharmonic partials, two detuned strings, hammer noise. */
export function piano(midi: number, durSec: number, vel: number, rng: Rng): Mono {
  const f = midiHz(midi);
  const n = secs(durSec + 2.4);
  const x = new Float32Array(n);
  const B = 0.0003 * Math.sqrt(f / 261.6);
  const off = secs(durSec);
  const kMax = Math.max(1, Math.min(10, Math.floor(9000 / f)));
  const bright = 0.45 + 0.55 * vel;
  for (let k = 1; k <= kMax; k++) {
    const fk = f * k * Math.sqrt(1 + B * k * k);
    const amp = (k === 1 ? 1 : (0.62 * Math.pow(bright, k - 1)) / Math.pow(k, 1.1)) * vel;
    const tau = Math.max(0.18, (3.4 / (1 + 0.45 * (k - 1))) * Math.pow(261.6 / f, 0.45));
    for (const det of [-0.0006, 0.0006]) partial(x, fk * (1 + det), amp * 0.5, tau, rng.next() * 6.283, off, 0.22);
  }
  const a = secs(0.003);
  for (let i = 0; i < a; i++) x[i] *= i / a;
  const ham = filter(applyEnv(white(secs(0.025), rng), adEnv(0.0008, 0.005)), 'lowpass', 1600);
  addInto(x, ham, 0, 0.08 * vel);
  return x;
}

/** Glassy bell: inharmonic partials with long decay. */
export function bell(midi: number, vel: number, rng: Rng, lenSec = 3.5): Mono {
  const f = midiHz(midi);
  const x = new Float32Array(secs(lenSec));
  const ratios = [1, 2.0, 2.76, 4.07, 5.43];
  const amps = [1, 0.45, 0.35, 0.18, 0.12];
  const taus = [2.4, 1.4, 1.0, 0.6, 0.4];
  ratios.forEach((r, i) => {
    if (f * r < 9000) partial(x, f * r, amps[i] * vel, taus[i], rng.next() * 6.283, null, 1);
  });
  const a = secs(0.002);
  for (let i = 0; i < a; i++) x[i] *= i / a;
  return x;
}

/** Sustained pad chord: detuned wavetable voices, lowpassed, slow attack and release; stereo. */
export function pad(
  notes: number[],
  lenSec: number,
  rng: Rng,
  opts: { attack?: number; release?: number; cutoff?: number | ((t: number) => number); table?: Float32Array; detuneCents?: number; vibrato?: number; gain?: number } = {},
): Stereo {
  const n = secs(lenSec);
  const out = stereo(n);
  const attack = opts.attack ?? 1.2;
  const release = opts.release ?? 1.5;
  const table = opts.table ?? TABLES.saw;
  const det = opts.detuneCents ?? 9;
  const vib = opts.vibrato ?? 0.0018;
  const g = (opts.gain ?? 1) / Math.sqrt(notes.length * 3);
  notes.forEach((m, ni) => {
    const f = midiHz(m);
    [-1, 0, 1].forEach((v) => {
      const fv = f * Math.pow(2, (v * det) / 1200);
      const lfoRate = 4.6 + rng.next() * 1.2;
      const lfoPh = rng.next() * 6.283;
      const x = osc(n, table, (t) => fv * (1 + vib * Math.sin(2 * Math.PI * lfoRate * t + lfoPh)), rng.next());
      addMono(out, x, 0, g, v * 0.6 + (ni % 2 ? 0.1 : -0.1));
    });
  });
  const cutoff = opts.cutoff ?? 1400;
  for (const ch of [out.L, out.R]) {
    if (typeof cutoff === 'number') filter(ch, 'lowpass', cutoff, 0.6);
    else filterSweep(ch, 'lowpass', cutoff, 0.6);
    applyEnv(ch, (t) => Math.min(1, t / attack) * Math.min(1, Math.max(0, (lenSec - t) / release)));
  }
  return out;
}

/** Low drone with a slow swell. */
export function drone(midiRoot: number, lenSec: number, rng: Rng): Mono {
  const n = secs(lenSec);
  const f = midiHz(midiRoot);
  const x = osc(n, TABLES.warm, (t) => f * (1 + 0.002 * Math.sin(2 * Math.PI * 0.13 * t)));
  const fifth = osc(n, TABLES.sine, f * 1.5, 0.3);
  const nz = filter(brown(n, rng), 'lowpass', 160);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    x[i] = (x[i] * 0.7 + fifth[i] * 0.25 + nz[i] * 0.35) * (0.75 + 0.25 * Math.sin(2 * Math.PI * 0.09 * t + 1));
  }
  return applyEnv(x, (t) => Math.min(1, t / 1.5) * Math.min(1, Math.max(0, (lenSec - t) / 0.8)));
}

/** One low thump with a falling pitch. */
export function thump(rng: Rng, hi = 64, lo = 38, tau = 0.07, len = 0.35): Mono {
  const n = secs(len);
  const x = osc(n, TABLES.sine, (t) => lo + (hi - lo) * Math.exp(-t / 0.045));
  applyEnv(x, adEnv(0.004, tau));
  const click = filter(applyEnv(white(secs(0.03), rng), adEnv(0.0005, 0.006)), 'lowpass', 420);
  addInto(x, click, 0, 0.35);
  return x;
}

/** Lub-dub heartbeat; the second beat lands 18% of a period after the first (as the visual pulse). */
export function heartbeat(rng: Rng, periodSec = 1.0): Mono {
  const n = secs(periodSec * 0.18 + 0.5);
  const x = new Float32Array(n);
  addInto(x, thump(rng, 66, 40, 0.075), 0, 1);
  addInto(x, thump(rng, 72, 44, 0.06), secs(periodSec * 0.18), 0.72);
  return tanhDrive(x, 1.4);
}

/** Cinematic boom: falling sub, body noise and a short crack. */
export function boom(rng: Rng, size = 1): Mono {
  const n = secs(3.2);
  const sub = osc(n, TABLES.sine, (t) => 27 + 75 * Math.exp(-t / 0.11));
  applyEnv(sub, adEnv(0.002, 0.75 * size));
  const body = filter(brown(n, rng), 'lowpass', 190);
  applyEnv(body, adEnv(0.003, 0.4 * size));
  const crack = filter(white(secs(0.2), rng), 'bandpass', 2400, 0.8);
  applyEnv(crack, adEnv(0.0005, 0.028));
  const x = new Float32Array(n);
  addInto(x, sub, 0, 1);
  addInto(x, body, 0, 0.9);
  addInto(x, crack, 0, 0.35);
  return tanhDrive(x, 1.6);
}

/** Noise riser that ends abruptly. */
export function riser(lenSec: number, rng: Rng): Mono {
  const n = secs(lenSec);
  const nz = filterSweep(white(n, rng), 'bandpass', (t) => 260 * Math.pow(6500 / 260, Math.min(1, t / lenSec)), 1.4);
  const tone = osc(n, TABLES.saw, (t) => 160 * Math.pow(4, t / lenSec));
  filter(tone, 'lowpass', 2500);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    x[i] = (nz[i] * 1.6 + tone[i] * 0.12) * Math.pow(p, 2.2);
  }
  const f = secs(0.012);
  for (let i = 0; i < f; i++) x[n - 1 - i] *= i / f;
  return x;
}

/** Air whoosh: band-passed noise sweeping up and down. */
export function whoosh(rng: Rng, lenSec = 0.75): Mono {
  const n = secs(lenSec);
  const x = filterSweep(pink(n, rng), 'bandpass', (t) => 350 + 2200 * Math.sin(Math.PI * Math.min(1, t / lenSec)), 1.1);
  return applyEnv(x, (t) => Math.pow(Math.sin(Math.PI * Math.min(1, t / lenSec)), 2) * 2.4);
}

/** Thunder: a crack followed by a long uneven rumble. */
export function thunder(rng: Rng, lenSec = 4): Mono {
  const n = secs(lenSec);
  const crack = filter(white(secs(0.35), rng), 'highpass', 900);
  applyEnv(crack, adEnv(0.002, 0.06));
  const rumble = filter(brown(n, rng), 'lowpass', 210);
  const lfo = filter(white(n, rng), 'lowpass', 3);
  let lp = 0;
  for (let i = 0; i < n; i++) lp = Math.max(lp, Math.abs(lfo[i]));
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    rumble[i] *= (0.45 + (0.55 * Math.abs(lfo[i])) / (lp || 1)) * (t < 0.08 ? t / 0.08 : Math.exp(-(t - 0.08) / 1.3));
  }
  const x = new Float32Array(n);
  addInto(x, crack, 0, 0.6);
  addInto(x, rumble, secs(0.05), 1.6);
  return tanhDrive(x, 1.3);
}

/** Ceramic or metal clink: inharmonic partials with a fast decay. */
export function clink(base: number, rng: Rng, metal = false, vel = 1): Mono {
  const x = new Float32Array(secs(metal ? 0.9 : 0.5));
  const ratios = metal ? [1, 2.76, 5.4, 8.93] : [1, 2.32, 4.25, 6.63];
  const taus = metal ? [0.5, 0.3, 0.18, 0.1] : [0.16, 0.09, 0.05, 0.03];
  ratios.forEach((r, i) => {
    const f = base * r * (1 + (rng.next() - 0.5) * 0.01);
    if (f < 12000) partial(x, f, vel / (i + 1), taus[i], rng.next() * 6.28, null, 1);
  });
  const tick = filter(applyEnv(white(secs(0.01), rng), adEnv(0.0003, 0.002)), 'highpass', 2500);
  addInto(x, tick, 0, 0.3 * vel);
  return x;
}

/** Continuous rain bed with drops. */
export function rainBed(lenSec: number, rng: Rng, density = 1): Mono {
  const n = secs(lenSec);
  const x = filter(filter(pink(n, rng), 'highpass', 600), 'lowpass', 8500);
  const drops = Math.floor(lenSec * 70 * density);
  for (let k = 0; k < drops; k++) {
    const d = filter(applyEnv(white(secs(0.012), rng), adEnv(0.0004, 0.003)), 'bandpass', rng.range(1800, 6500), 2);
    addInto(x, d, Math.floor(rng.next() * n), rng.range(0.1, 0.45));
  }
  return x;
}

/** Wind with gusts. */
export function windBed(lenSec: number, rng: Rng, strength = 1): Mono {
  const n = secs(lenSec);
  const p1 = rng.next() * 6.28;
  const p2 = rng.next() * 6.28;
  const x = filterSweep(brown(n, rng), 'bandpass', (t) => 380 + 260 * Math.sin((2 * Math.PI * t) / 6.5 + p1) + 120 * Math.sin((2 * Math.PI * t) / 2.3 + p2), 0.9);
  return applyEnv(x, (t) => strength * 2.2 * (0.55 + 0.3 * Math.sin((2 * Math.PI * t) / 5.1 + p2) + 0.15 * Math.sin((2 * Math.PI * t) / 1.7 + p1)));
}

/** Short pulse-train rattle, like a needle or a loose panel. */
export function rattle(lenSec: number, rateHz: number, centerHz: number, rng: Rng): Mono {
  const n = secs(lenSec);
  const x = new Float32Array(n);
  const tick = filter(applyEnv(white(secs(0.012), rng), adEnv(0.0003, 0.0025)), 'bandpass', centerHz, 2.5);
  for (let t = 0; t < lenSec; t += 1 / (rateHz * (1 + (rng.next() - 0.5) * 0.08))) addInto(x, tick, secs(t), 0.6 + rng.next() * 0.4);
  return x;
}
