import { z } from 'zod';
import {
  ACCESSORIES,
  AMBIENCE,
  ARCHETYPES,
  CAMERA_MOVES,
  FACES,
  FRAMINGS,
  GRADES,
  HOLDS,
  MUSIC,
  POSES,
  SFX,
  TRANSITIONS,
  VFX,
  sceneIds,
} from './catalog.ts';

const id = z.string().min(1);

export const EmotionZ = z.object({
  label: z.string(),
  valence: z.number().min(-1).max(1),
  intensity: z.number().min(0).max(1),
});

export const BeatZ = z.object({
  id,
  name: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().positive(),
  purpose: z.string(),
  emotion: EmotionZ,
  dialogue: z.array(z.object({ speakerId: id, line: z.string() })).optional(),
  onScreenText: z.string().optional(),
});

export const StoryZ = z.object({
  id,
  mantra: z.string().min(1),
  type: z.enum(['perspective_twist', 'struggle_rise']),
  language: z.enum(['th', 'en']),
  durationSec: z.number().min(3).max(60),
  logline: z.string(),
  lesson: z.string(),
  beats: z.array(BeatZ).min(1),
});

export const CharacterZ = z.object({
  id,
  name: z.string(),
  archetype: z.enum(ARCHETYPES),
  headScale: z.number().min(0.6).max(1.6).default(1),
  heightScale: z.number().min(0.5).max(1.5).default(1),
  outlinePx: z.number().min(2).max(12).default(5),
  colors: z.object({
    body: z.string(),
    accent: z.string(),
    shirt: z.string().optional(),
    pants: z.string().optional(),
    shoes: z.string().optional(),
    hair: z.string().optional(),
  }),
  props: z.array(z.enum(ACCESSORIES)).default([]),
  sleeves: z.enum(['none', 'short', 'long']).default('short'),
  pantsLength: z.enum(['none', 'shorts', 'long']).default('long'),
  faceDetail: z.enum(['none', 'brows', 'brows_beard', 'closed_eyes']).default('none'),
  poses: z.array(z.enum(POSES)).default([]),
});

export const OscZ = z.object({
  joint: z.string(),
  amp: z.number(),
  periodSec: z.number().positive(),
  phase: z.number().optional(),
});

export const CastZ = z.object({
  characterId: id,
  x: z.number().optional(),
  y: z.number().optional(),
  spot: z.string().optional(),
  anchor: z.enum(['hip', 'feet']).default('feet'),
  scale: z.number().positive().default(1),
  facing: z.union([z.literal(1), z.literal(-1)]).default(1),
  pose: z.enum(POSES),
  hold: z.enum(HOLDS).default('none'),
  face: z.enum(FACES).default('none'),
  osc: z.array(OscZ).default([]),
  z: z.number().default(0),
  tint: z.number().min(-1).max(1).default(0),
  /** Keep the near hand on a scene prop (e.g. "boulder"); the renderer moves the character to touch it. */
  touch: z.string().optional(),
});

export const ActionZ = z.object({
  characterId: id,
  pose: z.enum(POSES).optional(),
  at: z.number().min(0),
  durationSec: z.number().min(0).default(0.5),
  easing: z.string().optional(),
  hold: z.enum(HOLDS).optional(),
  face: z.enum(FACES).optional(),
  facing: z.union([z.literal(1), z.literal(-1)]).optional(),
  osc: z.array(OscZ).optional(),
});

export const KeyZ = z.object({ t: z.number().min(0), v: z.number(), ease: z.string().optional() });
export const TrackZ = z.object({ target: z.string().regex(/^(char|prop|scene|camera|fx)\.[\w.]+$/), keys: z.array(KeyZ).min(1) });

export const CamZ = z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() });

export const VfxZ = z.object({
  type: z.enum(VFX),
  at: z.number().min(0).default(0),
  durationSec: z.number().positive().optional(),
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).default({}),
});

export const TextZ = z.object({
  kind: z.enum(['bubble', 'title_slam', 'caption']),
  content: z.string().min(1),
  speakerId: z.string().optional(),
  at: z.number().min(0).default(0),
  durationSec: z.number().positive().optional(),
  anchor: z.object({ x: z.number(), y: z.number() }).optional(),
});

export const AudioZ = z.object({
  music: z.enum(MUSIC).default('none'),
  musicGainDb: z.number().default(0),
  ambience: z.enum(AMBIENCE).default('none'),
  ambienceGainDb: z.number().default(0),
  sfx: z.array(z.object({ id: z.enum(SFX), at: z.number().min(0), gainDb: z.number().default(0) })).default([]),
});

export const ShotZ = z.object({
  id,
  beatId: id,
  startSec: z.number().min(0),
  durationSec: z.number().positive(),
  sceneId: z.string().refine((s) => sceneIds.includes(s), { message: `sceneId must be one of: ${sceneIds.join(', ')}` }),
  sceneParams: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).default({}),
  framing: z.enum(FRAMINGS),
  camera: z.object({
    move: z.enum(CAMERA_MOVES),
    from: CamZ.optional(),
    to: CamZ.optional(),
    easing: z.string().optional(),
    shakePx: z.number().min(0).optional(),
  }),
  cast: z.array(CastZ).default([]),
  actions: z.array(ActionZ).default([]),
  tracks: z.array(TrackZ).default([]),
  grade: z.enum(GRADES).default('neutral'),
  vfx: z.array(VfxZ).default([]),
  text: TextZ.optional(),
  audio: AudioZ.default({ music: 'none', musicGainDb: 0, ambience: 'none', ambienceGainDb: 0, sfx: [] }),
  transitionIn: z.enum(TRANSITIONS).default('cut'),
});

