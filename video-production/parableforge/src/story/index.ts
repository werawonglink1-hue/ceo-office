// Story providers: turn a mantra into a validated episode.
//   template: offline; one of the two sample stories with the new mantra, retimed.
//   claude:   a new story written with the Claude API, validated and repaired in a loop.

import type { Preset } from '../preset.ts';
import { parseEpisode, type Episode } from '../schema.ts';
import { applyEmotionDefaults, formatIssues, lintEpisode, type StoryType } from './director.ts';

export type { StoryType };

export interface StoryRequest {
  mantra: string;
  type: StoryType;
  language: 'th' | 'en';
  durationSec?: number;
  seed?: number;
  /** struggle_rise only: the one word of the title slam (default: picked from the mantra). */
  slam?: string;
}

export type ProviderId = 'template' | 'claude';

export interface GenerateOptions {
  /** Claude provider: a model id (default: PARABLE_CLAUDE_MODEL, else the newest Opus model). */
  model?: string;
  /** Claude provider: requests before giving up (default 3). */
  maxAttempts?: number;
}

export async function generateEpisode(
  req: StoryRequest,
  preset: Preset,
  provider: string,
  log: (m: string) => void = () => {},
  opts: GenerateOptions = {},
): Promise<Episode> {
  let ep: Episode;
  if (provider === 'template') {
    const { templateEpisode } = await import('./template.ts');
    ep = parseEpisode(applyEmotionDefaults(templateEpisode(req, preset, log), preset));
  } else if (provider === 'claude') {
    const { claudeEpisode } = await import('./claude.ts');
    ep = await claudeEpisode(req, preset, log, opts);
  } else {
    throw new Error(`Unknown story provider "${provider}" (use template or claude)`);
  }
  const issues = lintEpisode(ep, preset);
  if (issues.length) log(formatIssues(issues));
  if (issues.some((i) => i.level === 'error')) throw new Error(`The ${provider} provider produced an episode with lint errors`);
  return ep;
}
