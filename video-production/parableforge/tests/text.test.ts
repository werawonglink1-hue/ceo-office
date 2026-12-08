import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { fontFor, registerFonts } from '../src/fonts.ts';
import { wrapText } from '../src/render/text.ts';

registerFonts();
const ctx = createCanvas(100, 100).getContext('2d');

/** Positions (in characters) where the ICU segmenter allows a word to end. */
function wordEnds(text: string, lang: string): Set<number> {
  const ends = new Set<number>([text.length]);
  for (const s of new Intl.Segmenter(lang, { granularity: 'word' }).segment(text)) ends.add(s.index + s.segment.length);
  return ends;
}

function checkWrap(text: string, lang: string, size: number, maxW: number) {
  ctx.font = fontFor(text, size);
  const lines = wrapText(ctx, text, maxW);
  expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  for (const l of lines) expect(ctx.measureText(l).width, l).toBeLessThanOrEqual(maxW + 0.5);
  // Every line break falls on a word boundary.
  const flat = text.replace(/\s+/g, ' ');
  const ends = wordEnds(flat, lang);
  let pos = 0;
  for (const l of lines.slice(0, -1)) {
    pos = flat.indexOf(l.trim(), pos) + l.trim().length;
    expect(ends.has(pos), `break after "${l}"`).toBe(true);
  }
  return lines;
}

describe('wrapText', () => {
  it('breaks a Thai line at the space, never inside a word', () => {
    const lines = checkWrap('แม่ไม่เข้าใจหรอก ว่าหนูเหนื่อยแค่ไหน', 'th', 48, 720);
    expect(lines).toEqual(['แม่ไม่เข้าใจหรอก', 'ว่าหนูเหนื่อยแค่ไหน']);
  });

  it('breaks long Thai text without spaces at word boundaries', () => {
    checkWrap('คนที่ดูเหมือนไม่เข้าใจความเหนื่อยของเราบางทีเขาแบกมามากกว่าที่เรารู้', 'th', 48, 520);
  });

  it('wraps English on spaces and keeps lines balanced', () => {
    const lines = checkWrap('THE WEIGHT THAT NEARLY BREAKS YOU IS THE WEIGHT THAT MAKES YOU STRONGER', 'en', 44, 720);
    const widths = lines.map((l) => ctx.measureText(l).width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(260);
  });
});
