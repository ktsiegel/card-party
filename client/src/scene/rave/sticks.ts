// Keeps the sticks of light in the dancers' hands out of everyone else. Everyone dances to the same beat, so it is known when they are placed.

import { type BufferGeometry, DataUtils, Matrix4, Vector3 } from 'three/webgpu';

/** Someone's place and dance, as the graphics card has them. */
export interface Dancing {
  look: Look;
  /** The first rows of the dance in the record, and of the jump that all blend to for a completed stack. */
  dance: number;
  jump: number;
  x: number;
  z: number;
  turn: number;
  size: number;
  /** Moments that they are behind the others. A whole number. */
  late: number;
}

/** A layer of what one bone carries, in the resting animal: the middle and half the width of a rounded rectangle. */
type Layer = [x: number, z: number, wide: number, deep: number] | undefined;
interface Part {
  bone: number;
  low: number;
  layers: Layer[];
  /** A ball round all of it. */
  middle: Vector3;
  radius: number;
}
export interface Look {
  parts: Part[];
  /** Points along the stick in each hand, if they have any. */
  sticks: { bone: number; points: Vector3[] }[];
}

/** The height of a layer. */
const LAYER = 0.12;
/** How far a stick stays clear of the others. It also makes up for the moments that aren't looked at. */
const CLEAR = 0.1;
/** How far everyone has joined in with the jump. */
const JOINED = [0, 0.5, 1];
/** Nobody reaches further than this from where they stand, for a size of 1. */
const REACH = 1.75;

/** The shape of an animal and its outfit, but for the sticks, whose corners are tied to bones. */
export function layersOf(shape: BufferGeometry): Part[] {
  const [position, bones, weights] = [shape.getAttribute('position'), shape.getAttribute('skinIndex'), shape.getAttribute('skinWeight')];
  const found = new Map<number, Vector3[]>();
  for (let i = 0; i < position.count; i++) {
    const at = new Vector3().fromBufferAttribute(position, i);
    for (let j = 0; j < 4; j++) {
      // Where two bones share it, it is part of both.
      if (weights.getComponent(i, j) < 0.3) continue;
      const bone = bones.getComponent(i, j);
      if (!found.has(bone)) found.set(bone, []);
      found.get(bone)!.push(at);
    }
  }
  return [...found].map(([bone, points]) => {
    const [low, high] = [Math.min(...points.map(({ y }) => y)), Math.max(...points.map(({ y }) => y))];
    const bounds = Array.from({ length: Math.floor((high - low) / LAYER) + 1 }, () => [Infinity, -Infinity, Infinity, -Infinity] as [number, number, number, number]);
    for (const { x, y, z } of points) {
      const at = Math.floor((y - low) / LAYER);
      // Triangles reach from one layer into the next.
      for (const each of bounds.slice(Math.max(0, at - 1), at + 2)) {
        each[0] = Math.min(each[0], x);
        each[1] = Math.max(each[1], x);
        each[2] = Math.min(each[2], z);
        each[3] = Math.max(each[3], z);
      }
    }
    const layers = bounds.map(([left, right, back, front]): Layer => (left > right ? undefined : [(left + right) / 2, (back + front) / 2, (right - left) / 2, (front - back) / 2]));
    const middle = points.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(points.length);
    return { bone, low, layers, middle, radius: Math.max(...points.map((point) => point.distanceTo(middle))) };
  });
}

