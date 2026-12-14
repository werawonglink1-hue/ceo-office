// Parametric 2D character rig: faceless figure with a round head, capsule limbs and a thick
// dark outline. Characters are drawn from code, so they look the same in every shot.

import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Character } from '../schema.ts';
import { deg, shade } from '../math.ts';
import type { Pose } from './poses.ts';

export interface Pt {
  x: number;
  y: number;
}

export const DIMS = {
  headR: 48,
  neck: 20,
  torso: 170,
  upperArm: 118,
  foreArm: 112,
  thigh: 148,
  shin: 142,
  armW: 28,
  legW: 30,
  torsoW: 60,
  handR: 17,
  footL: 52,
  footH: 22,
};

export interface Skeleton {
  facing: 1 | -1;
  s: number;
  headR: number;
  hip: Pt;
  shoulder: Pt;
  armRoot: Pt;
  head: Pt;
  headAngle: number; // degrees, torso + head
  torsoAngle: number;
  armN: [Pt, Pt, Pt];
  armF: [Pt, Pt, Pt];
  legN: [Pt, Pt, Pt];
  legF: [Pt, Pt, Pt];
  footN: { c: Pt; angle: number };
  footF: { c: Pt; angle: number };
  /** Chest width factor (breathing); 1 when absent. Bones never change length. */
  chest?: number;
}

const add = (p: Pt, d: Pt, k: number): Pt => ({ x: p.x + d.x * k, y: p.y + d.y * k });
/** Unit vector for an absolute limb angle (0 = down, +90 = toward facing). */
const limbDir = (a: number, f: number): Pt => ({ x: f * Math.sin(deg(a)), y: Math.cos(deg(a)) });
/** Unit vector for a lean angle (0 = up, +90 = toward facing). */
const upDir = (a: number, f: number): Pt => ({ x: f * Math.sin(deg(a)), y: -Math.cos(deg(a)) });

export function computeSkeleton(
  pose: Pose,
  hip: Pt,
  facing: 1 | -1,
  scale: number,
  ch: Pick<Character, 'headScale' | 'heightScale'>,
  breath = 0,
): Skeleton {
  const s = scale * ch.heightScale;
  const f = facing;
  const tDir = upDir(pose.torso, f);
  const torsoLen = DIMS.torso * s * (1 + breath);
  const shoulder = add(hip, tDir, torsoLen);
  const armRoot = add(hip, tDir, torsoLen - 10 * s);
  const headR = DIMS.headR * s * ch.headScale;
  const hDir = upDir(pose.torso + pose.head, f);
  const head = add(shoulder, hDir, DIMS.neck * s + headR);
  const arm = (a: [number, number]): [Pt, Pt, Pt] => {
    const e = add(armRoot, limbDir(a[0], f), DIMS.upperArm * s);
    const w = add(e, limbDir(a[1], f), DIMS.foreArm * s);
    return [armRoot, e, w];
  };
  const leg = (a: [number, number]): [Pt, Pt, Pt] => {
    const k = add(hip, limbDir(a[0], f), DIMS.thigh * s);
    const an = add(k, limbDir(a[1], f), DIMS.shin * s);
    return [hip, k, an];
  };
  const legN = leg(pose.legN);
  const legF = leg(pose.legF);
  const foot = (l: [Pt, Pt, Pt], shinAngle: number) => {
    const angle = shinAngle + 90;
    const along = limbDir(angle, f);
    const c = add(add(l[2], along, DIMS.footL * 0.32 * s), limbDir(shinAngle, f), DIMS.footH * 0.25 * s);
    return { c, angle };
  };
  return {
    facing: f,
    s,
    headR,
    hip,
    shoulder,
    armRoot,
    head,
    headAngle: pose.torso + pose.head,
    torsoAngle: pose.torso,
    armN: arm(pose.armN),
    armF: arm(pose.armF),
    legN,
    legF,
    footN: foot(legN, pose.legN[1]),
    footF: foot(legF, pose.legF[1]),
  };
}

