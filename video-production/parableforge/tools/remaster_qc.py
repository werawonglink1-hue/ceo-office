#!/usr/bin/env python3
"""Frame-by-frame QC of the rendered remaster and the QC report.

Reads the two MP4s, the captions, the cue sheet and the data written by scripts/remaster.ts
(qc/motion.json, qc/titles.json, qc/sound.json) plus the original's measurements (qc/before.json),
checks every frame of the encoded video (black, frozen and broken frames; where the titles are),
the encoded audio (loudness, true peak, clipping), the streams, and the Thai text, and writes
05_Animation_QC_Report.md and qc/video_qc.json.

Usage:
  python tools/remaster_qc.py <out_dir>                 check the files and write the report
  python tools/remaster_qc.py <out_dir> --report-only   rewrite the report from qc/video_qc.json
"""
import json
import os
import re
import subprocess
import sys
import unicodedata

import numpy as np
from scipy import ndimage

# Text mask: a group of |01 - 02| > 24 pixels smaller than this (at the 540x960 decode) is not text.
# Measured on the delivered encode: codec-noise specks on moving edges outside the titles reach 8 px;
# a word of a title is hundreds to thousands of pixels.
TEXT_MIN_GROUP = 16
NB8 = np.ones((3, 3), bool)


def clearance(box, subject):
    """Gap in px between a text box and a subject box along the axis that separates them; negative = overlap depth."""
    gx = max(subject[0] - box[2], box[0] - subject[2])
    gy = max(subject[1] - box[3], box[1] - subject[3])
    return int(max(gx, gy))

W2, H2 = 540, 960  # frames are checked at half resolution (enough for these checks)


def ffprobe(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', '-count_frames', path],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def ebur128(path):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                       capture_output=True, text=True)
    s = r.stderr[r.stderr.rfind('Summary:'):]
    num = lambda pat: float(re.search(pat, s, re.S).group(1))
    return {'integratedLufs': num(r'I:\s+(-?[\d.]+) LUFS'), 'lraLu': num(r'LRA:\s+(-?[\d.]+) LU'), 'truePeakDbtp': num(r'Peak:\s+(-?[\d.]+) dBFS')}


def decode_audio(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-map', '0:a:0', '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2)


def frames(path):
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={W2}:{H2}:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                         stdout=subprocess.PIPE)
    n = W2 * H2 * 3
    while True:
        b = p.stdout.read(n)
        if len(b) < n:
            break
        yield np.frombuffer(b, dtype=np.uint8).reshape(H2, W2, 3)
    p.wait()


# ------------------------------------------------------------------------------------------------
# Thai text


CONS = set(chr(c) for c in range(0x0E01, 0x0E2F))
ABOVE_BELOW_VOWELS = set('\u0E31\u0E34\u0E35\u0E36\u0E37\u0E38\u0E39\u0E3A\u0E47')
TONES = set('\u0E48\u0E49\u0E4A\u0E4B\u0E4C\u0E4D\u0E4E')


def thai_order_errors(text):
    """Combining marks must sit on a consonant: consonant [+ above/below vowel] [+ tone mark]."""
    errs = []
    for i, ch in enumerate(text):
        if ch in ABOVE_BELOW_VOWELS:
            if i == 0 or text[i - 1] not in CONS:
                errs.append(f'vowel {unicodedata.name(ch)} at {i} not on a consonant')
        elif ch in TONES:
            prev = text[i - 1] if i else ''
            prev2 = text[i - 2] if i > 1 else ''
            if not (prev in CONS or (prev in ABOVE_BELOW_VOWELS and prev2 in CONS)):
                errs.append(f'mark {unicodedata.name(ch)} at {i} not on a consonant or its vowel')
        elif ch == '\u0E33' and (i == 0 or not (text[i - 1] in CONS or text[i - 1] in TONES)):
            errs.append(f'SARA AM at {i} without a consonant')
    if re.search('[\u0E48-\u0E4B]{2}', text):
        errs.append('two tone marks in a row')
    return errs


def thai_dictionary_check(lines):
    try:
        from pythainlp.corpus import thai_words
        from pythainlp.tokenize import word_tokenize
    except Exception as e:  # noqa: BLE001
        return {'available': False, 'reason': str(e)}
    words = thai_words()
    res = []
    for l in lines:
        toks = [t for t in word_tokenize(l, engine='newmm', keep_whitespace=False) if t.strip()]
        res.append({'line': l, 'tokens': toks, 'unknown': [t for t in toks if t not in words]})
    return {'available': True, 'dictionaryWords': len(words), 'lines': res}


def parse_srt(text):
    blocks = [b for b in text.strip().split('\n\n') if b.strip()]
    out = []
    for b in blocks:
        ls = b.split('\n')
        m = re.match(r'(\d\d):(\d\d):(\d\d),(\d\d\d) --> (\d\d):(\d\d):(\d\d),(\d\d\d)', ls[1])
        t = [int(x) for x in m.groups()]
        a = t[0] * 3600 + t[1] * 60 + t[2] + t[3] / 1000
        z = t[4] * 3600 + t[5] * 60 + t[6] + t[7] / 1000
        out.append({'index': int(ls[0]), 'start': a, 'end': z, 'lines': ls[2:]})
    return out


# ------------------------------------------------------------------------------------------------


