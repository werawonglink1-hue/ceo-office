// Draws one finished frame (world, characters, effects, grade, text) at a point in time.

import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { Character, Episode, Shot } from '../schema.ts';
import type { Preset } from '../preset.ts';
import { ease } from '../math.ts';
import { registerFonts } from '../fonts.ts';
import { castStates, evalCamera, sceneParams, shotIndexAt, trackValues, type CharState } from './timeline.ts';
import { getScene } from './scenes/index.ts';
import type { Cam, Params, SceneFrame } from './scenes/types.ts';
import { drawCharacter } from './rig.ts';
import { applyGrade } from './grade.ts';
import {
  drawAuraBack,
  drawDebris,
  drawDust,
  drawEmbers,
  drawGodRays,
  drawHeartbeatPulse,
  drawLightCracks,
  drawLightningArcs,
  drawRain,
  drawSkyLightning,
  drawWhiteFlash,
  isActive,
  shakeOffset,
  type AuraColors,
} from './vfx.ts';
import { drawBubble, drawCaption, drawTitleSlam, drawWatermark, type TextBox } from './text.ts';

export const W = 1080;
export const H = 1920;

export interface RenderOptions {
  /** Output scale: 1 = 1080x1920, 0.5 = 540x960. */
  scale?: number;
  /** Optional per-frame overrides and extra layers (e.g. a precomputed performance). */
  hooks?: RenderHooks;
}

/**
 * Hooks let a precomputed performance drive the frame: replace character skeletons, scene params
 * and the camera, and add layers. All optional; without hooks the renderer behaves as before.
 */
export interface RenderHooks {
  /** After the timeline is evaluated: mutate params and states[i].sk in place, optionally return a camera. */
  frame?(e: { shot: Shot; t: number; T: number; frame: number; params: Params; states: CharState[] }): { cam?: Cam } | void;
  /** World space, after the scene's back layer, before auras and characters. */
  underCharacters?(ctx: SKRSContext2D, f: SceneFrame, states: CharState[]): void;
  /** World space, after characters, the front layer and world effects. */
  overWorld?(ctx: SKRSContext2D, f: SceneFrame, states: CharState[]): void;
  /** Screen space, after screen effects (rain etc.) and before the grade. */
  screen?(ctx: SKRSContext2D, f: SceneFrame): void;
}

export interface FrameInfo {
  shotId: string;
  cam: Cam;
  states: CharState[];
  /** Text drawn in this frame and its screen box. */
  text: { kind: string; content: string; box: TextBox } | null;
}

export class FrameRenderer {
  readonly S: number;
  readonly pxW: number;
  readonly pxH: number;
  private world: Canvas;
  private a: Canvas;
  private b: Canvas;
  private out: Canvas;
  private chars: Map<string, Character>;
  private hooks: RenderHooks;
  lastInfo: FrameInfo | null = null;

  constructor(
    readonly ep: Episode,
    readonly preset: Preset,
    opts: RenderOptions = {},
  ) {
    registerFonts();
    this.S = opts.scale ?? 1;
    this.pxW = Math.round(W * this.S);
    this.pxH = Math.round(H * this.S);
    this.world = createCanvas(this.pxW, this.pxH);
    this.a = createCanvas(this.pxW, this.pxH);
    this.b = createCanvas(this.pxW, this.pxH);
    this.out = createCanvas(this.pxW, this.pxH);
    this.chars = new Map(ep.characters.map((c) => [c.id, c]));
    this.hooks = opts.hooks ?? {};
  }

  get fps(): number {
    return this.preset.canvas.fps;
  }

  private aura(): AuraColors {
    const p = this.preset.palette[this.ep.settings.auraPalette] ?? {};
    return { core: p.core ?? '#FFE3B0', mid: p.mid ?? '#EF4239', outer: p.outer ?? '#5C060B' };
  }

