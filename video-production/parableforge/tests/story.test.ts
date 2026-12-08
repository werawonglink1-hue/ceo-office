import type Anthropic from '@anthropic-ai/sdk';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPreset, PROJECT_ROOT } from '../src/preset.ts';
import { parseEpisode } from '../src/schema.ts';
import { generateEpisode, type StoryRequest } from '../src/story/index.ts';
import { lintEpisode, planBeats } from '../src/story/director.ts';
import { pickSlamWord, retime, storyId, templateEpisode, loadTemplate } from '../src/story/template.ts';
import { claudeEpisode, extractJson, resolveModel } from '../src/story/claude.ts';
import { textItems } from '../src/export.ts';

const preset = loadPreset();
const quiet = () => {};

describe('director', () => {
  it('lays out the perspective_twist beats on the preset grid', () => {
    const beats = planBeats('perspective_twist', 40, preset);
    expect(beats.map((b) => b.startSec)).toEqual([0, 3, 8, 26, 35]);
    expect(beats.at(-1)!.endSec).toBe(40);
    const flash = beats.find((b) => b.name === 'flashback')!;
    expect(flash.direction).toMatchObject({ grade: 'flashback_desat', music: 'flashback_pad' });
  });

  it('gives the struggle_rise breaking point near silence', () => {
    const bp = planBeats('struggle_rise', 38, preset).find((b) => b.name === 'breaking_point')!;
    expect(bp.direction.music).toBe('heartbeat_only');
    expect(bp.notes.join(' ')).toContain('near silence');
  });

  it('only suggests ids the catalog has', () => {
    for (const type of ['perspective_twist', 'struggle_rise'] as const)
      for (const b of planBeats(type, 40, preset)) for (const v of Object.values(b.direction)) expect(typeof v).toBe('string');
  });
});