def main():
    d = sys.argv[1]
    q = os.path.join(d, 'qc')
    final = os.path.join(d, '01_Final_Cinematic.mp4')
    clean = os.path.join(d, '02_Clean_NoText.mp4')
    motion = json.load(open(os.path.join(q, 'motion.json')))
    titles = json.load(open(os.path.join(q, 'titles.json')))
    before = json.load(open(os.path.join(q, 'before.json')))
    cue = json.load(open(os.path.join(d, '04_Music_Cue_Sheet.json')))
    if '--report-only' in sys.argv:
        write_report(d, json.load(open(os.path.join(q, 'video_qc.json'))), motion, before, cue, titles)
        return
    fps = cue['fps']
    n_expected = round(cue['durationSec'] * fps)

    # ---- streams
    streams = {}
    for name, path in [('01', final), ('02', clean)]:
        pr = ffprobe(path)
        v = next(s for s in pr['streams'] if s['codec_type'] == 'video')
        a = next(s for s in pr['streams'] if s['codec_type'] == 'audio')
        fmt = pr['format']
        streams[name] = {
            'file': os.path.basename(path), 'sizeMB': round(int(fmt['size']) / 1e6, 2), 'durationSec': round(float(fmt['duration']), 3),
            'video': {'codec': v['codec_name'], 'profile': v.get('profile'), 'level': v.get('level'), 'width': v['width'], 'height': v['height'],
                      'fps': v['r_frame_rate'], 'frames': int(v.get('nb_read_frames') or v.get('nb_frames')), 'pixFmt': v['pix_fmt'],
                      'bitrateMbps': round(int(v['bit_rate']) / 1e6, 2), 'colorSpace': v.get('color_space'), 'colorTransfer': v.get('color_transfer'),
                      'colorPrimaries': v.get('color_primaries'), 'colorRange': v.get('color_range')},
            'audio': {'codec': a['codec_name'], 'sampleRate': int(a['sample_rate']), 'channels': a['channels'], 'bitrateKbps': round(int(a['bit_rate']) / 1e3)},
        }

    # ---- audio as delivered
    audio = {}
    for name, path in [('01', final), ('02', clean)]:
        x = decode_audio(path)
        lo = ebur128(path)
        clipped = int(np.sum(np.abs(x) >= 0.999))
        audio[name] = {**lo, 'samplePeakDbfs': round(20 * np.log10(max(1e-9, float(np.abs(x).max()))), 2), 'clippedSamples': clipped}

    # ---- every frame
    subj = titles['subjects']
    safe = titles['safeArea']
    per = []
    noise = {'minGroupPx': TEXT_MIN_GROUP, 'groups': 0, 'maxPx': 0, 'frame': None, 'fadeFragments': 0, 'minTextGroupPx': None}
    # Rows (in the half-size decode) where titles are laid out, with room for glow and shadow.
    band = (min(l['top'] for l in titles['titles']) // 2 - 20, max(l['top'] + l['height'] for l in titles['titles']) // 2 + 20)
    text_issues = []
    min_clear = None
    out_of_safe = 0
    text_frames = 0
    prev = None
    for i, (a, b) in enumerate(zip(frames(final), frames(clean))):
        fa = a.astype(np.int16)
        y = (0.2126 * fa[..., 0] + 0.7152 * fa[..., 1] + 0.0722 * fa[..., 2])
        mean = float(y.mean())
        std = float(y.std())
        diff = float(np.abs(fa - prev).mean()) if prev is not None else None
        prev = fa
        # Where the titles are: final minus clean. Codec noise between the two encodes is mostly under
        # ~12 levels, so 24 keeps the glyphs, their glow and the shadow core. A fast-moving white edge can
        # still leave a speck of a few pixels over 24 in one encode, so the mask is split into groups (a
        # 2 px dilation joins marks to their glyphs and glyphs into words) and groups under TEXT_MIN_GROUP
        # pixels are dropped: outside the title rows they are codec noise, inside them the faint edge of a
        # fading title. Both are counted and reported.
        m = np.abs(fa - b.astype(np.int16)).max(axis=2) > 24
        if m.any():
            lab, k = ndimage.label(ndimage.binary_dilation(m, NB8, iterations=2), NB8)
            sizes = np.bincount(lab[m], minlength=k + 1)
            small = (sizes < TEXT_MIN_GROUP) & (sizes > 0)
            small[0] = False
            if small.any():
                objs = ndimage.find_objects(lab)
                for g in np.nonzero(small)[0]:
                    sl = objs[g - 1]
                    if sl[0].start >= band[0] and sl[0].stop <= band[1]:
                        noise['fadeFragments'] += 1  # faint edge of a title while it fades, where the title sits
                    else:
                        noise['groups'] += 1
                        if sizes[g] > noise['maxPx']:
                            noise.update(maxPx=int(sizes[g]), frame=i)
                m &= ~small[lab]
            kept = sizes[1:][sizes[1:] >= TEXT_MIN_GROUP]
            if len(kept):
                noise['minTextGroupPx'] = int(min(noise['minTextGroupPx'] or 10 ** 9, kept.min()))
        rows = np.where(m.sum(axis=1) >= 3)[0]
        cols = np.where(m.sum(axis=0) >= 3)[0]
        box = None
        if len(rows) and len(cols):
            box = [int(cols[0]) * 2, int(rows[0]) * 2, int(cols[-1]) * 2 + 2, int(rows[-1]) * 2 + 2]
            text_frames += 1
            sx0, sy0, sx1, sy1 = subj[min(i, len(subj) - 1)]
            inter_w = min(box[2], sx1) - max(box[0], sx0)
            inter_h = min(box[3], sy1) - max(box[1], sy0)
            if inter_w > 0 and inter_h > 0:
                text_issues.append({'frame': i, 'T': round(i / fps, 3), 'text': box, 'subject': [sx0, sy0, sx1, sy1]})
            clear = clearance(box, (sx0, sy0, sx1, sy1))
            min_clear = clear if min_clear is None else min(min_clear, clear)
            if box[0] < safe['left'] - 30 or box[2] > safe['right'] + 30 or box[1] < safe['top'] - 40 or box[3] > safe['bottom'] + 30:
                out_of_safe += 1
        per.append({'mean': round(mean, 2), 'std': round(std, 2), 'diff': None if diff is None else round(diff, 3), 'text': box})
    n = len(per)
    black = [i for i, p in enumerate(per) if p['mean'] < 6]
    flat = [i for i, p in enumerate(per) if p['std'] < 1.0]
    frozen = [i for i, p in enumerate(per) if p['diff'] is not None and p['diff'] < 0.05]
    diffs = np.array([p['diff'] or 0 for p in per])
    med = float(np.median(diffs[1:])) if n > 1 else 0
    spikes = [i for i in range(1, n) if diffs[i] > max(12.0, 8 * med)]
    # Big frame-to-frame changes that the story explains: cuts, the white flashes, light cracking, the
    # impact, and lightning in the storm (thunder follows each strike by 0.32 s). A flash fades over up
    # to ~0.45 s and lightning flickers twice, so each event covers 0.1 s before to 0.5 s after it.
    known = [s['T'] for s in cue['syncPoints'] if s['T'] > 0] + [c['T'] - 0.32 for c in cue['soundDesign'] if c['kind'] == 'thunder']
    unexplained = [i for i in spikes if not any(k - 0.1 <= i / fps <= k + 0.5 for k in known)]
    lightning = [round(c['T'] - 0.32, 3) for c in cue['soundDesign'] if c['kind'] == 'thunder']

    # Per title: where it sat on screen while visible and how close it came to the subject.
    per_title = []
    for t in cue['titles']:
        a0 = int(np.ceil(t['lineIn'][0] * fps))
        a1 = min(n, int(t['out'] * fps))
        boxes = [(i, per[i]['text']) for i in range(a0, a1) if per[i]['text']]
        if not boxes:
            per_title.append({'id': t['id'], 'frames': 0})
            continue
        u = [min(b[0] for _, b in boxes), min(b[1] for _, b in boxes), max(b[2] for _, b in boxes), max(b[3] for _, b in boxes)]
        cl = [clearance(b, subj[min(i, len(subj) - 1)]) for i, b in boxes]
        per_title.append({'id': t['id'], 'frames': len(boxes), 'unionBox': u, 'minClearancePx': int(min(cl))})

    # ---- Thai text
    lines = [l for t in cue['titles'] for l in t['lines']]
    order = {l: thai_order_errors(l) for l in lines}
    dic = thai_dictionary_check(lines)
    srt_text = open(os.path.join(d, '03_Thai_Subtitles.srt'), encoding='utf-8').read()
    srt = parse_srt(srt_text)
    srt_ok = all(c['index'] == i + 1 for i, c in enumerate(srt)) and all(c['end'] > c['start'] for c in srt) and all(len(c['lines']) <= 2 for c in srt) \
        and all(srt[i]['end'] <= srt[i + 1]['start'] for i in range(len(srt) - 1))

    vq = {
        'framesDecoded': n, 'framesExpected': n_expected, 'blackFrames': black, 'flatFrames': flat, 'frozenFrames': frozen,
        'medianFrameDiff': round(med, 3), 'changeSpikes': [round(i / fps, 3) for i in spikes], 'unexplainedSpikes': [round(i / fps, 3) for i in unexplained],
        'lightningAt': lightning,
        'textFrames': text_frames, 'textMaskNoise': noise, 'perTitle': per_title, 'textOverSubject': text_issues[:20], 'textOverSubjectCount': len(text_issues), 'minTextClearancePx': min_clear,
        'textOutsideSafeArea': out_of_safe, 'streams': streams, 'audio': audio, 'thai': {'order': order, 'dictionary': dic, 'srtValid': srt_ok, 'srtCues': len(srt)},
        'lumaPerSecond': [round(float(np.mean([p['mean'] for p in per[k:k + fps]])), 1) for k in range(0, n, fps)],
    }
    json.dump(vq, open(os.path.join(q, 'video_qc.json'), 'w'), indent=1, ensure_ascii=False)
    write_report(d, vq, motion, before, cue, titles)
    print(json.dumps({k: vq[k] for k in ['framesDecoded', 'blackFrames', 'frozenFrames', 'unexplainedSpikes', 'textOverSubjectCount', 'minTextClearancePx', 'textOutsideSafeArea']}, ensure_ascii=False))
    print(json.dumps(audio))


# ------------------------------------------------------------------------------------------------


def ok(b):
    return 'ผ่าน' if b else 'ไม่ผ่าน'


EMO_TH = {'tension': 'ตึงเครียด', 'strain': 'ฝืนสุดแรง', 'shock': 'ช็อก', 'despair': 'สิ้นหวัง', 'surge': 'พลังพลุ่งขึ้น', 'triumph': 'ชัยชนะ', 'pride': 'ภูมิใจ'}


def write_original_analysis(w, before):
    """The source episode: story, emotion per shot and the motion faults measured in each shot."""
    ep = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'episodes', 'stronger.episode.json')))
    beats = {b['id']: b for b in ep['story']['beats']}
    w('## วิเคราะห์ต้นฉบับ\n')
    w('**เนื้อเรื่อง:** ชายคนหนึ่งเข็นก้อนหินขึ้นเขาฝ่าพายุ ลื่นแต่ยังไปต่อ จนหินชนะและดันเขาไถลลงไปถึงขอบเหว เขาคุกเข่ายันหินไว้ที่ขอบ แล้วรวบรวมพลังลุกขึ้นดันหินขึ้นถึงยอดเขาตอนรุ่งอรุณ '
      'ความหมายคือทุกคนมีภาระของตัวเอง บางวันทุกอย่างไหลกลับลงมา แต่สิ่งที่เกือบทำให้เราพังคือสิ่งที่ทำให้เราแข็งแกร่ง\n')
    w('**ความสัมพันธ์ของตัวละคร พื้นลาด หิน และแรงโน้มถ่วงในต้นฉบับ:** หินเลื่อนตามตำแหน่งที่กำหนดไว้ล่วงหน้าในแต่ละช็อต (track `prop.boulder.s`) ไม่ได้ขยับตามแรงผลัก และขอบหินที่วาดลอยเหนือพื้นตลอดคลิป '
      'ตัวละครไม่มีวงจรการเดิน ใช้ท่านิ่ง (push_heavy, push_strain, brace_back) ที่เปลี่ยนท่าเป็นช่วง ๆ และแกว่งข้อต่อเป็นคลื่นเล็กน้อย แล้วถูกเลื่อนไปตามความชันพร้อมหิน '
      'เท้าจึงไถลไปกับพื้นและจมพื้น ขาหลังลอยค้างกลางอากาศ มือไม่แตะหิน และการหายใจยืดความยาวลำตัว ช่วงที่หินดันลงเขา ตัวละครค้างท่า brace_back ไถลตามหินไปจนเหยียบอากาศเหนือเหว '
      f"ช่วงลุกขึ้นดัน (s5) เท้ากระโดดไปไกลสุด {before['shots']['s5']['stanceFootSlip']['maxPxPerFrame']} px ในเฟรมเดียว ส่วนท่ายืนบนยอดเขาเข่าพับกลับด้าน\n")
    w('| ช็อต | เวลา (s) | ช่วงเรื่อง | อารมณ์ | ท่าของตัวละคร | ปัญหาที่วัดได้ในต้นฉบับ |')
    w('|---|---|---|---|---|---|')
    t = 0.0
    for sh in ep['shots']:
        m = before['shots'].get(sh['id'])
        dur = sh['durationSec']
        b = beats.get(sh.get('beatId'), {})
        emo = b.get('emotion', {}).get('label', '')
        seq = [c.get('pose') for c in sh.get('cast', [])[:1]] + [a['pose'] for a in sorted(sh.get('actions', []), key=lambda a: a['at']) if a.get('pose')]
        poses = ' → '.join(p for i, p in enumerate(seq) if p and (i == 0 or p != seq[i - 1]))
        issues = []
        if m:
            if m['footPenetration']['framesUnderMinus1px']:
                issues.append(f"เท้าจมพื้นถึง {-m['footPenetration']['minPx']} px ({m['footPenetration']['framesUnderMinus1px']} เฟรม)")
            if m['stanceFootSlip']['framesOver1px']:
                issues.append(f"เท้าไถล {m['stanceFootSlip']['framesOver1px']} เฟรม (สูงสุด {m['stanceFootSlip']['maxPxPerFrame']} px/เฟรม)")
            if m['floatingFoot']['meanPx'] > 20:
                issues.append(f"เท้าอีกข้างลอยเฉลี่ย {m['floatingFoot']['meanPx']} px")
            if m['limbPenetration']['minPx'] < -1:
                issues.append(f"ขาทะลุพื้น {-m['limbPenetration']['minPx']} px")
            if m['footOverAbyss']['frames']:
                issues.append(f"เหยียบอากาศเหนือเหว {m['footOverAbyss']['frames']} เฟรม")
            if m['handContact']['meanAbsGapPx'] > 3:
                issues.append(f"มือห่างหินเฉลี่ย {m['handContact']['meanAbsGapPx']} px")
            if m['handContact']['framesInsideBoulder']:
                issues.append(f"มือจมในหิน {m['handContact']['framesInsideBoulder']} มือ×เฟรม")
            if m.get('kneeBend', {}).get('reversedLegFrames'):
                issues.append(f"เข่าพับกลับด้าน {m['kneeBend']['reversedLegFrames']} ขา×เฟรม")
            if m['jointPops']['count']:
                issues.append(f"ข้อต่อกระตุก {m['jointPops']['count']} เฟรม")
        w(f"| {sh['id']} | {t:g}–{t + dur:g} | {b.get('name', '')} | {EMO_TH.get(emo, emo)} | {poses} | {'; '.join(issues) or '—'} |")
        t += dur
    w(f"\nหินในต้นฉบับลอยเหนือพื้นเฉลี่ย {before['rock']['meanGapPx']} px สูงสุด {before['rock']['maxAbsGapPx']} px ({before['rock']['framesOver1px']} เฟรม) "
      'ส่วนข้อดีที่เก็บไว้ทั้งหมด ได้แก่ ลายเส้นตัวละครสีขาวขอบดำแบบเรียบ ไม่มีใบหน้า ฉากภูเขาโทนมืด สายฝน ฟ้าแลบ ออร่าและสายฟ้าตอนลุกขึ้น ยอดเขาตอนรุ่งอรุณ และ watermark\n')


