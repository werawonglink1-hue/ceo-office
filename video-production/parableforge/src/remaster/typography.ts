// Thai cinematic titles for the remaster: LINE Seed Sans TH Bold in warm white, the key
// words in soft golden yellow, a soft drop shadow, at most two lines. Each line comes in on a
// beat (fade and a small rise), the key word turns gold with a slight pop on a later beat, and
// the block sits in the clear sky above the subject (or below it when the sky is taken), always
// inside the TikTok / Reels / Shorts safe area.

import path from 'node:path';
import { GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';
import { PROJECT_ROOT } from '../preset.ts';
import type { CamFrame } from './camera.ts';

export interface TitleCue {
  id: string;
  role: 'hook' | 'build' | 'fall' | 'turn' | 'peak' | 'final';
  lines: string[];
  /** Words drawn in gold (whole words of the lines). */
  highlight: string[];
  /** Each line's entrance (seconds); line i starts at lineIn[i]. */
  lineIn: number[];
  /** When the key words turn gold. */
  emphasisAt: number;
  /** End of the fade out; Infinity keeps it to the last frame. */
  out: number;
  weight: 'SemiBold' | 'Bold';
  sizePx: number;
}

export const WARM_WHITE = '#FFF6E6';
export const GOLD = '#F2C86B';

/** Safe area for 9:16 social video: clear of the top bar, the caption and the side buttons. */
export const SAFE = { top: 250, bottom: 1440, left: 90, right: 930 };
const CENTER_X = (SAFE.left + SAFE.right) / 2;
const MAX_W = SAFE.right - SAFE.left - 20;
const FADE_IN = 0.45;
const FADE_OUT = 0.32;
const RISE = 18;

/**
 * Title faces: LINE Seed Sans TH (the brief's first choice; SIL OFL 1.1, from @fontsource). The
 * family has no SemiBold, so both title weights are set in its Bold (700); the peak and the final
 * line stand out by size and gold instead. IBM Plex Sans Thai (the brief's alternative) is kept as
 * a dependency: point FACES at it to switch.
 */
const FACES: Record<TitleCue['weight'], { file: string; family: string; css: string }> = {
  SemiBold: { file: 'node_modules/@fontsource/line-seed-sans-th/files/line-seed-sans-th-thai-700-normal.woff2', family: 'LINE Seed Sans TH Bold', css: 'bold' },
  Bold: { file: 'node_modules/@fontsource/line-seed-sans-th/files/line-seed-sans-th-thai-700-normal.woff2', family: 'LINE Seed Sans TH Bold', css: 'bold' },
};

let fontsReady = false;
export function registerTitleFonts(): void {
  if (fontsReady) return;
  for (const f of new Set(Object.values(FACES).map((x) => `${x.file}|${x.family}`))) {
    const [file, family] = f.split('|');
    if (!GlobalFonts.registerFromPath(path.join(PROJECT_ROOT, file), family)) throw new Error(`Could not load the title font ${file}`);
  }
  fontsReady = true;
}

const font = (c: TitleCue, size: number) => `${FACES[c.weight].css} ${size}px "${FACES[c.weight].family}"`;

/** Beat at or after t. */
const beatAt = (beats: number[], t: number) => beats.find((b) => b >= t - 1e-6) ?? t;

/** The seven titles, timed to the story and the beat grid. */
export function planTitles(beats: number[], downbeats: number[], story: { slip: number; fallStart: number; edgeImpact: number; ignite: number; flash: number; summitCut: number; shots: Array<{ start: number }> }): TitleCue[] {
  const b = (t: number) => +beatAt(beats, t).toFixed(3);
  const db = (t: number) => +(downbeats.find((d) => d >= t - 1e-6) ?? t).toFixed(3);
  const S = story;
  const kneel = S.shots[3].start;
  return [
    { id: 't1', role: 'hook', lines: ['ทุกคนมีก้อนหิน', 'ที่ต้องเข็นขึ้นเขา'], highlight: ['ก้อนหิน'], lineIn: [b(0.1), db(0.5)], emphasisAt: db(0.5), out: S.shots[1].start - 0.05, weight: 'SemiBold', sizePx: 70 },
    { id: 't2', role: 'build', lines: ['บางวันมันหนัก', 'เกินกว่าที่ใครจะมองเห็น'], highlight: ['หนัก'], lineIn: [b(S.shots[1].start + 0.3), b(S.shots[1].start + 0.85)], emphasisAt: db(S.shots[1].start + 1.5), out: S.slip - 0.25, weight: 'SemiBold', sizePx: 64 },
    { id: 't3', role: 'build', lines: ['เหนื่อยแค่ไหน', 'ก็ยังเข็นต่อไป'], highlight: ['เข็นต่อไป'], lineIn: [b(S.slip + 1.0), b(S.slip + 1.6)], emphasisAt: db(S.slip + 2.0), out: S.fallStart - 0.35, weight: 'SemiBold', sizePx: 66 },
    { id: 't4', role: 'fall', lines: ['แล้ววันหนึ่ง', 'ทุกอย่างก็ไหลกลับลงมา'], highlight: ['ไหลกลับลงมา'], lineIn: [b(S.fallStart + 0.5), b(S.fallStart + 1.1)], emphasisAt: db(S.fallStart + 1.5), out: S.edgeImpact - 0.2, weight: 'SemiBold', sizePx: 64 },
    { id: 't5', role: 'turn', lines: ['ถ้าวันนี้ยังไม่ไหว', 'แค่อย่าเพิ่งปล่อยมือ'], highlight: ['อย่าเพิ่งปล่อยมือ'], lineIn: [b(kneel + 0.5), db(kneel + 1.0)], emphasisAt: b(db(kneel + 1.0) + 0.5), out: S.ignite - 0.15, weight: 'SemiBold', sizePx: 64 },
    { id: 't6', role: 'peak', lines: ['ก้อนหินไม่ได้เบาลง', 'แต่เราแข็งแรงขึ้น'], highlight: ['แข็งแรงขึ้น'], lineIn: [b(S.flash + 0.4), db(S.flash + 1.0)], emphasisAt: b(db(S.flash + 1.0) + 0.4), out: S.summitCut - 0.18, weight: 'Bold', sizePx: 68 },
    { id: 't7', role: 'final', lines: ['สิ่งที่เกือบทำให้เราพัง', 'คือสิ่งที่ทำให้เราแข็งแกร่ง'], highlight: ['แข็งแกร่ง'], lineIn: [b(S.summitCut + 0.45), b(S.summitCut + 1.0)], emphasisAt: db(S.summitCut + 1.5), out: Infinity, weight: 'Bold', sizePx: 70 },
  ];
}

interface Run {
  text: string;
  gold: boolean;
  w: number;
}

interface Laid {
  cue: TitleCue;
  size: number;
  lineH: number;
  runs: Run[][];
  widths: number[];
  /** Top of the block (y of the first line's box) and its height. */
  top: number;
  height: number;
  placement: 'above' | 'below' | 'overlap';
  clearancePx: number;
}

function splitRuns(line: string, highlight: string[]): Array<{ text: string; gold: boolean }> {
  const out: Array<{ text: string; gold: boolean }> = [];
  let rest = line;
  while (rest.length) {
    let best = -1;
    let word = '';
    for (const h of highlight) {
      const i = rest.indexOf(h);
      if (i >= 0 && (best < 0 || i < best)) {
        best = i;
        word = h;
      }
    }
    if (best < 0) {
      out.push({ text: rest, gold: false });
      break;
    }
    if (best > 0) out.push({ text: rest.slice(0, best), gold: false });
    out.push({ text: word, gold: true });
    rest = rest.slice(best + word.length);
  }
  return out;
}

const easeOut = (u: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);

export class ThaiTitles {
  readonly laid: Laid[];

  constructor(
    readonly cues: TitleCue[],
    cams: CamFrame[],
    readonly fps: number,
    measureCtx: SKRSContext2D,
  ) {
    registerTitleFonts();
    this.laid = cues.map((c) => this.layout(c, cams, measureCtx));
  }

  private layout(c: TitleCue, cams: CamFrame[], ctx: SKRSContext2D): Laid {
    // Fit the size so the longest line stays inside the safe width.
    let size = c.sizePx;
    const measure = (s: number) => {
      ctx.font = font(c, s);
      return c.lines.map((l) => splitRuns(l, c.highlight).map((r) => ({ ...r, w: ctx.measureText(r.text).width })));
    };
    let runs = measure(size);
    const lineW = (rs: Run[]) => rs.reduce((a, r) => a + r.w, 0);
    while (Math.max(...runs.map(lineW)) > MAX_W && size > 40) runs = measure(--size);
    const lineH = Math.round(size * 1.42);
    const height = lineH * c.lines.length;
    // The subject's extent on screen while the title is up.
    const f0 = Math.max(0, Math.floor(c.lineIn[0] * this.fps));
    const f1 = Math.min(cams.length - 1, Math.ceil((Number.isFinite(c.out) ? c.out : cams.length / this.fps) * this.fps));
    let sy0 = Infinity;
    let sy1 = -Infinity;
    for (let f = f0; f <= f1; f++) {
      sy0 = Math.min(sy0, cams[f].subject.y0);
      sy1 = Math.max(sy1, cams[f].subject.y1);
    }
    const margin = 56;
    // Prefer the sky above the subject: the block sits a little above the middle of the free
    // space (it enters RISE px lower, so that is kept clear too).
    const freeTop = SAFE.top;
    const freeBot = sy0 - margin - RISE;
    let top: number;
    let placement: Laid['placement'];
    let clearancePx: number;
    if (freeBot - freeTop >= height) {
      top = freeTop + 0.45 * (freeBot - freeTop - height);
      placement = 'above';
      clearancePx = sy0 - (top + height + RISE);
    } else if (SAFE.bottom - (sy1 + margin) >= height) {
      top = sy1 + margin;
      placement = 'below';
      clearancePx = top - sy1;
    } else {
      top = SAFE.top + RISE;
      placement = 'overlap';
      clearancePx = sy0 - (top + height);
    }
    return { cue: c, size, lineH, runs, widths: runs.map(lineW), top, height, placement, clearancePx };
  }

  /** Lines visible at time T, for captions and checks. */
  visible(T: number): string[] {
    const out: string[] = [];
    for (const L of this.laid) L.cue.lines.forEach((l, i) => this.alpha(L.cue, i, T) > 0.01 && out.push(l));
    return out;
  }

  private alpha(c: TitleCue, i: number, T: number): number {
    const a = easeOut((T - c.lineIn[i]) / FADE_IN);
    const b = Number.isFinite(c.out) ? Math.max(0, Math.min(1, (c.out - T) / FADE_OUT)) : 1;
    return T < c.lineIn[i] ? 0 : Math.min(a, b);
  }

  /** Draw on the final (graded) frame. ctx is the output canvas; scale = output px per 1080 px. */
  draw(ctx: SKRSContext2D, T: number, scale: number): void {
    for (const L of this.laid) {
      const c = L.cue;
      if (T < c.lineIn[0] || T > c.out) continue;
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.font = font(c, L.size);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      // Key-word timing: warm white -> gold over 0.25 s, with a short pop.
      const e = Math.max(0, Math.min(1, (T - c.emphasisAt) / 0.25));
      const pop = T >= c.emphasisAt && T < c.emphasisAt + 0.4 ? Math.sin((Math.PI * (T - c.emphasisAt)) / 0.4) : 0;
      // Drift: a slow rise over the whole hold keeps the type alive without pulling focus.
      const drift = -6 * Math.min(1, (T - c.lineIn[0]) / 4);
      L.runs.forEach((runs, i) => {
        const a = this.alpha(c, i, T);
        if (a <= 0.003) return;
        const rise = (1 - easeOut((T - c.lineIn[i]) / FADE_IN)) * RISE;
        const outRise = Number.isFinite(c.out) ? Math.max(0, 1 - (c.out - T) / FADE_OUT) * 8 : 0;
        const baseline = L.top + L.lineH * i + L.size * 1.02 + rise - outRise + drift;
        let x = CENTER_X - L.widths[i] / 2;
        for (const r of runs) {
          ctx.globalAlpha = a;
          if (r.gold && e > 0) {
            const col = mix(WARM_WHITE, GOLD, e);
            const s = 1 + 0.06 * pop;
            const cx = x + r.w / 2;
            const cy = baseline - L.size * 0.36;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(s, s);
            ctx.translate(-cx, -cy);
            // A soft glow under the gold, then the shadow pass.
            ctx.shadowColor = `rgba(242,200,107,${0.35 * e})`;
            ctx.shadowBlur = 22;
            ctx.shadowOffsetY = 0;
            ctx.fillStyle = col;
            ctx.fillText(r.text, x, baseline);
            ctx.shadowColor = 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = 14;
            ctx.shadowOffsetY = 4;
            ctx.fillText(r.text, x, baseline);
            ctx.restore();
          } else {
            ctx.shadowColor = 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = 14;
            ctx.shadowOffsetY = 4;
            ctx.fillStyle = WARM_WHITE;
            ctx.fillText(r.text, x, baseline);
          }
          x += r.w;
        }
      });
      ctx.restore();
    }
  }
}

function mix(a: string, b: string, u: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const A = p(a);
  const B = p(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * u)).join(',')})`;
}

const srtTime = (t: number) => {
  const ms = Math.round(t * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
};

/** SubRip captions: one entry per title, from its first line's entrance to its fade out. */
export function titlesSrt(cues: TitleCue[], durationSec: number): string {
  return cues
    .map((c, i) => `${i + 1}\n${srtTime(c.lineIn[0])} --> ${srtTime(Math.min(Number.isFinite(c.out) ? c.out : durationSec, durationSec))}\n${c.lines.join('\n')}\n`)
    .join('\n');
}
