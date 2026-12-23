import {
  Color,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Node,
  RepeatWrapping,
  RGBAFormat,
  Vector3,
} from 'three/webgpu';
import { float, texture, uniform, vec3 } from 'three/tsl';

/** A fixed color for use in shaders. */
export function tint(color: string, strength = 1): Vec3 {
  const { r, g, b } = new Color(color).multiplyScalar(strength);
  return vec3(r, g, b);
}

/** The table stands on a deck at height 0, and the lake lies a little below it. */
export const WATER_LEVEL = -0.6;

/** Where the camera rests, looking out over the table. */
export const CAMERA = { y: 5.9, z: 9 };

/** Objects on this layer are left out of the water's reflection, which is a second render. */
export const UNREFLECTED = 1;
/** Added to objects standing on the table, so its polish reflects them as well. */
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
  { position: new Vector3(-5.1, 3.75, -2.9), radius: 0.56, brightness: 1 },
  { position: new Vector3(5.4, 3.1, -3.4), radius: 0.42, brightness: 0.72 },
];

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
    light = light.add(vec3(1, 0.52, 0.24).mul(falloff.mul(lantern.brightness)));
  }
  const offset = point.sub(flash.position);
  return light.add(flash.color.rgb.div(offset.dot(offset).mul(0.006).add(1)));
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
