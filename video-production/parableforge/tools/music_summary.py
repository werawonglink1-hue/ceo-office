#!/usr/bin/env python3
"""Keep the part of the music analysis and plan that the remaster needs (episodes/<id>.music.json).

Usage:
  python tools/music_summary.py <analysis.json> <plan.json> <out.json> "<track title>"

Only timing and loudness data are kept; the audio itself never goes into the repository.
"""
import json
import sys


def main():
    an = json.load(open(sys.argv[1]))
    plan = json.load(open(sys.argv[2]))
    out = {
        'note': 'Analysis of the user-supplied track (tools/analyze_music.py) and the section comparison (tools/plan_music.py). '
                'Timing and loudness data only; the audio itself is not stored in the repository.',
        'track': {'title': sys.argv[4], 'durationSec': an['durationSec'], 'sampleRate': an['sampleRate']},
        'analysis': {k: an[k] for k in ['tempo', 'meter', 'firstBeat', 'dynamicRange', 'sections', 'phrases', 'crescendos', 'drops', 'peaks']},
        'plan': {k: plan[k] for k in ['story', 'entrances', 'candidates', 'chosenIndex']},
    }
    json.dump(out, open(sys.argv[3], 'w'), indent=1, ensure_ascii=False)


if __name__ == '__main__':
    main()
