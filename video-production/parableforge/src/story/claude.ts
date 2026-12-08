// The Claude story provider: writes a new episode for a mantra with the Messages API, validates
// it with the episode schema and the director's lint, and sends any problems back for a fix.
//
// The reply is plain JSON text checked in code. Structured outputs would not fit this schema:
// the strict JSON schema closes every object (additionalProperties: false), which would empty
// the free-form sceneParams and vfx params maps, and cross-field rules such as contiguous shots
// cannot be expressed there anyway.

import Anthropic from '@anthropic-ai/sdk';
import fs from 'node:fs';
import path from 'node:path';
import { catalogText } from '../catalog.ts';
import { PROJECT_ROOT, type Preset } from '../preset.ts';
import { EpisodeZ, type Episode } from '../schema.ts';
import { applyEmotionDefaults, lintEpisode, planBeats, type PlannedBeat } from './director.ts';
import { seedFor, storyId, TEMPLATE_FILES } from './template.ts';
import type { StoryRequest } from './index.ts';

export interface ClaudeOptions {
  /** A model id. Default: PARABLE_CLAUDE_MODEL, else the newest Opus model the account can use. */
  model?: string;
  /** Requests before giving up on an episode that does not validate (default 3). */
  maxAttempts?: number;
  /** Inject a client (tests). Default: new Anthropic(), which reads the usual credentials. */
  client?: Anthropic;
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** The model to use: the option, the environment, or the newest Opus model on the account. */
export async function resolveModel(client: Anthropic, explicit?: string): Promise<string> {
  const pinned = explicit ?? process.env.PARABLE_CLAUDE_MODEL;
  if (pinned) return pinned;
  let best: { id: string; created: number } | undefined;
  for await (const m of client.models.list()) {
    if (!m.id.startsWith('claude-opus')) continue;
    const created = Date.parse(m.created_at);
    if (!best || created > best.created) best = { id: m.id, created };
  }
  if (!best) throw new Error('No Claude Opus model is available to this account; set PARABLE_CLAUDE_MODEL to the model to use.');
  return best.id;
}

function example(type: keyof typeof TEMPLATE_FILES): string {
  const raw = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'episodes', TEMPLATE_FILES[type]), 'utf8'));
  return JSON.stringify(raw);
}

