import { type BufferGeometry, Color, Float32BufferAttribute, MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, float, mix, normalWorld, positionWorld, reflect, smoothstep, vec3 } from 'three/tsl';
import { flash, type Float, type Vec3 } from '../shared';

/** The gym's walls and its ceiling. The one at the back is nearly all window. */
export const ROOM = { side: 15.5, back: -13, front: 15, height: 12.6 };
/** The opening in the back wall. */
export const WINDOW = { low: 0.42, high: 11.5 };
/** Long lamps hang below the ceiling, this far apart and half as far from the middle. */
export const STRIPS = { apart: 6, half: 0.13, y: 12, from: -12, to: 9, out: 10 };

/** The evening outside, by how steeply one looks up: from the glow over the city to the first dark. */
export function evening(steep: Vec3['x']): Vec3 {
  const low = mix(vec3(1.15, 0.42, 0.17), vec3(0.72, 0.3, 0.4), smoothstep(-0.02, 0.1, steep));
  const high = mix(low, vec3(0.16, 0.2, 0.52), smoothstep(0.05, 0.3, steep));
  return mix(high, vec3(0.035, 0.06, 0.22), smoothstep(0.25, 0.8, steep));
}

/** What is seen of the room from a point in a direction, the more blurred the `rough`er: the lamps, the window and the dark rest. */
function around(at: Vec3, way: Vec3, rough: Float): Vec3 {
  const up = float(STRIPS.y).sub(at.y).max(0.05).div(way.y.max(0.02));
  const above = at.add(way.mul(up));
  const soft = rough.mul(2.2).add(0.03);
  const aside = above.x.div(STRIPS.apart).fract().sub(0.5).abs().mul(STRIPS.apart);
  const lamps = smoothstep(soft.add(STRIPS.half), soft.negate().mul(0.3).add(STRIPS.half), aside)
    .mul(float(STRIPS.half).div(soft.add(STRIPS.half)).mul(6.5))
    .mul(smoothstep(STRIPS.out + 1, STRIPS.out, above.x.abs())).mul(smoothstep(STRIPS.from - 1, STRIPS.from, above.z)).mul(smoothstep(STRIPS.to + 1, STRIPS.to, above.z))
    .mul(smoothstep(0.02, 0.12, way.y))
    // On round things that are matte they would look like scratches.
    .mul(smoothstep(0.75, 0.45, rough));
  const ahead = at.z.sub(ROOM.back).max(0.05).div(way.z.negate().max(0.02));
  const height = at.y.add(way.y.mul(ahead));
  const edge = rough.mul(3).add(0.05);
  const across = at.x.add(way.x.mul(ahead)).abs();
  const seen = smoothstep(edge.negate().add(WINDOW.low), edge.add(WINDOW.low), height).mul(smoothstep(edge.add(WINDOW.high), edge.negate().add(WINDOW.high), height)).mul(smoothstep(rough.mul(5).add(ROOM.side), rough.mul(-5).add(ROOM.side - 1), across)).mul(smoothstep(0, 0.1, way.z.negate()));
  const outside = evening(way.y).mul(0.75).add(flash.color.rgb.mul(0.16));
  const inside = mix(vec3(0.035, 0.03, 0.03), vec3(0.11, 0.09, 0.075), way.y.mul(0.5).add(0.5));
  return mix(inside, outside, seen).add(vec3(1, 0.86, 0.7).mul(lamps));
}

/** Light that comes from everywhere: warm from the lamps, blue from the window, and a little back up from the floor. */
export function bathed(at: Vec3, normal: Vec3): Vec3 {
  const up = normal.y.mul(0.5).add(0.5);
  const toWindow = normal.z.negate().mul(0.5).add(0.5);
  const near = smoothstep(2, ROOM.back, at.z);
  // The lamps are above and a little in front, so that what faces us isn't in its own shade.
  const front = normal.z.mul(0.5).add(0.5);
  return vec3(1, 0.8, 0.6).mul(up.mul(up).mul(0.62).add(front.mul(0.2)))
    .add(vec3(0.2, 0.27, 0.62).mul(toWindow.mul(near).mul(0.75)))
    .add(vec3(0.075, 0.055, 0.05))
    .add(flash.color.rgb.mul(toWindow.mul(near.mul(0.7).add(0.3)).mul(0.1)));
}

/** A surface in the gym's light. `metal` ones have no color but in what they reflect. */
export function lit(color: Vec3, rough: Float, metal: Float, normal: Vec3 = normalWorld): Vec3 {
  const toUs = cameraPosition.sub(positionWorld).normalize();
  const mirrored = around(positionWorld, reflect(toUs.negate(), normal), rough);
  const grazing = normal.dot(toUs).clamp(0, 1).oneMinus().pow(5);
  const shine = mix(vec3(0.04).mul(rough.oneMinus().mul(1.6).min(1)), color, metal).add(grazing.mul(rough.oneMinus().mul(0.45)));
  // No single pixel at an edge may glare.
  return color.mul(bathed(positionWorld, normal)).mul(metal.mul(0.85).oneMinus()).add(mirrored.mul(shine)).clamp(0, 2.5);
}

export interface Finish {
  color: string;
  /** From 0, as smooth as glass, to 1. */
  rough?: number;
  metal?: number;
  /** Light of its own. */
  glow?: number;
}

/** Gives a whole part one finish, for a mesh of many with the material below. */
export function finish(part: BufferGeometry, { color, rough = 0.6, metal = 0, glow = 0 }: Finish): BufferGeometry {
  const { count } = part.getAttribute('position');
  const fill = (...values: number[]) => new Float32BufferAttribute(Array.from({ length: count }, () => values).flat(), values.length);
  for (const name of Object.keys(part.attributes)) if (name !== 'position' && name !== 'normal') part.deleteAttribute(name);
  part.setAttribute('aColor', fill(...new Color(color).toArray()));
  part.setAttribute('aLook', fill(rough, metal, glow));
  return part.index ? part.toNonIndexed() : part;
}

/** For everything with a `finish`. */
export function makeGearMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  const color = attribute<'vec3'>('aColor', 'vec3');
  const look = attribute<'vec3'>('aLook', 'vec3');
  // Little light gets to the floor under things.
  const low = smoothstep(-0.3, 1.1, positionWorld.y).mul(0.55).add(0.45);
  material.colorNode = lit(color, look.x, look.y).mul(low).add(color.mul(look.z));
  return material;
}
