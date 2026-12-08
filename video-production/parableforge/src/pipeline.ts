// Ties the stages together: load and validate an episode, export it (skipping the export when
// nothing changed since the last run), then run the QA gate.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseEpisode, type Episode } from './schema.ts';
import { loadPreset, PROJECT_ROOT, type Preset } from './preset.ts';
import { exportEpisode, type ExportOptions } from './export.ts';
import { runQa, type QaReport } from './qa.ts';

/** Bump when the renderer or audio engine changes output for the same input. */
export const ENGINE_VERSION = '0.1.0';

export function loadEpisodeFile(file: string): Episode {
  return parseEpisode(JSON.parse(fs.readFileSync(file, 'utf8')));
}

export function contentHash(ep: Episode, preset: Preset, extra: unknown = {}): string {
  return crypto.createHash('sha256').update(JSON.stringify({ ep, preset, extra, engine: ENGINE_VERSION })).digest('hex').slice(0, 16);
}

export interface RenderRunOptions extends Omit<ExportOptions, 'outDir'> {
  outDir?: string;
  presetFile?: string;
  force?: boolean;
  qa?: boolean;
}

export interface RenderRunResult {
  outDir: string;
  final: string;
  skipped: boolean;
  qa?: QaReport;
}

export async function renderEpisodeFile(file: string, opts: RenderRunOptions = {}): Promise<RenderRunResult> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const preset = loadPreset(opts.presetFile);
  const ep = loadEpisodeFile(file);
  const outDir = opts.outDir ?? path.join(PROJECT_ROOT, 'out', ep.story.id);
  const final = path.join(outDir, 'final.mp4');
  const stamp = path.join(outDir, '.content-hash');
  const hash = contentHash(ep, preset, { scale: opts.scale ?? 1, start: opts.startSec, end: opts.endSec, crf: opts.crf, x: opts.x264Preset });
  const skipped = !opts.force && fs.existsSync(final) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === hash;
  if (skipped) log(`${ep.story.id}: unchanged since the last render (hash ${hash}); use --force to render again`);
  else {
    log(`${ep.story.id}: rendering to ${outDir}`);
    await exportEpisode(ep, preset, { ...opts, outDir, log: (m) => log(`${ep.story.id}: ${m}`) });
    fs.writeFileSync(stamp, hash + '\n');
  }
  const res: RenderRunResult = { outDir, final, skipped };
  if (opts.qa !== false) {
    res.qa = await runQa(ep, preset, outDir, { partial: opts.startSec !== undefined || opts.endSec !== undefined, scale: opts.scale ?? 1 });
    fs.writeFileSync(path.join(outDir, 'qa_report.json'), JSON.stringify(res.qa, null, 2));
    const failed = res.qa.checks.filter((c) => !c.ok);
    log(`${ep.story.id}: QA ${res.qa.ok ? 'passed' : 'FAILED'} (${res.qa.checks.length - failed.length}/${res.qa.checks.length} checks)`);
    for (const c of failed) log(`  ${c.severity === 'error' ? 'x' : '!'} ${c.id}: ${c.detail}`);
  }
  return res;
}