/** The system prompt. It does not depend on the request, so it is cached across requests. */
export function systemPrompt(preset: Preset): string {
  const tt = preset.text_timing;
  const sz = preset.canvas.safe_zone;
  const W = preset.canvas.width;
  const H = preset.canvas.height;
  const d = preset.canvas.duration_sec;
  const ref = preset.qa.reference;
  return `You write episodes for ParableForge. ParableForge turns one JSON episode into a finished vertical Short (${W}x${H}, ${preset.canvas.fps} fps) drawn entirely by code. Every scene, pose, effect and sound comes from the catalog below, and the renderer does exactly what the JSON says: an id that is not in the catalog is an error, and nothing happens that the JSON does not ask for.

THE STYLE
A wordless animated parable of ${d.min}–${d.max} seconds about one mantra. Faceless white figures with capsule limbs and a thick dark outline, dark rooms lit by one warm bulb, rain on the windows, slow camera moves, sparse piano and room tone. The story turns once: by the end the viewer understands something they did not at the start. Text is rare: one or two short lines in the whole episode.

STORY TYPES
- struggle_rise: one hero, no dialogue. Hook (an effort already under way) -> struggle -> a fall to the brink -> the breaking point in near silence -> transformation (aura, light cracks, lightning) -> the title slam at the peak: ONE word, the heart of the mantra -> a short tail whose last frame matches the first, so the Short loops. The stage is storm_mountain: the hero pushes the boulder up the slope; place both with the tracks char.<id>.s and prop.boulder.s (0 = cliff edge, 1 = summit) and keep the hero's hand on the boulder with "touch": "boulder". Every struggle_rise shares this stage, so make the episode its own through its events, timing and camera (where the hero slips, what cracks, how dawn arrives) and through its word.
- perspective_twist: an everyday conflict at home. Hook -> one speech bubble with the complaint (the mantra, or a short line built on it) -> a desaturated flashback, opened by a caption such as "20 years ago", showing what the other person went through -> the return, where the realization lands in near silence before a soft chord -> a warm resolve with a small act of care. Use the home and work scenes. The flashback uses the grade flashback_desat and a dissolve; a younger self is a separate character with the same identity colour family.

THE EPISODE JSON
The examples below show every field. In short:
- story: id (lowercase slug), mantra, type, language, durationSec, logline, lesson, beats [{id, name, startSec, endSec, purpose, emotion {label, valence -1..1, intensity 0..1}, dialogue?, onScreenText?}].
- characters: [{id, name, archetype, headScale, heightScale, colors {body, accent, shirt, pants, shoes, hair}, props, sleeves, pantsLength, faceDetail}]. Give each character one identity colour and one or two props, the same in every shot.
- shots: [{id, beatId, startSec, durationSec, sceneId, sceneParams, framing, camera {move, from {x, y, zoom}, to {x, y, zoom}, easing}, cast [{characterId, spot or x, pose, hold, face, osc, scale, facing, z, touch}], actions [{characterId, at, durationSec, pose?, hold?, face?, facing?, osc?}], tracks [{target, keys [{t, v, ease?}]}], grade, vfx [{type, at, durationSec, params}], text {kind, content, speakerId?, at, durationSec}, audio {music, musicGainDb, ambience, ambienceGainDb, sfx [{id, at, gainDb}]}, transitionIn}].
- Shot startSec is seconds from the start of the episode. Every other time inside a shot (actions, text, vfx, sfx, track keys) is seconds from the start of that shot.
- Camera x and y are the world point at the centre of the screen; world units are screen pixels at zoom 1, and the indoor floor is at y=1380.
- metadata: {title, description, hashtags}. settings: {watermark: "@YourChannel", seed, auraPalette: "aura_peak_alt"}.

RULES (the validator and the QA gate check these)
- Beats cover 0..durationSec in order with no gaps; so do shots, each startSec equal to the previous shot's end. Every shot names an existing beat; every cast member is a defined character; every action is for a cast member of its shot and starts inside the shot.
- The first ${preset.qa.hook_within_sec} seconds already move (a camera push, an action or an oscillation) and already have sound.
- Text stays on screen for at least ${tt.min_hold_sec} s + ${tt.per_word_sec} s per word. A bubble holds at most ${preset.typography.bubble.max_words} words. struggle_rise: no bubbles and exactly one title_slam of one word. perspective_twist: at most ${preset.story_types.perspective_twist?.max_bubbles ?? 2} bubbles, usually one.
- Safe zone: at the middle of each shot every character's head and hip must be on screen inside x ${(W * sz.x[0]).toFixed(0)}–${(W * sz.x[1]).toFixed(0)} and y ${(H * sz.y[0]).toFixed(0)}–${(H * sz.y[1]).toFixed(0)}. Screen position = (world - camera) * zoom + (${W / 2}, ${H / 2}). With two characters in frame, keep the zoom low enough to hold both.
- The peak: struggle_rise ducks everything just before the title slam by itself; give the breaking point near silence (music heartbeat_only or none) and the slam shot music impact_boom with the sfx impact_boom.
- Sound: a music cue continues across shots that use the same id, so change the id only when the mood changes. Every shot has an ambience that fits its scene, and actions that make a sound get an sfx.
- Use only ids from the catalog, and only a scene's own spots and params.
- Originality: write a new plot for this mantra; do not retell the example stories.${ref ? ` Never use ${ref.titles.map((t) => `"${t}"`).join(' or ')} as a title and never name ${ref.handles.map((h) => `"${h}"`).join(' or ')}.` : ''}
- metadata.title is the mantra (6 words or fewer); the description is one or two sentences; 5–8 hashtags.

CATALOG
${catalogText()}

EXAMPLE EPISODES
They render and pass QA. Copy their format and their sense of timing, density and camera numbers, not their plots.
Example 1 (struggle_rise, English):
${example('struggle_rise')}

Example 2 (perspective_twist, Thai):
${example('perspective_twist')}

REPLY
Reply with the episode as one JSON object and nothing else: no prose before or after it and no code fence.`;
}

function beatLine(b: PlannedBeat): string {
  const d = b.direction;
  const sugg = [d.grade && `grade ${d.grade}`, d.framing && `framing ${d.framing}`, d.camera && `camera ${d.camera}`, d.music && `music ${d.music}`].filter(Boolean).join(', ');
  const e = b.emotion;
  return `- ${b.id} ${b.name} ${b.startSec}–${b.endSec} s: emotion ${e.label} (valence ${e.valence}, intensity ${e.intensity})${sugg ? `; suggested ${sugg}` : ''}${b.notes.length ? `; ${b.notes.join('; ')}` : ''}`;
}

export function requestPrompt(req: StoryRequest, preset: Preset, durationSec: number, seed: number): string {
  const lang =
    req.language === 'th'
      ? 'th: all on-screen text, the title and the description in Thai (hashtags may mix Thai and English)'
      : 'en: all on-screen text, the title and the description in English';
  return [
    'Write a new episode.',
    '',
    `mantra: ${JSON.stringify(req.mantra)}`,
    `type: ${req.type}`,
    `language: ${lang}`,
    `durationSec: ${durationSec}`,
    `seed: ${seed}`,
    ...(req.slam ? [`title slam word: ${JSON.stringify(req.slam)}`] : []),
    '',
    'Beat plan from the preset (you may move a boundary by up to a second):',
    ...planBeats(req.type, durationSec, preset).map(beatLine),
  ].join('\n');
}

