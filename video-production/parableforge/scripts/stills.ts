// Usage: npx tsx scripts/stills.ts episodes/stronger.episode.json out/stills 0 1.5 5 ...
import { loadPreset } from '../src/preset.ts';
import { loadEpisodeFile } from '../src/pipeline.ts';
import { renderStills } from '../src/stills.ts';

const [file, outDir, ...times] = process.argv.slice(2);
const ep = loadEpisodeFile(file);
const ts = times.length ? times.map(Number) : ep.shots.map((s) => s.startSec + s.durationSec / 2);
console.log('sheet', await renderStills(ep, loadPreset(), outDir, ts, (m) => console.log(m)));
