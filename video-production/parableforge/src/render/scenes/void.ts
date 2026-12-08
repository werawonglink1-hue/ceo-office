import { rgba } from '../../math.ts';
import { pal } from '../../preset.ts';
import { num, type Scene } from './types.ts';

export const voidScene: Scene = {
  id: 'void',
  ground: () => 1380,
  spots: { center: { x: 540, facing: 1 } },
  defaultCam: { x: 540, y: 960, zoom: 1 },
  drawSky(ctx, f) {
    const top = pal(f.preset, 'void', 'top', '#050507');
    const glow = pal(f.preset, 'void', 'glow', '#3A2A1E');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, f.W, f.H);
    const k = num(f.params, 'glow', 0.6);
    const g = ctx.createRadialGradient(f.W / 2, f.H * 0.45, 0, f.W / 2, f.H * 0.45, f.H * 0.6);
    g.addColorStop(0, rgba(glow, k));
    g.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, f.W, f.H);
  },
  drawBack() {},
};
