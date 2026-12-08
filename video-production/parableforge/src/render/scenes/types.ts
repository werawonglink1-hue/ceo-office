import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Preset } from '../../preset.ts';

export type Params = Record<string, number | string | boolean>;

export interface Cam {
  x: number;
  y: number;
  zoom: number;
}

export interface SceneFrame {
  /** Seconds since the shot started. */
  t: number;
  /** Seconds since the episode started. */
  T: number;
  params: Params;
  preset: Preset;
  seed: number;
  cam: Cam;
  W: number;
  H: number;
}

export interface PropCircle {
  x: number;
  y: number;
  r: number;
}

export interface Scene {
  id: string;
  /** Ground y at world x. */
  ground(x: number, p: Params): number;
  spots: Record<string, { x: number; facing: 1 | -1 }>;
  defaultCam: Cam;
  /** For slope scenes: world point and surface angle at slope position s (0..1). */
  slope?(s: number, p: Params): { x: number; y: number; angle: number };
  /** Props that characters can touch, as circles. */
  propCircle?(name: string, p: Params): PropCircle | undefined;
  /** Screen space, before the camera transform. */
  drawSky?(ctx: SKRSContext2D, f: SceneFrame): void;
  /** World space, behind the characters. */
  drawBack(ctx: SKRSContext2D, f: SceneFrame): void;
  /** World space, in front of the characters. */
  drawFront?(ctx: SKRSContext2D, f: SceneFrame): void;
}

export const num = (p: Params, k: string, d: number): number => (typeof p[k] === 'number' ? (p[k] as number) : typeof p[k] === 'boolean' ? (p[k] ? 1 : 0) : d);