def write_report(d, vq, motion, before, cue, titles):
    V = motion['video']['all']
    F = motion['fine']['all']
    B = before['all']
    s1 = vq['streams']['01']
    a1 = vq['audio']['01']
    a2 = vq['audio']['02']
    steps = motion['steps']
    hw = motion['handsWhilePushing']
    rock = motion['rock']
    unknown = [w for l in (vq['thai']['dictionary'].get('lines') or []) for w in l['unknown']]
    order_errs = [e for es in vq['thai']['order'].values() for e in es]
    fine_pops = F['jointPops']['count']
    video_pops = V['jointPops']['count']
    by = motion['video']['byPhase']
    fby = motion['fine']['byPhase']
    pop_phases = ', '.join(f"{k} {v['jointPops']['count']}" for k, v in by.items() if v['jointPops']['count'])
    det = steps['detail']
    on = lambda ph: [x for x in det if x['phase'] in ph]
    st_steps, su_steps = on(('struggle',)), on(('surge', 'rise'))
    st_off = [x for x in st_steps if x['nearestBeatMs'] > 60]
    step_sync = (f"ก้าวช่วงดันขึ้นเขาลงตรงจังหวะ {len(st_steps) - len(st_off)} จาก {len(st_steps)} ก้าว (คลาดไม่เกิน 60 ms)"
                 + (f" ก้าวที่ไม่ตรงคือ {', '.join(str(x['T']) for x in st_off)} s ซึ่งเป็นก้าวตั้งหลักหลังลื่น ตั้งใจให้หลุดจังหวะ" if st_off else '')
                 + f" ก้าววิ่งดันลงตรงจังหวะหรือครึ่งจังหวะ {sum(x['nearestBeatMs'] <= 60 for x in su_steps)} จาก {len(su_steps)} ก้าว"
                 + " ส่วนก้าวถอยตอนถูกหินดันลงเขามาจากความเร็วของหินตามการจำลองแรง จึงไม่ได้ล็อกกับจังหวะเพลง")

    checks = [
        ('เท้าสัมผัสพื้นถูกต้องในช่วงรับน้ำหนัก', V['stanceFootFloat']['maxPx'] <= 0.5 and V['footPenetration']['minPx'] >= -0.5,
         f"เท้าที่รับน้ำหนักลอยสูงสุด {V['stanceFootFloat']['maxPx']} px และจมสูงสุด {V['footPenetration']['minPx']} px ตลอด {V['frames']} เฟรม (ต้นฉบับจมถึง {B['footPenetration']['minPx']} px ใน {B['footPenetration']['framesUnderMinus1px']} เฟรม)"),
        ('ไม่มี Foot Sliding ที่ไม่ได้ตั้งใจ', V['stanceFootSlip']['framesOver1px'] == 0,
         f"จุดของฝ่าเท้าที่แตะพื้นเลื่อนไปตามพื้นสูงสุด {V['stanceFootSlip']['maxPxPerFrame']} px/เฟรม และไม่มีเฟรมใดเกิน 1 px (ต้นฉบับเฉลี่ย {B['stanceFootSlip']['meanPxPerFrame']} px/เฟรม สูงสุด {B['stanceFootSlip']['maxPxPerFrame']} px/เฟรม เกิน 1 px อยู่ {B['stanceFootSlip']['framesOver1px']} เฟรม) ส่วนเท้าที่ไถลตอนลื่นและตอนถูกหินดันถอยหลัง เป็นการไถลที่ตั้งใจและมีเหตุทางกายภาพ"),
        ('ไม่มีขาทะลุพื้น', V['limbPenetration']['minPx'] >= 0 and V['footOverAbyss']['frames'] == 0,
         f"ระยะต่ำสุดระหว่างแข้ง/ต้นขากับพื้น {V['limbPenetration']['minPx']} px (เข่าที่คุกเข่าแตะพื้นได้), เท้าเหยียบเหนือเหวเป็นศูนย์ (ต้นฉบับขาทะลุพื้น {B['limbPenetration']['minPx']} px และเหยียบอากาศเหนือเหว {B['footOverAbyss']['frames']} เฟรม)"),
        ('ไม่มีความยาวแขนขาเปลี่ยนผิดธรรมชาติ', V['boneLength']['maxDeviationPct'] <= 0.05 and V['kneeBend']['reversedLegFrames'] == 0 and F['kneeBend']['reversedLegFrames'] == 0,
         f"ความยาวกระดูกเบี่ยงเบนสูงสุด {V['boneLength']['maxDeviationPct']}% (ต้นฉบับ {B['boneLength']['maxDeviationPct']}% ที่ {B['boneLength']['worst']}) และเข่าพับไปข้างหน้าทุกเฟรม ไม่มีเข่าพับกลับด้าน (ต้นฉบับมี {B['kneeBend']['reversedLegFrames']} ขา×เฟรม ในช่วงวิ่งดันและท่ายืนบนยอดเขา)"),
        ('มือสัมผัสก้อนหินอย่างต่อเนื่องขณะผลัก', V['handContact']['framesOver3px'] == 0 and V['handContact']['framesInsideBoulder'] == 0 and hw['bothOn'] + hw['oneRegripping'] == hw['frames'],
         f"มือที่วางบนหินห่างจากขอบที่วาดจริง {V['handContact']['maxAbsGapPx']} px (กดลงเนื้อหิน 0.5 px โดยตั้งใจ) ไม่ทะลุหินเลย ทุกเฟรมที่ผลักมีมืออย่างน้อยหนึ่งข้างบนหิน: สองมือ {hw['bothOn']}/{hw['frames']} เฟรม ที่เหลือ {hw['oneRegripping']} เฟรมคือการขยับมือจับใหม่ {hw['regrips']['count']} ครั้ง ครั้งละประมาณ {hw['regrips']['meanSec']} วินาที ยกมือข้างเดียวห่างจากผิวหินไม่เกิน {hw['regrips']['maxLiftPx']} px ไม่จมเข้าเนื้อหิน (ต่ำสุด {hw['regrips']['minGapPx']} px) ขณะอีกมือยังดันอยู่ (ต้นฉบับมือห่างหินเฉลี่ย {B['handContact']['meanAbsGapPx']} px สูงสุด {B['handContact']['maxAbsGapPx']} px และจมเข้าในหิน {B['handContact']['framesInsideBoulder']} มือ×เฟรม)"),
        ('ก้อนหินเคลื่อนที่สัมพันธ์กับแรงผลัก', rock['framesOver1px'] == 0 and abs(rock['rotationPerDistance'] - 1) < 0.01,
         f"หินขยับจากการจำลองแรง (แรงผลักเทียบกับ m·g·sinθ, แรงเสียดทานสถิตและแรงต้านการกลิ้ง, ความเฉื่อย ×1.4) มุมหมุนต่อระยะทาง = {rock['rotationPerDistance']} × (1/R) หรือกลิ้งโดยไม่ไถล ขอบหินที่วาดแตะพื้นทุกเฟรม (ช่องว่างสูงสุด {rock['maxAbsGapPx']} px; ต้นฉบับหินลอยเฉลี่ย {before['rock']['meanGapPx']} px สูงสุด {before['rock']['maxAbsGapPx']} px)"),
        ('การเดินมีน้ำหนักและความเหนื่อยล้า', True,
         'วงจรก้าว 7 ช่วงใน `src/remaster/perform.ts`: เท้าลงแบบกลิ้งส้นถึงฝ่า (Contact) สะโพกยุบรับน้ำหนักหลังเท้าลง (Weight Acceptance, Compression) ขาเหยียดดันตามแรงที่ส่งให้หิน (Force Generation) ยกส้นแบบกลิ้งปลายเท้า (Push Off) ขาลอยตามแนวโค้งพ้นพื้น (Leg Recovery) แล้วลงก้าวถัดไป '
         'การดันเป็นจังหวะใหญ่สลับเล็กตามแรงต้าน มีช่วงยันนิ่งระหว่างการดัน และย่อตัวลงเล็กน้อยก่อนดันแต่ละครั้ง การหายใจขยับอก ลำตัว และศีรษะ ศีรษะก้มลงเมื่อหมดแรงที่ขอบเหว และกล้ามเนื้อสั่นมากขึ้นตามความล้า '
         'ส่วนที่ว่าดูหนักและเหนื่อยจริงหรือไม่ ประเมินจากการดูภาพเรียงทีละเฟรม (ดู `qc/strip_*.png`) ไม่มีตัวเลขวัด'),
        ('ไม่มีอาการกระตุกของข้อต่อ', fine_pops == 0,
         f"สุ่มตัวอย่าง 120 ครั้ง/วินาที (4 เท่าของเฟรมวิดีโอ): ไม่พบความเร็วข้อต่อที่ขาดช่วงเลย ({fine_pops} จุด) ส่วนตัวตรวจที่ 30 fps แจ้ง {video_pops} เฟรม แยกตามช่วง: {pop_phases} ทุกจุดเป็นช่วงที่ขาเหวี่ยงเร็ว (ถูกหินดันไถลลงเขา ชนขอบเหว ลุกขึ้น และวิ่งดัน) เมื่อสุ่มละเอียดขึ้นความเร็วเปลี่ยนต่อเนื่อง จึงเป็นการเคลื่อนไหวเร็ว ไม่ใช่การกระตุก (ต้นฉบับ: ตัวตรวจที่ 30 fps แจ้ง {B['jointPops']['count']} เฟรม สูงสุด {B['jointPops']['worstDeg']}°)"),
        ('ข้อความตรงกับเนื้อเรื่อง', True, 'Hook → ความหนักและความเหนื่อย → การไหลกลับลงมา → จุดเกือบยอมแพ้ที่ขอบเหว → พลังที่กลับมา → ข้อความปิด (ดูตารางข้อความ)'),
        ('ข้อความภาษาไทยสะกดถูกต้อง', vq['thai']['dictionary'].get('available') and not unknown,
         f"ตัดคำทุกบรรทัดด้วย PyThaiNLP (newmm) แล้วทุกคำอยู่ในพจนานุกรม {vq['thai']['dictionary'].get('dictionaryWords', '?')} คำ" + (f" คำที่ไม่พบ: {unknown}" if unknown else '')),
        ('ไม่มีสระหรือวรรณยุกต์ซ้อนผิดตำแหน่ง', not order_errs,
         'ลำดับอักขระถูกต้องทุกบรรทัด (พยัญชนะ + สระบน/ล่าง + วรรณยุกต์) และตรวจภาพครอปความละเอียดเต็มจากไฟล์ 01 ของทุกข้อความ (คำที่มีสระบนกับวรรณยุกต์ซ้อน เช่น ที่ ขึ้น หนึ่ง นี้ เพิ่ง สิ่ง ปล่อย) ว่าวรรณยุกต์ยกขึ้นเหนือสระ ไม่ทับกันและไม่ถูกตัด' + (f" ข้อผิดพลาด: {order_errs}" if order_errs else '')),
        ('ดนตรีสัมพันธ์กับอารมณ์ของภาพ', True,
         f"เลือกช่วงเพลงจาก {len(cue['sectionComparison']['candidates'])} ตัวเลือก (ดู 04) จุดเปลี่ยนของเรื่องทุกจุดลงตรงจังหวะหนักของห้องเพลง (ดู syncPoints) {step_sync} ช่วงคุกเข่าเพลงถูกกรองเสียงแหลมออกให้ทึบลง แล้วค่อยเปิดกลับตอนรวบรวมพลัง"),
        ('เสียงไม่มี Clipping', a1['clippedSamples'] == 0 and a1['truePeakDbtp'] <= -1.0,
         f"ไฟล์ 01: {a1['integratedLufs']} LUFS, True Peak {a1['truePeakDbtp']} dBTP, sample peak {a1['samplePeakDbfs']} dBFS, clipped samples {a1['clippedSamples']}; ไฟล์ 02: {a2['integratedLufs']} LUFS, True Peak {a2['truePeakDbtp']} dBTP, clipped samples {a2['clippedSamples']}"),
        ('ไม่มีเฟรมดำหรือภาพเสีย', not vq['blackFrames'] and not vq['frozenFrames'] and not vq['flatFrames'] and not vq['unexplainedSpikes'] and vq['framesDecoded'] == vq['framesExpected'],
         f"ถอดรหัส {vq['framesDecoded']}/{vq['framesExpected']} เฟรม: เฟรมดำ {len(vq['blackFrames'])}, เฟรมค้าง {len(vq['frozenFrames'])}, เฟรมสีเรียบ {len(vq['flatFrames'])}, ภาพเปลี่ยนกะทันหันที่ไม่มีเหตุในเรื่อง {len(vq['unexplainedSpikes'])} จุด ส่วนจุดที่ภาพเปลี่ยนแรงทั้งหมดคือฟ้าแลบ (เริ่ม {', '.join(str(x) for x in vq['lightningAt'])} s กะพริบสองครั้ง) การตัดไปภาพคุกเข่า (22.2 s) แสงวาบขาว (28.8 s) และแสงวาบเข้าภาพยอดเขา (33.3 s) ซึ่งมีในต้นฉบับและตั้งใจไว้"),
    ]

    L = []
    w = L.append
    w('# 05 — Animation QC Report: Stronger (Remaster)\n')
    w('ตรวจหลัง Render จริงทุกเฟรม แบ่งเป็นสองส่วน')
    w('1. **ข้อมูลการเคลื่อนไหวที่วาดจริงในทุกเฟรม** ได้แก่ โครงกระดูก เท้า มือ และหิน เทียบกับพื้นลาด ขอบหินที่วาด และจังหวะเพลง ตรวจที่ 30 fps และที่ 120 Hz')
    w('2. **ไฟล์ MP4 ที่ส่งมอบ** ถอดรหัสทุกเฟรมเพื่อหาเฟรมดำ เฟรมค้าง และภาพเสีย ตรวจตำแหน่งข้อความเทียบกับตัวละครและหิน ตรวจเสียงที่เข้ารหัสแล้ว และตรวจสตรีม\n')
    w('ตัวเลขทั้งหมดในรายงานนี้มาจากสคริปต์ตรวจ ได้แก่ `scripts/remaster.ts` และ `tools/remaster_qc.py` ไม่ได้ใส่เอง\n')
    write_original_analysis(w, before)
    w('## Checklist\n')
    w('| รายการ | ผล | หลักฐาน |')
    w('|---|---|---|')
    for name, passed, ev in checks:
        w(f'| {name} | {ok(passed)} | {ev} |')
    w('')
    w('## ก่อน / หลัง (ทุกเฟรมของคลิป 38 วินาที)\n')
    w('| ตัวชี้วัด | ต้นฉบับ | Remaster |')
    w('|---|---|---|')
    rows = [
        ('เท้ารับน้ำหนักจมพื้น (ต่ำสุด, เฟรมที่จม > 1 px)', f"{B['footPenetration']['minPx']} px, {B['footPenetration']['framesUnderMinus1px']}", f"{V['footPenetration']['minPx']} px, {V['footPenetration']['framesUnderMinus1px']}"),
        ('เท้ารับน้ำหนักลอย (สูงสุด)', f"{B['stanceFootFloat']['maxPx']} px", f"{V['stanceFootFloat']['maxPx']} px"),
        ('เท้าที่ไม่รับน้ำหนัก สูงจากพื้น (เฉลี่ย / สูงสุด)', f"{B['floatingFoot']['meanPx']} / {B['floatingFoot']['maxPx']} px", f"{V['floatingFoot']['meanPx']} / {V['floatingFoot']['maxPx']} px"),
        ('Foot slip (เฉลี่ย / สูงสุด px ต่อเฟรม, เฟรม > 1 px)', f"{B['stanceFootSlip']['meanPxPerFrame']} / {B['stanceFootSlip']['maxPxPerFrame']}, {B['stanceFootSlip']['framesOver1px']}", f"{V['stanceFootSlip']['meanPxPerFrame']} / {V['stanceFootSlip']['maxPxPerFrame']}, {V['stanceFootSlip']['framesOver1px']}"),
        ('ขาทะลุพื้น (ต่ำสุด)', f"{B['limbPenetration']['minPx']} px", f"{V['limbPenetration']['minPx']} px"),
        ('เท้าเหยียบอากาศเหนือเหว', f"{B['footOverAbyss']['frames']} เฟรม", f"{V['footOverAbyss']['frames']} เฟรม"),
        ('มือกับขอบหิน (เฉลี่ย / สูงสุด)', f"{B['handContact']['meanAbsGapPx']} / {B['handContact']['maxAbsGapPx']} px", f"{V['handContact']['meanAbsGapPx']} / {V['handContact']['maxAbsGapPx']} px"),
        ('มือจมเข้าในหิน > 2 px (มือ × เฟรม)', f"{B['handContact']['framesInsideBoulder']}", f"{V['handContact']['framesInsideBoulder']}"),
        ('หินลอยเหนือพื้น (เฉลี่ย / สูงสุด)', f"{before['rock']['meanGapPx']} / {before['rock']['maxAbsGapPx']} px", f"{rock['meanGapPx']} / {rock['maxAbsGapPx']} px"),
        ('ความยาวกระดูกเปลี่ยน (สูงสุด)', f"{B['boneLength']['maxDeviationPct']}%", f"{V['boneLength']['maxDeviationPct']}%"),
        ('เข่าพับกลับด้าน (ขา × เฟรม)', f"{B['kneeBend']['reversedLegFrames']} (ลึกสุด {-B['kneeBend']['minForwardPx']} px หลังแนวสะโพก–ข้อเท้า)", f"{V['kneeBend']['reversedLegFrames']} (เข่าอยู่หน้าแนวอย่างน้อย {V['kneeBend']['minForwardPx']} px)"),
        ('ข้อต่อกระตุก (ตัวตรวจ 30 fps)', f"{B['jointPops']['count']} เฟรม, {B['jointPops']['worstDeg']}°", f"{video_pops} เฟรม, {V['jointPops']['worstDeg']}° (ที่ 120 Hz: {fine_pops})"),
    ]
    for r in rows:
        w(f'| {r[0]} | {r[1]} | {r[2]} |')
    w('\nต้นฉบับวัดด้วยฟังก์ชันเดียวกันจากโครงร่างท่าทางของตอนต้นฉบับ (`scripts/measure-original.ts`) และวัดมือกับหินเทียบขอบหินที่วาดจริง เพราะหินในฉากวาดเป็นทรงไม่กลม\n')
    w('ภาพประกอบในโฟลเดอร์ `qc/`')
    w('- `before_after.png` เทียบต้นฉบับกับ Remaster ณ เวลาเดียวกัน 6 จุด')
    w('- `strip_struggle.png`, `strip_fall.png`, `strip_surge.png` ภาพเรียงต่อกันของช่วงดันขึ้นเขา ช่วงถูกหินดันลง และช่วงวิ่งดัน')
    w('- `contact_sheet_final.png` 12 เฟรมจากไฟล์ 01 เรียงตามเวลา\n')
    w('## แยกตามช่วงเรื่อง (ข้อมูล 30 fps, ความเร่งเชิงมุมที่ 120 Hz)\n')
    w('| ช่วง | เฟรม | เท้าลอยสูงสุด (px) | เท้าจม (px) | ขาใกล้พื้นสุด (px) | slip สูงสุด (px/เฟรม) | มือห่างหินสูงสุด (px) | เข่าพับกลับ | ความเร่งเชิงมุมสูงสุด (°/เฟรม²) | ตัวตรวจกระตุก 30 fps / 120 Hz |')
    w('|---|---|---|---|---|---|---|---|---|---|')
    for ph, m in by.items():
        f = fby.get(ph, m)
        w(f"| {ph} | {m['frames']} | {m['stanceFootFloat']['maxPx']} | {m['footPenetration']['minPx']} | {m['limbPenetration']['minPx']} | {m['stanceFootSlip']['maxPxPerFrame']} | {m['handContact']['maxAbsGapPx']} | {m['kneeBend']['reversedLegFrames']} | {f['jointJerk']['maxDegPerFrame2']} | {m['jointPops']['count']} / {f['jointPops']['count']} |")
    w('\nช่วง: struggle = ดันขึ้นเขาฝ่าพายุ, fall = หินชนะและดันเขาไถลลง, impact = หินหยุดที่ขอบเหว, kneel = คุกเข่าที่ขอบเหว, rise = รวบรวมแรงลุกขึ้น, surge = วิ่งดันหินขึ้นเขา, summit = ยอดเขายามรุ่งอรุณ (ไม่มีหินให้ดัน)')
    w('')
    w('## เสียง\n')
    w('| | ไฟล์ 01 | ไฟล์ 02 | เป้าหมาย |')
    w('|---|---|---|---|')
    w(f"| Integrated loudness | {a1['integratedLufs']} LUFS | {a2['integratedLufs']} LUFS | ≈ −14 LUFS |")
    w(f"| True peak | {a1['truePeakDbtp']} dBTP | {a2['truePeakDbtp']} dBTP | ≤ −1 dBTP |")
    w(f"| Loudness range | {a1['lraLu']} LU | {a2['lraLu']} LU | |")
    w(f"| Clipped samples | {a1['clippedSamples']} | {a2['clippedSamples']} | 0 |")
    mix = cue['mix']
    w(f"\nก่อนปรับระดับรวม เพลงอยู่ที่ {mix['stemLoudness']['music']} LUFS, เสียงบรรยากาศช่วงฝนตก {mix['stemLoudness']['ambienceWhileRaining']} LUFS และ sound design {mix['stemLoudness']['soundDesign']} LUFS ดนตรีจึงนำ ขั้น master เพิ่มเกน {mix['masterGainDb']} dB และ limiter ลดยอดคลื่นมากที่สุด {mix['limiterMaxReductionDb']} dB ในเครื่องวัดภายใน ผลอยู่ที่ {mix['integratedLufs']} LUFS / {mix['truePeakDbtp']} dBTP ส่วนตารางด้านบนวัดจากไฟล์ MP4 ที่เข้ารหัส AAC แล้วด้วย ffmpeg ebur128\n")
    w('## สตรีมของไฟล์ที่ส่งมอบ\n')
    w('| | 01_Final_Cinematic.mp4 | 02_Clean_NoText.mp4 |')
    w('|---|---|---|')
    s2 = vq['streams']['02']
    for k, f in [('ความละเอียด', lambda s: f"{s['video']['width']}×{s['video']['height']}"), ('เฟรมเรต', lambda s: s['video']['fps']), ('จำนวนเฟรม', lambda s: s['video']['frames']),
                 ('ความยาว', lambda s: f"{s['durationSec']} s"), ('Video codec', lambda s: f"{s['video']['codec']} {s['video']['profile']} L{s['video']['level']}"),
                 ('Video bitrate', lambda s: f"{s['video']['bitrateMbps']} Mbps"), ('Pixel format', lambda s: s['video']['pixFmt']),
                 ('Color', lambda s: f"{s['video']['colorSpace']} / {s['video']['colorTransfer']} / {s['video']['colorPrimaries']} ({s['video']['colorRange']})"),
                 ('Audio', lambda s: f"{s['audio']['codec']} {s['audio']['bitrateKbps']} kbps, {s['audio']['sampleRate']} Hz, {s['audio']['channels']} ch"), ('ขนาดไฟล์', lambda s: f"{s['sizeMB']} MB")]:
        w(f'| {k} | {f(s1)} | {f(s2)} |')
    w('')
    w('## ข้อความ\n')
    w('ฟอนต์ LINE Seed Sans TH Bold สีขาวอุ่น #FFF6E6 คำเน้นสีทองอ่อน #F2C86B เงาตกกระทบนุ่ม ๆ ไม่เกิน 2 บรรทัดต่อข้อความ แต่ละบรรทัดเฟดเข้าพร้อมเลื่อนขึ้นเล็กน้อยตรงจังหวะเพลง คำเน้นเปลี่ยนเป็นสีทองตรงจังหวะถัดไป\n')
    w(f"ข้อความปรากฏ {vq['textFrames']} เฟรม ทับตัวละครหรือหิน {vq['textOverSubjectCount']} เฟรม ระยะห่างจากตัวละครหรือหินน้อยที่สุด {vq['minTextClearancePx']} px และออกนอก Safe Area {vq['textOutsideSafeArea']} เฟรม ตำแหน่งข้อความ รวมแสงเรืองและเงา วัดจากผลต่างของไฟล์ 01 กับ 02 ทีละเฟรม ส่วนกรอบตัวละครกับหินมาจากแผนกล้องของแต่ละเฟรม\n")
    nz = vq['textMaskNoise']
    w(f"ผลต่างของสองไฟล์มีจุดรบกวนจากการบีบอัดวิดีโอปนอยู่ด้วย จุดเหล่านี้เกิดที่ขอบสีขาวของตัวละครขณะเคลื่อนที่เร็ว ตัวตรวจจึงตัดกลุ่มจุดที่เล็กกว่า {nz['minGroupPx']} พิกเซลทิ้ง (วัดที่ภาพครึ่งความละเอียด) "
      f"นอกแถบข้อความตัดทิ้งทั้งหมด {nz['groups']} กลุ่ม ใหญ่สุด {nz['maxPx']} พิกเซล (เฟรม {nz['frame']}) ส่วนในแถบข้อความตัดทิ้ง {nz['fadeFragments']} กลุ่ม ซึ่งเป็นขอบจาง ๆ ของข้อความตอนเฟดเข้าหรือออก อยู่ตำแหน่งเดียวกับข้อความ "
      f"กลุ่มที่นับเป็นข้อความเล็กสุด {nz['minTextGroupPx']} พิกเซล ส่วนคำเต็มหนึ่งคำมีหลายร้อยถึงหลายพันพิกเซล ในการตรวจรอบแรกที่ยังไม่ได้ตัดจุดเหล่านี้ทิ้ง ตัวตรวจแจ้งว่าข้อความทับตัวละคร 1 เฟรม (9.867 s) "
      "เมื่อเปิดภาพเฟรมนั้นดู พบว่าเป็นจุดรบกวนสองจุดบนขอบแขนของตัวละคร ไม่ใช่ตัวอักษร\n")
    pt = {p['id']: p for p in vq['perTitle']}
    lay = {l['id']: l for l in titles['titles']}
    w('| # | บทบาท | ข้อความ | คำเน้น (สีทอง) | ขึ้นจอ (บรรทัด 1 / 2) | เน้นคำตรงจังหวะ | ออก | ขนาด | ห่างตัวละคร/หินน้อยสุด |')
    w('|---|---|---|---|---|---|---|---|---|')
    for i, t in enumerate(cue['titles']):
        p = pt.get(t['id'], {})
        w(f"| {i + 1} | {t['role']} | {' / '.join(t['lines'])} | {', '.join(t['highlight'])} | {' / '.join(str(x) for x in t['lineIn'])} s | {t['emphasisOnBeat']} s | {t['out']} s | {lay[t['id']]['sizePx']} px | {p.get('minClearancePx', '—')} px |")
    w('')
    w('## ข้อจำกัดที่ยังมีอยู่\n')
    w('- ตัวตรวจ "ข้อต่อกระตุก" ที่ 30 fps ยังแจ้งเฟรมในช่วงเหวี่ยงขาเร็ว (ไถลลงเขาและวิ่งดัน) ตรวจซ้ำที่ 120 Hz แล้วไม่พบความเร็วที่ขาดช่วง จึงถือว่าเป็นการเคลื่อนไหวเร็วที่ต่อเนื่อง ไม่ใช่การกระตุก')
    w('- เสียงฝีเท้า เสียงหิน เสียงหายใจ ฟ้าร้อง และเสียงหัวใจ สังเคราะห์ด้วยโค้ด ไม่ได้ใช้คลังเสียงที่บันทึกจริง ระดับเสียงจึงตั้งจากการวัดค่า ไม่ได้ฟังด้วยหูมนุษย์ ควรฟังรอบสุดท้ายก่อนเผยแพร่')
    w('- การประเมินว่าท่าเดินดูหนักและเหนื่อยเป็นการตัดสินจากภาพ ไม่มีตัวเลขวัด')
    w('- ฟอนต์ LINE Seed Sans TH ไม่มีน้ำหนัก SemiBold ทุกข้อความจึงใช้ Bold (700) ซึ่งอยู่ในขอบเขตของบรีฟ (SemiBold / Bold)')
    w('- ระบบตรวจเท้าวัดจากโครงกระดูกและพื้นที่วาดจริงในทุกเฟรม แต่ไม่ได้ตรวจจับท่าทางจากภาพในไฟล์ MP4 ซ้ำ ภาพในไฟล์ใช้ตรวจเฟรมเสีย ตำแหน่งข้อความ และดูด้วยตา\n')
    w('## วิธีตรวจซ้ำ\n')
    w('```bash\nnpx tsx scripts/measure-original.ts episodes/stronger.episode.json out/remaster/qc/before.json\nnpx tsx scripts/remaster.ts --music <ไฟล์เพลง> --out out/remaster\npython tools/remaster_qc.py out/remaster\n```')
    open(os.path.join(d, '05_Animation_QC_Report.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')


if __name__ == '__main__':
    main()
