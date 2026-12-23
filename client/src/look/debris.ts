/**
 * A small rigid-body solver for wooden debris: convex blocks that hit, scrape, pile up and stop.
 *
 * It works ahead in fixed steps and records every pose, so what is played back is the same at any
 * frame rate. Contacts are solved softly in several substeps, as in Box2D 3, which keeps piles calm.
 */
import { Box3, type BufferGeometry, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { Solid } from './shared';

/** Seconds per recorded step. */
export const STEP = 1 / 60;
const SUBSTEPS = 8;
const H = STEP / SUBSTEPS;
/** Stronger than real gravity, so the pieces come down within the scene's few seconds. */
export const GRAVITY = 12;
/** Blocks this close are already watched, so fast ones don't pass through thin ones. */
const MARGIN = 0.03;
/** How far blocks may sink into each other before they are pushed apart. */
const SLOP = 0.002;
/** Seconds after which everything has stopped, at the latest. */
const LONGEST = 7;

/** A convex block: two outlines with as many corners each, joined by flat sides. */
export type Shape = [bottom: Vector3[], top: Vector3[]];

export interface BlockOptions {
  /** World-size shape, in the block's own space, around `middle`. */
  shape: Shape;
  position?: Vector3;
  turn?: Quaternion;
  /** Left out for things that never move. */
  density?: number;
  friction?: number;
  /** Air resistance across its flat side, which makes cards flutter. */
  flutter?: number;
}

export class Block {
  /** Middle of mass, turn, speed and spin. */
  readonly p = new Vector3();
  readonly q = new Quaternion();
  readonly v = new Vector3();
  readonly w = new Vector3();
  /** Seconds until the blast reaches it. */
  delay = 0;
  readonly inverseMass: number;
  readonly mass: number;
  readonly friction: number;
  readonly flutter: number;
  /** Middle of mass in the shape's own space. */
  readonly middle = new Vector3();
  readonly half = new Vector3();
  /** Its thinnest direction: 0, 1 or 2 for x, y or z. */
  readonly thin: number;
  private readonly inverseInertia = new Vector3();
  private readonly local: Vector3[];
  readonly corners: Vector3[];
  readonly faces: number[][];
  private readonly localNormals: Vector3[];
  readonly normals: Vector3[];
  private readonly localWays: Vector3[] = [];
  readonly ways: Vector3[];
  /** Two corners, and which of `ways` runs between them. */
  readonly edges: [number, number, number][] = [];
  /** The corners once more as plain numbers, for the many tests against them. */
  private readonly flat: Float64Array;
  readonly low = new Vector3();
  readonly high = new Vector3();
  /** Inverse inertia in the world, as a symmetric matrix: xx, yy, zz, xy, xz, yz. */
  readonly inertia = new Float64Array(6);
  wet = false;
  touching = false;
  /** How fast it shoves off what touches it. */
  nudge = 0;

  constructor({ shape: [bottom, top], position, turn, density = 0, friction = 0.6, flutter = 0 }: BlockOptions) {
    const n = bottom.length;
    const points = [...bottom, ...top];
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = min.clone().negate();
    for (const point of points) min.min(point), max.max(point);
    this.half.subVectors(max, min).multiplyScalar(0.5);
    // The middle of the outline, weighed by area. Uneven planks tip over their heavier end.
    let area = 0;
    for (let i = 1; i < n - 1; i++) {
      const [a, b, c] = [0, i, i + 1].map((j) => bottom[j]!.clone().add(top[j]!).multiplyScalar(0.5)) as [Vector3, Vector3, Vector3];
      const size = b.clone().sub(a).cross(c.clone().sub(a)).length();
      area += size;
      this.middle.addScaledVector(a.add(b).add(c), size / 3);
    }
    this.middle.divideScalar(area);
    this.local = points.map((point) => point.clone().sub(this.middle));
    this.corners = this.local.map(() => new Vector3());
    this.flat = new Float64Array(points.length * 3);
    const ring = [...Array(n).keys()];
    this.faces = [ring, ring.map((i) => n + i), ...ring.map((i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])];
    this.localNormals = this.faces.map((face) => {
      const [a, b, c] = [this.local[face[0]!]!, this.local[face[1]!]!, this.local[face[2]!]!];
      const normal = b.clone().sub(a).cross(c.clone().sub(b)).normalize();
      return normal.dot(a) < 0 ? normal.negate() : normal;
    });
    this.faces.forEach((face, i) => {
      // Counter-clockwise seen from outside, which clipping relies on.
      const [a, b, c] = [this.local[face[0]!]!, this.local[face[1]!]!, this.local[face[2]!]!];
      if (b.clone().sub(a).cross(c.clone().sub(b)).dot(this.localNormals[i]!) < 0) face.reverse();
    });
    this.normals = this.localNormals.map(() => new Vector3());
    const addEdge = (i: number, j: number): void => {
      const way = this.local[j]!.clone().sub(this.local[i]!).normalize();
      let at = this.localWays.findIndex((other) => Math.abs(other.dot(way)) > 0.9999);
      if (at < 0) at = this.localWays.push(way) - 1;
      this.edges.push([i, j, at]);
    };
    for (const i of ring) addEdge(i, (i + 1) % n), addEdge(n + i, n + ((i + 1) % n)), addEdge(i, n + i);
    this.ways = this.localWays.map(() => new Vector3());

    const { x, y, z } = this.half;
    this.thin = x < y ? (x < z ? 0 : 2) : y < z ? 1 : 2;
    const height = bottom[0]!.distanceTo(top[0]!);
    this.mass = density * (area / 2) * height;
    this.inverseMass = density ? 1 / this.mass : 0;
    // Thin cards are given a little more turning weight than they have, or they would tremble.
    const [a, b, c] = [x, y, z].map((size) => Math.max(size, 0.05) ** 2) as [number, number, number];
    if (density) this.inverseInertia.set(3 / (b + c), 3 / (a + c), 3 / (a + b)).multiplyScalar(this.inverseMass);
    this.friction = friction;
    this.flutter = flutter;
    if (turn) this.q.copy(turn);
    this.p.copy(this.middle).applyQuaternion(this.q);
    if (position) this.p.add(position);
    this.refresh();
  }

  /** Works out its corners and sides in the world from where it is. */
  refresh(): void {
    const { p, q } = this;
    this.low.setScalar(Infinity);
    this.high.setScalar(-Infinity);
    this.local.forEach((corner, i) => {
      const at = this.corners[i]!.copy(corner).applyQuaternion(q).add(p);
      at.toArray(this.flat, i * 3);
      this.low.min(at);
      this.high.max(at);
    });
    this.localNormals.forEach((normal, i) => this.normals[i]!.copy(normal).applyQuaternion(q));
    this.localWays.forEach((way, i) => this.ways[i]!.copy(way).applyQuaternion(q));
    const e = turned.makeRotationFromQuaternion(q).elements;
    const { x, y, z } = this.inverseInertia;
    const cell = (i: number, j: number): number => e[i]! * e[j]! * x + e[4 + i]! * e[4 + j]! * y + e[8 + i]! * e[8 + j]! * z;
    this.inertia.set([cell(0, 0), cell(1, 1), cell(2, 2), cell(0, 1), cell(0, 2), cell(1, 2)]);
  }

  /** How far the corners reach along a direction: the least, or as soon as one is below `enough`, that one. */
  least({ x, y, z }: Vector3, enough: number): number {
    const { flat } = this;
    let least = Infinity;
    for (let i = 0; i < flat.length; i += 3) {
      const along = flat[i]! * x + flat[i + 1]! * y + flat[i + 2]! * z;
      if (along < least && (least = along) <= enough) return least;
    }
    return least;
  }

  /** The same, for the most. */
  most({ x, y, z }: Vector3, enough: number): number {
    const { flat } = this;
    let most = -Infinity;
    for (let i = 0; i < flat.length; i += 3) {
      const along = flat[i]! * x + flat[i + 1]! * y + flat[i + 2]! * z;
      if (along > most && (most = along) >= enough) return most;
    }
    return most;
  }
}

const turned = new Matrix4();
const X = 0, Y = 1, Z = 2;

/** One point where two blocks touch. */
interface Touch {
  /** From the first block's middle, and from the second's. */
  a: Vector3;
  b: Vector3;
  gap: number;
  /** Impulse so far: along the normal and the two directions across it. */
  push: number;
  drag1: number;
  drag2: number;
  most: number;
  /** Closing speed before solving, for the bounce. */
  closing: number;
}

export interface Meeting {
  a: Block;
  b: Block;
  /** From a to b. */
  normal: Vector3;
  touches: Touch[];
}

const axis = new Vector3();
const best = new Vector3();
const between = new Vector3();

/** Finds where two blocks touch, or nearly do. The gap is negative where they overlap. */
export function meet(a: Block, b: Block, margin = MARGIN): Meeting | undefined {
  // The direction in which they are furthest apart: a side of either, or square to an edge of each.
  let gap = -Infinity;
  let owner = a;
  let side = -1;
  for (const [one, other] of [[a, b], [b, a]] as const) {
    for (let i = 0; i < one.normals.length; i++) {
      const normal = one.normals[i]!;
      const level = one.corners[one.faces[i]![0]!]!.dot(normal);
      const apart = other.least(normal, level + gap) - level;
      if (apart > margin) return;
      // Keeps to the first of two sides that are as good, so contacts don't flicker.
      if (apart > gap + (one === b ? 0.002 : 0)) {
        gap = apart;
        owner = one;
        side = i;
      }
    }
  }
  between.subVectors(b.p, a.p);
  // Sides are better to rest on, so an edge has to be clearly the better answer. Most are ruled out by a few corners.
  let edgeGap = gap + 0.008;
  let onEdge = false;
  let pair: [number, number] = [0, 0];
  for (let i = 0; i < a.ways.length; i++) {
    for (let j = 0; j < b.ways.length; j++) {
      axis.crossVectors(a.ways[i]!, b.ways[j]!);
      const length = axis.length();
      if (length < 0.05) continue;
      axis.divideScalar(axis.dot(between) < 0 ? -length : length);
      const level = b.least(axis, -Infinity);
      const apart = level - a.most(axis, level - edgeGap);
      if (apart > margin) return;
      if (apart > edgeGap) {
        edgeGap = apart;
        onEdge = true;
        best.copy(axis);
        pair = [i, j];
      }
    }
  }

  const touch = (at: Vector3, apart: number): Touch => ({ a: at.clone().sub(a.p), b: at.clone().sub(b.p), gap: apart, push: 0, drag1: 0, drag2: 0, most: 0, closing: 0 });
  if (onEdge) {
    const normal = best.clone();
    const edge = (block: Block, way: number, sign: number): [Vector3, Vector3] => {
      let most = -Infinity;
      let found: [Vector3, Vector3] = [block.corners[0]!, block.corners[1]!];
      for (const [i, j, at] of block.edges) {
        if (at !== way) continue;
        const reach = (block.corners[i]!.dot(normal) + block.corners[j]!.dot(normal)) * sign;
        if (reach > most) most = reach, (found = [block.corners[i]!, block.corners[j]!]);
      }
      return found;
    };
    const [p1, p2] = edge(a, pair[0], 1);
    const [q1, q2] = edge(b, pair[1], -1);
    // The closest points of the two edges.
    const [d1, d2, r] = [p2.clone().sub(p1), q2.clone().sub(q1), p1.clone().sub(q1)];
    const [aa, bb, ab, ar, br] = [d1.dot(d1), d2.dot(d2), d1.dot(d2), d1.dot(r), d2.dot(r)];
    const s = Math.max(0, Math.min(1, (ab * br - ar * bb) / Math.max(1e-9, aa * bb - ab * ab)));
    const t = Math.max(0, Math.min(1, (ab * s + br) / bb));
    const at = p1.clone().addScaledVector(d1, s).add(q1.clone().addScaledVector(d2, t)).multiplyScalar(0.5);
    return { a, b, normal, touches: [touch(at, edgeGap)] };
  }

  const other = owner === a ? b : a;
  const normal = owner.normals[side]!;
  const face = owner.faces[side]!;
  let facingSide = 0;
  let least = Infinity;
  other.normals.forEach((candidate, i) => {
    const along = candidate.dot(normal);
    if (along < least) least = along, (facingSide = i);
  });
  // The other's facing side, cut down to what lies over this one.
  let outline = other.faces[facingSide]!.map((i) => other.corners[i]!.clone());
  for (let i = 0; i < face.length && outline.length; i++) {
    const from = owner.corners[face[i]!]!;
    const out = owner.corners[face[(i + 1) % face.length]!]!.clone().sub(from).cross(normal).normalize();
    const kept: Vector3[] = [];
    outline.forEach((point, j) => {
      const next = outline[(j + 1) % outline.length]!;
      const [here, there] = [point.clone().sub(from).dot(out), next.clone().sub(from).dot(out)];
      if (here <= 0) kept.push(point);
      if (here < 0 !== there < 0 && here !== there) kept.push(point.clone().lerp(next, here / (here - there)));
    });
    outline = kept;
  }
  const level = owner.corners[face[0]!]!.dot(normal);
  const touches: Touch[] = [];
  for (const point of outline) {
    const apart = point.dot(normal) - level;
    if (apart <= margin) touches.push(touch(point.addScaledVector(normal, -apart / 2), apart));
  }
  if (!touches.length) return;
  return { a, b, normal: owner === a ? normal.clone() : normal.clone().negate(), touches: thinOut(touches) };
}

/** Four points hold a block as well as eight do. */
function thinOut(touches: Touch[]): Touch[] {
  if (touches.length <= 4) return touches;
  const kept = [touches.reduce((deepest, next) => (next.gap < deepest.gap ? next : deepest))];
  while (kept.length < 4) {
    let furthest = touches[0]!;
    let most = -1;
    for (const next of touches) {
      const room = Math.min(...kept.map((other) => other.a.distanceToSquared(next.a)));
      if (room > most) most = room, (furthest = next);
    }
    kept.push(furthest);
  }
  return kept;
}

const speed = new Vector3();
const lever = new Vector3();

/** Speed of b's surface against a's at a touch. */
function slip({ a, b }: Meeting, { a: ra, b: rb }: Touch): Vector3 {
  speed.crossVectors(b.w, rb).add(b.v).sub(a.v);
  return speed.sub(lever.crossVectors(a.w, ra));
}

function kick(block: Block, at: Vector3, way: Vector3, amount: number): void {
  if (!block.inverseMass) return;
  block.v.addScaledVector(way, amount * block.inverseMass);
  lever.crossVectors(at, way).multiplyScalar(amount);
  const { x, y, z } = lever;
  const m = block.inertia;
  block.w.x += m[0]! * x + m[3]! * y + m[4]! * z;
  block.w.y += m[3]! * x + m[1]! * y + m[5]! * z;
  block.w.z += m[4]! * x + m[5]! * y + m[2]! * z;
}

/** How easily a block moves at a point, along `way`. */
function give(block: Block, at: Vector3, way: Vector3): number {
  if (!block.inverseMass) return 0;
  const { x, y, z } = lever.crossVectors(at, way);
  const m = block.inertia;
  return block.inverseMass + x * x * m[0]! + y * y * m[1]! + z * z * m[2]! + 2 * (x * y * m[3]! + x * z * m[4]! + y * z * m[5]!);
}

/** A meeting with what the solver needs to know about it. */
interface Contact extends Meeting {
  across1: Vector3;
  across2: Vector3;
  friction: number;
  /** One over how easily the blocks move at each touch: along the normal and across. */
  weights: [number, number, number][];
}

// Stiffness of the contacts, from Box2D's soft step.
const [OMEGA, ZETA] = [2 * Math.PI * 60, 10];
const A1 = 2 * ZETA + H * OMEGA;
const A2 = H * OMEGA * A1;
const A3 = 1 / (1 + A2);
const [PUSH_RATE, STIFF, SOFT] = [OMEGA / A1, A2 * A3, A3];
const FASTEST_PUSH = 2.5;

export interface Splash {
  time: number;
  x: number;
  z: number;
  /** From 0 for a card to 1 for a beam. */
  weight: number;
}

export interface World {
  blocks: Block[];
  /** Everything that never moves: the deck, animals and posts. */
  fixed: Block[];
  /** Those of them that shove others off. */
  animals: Block[];
  /** Height of the lake, and whether a place is over it. */
  water: number;
  overWater(x: number, z: number): boolean;
}

export class Debris {
  /** Steps worked out so far. */
  steps = 0;
  done = false;
  readonly splashes: Splash[] = [];
  /** Hard landings on the deck, for dust. */
  readonly thuds: Splash[] = [];
  private frames: Float32Array;
  private readonly restAt: Float32Array;
  private grip = 1;
  private contacts = new Map<number, Contact>();
  /** Pieces that fitted into each other before the blast, until they first come apart. */
  private readonly joined = new Set<number>();

  /** Without `helped`, nothing but gravity and friction acts, to see whether a wreck would really hold. */
  constructor(
    readonly world: World,
    private readonly helped = true,
  ) {
    this.frames = new Float32Array((Math.ceil(LONGEST / STEP) + 2) * world.blocks.length * 7);
    this.restAt = new Float32Array(world.blocks.length).fill(Infinity);
    this.record();
  }

  private record(): void {
    let at = this.steps * this.world.blocks.length * 7;
    for (const { p, q } of this.world.blocks) {
      this.frames.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], at);
      at += 7;
    }
  }

  /** Where a block is at a moment that has been worked out. */
  pose(index: number, seconds: number, p: Vector3, q: Quaternion): void {
    const count = this.world.blocks.length * 7;
    const step = Math.min(this.steps, Math.max(0, seconds / STEP), this.restAt[index]!);
    const from = Math.min(Math.floor(step), Math.max(0, this.steps - 1));
    const [i, j] = [from * count + index * 7, Math.min(this.steps, from + 1) * count + index * 7];
    const f = this.frames;
    const t = step - from;
    p.set(f[i]!, f[i + 1]!, f[i + 2]!).lerp(next.set(f[j]!, f[j + 1]!, f[j + 2]!), t);
    q.set(f[i + 3]!, f[i + 4]!, f[i + 5]!, f[i + 6]!).slerp(nextTurn.set(f[j + 3]!, f[j + 4]!, f[j + 5]!, f[j + 6]!), t);
  }

  /** Works out one more step. */
  step(): void {
    const { blocks } = this.world;
    const time = this.steps * STEP;
    // Once the worst is over, nothing is left leaning on an animal.
    for (const block of this.world.animals) block.nudge = this.helped && time > 0.8 && time < 4.5 ? 0.8 : 0;
    const contacts = this.findContacts(time);
    // Friction with the air, more of it later on so that everything comes to a stop.
    const calm = this.helped ? Math.min(2, Math.max(0, time - 1.6)) : 0;
    // Rough wood and paper hold more firmly the longer they rest, so nothing goes on creeping down a slope.
    this.grip = this.helped ? 1 + Math.max(0, Math.min(1, (time - 1.3) / 1.2)) : 2;
    for (let i = 0; i < SUBSTEPS; i++) {
      for (const block of blocks) if (time >= block.delay) this.pull(block, calm, time);
      for (const contact of contacts) warm(contact);
      for (const contact of contacts) solve(contact, true);
      for (const block of blocks) if (time >= block.delay) move(block);
      for (const contact of contacts) for (const touch of contact.touches) touch.gap += slip(contact, touch).dot(contact.normal) * H;
      for (const contact of contacts) solve(contact, false);
    }
    for (const contact of contacts) bounce(contact);
    let still = true;
    for (const block of blocks) {
      block.refresh();
      if (time < block.delay || block.v.lengthSq() > 0.0004 || block.w.lengthSq() > 0.0009) still = false;
    }
    this.steps++;
    this.record();
    if ((still && time > 1.5) || time >= LONGEST) this.finish();
  }

  /** Holds each block still from the moment it is as good as at rest, so nothing creeps. */
  private finish(): void {
    this.done = true;
    const { blocks } = this.world;
    const count = blocks.length * 7;
    blocks.forEach((block, index) => {
      const last = this.steps * count + index * 7;
      const reach = Math.max(block.half.x, block.half.y, block.half.z);
      let step = this.steps;
      const f = this.frames;
      for (; step > 0; step--) {
        const at = (step - 1) * count + index * 7;
        const shift = Math.hypot(f[at]! - f[last]!, f[at + 1]! - f[last + 1]!, f[at + 2]! - f[last + 2]!);
        const turn = 2 * Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(f[at + 3]! * f[last + 3]! + f[at + 4]! * f[last + 4]! + f[at + 5]! * f[last + 5]! + f[at + 6]! * f[last + 6]!))  ** 2));
        if (shift + turn * reach > 0.004) break;
      }
      this.restAt[index] = Math.min(this.steps, step + 8);
      // The last few steps ease into the exact resting place.
      for (let s = step; s <= this.steps; s++) {
        const at = s * count + index * 7;
        const t = Math.min(1, (s - step) / 8);
        for (let k = 0; k < 7; k++) f[at + k] = f[at + k]! + (f[last + k]! - f[at + k]!) * t;
      }
    });
  }

  private pull(block: Block, calm: number, time: number): void {
    const { v, w, p, flutter } = block;
    v.y -= GRAVITY * H;
    if (flutter) {
      // Air pushes against its flat side only, and rocks it.
      const flat = normalAt.set(block.thin === X ? 1 : 0, block.thin === Y ? 1 : 0, block.thin === Z ? 1 : 0).applyQuaternion(block.q);
      const against = v.dot(flat);
      v.addScaledVector(flat, -against * Math.min(1, flutter * Math.abs(against) * H + flutter * 0.35 * H));
      if (v.lengthSq() > 1) w.addScaledVector(lever.crossVectors(flat, v), 0.35 * H * Math.sin(time * 9 + block.delay * 90));
      w.multiplyScalar(1 - 1.4 * H);
    }
    if (this.world.overWater(p.x, p.z)) {
      const depth = this.world.water - (p.y - block.half.getComponent(block.thin));
      if (depth > 0) {
        if (!block.wet) {
          block.wet = true;
          this.splashes.push({ time, x: p.x, z: p.z, weight: Math.min(1, block.mass) });
        }
        const thickness = 2 * block.half.getComponent(block.thin);
        // Wood floats two thirds under, on its flat side.
        v.y += GRAVITY * H * Math.min(3, (depth / thickness) * 1.5);
        v.multiplyScalar(1 - 3.5 * H);
        w.multiplyScalar(1 - 3.5 * H);
        const flat = normalAt.set(block.thin === X ? 1 : 0, block.thin === Y ? 1 : 0, block.thin === Z ? 1 : 0).applyQuaternion(block.q);
        if (flat.y < 0) flat.negate();
        w.addScaledVector(lever.crossVectors(flat, UP), 14 * H);
      }
    }
    // What lies on something and has all but stopped, stops.
    // In the air it falls freely, and what stands on end is still falling over.
    const standing = this.helped && layDown(block, time < 3.2 ? 1 : 0);
    if (!block.touching || standing) calm = 0;
    else if (this.helped && time > 2 && v.lengthSq() < 0.012 && w.lengthSq() < 0.08) calm = 14;
    v.multiplyScalar(1 - Math.min(0.5, (0.05 + calm) * H));
    w.multiplyScalar(1 - Math.min(0.5, (0.5 + calm * 1.5) * H));
    const spin = w.length();
    if (spin > 16) w.multiplyScalar(16 / spin);
  }

  private findContacts(time: number): Contact[] {
    const { blocks, fixed } = this.world;
    const active = [...blocks.filter(({ delay }) => time >= delay)];
    const order = [...active, ...fixed].sort((a, b) => a.low.x - b.low.x);
    const found = new Map<number, Contact>();
    for (const block of blocks) block.touching = block.wet;
    const index = new Map([...blocks, ...fixed].map((block, i) => [block, i]));
    for (let i = 0; i < order.length; i++) {
      const one = order[i]!;
      for (let j = i + 1; j < order.length; j++) {
        const two = order[j]!;
        if (two.low.x > one.high.x + MARGIN) break;
        if (!one.inverseMass && !two.inverseMass) continue;
        if (two.low.y > one.high.y + MARGIN || one.low.y > two.high.y + MARGIN || two.low.z > one.high.z + MARGIN || one.low.z > two.high.z + MARGIN) continue;
        const [a, b] = index.get(one)! < index.get(two)! ? [one, two] : [two, one];
        const key = index.get(a)! * 1024 + index.get(b)!;
        // Cards in a pile lie so close that each must notice only its neighbors.
        const cards = a.flutter > 0 && b.flutter > 0;
        const meeting = meet(a, b, cards ? 0.006 : MARGIN);
        if (!meeting) {
          this.joined.delete(key);
          continue;
        }
        const deepest = Math.min(...meeting.touches.map(({ gap }) => gap));
        // Pieces of one plank interlock, so they pass through each other as they fly apart. So do the cards of a pile.
        if (this.helped && b.inverseMass && time < 0.6) {
          if (time < 0.25 && (deepest < -0.01 || cards) && !this.contacts.has(key)) this.joined.add(key);
          if (this.joined.has(key)) {
            if (deepest < -0.01 || cards) continue;
            this.joined.delete(key);
          }
        }
        a.touching = b.touching = true;
        found.set(key, this.prepare(meeting, this.contacts.get(key)));
        if (!b.inverseMass && a.v.y < -2.5 && a.mass > 0.08 && b === fixed[0]) this.thuds.push({ time, x: a.p.x, z: a.p.z, weight: Math.min(1, a.mass) });
      }
    }
    this.contacts = found;
    // From the ground up, so weight is carried down through a pile in one go.
    return [...found.values()].sort((a, b) => Math.min(a.a.p.y, a.b.inverseMass ? a.b.p.y : 0) - Math.min(b.a.p.y, b.b.inverseMass ? b.b.p.y : 0));
  }

  private prepare(meeting: Meeting, before?: Contact): Contact {
    const { a, b, normal, touches } = meeting;
    const across1 = Math.abs(normal.x) > 0.7 ? new Vector3(normal.y, -normal.x, 0).normalize() : new Vector3(0, normal.z, -normal.y).normalize();
    const across2 = new Vector3().crossVectors(normal, across1);
    const contact: Contact = { ...meeting, across1, across2, friction: Math.sqrt(a.friction * b.friction) * this.grip, weights: [] };
    for (const touch of touches) {
      const weight = (way: Vector3): number => 1 / (give(a, touch.a, way) + give(b, touch.b, way));
      contact.weights.push([weight(normal), weight(across1), weight(across2)]);
      touch.closing = slip(contact, touch).dot(normal);
      // Starts from what held the same point a step ago.
      if (before && before.normal.dot(normal) > 0.95) {
        const same = before.touches.find((other) => other.a.distanceToSquared(touch.a) < 0.003);
        if (same) {
          touch.push = same.push;
          const old = lever.copy(before.across1).multiplyScalar(same.drag1).addScaledVector(before.across2, same.drag2);
          touch.drag1 = old.dot(across1);
          touch.drag2 = old.dot(across2);
        }
      }
    }
    return contact;
  }
}

