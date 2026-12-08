// Pose library. Angles are in degrees.
// - torso: lean from vertical-up, positive = leaning toward the facing direction.
// - head: tilt relative to the torso, positive = nodding forward/down.
// - arms and legs: [upper, lower] absolute angles from straight down, positive = toward the
//   facing direction (0 hangs down, 90 points forward, 180 points up).

import type { POSES } from '../catalog.ts';

export interface Pose {
  torso: number;
  head: number;
  armN: [number, number];
  armF: [number, number];
  legN: [number, number];
  legF: [number, number];
}

export type PoseName = (typeof POSES)[number];

const sitLegs = { legN: [88, 2] as [number, number], legF: [84, -2] as [number, number] };

export const POSE_LIBRARY: Record<PoseName, Pose> = {
  idle_stand: { torso: 2, head: 2, armN: [6, 4], armF: [-6, -4], legN: [4, 0], legF: [-4, 0] },
  idle_sit: { torso: 4, head: 4, armN: [14, 72], armF: [8, 68], ...sitLegs },
  slump_stand: { torso: 14, head: 32, armN: [4, 0], armF: [-2, -4], legN: [5, 0], legF: [-5, 0] },
  slump_table: { torso: 45, head: 28, armN: [80, -90], armF: [76, -92], ...sitLegs },
  plead_open_palms: { torso: 16, head: -6, armN: [62, 118], armF: [54, 124], ...sitLegs },
  cry_face_in_hands: { torso: 30, head: 30, armN: [24, 158], armF: [16, 164], ...sitLegs },
  look_down_sit: { torso: 14, head: 26, armN: [22, 78], armF: [14, 72], ...sitLegs },
  wash_dishes: { torso: 12, head: 20, armN: [42, 80], armF: [36, 74], legN: [5, 0], legF: [-5, 0] },
  pour_tea: { torso: 14, head: 22, armN: [58, 70], armF: [30, 75], legN: [6, 0], legF: [-4, 0] },
  offer_cup: { torso: 14, head: 14, armN: [38, 84], armF: [32, 80], legN: [5, 0], legF: [-5, 0] },
  sew: { torso: 20, head: 24, armN: [58, 94], armF: [52, 88], ...sitLegs },
  sleep_seated: { torso: -8, head: -26, armN: [28, 104], armF: [22, 110], ...sitLegs },
  count_money: { torso: 22, head: 30, armN: [62, 100], armF: [56, 92], ...sitLegs },
  walk_determined: { torso: 6, head: -2, armN: [-14, -8], armF: [14, 20], legN: [18, 4], legF: [-16, -24] },
  crawl: { torso: 80, head: -34, armN: [52, 98], armF: [34, 84], legN: [-76, -88], legF: [-82, -94] },
  push_heavy: { torso: 52, head: -24, armN: [100, 96], armF: [94, 92], legN: [32, -8], legF: [-28, -40] },
  push_strain: { torso: 62, head: -30, armN: [104, 100], armF: [98, 96], legN: [14, -26], legF: [-40, -52] },
  brace_back: { torso: 26, head: -14, armN: [96, 100], armF: [90, 96], legN: [-12, -22], legF: [-30, -42] },
  kneel_brace: { torso: 18, head: -20, armN: [146, 156], armF: [140, 152], legN: [80, -4], legF: [6, -84] },
  power_stance: { torso: 0, head: -6, armN: [22, 16], armF: [-22, -16], legN: [14, 0], legF: [-14, 0] },
  push_triumph: { torso: 38, head: -18, armN: [112, 118], armF: [104, 110], legN: [30, -4], legF: [-30, -38] },
  cling_edge: { torso: -4, head: -20, armN: [178, 176], armF: [172, 170], legN: [6, -4], legF: [-4, -10] },
  hang: { torso: 0, head: 14, armN: [180, 180], armF: [176, 176], legN: [4, 0], legF: [-4, 2] },
  fall: { torso: -40, head: -30, armN: [150, 120], armF: [-150, -120], legN: [40, 20], legF: [-20, -40] },
};

export function getPose(name: string): Pose {
  const p = POSE_LIBRARY[name as PoseName];
  if (!p) throw new Error(`Unknown pose "${name}"`);
  return p;
}

const l = (a: number, b: number, t: number) => a + (b - a) * t;
const l2 = (a: [number, number], b: [number, number], t: number): [number, number] => [l(a[0], b[0], t), l(a[1], b[1], t)];

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  return {
    torso: l(a.torso, b.torso, t),
    head: l(a.head, b.head, t),
    armN: l2(a.armN, b.armN, t),
    armF: l2(a.armF, b.armF, t),
    legN: l2(a.legN, b.legN, t),
    legF: l2(a.legF, b.legF, t),
  };
}

/** Add an offset to one joint, e.g. "armN.1" (near forearm) or "torso". */
export function offsetJoint(p: Pose, joint: string, deltaDeg: number): Pose {
  const out: Pose = { ...p, armN: [...p.armN], armF: [...p.armF], legN: [...p.legN], legF: [...p.legF] };
  const [limb, idx] = joint.split('.');
  if (limb === 'torso' || limb === 'head') {
    out[limb] += deltaDeg;
  } else if (limb === 'armN' || limb === 'armF' || limb === 'legN' || limb === 'legF') {
    const i = idx === undefined ? -1 : Number(idx);
    if (i === -1) {
      out[limb][0] += deltaDeg;
      out[limb][1] += deltaDeg;
    } else out[limb][i] += deltaDeg;
  } else {
    throw new Error(`Unknown joint "${joint}"`);
  }
  return out;
}