/** Tells whether two dancers' sticks and bodies ever meet, from the `record` of all dances: `width` pixels for each of the `moments` of a dance. */
export function makeSticks(record: { data: Uint16Array; width: number }, moments: number): (a: Dancing, b: Dancing) => boolean {
  const bend = new Matrix4();
  const read = (row: number, at: number): number => DataUtils.fromHalfFloat(record.data[row * record.width * 4 + at]!);
  function pose({ dance, jump }: Dancing, moment: number, joined: number, bone: number): Matrix4 {
    for (let k = 0; k < 3; k++) {
      for (let l = 0; l < 4; l++) {
        const at = (bone * 3 + k) * 4 + l;
        const own = joined < 1 ? read(dance + moment, at) : 0;
        bend.elements[l * 4 + k] = joined ? own + (read(jump + moment, at) - own) * joined : own;
      }
    }
    return bend;
  }

  /** Kept, as only a few differ, for each moment: the points of the sticks, three numbers each. */
  const sticks = new Map<string, Float32Array[]>();
  /** The same for a body: each part, the middle and size of the ball round it, and the way back to the resting animal. */
  const bodies = new Map<string, { part: Part; x: number; y: number; z: number; far: number; back: number[] }[][]>();
  function keep<T>(kept: Map<string, T[]>, { dance, jump }: Dancing, joined: number, make: (moment: number) => T): T[] {
    const name = `${joined < 1 ? dance : ''} ${jump} ${joined}`;
    let value = kept.get(name);
    if (!value) kept.set(name, (value = Array.from({ length: moments }, (_, moment) => make(moment))));
    return value;
  }

  /** Whether any of `a`'s sticks ever gets into `b`. */
  function reaches(a: Dancing, b: Dancing): boolean {
    // From where the one stands to where the other does.
    const size = a.size / b.size;
    const [cos, sin] = [Math.cos(a.turn - b.turn) * size, Math.sin(a.turn - b.turn) * size];
    const [dx, dz] = [(a.x - b.x) / b.size, (a.z - b.z) / b.size];
    const [x0, z0] = [dx * Math.cos(b.turn) - dz * Math.sin(b.turn), dz * Math.cos(b.turn) + dx * Math.sin(b.turn)];
    const clear = CLEAR / b.size;
    for (const joined of JOINED) {
      const mine = keep(sticks, a, joined, (moment) => new Float32Array(a.look.sticks.flatMap(({ bone, points }) => points.flatMap((point) => point.clone().applyMatrix4(pose(a, moment, joined, bone)).toArray()))));
      const theirs = keep(bodies, b, joined, (moment) => b.look.parts.map((part) => {
        const there = pose(b, moment, joined, part.bone);
        const { x, y, z } = part.middle.clone().applyMatrix4(there);
        // An arm can be stretched.
        return { part, x, y, z, far: part.radius * 1.2 + CLEAR, back: [...there.clone().invert().elements] };
      }));
      for (let moment = 0; moment < moments; moment++) {
        const points = mine[(moment + a.late + moments) % moments]!;
        const body = theirs[(moment + b.late + moments) % moments]!;
        for (let i = 0; i < points.length; i += 3) {
          const [px, pz] = [points[i]!, points[i + 2]!];
          const x = px * cos + pz * sin + x0;
          const z = pz * cos - px * sin + z0;
          if (x * x + z * z > REACH * REACH) continue;
          const y = points[i + 1]! * size;
          for (const { part, x: mx, y: my, z: mz, far, back } of body) {
            if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 > far * far) continue;
            const up = back[1]! * x + back[5]! * y + back[9]! * z + back[13]! - part.low;
            if (up < -clear || up > part.layers.length * LAYER + clear) continue;
            const layer = part.layers[Math.min(part.layers.length - 1, Math.max(0, Math.floor(up / LAYER)))];
            if (!layer) continue;
            const across = (back[0]! * x + back[4]! * y + back[8]! * z + back[12]! - layer[0]) / (layer[2] + clear);
            const along = (back[2]! * x + back[6]! * y + back[10]! * z + back[14]! - layer[1]) / (layer[3] + clear);
            if (across ** 4 + along ** 4 < 1) return true;
          }
        }
      }
    }
    return false;
  }

  return (a, b) => {
    if (Math.hypot(a.x - b.x, a.z - b.z) > REACH * (a.size + b.size)) return false;
    return (a.look.sticks.length > 0 && reaches(a, b)) || (b.look.sticks.length > 0 && reaches(b, a));
  };
}