const next = new Vector3();
const nextTurn = new Quaternion();
const normalAt = new Vector3();
const total = new Vector3();
const UP = new Vector3(0, 1, 0);

/** Turns whatever stands on end towards lying flat, as real debris hardly ever stays standing. */
function layDown({ half, thin, q, w }: Block, cards: number): boolean {
  const long = half.x > half.y ? (half.x > half.z ? X : Z) : half.y > half.z ? Y : Z;
  if (half.getComponent(long) < 0.35) return false;
  const card = half.getComponent(thin) < 0.02;
  // A card's face should point up, and a plank's length should not.
  const way = normalAt.set(0, 0, 0).setComponent(card ? thin : long, 1).applyQuaternion(q);
  const steep = Math.abs(way.y);
  if (card ? steep > 0.55 || !cards : steep < 0.45) return false;
  const level = card ? next.set(0, Math.sign(way.y) || 1, 0) : next.set(way.x, 0, way.z + 1e-4).normalize();
  w.addScaledVector(lever.crossVectors(way, level), (card ? 12 : 20) * H);
  return !card;
}

function warm({ a, b, normal, across1, across2, touches }: Contact): void {
  for (const touch of touches) {
    total.copy(normal).multiplyScalar(touch.push).addScaledVector(across1, touch.drag1).addScaledVector(across2, touch.drag2);
    kick(a, touch.a, total, -1);
    kick(b, touch.b, total, 1);
  }
}