/** The first JSON object in a reply, tolerating a code fence or stray prose around it. */
export function extractJson(text: string): unknown {
  let s = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  if (fence) s = fence[1];
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('the reply contains no JSON object');
  return JSON.parse(s.slice(a, b + 1));
}

/** Validate a candidate episode. Returns the episode, or the problems to send back. */
export function checkCandidate(raw: unknown, req: StoryRequest, preset: Preset, durationSec: number): { episode?: Episode; problems: string[] } {
  const filled = applyEmotionDefaults(raw, preset);
  const res = EpisodeZ.safeParse(filled);
  if (!res.success) {
    const problems = res.error.issues.slice(0, 40).map((i) => `${i.path.length ? i.path.join('.') : 'episode'}: ${i.message}`);
    if (res.error.issues.length > 40) problems.push(`... and ${res.error.issues.length - 40} more problems`);
    return { problems };
  }
  const ep = res.data;
  const problems: string[] = [];
  if (Math.abs(ep.story.durationSec - durationSec) > 0.5) problems.push(`story.durationSec is ${ep.story.durationSec}; it must be ${durationSec}`);
  for (const i of lintEpisode(ep, preset)) if (i.level === 'error') problems.push(`${i.where}: ${i.message}`);
  if (problems.length) return { problems };
  // Pin what the request decided.
  ep.story.mantra = req.mantra;
  ep.story.type = req.type;
  ep.story.language = req.language;
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(ep.story.id)) ep.story.id = storyId(req.mantra, req.type);
  return { episode: ep, problems };
}

function replyText(msg: Anthropic.Beta.BetaMessage): string {
  return msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}

export async function claudeEpisode(req: StoryRequest, preset: Preset, log: (m: string) => void = () => {}, opts: ClaudeOptions = {}): Promise<Episode> {
  const client = opts.client ?? new Anthropic();
  const model = await resolveModel(client, opts.model);
  const durationSec = req.durationSec ?? preset.canvas.duration_sec.target;
  const seed = req.seed ?? seedFor(req.mantra);
  const attempts = opts.maxAttempts ?? 3;
  const fallbacks = process.env.PARABLE_CLAUDE_FALLBACKS !== 'off';
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: requestPrompt(req, preset, durationSec, seed) }];
  const system = systemPrompt(preset);
  log(`claude: writing a ${req.type} episode with ${model}`);

  for (let n = 1; n <= attempts; n++) {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      cache_control: { type: 'ephemeral' },
      system: [{ type: 'text', text: system }],
      messages,
      ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
    });
    const msg = await stream.finalMessage();
    const u = msg.usage;
    log(`claude: attempt ${n}: ${u.input_tokens} input tokens (${u.cache_read_input_tokens ?? 0} from cache), ${u.output_tokens} output tokens, ${msg.model}`);
    if (msg.stop_reason === 'refusal') {
      const sd = msg.stop_details;
      throw new Error(`Claude declined to write this episode${sd?.category ? ` (${sd.category})` : ''}${sd?.explanation ? `: ${sd.explanation}` : ''}`);
    }
    // Keep the whole reply, thinking included, so the next turn continues the same conversation.
    messages.push({ role: 'assistant', content: msg.content as unknown as Anthropic.Beta.BetaContentBlockParam[] });
    let problems: string[] = [];
    if (msg.stop_reason === 'max_tokens') {
      problems = ['The reply was cut off at the output limit. Write a more compact episode (fewer shots, actions or keys) so the JSON is complete.'];
    } else {
      let raw: unknown;
      try {
        raw = extractJson(replyText(msg));
      } catch (e) {
        problems = [`The reply is not valid JSON: ${e instanceof Error ? e.message : String(e)}`];
      }
      if (problems.length === 0) {
        const res = checkCandidate(raw, req, preset, durationSec);
        if (res.episode) {
          res.episode.settings.seed = seed;
          return res.episode;
        }
        problems = res.problems;
      }
    }
    log(`claude: attempt ${n} has ${problems.length} problem(s):\n  ${problems.slice(0, 8).join('\n  ')}`);
    if (n === attempts) break;
    messages.push({
      role: 'user',
      content: `The episode did not pass validation. Fix every problem below and reply with the complete corrected episode as one JSON object, nothing else.\n- ${problems.join('\n- ')}`,
    });
  }
  throw new Error(`Claude did not produce a valid episode in ${attempts} attempts`);
}
