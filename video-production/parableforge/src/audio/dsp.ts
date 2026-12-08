// Small DSP toolkit for the procedural audio engine: oscillators, noise, RBJ biquads,
// envelopes, a Freeverb-style reverb and mixing helpers. Everything is deterministic: the
// same seed gives the same samples.

export const SR = 48000;

export type Mono = Float32Array;
export interface Stereo {
  L: Float32Array;
  R: Float32Array;
}

export const secs = (s: number): number => Math.max(0, Math.round(s * SR));
export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => 20 * Math.log10(Math.max(Math.abs(g), 1e-12));
export const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

export function stereo(n: number): Stereo {
  return { L: new Float32Array(n), R: new Float32Array(n) };
}

/** Seeded random numbers (mulberry32). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)];
  }
  /** Standard normal (Box-Muller). */
  normal(): number {
    const u = Math.max(1e-12, this.next());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
  }
}

// ---------------------------------------------------------------- noise

export function white(n: number, rng: Rng): Mono {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rng.next() * 2 - 1;
  return x;
}

/** Pink noise (Paul Kellet's refined filter), about unit peak. */
export function pink(n: number, rng: Rng): Mono {
  const x = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rng.next() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    x[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return x;
}

/** Brown (red) noise: leaky integrated white noise, about unit peak. */
export function brown(n: number, rng: Rng): Mono {
  const x = new Float32Array(n);
  let v = 0;
  for (let i = 0; i < n; i++) {
    v = (v + 0.02 * (rng.next() * 2 - 1)) / 1.02;
    x[i] = v * 3.5;
  }
  return x;
}

// ---------------------------------------------------------------- oscillators

type Freq = number | ((t: number) => number);
const freqAt = (f: Freq, t: number) => (typeof f === 'number' ? f : f(t));

/** Band-limited wavetable from harmonic amplitudes (index 0 = fundamental). */
export function wavetable(harmonics: number[], size = 4096): Float32Array {
  const tb = new Float32Array(size + 1);
  for (let k = 0; k < harmonics.length; k++) {
    const a = harmonics[k];
    if (!a) continue;
    for (let i = 0; i < size; i++) tb[i] += a * Math.sin((2 * Math.PI * (k + 1) * i) / size);
  }
  let peak = 0;
  for (let i = 0; i < size; i++) peak = Math.max(peak, Math.abs(tb[i]));
  for (let i = 0; i < size; i++) tb[i] /= peak || 1;
  tb[size] = tb[0];
  return tb;
}

export const TABLES = {
  sine: wavetable([1]),
  /** Soft saw: 12 harmonics, 1/k. */
  saw: wavetable(Array.from({ length: 12 }, (_, k) => 1 / (k + 1))),
  /** Hollow, clarinet-like: odd harmonics. */
  square: wavetable(Array.from({ length: 12 }, (_, k) => (k % 2 === 0 ? 1 / (k + 1) : 0))),
  /** Warm: first few harmonics only. */
  warm: wavetable([1, 0.5, 0.28, 0.14, 0.07]),
};

/** Wavetable oscillator. freq may vary over time (seconds -> Hz). */
export function osc(n: number, table: Float32Array, freq: Freq, phase0 = 0): Mono {
  const x = new Float32Array(n);
  const size = table.length - 1;
  let ph = phase0 * size;
  const constant = typeof freq === 'number';
  let inc = constant ? ((freq as number) * size) / SR : 0;
  for (let i = 0; i < n; i++) {
    if (!constant && (i & 31) === 0) inc = (freqAt(freq, i / SR) * size) / SR;
    const j = ph | 0;
    const fr = ph - j;
    x[i] = table[j] + (table[j + 1] - table[j]) * fr;
    ph += inc;
    if (ph >= size) ph -= size * Math.floor(ph / size);
  }
  return x;
}

export const sine = (n: number, freq: Freq, phase0 = 0): Mono => osc(n, TABLES.sine, freq, phase0);

// ---------------------------------------------------------------- filters

export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peak' | 'lowshelf' | 'highshelf';

interface Coefs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** RBJ audio-EQ-cookbook biquad coefficients, normalised by a0. */
export function biquadCoefs(type: FilterType, f0: number, Q = 0.7071, gainDb = 0): Coefs {
  const f = Math.min(Math.max(f0, 10), SR * 0.45);
  const w0 = (2 * Math.PI * f) / SR;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Q);
  const A = Math.pow(10, gainDb / 40);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  switch (type) {
    case 'lowpass':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'bandpass': // constant 0 dB peak gain
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1; b1 = -2 * cos; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'peak':
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cos + s); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - s);
      a0 = A + 1 + (A - 1) * cos + s; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - s;
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
      a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
      break;
    }
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Filter x in place with a fixed biquad. Returns x. */
export function filter(x: Mono, type: FilterType, f0: number, Q = 0.7071, gainDb = 0): Mono {
  const c = biquadCoefs(type, f0, Q, gainDb);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
  return x;
}

/** Filter x in place with a cutoff that moves over time (seconds -> Hz). */
export function filterSweep(x: Mono, type: FilterType, f0: (t: number) => number, Q = 0.7071, gainDb = 0): Mono {
  let c = biquadCoefs(type, f0(0), Q, gainDb);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    if ((i & 31) === 0) c = biquadCoefs(type, f0(i / SR), Q, gainDb);
    const x0 = x[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
  return x;
}

/** One-pole lowpass smoothing, in place. */
export function onePole(x: Mono, cutoff: number): Mono {
  const a = Math.exp((-2 * Math.PI * cutoff) / SR);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y = (1 - a) * x[i] + a * y;
    x[i] = y;
  }
  return x;
}

