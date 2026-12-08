// The Emotion Director. It lays out the beat grid of a story type, fills in a shot's grade and
// music from its beat's emotion when a story left them out, and lints an episode for the rules
// the QA gate would otherwise only catch after a full render.

import { CAMERA_MOVES, FRAMINGS, GRADES, MUSIC, SCENES } from '../catalog.ts';
import { countWords, type Episode } from '../schema.ts';
import type { Preset } from '../preset.ts';
import { textItems } from '../export.ts';
import { getScene } from '../render/scenes/index.ts';

export type StoryType = 'struggle_rise' | 'perspective_twist';

export interface Direction {
  grade?: string;
  framing?: string;
  camera?: string;
  music?: string;
}

export interface PlannedBeat {
  id: string;
  name: string;
  startSec: number;
  endSec: number;
  emotion: { label: string; valence: number; intensity: number };
  direction: Direction;
  /** Extra notes from the preset, such as "near_silence" or "loop to the first frame". */
  notes: string[];
}

const has = (list: readonly string[], v: unknown): v is string => typeof v === 'string' && (list as readonly unknown[]).includes(v);

/** The emotion map's suggestion for one emotion, limited to what the catalog can render. */
export function directionFor(label: string, preset: Preset): Direction {
  const m = preset.emotion_map[label];
  if (!m) return {};
  const d: Direction = {};
  if (has(GRADES, m.grade)) d.grade = m.grade;
  if (has(FRAMINGS, m.framing)) d.framing = m.framing;
  if (has(CAMERA_MOVES, m.camera)) d.camera = m.camera;
  if (has(MUSIC, m.music)) d.music = m.music;
  return d;
}

/** Beats of a story type for a given duration, with boundaries on half seconds. */
export function planBeats(type: StoryType, durationSec: number, preset: Preset): PlannedBeat[] {
  const st = preset.story_types[type];
  if (!st) throw new Error(`The preset has no story type "${type}"`);
  const at = (f: number) => Math.round(f * durationSec * 2) / 2;
  return st.beats.map((b, i) => {
    const extra = b as Record<string, unknown>;
    const direction = directionFor(b.emotion.label, preset);
    // A beat's own settings in the preset win over the emotion map.
    if (has(GRADES, b.grade)) direction.grade = b.grade;
    if (has(CAMERA_MOVES, b.camera)) direction.camera = b.camera;
    if (has(MUSIC, extra.music)) direction.music = extra.music;
    const notes: string[] = [];
    if (b.audio === 'near_silence') {
      notes.push('near silence: no music bed, only a heartbeat or room tone');
      direction.music = 'heartbeat_only';
    }
    if (b.loop_to_first_frame) notes.push('end on a frame that matches the first frame, so the Short loops');
    return {
      id: `b${i + 1}`,
      name: b.name,
      startSec: i === 0 ? 0 : at(b.range[0]),
      endSec: i === st.beats.length - 1 ? durationSec : at(b.range[1]),
      emotion: { ...b.emotion },
      direction,
      notes,
    };
  });
}

/**
 * Fill each shot's grade and music from its beat's emotion where the story left them out.
 * Works on raw JSON (before the schema adds its defaults) and returns a copy.
 */
export function applyEmotionDefaults(raw: unknown, preset: Preset): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const ep = structuredClone(raw) as { story?: { beats?: unknown[] }; shots?: unknown[] };
  const beats = new Map<string, { label?: string }>();
  for (const b of ep.story?.beats ?? []) {
    const beat = b as { id?: string; emotion?: { label?: string } };
    if (typeof beat.id === 'string') beats.set(beat.id, { label: beat.emotion?.label });
  }
  for (const s of ep.shots ?? []) {
    const shot = s as { beatId?: string; grade?: string; audio?: { music?: string } };
    const label = shot.beatId ? beats.get(shot.beatId)?.label : undefined;
    if (!label) continue;
    const d = directionFor(label, preset);
    if (shot.grade === undefined && d.grade) shot.grade = d.grade;
    if (d.music && (shot.audio === undefined || shot.audio.music === undefined)) shot.audio = { ...(shot.audio ?? {}), music: d.music };
  }
  return ep;
}

export interface LintIssue {
  level: 'error' | 'warn';
  where: string;
  message: string;
}

