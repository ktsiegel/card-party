import { Bone, type BufferGeometry, Float32BufferAttribute, MathUtils, Mesh, type Object3D, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Frame } from '../setting';
import { ON_TABLE, UNREFLECTED } from '../shared';
import { ball, type Clay, limb, mirror, type Paint, type Point, repaint } from './clay';
import { felt } from './material';

const { smoothstep } = MathUtils;
const FRONT = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);

/** How far the legs hold the body off the ground. Everything is measured from the top of them. */
export const LEGS = 0.3;
/** Where the chest swells from as it breathes, and where the head turns. */
const HEART: Point = [0, 0.3, 0];
const NECK: Point = [0, 0.95, 0];

/** An ear or a tail, which swings about `pivot`. */
export interface Loose {
  part: BufferGeometry;
  on: 'head' | 'hips';
  pivot: Point;
  tip: Point;
  /** Radians it turns by now and then. */
  twitch?: number;
  /** Radians it turns by all the time when lively, which is about a third as far at rest. */
  wag?: number;
}

/** What an animal is made of. It faces +z, and is about 2.3 units tall without its ears. */
export interface Parts {
  body: BufferGeometry[];
  head: BufferGeometry[];
  /** The eyes, and what else moves in its face. All of these have expressions. */
  face: BufferGeometry[];
  /** The arm at +x. The other is its mirror image. */
  arm: BufferGeometry[];
  /** At most `MOST_LOOSE`. */
  loose: Loose[];
}

export interface Animal {
  /** Stands on its origin. */
  body: SkinnedMesh;
  update(frame: Frame): void;
}

/** The height of a foot's center, so that it stands on the ground. */
export const foot = (height: number): number => height - LEGS;

/** An arm that bends at the elbow, with a `paw` of another color. */
export function bent(body: Clay, coat: Paint, shoulder: Point, elbow: Point, hand: Point, radii: number[], { paw = coat.color, flat = 1 } = {}): BufferGeometry {
  const end = new Vector3(...hand);
  return repaint(body.join(limb(coat, [shoulder, elbow, hand], radii, flat)), (point) => [paw, (0.235 - point.distanceTo(end)) / 0.07]);
}

/** A short leg at `x`, which ends inside its foot. */
export function leg(body: Clay, coat: Paint, x: number, radius: number): BufferGeometry {
  return body.join(limb(coat, [[x * 0.9, 0.2, 0], [x, foot(0.1), 0.02]], [radius, radius * 0.85]));
}

/**
 * A hoof at the end of an arm, with fur over the back of it. That is the side that shows when it covers an eye in a sob,
 * where a dark one would look like an empty socket, or a second nose.
 */
export function hoofed(hoof: Paint, fur: Paint, at: Point): BufferGeometry {
  const middle = new Vector3(...at);
  const back = new Vector3(-0.2, -0.5, -0.84);
  return repaint(ball(hoof, at, [0.105, 0.105, 0.105]), (point) => [fur.color, (point.clone().sub(middle).normalize().dot(back) + 0.4) / 0.15]);
}

/** A pair of ears. Only the one at +x twitches. */
export const ears = (part: BufferGeometry, [px, py, pz]: Point, [tx, ty, tz]: Point, twitch: number): Loose[] => [
  { part, on: 'head', pivot: [px, py, pz], tip: [tx, ty, tz], twitch },
  { part: mirror(part), on: 'head', pivot: [-px, py, pz], tip: [-tx, ty, tz] },
];

/** The first bones. Each loose part has one more. */
const [HIPS, CHEST, HEAD, LOOSE] = [0, 1, 2, 3] as const;
const MOST_LOOSE = 3;

/** Ties each vertex to two bones. `share` is how much it follows the second. */
function tie(part: BufferGeometry, first: number, second = first, share = (_: Vector3) => 0): BufferGeometry {
  const position = part.getAttribute('position');
  const joints = new Uint16BufferAttribute(position.count * 4, 4);
  const weights = new Float32BufferAttribute(position.count * 4, 4);
  for (let i = 0; i < position.count; i++) {
    const weight = share(new Vector3().fromBufferAttribute(position, i));
    joints.setXYZW(i, first, second, 0, 0);
    weights.setXYZW(i, 1 - weight, weight, 0, 0);
  }
  return part.setAttribute('skinIndex', joints).setAttribute('skinWeight', weights);
}

/** 0 at rest, rising to 1 and back during the last `length` seconds of every `period`. */
function pulse(seconds: number, period: number, length: number): number {
  const into = (seconds % period) - (period - length);
  return into < 0 ? 0 : Math.sin((into / length) * Math.PI) ** 2;
}

/** Puts an animal together in two meshes, its face and the rest. `offset`, in seconds, keeps animals from blinking together. */
export function makeAnimal({ body: trunk, head: skull, face: features, arm, loose }: Parts, offset: number): Animal {
  const skin = mergeGeometries([
    ...trunk.map((part) => tie(part, HIPS, CHEST, ({ y }) => smoothstep(y, 0.2, 0.7))),
    ...[...arm, ...arm.map(mirror)].map((part) => tie(part, CHEST)),
    ...skull.map((part) => tie(part, HEAD)),
    ...loose.map(({ part, on, pivot, tip }, i) => {
      const from = new Vector3(...pivot);
      const line = new Vector3(...tip).sub(from);
      return tie(part, on === 'head' ? HEAD : HIPS, LOOSE + i, (point) => smoothstep(point.sub(from).dot(line) / line.lengthSq(), -0.1, 0.35));
    }),
  ]);

  const body = new SkinnedMesh(skin, felt);
  const bone = (at: Point, parent: Object3D): Bone => {
    const next = new Bone();
    next.position.set(...at);
    parent.attach(next);
    return next;
  };
  const hips = bone([0, 0, 0], body);
  const chest = bone(HEART, hips);
  const head = bone(NECK, chest);
  // As many bones for every animal, because each number of them takes a shader of its own.
  const ends = Array.from({ length: MOST_LOOSE }, (_, i) => bone(loose[i]?.pivot ?? NECK, loose[i]?.on === 'head' ? head : hips));
  body.bind(new Skeleton([hips, chest, head, ...ends]));
  hips.position.y = LEGS;
  const face = new Mesh(mergeGeometries(features), felt);
  face.position.set(...NECK).negate();
  head.add(face);
  body.castShadow = true;
  for (const mesh of [body, face]) {
    mesh.receiveShadow = true;
    mesh.layers.set(UNREFLECTED);
    mesh.layers.enable(ON_TABLE);
  }

  return {
    body,
    update({ seconds, still }) {
      const t = seconds + offset;
      // With reduced motion the clock stops, and could leave it with its eyes shut.
      const moving = still ? 0 : 1;
      const breath = Math.sin(t * 1.7) * moving;
      chest.scale.set(1 + breath * 0.008, 1 + breath * 0.012, 1 + breath * 0.014);
      const tilt = pulse(t, 13, 3.2) - pulse(t + 6, 17, 3.6);
      head.rotation.set(Math.sin(t * 0.6) * 0.015 * moving, Math.sin(t * 0.43) * 0.05 * moving, tilt * 0.13 * moving);
      const flick = pulse(t, 6.1, 0.4) + pulse(t + 0.45, 6.1, 0.4);
      loose.forEach(({ on, twitch = 0, wag = 0 }, i) => {
        ends[i]!.quaternion.setFromAxisAngle(on === 'hips' ? UP : FRONT, (twitch * flick + wag * 0.35 * Math.sin(t * 6)) * moving);
      });
      face.morphTargetInfluences![0] = pulse(t, 4.7, 0.4) * moving;
    },
  };
}
