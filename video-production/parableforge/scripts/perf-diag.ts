// Build the remaster performance and print its solver diagnostics and motion metrics.
import fs from 'node:fs';
import { BOULDER_SHAPE, loadRemasterConfig, Performance } from '../src/remaster/perform.ts';
import { measureMotion, type FrameSample } from '../src/remaster/metrics.ts';
import { groundY } from '../src/remaster/kin.ts';

const cfg = loadRemasterConfig(process.argv[2] ?? 'episodes/stronger.remaster.json');
const SUB = Number(process.env.SUB ?? 1);
const t0 = Date.now();
const perf = new Performance(cfg, cfg.fps * SUB);
console.log('built in', Date.now() - t0, 'ms; frames', perf.frames.length, 'events', perf.events.length);
const d = perf.diag;
console.log('kneel d', d.dKneel.toFixed(1), 'impact d', d.dImpact.toFixed(1), 'sDig', d.sDig);
console.log('pulses', JSON.stringify(d.pulses));
console.log('fall', JSON.stringify(d.fall), 'surge', JSON.stringify(d.surge));
console.log('warnings', d.warnings.length);
for (const w of d.warnings.slice(0, 40)) console.log('  ', w);
const summitGround = { y: (x: number) => (x > 1500 ? 830 : groundY(x)) };
const samples: FrameSample[] = perf.frames.map((f) => ({
  T: f.T,
  shotId: f.phase,
  sk: f.sk,
  boulder: f.phase === 'summit' ? null : { x: f.boulder.x, y: f.boulder.y, r: f.boulder.r, radiusAt: (a: number) => BOULDER_SHAPE.radiusAt(a, f.boulder.rot) },
  ground: f.phase === 'summit' ? summitGround : { y: groundY },
  stance: f.stance,
  handsOn: { N: f.hands.N.on, F: f.hands.F.on },
  slideOk: f.slideOk,
  kneeDown: f.kneeDown,
}));
const byPhase: Record<string, FrameSample[]> = {};
for (const s of samples) (byPhase[s.shotId] ??= []).push(s);
const all = measureMotion(samples, SUB);
console.log(JSON.stringify(all, null, 1));
for (const [k, v] of Object.entries(byPhase)) {
  const m = measureMotion(v, SUB);
  console.log(k.padEnd(9), 'n', String(v.length).padStart(4), 'float', m.stanceFootFloat.maxPx, 'pen', m.footPenetration.minPx, 'limb', m.limbPenetration.minPx, 'slip', m.stanceFootSlip.meanPxPerFrame, m.stanceFootSlip.maxPxPerFrame, m.stanceFootSlip.framesOver1px, 'hand', m.handContact.maxAbsGapPx, m.handContact.framesInsideBoulder, 'bone', m.boneLength.maxDeviationPct, 'acc', m.jointJerk.maxDegPerFrame2, m.jointJerk.framesOver6, 'pops', m.jointPops.count, m.jointPops.worstDeg);
}
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify({ diag: d, all, events: perf.events }, null, 1));
