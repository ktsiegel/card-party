import {
  Color,
  DataTexture,
  DataUtils,
  HalfFloatType,
  type Light,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Node,
  RepeatWrapping,
  RGBAFormat,
  Vector3,
  Vector4,
} from 'three/webgpu';
import { float, smoothstep, texture, uniform, uniformArray, vec3 } from 'three/tsl';

/** A fixed color for use in shaders. */
export function tint(color: string, strength = 1): Vec3 {
  const { r, g, b } = new Color(color).multiplyScalar(strength);
  return vec3(r, g, b);
}

/** The table stands on a deck at height 0, and the lake lies a little below it. */
export const WATER_LEVEL = -0.6;

/** The edges of the dock's walking surface, which lies at height 0. */
export const DECK = { left: -8.4375, right: 8.4375, back: -6.3, front: 11 };

/** Objects on this layer are left out of the water's reflection, which is a second render. */
export const UNREFLECTED = 1;
/** The table's polish reflects only what is on this layer. The hanging lanterns would glare in it. */
export const ON_TABLE = 2;

export const time = uniform(0);

/** Light from the fireworks in the air, already multiplied by its brightness. */
export const flash = { position: uniform(new Vector3(0, 11, -34)), color: uniform(new Color(0, 0, 0)) };

/** The pale blue that distance fades into. Sky, ridges, mist and water all meet in it. */
export const HAZE = tint('#2a4b7c', 0.5);

export interface Lantern {
  position: Vector3;
  radius: number;
  brightness: number;
}

export const LANTERNS: readonly Lantern[] = [
  { position: new Vector3(-6.02, 3.24, -5.33), radius: 0.661, brightness: 1 },
  { position: new Vector3(6.05, 2.68, -5.06), radius: 0.47, brightness: 0.72 },
];

/**
 * The lights that the animals work out for themselves, in `makeMaterial` in avatars.ts. A setting without
 * lanterns can move, tint or dim them. Lights that these stand in for are marked with `standIn`.
 */
export const LAMPS = LANTERNS.map(({ position, brightness }) => ({
  position: uniform(position),
  color: uniform(new Color(1, 0.6, 0.28).multiplyScalar(brightness)),
}));

/** Keeps a renderer's light off the animals, whose own material already has it. */
export function standIn<L extends Light>(light: L): L {
  light.userData.standIn = true;
  return light;
}

/** Where each lantern's post stands, `side` units further out than the lantern. */
export const postOf = ({ position }: Lantern) => ({ x: position.x + Math.sign(position.x) * 1.15, z: position.z });

/**
 * The animals as simple upright shapes, to shade the lanterns' light cheaply: x, z, radius and height.
 * Real shadows from two point lights would draw the scene twelve more times.
 */
export const BODIES = Array.from({ length: 5 }, () => new Vector4(0, 99, 0.1, 0));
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

/** Something upright that nothing may pass through, such as an animal. */
export interface Solid {
  x: number;
  z: number;
  radius: number;
  bottom: number;
  top: number;
}

/** Three.js's own node types are precise but long; these are the ones the scene's shaders pass about. */
export type Float = Node<'float'>;
export type Vec2 = Node<'vec2'>;
export type Vec3 = Node<'vec3'>;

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

const NOISE_SIZE = 256;

/** A repeating cloud pattern: height in red, its slopes in green and blue, a second pattern in alpha. */
function makeNoise(): DataTexture {
  const lattice = (x: number, y: number, seed: number): number => {
    const h = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const smooth = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const octaves = (x: number, y: number, seed: number): number => {
    let sum = 0;
    let weight = 0.5;
    for (let cells = 4; cells <= 64; cells *= 2) {
      const px = (x / NOISE_SIZE) * cells;
      const py = (y / NOISE_SIZE) * cells;
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      const at = (dx: number, dy: number) => lattice((ix + dx) % cells, (iy + dy) % cells, seed + cells);
      const fx = smooth(px - ix);
      const fy = smooth(py - iy);
      const top = at(0, 0) * (1 - fx) + at(1, 0) * fx;
      const bottom = at(0, 1) * (1 - fx) + at(1, 1) * fx;
      sum += weight * (top * (1 - fy) + bottom * fy);
      weight /= 2;
    }
    return sum;
  };

  const heights = new Float32Array(NOISE_SIZE * NOISE_SIZE);
  for (let i = 0; i < heights.length; i++) {
    heights[i] = octaves(i % NOISE_SIZE, Math.floor(i / NOISE_SIZE), 1);
  }
  const height = (x: number, y: number): number =>
    heights[((y + NOISE_SIZE) % NOISE_SIZE) * NOISE_SIZE + ((x + NOISE_SIZE) % NOISE_SIZE)] ?? 0;

  const data = new Uint16Array(heights.length * 4);
  for (let y = 0; y < NOISE_SIZE; y++) {
    for (let x = 0; x < NOISE_SIZE; x++) {
      const i = (y * NOISE_SIZE + x) * 4;
      data[i] = DataUtils.toHalfFloat(height(x, y));
      data[i + 1] = DataUtils.toHalfFloat((height(x + 1, y) - height(x - 1, y)) * 16);
      data[i + 2] = DataUtils.toHalfFloat((height(x, y + 1) - height(x, y - 1)) * 16);
      data[i + 3] = DataUtils.toHalfFloat(octaves(x, y, 90));
    }
  }
  const map = new DataTexture(data, NOISE_SIZE, NOISE_SIZE, RGBAFormat, HalfFloatType);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

const noiseMap = makeNoise();

export function noise(at: Vec2) {
  return texture(noiseMap, at);
}

/** Repeatable randomness, so the scene is the same on every load. */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
