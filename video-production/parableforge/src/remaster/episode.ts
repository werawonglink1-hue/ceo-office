// Builds the remaster's episode from the original: same scene, character, grades and effects,
// re-timed to the music edit and to the physics performance. The hero's skeleton, the rock and
// the camera come from the performance at render time (see render.ts), so the episode carries
// no pose animation of its own.

import fs from 'node:fs';
import { EpisodeZ, type Episode, type EpisodeInput, type Vfx } from '../schema.ts';
import type { Performance, RemasterConfig } from './perform.ts';

type ShotIn = EpisodeInput['shots'][number];

export function loadOriginal(file: string): Episode {
  return EpisodeZ.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
}

export function buildRemasterEpisode(orig: Episode, cfg: RemasterConfig, perf: Performance): Episode {
  const S = cfg.story;
  const sh = S.shots;
  const fi = S.fallStart;
  const im = S.edgeImpact;
  const ig = S.ignite;
  const fl = S.flash;
  const slipEv = perf.events.find((e) => e.kind === 'slip');
  const edgeEv = perf.events.find((e) => e.kind === 'edge_impact');
  const hero = orig.shots[0].cast.find((c) => c.characterId === 'hero')!;
  const cast = [{ ...hero, touch: undefined, osc: [], pose: 'push_heavy' as const }];
  const castSummit = [{ ...hero, touch: undefined, osc: [], pose: 'power_stance' as const, x: 1640 }];
  const noAudio = { music: 'none' as const, musicGainDb: 0, ambience: 'none' as const, ambienceGainDb: 0, sfx: [] };
  /** Seconds since the start of the shot that contains global time T. */
  const loc = (T: number, shotStart: number) => +(T - shotStart).toFixed(4);
  const shot = (i: number, extra: Partial<ShotIn>): ShotIn => ({
    id: sh[i].id,
    beatId: orig.shots[i].beatId,
    startSec: sh[i].start,
    durationSec: +(sh[i].end - sh[i].start).toFixed(4),
    sceneId: 'storm_mountain',
    framing: 'wide',
    camera: { move: 'static' },
    cast,
    actions: [],
    tracks: [],
    vfx: [],
    audio: noAudio,
    transitionIn: 'cut',
    ...extra,
  });
  // fadeIn 0: the rain carries on from the shot before (the camera does not cut there).
  const rain = (intensity: number, slant: number, at = 0, durationSec?: number, fadeIn = 0.4): Partial<Vfx> => ({ type: 'rain', at, ...(durationSec ? { durationSec } : {}), params: { intensity, slant, fadeIn } });

  const s1 = shot(0, {
    grade: 'storm_night',
    sceneParams: { storm: 1, cracks: 0.25 },
    vfx: [rain(1, 0.3), { type: 'sky_lightning', at: loc(cfg.beats.find((b) => b > 1.2) ?? 1.36, 0), params: {} }] as Vfx[],
  });
  const s2start = sh[1].start;
  const s2 = shot(1, {
    grade: 'storm_night',
    sceneParams: { storm: 1 },
    tracks: [{ target: 'prop.boulder.cracks', keys: [{ t: 0, v: 0.25 }, { t: loc(S.slip + 0.2, s2start), v: 0.6, ease: 'step' }] }],
    vfx: [
      rain(1, 0.32, 0, undefined, 0),
      // Lightning on the downbeat after he recovers from the slip.
      { type: 'sky_lightning', at: loc(cfg.downbeats.find((d) => d > S.slip + 2) ?? S.slip + 2.4, s2start), params: {} },
      { type: 'shake', at: loc(S.slip - 0.05, s2start), durationSec: 0.5, params: { amp: 9 } },
      ...(slipEv?.pos ? [{ type: 'dust', at: loc(S.slip - 0.05, s2start), durationSec: 1.2, params: { x: slipEv.pos.x - 10, y: slipEv.pos.y - 6 } }] : []),
    ] as Vfx[],
  });
  const s3start = sh[2].start;
  const tDig = perf.diag.fall.tDig;
  const s3 = shot(2, {
    grade: 'storm_night',
    sceneParams: { storm: 1, cracks: 0.6 },
    vfx: [
      rain(1, 0.34, 0, undefined, 0),
      // The rock rumbles past him: shake while it rolls fast, then the hit at the edge.
      { type: 'shake', at: loc(fi + 0.6, s3start), durationSec: +(tDig - fi - 0.2).toFixed(3), params: { amp: 9 } },
      { type: 'shake', at: loc(im, s3start), durationSec: 0.6, params: { amp: 16 } },
      ...(edgeEv?.pos
        ? [
            { type: 'debris', at: loc(im, s3start), durationSec: 2.5, params: { x: -692, y: 2296, count: 16, dir: -1 } },
            { type: 'dust', at: loc(im - 0.05, s3start), durationSec: 1.4, params: { x: edgeEv.pos.x, y: edgeEv.pos.y - 8 } },
          ]
        : []),
    ] as Vfx[],
  });
  const s4start = sh[3].start;
  // Heartbeat at half the music's tempo, so each beat lands on the grid.
  const bi = cfg.beats.filter((b) => b >= s4start && b <= sh[3].end);
  const beatSec = bi.length > 1 ? (bi[bi.length - 1] - bi[0]) / (bi.length - 1) : 0.57;
  const s4 = shot(3, {
    grade: 'cool_night',
    framing: 'close',
    sceneParams: { storm: 0.7, cracks: 0.6 },
    vfx: [
      rain(0.45, 0.2, 0, 1.6, 0),
      { type: 'heartbeat_pulse', at: loc(bi[0] ?? s4start + 0.3, s4start), durationSec: +(sh[3].end - (bi[0] ?? s4start)).toFixed(3), params: { bpm: +(60 / (2 * beatSec)).toFixed(2) } },
    ] as Vfx[],
  });
  const s5start = sh[4].start;
  const s5 = shot(4, {
    grade: 'aura_peak',
    framing: 'close',
    sceneParams: { storm: 0.5, cracks: 0.6 },
    tracks: [{ target: 'prop.boulder.crack', keys: [{ t: loc(ig + 0.3, s5start), v: 0 }, { t: loc(ig + 1.5, s5start), v: 1 }] }],
    vfx: [
      { type: 'light_cracks', at: loc(ig + 0.3, s5start), params: { characterId: 'hero', growSec: 1.0 } },
      { type: 'aura', at: loc(ig + 1.0, s5start), params: { characterId: 'hero', fadeIn: 0.6 } },
      { type: 'white_flash', at: loc(fl, s5start), durationSec: 0.3, params: {} },
      { type: 'shake', at: loc(fl, s5start), durationSec: 0.8, params: { amp: 20 } },
      { type: 'lightning_arcs', at: loc(fl, s5start), durationSec: +(S.summitCut - fl).toFixed(3), params: { characterId: 'hero' } },
      { type: 'embers', at: loc(fl - 0.1, s5start), params: { intensity: 1 } },
    ] as Vfx[],
  });
  const s6 = shot(5, {
    grade: 'dawn',
    sceneParams: { storm: 0, dawn: 1, cracks: 0.6, boulderCrack: 0.6 },
    cast: castSummit,
    transitionIn: 'white_flash',
    vfx: [
      { type: 'god_rays', at: 0, params: { x: 760, y: 980 } },
      { type: 'aura', at: 0, durationSec: 3, params: { characterId: 'hero', intensity: 0.55, fadeIn: 0 } },
      { type: 'embers', at: 0, params: { intensity: 0.6 } },
    ] as Vfx[],
  });
  const input: EpisodeInput = {
    ...orig,
    story: {
      ...orig.story,
      durationSec: cfg.durationSec,
      beats: orig.story.beats
        .filter((b) => b.name !== 'tail')
        .map((b, i) => ({ ...b, startSec: sh[i].start, endSec: sh[i].end, onScreenText: undefined })),
    },
    shots: [s1, s2, s3, s4, s5, s6],
  } as EpisodeInput;
  return EpisodeZ.parse(input);
}