function solve(contact: Contact, pushApart: boolean): void {
  const { a, b, normal, across1, across2, friction, touches, weights } = contact;
  // Whatever leans on an animal is slowly shoved off.
  const shove = b.nudge;
  for (let i = 0; i < touches.length; i++) {
    const touch = touches[i]!;
    const weight = weights[i]!;
    let [bias, stiff, soft] = [0, 1, 0];
    const gap = touch.gap + SLOP;
    if (gap > 0) bias = gap / H;
    else if (pushApart) [bias, stiff, soft] = [Math.max(PUSH_RATE * gap, -FASTEST_PUSH), STIFF, SOFT];
    if (shove) bias -= shove;
    const push = Math.max(0, touch.push - weight[0] * stiff * (slip(contact, touch).dot(normal) + bias) - soft * touch.push);
    const more = push - touch.push;
    touch.push = push;
    touch.most = Math.max(touch.most, push);
    kick(a, touch.a, normal, -more);
    kick(b, touch.b, normal, more);
    const limit = friction * push;
    const drag1 = Math.max(-limit, Math.min(limit, touch.drag1 - weight[1] * slip(contact, touch).dot(across1)));
    kick(a, touch.a, across1, touch.drag1 - drag1);
    kick(b, touch.b, across1, drag1 - touch.drag1);
    touch.drag1 = drag1;
    const drag2 = Math.max(-limit, Math.min(limit, touch.drag2 - weight[2] * slip(contact, touch).dot(across2)));
    kick(a, touch.a, across2, touch.drag2 - drag2);
    kick(b, touch.b, across2, drag2 - touch.drag2);
    touch.drag2 = drag2;
  }
}

