// Loudness to ITU-R BS.1770-4 / EBU R128: K-weighting, gated integrated loudness, momentary
// loudness, loudness range and 4x-oversampled true peak; plus normalisation with a
// look-ahead true-peak limiter.

import { dbToGain, SR, type Stereo } from './dsp.ts';

// K-weighting coefficients for 48 kHz, from BS.1770-4.
const SHELF = { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] };
const HIGHPASS = { b: [1.0, -2.0, 1.0], a: [-1.99004745483398, 0.99007225036621] };

function biquad(x: Float32Array, c: { b: number[]; a: number[] }): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = c.b[0] * x0 + c.b[1] * x1 + c.b[2] * x2 - c.a[0] * y1 - c.a[1] * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    y[i] = y0;
  }
  return y;
}

function kWeighted(x: Float32Array): Float64Array {
  const s = biquad(x, SHELF);
  const f = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) f[i] = s[i];
  return biquad(f, HIGHPASS);
}

/** Squared K-weighted signal summed over channels, as a prefix sum for fast windows. */
function energyPrefix(s: Stereo): Float64Array {
  if (SR !== 48000) throw new Error('loudness: K-weighting coefficients are for 48 kHz');
  const l = kWeighted(s.L);
  const r = kWeighted(s.R);
  const p = new Float64Array(l.length + 1);
  for (let i = 0; i < l.length; i++) p[i + 1] = p[i] + l[i] * l[i] + r[i] * r[i];
  return p;
}

const lufs = (meanSquare: number) => -0.691 + 10 * Math.log10(Math.max(meanSquare, 1e-20));

function windowEnergy(p: Float64Array, start: number, len: number): number {
  const a = Math.max(0, start);
  const b = Math.min(p.length - 1, start + len);
  return b > a ? (p[b] - p[a]) / len : 0;
}

export interface LoudnessReport {
  integratedLufs: number;
  truePeakDbtp: number;
  lra: number;
  /** Momentary loudness (400 ms) every 100 ms, as [time in seconds, LUFS] (time = window end). */
  momentary: Array<[number, number]>;
}

function gatedMean(blocks: number[], relGateLu: number): number {
  const abs = blocks.filter((z) => lufs(z) > -70);
  if (abs.length === 0) return -Infinity;
  const rel = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - relGateLu;
  const kept = abs.filter((z) => lufs(z) > rel);
  return kept.length ? lufs(kept.reduce((a, b) => a + b, 0) / kept.length) : -Infinity;
}

export function measureLoudness(s: Stereo): LoudnessReport {
  const p = energyPrefix(s);
  const n = s.L.length;
  const hop = SR / 10;
  const m = (SR * 4) / 10;
  const blocks: number[] = [];
  const momentary: Array<[number, number]> = [];
  for (let start = 0; start + m <= n; start += hop) {
    const z = windowEnergy(p, start, m);
    blocks.push(z);
    momentary.push([(start + m) / SR, lufs(z)]);
  }
  const integratedLufs = gatedMean(blocks, 10);
  // Loudness range (EBU Tech 3342): 3 s short-term windows, -70 absolute and -20 LU relative gates.
  const st: number[] = [];
  for (let start = 0; start + 3 * SR <= n; start += hop) st.push(windowEnergy(p, start, 3 * SR));
  const abs = st.filter((z) => lufs(z) > -70);
  let lra = 0;
  if (abs.length > 1) {
    const rel = lufs(abs.reduce((a, b) => a + b, 0) / abs.length) - 20;
    const v = abs
      .map(lufs)
      .filter((x) => x > rel)
      .sort((a, b) => a - b);
    if (v.length > 1) lra = v[Math.floor(0.95 * (v.length - 1))] - v[Math.floor(0.1 * (v.length - 1))];
  }
  return { integratedLufs, truePeakDbtp: truePeakDb(s), lra, momentary };
}

