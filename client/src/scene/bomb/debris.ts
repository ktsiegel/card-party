/**
 * A small physics solver for wreckage: convex blocks that hit, scrape, pile up and stop.
 *
 * It works in fixed steps and records them, so what is shown is the same at any frame rate, and it can
 * work ahead. Each step finds where blocks touch, then settles the touches softly in several substeps, as
 * Box2D 3 does, which keeps piles calm.
 */
import { Box3, type BufferGeometry, MathUtils, Matrix3, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { Landing } from '../setting';
import type { Solid } from '../shared';

/** Seconds per recorded step. */
export const STEP = 1 / 60;
const SUBSTEPS = 4;
const H = STEP / SUBSTEPS;
/** Stronger than real gravity, so the pieces come down within a few seconds. */
export const GRAVITY = 12;
/** Blocks this close are already watched, so fast ones don't pass through thin ones. */
const MARGIN = 0.03;
/** How far blocks may sink into each other before they are pushed apart. */
const SLOP = 0.002;
/** Seconds until pieces notice each other, and until those that were still tangled up do. */
const [APART, UNTANGLED] = [0.25, 0.6];
/** A block that moves and turns slower than this is braked, once the worst is over, and sleeps after a while. */
const SLOW = { speed: 0.11, spin: 0.28, from: 1.5, sleep: 0.4 };
/** A sleeping block wakes when something this fast touches it. */
const WAKING = 0.4;
/** Half the thickness under which water holds a block as gently as if it were this thick. A card would hop about on it otherwise. */
const BUOYANT = 0.12;
/** Seconds after which it ends in any case. */
const LONGEST = 7;

const UP = new Vector3(0, 1, 0);
const turned = new Matrix4();
const spread = new Matrix3();
const next = new Vector3();
const nextTurn = new Quaternion();
const way = new Vector3();
const lever = new Vector3();
const speed = new Vector3();
const near = new Box3();

/** A convex block: two outlines with as many corners each, joined by flat sides. */
export type Shape = [bottom: Vector3[], top: Vector3[]];

export interface BlockOptions {
  shape: Shape;
  position?: Vector3;
  turn?: Quaternion;
  /** Left out for things that never move. */
  density?: number;
  friction?: number;
  /** How strongly the air catches its flat side. */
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
  readonly mass: number;
  readonly inverseMass: number;
  readonly friction: number;
  readonly flutter: number;
  /** Middle of mass in the shape's own space. */
  readonly middle = new Vector3();
  /** Half its size along x, y and z, and which of them is its thinnest and its longest. */
  readonly half = new Vector3();
  readonly thin: number;
  readonly long: number;
  /** Where it is in the world: its corners, the way out of each side, its bounds, and how easily it turns. */
  readonly corners: Vector3[];
  readonly normals: Vector3[];
  readonly bounds = new Box3();
  readonly inertia = new Matrix3();
  /** The corners of each side, counter-clockwise seen from outside. */
  readonly sides: number[][];
  /** The two corners at the ends of each edge. */
  readonly edges: [number, number][];
  /** It has fallen in the water. */
  wet = false;
  /** It touches something or floats, and for how many seconds it has hardly moved. */
  held = false;
  resting = 0;
  private readonly localCorners: Vector3[];
  private readonly localNormals: Vector3[];
  private readonly inverseInertia = new Vector3();

  constructor({ shape: [bottom, top], position, turn, density, friction = 0.6, flutter = 0 }: BlockOptions) {
    const n = bottom.length;
    const points = [...bottom, ...top];
    new Box3().setFromPoints(points).getSize(this.half).multiplyScalar(0.5);
    // Any of these would end in places that aren't numbers, for everything it touches.
    if (!(Math.min(...this.half.toArray()) > 0) || (density !== undefined && !(density > 0))) throw new Error('A block needs a length, a width, a height and a density above 0.');
    const order = [0, 1, 2].sort((a, b) => this.half.getComponent(a) - this.half.getComponent(b));
    [this.thin, this.long] = [order[0]!, order[2]!];
    // The middle of the outline, weighed by area. Uneven planks tip over their heavier end.
    let area = 0;
    const between = bottom.map((point, i) => point.clone().lerp(top[i]!, 0.5));
    for (let i = 1; i < n - 1; i++) {
      const [a, b, c] = [between[0]!, between[i]!, between[i + 1]!];
      const size = next.subVectors(b, a).cross(way.subVectors(c, a)).length() / 2;
      area += size;
      for (const point of [a, b, c]) this.middle.addScaledVector(point, size / 3);
    }
    this.middle.divideScalar(area);
    this.localCorners = points.map((point) => point.clone().sub(this.middle));
    const ring = [...bottom.keys()];
    this.sides = [ring, ring.map((i) => n + i), ...ring.map((i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])];
    this.edges = ring.flatMap((i): [number, number][] => [[i, (i + 1) % n], [n + i, n + ((i + 1) % n)], [i, n + i]]);
    this.localNormals = this.sides.map((side) => {
      const [a, b, c] = side.map((i) => this.localCorners[i]!);
      const normal = b!.clone().sub(a!).cross(c!.clone().sub(b!)).normalize();
      if (normal.dot(a!) > 0) return normal;
      side.reverse();
      return normal.negate();
    });
    this.corners = points.map(() => new Vector3());
    this.normals = this.sides.map(() => new Vector3());

    this.mass = (density ?? 0) * area * bottom[0]!.distanceTo(top[0]!);
    this.inverseMass = density ? 1 / this.mass : 0;
    // Thin cards are given a little more turning weight than they have, or they would tremble.
    const [x, y, z] = this.half.toArray().map((size) => Math.max(size, 0.05) ** 2) as [number, number, number];
    this.inverseInertia.set(3 / (y + z), 3 / (x + z), 3 / (x + y)).multiplyScalar(this.inverseMass);
    this.friction = friction;
    this.flutter = flutter;
    if (turn) this.q.copy(turn);
    this.p.copy(this.middle).applyQuaternion(this.q);
    if (position) this.p.add(position);
    this.refresh();
  }

  /** Works out its place in the world. */
  refresh(): void {
    const { p, q } = this;
    this.localCorners.forEach((corner, i) => this.corners[i]!.copy(corner).applyQuaternion(q).add(p));
    this.localNormals.forEach((normal, i) => this.normals[i]!.copy(normal).applyQuaternion(q));
    this.bounds.setFromPoints(this.corners);
    const { x, y, z } = this.inverseInertia;
    this.inertia.setFromMatrix4(turned.makeRotationFromQuaternion(q));
    spread.copy(this.inertia).transpose();
    this.inertia.multiply(new Matrix3().set(x, 0, 0, 0, y, 0, 0, 0, z)).multiply(spread);
  }

  /** The world's direction of its own x, y or z. */
  direction(axis: number, target: Vector3): Vector3 {
    return target.set(0, 0, 0).setComponent(axis, 1).applyQuaternion(this.q);
  }

  /** It lies still until something hits it. */
  get asleep(): boolean {
    return this.resting > SLOW.sleep;
  }

  /** How far any of it can come in a step. */
  get reach(): number {
    return (this.v.length() + this.w.length() * this.half.length()) * STEP;
  }

  move(): void {
    const { p, q, v, w } = this;
    p.addScaledVector(v, H);
    nextTurn.set(w.x, w.y, w.z, 0).multiply(q);
    const half = H / 2;
    q.set(q.x + nextTurn.x * half, q.y + nextTurn.y * half, q.z + nextTurn.z * half, q.w + nextTurn.w * half).normalize();
  }

  kick(at: Vector3, impulse: Vector3, sign: number): void {
    if (!this.inverseMass || this.asleep) return;
    this.v.addScaledVector(impulse, sign * this.inverseMass);
    this.w.addScaledVector(lever.crossVectors(at, impulse).applyMatrix3(this.inertia), sign);
  }

  /** How easily it moves at a point, along `along`. */
  give(at: Vector3, along: Vector3): number {
    if (!this.inverseMass || this.asleep) return 0;
    next.copy(lever.crossVectors(at, along)).applyMatrix3(this.inertia);
    return this.inverseMass + next.dot(lever);
  }
}

/** One point where two blocks touch. */
interface Touch {
  /** From the first block's middle, and from the second's. */
  a: Vector3;
  b: Vector3;
  /** Negative where they overlap. */
  gap: number;
}

/** Where two blocks touch, or nearly do. */
export interface Meeting {
  a: Block;
  b: Block;
  /** From a to b. */
  normal: Vector3;
  touches: Touch[];
}

/** Finds where just two edges of two blocks cross: the pair that is furthest apart, of those that nothing else reaches past. */
function crossEdges(a: Block, b: Block, margin: number): Meeting | undefined {
  let gap = -Infinity;
  let found: { normal: Vector3; ends: Vector3[] } | undefined;
  const between = new Vector3().subVectors(b.p, a.p);
  const [alongA, alongB, normal] = [new Vector3(), new Vector3(), new Vector3()];
  for (const [i, j] of a.edges) {
    const [a1, a2] = [a.corners[i]!, a.corners[j]!];
    alongA.subVectors(a2, a1).normalize();
    for (const [k, l] of b.edges) {
      const [b1, b2] = [b.corners[k]!, b.corners[l]!];
      alongB.subVectors(b2, b1).normalize();
      // Nearly parallel edges have no clear way apart.
      if (normal.crossVectors(alongA, alongB).lengthSq() < 0.0025) continue;
      normal.normalize().multiplyScalar(Math.sign(normal.dot(between)) || 1);
      const [from, to] = [a1.dot(normal), b1.dot(normal)];
      if (to - from <= gap) continue;
      if (a.corners.some((corner) => corner.dot(normal) > from + 1e-6) || b.corners.some((corner) => corner.dot(normal) < to - 1e-6)) continue;
      gap = to - from;
      found = { normal: normal.clone(), ends: [a1, a2, b1, b2] };
    }
  }
  if (!found || gap > margin) return;
  // The middle between the closest points of the two edges.
  const [a1, a2, b1, b2] = found.ends as [Vector3, Vector3, Vector3, Vector3];
  const [d, e, f] = [a2.clone().sub(a1), b2.clone().sub(b1), a1.clone().sub(b1)];
  const [dd, ee, de] = [d.dot(d), e.dot(e), d.dot(e)];
  const s = Math.max(0, Math.min(1, (de * e.dot(f) - ee * d.dot(f)) / (dd * ee - de * de)));
  const t = Math.max(0, Math.min(1, (de * s + e.dot(f)) / ee));
  const at = d.multiplyScalar(s).add(a1).lerp(e.multiplyScalar(t).add(b1), 0.5);
  return { a, b, normal: found.normal, touches: [{ a: at.clone().sub(a.p), b: at.sub(b.p), gap }] };
}

/** Finds where two blocks touch, or are less than `margin` apart. */
export function meet(a: Block, b: Block, margin = MARGIN): Meeting | undefined {
  // The side of either that the other is furthest from.
  let gap = -Infinity;
  let [owner, other, side] = [a, b, 0];
  for (const [one, two] of [[a, b], [b, a]] as const) {
    for (let i = 0; i < one.normals.length; i++) {
      const normal = one.normals[i]!;
      const level = one.corners[one.sides[i]![0]!]!.dot(normal);
      let apart = Infinity;
      for (const corner of two.corners) {
        apart = Math.min(apart, corner.dot(normal) - level);
        // Another side is further off already.
        if (apart <= gap) break;
      }
      if (apart > margin) return;
      // Keeps to the first of two sides that are as good, so contacts don't flicker.
      if (apart > gap + (one === b ? SLOP : 0)) [gap, owner, other, side] = [apart, one, two, i];
    }
  }
  const normal = owner.normals[side]!;
  const face = owner.sides[side]!;
  // The other's side that faces it, cut down to what lies over it.
  let facing = 0;
  other.normals.forEach((candidate, i) => {
    if (candidate.dot(normal) < other.normals[facing]!.dot(normal)) facing = i;
  });
  let outline = other.sides[facing]!.map((i) => other.corners[i]!.clone());
  face.forEach((corner, i) => {
    const from = owner.corners[corner]!;
    way.subVectors(owner.corners[face[(i + 1) % face.length]!]!, from).cross(normal);
    const edge = way.dot(from);
    outline = outline.flatMap((point, j) => {
      const then = outline[(j + 1) % outline.length]!;
      const [here, there] = [point.dot(way) - edge, then.dot(way) - edge];
      const kept = here <= 0 ? [point] : [];
      if (here < 0 !== there < 0 && here !== there) kept.push(point.clone().lerp(then, here / (here - there)));
      return kept;
    });
  });
  const level = owner.corners[face[0]!]!.dot(normal);
  const touches = outline
    .map((point) => ({ point, gap: point.dot(normal) - level }))
    .filter((touch) => touch.gap <= margin)
    .map(({ point, gap }) => {
      point.addScaledVector(normal, -gap / 2);
      return { a: point.clone().sub(a.p), b: point.sub(b.p), gap };
    });
  // Neither has a side over the other's where only edges cross.
  if (!touches.length) return crossEdges(a, b, margin);
  return { a, b, normal: normal.clone().multiplyScalar(owner === a ? 1 : -1), touches };
}

// Stiffness of the contacts, from Box2D's soft step.
const [OMEGA, ZETA] = [2 * Math.PI * 60, 10];
const A1 = 2 * ZETA + H * OMEGA;
const A2 = H * OMEGA * A1;
const SOFT = 1 / (1 + A2);
const [PUSH_RATE, STIFF] = [OMEGA / A1, A2 * SOFT];
const FASTEST_PUSH = 2.5;

/** A touch while it is being settled. */
interface Pressed extends Touch {
  /** The impulses that hold it so far: along the normal, and across it from friction. */
  push: number;
  drag: Vector3;
  /** Whether it has been pushed apart at all in this step. */
  pressed: boolean;
  /** One over how easily the blocks move there, in both directions. */
  weight: number;
  weightAcross: number;
  /** How fast the blocks parted before settling, negative if they closed in. */
  parting: number;
}

/** Two blocks that touch. */
class Contact {
  readonly touches: Pressed[];
  private readonly friction: number;
  constructor(readonly a: Block, readonly b: Block, readonly normal: Vector3, touches: Touch[], before?: Contact) {
    this.friction = Math.sqrt(a.friction * b.friction);
    this.touches = touches.map((touch) => {
      const parting = this.slip(touch).dot(normal);
      // Starts from what held the same point a step ago.
      const far = (other: Touch): number => other.a.distanceToSquared(touch.a);
      const nearest = before?.touches.reduce((best, other) => (far(other) < far(best) ? other : best));
      const same = nearest && far(nearest) < 0.003 ? nearest : undefined;
      const drag = same?.drag.clone().projectOnPlane(normal) ?? new Vector3();
      return { ...touch, push: same?.push ?? 0, drag, pressed: false, parting, weight: 1 / this.give(touch, normal), weightAcross: 1 / this.giveAcross(touch) };
    });
  }

  private give({ a, b }: Touch, along: Vector3): number {
    return this.a.give(a, along) + this.b.give(b, along);
  }

  /** The most that the blocks can give in any direction across. A plank may give twice as easily one way as the other. */
  private giveAcross(touch: Touch): number {
    const { a, b, normal } = this;
    const across = new Vector3().setComponent(Math.abs(normal.x) > 0.7 ? 1 : 0, 1).projectOnPlane(normal).normalize();
    const other = new Vector3().crossVectors(normal, across);
    const twice = (a.asleep ? 0 : a.inverseMass) + (b.asleep ? 0 : b.inverseMass);
    return this.give(touch, across) + this.give(touch, other) - twice;
  }

  /** The speed of b's surface against a's. */
  private slip(touch: Touch): Vector3 {
    const { a, b } = this;
    speed.crossVectors(b.w, touch.b).add(b.v).sub(a.v);
    return speed.sub(lever.crossVectors(a.w, touch.a));
  }

  private kick(touch: Touch, impulse: Vector3): void {
    this.a.kick(touch.a, impulse, -1);
    this.b.kick(touch.b, impulse, 1);
  }

  warm(): void {
    for (const touch of this.touches) this.kick(touch, way.copy(this.normal).multiplyScalar(touch.push).add(touch.drag));
  }

  settle(pushApart: boolean): void {
    const { normal, friction } = this;
    for (const touch of this.touches) {
      const gap = touch.gap + SLOP;
      let [bias, stiff, soft] = [0, 1, 0];
      if (gap > 0) bias = gap / H;
      else if (pushApart) [bias, stiff, soft] = [Math.max(PUSH_RATE * gap, -FASTEST_PUSH), STIFF, SOFT];
      const push = Math.max(0, touch.push - touch.weight * stiff * (this.slip(touch).dot(normal) + bias) - soft * touch.push);
      this.kick(touch, way.copy(normal).multiplyScalar(push - touch.push));
      touch.push = push;
      touch.pressed ||= push > 0;
      way.copy(touch.drag);
      touch.drag.addScaledVector(this.slip(touch).projectOnPlane(normal), -touch.weightAcross).clampLength(0, friction * push);
      this.kick(touch, way.subVectors(touch.drag, way));
    }
  }

  /** Follows the gaps while the blocks move, without looking for touches again. */
  follow(): void {
    for (const touch of this.touches) touch.gap += this.slip(touch).dot(this.normal) * H;
  }

  /** Wood knocks back a fifth of a hard hit. Soft ones just stop. */
  bounce(): void {
    for (const touch of this.touches) {
      if (touch.parting > -1.2 || !touch.pressed) continue;
      const more = Math.max(-touch.push, -touch.weight * (this.slip(touch).dot(this.normal) + 0.2 * touch.parting));
      this.kick(touch, way.copy(this.normal).multiplyScalar(more));
    }
  }
}

/** Something hitting the deck or the water. */
export interface Hit {
  time: number;
  x: number;
  z: number;
  /** From 0 for a card to 1 for a beam. */
  weight: number;
}

export class Debris {
  readonly splashes: Hit[] = [];
  /** Hard landings on the deck. */
  readonly thuds: Hit[] = [];
  done = false;
  readonly fixed: Block[];
  /** Every block's place and turn after each step. */
  private readonly record: Float32Array[] = [];
  private readonly woken: Block[] = [];
  private contacts = new Map<string, Contact>();

  /** `animals` and the landing's posts are in the way and never move. */
  constructor(readonly blocks: Block[], private readonly landing: Landing, animals: Solid[]) {
    this.fixed = [...animals, ...landing.posts].flatMap(upright);
    if (landing.deck) this.fixed.push(floor(landing.deck));
    this.write();
  }

  /** Steps worked out so far. */
  get steps(): number {
    return this.record.length - 1;
  }

  private write(): void {
    this.record.push(new Float32Array(this.blocks.flatMap(({ p, q }) => [...p.toArray(), ...q.toArray()])));
  }

  /** Where a block is at a moment, or as near to it as has been worked out. */
  pose(index: number, seconds: number, p: Vector3, q: Quaternion): void {
    const step = Math.min(this.steps, Math.max(0, seconds / STEP));
    const [from, to] = [this.record[Math.floor(step)]!, this.record[Math.ceil(step)]!];
    p.fromArray(from, index * 7).lerp(next.fromArray(to, index * 7), step % 1);
    q.fromArray(from, index * 7 + 3).slerp(nextTurn.fromArray(to, index * 7 + 3), step % 1);
  }

  /** Works out one more step. */
  step(): void {
    if (this.done) return;
    const time = this.steps * STEP;
    const contacts = this.findContacts(this.blocks.filter(({ delay }) => time >= delay), time);
    const moving = this.blocks.filter((block) => time >= block.delay && !block.asleep);
    for (let i = 0; i < SUBSTEPS; i++) {
      for (const block of moving) this.pull(block, time);
      for (const contact of contacts) contact.warm();
      for (const contact of contacts) contact.settle(true);
      for (const block of moving) block.move();
      for (const contact of contacts) contact.follow();
      for (const contact of contacts) contact.settle(false);
    }
    // Several times, or a piece that lands flat would tip over the corner that comes first.
    for (let i = 0; i < 4; i++) for (const contact of contacts) contact.bounce();
    for (const block of moving) {
      block.refresh();
      const slow = time > SLOW.from && block.held && block.v.length() < SLOW.speed && block.w.length() < SLOW.spin;
      block.resting = slow ? block.resting + STEP : 0;
      if (!block.asleep) continue;
      block.v.set(0, 0, 0);
      block.w.set(0, 0, 0);
    }
    // Only now, as the contacts were worked out for blocks that don't give way.
    for (const block of this.woken.splice(0)) block.resting = 0;
    this.write();
    this.done = this.blocks.every(({ asleep }) => asleep) || time > LONGEST;
  }

  /** Gravity, air and water. */
  private pull(block: Block, time: number): void {
    const { v, w, p, half, flutter } = block;
    v.y -= GRAVITY * H;
    const flat = block.direction(block.thin, way);
    if (flutter) {
      // Air pushes against its flat side only, and rocks it.
      const against = v.dot(flat);
      v.addScaledVector(flat, -against * Math.min(1, flutter * (Math.abs(against) + 0.35) * H));
      if (!block.wet && v.lengthSq() > 1) w.addScaledVector(lever.crossVectors(flat, v), 0.35 * H * Math.sin(time * 9 + block.delay * 90));
      w.multiplyScalar(1 - 1.4 * H);
    }
    const { water, deck } = this.landing;
    const thick = half.getComponent(block.thin);
    const depth = water - p.y + thick;
    if (depth > 0 && !(deck && p.x > deck.left && p.x < deck.right && p.z > deck.back && p.z < deck.front)) {
      if (!block.wet) this.splashes.push({ time, x: p.x, z: p.z, weight: Math.min(1, block.mass) });
      block.wet = true;
      // Wood floats two thirds under, on its flat side. The thinner it is, the more the water slows it.
      const slowed = MathUtils.clamp(BUOYANT / thick, 1, 4);
      v.y += GRAVITY * H * MathUtils.clamp(1 + ((water - thick / 3 - p.y) / Math.max(thick, BUOYANT)) * 0.75, 0, 3);
      v.multiplyScalar(1 - 3.5 * slowed * H);
      w.multiplyScalar(1 - 3.5 * slowed * H);
      w.addScaledVector(lever.crossVectors(flat.multiplyScalar(Math.sign(flat.y) || 1), UP), 14 * slowed * H);
    }
    // Turns whatever stands on end towards lying flat, as real wreckage hardly ever stays standing.
    if (half.getComponent(block.long) > 0.35) {
      const length = block.direction(block.long, way);
      if (Math.abs(length.y) > 0.45) w.addScaledVector(lever.crossVectors(length, next.set(length.x, 0, length.z + 1e-4).normalize()), 20 * H);
    }
    const brake = block.resting ? 14 * H : 0;
    v.multiplyScalar(1 - brake);
    w.multiplyScalar(1 - 0.5 * H - brake).clampLength(0, 16);
  }

  private findContacts(moving: Block[], time: number): Contact[] {
    const all = [...this.blocks, ...this.fixed].map((block, i) => ({ block, i }));
    const found = new Map<string, Contact>();
    for (const block of moving) block.held = block.wet;
    moving.forEach((a) => {
      const i = this.blocks.indexOf(a);
      for (const { block: b, i: j } of all) {
        if (b.inverseMass && (j <= i || time < APART || time < b.delay)) continue;
        if (a.asleep && (b.asleep || !b.inverseMass)) continue;
        // Further for fast ones, or they would pass through thin ones between two steps.
        const margin = MARGIN + a.reach + b.reach;
        if (!near.copy(a.bounds).expandByScalar(margin).intersectsBox(b.bounds)) continue;
        const meeting = meet(a, b, margin);
        if (!meeting) continue;
        const key = `${i} ${j}`;
        const before = this.contacts.get(key);
        // Pieces of one plank interlock, so they pass through each other as they fly apart.
        if (b.inverseMass && time < UNTANGLED && !before && meeting.touches.some(({ gap }) => gap < -0.01)) continue;
        if (this.landing.deck && j === all.length - 1 && !before && a.v.y < -2.5 && a.mass > 0.08) this.thuds.push({ time, x: a.p.x, z: a.p.z, weight: Math.min(1, a.mass) });
        if (meeting.touches.some(({ gap }) => gap < MARGIN)) {
          a.held = b.held = true;
          for (const [one, other] of [[a, b], [b, a]] as const) if (one.asleep && other.reach > WAKING * STEP) this.woken.push(one);
        }
        found.set(key, new Contact(a, b, meeting.normal, meeting.touches, before));
      }
    });
    this.contacts = found;
    return [...found.values()];
  }
}

/** The corners of a flat shape's outline, counter-clockwise, without those that hardly matter. */
function outlineOf(points: [number, number][]): [number, number][] {
  type Point = [number, number];
  const turn = (o: Point, a: Point, b: Point): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (list: Point[]): Point[] => {
    const kept: Point[] = [];
    for (const point of list) {
      while (kept.length > 1 && turn(kept.at(-2)!, kept.at(-1)!, point) <= 0) kept.pop();
      kept.push(point);
    }
    return kept.slice(0, -1);
  };
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const outline = [...chain(sorted), ...chain(sorted.reverse())];
  for (;;) {
    const losses = outline.map((corner, i) => turn(outline.at(i - 1)!, corner, outline[(i + 1) % outline.length]!));
    const least = Math.min(...losses);
    if (outline.length <= 3 || (outline.length <= 7 && least > 0.006)) return outline;
    outline.splice(losses.indexOf(least), 1);
  }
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
  const long = [0, 1, 2].reduce((a, b) => (size.getComponent(b) > size.getComponent(a) ? b : a));
  const [u, v] = [(long + 1) % 3, (long + 2) % 3];
  return [box.min, box.max].map((end) => {
    const at = end.getComponent(long);
    const { min, max } = new Box3().setFromPoints(points.filter((point) => Math.abs(point.getComponent(long) - at) < size.getComponent(long) * 0.12));
    return [[min, min], [max, min], [max, max], [min, max]].map(([a, b]) =>
      new Vector3().setComponent(long, at).setComponent(u, a!.getComponent(u)).setComponent(v, b!.getComponent(v)));
  }) as Shape;
}

/** An upright post or animal: round, and pointed on top so that nothing comes to rest there. */
function upright({ x, z, radius, bottom, top }: Solid): Block[] {
  const ring = (reach: number, y: number) => Array.from({ length: 10 }, (_, i) => new Vector3(Math.cos((i / 5) * Math.PI) * reach, y, Math.sin((i / 5) * Math.PI) * reach));
  const position = new Vector3(x, 0, z);
  const shoulder = bottom + (top - bottom) * 0.72;
  return [
    new Block({ shape: [ring(radius, bottom), ring(radius, shoulder)], position, friction: 0.15 }),
    new Block({ shape: [ring(radius, shoulder), ring(radius * 0.12, top)], position, friction: 0 }),
  ];
}

/** A solid slab whose top is at height 0. */
function floor({ left, right, back, front }: NonNullable<Landing['deck']>): Block {
  const outline = (y: number) => [[left, back], [right, back], [right, front], [left, front]].map(([x, z]) => new Vector3(x, y, z));
  return new Block({ shape: [outline(-1), outline(0)] });
}
