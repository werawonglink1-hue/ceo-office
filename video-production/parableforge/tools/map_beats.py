#!/usr/bin/env python3
"""Map the track's beat grid through the music edit into video time.

Usage:
  python tools/map_beats.py <analysis.json> <remaster.json> [<out.json>]

Reads music.segments (srcIn, srcOut, at) from the remaster config and writes its `beats` and
`downbeats`: the track's beats inside each part, shifted to video time. The downbeat that ends the
clip stays in `downbeats` (the ending lands on it) but not in `beats`. Writes back to the config
unless an output file is given.
"""
import json
import sys

TOL = 0.003


def main():
    an = json.load(open(sys.argv[1]))
    cfg = json.load(open(sys.argv[2]))
    segs = cfg['music']['segments']
    dur = cfg['durationSec']

    def grid(key, keep_end):
        out = set()
        for i, s in enumerate(segs):
            end = segs[i + 1]['at'] if i + 1 < len(segs) else dur
            hi = end + TOL if (keep_end and i + 1 == len(segs)) else end - TOL
            for b in an[key]:
                T = s['at'] + (b - s['srcIn'])
                if s['srcIn'] - TOL <= b <= s['srcOut'] + TOL and s['at'] - TOL <= T < hi:
                    out.add(round(T, 3))
        return sorted(out)

    cfg['beats'] = grid('beats', False)
    cfg['downbeats'] = grid('downbeats', True)
    json.dump(cfg, open(sys.argv[3] if len(sys.argv) > 3 else sys.argv[2], 'w'), indent=1, ensure_ascii=False)


if __name__ == '__main__':
    main()
