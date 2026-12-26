import { Color, type Light, type Node, Vector3, Vector4 } from 'three/webgpu';
import { float, smoothstep, uniform, uniformArray } from 'three/tsl';
import type { Float, Vec2, Vec3 } from './shared';

/**
 * The two lights that the animals' own material works out for itself, dark until the setting places them.
 * Lights that these stand in for are marked with `standIn`.
 */
export const LAMPS = Array.from({ length: 2 }, () => ({ position: uniform(new Vector3()), color: uniform(new Color(0, 0, 0)) }));

/** Keeps a renderer's light off the animals, whose own material already has it. */
export function standIn<L extends Light>(light: L): L {
  light.userData.standIn = true;
  return light;
}

/**
 * The animals as simple upright shapes, to shade the lanterns' light cheaply: x, z, radius and height.
 * Real shadows from two point lights would draw the scene twelve more times.
 */
export const BODIES = Array.from({ length: 5 }, () => new Vector4(0, 99, 0.1, 0));
/** The same for those who only watch. They cast no shade in the lanterns' light, as that would cost as much again. */
export const ONLOOKERS = Array.from({ length: 5 }, () => new Vector4(0, 99, 0.1, 0));
const bodies = uniformArray(BODIES, 'vec4');

/** How much light gets past the animals from a lamp to a point: 1 in the open, 0 in full shadow. */
export function pastBodies(point: Vec3, lamp: Vec3): Float {
  const way = lamp.sub(point);
  const across = way.xz.length();
  let open: Float = float(1);
  BODIES.forEach((_, i) => {
    const body = bodies.element(i) as unknown as Node<'vec4'>;
    const offset = body.xy.sub(point.xz);
    const along = offset.dot(way.xz).div(across.mul(across).max(0.01)).clamp(0, 1);
    const miss = offset.sub(way.xz.mul(along)).length();
    // The further off the body, the softer its shadow.
    const soft = body.z.mul(0.3).add(along.mul(across).mul(0.09));
    const covered = smoothstep(body.z.add(soft), body.z.sub(soft), miss);
    const under = smoothstep(body.w.add(0.2), body.w.sub(0.25), point.y.add(way.y.mul(along)));
    open = open.mul(covered.mul(under).mul(smoothstep(0, 0.06, along)).oneMinus());
  });
  return open;
}

/** Darkness gathered round the animals' feet, 1 far from any. */
export function atFeet(point: Vec2): Float {
  let open: Float = float(1);
  BODIES.forEach((_, i) => {
    const body = bodies.element(i) as unknown as Node<'vec4'>;
    open = open.mul(smoothstep(body.z.mul(0.25), body.z.mul(1.55), point.sub(body.xy).length()).mul(0.72).add(0.28));
  });
  return open;
}
