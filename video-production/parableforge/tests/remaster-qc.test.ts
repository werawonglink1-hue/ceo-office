// Regression checks for the "stronger" remaster: the whole performance must keep meeting the
// motion brief (feet, hands, rock, bones, knees, smoothness), the rock must obey its physics, and
// the Thai titles must keep their structure, timing and beat sync.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { integrate } from '../src/remaster/boulder.ts';
import { loadRemasterConfig, Performance } from '../src/remaster/perform.ts';
import { remasterMotionQc } from '../src/remaster/qc.ts';
import { planTitles, titlesSrt } from '../src/remaster/typography.ts';
import { PROJECT_ROOT } from '../src/preset.ts';

const cfg = loadRemasterConfig(path.join(PROJECT_ROOT, 'episodes/stronger.remaster.json'));

describe('stronger remaster', () => {
  it('meets the motion brief in every frame', () => {
    const qc = remasterMotionQc(cfg, new Performance(cfg, cfg.fps), new Performance(cfg, cfg.fps * 4));
    const v = qc.video.all;
    expect(v.frames).toBe(Math.round(cfg.durationSec * cfg.fps));
    // Feet: planted feet on the ground, never in it, never skating, never over the abyss.
    expect(v.stanceFootFloat.maxPx).toBeLessThanOrEqual(0.5);
    expect(v.footPenetration.minPx).toBeGreaterThanOrEqual(-0.5);
    expect(v.limbPenetration.minPx).toBeGreaterThanOrEqual(0);
    expect(v.stanceFootSlip.framesOver1px).toBe(0);
    expect(v.footOverAbyss.frames).toBe(0);
    // Hands on the rock's drawn outline, never through it; at least one hand always pushing.
    expect(v.handContact.framesOver3px).toBe(0);
    expect(v.handContact.framesInsideBoulder).toBe(0);
    const h = qc.handsWhilePushing;
    expect(h.bothOn + h.oneRegripping).toBe(h.frames);
    expect(h.regrips.minGapPx).toBeGreaterThanOrEqual(-0.5);
    // Rigid bones and knees that bend forward.
    expect(v.boneLength.maxDeviationPct).toBeLessThanOrEqual(0.05);
    expect(v.kneeBend.reversedLegFrames).toBe(0);
    expect(qc.fine.all.kneeBend.reversedLegFrames).toBe(0);
    // Smooth between frames: no velocity breaks when sampled at 4× the frame rate.
    expect(qc.fine.all.jointPops.count).toBe(0);
    // The rock rests on its drawn outline and rolls without slipping.
    expect(qc.rock.framesOver1px).toBe(0);
    expect(Math.abs(qc.rock.rotationPerDistance - 1)).toBeLessThan(0.01);
    expect(qc.solver.warnings.filter((w) => !w.startsWith('info:'))).toEqual([]);
  });

  it('moves the rock only when the push beats gravity and friction', () => {
    const push = (f: number) => () => f;
    // Holding it, or pushing a little more or less, leaves it where it is (static friction).
    for (const f of [0.9, 1, 1.1]) expect(integrate(push(f), 0, 2, 1000, 0)).toEqual({ d: 1000, v: 0 });
    // A clear push rolls it uphill and keeps accelerating it.
    const up = integrate(push(1.3), 0, 1, 1000, 0);
    expect(up.d).toBeGreaterThan(1000);
    expect(up.v).toBeGreaterThan(0);
    // When the push fades it rolls back down.
    const back = integrate(push(0.5), 0, 1, 1000, 0);
    expect(back.v).toBeLessThan(0);
    // Coasting uphill with a holding push: rolling resistance slows it to a stop, it does not reverse.
    const coast = integrate(push(1), 0, 3, 1000, 120);
    expect(coast.v).toBe(0);
    expect(coast.d).toBeGreaterThan(1000);
  });

  it('keeps the titles short, readable and on the beat', () => {
    const cues = planTitles(cfg.beats, cfg.downbeats, cfg.story);
    const grid = [...cfg.beats, ...cfg.downbeats];
    const near = (T: number) => Math.min(...grid.map((b) => Math.abs(b - T)));
    expect(cues.map((c) => c.role)).toEqual(['hook', 'build', 'build', 'fall', 'turn', 'peak', 'final']);
    expect(cues[0].lineIn[0]).toBeLessThan(1); // the hook lands in the first second
    for (const [i, c] of cues.entries()) {
      expect(c.lines.length).toBeLessThanOrEqual(2);
      for (const w of c.highlight) expect(c.lines.join(' ')).toContain(w);
      expect(near(c.lineIn[0])).toBeLessThan(0.06);
      expect(near(c.emphasisAt)).toBeLessThan(0.06);
      const end = Number.isFinite(c.out) ? c.out : cfg.durationSec;
      // The last line stays up long enough to read (≈ 1.5 s or more).
      expect(end - c.lineIn[c.lineIn.length - 1]).toBeGreaterThan(1.5);
      if (i + 1 < cues.length) expect(end).toBeLessThanOrEqual(cues[i + 1].lineIn[0]);
    }
    expect(titlesSrt(cues, cfg.durationSec).trim().split(/\n\s*\n/)).toHaveLength(cues.length);
  });
});
