// parable: command-line entry point.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { catalogText } from './catalog.ts';
import { loadPreset, PROJECT_ROOT } from './preset.ts';
import { loadEpisodeFile, renderEpisodeFile } from './pipeline.ts';
import { runQa } from './qa.ts';

const HELP = `ParableForge: from a mantra to a 9:16 MP4 parable.

Usage: parable <command> [options]

Commands
  new <mantra>            Write a new episode file to episodes/<story id>.episode.json.
                          --type struggle_rise|perspective_twist (default struggle_rise)
                          --lang th|en (default: from the mantra's script)
                          --provider template|claude
                              template: offline, a sample story with the new mantra
                              claude: a new story from the Claude API (default when
                              ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or ANTHROPIC_PROFILE is set)
                          --slam <word>  struggle_rise: the title-slam word
                          --model <id>  --attempts <n>  (claude provider)
                          --duration <sec>  --seed <n>  --out <file>  --force (overwrite)
  validate <episode.json> Check an episode against the schema and the catalog.
  render <episode.json>   Render to out/<story id>/: final.mp4, preview.mp4, thumb.jpg,
                          captions.srt, metadata.json, qa_report.json.
                          --out <dir>  --scale <0.25..1>  --from <sec> --to <sec>
                          --draft (half size, fast x264)  --force  --no-qa
  qa <episode.json>       Run the QA gate on an existing render (--out <dir>, --scale <s>).
  stills <episode.json>   Contact sheet of still frames: --at 1,5.5,12  --out <dir>
  sample                  Render both sample episodes in episodes/.
  catalog                 Print every scene, pose, effect and sound a story may use.

Common: --preset <file.yaml> (default ../presets/simply-parable.yaml)
`;

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values: o, positionals: pos } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      type: { type: 'string' },
      lang: { type: 'string' },
      provider: { type: 'string' },
      duration: { type: 'string' },
      seed: { type: 'string' },
      slam: { type: 'string' },
      model: { type: 'string' },
      attempts: { type: 'string' },
      out: { type: 'string' },
      scale: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      draft: { type: 'boolean' },
      force: { type: 'boolean' },
      'no-qa': { type: 'boolean' },
      at: { type: 'string' },
      preset: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h' || o.help) {
    console.log(HELP);
    return;
  }
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
  switch (cmd) {
    case 'catalog':
      console.log(catalogText());
      return;
    case 'validate': {
      if (!pos[0]) fail('validate: give an episode file');
      const ep = loadEpisodeFile(pos[0]);
      console.log(`${pos[0]}: valid (${ep.story.type}, ${ep.story.durationSec} s, ${ep.shots.length} shots)`);
      return;
    }
    case 'render': {
      if (!pos[0]) fail('render: give an episode file');
      const res = await renderEpisodeFile(pos[0], {
        outDir: o.out,
        presetFile: o.preset,
        scale: num(o.scale) ?? (o.draft ? 0.5 : 1),
        startSec: num(o.from),
        endSec: num(o.to),
        x264Preset: o.draft ? 'veryfast' : undefined,
        crf: o.draft ? 23 : undefined,
        force: o.force,
        qa: !o['no-qa'],
      });
      console.log(res.final);
      if (res.qa && !res.qa.ok) process.exit(2);
      return;
    }
    case 'qa': {
      if (!pos[0]) fail('qa: give an episode file');
      const preset = loadPreset(o.preset);
      const ep = loadEpisodeFile(pos[0]);
      const outDir = o.out ?? path.join(PROJECT_ROOT, 'out', ep.story.id);
      const rep = await runQa(ep, preset, outDir, { scale: num(o.scale) ?? 1 });
      fs.writeFileSync(path.join(outDir, 'qa_report.json'), JSON.stringify(rep, null, 2));
      for (const c of rep.checks) console.log(`${c.ok ? 'ok  ' : c.severity === 'error' ? 'FAIL' : 'warn'} ${c.id}: ${c.detail}`);
      console.log(rep.ok ? 'QA passed' : 'QA failed');
      if (!rep.ok) process.exit(2);
      return;
    }
    case 'stills': {
      if (!pos[0]) fail('stills: give an episode file');
      const { renderStills } = await import('./stills.ts');
      const ep = loadEpisodeFile(pos[0]);
      const times = o.at ? o.at.split(',').map(Number) : ep.shots.map((s) => s.startSec + s.durationSec / 2);
      const sheet = await renderStills(ep, loadPreset(o.preset), o.out ?? path.join(PROJECT_ROOT, 'out', ep.story.id, 'stills'), times);
      console.log(sheet);
      return;
    }
    case 'sample': {
      let ok = true;
      for (const f of ['mom.episode.json', 'stronger.episode.json']) {
        const res = await renderEpisodeFile(path.join(PROJECT_ROOT, 'episodes', f), { presetFile: o.preset, force: o.force });
        ok &&= res.qa?.ok ?? true;
      }
      if (!ok) process.exit(2);
      return;
    }
    case 'new': {
      const mantra = pos.join(' ').trim();
      if (!mantra) fail('new: give a mantra, e.g. parable new "Stronger" --type struggle_rise');
      const { generateEpisode } = await import('./story/index.ts');
      const type = (o.type ?? 'struggle_rise') as 'struggle_rise' | 'perspective_twist';
      if (type !== 'struggle_rise' && type !== 'perspective_twist') fail(`new: unknown --type ${o.type}`);
      const language = (o.lang ?? (/[฀-๿]/.test(mantra) ? 'th' : 'en')) as 'th' | 'en';
      const env = process.env;
      const signedIn = Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE);
      const provider = o.provider ?? (signedIn ? 'claude' : 'template');
      if (!o.provider && provider === 'template')
        console.log('Using the offline template provider. For a new story written by Claude: --provider claude (after `ant auth login` or with ANTHROPIC_API_KEY set).');
      const ep = await generateEpisode(
        { mantra, type, language, durationSec: num(o.duration), seed: num(o.seed), slam: o.slam },
        loadPreset(o.preset),
        provider,
        (m) => console.log(m),
        { model: o.model, maxAttempts: num(o.attempts) },
      );
      const file = o.out ?? path.join(PROJECT_ROOT, 'episodes', `${ep.story.id}.episode.json`);
      if (fs.existsSync(file) && !o.force) fail(`${file} already exists; pass --force to overwrite it or --out to write elsewhere`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(ep, null, 2) + '\n');
      console.log(`wrote ${file} (${provider}, ${ep.story.durationSec} s, ${ep.shots.length} shots)`);
      const rel = path.relative(process.cwd(), file);
      console.log(`next: parable render ${rel.startsWith('..') ? file : rel}`);
      return;
    }
    default:
      fail(`Unknown command "${cmd}".\n\n${HELP}`);
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
