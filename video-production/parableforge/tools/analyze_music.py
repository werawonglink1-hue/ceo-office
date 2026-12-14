#!/usr/bin/env python3
"""Music analysis for the remaster: beat grid, downbeats, phrases, energy, crescendos, peaks.

Usage:
  python tools/analyze_music.py <audio.wav> <out.json>

The audio must already be decoded to WAV (ffmpeg -i track.mp3 -ar 48000 -c:a pcm_f32le track.wav).
Writes a JSON analysis that tools/plan_music.py and the renderer read.
"""
import json
import sys

import numpy as np
import librosa
import soundfile as sf
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, sosfiltfilt, find_peaks

SR_A = 22050
HOP = 256  # ~11.6 ms frames


def k_weight(x, sr):
    """ITU-R BS.1770 K-weighting (shelf + high-pass), good enough for relative loudness curves."""
    sos_hs = butter(2, 1681.97, btype='highpass', fs=sr, output='sos')  # approximation of the shelf
    shelf = sosfiltfilt(sos_hs, x, axis=0) * (10 ** (4.0 / 20) - 1) + x
    sos_hp = butter(2, 38.13, btype='highpass', fs=sr, output='sos')
    return sosfiltfilt(sos_hp, shelf, axis=0)


def short_term_lufs(stereo, sr, win=3.0, step=0.1):
    kw = k_weight(stereo, sr)
    p = (kw ** 2).sum(axis=1)
    n = int(win * sr)
    h = int(step * sr)
    c = np.concatenate([[0.0], np.cumsum(p)])
    starts = np.arange(0, len(p) - n, h)
    ms = (c[starts + n] - c[starts]) / n
    t = (starts + n / 2) / sr
    return t, -0.691 + 10 * np.log10(np.maximum(ms, 1e-12))


def local_tempo(oenv, fps, lo=92.0, hi=124.0, win_sec=20.0, hop_sec=2.0):
    """Tempo curve from windowed autocorrelation of the onset envelope (the track drifts)."""
    win = int(win_sec * fps)
    hop = int(hop_sec * fps)
    centers, bpms, conf = [], [], []
    for s in range(0, max(1, len(oenv) - win), hop):
        seg = oenv[s:s + win] - oenv[s:s + win].mean()
        if not np.any(seg):
            continue
        ac = np.correlate(seg, seg, mode='full')[len(seg) - 1:]
        ac = ac / (ac[0] + 1e-12)
        lag_lo = int(60 * fps / hi)
        lag_hi = int(60 * fps / lo) + 1
        i = lag_lo + int(np.argmax(ac[lag_lo:lag_hi]))
        a, b, c = ac[i - 1], ac[i], ac[i + 1]
        d = 0.5 * (a - c) / (a - 2 * b + c + 1e-12)
        centers.append((s + win / 2) / fps)
        bpms.append(60 * fps / (i + d))
        conf.append(b)
    centers, bpms, conf = map(np.array, (centers, bpms, conf))
    from scipy.signal import medfilt
    bpms_s = medfilt(bpms, 5)
    return centers, bpms_s, conf


def dp_beats(oenv, fps, period_frames, alpha=120.0):
    """Ellis-style dynamic-programming beat tracker with a time-varying period."""
    n = len(oenv)
    o = oenv / (oenv.std() + 1e-9)
    score = o.copy()
    back = -np.ones(n, dtype=int)
    for t in range(n):
        P = period_frames[t]
        lo = int(t - 1.35 * P)
        hi = int(t - 0.7 * P)
        if hi <= 0:
            continue
        lo = max(lo, 0)
        taus = t - np.arange(lo, hi)
        pen = -alpha * np.log(taus / P) ** 2
        cand = score[lo:hi] + pen
        k = int(np.argmax(cand))
        if cand[k] > 0:
            score[t] = o[t] + cand[k]
            back[t] = lo + k
    # pick the best end in the last period
    last = int(period_frames[-1])
    t = n - last + int(np.argmax(score[n - last:]))
    beats = [t]
    while back[t] >= 0:
        t = back[t]
        beats.append(t)
    return np.array(beats[::-1])


