import fs from 'node:fs';
import path from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { PROJECT_ROOT } from './preset.ts';

// Fonts ship as npm packages (Google Fonts, SIL Open Font License), so rendering never
// depends on fonts installed on the machine.
const FONT_FILES: Array<{ family: string; pkg: string; dir: string }> = [
  { family: 'PF Inter', pkg: '@expo-google-fonts/inter', dir: '700Bold' },
  { family: 'PF Thai', pkg: '@expo-google-fonts/noto-sans-thai', dir: '700Bold' },
  { family: 'PF Mono', pkg: '@expo-google-fonts/jetbrains-mono', dir: '400Regular' },
];

let registered = false;

export function registerFonts(): void {
  if (registered) return;
  for (const f of FONT_FILES) {
    const dir = path.join(PROJECT_ROOT, 'node_modules', f.pkg, f.dir);
    const file = fs.readdirSync(dir).find((n) => n.endsWith('.ttf'));
    if (!file) throw new Error(`No .ttf font in ${dir}`);
    GlobalFonts.registerFromPath(path.join(dir, file), f.family);
  }
  registered = true;
}

const THAI = /[฀-๿]/;

/** CSS font string that puts the right script first. */
export function fontFor(text: string, sizePx: number, kind: 'display' | 'mono' = 'display'): string {
  if (kind === 'mono') return `${sizePx}px "PF Mono"`;
  return THAI.test(text) ? `${sizePx}px "PF Thai", "PF Inter"` : `${sizePx}px "PF Inter", "PF Thai"`;
}

export const isThai = (text: string): boolean => THAI.test(text);
