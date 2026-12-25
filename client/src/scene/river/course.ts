import { Vector3 } from 'three/webgpu';
import { exp, mix, normalize, uniform, vec3 } from 'three/tsl';
import { type Float, time, type Vec3 } from '../shared';

/** The height of the river. The raft's deck is at the table's height, well above it. */
export const RIVER = 0.3;

/** How far the raft has floated, at a steady pace. */
export const travel = time.mul(0.62);

/** Half the river's width, about. */
const HALF = 12.3;
/** How far the shore swings in and out as it passes: how fast, how unlike the other shore, and how far. */
const WAVES = [[0.083, 1.3, 1.1], [0.21, 2.1, 0.55], [0.67, 0.8, 0.16]] as const;
/** How far reeds and rocks may stand out into the water. */
export const SHALLOWS = 0.9;
/** Half the width that is always clear, between the reeds and the rocks. The animals of every layout float within it. */
export const CLEAR = HALF - WAVES.reduce((sum, [, , size]) => sum + size, 0) - SHALLOWS;
/** Added to half the width, for the lobby. */
export const wider = uniform(0);

/** The sun is low over the end of the river. */
export const SUN = new Vector3(-0.27, 0.075, -1).normalize();

/** How far the river has curved away at a depth. It bends towards the sun. */
export const curve = (z: Float): Float => z.add(16).min(0).pow2().mul(-0.0034);
/** The same, outside shaders. */
export const curveAt = (z: number): number => Math.min(z + 16, 0) ** 2 * -0.0034;

/** How far the shore is from the river's middle. `side` is -1 or 1, and `along` a place on the land, whatever has passed. */
export function shore(side: Float, along: Float): Float {
  return WAVES.reduce<Float>((sum, [rate, turn, size]) => sum.add(along.mul(rate).add(side.mul(turn)).sin().mul(size)), wider.add(HALF));
}

const [GOLD, DUSK] = [vec3(0.78, 0.28, 0.075), vec3(0.125, 0.13, 0.19)];

/** The air near the horizon: gold round the sun, dusky away from it. Everything far away fades into it. */
export function haze(direction: Vec3): Vec3 {
  const away = normalize(vec3(direction.x, 0, direction.z)).dot(vec3(new Vector3(SUN.x, 0, SUN.z).normalize())).oneMinus();
  return mix(DUSK, GOLD, exp(away.mul(-14)).mul(0.85).add(exp(away.mul(-2)).mul(0.15)));
}

/** How much of the haze lies between the viewer and something. */
export const thickness = (distance: Float): Float => exp(distance.sub(14).max(0).mul(-0.0078)).oneMinus().mul(0.9);
