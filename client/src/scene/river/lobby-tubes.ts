import { mix, smoothstep, vec2 } from 'three/tsl';
import type { Avatar } from '../../messages';
import { type Float, tint, type Vec3 } from '../shared';
import { type Pattern, PATTERNS } from './tubes';

const dots = (around: Float, over: Float, many: number, size: number): Float => {
  const cell = vec2(around.mul(many), over.mul(6).add(around.mul(many).floor().mod(2).mul(0.5)));
  return smoothstep(size + 0.03, size - 0.03, cell.fract().sub(0.5).length());
};

const [swirl, orange, doughnut, daisies, lifebuoy] = PATTERNS;

/** In the lobby each animal has a tube of its own, the same as in its picture there, animals-in-tubes.webp. */
export const LOBBY_TUBES: Record<Avatar, Pattern> = {
  penguin: swirl,
  bear: orange,
  bunny: doughnut,
  reindeer: lifebuoy,
  fox: daisies,
  // Zigzag waves, blue and white.
  dog: (around, over) => {
    const zigzag = around.mul(16).fract().sub(0.5).abs().mul(0.17);
    const wave = over.add(zigzag).mul(7).fract().sub(0.5).abs().mul(2);
    return mix(tint('#f6fbff'), tint('#1f6fd0'), smoothstep(0.44, 0.52, wave));
  },
  // Purple, with yellow dots.
  tRex: (around, over) => mix(tint('#6a2fb0'), tint('#ffd83a'), dots(around, over, 26, 0.27)),
  // A slice of watermelon.
  hippo: (around, over) => {
    const cell = vec2(around.mul(26), over.mul(9).add(around.mul(26).floor().mod(2).mul(0.5)));
    const at = cell.fract().sub(0.5);
    const seeds = smoothstep(0.24, 0.17, vec2(at.x.mul(1.7), at.y).length()).mul(smoothstep(0.17, 0.19, over)).mul(smoothstep(0.5, 0.46, over));
    const flesh = mix(tint('#ee2f45'), tint('#22120f'), seeds);
    const stripes = smoothstep(0.35, 0.5, around.mul(22).fract().sub(0.5).abs().mul(2));
    const rind = mix(tint('#14682c'), tint('#4fb04a'), stripes);
    return mix(rind, mix(tint('#eaf7cf'), flesh, smoothstep(0.13, 0.15, over)), smoothstep(0.085, 0.1, over));
  },
  // A rainbow.
  sheep: (around) => {
    const [first, ...rest] = ['#e8352e', '#ff8a1c', '#ffd52e', '#3fb84a', '#2a7de0', '#8a44c8'].map(tint) as [Vec3, ...Vec3[]];
    const at = around.mul(12).mod(6);
    return rest.reduce((color, next, i) => mix(color, next, smoothstep(i + 0.97, i + 1.03, at)), first);
  },
  // Pink, with white dots.
  cow: (around, over) => mix(tint('#ff5f9e'), tint('#fff6fa'), dots(around, over, 20, 0.3)),
};

/** Those that nobody has who plays, for whoever watches. */
export const MORE_TUBES = (['dog', 'tRex', 'hippo', 'sheep', 'cow'] as const).map((animal) => LOBBY_TUBES[animal]);