/** Wood knocks back a fifth of a hard hit. Soft ones just stop. */
function bounce(contact: Contact): void {
  const { a, b, normal, touches, weights } = contact;
  touches.forEach((touch, i) => {
    if (touch.closing > -1.2 || !touch.most) return;
    const more = Math.max(-touch.push, -weights[i]![0] * (slip(contact, touch).dot(normal) + 0.2 * touch.closing));
    touch.push += more;
    kick(a, touch.a, normal, -more);
    kick(b, touch.b, normal, more);
  });
}

function move({ p, q, v, w }: Block): void {
  p.addScaledVector(v, H);
  nextTurn.set(w.x, w.y, w.z, 0).multiply(q);
  q.set(q.x + nextTurn.x * H * 0.5, q.y + nextTurn.y * H * 0.5, q.z + nextTurn.z * H * 0.5, q.w + nextTurn.w * H * 0.5).normalize();
}

/** The outline of flat points, without corners that hardly matter. Counter-clockwise. */
function outlineOf(points: [number, number][], most = 7): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list: [number, number][]): [number, number][] => {
    const kept: [number, number][] = [];
    for (const point of list) {
      while (kept.length > 1 && turn(kept.at(-2)!, kept.at(-1)!, point) <= 0) kept.pop();
      kept.push(point);
    }
    return kept.slice(0, -1);
  };
  const outline = [...chain(sorted), ...chain(sorted.reverse())];
  const loss = (i: number): number => turn(outline.at(i - 1)!, outline[i]!, outline[(i + 1) % outline.length]!);
  while (outline.length > 3) {
    let least = 0;
    outline.forEach((_, i) => loss(i) < loss(least) && (least = i));
    if (loss(least) > (outline.length > most ? Infinity : 0.006)) break;
    outline.splice(least, 1);
  }
  return outline;
}