/** Points that can touch the ground, relative to the hip. Used to stand a pose on the floor or a slope. */
export function contactPoints(sk: Skeleton): Pt[] {
  const s = sk.s;
  const rel = (p: Pt, dy: number): Pt => ({ x: p.x - sk.hip.x, y: p.y - sk.hip.y + dy });
  return [
    rel(sk.footN.c, DIMS.footH * 0.5 * s),
    rel(sk.footF.c, DIMS.footH * 0.5 * s),
    rel(sk.legN[1], DIMS.legW * 0.5 * s),
    rel(sk.legF[1], DIMS.legW * 0.5 * s),
    rel(sk.armN[2], DIMS.handR * s),
    rel(sk.armF[2], DIMS.handR * s),
  ];
}

/** Hip y that puts the lowest contact point on the ground (ground(x) gives the ground y at x). */
export function groundedHipY(sk: Skeleton, hipX: number, ground: (x: number) => number): number {
  let best = Infinity;
  for (const c of contactPoints(sk)) best = Math.min(best, ground(hipX + c.x) - c.y);
  return best;
}

export interface DrawOpts {
  outlineColor?: string;
  hold?: string;
  face?: string;
  tint?: number;
}

function strokePath(ctx: SKRSContext2D, pts: Pt[], width: number, color: string, outline: number, outlineColor: string) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  if (outline > 0) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = width + outline * 2;
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function circle(ctx: SKRSContext2D, c: Pt, r: number, fill: string, outline: number, outlineColor: string) {
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline > 0) {
    ctx.lineWidth = outline;
    ctx.strokeStyle = outlineColor;
    ctx.stroke();
  }
}

const mid = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Draw in the head's local frame: +x is forward (face side), +y is down. */
function withHead(ctx: SKRSContext2D, sk: Skeleton, fn: () => void) {
  ctx.save();
  ctx.translate(sk.head.x, sk.head.y);
  ctx.scale(sk.facing, 1);
  ctx.rotate(deg(sk.headAngle));
  fn();
  ctx.restore();
}