// 4x oversampling FIR (Blackman-windowed sinc, 12 taps per phase) for true-peak detection.
const PHASES = 4;
const TAPS = 12;
const FIR: number[][] = (() => {
  const out: number[][] = [];
  const N = PHASES * TAPS;
  for (let ph = 0; ph < PHASES; ph++) {
    const row: number[] = [];
    for (let k = 0; k < TAPS; k++) {
      const i = k * PHASES + ph;
      const x = (i - (N - 1) / 2) / PHASES;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (N - 1));
      row.push(sinc * w);
    }
    const sum = row.reduce((a, b) => a + b, 0);
    out.push(row.map((v) => v / sum));
  }
  return out;
})();

/** Highest 4x-oversampled absolute value per sample position, both channels. */
function truePeakEnvelope(s: Stereo): Float32Array {
  const n = s.L.length;
  const env = new Float32Array(n);
  for (const x of [s.L, s.R]) {
    for (let i = 0; i < n; i++) {
      let m = Math.abs(x[i]);
      for (let ph = 0; ph < PHASES; ph++) {
        const h = FIR[ph];
        let acc = 0;
        for (let k = 0; k < TAPS; k++) {
          const j = i - k + TAPS / 2;
          if (j >= 0 && j < n) acc += h[k] * x[j];
        }
        const a = Math.abs(acc);
        if (a > m) m = a;
      }
      if (m > env[i]) env[i] = m;
    }
  }
  return env;
}

export function truePeakDb(s: Stereo): number {
  const env = truePeakEnvelope(s);
  let m = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > m) m = env[i];
  return 20 * Math.log10(Math.max(m, 1e-12));
}

/** Look-ahead brickwall limiter on the true-peak envelope, in place. */
export function limit(s: Stereo, ceilingDb: number, lookaheadSec = 0.005, releaseSec = 0.08): void {
  const n = s.L.length;
  const ceil = dbToGain(ceilingDb);
  const env = truePeakEnvelope(s);
  const L = Math.max(1, Math.round(lookaheadSec * SR));
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = env[i] > ceil ? ceil / env[i] : 1;
  // Minimum over the next L samples (monotonic deque), then a moving average over L samples:
  // the result never exceeds the gain each sample needs.
  const minAhead = new Float32Array(n);
  const dq: number[] = [];
  let head = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (dq.length > head && raw[dq[dq.length - 1]] >= raw[i]) dq.pop();
    dq.push(i);
    while (dq[head] > i + L) head++;
    minAhead[i] = raw[dq[head]];
  }
  const g = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += minAhead[i];
    if (i >= L) acc -= minAhead[i - L];
    // Average of minAhead over [i-L+1, i]; each of those windows covers i, so avg <= raw[i].
    const avg = acc / Math.min(i + 1, L);
    g[i] = Math.min(avg, minAhead[i]);
  }
  const rel = 1 - Math.exp(-1 / (releaseSec * SR));
  let r = 1;
  for (let i = 0; i < n; i++) {
    r = Math.min(g[i], r + (1 - r) * rel);
    s.L[i] *= r;
    s.R[i] *= r;
  }
}

/**
 * Bring the mix to the target integrated loudness with true peaks under the ceiling. Gain and
 * limiting are repeated until both hold (usually two or three passes).
 */
export function normalizeLoudness(s: Stereo, targetLufs: number, truePeakCeilingDb: number): { gainDb: number; report: LoudnessReport } {
  const orig: Stereo = { L: Float32Array.from(s.L), R: Float32Array.from(s.R) };
  let gainDb = targetLufs - measureLoudness(orig).integratedLufs;
  let ceiling = truePeakCeilingDb;
  let report = measureLoudness(orig);
  for (let pass = 0; pass < 6; pass++) {
    const g = dbToGain(gainDb);
    for (let i = 0; i < s.L.length; i++) {
      s.L[i] = orig.L[i] * g;
      s.R[i] = orig.R[i] * g;
    }
    limit(s, ceiling);
    report = measureLoudness(s);
    const loudErr = targetLufs - report.integratedLufs;
    const peakOver = report.truePeakDbtp - truePeakCeilingDb;
    if (Math.abs(loudErr) <= 0.2 && peakOver <= 0) break;
    if (peakOver > 0) ceiling -= peakOver + 0.05;
    gainDb += loudErr;
  }
  return { gainDb, report };
}
