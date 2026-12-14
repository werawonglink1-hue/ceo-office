import { describe, expect, it } from 'vitest';
import { bones, dist, footOnSlope, groundY, slopeToWorld, solveTwoBone, soleArc, worldToSlope } from '../src/remaster/kin.ts';
import { footContact } from '../src/remaster/metrics.ts';
import type { Skeleton } from '../src/render/rig.ts';

const g = { y: groundY };
const fakeSk = (s: number) => ({ s, facing: 1 }) as unknown as Skeleton;

describe('remaster kinematics', () => {
  it('maps slope coordinates both ways', () => {
    const p = slopeToWorld(812, 37);
    const q = worldToSlope(p);
    expect(q.s).toBeCloseTo(812, 6);
    expect(q.n).toBeCloseTo(37, 6);
    expect(slopeToWorld(500, 0).y).toBeCloseTo(groundY(slopeToWorld(500, 0).x), 6);
  });

  it('two-bone IK keeps bone lengths and reaches the target', () => {
    const root = { x: 100, y: 100 };
    const target = { x: 160, y: 280 };
    const { mid, end, reached } = solveTwoBone(root, target, 118.4, 113.6, 1);
    expect(reached).toBe(true);
    expect(dist(root, mid)).toBeCloseTo(118.4, 6);
    expect(dist(mid, end)).toBeCloseTo(113.6, 6);
    expect(dist(end, target)).toBeLessThan(1e-6);
    // bend +1 puts a downward leg's knee toward +x (forward for facing +1)
    expect(mid.x).toBeGreaterThan(130);
  });

  it('a planted foot touches the drawn ground exactly, flat or rolled onto the toe', () => {
    for (const pitch of [0, 0.15, 0.4, 0.6, -0.1]) {
      const { foot } = footOnSlope(900, pitch, 0, 0.8, 1);
      const c = footContact(fakeSk(0.8), foot, g);
      expect(Math.abs(c.clearance)).toBeLessThan(0.05);
    }
  });

  it('rolling onto the toe advances the contact by the sole arc length', () => {
    const B = bones(0.8);
    const arc = soleArc(B.footA, B.footB, 0.5);
    expect(arc).toBeGreaterThan(8);
    expect(arc).toBeLessThan(B.footA * 1.2);
    const a = footOnSlope(900, 0, 0, 0.8, 1);
    const b = footOnSlope(900 + arc, 0.5, 0, 0.8, 1);
    // The heel rises: the ankle goes up along the normal.
    expect(worldToSlope(b.ankle).n).toBeGreaterThan(worldToSlope(a.ankle).n);
  });
});
