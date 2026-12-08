import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { countWords, EpisodeZ, parseEpisode } from '../src/schema.ts';
import { loadPreset, PROJECT_ROOT } from '../src/preset.ts';
import { lintEpisode } from '../src/story/director.ts';

const preset = loadPreset();
const raw = (f: string) => JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'episodes', f), 'utf8'));

describe('episode schema', () => {
  it('accepts both sample episodes, which lint without errors or warnings', () => {
    for (const f of ['stronger.episode.json', 'mom.episode.json']) {
      const ep = parseEpisode(raw(f));
      expect(lintEpisode(ep, preset), f).toEqual([]);
    }
  });

  it('rejects a gap between shots', () => {
    const ep = raw('mom.episode.json');
    ep.shots[1].startSec += 0.5;
    const res = EpisodeZ.safeParse(ep);
    expect(res.success).toBe(false);
    expect(JSON.stringify(res.error?.issues)).toContain('should start at');
  });

  it('rejects ids that are not in the catalog', () => {
    const ep = raw('stronger.episode.json');
    ep.shots[0].cast[0].pose = 'moonwalk';
    expect(EpisodeZ.safeParse(ep).success).toBe(false);
    const ep2 = raw('stronger.episode.json');
    ep2.shots[0].sceneId = 'beach';
    expect(EpisodeZ.safeParse(ep2).success).toBe(false);
  });

  it('rejects an action for someone who is not in the shot', () => {
    const ep = raw('mom.episode.json');
    (ep.shots[0].actions ??= []).push({ characterId: 'mother_young', at: 1, pose: 'idle_stand' });
    expect(EpisodeZ.safeParse(ep).success).toBe(false);
  });

  it('counts Thai words with the ICU segmenter', () => {
    expect(countWords('แม่ไม่เข้าใจหรอก', 'th')).toBeGreaterThanOrEqual(3);
    expect(countWords('The weight makes you stronger', 'en')).toBe(5);
  });
});
