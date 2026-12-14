// "Before" numbers: measure the original pose-based rig of an episode on its slope scenes.
import fs from 'node:fs';
import { loadEpisodeFile } from '../src/pipeline.ts';
import { loadPreset } from '../src/preset.ts';
import { castStates, sceneParams, shotIndexAt, trackValues } from '../src/render/timeline.ts';
import { getScene } from '../src/render/scenes/index.ts';
import { measureMotion, type FrameSample } from '../src/remaster/metrics.ts';
import { BOULDER_SHAPE } from '../src/remaster/perform.ts';
import { rockGroundGap } from '../src/remaster/qc.ts';
import { L } from '../src/remaster/kin.ts';

const [file, out] = process.argv.slice(2);
const ep = loadEpisodeFile(file);
const preset = loadPreset();
const chars = new Map(ep.characters.map((c) => [c.id, c]));
const fps = preset.canvas.fps;
const samples: FrameSample[] = [];
const rockGaps: number[] = [];
const perShot: Record<string, FrameSample[]> = {};
for (let f = 0; f < Math.round(ep.story.durationSec * fps); f++) {
  const T = f / fps;
  const i = shotIndexAt(ep, T);
  const shot = ep.shots[i];
  const t = T - shot.startSec;
  const scene = getScene(shot.sceneId);
  const tracks = trackValues(shot, t);
  const params = sceneParams(shot, tracks);
  const st = castStates(shot, t, T, tracks, scene, params, chars, preset)[0];
  if (!st) continue;
  const pc = scene.propCircle?.('boulder', params) ?? null;
  // The rock is drawn with a lumpy outline turned by d / r: measure hands against that outline.
  const rot = (typeof params.boulderS === 'number' ? params.boulderS : 0.3) * L / 165;
  const boulder = pc ? { ...pc, radiusAt: (a: number) => BOULDER_SHAPE.radiusAt(a, rot) } : null;
  if (pc && !/power_stance/.test(st.cast.pose)) rockGaps.push(rockGroundGap({ x: pc.x, y: pc.y }, rot));
  const pushing = !/power_stance/.test(st.cast.pose);
  const s: FrameSample = { T, shotId: shot.id, sk: st.sk, boulder, ground: { y: (x) => scene.ground(x, params) }, pushing };
  samples.push(s);
  (perShot[shot.id] ??= []).push(s);
}
const rock = { meanGapPx: +(rockGaps.reduce((a, b) => a + b, 0) / rockGaps.length).toFixed(3), maxAbsGapPx: +Math.max(...rockGaps.map(Math.abs)).toFixed(3), framesOver1px: rockGaps.filter((g) => Math.abs(g) > 1).length };
const report = { rock, all: measureMotion(samples), shots: Object.fromEntries(Object.entries(perShot).map(([k, v]) => [k, measureMotion(v)])) };
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.all, null, 1));
for (const [k, v] of Object.entries(report.shots)) console.log(k, 'float', v.stanceFootFloat.maxPx, 'floating foot max', v.floatingFoot.maxPx, 'slide mean/max', v.stanceFootSlide.meanPxPerFrame, v.stanceFootSlide.maxPxPerFrame, 'hand gap max', v.handContact.maxAbsGapPx, 'limb pen', v.limbPenetration.minPx, 'jerk', v.jointJerk.maxDegPerFrame2);
