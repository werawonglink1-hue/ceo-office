#!/usr/bin/env python3
"""Pick the music for the remaster.

Every candidate is built around a climax entrance of the track: the entrance is placed on the
story's turning point (the white flash, allowed between turnRange[0] and turnRange[1] seconds)
and the cue is laid out so the clip ends on a phrase boundary when possible. Continuous windows
and two-part edits (beat- and phrase-matched, crossfaded on a downbeat) are scored against the
story's emotional curve. The best candidates and the choice are written to the plan.

Usage:
  python tools/plan_music.py <analysis.json> <story_curve.json> <out_plan.json>
"""
import json
import sys

import numpy as np


def main():
    an = json.load(open(sys.argv[1]))
    story = json.load(open(sys.argv[2]))
    out = sys.argv[3]
    D = story['durationSec']
    t0, t1 = story['sync']['turnRange']
    lc = an['loudnessCurve']
    t_curve = lc['start'] + np.arange(len(lc['lufs'])) * lc['stepSec']
    lufs = np.array(lc['lufs'])
    mc = an['momentaryCurve']
    t_m = mc['start'] + np.arange(len(mc['lufs'])) * mc['stepSec']
    m_lufs = np.array(mc['lufs'])
    valid = lufs > -60
    lo, hi = np.percentile(lufs[valid], 5), np.percentile(lufs[valid], 98)
    energy = np.clip((lufs - lo) / (hi - lo), 0, 1)
    tt = np.arange(0, D, 0.1)
    target = np.interp(tt, [p[0] for p in story['target']], [p[1] for p in story['target']])
    bars = an['bars']
    bar_starts = np.array([b['start'] for b in bars])
    downs = np.array(an['downbeats'])
    chroma = np.array(an['barChroma'])
    bounds = np.unique(np.r_[[s['start'] for s in an['sections']], an['sections'][-1]['end'], [p['start'] for p in an['phrases']]])
    section_bounds = np.array([s['start'] for s in an['sections']] + [an['sections'][-1]['end']])
    dur = an['durationSec']

    def e_at(x):
        return np.interp(x, t_curve, energy)

    def bar_index(x):
        return int(np.clip(np.searchsorted(bar_starts, x + 1e-3) - 1, 0, len(bars) - 1))

    # Climax entrances: for each prominent loudness peak, the first downbeat in the 6 s before it
    # where the momentary loudness reaches within 4 dB of the peak; plus raw momentary jumps.
    entr = {}
    for p in an['peaks']:
        if p['prominence'] < 3.5:
            continue
        cand = [d for d in downs if p['time'] - 6.0 <= d <= p['time']]
        for d in cand:
            after = np.interp(np.arange(d + 0.05, d + 0.6, 0.05), t_m, m_lufs).mean()
            if after >= p['lufs'] - 4.0:
                before = np.interp(np.arange(d - 0.6, d - 0.05, 0.05), t_m, m_lufs).mean()
                entr[round(float(d), 4)] = {'time': round(float(d), 4), 'peakTime': p['time'], 'peakLufs': p['lufs'], 'prominence': p['prominence'], 'jumpDb': round(float(after - before), 2)}
                break
    for e in an['entrances']:
        if e['jumpDb'] >= 5.0 and e['time'] < dur - 15:
            entr.setdefault(round(e['time'], 4), {'time': e['time'], 'peakTime': None, 'peakLufs': e['lufsAfter'], 'prominence': 0.0, 'jumpDb': e['jumpDb']})
    entrances = sorted(entr.values(), key=lambda e: e['time'])

    def strength(e):
        return min(1.0, 0.5 * min(1.0, e['prominence'] / 10.0) + 0.5 * min(1.0, max(0.0, e['jumpDb']) / 8.0) + 0.25 * np.clip((e['peakLufs'] + 22) / 8.0, 0, 1))

    def evaluate(src_of_t, meta):
        m = np.array([e_at(src_of_t(x)) for x in tt])
        corr = float(np.corrcoef(m, target)[0, 1]) if m.std() > 1e-6 else 0.0
        mae = float(np.mean(np.abs(m - target)))
        q = story['sync']['quiet']
        l = story['sync']['loud']
        quiet = float(np.mean([e_at(src_of_t(x)) for x in np.arange(q[0], q[1], 0.1)]))
        loud = float(np.mean([e_at(src_of_t(x)) for x in np.arange(l[0], l[1], 0.1)]))
        hook = float(np.mean([e_at(src_of_t(x)) for x in np.arange(0, 3, 0.1)]))
        end_src = src_of_t(D - 1e-4)
        d_end = float(np.min(np.abs(bounds - end_src)))
        d_end_section = float(np.min(np.abs(section_bounds - end_src)))
        hm = meta.get('harmonicMatch', 1.0)
        score = (1.5 * corr - 1.0 * mae + 1.0 * meta['entranceStrength'] + 0.8 * (loud - quiet) + 0.3 * min(hook, 0.5)
                 - 0.5 * min(d_end, 2.0) - 0.15 * min(d_end_section, 2.0) - meta.get('editPenalty', 0.0) - 0.8 * max(0.0, 0.85 - hm))
        meta = dict(meta)
        meta['score'] = round(score, 4)
        meta['metrics'] = {'correlation': round(corr, 3), 'meanAbsError': round(mae, 3), 'quietEnergy': round(quiet, 3),
                           'surgeEnergy': round(loud, 3), 'contrast': round(loud - quiet, 3), 'hookEnergy': round(hook, 3),
                           'endToPhraseSec': round(d_end, 3), 'endToSectionSec': round(d_end_section, 3), 'harmonicMatch': hm}
        meta['energyCurve'] = [round(float(v), 3) for v in m[::5]]
        return meta

    results = []
    for e in entrances:
        E = e['time']
        st = strength(e)
        # Continuous: the end on the phrase boundary that puts the entrance inside turnRange.
        options = []
        for b in bounds:
            T_flash = D - (b - E)
            if t0 <= T_flash <= t1 and b - D >= 0:
                options.append((abs(T_flash - 0.5 * (t0 + t1)), T_flash, b))
        if not options:
            T_flash = 0.5 * (t0 + t1)
            if E - T_flash >= 0 and E - T_flash + D <= dur:
                options.append((9, T_flash, E - T_flash + D))
        for _, T_flash, end in sorted(options)[:1]:
            start = end - D
            meta = {'type': 'continuous', 'entrance': e, 'entranceStrength': round(st, 3), 'turnSec': round(T_flash, 3),
                    'segments': [{'srcIn': round(float(start), 3), 'srcOut': round(float(end), 3), 'at': 0.0}]}
            results.append(evaluate(lambda x, s=start: s + x, meta))
        # Two-part edit: part 2 starts one bar before the entrance (keeps the build-up) and runs
        # to a phrase boundary at the end; part 1 is any window whose downbeat lands on the cut.
        k = bar_index(E)
        b_src = bar_starts[max(0, k - 1)]
        lead = E - b_src
        ends = [b for b in bounds if b > E + 4 and t0 <= D - (b - E) <= t1]
        if not ends:
            continue
        end2 = min(ends, key=lambda b: abs(D - (b - E) - 0.5 * (t0 + t1)))
        T_flash = D - (end2 - E)
        cut = T_flash - lead
        for d0 in downs:
            a_start = d0 - cut
            if a_start < 0 or d0 > b_src - 6:
                continue
            ia, ib = bar_index(d0 - 0.05), bar_index(b_src + 0.05)
            hm = round(float(np.dot(chroma[ia], chroma[ib])), 3)
            meta = {'type': 'edit', 'entrance': e, 'entranceStrength': round(st, 3), 'turnSec': round(T_flash, 3), 'editPenalty': 0.1,
                    'harmonicMatch': hm, 'crossfadeSec': 0.25,
                    'segments': [{'srcIn': round(float(a_start), 3), 'srcOut': round(float(d0), 3), 'at': 0.0},
                                 {'srcIn': round(float(b_src), 3), 'srcOut': round(float(end2), 3), 'at': round(float(cut), 3)}]}
            results.append(evaluate(lambda x, a=a_start, b=b_src, c=cut: a + x if x < c else b + (x - c), meta))

    results.sort(key=lambda r: -r['score'])
    # Keep the best of each kind so the comparison covers different parts of the track: up to
    # four continuous windows (one per climax entrance) and up to five two-part edits (one per
    # first-part region), then rank them together.
    picked = []
    quota = {'continuous': 4, 'edit': 5}
    for r in results:
        key = (r['type'], round(r['entrance']['time'], 1))
        if r['type'] == 'edit':
            key = key + (round(r['segments'][0]['srcIn'] / 20),)
        if quota[r['type']] > 0 and all(key != p['_key'] for p in picked):
            r['_key'] = key
            quota[r['type']] -= 1
            picked.append(r)
    picked.sort(key=lambda r: -r['score'])
    for p in picked:
        del p['_key']
    for i, r in enumerate(picked):
        segs = ' + '.join('%.2f-%.2f@%.2f' % (s['srcIn'], s['srcOut'], s['at']) for s in r['segments'])
        print('%d %-10s score %.3f  entrance %.2f (str %.2f) turn %.2f  %s' % (i, r['type'], r['score'], r['entrance']['time'], r['entranceStrength'], r['turnSec'], segs))
        print('     ', r['metrics'])
    json.dump({'story': story, 'entrances': entrances, 'candidates': picked, 'chosenIndex': 0}, open(out, 'w'), indent=1)


if __name__ == '__main__':
    main()
