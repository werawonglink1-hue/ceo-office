// The offline story provider. It takes the sample episode of the requested story type, puts the
// new mantra where the sample's words were (the title slam or the complaint bubble), retimes the
// whole episode to the requested duration and writes fresh metadata. The plot stays the sample's;
// the Claude provider writes new plots.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, type Preset } from '../preset.ts';
import { countWords, type EpisodeInput } from '../schema.ts';
import type { StoryRequest } from './index.ts';

export const TEMPLATE_FILES = {
  struggle_rise: 'stronger.episode.json',
  perspective_twist: 'mom.episode.json',
} as const;

/** Sample-episode words that are not the mantra, in each language. */
const PHRASES: Record<string, { th: string; en: string }> = {
  '20 ปีก่อน': { th: '20 ปีก่อน', en: '20 years ago' },
};

const DESCRIPTIONS = {
  struggle_rise: {
    th: (m: string) => `${m} · ภาระที่หนักจนแทบล้ม คือสิ่งที่ทำให้เราแข็งแกร่งขึ้น`,
    en: (m: string) => `${m}. The weight that nearly breaks you is the weight that makes you stronger.`,
  },
  perspective_twist: {
    th: (m: string) => `"${m}" · คนที่ดูเหมือนไม่เข้าใจความเหนื่อยของเรา บางทีเขาแบกมามากกว่าที่เรารู้`,
    en: (m: string) => `"${m}" · The people who seem not to understand how tired we are have often carried more than we know.`,
  },
};

const HASHTAGS_TH = ['#กำลังใจ', '#ข้อคิด', '#แรงบันดาลใจ', '#motivation', '#mindset', '#foryou'];

export function loadTemplate(type: StoryRequest['type']): EpisodeInput {
  const file = path.join(PROJECT_ROOT, 'episodes', TEMPLATE_FILES[type]);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as EpisodeInput;
}

const words = (text: string, language: string): string[] => {
  const seg = new Intl.Segmenter(language === 'th' ? 'th' : 'en', { granularity: 'word' });
  return [...seg.segment(text)].filter((s) => s.isWordLike).map((s) => s.segment);
};

/** The one word a struggle_rise title slam shows: the mantra itself, or its longest word. */
export function pickSlamWord(mantra: string, language: string): string {
  const ws = words(mantra, language);
  if (ws.length === 0) throw new Error(`The mantra "${mantra}" has no words`);
  let best = ws[0];
  for (const w of ws) if ([...w].length >= [...best].length) best = w;
  return best;
}

/** A file-safe id: a Latin slug when the mantra has one, otherwise a short hash. */
export function storyId(mantra: string, type: StoryRequest['type']): string {
  const slug = mantra
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (slug.length >= 3) return slug;
  const hash = crypto.createHash('sha1').update(mantra).digest('hex').slice(0, 8);
  return `${type === 'struggle_rise' ? 'rise' : 'twist'}-${hash}`;
}

export function seedFor(mantra: string): number {
  return (crypto.createHash('sha1').update(mantra).digest().readUInt32BE(0) % 9973) + 1;
}

/** Scale every time in an episode by k, snapped to the frame grid so shots stay contiguous. */
export function retime(ep: EpisodeInput, k: number, fps = 30): EpisodeInput {
  const c = structuredClone(ep);
  const T = (t: number) => Math.round(t * k * fps) / fps;
  c.story.durationSec = T(c.story.durationSec);
  for (const b of c.story.beats) {
    b.startSec = T(b.startSec);
    b.endSec = T(b.endSec);
  }
  for (const s of c.shots) {
    const end = T(s.startSec + s.durationSec);
    s.startSec = T(s.startSec);
    s.durationSec = Math.round((end - s.startSec) * fps) / fps;
    for (const a of s.actions ?? []) {
      a.at = T(a.at);
      if (a.durationSec !== undefined) a.durationSec = T(a.durationSec);
    }
    if (s.text) {
      s.text.at = T(s.text.at ?? 0);
      if (s.text.durationSec !== undefined) s.text.durationSec = T(s.text.durationSec);
    }
    for (const v of s.vfx ?? []) {
      v.at = T(v.at ?? 0);
      if (v.durationSec !== undefined) v.durationSec = T(v.durationSec);
    }
    for (const x of s.audio?.sfx ?? []) x.at = T(x.at);
    for (const tr of s.tracks ?? []) for (const key of tr.keys) key.t = T(key.t);
  }
  return c;
}

export function templateEpisode(req: StoryRequest, preset: Preset, log: (m: string) => void = () => {}): EpisodeInput {
  const base = loadTemplate(req.type);
  const lim = preset.canvas.duration_sec;
  const target = req.durationSec ?? base.story.durationSec;
  if (target < lim.min || target > lim.max) throw new Error(`--duration must be between ${lim.min} and ${lim.max} s (the preset's range)`);
  const fps = preset.canvas.fps;
  const ep = retime(base, Math.round(target * fps) / fps / base.story.durationSec, fps);
  const lang = req.language;
  const mantra = req.mantra.trim();

  ep.story.id = storyId(mantra, req.type);
  ep.story.mantra = mantra;
  ep.story.language = lang;
  ep.settings = { ...(ep.settings ?? {}), seed: req.seed ?? seedFor(mantra) };

  for (const s of ep.shots) {
    if (!s.text) continue;
    const p = PHRASES[s.text.content];
    if (p) s.text.content = p[lang];
  }

  if (req.type === 'struggle_rise') {
    const word = (req.slam ?? pickSlamWord(mantra, lang)).trim();
    if (words(word, lang).length !== 1) throw new Error(`The title slam must be one word, not "${word}"`);
    const slam = lang === 'en' ? word.toUpperCase() : word;
    const shot = ep.shots.find((s) => s.text?.kind === 'title_slam');
    if (!shot?.text) throw new Error('The struggle_rise template has no title slam');
    shot.text.content = slam;
    for (const b of ep.story.beats) if (b.onScreenText !== undefined) b.onScreenText = slam;
    log(`template: title slam "${slam}"${req.slam ? '' : ' (picked from the mantra; choose another with --slam)'}`);
  } else {
    const shot = ep.shots.find((s) => s.text?.kind === 'bubble');
    if (!shot?.text) throw new Error('The perspective_twist template has no bubble');
    const n = countWords(mantra, lang);
    const maxWords = preset.typography.bubble.max_words;
    if (n > maxWords) throw new Error(`The mantra has ${n} words; a bubble holds at most ${maxWords}`);
    // Keep the bubble up long enough to read, up to the end of its shot.
    const at = shot.text.at ?? 0;
    const need = preset.text_timing.min_hold_sec + preset.text_timing.per_word_sec * n;
    const room = shot.durationSec - at;
    if (need > room + 1e-6)
      throw new Error(`"${mantra}" needs ${need.toFixed(1)} s on screen but the complaint shot leaves ${room.toFixed(1)} s; use a shorter line or a longer --duration`);
    shot.text.content = mantra;
    shot.text.durationSec = Math.min(room, Math.max(shot.text.durationSec ?? 0, Math.ceil(need * fps) / fps));
    for (const b of ep.story.beats) {
      if (b.id !== shot.beatId) continue;
      b.onScreenText = mantra;
      if (b.dialogue) b.dialogue = b.dialogue.map((d) => ({ ...d, line: mantra }));
    }
  }

  ep.metadata = {
    title: mantra,
    description: DESCRIPTIONS[req.type][lang](mantra),
    hashtags: lang === 'th' ? HASHTAGS_TH : preset.metadata.hashtags_default,
  };
  return ep;
}