describe('template provider', () => {
  it('turns a new mantra into a valid struggle_rise episode', async () => {
    const ep = await generateEpisode({ mantra: 'Keep going', type: 'struggle_rise', language: 'en', slam: 'keep' }, preset, 'template', quiet);
    expect(ep.story.id).toBe('keep-going');
    expect(textItems(ep).find((t) => t.kind === 'title_slam')?.content).toBe('KEEP');
    expect(ep.metadata.title).toBe('Keep going');
    expect(lintEpisode(ep, preset).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('puts the mantra in the bubble and keeps it up long enough to read', async () => {
    const mantra = 'ไม่มีใครเห็นว่าหนูพยายามแค่ไหน';
    const ep = await generateEpisode({ mantra, type: 'perspective_twist', language: 'th', durationSec: 36 }, preset, 'template', quiet);
    expect(ep.story.durationSec).toBe(36);
    const bubble = textItems(ep).find((t) => t.kind === 'bubble')!;
    expect(bubble.content).toBe(mantra);
    expect(storyId(mantra, 'perspective_twist')).toMatch(/^twist-[0-9a-f]{8}$/);
  });

  it('translates the sample captions', () => {
    const ep = templateEpisode({ mantra: 'You never listen', type: 'perspective_twist', language: 'en' }, preset);
    expect(ep.shots.some((s) => s.text?.content === '20 years ago')).toBe(true);
  });

  it('refuses a bubble that cannot be read in time', () => {
    const long = 'one two three four five six seven eight nine ten eleven twelve thirteen';
    expect(() => templateEpisode({ mantra: long, type: 'perspective_twist', language: 'en', durationSec: 30 }, preset)).toThrow(/needs/);
  });

  it('retimes onto the frame grid with contiguous shots', () => {
    const ep = parseEpisode(retime(loadTemplate('struggle_rise'), 33 / 38));
    expect(ep.story.durationSec).toBeCloseTo(33, 6);
    let t = 0;
    for (const s of ep.shots) {
      expect(s.startSec).toBeCloseTo(t, 6);
      expect(Math.abs(s.durationSec * 30 - Math.round(s.durationSec * 30))).toBeLessThan(1e-6);
      t = s.startSec + s.durationSec;
    }
    expect(t).toBeCloseTo(33, 6);
  });

  it('picks the longest word for the title slam', () => {
    expect(pickSlamWord('Stronger', 'en')).toBe('Stronger');
    expect(pickSlamWord('Never stop learning', 'en')).toBe('learning');
  });
});

// A stand-in for the SDK client: replies are queued, requests are recorded.
type Reply = { text?: string; stop_reason?: string; stop_details?: unknown };
function fakeClient(replies: Reply[], models = [{ id: 'claude-opus-test-a', created_at: '2026-01-01T00:00:00Z' }]) {
  const requests: Array<Record<string, unknown>> = [];
  const client = {
    models: {
      list: async function* () {
        yield* models;
      },
    },
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          requests.push(structuredClone(params));
          const r = replies.shift();
          if (!r) throw new Error('no more replies');
          return {
            finalMessage: async () => ({
              model: params.model,
              content: [{ type: 'text', text: r.text ?? '' }],
              stop_reason: r.stop_reason ?? 'end_turn',
              stop_details: r.stop_details ?? null,
              usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 0 },
            }),
          };
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, requests };
}

const request: StoryRequest = { mantra: 'แม่ไม่เข้าใจหรอก', type: 'perspective_twist', language: 'th', durationSec: 40, seed: 5 };
const goodJson = () => fs.readFileSync(path.join(PROJECT_ROOT, 'episodes', 'mom.episode.json'), 'utf8');

describe('claude provider (mocked client)', () => {
  it('picks the newest Opus model unless one is pinned', async () => {
    const { client } = fakeClient([], [
      { id: 'claude-opus-test-a', created_at: '2026-01-01T00:00:00Z' },
      { id: 'claude-opus-test-b', created_at: '2026-06-01T00:00:00Z' },
      { id: 'claude-sonnet-test-c', created_at: '2026-09-01T00:00:00Z' },
    ]);
    expect(await resolveModel(client)).toBe('claude-opus-test-b');
    expect(await resolveModel(client, 'pinned-model')).toBe('pinned-model');
  });

  it('sends validation problems back and returns the corrected episode', async () => {
    const bad = JSON.parse(goodJson());
    bad.shots[0].cast[0].pose = 'moonwalk';
    const { client, requests } = fakeClient([{ text: JSON.stringify(bad) }, { text: 'Here it is:\n```json\n' + goodJson() + '\n```' }]);
    const ep = await claudeEpisode(request, preset, quiet, { client });
    expect(ep.story.mantra).toBe(request.mantra);
    expect(ep.settings.seed).toBe(5);
    expect(requests).toHaveLength(2);
    const first = requests[0];
    expect(first).toMatchObject({
      model: 'claude-opus-test-a',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      cache_control: { type: 'ephemeral' },
      fallbacks: 'default',
    });
    const system = JSON.stringify(first.system);
    expect(system).toContain('storm_mountain');
    expect(system).toContain('STRONGER');
    const retry = (requests[1].messages as Array<{ role: string; content: unknown }>).at(-1)!;
    expect(retry.role).toBe('user');
    expect(String(retry.content)).toContain('shots.0.cast.0.pose');
  });

  it('asks again when the reply is cut off', async () => {
    const { client, requests } = fakeClient([{ text: '{"story": {', stop_reason: 'max_tokens' }, { text: goodJson() }]);
    await claudeEpisode(request, preset, quiet, { client });
    expect(String((requests[1].messages as Array<{ content: unknown }>).at(-1)!.content)).toContain('cut off');
  });

  it('stops on a refusal', async () => {
    const { client } = fakeClient([{ stop_reason: 'refusal', stop_details: { category: null, explanation: 'no' } }]);
    await expect(claudeEpisode(request, preset, quiet, { client })).rejects.toThrow(/declined/);
  });

  it('gives up after the last attempt', async () => {
    const { client } = fakeClient([{ text: 'not json' }, { text: 'still not json' }]);
    await expect(claudeEpisode(request, preset, quiet, { client, maxAttempts: 2 })).rejects.toThrow(/2 attempts/);
  });

  it('extracts JSON from a fenced reply', () => {
    expect(extractJson('Sure.\n```json\n{"a": 1}\n```\nDone.')).toEqual({ a: 1 });
    expect(() => extractJson('no braces here')).toThrow();
  });
});
