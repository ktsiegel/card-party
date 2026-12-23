import { Vector3 } from 'three/webgpu';
import { exp, float, mix, normalize, uniform, vec3 } from 'three/tsl';
import type { Float, Vec3 } from '../shared';

/** The height of the river. The raft's deck is at the table's height, well above it. */
export const RIVER = 0.3;

/** How far the raft has floated, and the seconds it took. Both stand still with reduced motion. */
export const travel = uniform(0);
export const clock = uniform(0);
/** Distance floated in a second. */
export const PACE = 0.62;

/** What stands on the banks comes round again after this distance, far out of sight. */
const LOOP = 132;
const NEAREST = 7;
/** Half the river's width, about. */
const HALF = 10.6;

/** The sun is low over the end of the river. */
export const SUN = new Vector3(-0.27, 0.075, -1).normalize();

/** How far the river has curved away at a depth. It bends towards the sun. */
export const curve = (z: Float): Float => z.add(16).min(0).pow(2).mul(-0.0034);

/** How far the shore is from the river's middle. `side` is -1 or 1, and `along` a place on the land, whatever has passed. */
export function shore(side: Float, along: Float): Float {
  const wave = (rate: number, turn: number, size: number): Float => along.mul(rate).add(side.mul(turn)).sin().mul(size);
  return wave(0.083, 1.3, 1.1).add(wave(0.21, 2.1, 0.55)).add(wave(0.67, 0.8, 0.16)).add(HALF);
}

/** The height of the land above the river, by distance from the shore. It goes on under water. */
export const land = (inland: Float): Float => inland.max(0).mul(0.42).add(inland.min(0).mul(0.5)).sub(inland.max(0).pow(2).mul(0.012));

/** Where something on a bank is now, from its side, its distance inland and its place along the river. The last number is its size, 0 as it appears far away. */
export function onBank(side: Float, inland: Float, along: Float): { at: Vec3; grown: Float } {
  const far = along.add(travel).div(LOOP).fract();
  const z = far.mul(LOOP).sub(LOOP - NEAREST);
  const x = curve(z).add(side.mul(shore(side, z.sub(travel)).add(inland)));
  return { at: vec3(x, land(inland.min(14)).add(RIVER), z), grown: far.mul(14).min(1) };
}

const [GOLD, DUSK] = [vec3(0.82, 0.29, 0.075), vec3(0.105, 0.145, 0.175)];

/** The air near the horizon: gold round the sun, dusky away from it. Everything far away fades into it. */
export function haze(direction: Vec3): Vec3 {
  const away = normalize(vec3(direction.x, 0, direction.z)).dot(vec3(new Vector3(SUN.x, 0, SUN.z).normalize())).oneMinus();
  return mix(DUSK, GOLD, exp(away.mul(-14)).mul(0.85).add(exp(away.mul(-2)).mul(0.15)));
}

/** How much of the haze lies between the viewer and something. */
export const thickness = (distance: Float): Float => exp(distance.sub(14).max(0).mul(-0.0078)).oneMinus().mul(float(0.9));