/** Fits a block round some geometry: a slab with its own outline seen from above, or a beam that may taper. */
export function fitShape(geometry: BufferGeometry, scale: Vector3, slab: boolean): Shape {
  const position = geometry.getAttribute('position');
  const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).multiply(scale));
  const box = new Box3().setFromPoints(points);
  if (slab) {
    const outline = outlineOf(points.map(({ x, z }) => [x, z]));
    return [box.min.y, box.max.y].map((y) => outline.map(([x, z]) => new Vector3(x, y, z))) as Shape;
  }
  const size = box.getSize(new Vector3());
  const long = size.x > size.y ? (size.x > size.z ? X : Z) : size.y > size.z ? Y : Z;
  const [u, v] = [(long + 1) % 3, (long + 2) % 3];
  return [box.min, box.max].map((end) => {
    const near = points.filter((point) => Math.abs(point.getComponent(long) - end.getComponent(long)) < size.getComponent(long) * 0.12);
    const { min, max } = new Box3().setFromPoints(near);
    return [[min, min], [max, min], [max, max], [min, max]].map(([a, b]) => {
      const corner = new Vector3().setComponent(long, end.getComponent(long));
      return corner.setComponent(u, a!.getComponent(u)).setComponent(v, b!.getComponent(v));
    });
  }) as Shape;
}

/** An upright post or animal: many-sided, and pointed on top so that nothing comes to rest there. */
export function upright({ x, z, radius, bottom, top }: Solid, pointed = true): Block[] {
  const ring = (reach: number, y: number) => Array.from({ length: 10 }, (_, i) => new Vector3(Math.cos((i / 5) * Math.PI) * reach, y, Math.sin((i / 5) * Math.PI) * reach));
  const position = new Vector3(x, 0, z);
  if (!pointed) return [new Block({ shape: [ring(radius, bottom), ring(radius, top)], position, friction: 0.3 })];
  const shoulder = bottom + (top - bottom) * 0.72;
  return [
    new Block({ shape: [ring(radius, bottom), ring(radius, shoulder)], position, friction: 0.15 }),
    new Block({ shape: [ring(radius, shoulder - 0.02), ring(radius * 0.12, top)], position, friction: 0 }),
  ];
}

/** A solid slab whose top is at height 0. */
export function floor({ left, right, back, front }: { left: number; right: number; back: number; front: number }): Block {
  const outline = (y: number) => [[left, back], [right, back], [right, front], [left, front]].map(([x, z]) => new Vector3(x, y, z));
  return new Block({ shape: [outline(-1), outline(0)] });
}
