// Evaluates an episode at a point in time: which shot is on screen, where the camera is,
// what each character is doing and where they stand.

import type { Character, Episode, Shot, Cast } from '../schema.ts';
import type { Preset } from '../preset.ts';
import { clamp, ease, evalKeys, hashString, lerp } from '../math.ts';
import { getPose, lerpPose, offsetJoint, type Pose } from './poses.ts';
import { computeSkeleton, DIMS, groundedHipY, type Skeleton } from './rig.ts';
import type { Cam, Params, Scene } from './scenes/types.ts';

export function shotIndexAt(ep: Episode, T: number): number {
  let idx = 0;
  for (let i = 0; i < ep.shots.length; i++) if (ep.shots[i].startSec <= T + 1e-9) idx = i;
  return idx;
}

export function trackValues(shot: Shot, t: number): Map<string, number> {
  const m = new Map<string, number>();
  for (const tr of shot.tracks) m.set(tr.target, evalKeys(tr.keys, t));
  return m;
}

/** Scene params: shot.sceneParams, then tracks scene.<k> and prop.<name>.<field> (as <name><Field>). */
export function sceneParams(shot: Shot, tracks: Map<string, number>): Params {
  const p: Params = { ...shot.sceneParams };
  for (const [k, v] of tracks) {
    const parts = k.split('.');
    if (parts[0] === 'scene' && parts.length === 2) p[parts[1]] = v;
    else if (parts[0] === 'prop' && parts.length === 3) p[parts[1] + parts[2][0].toUpperCase() + parts[2].slice(1)] = v;
  }
  return p;
}

export interface CharState {
  cast: Cast;
  ch: Character;
  pose: Pose;
  facing: 1 | -1;
  hold: string;
  face: string;
  sk: Skeleton;
}

function poseAt(cast: Cast, shot: Shot, t: number) {
  let pose = getPose(cast.pose);
  let hold: string = cast.hold;
  let face: string = cast.face;
  let facing = cast.facing;
  let osc = cast.osc;
  const actions = shot.actions.filter((a) => a.characterId === cast.characterId).sort((a, b) => a.at - b.at);
  for (const a of actions) {
    if (t < a.at) break;
    const p = a.durationSec <= 0 ? 1 : clamp((t - a.at) / a.durationSec);
    if (a.pose) pose = lerpPose(pose, getPose(a.pose), ease(a.easing ?? 'easeInOutCubic', p));
    if (a.hold) hold = a.hold;
    if (a.face) face = a.face;
    if (a.facing) facing = a.facing;
    if (a.osc) osc = a.osc;
  }
  for (const o of osc) pose = offsetJoint(pose, o.joint, o.amp * Math.sin((2 * Math.PI * t) / o.periodSec + (o.phase ?? 0)));
  return { pose, hold, face, facing };
}