  /** Render the frame at episode time T (seconds). The returned canvas is reused between calls. */
  render(T: number, frame = Math.round(T * this.fps)): Canvas {
    const i = shotIndexAt(this.ep, T);
    const shot = this.ep.shots[i];
    const local = T - shot.startSec;
    const ctx = this.out.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dissolveSec = this.preset.motion.flashback_transition.frames[1] / this.fps;
    if (i > 0 && shot.transitionIn === 'dissolve' && local < dissolveSec) {
      const prev = this.ep.shots[i - 1];
      this.renderShot(i - 1, prev.startSec + prev.durationSec - 1e-4, this.b, frame);
      this.renderShot(i, T, this.a, frame);
      ctx.globalAlpha = 1;
      ctx.drawImage(this.b, 0, 0);
      ctx.globalAlpha = ease('easeInOutSine', local / dissolveSec);
      ctx.drawImage(this.a, 0, 0);
      ctx.globalAlpha = 1;
    } else {
      this.renderShot(i, T, this.out, frame);
    }
    if (i > 0 && shot.transitionIn === 'white_flash' && local < 0.14) {
      const k = 1 - local / 0.14;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(255,255,255,${k * k})`;
      ctx.fillRect(0, 0, this.pxW, this.pxH);
    }
    return this.out;
  }

  private slamShake(shot: Shot, t: number): number {
    if (shot.text?.kind !== 'title_slam') return 0;
    const m = this.preset.motion.title_slam;
    const local = t - shot.text.at;
    const d = m.shake_decay_frames / this.fps;
    if (local < 0 || local > d) return 0;
    return m.camera_shake_px * (1 - local / d);
  }

  renderShot(i: number, T: number, target: Canvas, frame: number): void {
    const shot = this.ep.shots[i];
    const t = T - shot.startSec;
    const scene = getScene(shot.sceneId);
    const tracks = trackValues(shot, t);
    const params = sceneParams(shot, tracks);
    const states = castStates(shot, t, T, tracks, scene, params, this.chars, this.preset);
    const ov = this.hooks.frame?.({ shot, t, T, frame, params, states });
    const cam = ov?.cam ?? evalCamera(shot, t, tracks, scene, states);
    const base = shot.camera.move === 'shake' ? shot.camera.shakePx ?? 10 : shot.camera.shakePx ?? 0;
    const shake = shakeOffset(shot.vfx, t, base + this.slamShake(shot, t));
    const f: SceneFrame = { t, T, params, preset: this.preset, seed: this.ep.settings.seed, cam, W, H };
    const aura = this.aura();
    const stateOf = (id: unknown) => states.find((s) => s.cast.characterId === id) ?? states[states.length - 1];
    this.lastInfo = { shotId: shot.id, cam, states, text: null };

    // 1. World pass.
    const w = this.world.getContext('2d');
    w.setTransform(this.S, 0, 0, this.S, 0, 0);
    w.globalAlpha = 1;
    w.globalCompositeOperation = 'source-over';
    w.fillStyle = '#000000';
    w.fillRect(0, 0, W, H);
    scene.drawSky?.(w, f);
    w.save();
    w.translate(W / 2 + shake.x, H / 2 + shake.y);
    w.scale(cam.zoom, cam.zoom);
    w.translate(-cam.x, -cam.y);
    scene.drawBack(w, f);
    this.hooks.underCharacters?.(w, f, states);
    for (const v of shot.vfx) if (v.type === 'aura' && isActive(v, t) && states.length) drawAuraBack(w, stateOf(v.params.characterId).sk, v, t, aura);
    for (const st of states) drawCharacter(w, st.ch, st.sk, { hold: st.hold, face: st.face, tint: st.cast.tint });
    scene.drawFront?.(w, f);
    for (const v of shot.vfx) {
      if (!isActive(v, t)) continue;
      if (v.type === 'light_cracks' && states.length) drawLightCracks(w, stateOf(v.params.characterId).sk, v, t, aura);
      else if (v.type === 'lightning_arcs' && states.length) drawLightningArcs(w, stateOf(v.params.characterId).sk, v, t, frame, aura);
      else if (v.type === 'debris') drawDebris(w, v, t, typeof v.params.color === 'string' ? v.params.color : '#5A5456');
      else if (v.type === 'dust') drawDust(w, v, t);
    }
    this.hooks.overWorld?.(w, f, states);
    w.restore();
    w.save();
    w.translate(shake.x, shake.y);
    for (const v of shot.vfx) {
      if (v.type === 'rain') drawRain(w, v, t, T, W, H);
      else if (v.type === 'sky_lightning') drawSkyLightning(w, v, t, frame, W, H);
      else if (v.type === 'embers') drawEmbers(w, v, t, W, H, typeof v.params.color === 'string' ? v.params.color : aura.mid);
      else if (v.type === 'god_rays') drawGodRays(w, v, t, W, H);
    }
    w.restore();
    this.hooks.screen?.(w, f);

    // 2. Grade into the target.
    const tc = target.getContext('2d');
    tc.setTransform(this.S, 0, 0, this.S, 0, 0);
    tc.globalAlpha = 1;
    tc.globalCompositeOperation = 'source-over';
    applyGrade(tc, this.world, shot.grade, W, H, frame, this.preset.canvas.top_black_band);
    for (const v of shot.vfx) {
      if (v.type === 'white_flash') drawWhiteFlash(tc, v, t, W, H);
      else if (v.type === 'heartbeat_pulse') drawHeartbeatPulse(tc, v, t, W, H);
    }

    // 3. Text and watermark (never graded).
    const tx = shot.text;
    if (tx) {
      const local = t - tx.at;
      const dur = tx.durationSec ?? shot.durationSec - tx.at;
      if (local >= 0 && local <= dur) {
        let box: TextBox | null = null;
        if (tx.kind === 'bubble') {
          const sp = tx.speakerId ? states.find((s) => s.cast.characterId === tx.speakerId) : states[0];
          const head = sp ? { x: sp.sk.head.x, y: sp.sk.head.y - sp.sk.headR } : { x: cam.x, y: cam.y - 300 };
          const anchor = tx.anchor ?? {
            x: (head.x - cam.x) * cam.zoom + W / 2 + shake.x,
            y: (head.y - cam.y) * cam.zoom + H / 2 + shake.y,
          };
          box = drawBubble(tc, { text: tx.content, anchor, local, remaining: dur - local, fps: this.fps, W, H, preset: this.preset });
        } else if (tx.kind === 'title_slam') {
          box = drawTitleSlam(tc, { text: tx.content, local, fps: this.fps, W, H, preset: this.preset, glow: aura.mid });
        } else {
          const a = Math.min(1, local / 0.2, (dur - local) / 0.2);
          box = drawCaption(tc, tx.content, a, W, H, this.preset);
        }
        if (box) this.lastInfo.text = { kind: tx.kind, content: tx.content, box };
      }
    }
    drawWatermark(tc, this.ep.settings.watermark, this.preset, W, H);
  }
}

export type { SKRSContext2D };