export const MetadataZ = z.object({
  title: z.string().min(1),
  description: z.string(),
  hashtags: z.array(z.string()).max(15),
});

export const SettingsZ = z.object({
  watermark: z.string().default('@YourChannel'),
  seed: z.number().int().default(7),
  auraPalette: z.enum(['aura_peak', 'aura_peak_alt']).default('aura_peak_alt'),
});

export const EpisodeZ = z
  .object({
    story: StoryZ,
    characters: z.array(CharacterZ).min(1),
    shots: z.array(ShotZ).min(1),
    metadata: MetadataZ,
    settings: SettingsZ.default({ watermark: '@YourChannel', seed: 7, auraPalette: 'aura_peak_alt' }),
  })
  .superRefine((ep, ctx) => {
    const eps = 1e-3;
    const { story, shots, characters } = ep;
    // Beats are sorted, contiguous and cover the whole duration.
    story.beats.forEach((b, i) => {
      if (b.endSec <= b.startSec) ctx.addIssue({ code: 'custom', message: `beat ${b.id}: endSec must be after startSec` });
      const prevEnd = i === 0 ? 0 : story.beats[i - 1].endSec;
      if (Math.abs(b.startSec - prevEnd) > eps)
        ctx.addIssue({ code: 'custom', message: `beat ${b.id} starts at ${b.startSec}s but the previous beat ends at ${prevEnd}s` });
    });
    const lastBeat = story.beats[story.beats.length - 1];
    if (Math.abs(lastBeat.endSec - story.durationSec) > eps)
      ctx.addIssue({ code: 'custom', message: `the last beat ends at ${lastBeat.endSec}s, not at durationSec ${story.durationSec}s` });
    // Shots are sorted, contiguous and cover the whole duration.
    let cursor = 0;
    for (const s of shots) {
      if (Math.abs(s.startSec - cursor) > eps)
        ctx.addIssue({ code: 'custom', message: `shot ${s.id} starts at ${s.startSec}s but should start at ${cursor}s` });
      cursor = s.startSec + s.durationSec;
    }
    if (Math.abs(cursor - story.durationSec) > eps)
      ctx.addIssue({ code: 'custom', message: `shots end at ${cursor}s, not at durationSec ${story.durationSec}s` });
    const beatIds = new Set(story.beats.map((b) => b.id));
    const charIds = new Set(characters.map((c) => c.id));
    for (const s of shots) {
      if (!beatIds.has(s.beatId)) ctx.addIssue({ code: 'custom', message: `shot ${s.id}: unknown beatId ${s.beatId}` });
      for (const c of s.cast)
        if (!charIds.has(c.characterId)) ctx.addIssue({ code: 'custom', message: `shot ${s.id}: unknown characterId ${c.characterId}` });
      for (const a of s.actions) {
        if (!s.cast.some((c) => c.characterId === a.characterId))
          ctx.addIssue({ code: 'custom', message: `shot ${s.id}: action for ${a.characterId}, who is not in the cast` });
        if (a.at > s.durationSec + eps) ctx.addIssue({ code: 'custom', message: `shot ${s.id}: action at ${a.at}s is after the shot ends` });
      }
      if (s.text?.kind === 'bubble' && s.text.speakerId && !s.cast.some((c) => c.characterId === s.text!.speakerId))
        ctx.addIssue({ code: 'custom', message: `shot ${s.id}: bubble speaker ${s.text.speakerId} is not in the cast` });
      if (s.text && s.text.at > s.durationSec)
        ctx.addIssue({ code: 'custom', message: `shot ${s.id}: text starts after the shot ends` });
    }
  });

export type Story = z.infer<typeof StoryZ>;
export type Beat = z.infer<typeof BeatZ>;
export type Character = z.infer<typeof CharacterZ>;
export type Cast = z.infer<typeof CastZ>;
export type Action = z.infer<typeof ActionZ>;
export type Osc = z.infer<typeof OscZ>;
export type Track = z.infer<typeof TrackZ>;
export type Shot = z.infer<typeof ShotZ>;
export type Vfx = z.infer<typeof VfxZ>;
export type ShotText = z.infer<typeof TextZ>;
export type Episode = z.infer<typeof EpisodeZ>;
export type EpisodeInput = z.input<typeof EpisodeZ>;

/** Count words; Thai has no spaces, so use the ICU word segmenter. */
export function countWords(text: string, language: string): number {
  const seg = new Intl.Segmenter(language === 'th' ? 'th' : 'en', { granularity: 'word' });
  let n = 0;
  for (const s of seg.segment(text)) if (s.isWordLike) n++;
  return n;
}

export function parseEpisode(data: unknown): Episode {
  const res = EpisodeZ.safeParse(data);
  if (!res.success) throw new Error('Episode is invalid:\n' + z.prettifyError(res.error));
  return res.data;
}