export function castStates(
  shot: Shot,
  t: number,
  T: number,
  tracks: Map<string, number>,
  scene: Scene,
  params: Params,
  chars: Map<string, Character>,
  preset: Preset,
): CharState[] {
  const ground = (x: number) => scene.ground(x, params);
  const out: CharState[] = [];
  const sorted = [...shot.cast].sort((a, b) => a.z - b.z);
  for (const cast of sorted) {
    const ch = chars.get(cast.characterId);
    if (!ch) throw new Error(`Unknown character ${cast.characterId}`);
    const id = cast.characterId;
    const { pose, hold, face, facing } = poseAt(cast, shot, t);
    const idle = preset.character.idle;
    const breath = idle.breathing_scale * Math.sin((2 * Math.PI * T) / idle.breathing_period_sec + (hashString(id) % 628) / 100);
    const scale = tracks.get(`char.${id}.scale`) ?? cast.scale;
    let x =
      tracks.get(`char.${id}.x`) ??
      (tracks.has(`char.${id}.s`) && scene.slope ? scene.slope(tracks.get(`char.${id}.s`)!, params).x : undefined) ??
      cast.x ??
      (cast.spot ? scene.spots[cast.spot]?.x : undefined) ??
      540;
    const place = (px: number): Skeleton => {
      const probe = computeSkeleton(pose, { x: px, y: 0 }, facing, scale, ch, breath);
      const y =
        cast.anchor === 'feet'
          ? groundedHipY(probe, px, ground) + (tracks.get(`char.${id}.lift`) ?? 0)
          : tracks.get(`char.${id}.y`) ?? cast.y ?? ground(px) - 300;
      return computeSkeleton(pose, { x: px, y }, facing, scale, ch, breath);
    };
    let sk = place(x);
    if (cast.touch && scene.propCircle) {
      const pc = scene.propCircle(cast.touch, params);
      if (pc) {
        // Move the character along x until the near hand rests on the prop's surface.
        const target = pc.r + DIMS.handR * sk.s * 0.5;
        const gap = (px: number) => {
          const s = place(px);
          const h = s.armN[2];
          return Math.hypot(h.x - pc.x, h.y - pc.y) - target;
        };
        // Walk toward the prop until the hand would sink into it, then refine by bisection.
        let far = pc.x - facing * 1400;
        let best = far;
        let bestGap = Infinity;
        for (let px = far; facing * (pc.x - px) > -pc.r; px += facing * 16) {
          const g = gap(px);
          if (Math.abs(g) < bestGap) {
            bestGap = Math.abs(g);
            best = px;
          }
          if (g < 0) {
            let near = px;
            for (let i = 0; i < 22; i++) {
              const m = (far + near) / 2;
              if (gap(m) > 0) far = m;
              else near = m;
            }
            best = (far + near) / 2;
            break;
          }
          far = px;
        }
        x = best;
        sk = place(x);
      }
    }
    out.push({ cast, ch, pose, facing, hold, face, sk });
  }
  return out;
}

const FRAMING_ZOOM: Record<string, number> = { wide: 1, medium: 1.35, close: 1.8, extreme_close: 2.6 };

function focusOf(states: CharState[], framing: string, base: Cam): { x: number; y: number } {
  if (states.length === 0 || framing === 'wide') return { x: base.x, y: base.y };
  if (framing === 'medium') {
    const xs = states.map((s) => (s.sk.hip.x + s.sk.head.x) / 2);
    const ys = states.map((s) => (s.sk.hip.y + s.sk.head.y) / 2);
    return { x: xs.reduce((a, b) => a + b) / xs.length, y: ys.reduce((a, b) => a + b) / ys.length };
  }
  const s = states[states.length - 1].sk;
  if (framing === 'close') return { x: (s.shoulder.x + s.head.x) / 2, y: (s.shoulder.y + s.head.y) / 2 + 40 };
  return { x: s.head.x, y: s.head.y };
}

export function evalCamera(shot: Shot, t: number, tracks: Map<string, number>, scene: Scene, states: CharState[]): Cam {
  const base = scene.defaultCam;
  let from: Cam;
  if (shot.camera.from) from = shot.camera.from;
  else {
    const focus = focusOf(states, shot.framing, base);
    from = { x: focus.x, y: focus.y, zoom: FRAMING_ZOOM[shot.framing] ?? 1 };
  }
  let to: Cam = shot.camera.to ?? { ...from };
  if (!shot.camera.to) {
    switch (shot.camera.move) {
      case 'push_in':
        to = { ...from, zoom: from.zoom * 1.12 };
        break;
      case 'pull_out':
        to = { ...from, zoom: from.zoom / 1.12 };
        break;
      case 'pan':
        to = { ...from, x: from.x + 140 / from.zoom };
        break;
      case 'tilt':
        to = { ...from, y: from.y + 200 / from.zoom };
        break;
    }
  }
  const p = ease(shot.camera.easing ?? 'easeInOutSine', t / shot.durationSec);
  return {
    x: tracks.get('camera.x') ?? lerp(from.x, to.x, p),
    y: tracks.get('camera.y') ?? lerp(from.y, to.y, p),
    zoom: tracks.get('camera.zoom') ?? lerp(from.zoom, to.zoom, p),
  };
}