def main():
    src, out = sys.argv[1], sys.argv[2]
    stereo, sr = sf.read(src, dtype='float32', always_2d=True)
    dur = len(stereo) / sr
    mono = stereo.mean(axis=1)
    y = librosa.resample(mono, orig_sr=sr, target_sr=SR_A)
    fps = SR_A / HOP

    # --- Onsets and the beat grid -------------------------------------------------------
    oenv = librosa.onset.onset_strength(y=y, sr=SR_A, hop_length=HOP, aggregate=np.median)
    tempo_lr, beats_lr = librosa.beat.beat_track(onset_envelope=oenv, sr=SR_A, hop_length=HOP, units='time')
    tempo_lr = float(np.atleast_1d(tempo_lr)[0])
    tc, tb, tconf = local_tempo(oenv, fps)
    frame_t = np.arange(len(oenv)) / fps
    bpm_curve = np.interp(frame_t, tc, tb)
    period_frames = 60.0 * fps / bpm_curve
    beat_f = dp_beats(oenv, fps, period_frames)
    # sub-frame refinement: parabolic peak of the onset envelope near each beat
    grid = []
    for f in beat_f:
        a = max(1, min(len(oenv) - 2, f))
        w0, w1, w2 = oenv[a - 1], oenv[a], oenv[a + 1]
        d = 0.5 * (w0 - w2) / (w0 - 2 * w1 + w2 + 1e-12) if (w1 >= w0 and w1 >= w2) else 0.0
        grid.append((a + np.clip(d, -0.5, 0.5)) / fps)
    grid = np.array(grid)
    ibi = np.diff(grid)
    # smoothness: residual of each beat from the midpoint of its neighbours (ms)
    jitter = np.abs(grid[1:-1] - (grid[:-2] + grid[2:]) / 2) * 1000
    bpm = float(60.0 / np.median(ibi))
    period = float(np.median(ibi))
    first = float(grid[0])
    res = jitter

    # --- Band energies per beat (for downbeat phase and energy) ------------------------
    S = np.abs(librosa.stft(y, n_fft=2048, hop_length=HOP))
    freqs = librosa.fft_frequencies(sr=SR_A, n_fft=2048)
    def band(lo, hi):
        m = (freqs >= lo) & (freqs < hi)
        return S[m].sum(axis=0)
    low = band(30, 150)
    mid = band(150, 2000)
    high = band(5000, 11000)
    frames_t = librosa.frames_to_time(np.arange(S.shape[1]), sr=SR_A, hop_length=HOP)
    low_on = np.maximum(0, np.diff(np.log1p(low), prepend=0))
    chroma = librosa.feature.chroma_stft(S=S ** 2, sr=SR_A, hop_length=HOP)
    mfcc = librosa.feature.mfcc(S=librosa.power_to_db(librosa.feature.melspectrogram(S=S ** 2, sr=SR_A)), n_mfcc=13)

    beat_frames = np.clip(np.round(grid * fps).astype(int), 0, S.shape[1] - 1)
    def per_beat(x, agg=np.mean):
        out_ = []
        for i in range(len(beat_frames)):
            a = beat_frames[i]
            b = beat_frames[i + 1] if i + 1 < len(beat_frames) else S.shape[1]
            out_.append(agg(x[..., a:max(a + 1, b)], axis=-1))
        return np.array(out_)
    kick_at = np.array([low_on[max(0, f - 2):f + 3].max() for f in beat_frames])
    onset_at = np.array([oenv[max(0, f - 2):f + 3].max() for f in beat_frames])
    chroma_b = per_beat(chroma)
    chroma_change = np.r_[0, np.linalg.norm(np.diff(chroma_b, axis=0), axis=1)]

    # Downbeat phase (4/4): beats where kick, onset and harmony change line up most.
    score = (kick_at / (kick_at.max() + 1e-9)) + 0.6 * (onset_at / (onset_at.max() + 1e-9)) + 0.8 * (chroma_change / (chroma_change.max() + 1e-9))
    phase_scores = [float(score[p::4].mean()) for p in range(4)]
    down_phase = int(np.argmax(phase_scores))
    # Local check: phase per 32-beat window, to catch an edit that shifts the bar.
    local_phase = []
    for s0 in range(0, len(score) - 32, 16):
        w = score[s0:s0 + 32]
        ps = [w[(p - s0) % 4::4].mean() for p in range(4)]
        local_phase.append(int(np.argmax(ps)))
    downbeats = grid[down_phase::4]

    # --- Loudness / energy curves ----------------------------------------------------------
    st_t, st_lufs = short_term_lufs(stereo, sr)
    m_t, m_lufs = short_term_lufs(stereo, sr, win=0.4, step=0.05)
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=HOP)[0]
    cent = librosa.feature.spectral_centroid(S=S, sr=SR_A)[0]
    # Onset density: onsets per second in a 2 s window.
    on_frames = librosa.onset.onset_detect(onset_envelope=oenv, sr=SR_A, hop_length=HOP, backtrack=False)
    on_t = librosa.frames_to_time(on_frames, sr=SR_A, hop_length=HOP)

    def at(tq, tt, vv):
        return np.interp(tq, tt, vv)

    bars = []
    for i, d0 in enumerate(downbeats[:-1]):
        d1 = downbeats[i + 1]
        m = (frames_t >= d0) & (frames_t < d1)
        bars.append({
            'index': i,
            'start': round(float(d0), 4),
            'end': round(float(d1), 4),
            'lufs': round(float(at((d0 + d1) / 2, st_t, st_lufs)), 2),
            'low': float(np.log10(low[m].mean() + 1e-9)),
            'high': float(np.log10(high[m].mean() + 1e-9)),
            'centroid': float(cent[m].mean()),
            'onsets_per_s': float(((on_t >= d0) & (on_t < d1)).sum() / (d1 - d0)),
        })

    # Energy score per bar, 0..1: loudness, bass, brightness and rhythmic density together.
    def norm(v):
        v = np.asarray(v, dtype=float)
        lo, hi = np.percentile(v, 5), np.percentile(v, 95)
        return np.clip((v - lo) / (hi - lo + 1e-9), 0, 1)
    E = 0.45 * norm([b['lufs'] for b in bars]) + 0.2 * norm([b['low'] for b in bars]) + 0.2 * norm([b['high'] for b in bars]) + 0.15 * norm([b['onsets_per_s'] for b in bars])
    for b, e in zip(bars, E):
        b['energy'] = round(float(e), 3)

    # --- Structure: novelty on bar-synchronous features -> sections and phrases -------------
    feats = []
    for b in bars:
        m = (frames_t >= b['start']) & (frames_t < b['end'])
        feats.append(np.r_[chroma[:, m].mean(axis=1), mfcc[:, m].mean(axis=1) / 50.0])
    F = np.array(feats)
    F = (F - F.mean(0)) / (F.std(0) + 1e-9)
    SSM = F @ F.T / F.shape[1]
    K = 4
    nov = np.zeros(len(F))
    kern = np.kron(np.array([[1, -1], [-1, 1]]), np.ones((K, K)))
    for i in range(K, len(F) - K):
        nov[i] = (SSM[i - K:i + K, i - K:i + K] * kern).sum()
    nov = np.maximum(nov, 0)
    nov = nov / (nov.max() + 1e-9)
    # energy jumps also mark boundaries
    dE = np.r_[0, np.diff(uniform_filter1d(E, 2))]
    bnd_score = nov + 0.8 * np.abs(dE) / (np.abs(dE).max() + 1e-9)
    pk, _ = find_peaks(bnd_score, distance=4, height=0.35)
    boundaries = [0] + [int(p) for p in pk] + [len(bars)]
    sections = []
    for a, b in zip(boundaries[:-1], boundaries[1:]):
        if b <= a:
            continue
        e = float(np.mean(E[a:b]))
        sections.append({
            'startBar': a, 'endBar': b, 'start': bars[a]['start'], 'end': bars[b - 1]['end'],
            'bars': b - a, 'energy': round(e, 3),
            'lufs': round(float(np.mean([bars[i]['lufs'] for i in range(a, b)])), 2),
        })
    for s in sections:
        s['level'] = 'high' if s['energy'] > 0.62 else 'low' if s['energy'] < 0.35 else 'mid'

    # Phrases: 4-bar groups counted from each section start.
    phrases = []
    for s in sections:
        for a in range(s['startBar'], s['endBar'], 4):
            b = min(a + 4, s['endBar'])
            phrases.append({'startBar': a, 'endBar': b, 'start': bars[a]['start'], 'end': bars[b - 1]['end']})

    # --- Crescendos and peaks -----------------------------------------------------------------
    sm = uniform_filter1d(st_lufs, int(4 / 0.1))
    cres = []
    win = int(8 / 0.1)
    i = 0
    while i < len(sm) - win:
        rise = sm[i + win] - sm[i]
        if rise > 3.0:
            j = i + win
            while j < len(sm) - 1 and sm[j + 1] >= sm[j] - 0.05:
                j += 1
            cres.append({'start': round(float(st_t[i]), 2), 'end': round(float(st_t[j]), 2), 'riseDb': round(float(sm[j] - sm[i]), 2)})
            i = j
        else:
            i += 10
    pk2, props = find_peaks(sm, distance=int(10 / 0.1), prominence=2.0)
    peaks = [{'time': round(float(st_t[p]), 2), 'lufs': round(float(st_lufs[p]), 2), 'prominence': round(float(pr), 2)} for p, pr in zip(pk2, props['prominences'])]
    # Drops: downbeats where the bar energy jumps after quieter bars.
    drops = []
    for k in range(2, len(bars)):
        before = np.mean(E[max(0, k - 2):k])
        if E[k] - before > 0.28 and bars[k]['lufs'] - np.mean([bars[j]['lufs'] for j in range(max(0, k - 2), k)]) > 2.5:
            drops.append({'bar': k, 'time': bars[k]['start'], 'energyJump': round(float(E[k] - before), 3), 'lufsJump': round(float(bars[k]['lufs'] - np.mean([bars[j]['lufs'] for j in range(max(0, k - 2), k)])), 2)})

    # Entrances: downbeats where the momentary loudness jumps (a new, fuller section hits).
    entrances = []
    for d in downbeats:
        before = np.interp(np.arange(d - 0.9, d - 0.15, 0.05), m_t, m_lufs).mean()
        after = np.interp(np.arange(d + 0.1, d + 0.7, 0.05), m_t, m_lufs).mean()
        if after - before > 3.0:
            entrances.append({'time': round(float(d), 4), 'jumpDb': round(float(after - before), 2), 'lufsAfter': round(float(after), 2)})
    bar_chroma = []
    for b in bars:
        m = (frames_t >= b['start']) & (frames_t < b['end'])
        v = chroma[:, m].mean(axis=1)
        bar_chroma.append([round(float(x), 4) for x in v / (np.linalg.norm(v) + 1e-9)])

    # --- Dynamic range ---------------------------------------------------------------------------
    gated = st_lufs[st_lufs > -70]
    lra = float(np.percentile(gated, 95) - np.percentile(gated, 10))
    peak = float(np.abs(stereo).max())
    rms_all = float(np.sqrt((stereo ** 2).mean()))

    result = {
        'source': src.split('/')[-1],
        'durationSec': round(dur, 3),
        'sampleRate': sr,
        'tempo': {'bpm': round(bpm, 3), 'beatSec': round(period, 5), 'barSec': round(4 * period, 5),
                  'librosaBpm': round(tempo_lr, 3),
                  'variable': True,
                  'curve': [{'time': round(float(a), 2), 'bpm': round(float(b), 2)} for a, b in zip(tc[::5], tb[::5])],
                  'range': [round(float(tb.min()), 2), round(float(tb.max()), 2)],
                  'beatJitterMs': {'median': round(float(np.median(res)), 1), 'p90': round(float(np.percentile(res, 90)), 1)}},
        'meter': '4/4',
        'downbeatPhase': down_phase,
        'downbeatPhaseScores': [round(x, 4) for x in phase_scores],
        'localPhaseAgreement': round(float(np.mean(np.array(local_phase) == down_phase)), 3),
        'firstBeat': round(float(first), 4),
        'beats': [round(float(b), 4) for b in grid],
        'downbeats': [round(float(d), 4) for d in downbeats],
        'bars': bars,
        'sections': sections,
        'phrases': phrases,
        'crescendos': cres,
        'peaks': peaks,
        'drops': drops,
        'entrances': entrances,
        'barChroma': bar_chroma,
        'loudnessCurve': {'stepSec': 0.1, 'windowSec': 3.0, 'start': round(float(st_t[0]), 3), 'lufs': [round(float(v), 2) for v in st_lufs]},
        'momentaryCurve': {'stepSec': 0.05, 'windowSec': 0.4, 'start': round(float(m_t[0]), 3), 'lufs': [round(float(v), 2) for v in m_lufs]},
        'dynamicRange': {'lraLu': round(lra, 2), 'samplePeakDbfs': round(20 * np.log10(peak), 2), 'crestDb': round(20 * np.log10(peak / rms_all), 2)},
    }
    with open(out, 'w') as f:
        json.dump(result, f, indent=1)
    print(json.dumps({k: result[k] for k in ['durationSec', 'tempo', 'downbeatPhase', 'downbeatPhaseScores', 'localPhaseAgreement', 'dynamicRange']}, indent=1))
    print('sections:')
    for s in sections:
        print('  bars %3d-%3d  %6.2f-%6.2f s  energy %.2f  %s  %.1f LUFS' % (s['startBar'], s['endBar'], s['start'], s['end'], s['energy'], s['level'], s['lufs']))
    print('crescendos:', cres)
    print('peaks:', peaks)
    print('drops:', drops)
    print('entrances:', sorted(entrances, key=lambda e: -e['jumpDb'])[:12])


if __name__ == '__main__':
    main()
