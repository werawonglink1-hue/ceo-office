import { describe, expect, it } from 'vitest';
import { dbToGain, SR, type Stereo } from '../src/audio/dsp.ts';
import { limit, measureLoudness, normalizeLoudness, truePeakDb } from '../src/audio/loudness.ts';

function sine(freq: number, db: number, sec: number, phase = 0): Stereo {
  const n = Math.round(sec * SR);
  const a = dbToGain(db);
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = a * Math.sin((2 * Math.PI * freq * i) / SR + phase);
  return { L, R: Float32Array.from(L) };
}

describe('loudness (ITU-R BS.1770)', () => {
  it('reads a -20 dBFS 997 Hz sine on both channels as -20 LUFS', () => {
    const r = measureLoudness(sine(997, -20, 10));
    expect(r.integratedLufs).toBeCloseTo(-20, 1);
  });

  it('gates out silence', () => {
    const s = sine(997, -20, 10);
    const n = s.L.length;
    const L = new Float32Array(n * 2);
    L.set(s.L, n);
    const r = measureLoudness({ L, R: Float32Array.from(L) });
    expect(r.integratedLufs).toBeCloseTo(-20, 0);
  });

  it('finds the peak between samples', () => {
    // At a quarter of the sample rate with a 45° phase, every sample misses the crest by 3 dB.
    const s = sine(SR / 4, -6, 1, Math.PI / 4);
    let samplePeak = 0;
    for (const v of s.L) samplePeak = Math.max(samplePeak, Math.abs(v));
    expect(20 * Math.log10(samplePeak)).toBeCloseTo(-9, 0);
    expect(truePeakDb(s)).toBeGreaterThan(-6.6);
    expect(truePeakDb(s)).toBeLessThan(-5.5);
  });
});

describe('limiter and normalisation', () => {
  function loudTransients(): Stereo {
    const s = sine(220, -8, 6);
    for (let k = 0; k < 40; k++) {
      const i = Math.floor(((k + 0.5) / 40) * s.L.length);
      for (let j = 0; j < 200; j++) {
        const v = Math.exp(-j / 40) * (j % 2 ? -1 : 1) * 1.8;
        s.L[i + j] += v;
        s.R[i + j] += v * 0.8;
      }
    }
    return s;
  }

  it('keeps the true peak at the ceiling', () => {
    const s = loudTransients();
    expect(truePeakDb(s)).toBeGreaterThan(3);
    limit(s, -1.5);
    expect(truePeakDb(s)).toBeLessThanOrEqual(-1.2);
  });

  it('normalises to the target loudness under the true-peak ceiling', () => {
    const s = loudTransients();
    const { report } = normalizeLoudness(s, -14, -1.5);
    expect(Math.abs(report.integratedLufs + 14)).toBeLessThanOrEqual(0.25);
    expect(report.truePeakDbtp).toBeLessThanOrEqual(-1.5 + 1e-6);
  });
});
