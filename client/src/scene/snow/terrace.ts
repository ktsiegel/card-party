import { MathUtils, Vector2, Vector3 } from 'three/webgpu';
import { float, normalize, uniform, vec3 } from 'three/tsl';
import { LAMPS, pastBodies } from '../animal-light';
import { flash, type Float, type Vec3 } from '../shared';

/** Where the terrace ends at the back, and the mountain falls away behind it. */
export const EDGE = -12.5;
/** Where the fire burns. */
export const FIRE = new Vector3(10.2, 0, -6.4);
/** Where the snowman stands, seen from above. It moves with the size of the picture. */
export const SNOWMAN = uniform(new Vector2(0, 1000));
/** What is lit by nothing but the evening sky. */
export const DUSK = vec3(0.07, 0.108, 0.25);

/** Where the lodge stands, by the middle of its front, and which way it is turned. */
export const LODGE = { x: -14.2, z: -10.4, turn: 0.5, wide: 7.6 };

/** How far the snow is cleared away at a point: all of it before the lodge and on the path from its door, 1, or none, 0. */
function cleared(x: number, z: number): number {
  const [dx, dz] = [x - LODGE.x, z - LODGE.z];
  const [across, out] = [dx * Math.cos(LODGE.turn) - dz * Math.sin(LODGE.turn), dx * Math.sin(LODGE.turn) + dz * Math.cos(LODGE.turn)];
  const waver = Math.sin(across * 1.7) * 0.25 + Math.sin(out * 1.3 + 1) * 0.2;
  const yard = MathUtils.smoothstep(LODGE.wide / 2 + 1.7 - Math.abs(across) + waver, 0, 1.3) * MathUtils.smoothstep(5.2 - out + waver, 0, 1.6);
  const path = MathUtils.smoothstep(2 - Math.abs(across) + waver, 0, 1) * MathUtils.smoothstep(out, -7, -5);
  return Math.max(yard, path);
}

/** Where the strings of lights hang. */
export const POSTS = [new Vector3(-9.6, 0, -8.6), new Vector3(-2.9, 0, -10.4), new Vector3(4.2, 0, -10.2), new Vector3(13.7, 0, -8.9)] as const;
/** Snow heaped up round the feet of the posts, skis and snowboards: where, how wide both ways, and how high. */
const HEAPS: readonly [number, number, number, number, number][] = [
  ...POSTS.map(({ x, z }): [number, number, number, number, number] => [x, z, 0.5, 0.45, 0.24]),
  // A little before them, so that it covers their feet.
  [7.8, -8.6, 1.1, 0.42, 0.3], [5.7, -8.4, 0.75, 0.42, 0.3], [-7.35, -8.1, 0.65, 0.42, 0.28], [-6.5, -8.48, 0.42, 0.38, 0.28], [8.62, -1.68, 0.45, 0.4, 0.3], [8.2, 0.02, 0.45, 0.4, 0.3],
];

/** The snow's rise and fall, flat where people walk. */
export function snowAt(x: number, z: number): number {
  const out = Math.max(0, Math.hypot(x * 0.82, (z + 0.5) * 1.05) - 8.2);
  const rolling = Math.sin(x * 0.33 + 1) * Math.cos(z * 0.41 - 0.6) * 0.5 + Math.sin(x * 0.81 + z * 0.55) * 0.22 + 0.55;
  const drifts = Math.min(1, out / 5) * rolling;
  // A bank along the edge, thrown up by the plough.
  const bank = Math.exp(-(((z - EDGE - 1.5) / 1.5) ** 2)) * (0.75 + 0.3 * Math.sin(x * 0.7) + 0.15 * Math.sin(x * 1.9 + 2));
  const beyond = Math.max(0, EDGE - z);
  let heaped = 0;
  for (const [atX, atZ, wide, deep, high] of HEAPS) heaped += high * Math.exp(-(((x - atX) / wide) ** 2) - ((z - atZ) / deep) ** 2);
  return heaped + (drifts * 0.8 + bank) * (1 - cleared(x, z)) - beyond ** 1.6 * 0.6 * (1 - cleared(x, z));
}

/** The warm light of the fire and the lodge, and that of the fireworks, on something at a point. */
export function warmth(point: Vec3, normal: Vec3, shaded = true): Vec3 {
  let light: Vec3 = vec3(0);
  for (const { position, color } of LAMPS) {
    const way = position.sub(point);
    const reach = float(1).div(way.dot(way).mul(0.05).add(1)).pow(1.35);
    const past: Float = shaded ? pastBodies(point, position) : float(1);
    light = light.add(color.mul(reach).mul(past).mul(normal.dot(normalize(way)).mul(0.6).add(0.4).max(0)));
  }
  const burst = normalize(flash.position.sub(point));
  return light.add(flash.color.rgb.mul(normal.dot(burst).mul(0.6).add(0.4).max(0)).mul(0.22));
}
