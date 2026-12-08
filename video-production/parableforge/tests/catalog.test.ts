// Every id the catalog offers (and the schema accepts) is implemented by the renderer or the
// audio engine, and every scene parameter the renderer reads is documented for story writers.

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMBIENCE, GRADES, HOLDS, MUSIC, POSES, SCENES, SFX, VFX, sceneIds } from '../src/catalog.ts';
import { PROJECT_ROOT } from '../src/preset.ts';
import { getScene, sceneRegistryIds } from '../src/render/scenes/index.ts';
import { POSE_LIBRARY } from '../src/render/poses.ts';
import { gradeNames } from '../src/render/grade.ts';
import { renderSfx, sfxIds } from '../src/audio/sfx.ts';
import { ambienceIds } from '../src/audio/ambience.ts';
import { musicIds } from '../src/audio/music.ts';

const src = (rel: string) => fs.readFileSync(path.join(PROJECT_ROOT, 'src', rel), 'utf8');

describe('catalog', () => {
  it('registers exactly the catalog scenes, with the same spots', () => {
    expect([...sceneRegistryIds()].sort()).toEqual([...sceneIds].sort());
    for (const s of SCENES) expect(Object.keys(getScene(s.id).spots).sort()).toEqual(Object.keys(s.spots).sort());
  });

  it('documents every scene parameter the renderer reads', () => {
    const aliases = new Set(['boulderCracks']); // older name for "cracks"
    for (const s of SCENES) {
      const code = src(`render/scenes/${s.id}.ts`);
      const read = new Set([...code.matchAll(/num\((?:f\.params|p|params), '([A-Za-z_]+)'/g)].map((m) => m[1]));
      for (const name of read) if (!aliases.has(name)) expect(Object.keys(s.params), `${s.id} reads "${name}"`).toContain(name);
    }
  });

  it('has a pose for every pose id', () => {
    for (const p of POSES) expect(POSE_LIBRARY[p], p).toBeDefined();
  });

  it('has a grade for every grade id', () => {
    for (const g of GRADES) expect(gradeNames, g).toContain(g);
  });

  it('draws every held item and every effect', () => {
    const rig = src('render/rig.ts');
    for (const h of HOLDS) if (h !== 'none') expect(rig, h).toContain(`'${h}'`);
    const fx = src('render/renderer.ts') + src('render/vfx.ts');
    for (const v of VFX) expect(fx, v).toContain(`'${v}'`);
  });

  it('has a generator for every sound id', () => {
    expect([...sfxIds()].sort()).toEqual([...SFX].sort());
    expect([...ambienceIds()].sort()).toEqual(AMBIENCE.filter((a) => a !== 'none').sort());
    expect([...musicIds()].sort()).toEqual(MUSIC.filter((m) => m !== 'none').sort());
  });

  it('renders every sound effect as finite, audible audio', () => {
    for (const id of SFX) {
      const a = renderSfx(id, 3);
      let peak = 0;
      for (const v of a) {
        expect(Number.isFinite(v)).toBe(true);
        peak = Math.max(peak, Math.abs(v));
      }
      expect(peak, id).toBeGreaterThan(0.1);
    }
  });
});
