import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPreset, PROJECT_ROOT } from '../src/preset.ts';
import { loadEpisodeFile, renderEpisodeFile } from '../src/pipeline.ts';
import { FrameRenderer } from '../src/render/renderer.ts';
import { sceneParams, trackValues } from '../src/render/timeline.ts';
import { getScene } from '../src/render/scenes/index.ts';

const preset = loadPreset();
const episode = (f: string) => path.join(PROJECT_ROOT, 'episodes', f);

describe('renderer', () => {
  it('keeps the hero\'s hand on the boulder', () => {
    const ep = loadEpisodeFile(episode('stronger.episode.json'));
    const r = new FrameRenderer(ep, preset, { scale: 0.25 });
    for (const T of [1, 6, 12]) {
      r.render(T);
      const shot = ep.shots.find((s) => T >= s.startSec && T < s.startSec + s.durationSec)!;
      const t = T - shot.startSec;
      const pc = getScene(shot.sceneId).propCircle!('boulder', sceneParams(shot, trackValues(shot, t)))!;
      const hand = r.lastInfo!.states[0].sk.armN[2];
      const gap = Math.hypot(hand.x - pc.x, hand.y - pc.y) - pc.r;
      expect(Math.abs(gap), `at ${T} s`).toBeLessThan(25);
    }
  });

  it('draws the same frame twice in a row', () => {
    const ep = loadEpisodeFile(episode('mom.episode.json'));
    const r = new FrameRenderer(ep, preset, { scale: 0.25 });
    const a = Buffer.from(r.render(4.2).data());
    r.render(30);
    const b = Buffer.from(r.render(4.2).data());
    expect(a.equals(b)).toBe(true);
  });
});

describe('export and QA (short draft)', () => {
  it('renders a 1.5 s piece to H.264/AAC and passes the QA gate', async () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'parable-test-'));
    try {
      const res = await renderEpisodeFile(episode('mom.episode.json'), {
        outDir: out,
        scale: 0.25,
        startSec: 3,
        endSec: 4.5,
        x264Preset: 'ultrafast',
        crf: 30,
        force: true,
        log: () => {},
      });
      const probe = JSON.parse(
        execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', res.final], { encoding: 'utf8' }),
      );
      expect(probe.streams.map((s: { codec_name: string }) => s.codec_name).sort()).toEqual(['aac', 'h264']);
      expect(probe.streams.find((s: { width?: number }) => s.width)).toMatchObject({ width: 270, height: 480 });
      const failed = res.qa!.checks.filter((c) => !c.ok && c.severity === 'error');
      expect(failed).toEqual([]);
      for (const f of ['thumb.jpg', 'captions.srt', 'metadata.json', 'qa_report.json']) expect(fs.existsSync(path.join(out, f)), f).toBe(true);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  });
});
