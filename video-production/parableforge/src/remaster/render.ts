// Renders the remaster: the original renderer (scene, character drawing, effects, grades) driven
// by the physics performance through its hooks, plus the atmosphere layer.

import { type Canvas, createCanvas } from '@napi-rs/canvas';
import { FrameRenderer } from '../render/renderer.ts';
import type { Preset } from '../preset.ts';
import type { Episode } from '../schema.ts';
import { planCamera, type CamFrame } from './camera.ts';
import { buildRemasterEpisode, loadOriginal } from './episode.ts';
import { L } from './kin.ts';
import { RemasterLook } from './look.ts';
import { Performance, type RemasterConfig } from './perform.ts';
import { planTitles, ThaiTitles } from './typography.ts';

export interface RemasterRenderOptions {
  scale?: number;
}

export class RemasterRenderer {
  readonly perf: Performance;
  readonly ep: Episode;
  readonly cams: CamFrame[];
  readonly look: RemasterLook;
  readonly fr: FrameRenderer;
  readonly titles: ThaiTitles;
  readonly n: number;
  readonly scale: number;

  constructor(
    readonly cfg: RemasterConfig,
    originalEpisodeFile: string,
    readonly preset: Preset,
    opts: RemasterRenderOptions = {},
  ) {
    const scale = opts.scale ?? 1;
    this.scale = scale;
    this.perf = new Performance(cfg);
    this.n = Math.round(cfg.durationSec * cfg.fps);
    this.ep = buildRemasterEpisode(loadOriginal(originalEpisodeFile), cfg, this.perf);
    this.cams = planCamera(this.perf, cfg);
    this.look = new RemasterLook({ ep: this.ep, frames: this.perf.frames, events: this.perf.events, fps: cfg.fps, scale });
    const frames = this.perf.frames;
    const cams = this.cams;
    const look = this.look;
    const fps = cfg.fps;
    const at = (k: number) => Math.max(0, Math.min(frames.length - 1, k));
    this.fr = new FrameRenderer(this.ep, preset, {
      scale,
      hooks: {
        frame: ({ frame, params, states }) => {
          const pf = frames[at(frame)];
          params.boulderX = pf.boulder.x;
          params.boulderY = pf.boulder.y;
          params.boulderRot = pf.boulder.rot;
          params.boulderS = pf.boulder.d / L;
          params.boulderDeferred = 1;
          const hero = states.find((s) => s.cast.characterId === 'hero');
          if (hero) hero.sk = pf.sk;
          return { cam: cams[at(frame)] };
        },
        underCharacters: (ctx, f) => look.underCharacters(ctx, f, at(Math.round(f.T * fps))),
        screen: (ctx, f) => look.screen(ctx, f),
      },
    });
    this.titles = new ThaiTitles(planTitles(cfg.beats, cfg.downbeats, cfg.story), this.cams, cfg.fps, createCanvas(8, 8).getContext('2d'));
  }

  /** The frame, with the Thai titles unless withTitles is false. */
  render(frame: number, withTitles = true): Canvas {
    const c = this.fr.render(frame / this.cfg.fps, frame);
    if (withTitles) this.titles.draw(c.getContext('2d'), frame / this.cfg.fps, this.scale);
    return c;
  }

  /** Both versions of a frame from one render: the clean picture and the one with titles (RGBA). */
  renderPair(frame: number): { clean: Buffer; titled: Buffer } {
    const c = this.fr.render(frame / this.cfg.fps, frame);
    const clean = Buffer.from(c.data());
    this.titles.draw(c.getContext('2d'), frame / this.cfg.fps, this.scale);
    return { clean, titled: Buffer.from(c.data()) };
  }
}