// ---------------------------------------------------------------- envelopes and shaping

/** Multiply x in place by env(t), t in seconds from the start of x. */
export function applyEnv(x: Mono, env: (t: number) => number): Mono {
  for (let i = 0; i < x.length; i++) x[i] *= env(i / SR);
  return x;
}

/** Attack (linear) then exponential decay with time constant tau. */
export const adEnv = (attack: number, tau: number) => (t: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / tau));

/** Attack, hold at 1, then release; total length len. */
export const arEnv = (attack: number, release: number, len: number) => (t: number) => {
  if (t < attack) return t / attack;
  if (t > len) return 0;
  if (t > len - release) return Math.max(0, (len - t) / release);
  return 1;
};

/** Fades at both ends, in place. */
export function fade(x: Mono, inSec: number, outSec: number): Mono {
  const a = secs(inSec);
  const b = secs(outSec);
  const n = x.length;
  for (let i = 0; i < Math.min(a, n); i++) x[i] *= i / a;
  for (let i = 0; i < Math.min(b, n); i++) x[n - 1 - i] *= i / b;
  return x;
}

export function scale(x: Mono, g: number): Mono {
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

export function tanhDrive(x: Mono, drive: number): Mono {
  const norm = Math.tanh(drive);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive) / norm;
  return x;
}

export function peak(x: Mono): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

export function normalizePeak(x: Mono, target = 1): Mono {
  const p = peak(x);
  return p > 0 ? scale(x, target / p) : x;
}

/** Sum several mono buffers into a new one, each with its own offset (samples) and gain. */
export function sum(n: number, parts: Array<{ x: Mono; at?: number; gain?: number }>): Mono {
  const out = new Float32Array(n);
  for (const p of parts) addInto(out, p.x, p.at ?? 0, p.gain ?? 1);
  return out;
}

export function addInto(dst: Mono, src: Mono, at = 0, gain = 1): void {
  const start = Math.max(0, at);
  const end = Math.min(dst.length, at + src.length);
  for (let i = start; i < end; i++) dst[i] += src[i - at] * gain;
}

/** Add a mono source into a stereo bus with an equal-power pan (-1 left .. +1 right). */
export function addMono(dst: Stereo, src: Mono, at = 0, gain = 1, pan = 0): void {
  const a = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  addInto(dst.L, src, at, gain * Math.cos(a));
  addInto(dst.R, src, at, gain * Math.sin(a));
}

export function addStereo(dst: Stereo, src: Stereo, at = 0, gain = 1): void {
  addInto(dst.L, src.L, at, gain);
  addInto(dst.R, src.R, at, gain);
}

// ---------------------------------------------------------------- reverb

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];

/** Freeverb-style reverb. Returns the wet signal only (stereo); mix it in with a gain. */
export function reverb(input: Stereo, opts: { room?: number; damp?: number; width?: number; preDelay?: number } = {}): Stereo {
  const room = opts.room ?? 0.82;
  const damp = opts.damp ?? 0.35;
  const width = opts.width ?? 1;
  const pre = secs(opts.preDelay ?? 0.02);
  const n = input.L.length;
  const k = SR / 44100;
  const out = stereo(n);
  const mono = new Float32Array(n);
  for (let i = pre; i < n; i++) mono[i] = (input.L[i - pre] + input.R[i - pre]) * 0.015;
  for (const [ch, spread] of [
    [out.L, 0],
    [out.R, 23],
  ] as const) {
    for (const d of COMBS) {
      const len = Math.round((d + spread) * k);
      const buf = new Float32Array(len);
      let idx = 0;
      let store = 0;
      for (let i = 0; i < n; i++) {
        const y = buf[idx];
        store = y * (1 - damp) + store * damp;
        buf[idx] = mono[i] + store * room;
        ch[i] += y;
        if (++idx >= len) idx = 0;
      }
    }
    for (const d of ALLPASSES) {
      const len = Math.round((d + spread) * k);
      const buf = new Float32Array(len);
      let idx = 0;
      for (let i = 0; i < n; i++) {
        const b = buf[idx];
        const x = ch[i];
        ch[i] = b - x;
        buf[idx] = x + b * 0.5;
        if (++idx >= len) idx = 0;
      }
    }
  }
  const w1 = width / 2 + 0.5;
  const w2 = (1 - width) / 2;
  for (let i = 0; i < n; i++) {
    const l = out.L[i];
    const r = out.R[i];
    out.L[i] = l * w1 + r * w2;
    out.R[i] = r * w1 + l * w2;
  }
  return out;
}

/** A mono buffer with a reverb tail, as stereo: dry plus wet. */
export function withReverb(x: Mono, wet: number, opts: Parameters<typeof reverb>[1] = {}, tailSec = 2): Stereo {
  const n = x.length + secs(tailSec);
  const dry = stereo(n);
  addMono(dry, x, 0, 1, 0);
  const w = reverb(dry, opts);
  const out = stereo(n);
  addStereo(out, dry, 0, 1 - wet * 0.4);
  addStereo(out, w, 0, wet);
  return out;
}
