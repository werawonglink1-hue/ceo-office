import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';
import { z } from 'zod';
import { EmotionZ } from './schema.ts';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_PRESET = path.resolve(PROJECT_ROOT, '../presets/simply-parable.yaml');

const pair = z.tuple([z.number(), z.number()]);

const PresetZ = z.object({
  id: z.string(),
  version: z.number(),
  canvas: z.object({
    width: z.number().int(),
    height: z.number().int(),
    fps: z.number().int(),
    duration_sec: z.object({ min: z.number(), target: z.number(), max: z.number() }),
    safe_zone: z.object({ x: pair, y: pair }),
    top_black_band: z.number(),
    watermark: z.object({
      text: z.string(),
      position: pair,
      opacity: z.number(),
      font: z.string(),
      size_px: z.number(),
    }),
  }),
  palette: z.record(z.string(), z.record(z.string(), z.string())),
  typography: z.object({
    latin: z.object({ family: z.string(), weight: z.number() }),
    thai: z.object({ family: z.string(), weight: z.number(), fallback: z.string().optional() }),
    bubble: z.object({
      uppercase: z.boolean(),
      size_px: z.number(),
      max_words: z.number(),
      corner_radius: z.number(),
      border_px: z.number(),
    }),
    title_slam: z.object({ size_px: z.number(), letter_spacing: z.number(), glow: z.boolean() }),
  }),
  character: z
    .object({
      head_to_body_ratio: z.number(),
      outline_px: pair,
      idle: z.object({ breathing_scale: z.number(), breathing_period_sec: z.number() }),
      poses: z.array(z.string()),
    })
    .passthrough(),
  story_types: z.record(
    z.string(),
    z.object({
      max_bubbles: z.number().optional(),
      title_slam_words: z.number().optional(),
      beats: z.array(
        z
          .object({
            name: z.string(),
            range: pair,
            emotion: EmotionZ,
            grade: z.string().optional(),
            camera: z.string().optional(),
            audio: z.string().optional(),
            loop_to_first_frame: z.boolean().optional(),
          })
          .passthrough(),
      ),
    }),
  ),
  emotion_map: z.record(
    z.string(),
    z.object({
      grade: z.string(),
      key_light_k: z.number(),
      vignette: z.number(),
      framing: z.string(),
      camera: z.string(),
      tempo: z.number(),
      music: z.string(),
    }),
  ),
  motion: z.object({
    default_easing: z.string(),
    bubble_pop: z.object({ from_scale: z.number(), to_scale: z.number(), frames: z.number(), easing: z.string() }),
    title_slam: z.object({
      overshoot_scale: z.number(),
      frames: z.number(),
      camera_shake_px: z.number(),
      shake_decay_frames: z.number(),
    }),
    slow_motion_at_peak: z.number(),
    lightning_flicker_frames: pair,
    flashback_transition: z.object({ type: z.string(), frames: pair, alt: z.string() }),
    particles: z.array(z.string()),
  }),
  text_timing: z.object({ min_hold_sec: z.number(), per_word_sec: z.number() }),
  audio: z.object({
    layers: z.array(z.string()),
    silence_before_peak_sec: pair,
    loudness: z.object({ integrated_lufs: z.number(), true_peak_dbtp: z.number(), lra: z.number() }),
    sample_rate: z.number(),
    licensing: z.string(),
  }),
  export: z.object({
    container: z.string(),
    video: z.object({
      codec: z.string(),
      profile: z.string(),
      pix_fmt: z.string(),
      crf: z.number(),
      preset: z.string(),
      color: z.string(),
    }),
    audio: z.object({ codec: z.string(), bitrate: z.string(), sample_rate: z.number(), channels: z.number() }),
    faststart: z.boolean(),
    preview: z.object({ width: z.number(), height: z.number(), crf: z.number(), preset: z.string() }),
    extras: z.array(z.string()),
  }),
  metadata: z.object({ title_rule: z.string(), hashtags_default: z.array(z.string()) }),
  qa: z.object({
    hook_within_sec: z.number(),
    check_text_reading_time: z.boolean(),
    check_safe_zone: z.boolean(),
    check_silence_before_peak: z.boolean(),
    loudness_tolerance_lu: z.number(),
    require: z.object({
      width: z.number(),
      height: z.number(),
      fps: z.number(),
      vcodec: z.string(),
      acodec: z.string(),
    }),
    originality: z.string(),
    /** Names and titles of the reference channel that our episodes must not use. */
    reference: z.object({ handles: z.array(z.string()), titles: z.array(z.string()) }).optional(),
  }),
});

export type Preset = z.infer<typeof PresetZ>;

export function loadPreset(file: string = DEFAULT_PRESET): Preset {
  const raw = loadYaml(fs.readFileSync(file, 'utf8'));
  const res = PresetZ.safeParse(raw);
  if (!res.success) throw new Error(`Preset ${file} is invalid:\n` + z.prettifyError(res.error));
  return res.data;
}

/** Palette lookup with a fallback, so scenes keep working if a preset leaves a color out. */
export function pal(preset: Preset, group: string, key: string, fallback: string): string {
  return preset.palette[group]?.[key] ?? fallback;
}