/** Checks that need no rendering. Errors are things the QA gate would fail. */
export function lintEpisode(ep: Episode, preset: Preset): LintIssue[] {
  const out: LintIssue[] = [];
  const err = (where: string, message: string) => out.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => out.push({ level: 'warn', where, message });
  const lang = ep.story.language;
  const st: { max_bubbles?: number; title_slam_words?: number } = preset.story_types[ep.story.type] ?? {};

  // Duration.
  const dur = preset.canvas.duration_sec;
  if (ep.story.durationSec < dur.min || ep.story.durationSec > dur.max)
    warn('story', `durationSec ${ep.story.durationSec} is outside the preset's ${dur.min}–${dur.max} s`);

  // The hook: something moves in the first seconds.
  const hook = preset.qa.hook_within_sec;
  const early = ep.shots.filter((s) => s.startSec < hook);
  const moves = early.some(
    (s) =>
      s.camera.move !== 'static' ||
      s.cast.some((c) => c.osc.length > 0) ||
      s.actions.some((a) => s.startSec + a.at < hook) ||
      s.tracks.some((t) => t.keys.length > 1) ||
      s.vfx.some((v) => v.type === 'rain' || v.type === 'dust' || v.type === 'embers' || v.type === 'debris'),
  );
  if (!moves) warn('hook', `nothing moves in the first ${hook} s (camera, actions, oscillation, tracks or particles)`);
  if (!early.some((s) => s.audio.music !== 'none' || s.audio.ambience !== 'none' || s.audio.sfx.length > 0))
    warn('hook', `the first ${hook} s are silent`);

  // Text: reading time, words, counts.
  const tt = preset.text_timing;
  const items = textItems(ep);
  for (const t of items) {
    const words = countWords(t.content, lang);
    const need = tt.min_hold_sec + tt.per_word_sec * words;
    const shown = t.end - t.start;
    if (shown < need - 1e-6) err(`shot ${t.shotId}`, `"${t.content}" shows for ${shown.toFixed(2)} s; ${words} words need ${need.toFixed(2)} s`);
    if (t.kind === 'bubble' && words > preset.typography.bubble.max_words)
      err(`shot ${t.shotId}`, `the bubble has ${words} words (max ${preset.typography.bubble.max_words})`);
    if (t.kind === 'title_slam' && st.title_slam_words !== undefined && words > st.title_slam_words)
      err(`shot ${t.shotId}`, `the title slam "${t.content}" has ${words} words (max ${st.title_slam_words})`);
  }
  const bubbles = items.filter((t) => t.kind === 'bubble').length;
  if (st.max_bubbles !== undefined && bubbles > st.max_bubbles) err('text', `${bubbles} bubbles (max ${st.max_bubbles} for ${ep.story.type})`);
  if (ep.story.type === 'struggle_rise' && items.filter((t) => t.kind === 'title_slam').length !== 1)
    err('text', 'a struggle_rise episode needs exactly one title_slam: it is the peak the mix and the QA gate are built around');
  if (ep.story.type === 'perspective_twist' && bubbles === 0) warn('text', 'a perspective_twist episode usually opens its conflict with one speech bubble');
  for (const s of ep.shots) {
    if (s.text?.kind === 'bubble' && !s.text.speakerId && s.cast.length > 1)
      warn(`shot ${s.id}`, 'the bubble has no speakerId, so it points at the first cast member');
  }

  // Scenes: spots, params, tracks.
  for (const s of ep.shots) {
    const info = SCENES.find((x) => x.id === s.sceneId);
    const scene = getScene(s.sceneId);
    for (const c of s.cast) {
      if (c.spot && !scene.spots[c.spot])
        err(`shot ${s.id}`, `${c.characterId}: scene ${s.sceneId} has no spot "${c.spot}" (spots: ${Object.keys(scene.spots).join(', ')})`);
    }
    for (const k of Object.keys(s.sceneParams))
      if (info && !(k in info.params)) warn(`shot ${s.id}`, `scene ${s.sceneId} has no param "${k}" (params: ${Object.keys(info.params).join(', ')})`);
    for (const tr of s.tracks) {
      const m = /^char\.([^.]+)\./.exec(tr.target);
      if (m && !s.cast.some((c) => c.characterId === m[1])) warn(`shot ${s.id}`, `track ${tr.target} names ${m[1]}, who is not in the cast`);
      if (tr.keys.some((k) => k.t > s.durationSec + 1e-3)) warn(`shot ${s.id}`, `track ${tr.target} has keys after the shot ends`);
    }
    for (const x of s.audio.sfx) if (x.at > s.durationSec + 1e-3) warn(`shot ${s.id}`, `sfx ${x.id} at ${x.at} s is after the shot ends`);
  }
  for (const b of ep.story.beats) if (!ep.shots.some((s) => s.beatId === b.id)) warn(`beat ${b.id}`, 'no shot belongs to this beat');

  // Metadata and originality.
  const titleWords = countWords(ep.metadata.title, lang);
  if (titleWords > 6) warn('metadata', `the title has ${titleWords} words (max 6)`);
  const ref = preset.qa.reference;
  if (ref) {
    const norm = (v: string) => v.trim().toLowerCase();
    const titles = new Set(ref.titles.map(norm));
    for (const v of [ep.metadata.title, ...items.map((t) => t.content)])
      if (titles.has(norm(v))) err('originality', `"${v}" is the title of a reference video`);
    for (const h of ref.handles) {
      const hay = `${ep.settings.watermark} ${ep.metadata.description} ${ep.metadata.hashtags.join(' ')}`.toLowerCase();
      if (hay.includes(h.toLowerCase())) err('originality', `the episode names the reference channel "${h}"`);
    }
  }
  return out;
}

export function formatIssues(issues: LintIssue[]): string {
  return issues.map((i) => `${i.level === 'error' ? 'error' : 'warn '} ${i.where}: ${i.message}`).join('\n');
}
