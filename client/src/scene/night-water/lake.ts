import { Vector3 } from 'three/webgpu';
import { float, smoothstep, vec3 } from 'three/tsl';
import { flash, type Float, tint, type Vec3 } from '../shared';

/** The dock lies at height 0, and the lake a little below it. */
export const WATER_LEVEL = -0.6;

/** The edges of the dock's walking surface. */
export const DECK = { left: -8.4375, right: 8.4375, back: -6.3, front: 11 };

/** The pale blue that distance fades into. Sky, ridges, mist and water all meet in it. */
export const HAZE = tint('#2a4b7c', 0.5);

export interface Lantern {
  position: Vector3;
  radius: number;
  brightness: number;
}

/** The two that hang on posts at the far corners of the dock. */
export const LANTERNS: readonly Lantern[] = [
  { position: new Vector3(-6.02, 3.24, -5.33), radius: 0.661, brightness: 1 },
  { position: new Vector3(6.05, 2.68, -5.06), radius: 0.47, brightness: 0.72 },
];

/** Where each lantern's post stands, `side` units further out than the lantern. */
export const postOf = ({ position }: Lantern) => ({ x: position.x + Math.sign(position.x) * 1.15, z: position.z });

/** How much lantern and firework light reaches a point in the air, used to light mist and water. */
export function lightInAir(point: Vec3): Vec3 {
  let light: Vec3 = vec3(0);
  for (const lantern of LANTERNS) {
    const offset = point.sub(vec3(lantern.position));
    const falloff = float(1).div(offset.dot(offset).mul(0.32).add(1));
    light = light.add(vec3(1, 0.59, 0.32).mul(falloff.mul(lantern.brightness)));
  }
  const offset = point.sub(flash.position);
  return light.add(flash.color.rgb.div(offset.dot(offset).mul(0.006).add(1)));
}

/**
 * The tone mapping deepens dark colors by taking most of their weakest part from all three. Where warm
 * light fades into the blue night that part is red, so the light would leave a dark purple ring. This
 * is what to add to a color so that no more is taken than from the night itself.
 */
export function nightLift(color: Vec3): Float {
  const weakest = color.r.min(color.g).min(color.b).max(0);
  const nightly = weakest.min(color.b.mul(0.12));
  const share = nightly.lessThan(0.08).select(nightly.sub(nightly.mul(nightly).mul(6.25)), float(0.04));
  const kept = weakest.sub(share);
  const lift = kept.lessThan(0.04).select(kept.max(0).sqrt().mul(0.4).sub(weakest), float(0.04).sub(share));
  return lift.mul(smoothstep(0.5, 0.12, color.r.max(color.g).max(color.b)));
}