function drawFoot(ctx: SKRSContext2D, sk: Skeleton, foot: { c: Pt; angle: number }, color: string, o: number, oc: string) {
  ctx.save();
  ctx.translate(foot.c.x, foot.c.y);
  ctx.scale(sk.facing, 1);
  ctx.rotate(deg(foot.angle - 90));
  ctx.beginPath();
  ctx.ellipse(0, 0, (DIMS.footL / 2) * sk.s, (DIMS.footH / 2) * sk.s, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = o;
  ctx.strokeStyle = oc;
  ctx.stroke();
  ctx.restore();
}

function drawHeld(ctx: SKRSContext2D, sk: Skeleton, item: string, o: number, oc: string) {
  if (!item || item === 'none' || item === 'rice_bag') return;
  const [, e, w] = sk.armN;
  const ang = Math.atan2(w.y - e.y, w.x - e.x);
  const s = sk.s;
  if (item === 'dish') {
    // A plate stays level whatever the arm does, with a few pieces of cut fruit on it.
    const cx = w.x + sk.facing * 18 * s;
    const cy = w.y - 14 * s;
    ctx.save();
    ctx.lineWidth = o;
    ctx.strokeStyle = oc;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(cx + (i - 1) * 22 * s, cy - 10 * s, 13 * s, 9 * s, 0, Math.PI, Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = i === 1 ? '#F2B45A' : '#E89A3C';
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(cx, cy, 50 * s, 11 * s, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#E7E9EC';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(w.x, w.y);
  ctx.rotate(ang);
  ctx.lineWidth = o;
  ctx.strokeStyle = oc;
  ctx.lineJoin = 'round';
  const fillStroke = (fill: string) => {
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  };
  if (item === 'teapot') {
    // Body hangs below the hand; the spout points along the forearm so tilting the arm pours.
    ctx.beginPath();
    ctx.ellipse(10 * s, 30 * s, 34 * s, 26 * s, 0, 0, Math.PI * 2);
    fillStroke('#C9D6CF');
    ctx.beginPath();
    ctx.moveTo(36 * s, 22 * s);
    ctx.lineTo(70 * s, 6 * s);
    ctx.lineTo(74 * s, 14 * s);
    ctx.lineTo(40 * s, 38 * s);
    ctx.closePath();
    fillStroke('#C9D6CF');
    ctx.beginPath();
    ctx.ellipse(10 * s, 4 * s, 12 * s, 6 * s, 0, 0, Math.PI * 2);
    fillStroke('#A9B8B0');
  } else if (item === 'cup') {
    ctx.beginPath();
    ctx.rect(-4 * s, 4 * s, 30 * s, 30 * s);
    fillStroke('#EDE6D6');
  } else if (item === 'envelope') {
    ctx.beginPath();
    ctx.rect(-6 * s, -18 * s, 70 * s, 44 * s);
    fillStroke('#F0EAD8');
    ctx.beginPath();
    ctx.moveTo(-6 * s, -18 * s);
    ctx.lineTo(29 * s, 6 * s);
    ctx.lineTo(64 * s, -18 * s);
    ctx.lineWidth = o * 0.6;
    ctx.stroke();
  } else if (item === 'banknotes') {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.rect((i * 6 - 4) * s, (-16 - i * 4) * s, 62 * s, 30 * s);
      fillStroke(i % 2 ? '#7FB08A' : '#8FC09A');
    }
  } else if (item === 'phone') {
    ctx.beginPath();
    ctx.rect(-2 * s, -20 * s, 22 * s, 40 * s);
    fillStroke('#20242B');
  }
  ctx.restore();
}

function drawRiceBag(ctx: SKRSContext2D, sk: Skeleton, o: number, oc: string) {
  const c = mid(sk.hip, sk.shoulder, 0.42);
  const s = sk.s;
  ctx.save();
  ctx.translate(c.x + sk.facing * 52 * s, c.y);
  ctx.rotate(deg(sk.facing * sk.torsoAngle * 0.5));
  ctx.beginPath();
  ctx.moveTo(-44 * s, 60 * s);
  ctx.quadraticCurveTo(-54 * s, -20 * s, -26 * s, -58 * s);
  ctx.lineTo(26 * s, -58 * s);
  ctx.quadraticCurveTo(54 * s, -20 * s, 44 * s, 60 * s);
  ctx.closePath();
  ctx.fillStyle = '#D8CDB4';
  ctx.fill();
  ctx.lineWidth = o;
  ctx.strokeStyle = oc;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-30 * s, -10 * s);
  ctx.lineTo(30 * s, -10 * s);
  ctx.lineWidth = o * 0.6;
  ctx.stroke();
  ctx.restore();
}

export function drawCharacter(ctx: SKRSContext2D, ch: Character, sk: Skeleton, opts: DrawOpts = {}) {
  const oc = opts.outlineColor ?? '#141414';
  const o = ch.outlinePx * sk.s;
  const tint = opts.tint ?? 0;
  const tone = (c: string) => (tint === 0 ? c : shade(c, tint));
  const body = tone(ch.colors.body);
  const bodyFar = shade(body, -0.14);
  const shirt = tone(ch.colors.shirt ?? ch.colors.accent);
  const shirtFar = shade(shirt, -0.14);
  const pants = tone(ch.colors.pants ?? '#3E4A5C');
  const pantsFar = shade(pants, -0.14);
  const shoes = tone(ch.colors.shoes ?? '#EDEDED');
  const hair = tone(ch.colors.hair ?? '#3B2A22');
  const s = sk.s;
  const armW = DIMS.armW * s;
  const legW = DIMS.legW * s;
  const has = (p: string) => (ch.props as string[]).includes(p);

  const drawLeg = (leg: [Pt, Pt, Pt], foot: { c: Pt; angle: number }, near: boolean) => {
    const skin = near ? body : bodyFar;
    const cloth = near ? pants : pantsFar;
    drawFoot(ctx, sk, foot, near ? shoes : shade(shoes, -0.14), o, oc);
    strokePath(ctx, leg, legW, skin, o, oc);
    if (ch.pantsLength === 'long') strokePath(ctx, leg, legW + 6 * s, cloth, o, oc);
    else if (ch.pantsLength === 'shorts') strokePath(ctx, [leg[0], mid(leg[0], leg[1], 0.72)], legW + 6 * s, cloth, o, oc);
  };
  const drawArm = (arm: [Pt, Pt, Pt], near: boolean) => {
    const skin = near ? body : bodyFar;
    const cloth = near ? shirt : shirtFar;
    strokePath(ctx, arm, armW, skin, o, oc);
    if (ch.sleeves === 'long') strokePath(ctx, [arm[0], arm[1], mid(arm[1], arm[2], 0.85)], armW + 6 * s, cloth, o, oc);
    else if (ch.sleeves === 'short') strokePath(ctx, [arm[0], mid(arm[0], arm[1], 0.5)], armW + 8 * s, cloth, o, oc);
    if (near) drawHeld(ctx, sk, opts.hold ?? 'none', o, oc);
    circle(ctx, arm[2], DIMS.handR * s, skin, o, oc);
    if (near && has('bandage')) {
      ctx.save();
      ctx.translate(arm[2].x, arm[2].y);
      ctx.rotate(Math.atan2(arm[2].y - arm[1].y, arm[2].x - arm[1].x) + Math.PI / 2);
      ctx.beginPath();
      ctx.rect(-DIMS.handR * s, -5 * s, DIMS.handR * 2 * s, 10 * s);
      ctx.fillStyle = '#E9D3B0';
      ctx.fill();
      ctx.lineWidth = o * 0.6;
      ctx.strokeStyle = oc;
      ctx.stroke();
      ctx.restore();
    }
  };

  // Back to front: far leg, far arm, torso, near leg, head, near arm.
  drawLeg(sk.legF, sk.footF, false);
  drawArm(sk.armF, false);
  if (has('ponytail') || has('bun')) {
    withHead(ctx, sk, () => {
      const r = sk.headR;
      ctx.lineWidth = o;
      ctx.strokeStyle = oc;
      ctx.fillStyle = hair;
      if (has('ponytail')) {
        ctx.beginPath();
        ctx.ellipse(-r * 1.05, r * 0.35, r * 0.32, r * 0.75, deg(-12), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (has('bun')) {
        ctx.beginPath();
        ctx.arc(-r * 0.78, -r * 0.62, r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    });
  }
  // Torso and neck
  strokePath(ctx, [sk.shoulder, { x: sk.head.x - (sk.head.x - sk.shoulder.x) * 0.3, y: sk.head.y - (sk.head.y - sk.shoulder.y) * 0.3 }], 16 * s, body, o, oc);
  strokePath(ctx, [mid(sk.hip, sk.shoulder, 0.08), mid(sk.hip, sk.shoulder, 0.9)], DIMS.torsoW * s * (sk.chest ?? 1), shirt, o, oc);
  if (opts.hold === 'rice_bag') drawRiceBag(ctx, sk, o, oc);
  if (has('apron')) {
    const a = mid(sk.hip, sk.shoulder, 0.75);
    const b = mid(sk.hip, sk.shoulder, -0.25);
    const nx = sk.facing * Math.cos(deg(sk.torsoAngle));
    const ny = sk.facing * Math.sin(deg(sk.torsoAngle));
    ctx.beginPath();
    ctx.moveTo(a.x + nx * 8 * s, a.y + ny * 8 * s);
    ctx.lineTo(a.x + nx * 34 * s, a.y + ny * 34 * s);
    ctx.lineTo(b.x + nx * 44 * s, b.y + ny * 44 * s);
    ctx.lineTo(b.x + nx * 2 * s, b.y + ny * 2 * s);
    ctx.closePath();
    ctx.fillStyle = tone('#D8D0BE');
    ctx.fill();
    ctx.lineWidth = o * 0.8;
    ctx.strokeStyle = oc;
    ctx.stroke();
  }
  drawLeg(sk.legN, sk.footN, true);

  // Head
  circle(ctx, sk.head, sk.headR, body, o, oc);
  withHead(ctx, sk, () => {
    const r = sk.headR;
    ctx.lineWidth = o;
    ctx.strokeStyle = oc;
    if (has('ponytail') || has('bun') || has('short_hair')) {
      // Hair cap over the top and back of the head.
      ctx.beginPath();
      ctx.arc(0, 0, r, deg(110), deg(330));
      ctx.quadraticCurveTo(r * 0.2, -r * 0.55, -r * 0.25, -r * 0.25);
      ctx.quadraticCurveTo(-r * 0.55, r * 0.2, -r * 0.34, r * 0.94);
      ctx.closePath();
      ctx.fillStyle = hair;
      ctx.fill();
      ctx.stroke();
      if (has('ponytail')) {
        ctx.beginPath();
        ctx.arc(-r * 0.92, -r * 0.18, r * 0.15, 0, Math.PI * 2);
        ctx.fillStyle = ch.colors.accent;
        ctx.fill();
        ctx.stroke();
      }
    }
    if (has('cap')) {
      ctx.beginPath();
      ctx.moveTo(-r * 1.02, -r * 0.08);
      ctx.bezierCurveTo(-r * 1.1, -r * 1.25, r * 0.85, -r * 1.3, r * 0.98, -r * 0.42);
      ctx.lineTo(r * 1.42, -r * 0.3);
      ctx.quadraticCurveTo(r * 1.45, -r * 0.12, r * 1.05, -r * 0.16);
      ctx.quadraticCurveTo(0, -r * 0.42, -r * 1.02, -r * 0.08);
      ctx.closePath();
      ctx.fillStyle = tone('#7C6B55');
      ctx.fill();
      ctx.stroke();
    }
    if (has('beard')) {
      ctx.beginPath();
      ctx.moveTo(r * 0.98, r * 0.05);
      ctx.quadraticCurveTo(r * 1.08, r * 0.95, r * 0.15, r * 1.12);
      ctx.quadraticCurveTo(-r * 0.25, r * 1.0, -r * 0.1, r * 0.55);
      ctx.quadraticCurveTo(r * 0.35, r * 0.58, r * 0.98, r * 0.05);
      ctx.closePath();
      ctx.fillStyle = '#F5F5F2';
      ctx.fill();
      ctx.stroke();
    }
    if (has('brows') || ch.faceDetail === 'brows' || ch.faceDetail === 'brows_beard') {
      ctx.beginPath();
      ctx.moveTo(r * 0.32, -r * 0.3);
      ctx.lineTo(r * 0.82, -r * 0.22);
      ctx.lineWidth = 7 * s;
      ctx.lineCap = 'round';
      ctx.strokeStyle = has('beard') ? '#D9D9D6' : oc;
      ctx.stroke();
      if (has('beard')) {
        ctx.lineWidth = 2 * s;
        ctx.strokeStyle = oc;
        ctx.stroke();
      }
    }
    const face = opts.face ?? (ch.faceDetail === 'closed_eyes' ? 'closed' : 'none');
    if (face !== 'none') {
      ctx.lineWidth = 4.5 * s;
      ctx.lineCap = 'round';
      ctx.strokeStyle = oc;
      ctx.beginPath();
      const ex = r * 0.6;
      const ey = -r * 0.02;
      if (face === 'closed_smile') ctx.arc(ex, ey + r * 0.08, r * 0.15, deg(200), deg(340));
      else if (face === 'closed_sad') ctx.arc(ex, ey - r * 0.1, r * 0.15, deg(20), deg(160));
      else {
        ctx.moveTo(ex - r * 0.14, ey);
        ctx.lineTo(ex + r * 0.14, ey + r * 0.02);
      }
      ctx.stroke();
    }
  });

  drawArm(sk.armN, true);
}
