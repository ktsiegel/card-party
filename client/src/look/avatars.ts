import {
  Bone,
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  Euler,
  Float32BufferAttribute,
  Group,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  RingGeometry,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Uint16BufferAttribute,
  Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, float, mix, modelWorldMatrix, normalWorld, positionWorld, smoothstep as smooth, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { flash, type Float, LAMPS, ON_TABLE, pastBodies, UNREFLECTED, type Vec2, type Vec3 } from './shared';

export const AVATARS = ['penguin', 'bear', 'bunny', 'dog', 'reindeer', 't-rex', 'hippo', 'sheep', 'fox'] as const;
export type AvatarName = (typeof AVATARS)[number];

/** What `Avatar.play` can do, with the names to show for them. */
export const ACTIONS = [
  { id: 'nope', label: 'Nope' },
  { id: 'yay', label: 'Yay' },
  { id: 'golf', label: 'Golf' },
  { id: 'sob', label: 'Sob' },
  { id: 'wave', label: 'Wave' },
  { id: 'hmm', label: 'Hmm' },
  { id: 'floss', label: 'Floss' },
] as const;
export type ActionId = (typeof ACTIONS)[number]['id'];

export interface Avatar {
  /** Stands on its origin, facing +z. About 2.3 units tall without ears. */
  group: Group;
  update(seconds: number): void;
  /** Starts an action at the next update, blending from whatever the avatar is doing. */
  play(action: ActionId): void;
  /** Frees its GPU memory. Call it after taking the avatar out of the scene. */
  dispose(): void;
}

/** A place on the front of some clay, or `turn` radians round from it. */
type Spot = [x: number, y: number, turn?: number];
type Point = [x: number, y: number, z: number];

/** How a part is coloured. `glow` is light of its own, for highlights in the eyes. */
interface Paint {
  color: string;
  roughness?: number;
  glow?: number;
}

const FRONT = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const INK: Paint = { color: '#120b10', roughness: 0.12 };
const NOSE: Paint = { color: '#2a1717', roughness: 0.25 };
const MOUTH: Paint = { color: '#7c1f2c', roughness: 0.6 };
const LINE: Paint = { color: '#3a1d1a', roughness: 0.7 };
const SPARKLE: Paint = { color: '#ffffff', glow: 0.95 };
const TOOTH: Paint = { color: '#fffaf0', roughness: 0.35, glow: 0.15 };
const BLUSH = '#ff8d8a';

const { smoothstep } = MathUtils;

/** Stores the paint in the vertices, so that every part of every avatar shares one material. */
function paint(geometry: BufferGeometry, { color, roughness = 0.78, glow = 0 }: Paint): BufferGeometry {
  const { r, g, b } = new Color(color);
  const count = geometry.getAttribute('position').count;
  geometry.deleteAttribute('uv');
  geometry.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  geometry.setAttribute('second', new Float32BufferAttribute(new Float32Array(count * 4), 4));
  geometry.setAttribute('finish', new Float32BufferAttribute(Array.from({ length: count }, () => [roughness, glow]).flat(), 2));
  return geometry;
}

/**
 * Gives each vertex a second color, and how much of it shows: none at 0, all at 1. The amount goes on past
 * both, so that it varies evenly and its edge, found for each pixel, is smooth however few vertices there are.
 */
function repaint(geometry: BufferGeometry, second: (point: Vector3, normal: Vector3) => [color: string, amount: number]): BufferGeometry {
  const position = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const seconds = geometry.getAttribute('second');
  for (let i = 0; i < position.count; i++) {
    const [color, amount] = second(new Vector3().fromBufferAttribute(position, i), new Vector3().fromBufferAttribute(normals, i));
    const { r, g, b } = new Color(color);
    seconds.setXYZW(i, r, g, b, amount);
  }
  return geometry;
}

/** Another color on the side that faces forward: the inside of an ear, or the sole of a foot. */
const lined = (geometry: BufferGeometry, color: string): BufferGeometry => repaint(geometry, (_, { z }) => [color, (z - 0.76) / 0.16]);

/** What a face can do. Each is a morph target of the parts it changes. */
const EXPRESSIONS = ['shut', 'joy', 'flat', 'wail', 'laugh'] as const;
type Expression = (typeof EXPRESSIONS)[number];

/** Gives part of a face other shapes, with as many vertices, for some expressions. */
function express(part: BufferGeometry, shapes: Partial<Record<Expression, BufferGeometry>> = {}): BufferGeometry {
  part.morphAttributes.position = EXPRESSIONS.map((name) => (shapes[name] ?? part).getAttribute('position').clone());
  return part;
}

/** An ellipsoid. `size` is its half-widths. */
function ball(coat: Paint, at: Point, size: Point, turn: Point = [0, 0, 0]): BufferGeometry {
  const detail = Math.round(Math.min(20, 9 + Math.max(...size) * 60));
  const geometry = new SphereGeometry(1, detail, Math.round(detail * 0.65));
  const rotation = new Quaternion().setFromEuler(new Euler(...turn));
  return paint(geometry.applyMatrix4(new Matrix4().compose(new Vector3(...at), rotation, new Vector3(...size))), coat);
}

/** A ring round the neck. */
function ring(coat: Paint, y: number, width: number, thickness: number): BufferGeometry {
  const geometry = new TorusGeometry(width, thickness, 10, 32).rotateX(Math.PI / 2).scale(1, 1.25, 0.92);
  return paint(geometry.translate(0, y, 0.01), coat);
}

/** A rounded tube through `points`, as thick as `radii` along the way. `flat` squashes it front to back. */
function limb(coat: Paint, points: Point[], radii: number[], flat = 1): BufferGeometry {
  const [ox, oy, oz] = points[0]!;
  const curve = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x - ox, y - oy, (z - oz) / flat)));
  const length = curve.getLength();
  // More rings towards the ends, to round them off.
  const ease = (t: number): number => (1 - Math.cos(t * Math.PI)) / 2;
  const even = curve.getUtoTmapping.bind(curve);
  curve.getUtoTmapping = (u, distance) => even(ease(u), distance);
  const thickest = Math.max(...radii);
  const rings = points.length * (thickest > 0.1 ? 6 : 4);
  const sides = thickest > 0.1 ? 14 : thickest > 0.03 ? 9 : 6;
  const geometry = new TubeGeometry(curve, rings, 1, sides);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const cap = Math.max(radii[0]!, radii.at(-1)!) / length;
  const radius = (t: number): number => {
    const at = t * (radii.length - 1);
    const i = Math.min(Math.floor(at), radii.length - 2);
    const end = Math.max(0, 1 - Math.min(t, 1 - t) / cap);
    return (radii[i]! + (radii[i + 1]! - radii[i]!) * ease(at - i)) * Math.sqrt(1 - end * end);
  };
  const out = new Vector3();
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const ring = Math.floor(i / (sides + 1)) / rings;
    const t = ease(ring);
    out.fromBufferAttribute(normal, i);
    point.fromBufferAttribute(position, i).addScaledVector(out, radius(t) - 1);
    const from = Math.max(0, t - 0.01);
    const to = Math.min(1, t + 0.01);
    const slope = (radius(to) - radius(from)) / ((to - from) * length);
    out.addScaledVector(curve.getTangentAt(ring), -slope).normalize();
    position.setXYZ(i, point.x, point.y, point.z);
    normal.setXYZ(i, out.x, out.y, out.z);
  }
  return paint(geometry.scale(1, 1, flat).translate(ox, oy, oz), coat);
}

/** The same part on the avatar's other side. */
function mirror(geometry: BufferGeometry): BufferGeometry {
  const copy = geometry.clone().scale(-1, 1, 1);
  // Mirroring turns the triangles inside out.
  copy.setIndex([...copy.getIndex()!.array].reverse());
  for (const shape of copy.morphAttributes.position ?? []) shape.applyMatrix4(new Matrix4().makeScale(-1, 1, 1));
  return copy;
}
const both = (geometry: BufferGeometry): BufferGeometry[] => [geometry, mirror(geometry)];

/** A lump of clay, or a dab of color on it. */
type Lump = [at: Point, size: Point];

/** Ellipsoids melted into one smooth shape, like clay. Details stick to its surface. */
class Clay {
  readonly coat: Paint;
  readonly lumps: Lump[];
  /** Soft-edged areas of other colors. */
  readonly dabs: [color: string, ...Lump][];

  constructor(coat: Paint, lumps: Lump[], dabs: [color: string, ...Lump][] = []) {
    this.coat = coat;
    this.lumps = lumps;
    this.dabs = dabs;
  }

  /** Roughly how far a point is outside the surface. */
  distance({ x, y, z }: Vector3): number {
    let total = 0;
    for (const [at, size] of this.lumps) {
      const dx = (x - at[0]) / size[0];
      const dy = (y - at[1]) / size[1];
      const dz = (z - at[2]) / size[2];
      const near = Math.hypot(dx, dy, dz);
      const slope = Math.hypot(dx / size[0], dy / size[1], dz / size[2]);
      total += Math.exp(-(near * (near - 1)) / slope / SOFTNESS);
    }
    return -SOFTNESS * Math.log(total);
  }

  /** Which way the surface faces near a point. */
  normal(point: Vector3): Vector3 {
    const slope = (x: number, y: number, z: number): number =>
      this.distance(new Vector3(x, y, z).add(point)) - this.distance(new Vector3(-x, -y, -z).add(point));
    return new Vector3(slope(0.004, 0, 0), slope(0, 0.004, 0), slope(0, 0, 0.004)).normalize();
  }

  /** The first point of the surface met from `from`. */
  hit(from: Vector3, direction: Vector3): Vector3 {
    const point = from.clone();
    for (let i = 0; i < 60; i++) {
      const step = this.distance(point) * 0.7;
      point.addScaledVector(direction, step);
      if (Math.abs(step) < 1e-5) break;
    }
    return point;
  }

  /** The surface at x, y as seen from the front, or from `turn` radians round to the side. */
  touch(x: number, y: number, turn = 0): Vector3 {
    return this.hit(new Vector3(x, y, 2.5).applyAxisAngle(UP, turn), new Vector3(0, 0, -1).applyAxisAngle(UP, turn));
  }

  /** The dab that shows most at a point, and how much. */
  private dabAt({ x, y, z }: Vector3): [color: string, amount: number] {
    let most: [string, number] = [this.coat.color, -9];
    for (const [dab, at, size] of this.dabs) {
      const amount = (1.15 - Math.hypot((x - at[0]) / size[0], (y - at[1]) / size[1], (z - at[2]) / size[2])) / 0.43;
      if (amount > most[1]) most = [dab, amount];
    }
    return most;
  }

  /** The whole shape. The first lump must see all of the surface from its center. */
  mesh(segments: number): BufferGeometry {
    const geometry = new SphereGeometry(1, segments, Math.round(segments * 0.66));
    const center = new Vector3(...this.lumps[0]![0]);
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < position.count; i++) {
      // The sphere's pole faces forward, with more rings near it, where the details are.
      const around = uv.getX(i) * Math.PI * 2;
      const back = (1 - uv.getY(i)) ** 1.25 * Math.PI;
      const out = new Vector3(-Math.cos(around) * Math.sin(back), -Math.sin(around) * Math.sin(back), Math.cos(back));
      const point = this.hit(center.clone().addScaledVector(out, 2.5), out.negate());
      const normal = this.normal(point);
      position.setXYZ(i, point.x, point.y, point.z);
      normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return repaint(paint(geometry, this.coat), (point) => this.dabAt(point));
  }

  /** Smooths the shading where another part comes out of this shape, so that it looks grown, not stuck on. */
  join(part: BufferGeometry): BufferGeometry {
    const position = part.getAttribute('position');
    const normals = part.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const point = new Vector3().fromBufferAttribute(position, i);
      const own = new Vector3().fromBufferAttribute(normals, i);
      const { x, y, z } = this.normal(point).lerp(own, smoothstep(this.distance(point), 0, 0.12)).normalize();
      normals.setXYZ(i, x, y, z);
    }
    return part;
  }

  /** The surface seen from above. */
  over(x: number, z: number): Vector3 {
    return this.hit(new Vector3(x, 2.6, z), new Vector3(0, -1, 0));
  }

  /** An oval of color lying on the shape, fading out over the outer `fade` of its width. */
  patch(color: string, x: number, y: number, width: number, height: number, { turn = 0, spin = 0, fade = 0 } = {}): BufferGeometry {
    const geometry = fade ? new RingGeometry(0, 1, 20, 4) : new RingGeometry(0, 1, 36, 3);
    geometry.scale(width, height, 1).rotateZ(spin);
    const flat = geometry.getAttribute('position').clone();
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const point = this.touch(x + position.getX(i), y + position.getY(i), turn);
      const normal = this.normal(point);
      point.addScaledVector(normal, fade ? 0.003 : 0.018);
      position.setXYZ(i, point.x, point.y, point.z);
      normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    paint(geometry, { ...this.coat, color });
    let i = 0;
    return repaint(geometry, (point) => {
      const out = new Vector3().fromBufferAttribute(flat, i++).applyAxisAngle(FRONT, -spin);
      const [dab, amount] = this.dabAt(point);
      const under = new Color(this.coat.color).lerp(new Color(dab), smoothstep(amount, 0, 1));
      return [`#${under.getHexString()}`, fade ? 0.33 + (0.67 * (Math.hypot(out.x / width, out.y / height) - 1 + fade)) / fade : 0];
    });
  }

  /** Rosy cheeks. */
  blush(x: number, y: number, turn: number, size = 0.13): BufferGeometry[] {
    return both(this.patch(BLUSH, x, y, size, size * 0.75, { turn, fade: 0.9 }));
  }

  /** An ellipsoid half sunk into the shape, lying along its surface. */
  dot(coat: Paint, x: number, y: number, size: Point, { turn = 0, spin = 0 } = {}): BufferGeometry {
    const point = this.touch(x, y, turn);
    const facing = new Quaternion().setFromUnitVectors(FRONT, this.normal(point));
    return ball(coat, [0, 0, 0], size, [0, 0, spin]).applyMatrix4(new Matrix4().compose(point, facing, new Vector3(1, 1, 1)));
  }

  /** A line or a tooth, along the surface. */
  line(coat: Paint, radii: number[], ...points: Spot[]): BufferGeometry {
    return limb(coat, points.map((point) => this.touch(...point).toArray()), radii);
  }

  /** A smile from two curves under the nose, which goes flat, or opens in a wail. */
  smile(y: number, width: number, drop: number): BufferGeometry[] {
    const curve = (...points: Spot[]) => this.line(LINE, [0.013, 0.014, 0.01], ...points);
    const smile = curve([0, y], [width * 0.25, y - drop * 0.8], [width * 0.65, y - drop], [width, y - drop * 0.3]);
    const low = y - drop * 0.7;
    const flat = curve([0, low], [width * 0.25, low], [width * 0.55, low - 0.003], [width * 0.8, low - 0.02]);
    const wail = curve([0, y], [width * 0.3, y - 0.005], [width * 0.65, y - 0.03], [width * 0.85, y - 0.08]);
    return [...both(express(smile, { flat, wail })), this.open(y - 0.09, width * 0.72, 0.09, y - drop - 0.02)];
  }

  /** An open mouth, a speck just under the surface until it wails, or laughs with a flat top. */
  open(y: number, width: number, height: number, laughAt = y): BufferGeometry {
    const hidden = ball(MOUTH, [0, 0, 0], [0.12, 0.12, 0.12]);
    // Laid along the surface, so that the face never pokes through.
    const opened = (at: number, wide: number, high: number, top = high): BufferGeometry => {
      const mouth = hidden.clone();
      const position = mouth.getAttribute('position');
      const normals = mouth.getAttribute('normal');
      for (let i = 0; i < position.count; i++) {
        const [x, up, out] = [normals.getX(i) * wide, normals.getY(i) * high, normals.getZ(i)];
        const point = this.touch(x, at + Math.min(up, top + 0.25 * Math.abs(x)));
        const normal = this.normal(point);
        point.addScaledVector(normal, 0.006 + out * 0.012);
        position.setXYZ(i, point.x, point.y, point.z);
        normals.setXYZ(i, normal.x, normal.y, normal.z);
      }
      return mouth;
    };
    const shapes = { wail: opened(y, width, height), laugh: opened(laughAt, width * 1.4, height * 1.35, 0.02) };
    const { x, y: up, z } = this.touch(0, y);
    return express(hidden.scale(0.01, 0.01, 0.01).translate(x, up, z - 0.003), shapes);
  }

  /**
   * Two shiny eyes, with highlights on the same side of both, as from one lantern. Shut or in joy they
   * become curved lines, with the highlights hidden inside.
   */
  eyes(x: number, y: number, size: number): BufferGeometry[] {
    return [-x, x].flatMap((side) => {
      const point = this.touch(side, y);
      // Turned only part of the way with the surface, so both look ahead.
      const normal = this.normal(point);
      normal.y *= 0.5;
      const facing = new Quaternion().setFromUnitVectors(FRONT, normal.lerp(FRONT, 0.35).normalize());
      const place = new Matrix4().compose(point, facing, new Vector3(size, size, size));
      const eye = (detail: number, coat: Paint, at: Point, half: Point) => {
        const shape = new SphereGeometry(1, detail, Math.round(detail * 0.6));
        return paint(shape, coat).applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion(), new Vector3(...half)));
      };
      return [
        // Brown light gathers at the bottom, opposite the highlight.
        repaint(eye(18, INK, [0, 0, 0.16], [0.88, 1.06, 0.55]), ({ x, y }) => ['#8a4a22', 0.75 * smoothstep(-y - Math.abs(x) * 0.4, 0.25, 1)]),
        eye(16, SPARKLE, [-0.27, 0.38, 0.62], [0.28, 0.3, 0.1]),
        eye(10, SPARKLE, [0.3, -0.36, 0.64], [0.13, 0.13, 0.06]),
      ].map((part, i) => {
        const open = part.getAttribute('position');
        const closed = (height: number, bend: number) => {
          const shape = part.clone();
          const moved = shape.getAttribute('position');
          for (let j = 0; j < open.count; j++) {
            const x = open.getX(j);
            if (i) moved.setXYZ(j, 0, height, 0);
            else moved.setXYZ(j, x, open.getY(j) * 0.11 + height + x * x * bend - x * Math.sign(side) * 0.18, open.getZ(j));
          }
          return shape.applyMatrix4(place);
        };
        const [shut, joy] = [closed(-0.35, 0.4), closed(0.3, -0.6)];
        return express(part.applyMatrix4(place), { shut, joy });
      });
    });
  }
}
/** The same lump on both sides. */
const sides = ([x, y, z]: Point, size: Point): Lump[] => [[[x, y, z], size], [[-x, y, z], size]];

/** How far lumps of clay melt into each other. */
const SOFTNESS = 0.07;

/** How much longer an arm can grow to reach something. Any more looks like rubber. */
const LONGEST = 1.35;

/** The same for a hand that is held against the head, which comes down to meet it instead. */
const NATURAL = 1.2;

/** How far a hand sinks into fur that it touches. */
const SUNK = 0.012;

/** How far the legs hold the body off the ground. Everything is measured from the top of them. */
const LEGS = 0.3;

interface Arm {
  shoulder: Point;
  elbow: Point;
  hand: Point;
  parts: BufferGeometry[];
  /** How much longer it can grow to reach something, if not `LONGEST`. */
  stretch?: number;
}

interface Animal {
  bodyClay: Clay;
  headClay: Clay;
  body: BufferGeometry[];
  head: BufferGeometry[];
  /** Where the eye at +x is, and its size. */
  eye: Point;
  /** The parts of the face that move, besides the eyes. */
  mouth: BufferGeometry[];
  /** The arm at +x, resting. The other is its mirror image. */
  arm: Arm;
  /** Ears, tails and ends of scarves, which trail behind when what they hang `on` moves. */
  loose: Loose[];
  manner: Manner;
  /** How far round its head it scratches, if its ears are in the way of the usual place. */
  itch?: number;
  /** How far above its eyes it clasps its hooves in a sob, with its arms over them. Dark and round, hooves on them would look like empty eyes. */
  brow?: number;
  /** Its own way to do some of the actions. */
  moves?: Partial<Record<ActionId, Action>>;
}

interface Loose {
  part: BufferGeometry;
  on: 'head' | 'chest' | 'hips';
  /** It swings about `pivot`, and `tip` is what lags. */
  pivot: Point;
  tip: Point;
  /** Radians it turns by now and then on its own, or all the time. */
  twitch?: number;
  wag?: number;
}

/** What sets one animal's acting apart from another's. 1 is ordinary, and the last three are 0 for most. */
interface Manner {
  /** How quickly it moves. */
  pace: number;
  /** How far it overshoots. */
  bounce: number;
  hop: number;
  /** How far it squashes when it lands. */
  weight: number;
  /** Rolls from side to side, steps from foot to foot, and jiggles, while it acts. */
  waddle?: number;
  step?: number;
  jiggle?: number;
}
/** A pair of ears. */
const ears = (part: BufferGeometry, [px, py, pz]: Point, [tx, ty, tz]: Point, twitch: number): Loose[] => [
  { part, on: 'head', pivot: [px, py, pz], tip: [tx, ty, tz], twitch },
  { part: mirror(part), on: 'head', pivot: [-px, py, pz], tip: [-tx, ty, tz] },
];

/** An arm that bends at the elbow, with a `paw` of another color. */
function bent(body: Clay, coat: Paint, shoulder: Point, elbow: Point, hand: Point, radii: number[], { paw = coat.color, flat = 1 } = {}): Arm {
  const arm = body.join(limb(coat, [shoulder, elbow, hand], radii, flat));
  const end = new Vector3(...hand);
  repaint(arm, (point) => [paw, (0.235 - point.distanceTo(end)) / 0.07]);
  return { shoulder, elbow, hand, parts: [arm] };
}

/** A short leg at `x`, which ends inside its foot. */
function leg(body: Clay, coat: Paint, x: number, radius: number): BufferGeometry {
  return body.join(limb(coat, [[x * 0.9, 0.2, 0], [x, 0.1 - LEGS, 0.02]], [radius, radius * 0.85]));
}

/** The height of a foot's center, so that it stands on the ground. */
const foot = (height: number): number => height - LEGS;

const ANIMALS: Record<AvatarName, () => Animal> = {
  penguin() {
    const blue: Paint = { color: '#4f82d6' };
    const navy = '#2d4fa3';
    const pale = '#cfe4ff';
    const white = '#fff7ea';
    const orange: Paint = { color: '#ff9a24', roughness: 0.45 };
    // Hardly any legs, so it is all belly down to its feet.
    const body = new Clay(
      blue,
      [[[0, 0.38, 0], [0.54, 0.6, 0.48]], [[0, 0.92, 0], [0.4, 0.32, 0.35]]],
      // A darker back, like a tailcoat.
      [[navy, [0, 0.36, -0.5], [0.42, 0.52, 0.42]]],
    );
    const head = new Clay(
      blue,
      [[[0, 1.42, 0], [0.57, 0.53, 0.51]]],
      [[navy, [0, 1.72, -0.2], [0.42, 0.34, 0.5]]],
    );
    // The face is painted white, which its blush fades into.
    const face = new Clay({ color: white }, [[[0, 1.42, 0], [0.594, 0.554, 0.534]]]);
    const beak = (y: number, width: number, height: number, length: number) =>
      limb(orange, [[0, 0, 0.42], [0, 0, 0.56], [0, -0.03, 0.5 + length]], [0.11, 0.1, 0.03]).scale(width, height, 1).translate(0, y, 0);
    const jaw = beak(1.3, 0.95, 0.5, 0.22);
    const dropped = (turn: number) => jaw.clone().translate(0, -1.3, -0.45).rotateX(turn).translate(0, 1.27, 0.45);
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(32),
        body.patch(white, 0, 0.44, 0.4, 0.52),
        ...both(ball(orange, [0.23, foot(0.075), 0.2], [0.2, 0.075, 0.27], [0, 0.3, 0])),
      ],
      head: [
        head.mesh(32),
        // Two rounds and a chin make the heart-shaped face.
        ...both(head.patch(white, 0.2, 1.45, 0.235, 0.29, { spin: -0.1 })),
        head.patch(white, 0, 1.28, 0.4, 0.25),
        // Golden patches like a king penguin's, which show from behind.
        ...both(head.patch('#ffc04d', 0, 1.25, 0.14, 0.25, { turn: 2.15, spin: 0.45, fade: 0.35 })),
        beak(1.36, 1.35, 0.72, 0.3),
        ...face.blush(0.27, 1.31, 0, 0.11),
      ],
      mouth: [
        express(jaw, { wail: dropped(0.55), laugh: dropped(0.7) }),
        head.open(1.25, 0.1, 0.075),
      ],
      eye: [0.21, 1.48, 0.108],
      arm: bent(body, blue, [0.37, 0.92, 0], [0.62, 0.72, 0.03], [0.76, 0.42, 0.09], [0.12, 0.15, 0.07], { flat: 0.5, paw: pale }),
      loose: [
        ...[limb(blue, [[0, 1.88, 0], [0.01, 2.04, 0], [0.13, 2.13, 0.02]], [0.08, 0.06, 0.02]), limb(blue, [[0, 1.88, 0], [-0.05, 1.99, 0], [-0.15, 2.03, 0.02]], [0.08, 0.05, 0.02])].map(
          (part): Loose => ({ part: head.join(part), on: 'head', pivot: [0, 1.88, 0], tip: [0, 2.13, 0] }),
        ),
        {
          part: body.join(limb({ color: navy }, [[0, 0.12, -0.34], [0, 0.05, -0.56], [0, 0.2, -0.78]], [0.16, 0.15, 0.05])),
          on: 'hips', pivot: [0, 0.12, -0.36], tip: [0, 0.2, -0.78], twitch: 0.3,
        },
      ],
      // Stiff, rocking from foot to foot.
      manner: { pace: 1.1, bounce: 0.6, hop: 0.75, weight: 0.8, waddle: 0.13, step: 0.05 },
    };
  },

  bear() {
    const fur: Paint = { color: '#8a5632' };
    const honey = '#ffdca6';
    const red: Paint = { color: '#e8503f' };
    const body = new Clay(
      fur,
      [[[0, 0.46, 0], [0.57, 0.5, 0.48]], [[0, 0.88, 0], [0.42, 0.28, 0.35]], ...sides([0.37, 0.78, 0.03], [0.17, 0.17, 0.17])],
      [[honey, [0, 0.42, 0.5], [0.36, 0.38, 0.3]]],
    );
    const head = new Clay(
      fur,
      [[[0, 1.42, 0], [0.61, 0.52, 0.5]], [[0, 1.26, 0.1], [0.54, 0.33, 0.4]], [[0, 1.27, 0.46], [0.23, 0.17, 0.17]]],
      [[honey, [0, 1.25, 0.62], [0.33, 0.24, 0.27]]],
    );
    const ear = head.join(lined(ball(fur, [0.44, 1.83, -0.02], [0.2, 0.2, 0.12], [0, 0.2, 0]), honey));
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(33),
        ...both(leg(body, fur, 0.29, 0.19)),
        ...both(repaint(ball(fur, [0.31, foot(0.11), 0.1], [0.2, 0.11, 0.27], [0, 0.25, 0]), ({ z }) => [honey, (z - 0.14) / 0.08])),
        // A neckerchief, knotted at the back.
        ring(red, 0.95, 0.42, 0.055),
        ball(red, [0, 0.93, -0.42], [0.08, 0.075, 0.06]),
      ],
      head: [
        head.mesh(43),
        head.dot(NOSE, 0, 1.36, [0.095, 0.068, 0.06]),
        ...head.blush(0, 1.27, 0.75, 0.14),
        // A cowlick.
        ...[-0.09, 0.03, 0.13].map((x) => head.join(limb(fur, [[x * 0.5, 1.88, 0.05], [x, 2.02, 0.08], [x * 1.9 + 0.04, 2.05, 0.17]], [0.07, 0.055, 0.015]))),
      ],
      mouth: head.smile(1.27, 0.12, 0.06),
      eye: [0.25, 1.48, 0.088],
      arm: bent(body, fur, [0.42, 0.82, 0.03], [0.64, 0.58, 0.08], [0.6, 0.32, 0.24], [0.14, 0.15, 0.155], { paw: honey }),
      loose: [
        ...ears(ear, [0.38, 1.7, -0.02], [0.5, 1.98, -0.02], -0.16),
        { part: ball(fur, [0, 0.24, -0.5], [0.15, 0.15, 0.13]), on: 'hips', pivot: [0, 0.24, -0.38], tip: [0, 0.24, -0.62], twitch: 0.3 },
        ...[limb(red, [[0, 0.93, -0.43], [0.13, 0.8, -0.5], [0.2, 0.66, -0.5]], [0.04, 0.08, 0.07], 0.4), limb(red, [[0, 0.93, -0.43], [-0.11, 0.78, -0.5], [-0.13, 0.62, -0.51]], [0.04, 0.08, 0.07], 0.4)].map(
          (part, i): Loose => ({ part, on: 'chest', pivot: [0, 0.93, -0.43], tip: [i ? -0.13 : 0.2, 0.64, -0.51] }),
        ),
      ],
      // Big, soft and in no hurry.
      manner: { pace: 0.88, bounce: 0.95, hop: 0.85, weight: 1.3, waddle: 0.07, jiggle: 0.6 },
    };
  },

  bunny() {
    const fur: Paint = { color: '#f7e3ea' };
    const pink = '#ff8fa6';
    const white = '#ffffff';
    const body = new Clay(
      fur,
      [
        [[0, 0.4, 0], [0.43, 0.44, 0.39]],
        [[0, 0.86, 0], [0.31, 0.28, 0.28]],
        ...sides([0.27, 0.78, 0.05], [0.13, 0.14, 0.14]),
      ],
      [[white, [0, 0.42, 0.44], [0.27, 0.36, 0.3]]],
    );
    const head = new Clay(
      fur,
      [
        [[0, 1.42, 0], [0.53, 0.49, 0.47]],
        ...sides([0.22, 1.22, 0.12], [0.31, 0.26, 0.34]),
        ...sides([0.075, 1.24, 0.42], [0.11, 0.09, 0.1]),
      ],
      [[white, [0, 1.21, 0.56], [0.23, 0.13, 0.2]]],
    );
    const upright = limb(fur, [[-0.19, 1.72, -0.05], [-0.26, 2.15, -0.06], [-0.32, 2.62, -0.04]], [0.11, 0.17, 0.1], 0.5);
    const folded = limb(
      fur,
      [[0.19, 1.72, -0.05], [0.27, 2.08, -0.06], [0.42, 2.33, -0.02], [0.62, 2.31, 0.05], [0.74, 2.05, 0.1]],
      [0.11, 0.16, 0.17, 0.155, 0.1],
      0.5,
    );
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(32),
        ...both(leg(body, fur, 0.22, 0.15)),
        // The longest feet of them all.
        ...both(ball(fur, [0.24, foot(0.09), 0.17], [0.145, 0.09, 0.33], [0, 0.2, 0])),
      ],
      head: [
        head.mesh(42),
        head.dot({ color: pink, roughness: 0.4 }, 0, 1.325, [0.06, 0.042, 0.04]),
        ...both(head.line(TOOTH, [0.026, 0.026], [0.027, 1.22], [0.027, 1.145])),
        ...head.blush(0, 1.27, 0.68, 0.15),
      ],
      mouth: head.smile(1.265, 0.09, 0.04),
      eye: [0.24, 1.46, 0.118],
      // Paws held together at the chest.
      arm: bent(body, fur, [0.28, 0.8, 0.06], [0.42, 0.62, 0.22], [0.15, 0.6, 0.45], [0.105, 0.115, 0.1], { paw: white }),
      loose: [
        { part: lined(upright, pink), on: 'head', pivot: [-0.2, 1.75, -0.05], tip: [-0.32, 2.62, -0.04], twitch: 0.14 },
        { part: lined(folded, pink), on: 'head', pivot: [0.2, 1.75, -0.05], tip: [0.5, 2.33, 0], twitch: 0 },
        { part: ball({ color: white }, [0, 0.2, -0.44], [0.17, 0.17, 0.15]), on: 'hips', pivot: [0, 0.2, -0.33], tip: [0, 0.2, -0.58], twitch: 0.5 },
      ],
      // All springs.
      manner: { pace: 1.25, bounce: 1.5, hop: 1.05, weight: 0.9 },
    };
  },

  dog() {
    const fur: Paint = { color: '#ffdca6' };
    const brown = '#94502c';
    const white = '#fffaf0';
    const body = new Clay(
      fur,
      [[[0, 0.42, 0], [0.46, 0.46, 0.41]], [[0, 0.86, 0.02], [0.36, 0.28, 0.32]], ...sides([0.31, 0.77, 0.05], [0.14, 0.15, 0.15])],
      [[white, [0, 0.55, 0.5], [0.27, 0.45, 0.34]], [brown, [0.16, 0.5, -0.46], [0.36, 0.3, 0.32]]],
    );
    const head = new Clay(
      fur,
      [
        [[0, 1.45, 0], [0.53, 0.5, 0.48]],
        [[0, 1.29, 0.4], [0.2, 0.16, 0.22]],
        ...sides([0.1, 1.23, 0.42], [0.14, 0.12, 0.18]),
      ],
      [[white, [0, 1.24, 0.6], [0.29, 0.2, 0.3]]],
    );
    const ear = head.join(
      limb({ color: brown }, [[0.28, 1.84, -0.03], [0.5, 1.82, 0.02], [0.63, 1.52, 0.08], [0.6, 1.18, 0.14]], [0.09, 0.14, 0.19, 0.14], 0.5),
    );
    const arm = bent(body, fur, [0.33, 0.8, 0.05], [0.52, 0.58, 0.1], [0.48, 0.34, 0.26], [0.12, 0.115, 0.12]);
    arm.parts.push(ball({ color: white }, [0.475, 0.31, 0.28], [0.13, 0.12, 0.13]));
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(34),
        ring({ color: '#19a7b4', roughness: 0.4 }, 0.95, 0.35, 0.055),
        ball({ color: '#ffd04a', roughness: 0.25 }, [0, 0.84, 0.4], [0.075, 0.08, 0.03], [-0.15, 0, 0]),
        ...both(leg(body, fur, 0.24, 0.16)),
        ...both(ball({ color: white }, [0.26, foot(0.1), 0.1], [0.165, 0.1, 0.24], [0, 0.2, 0])),
      ],
      head: [
        head.mesh(48),
        head.patch(brown, 0.255, 1.56, 0.175, 0.21, { spin: -0.25 }),
        // One brow is on the patch, so only the other needs color.
        head.patch(brown, -0.2, 1.71, 0.06, 0.035, { spin: 0.25, fade: 0.5 }),
        head.dot(NOSE, 0, 1.4, [0.095, 0.07, 0.065]),
        ...head.blush(0, 1.27, 0.85),
      ],
      mouth: head.smile(1.29, 0.17, 0.07),
      eye: [0.22, 1.54, 0.105],
      arm,
      loose: [
        ...ears(ear, [0.36, 1.84, 0], [0.6, 1.18, 0.14], 0.16),
        {
          part: body.join(limb({ color: brown }, [[0, 0.24, -0.36], [0.06, 0.38, -0.62], [0.2, 0.7, -0.6]], [0.1, 0.1, 0.06])),
          on: 'hips', pivot: [0, 0.24, -0.38], tip: [0.2, 0.7, -0.6], wag: 0.45,
        },
      ],
      itch: 1.02,
      // Eager, with a tail that says so.
      manner: { pace: 1.15, bounce: 1.2, hop: 1, weight: 1 },
    };
  },

  reindeer() {
    const fur: Paint = { color: '#bd8c6c' };
    const cream = '#ffe6c4';
    const antler: Paint = { color: '#ecc896', roughness: 0.6 };
    const hoof: Paint = { color: '#573426', roughness: 0.5 };
    const scarf: Paint = { color: '#35a566' };
    const body = new Clay(
      fur,
      [
        [[0, 0.42, 0], [0.42, 0.45, 0.38]],
        [[0, 0.9, 0], [0.3, 0.3, 0.28]],
        ...sides([0.27, 0.78, 0.04], [0.14, 0.15, 0.14]),
      ],
      [[cream, [0, 0.5, 0.44], [0.25, 0.42, 0.3]], [cream, [0, 0.12, -0.42], [0.26, 0.24, 0.26]]],
    );
    // A longer face than the others.
    const head = new Clay(
      fur,
      [[[0, 1.52, -0.02], [0.47, 0.45, 0.44]], [[0, 1.27, 0.2], [0.29, 0.24, 0.34]], [[0, 1.21, 0.38], [0.24, 0.17, 0.2]]],
      [[cream, [0, 1.16, 0.6], [0.33, 0.2, 0.36]]],
    );
    const ear = head.join(lined(limb(fur, [[0.36, 1.64, -0.06], [0.62, 1.66, -0.03], [0.86, 1.55, 0.02]], [0.08, 0.135, 0.05], 0.5), cream));
    const arm = bent(body, fur, [0.29, 0.8, 0.04], [0.47, 0.57, 0.08], [0.43, 0.34, 0.24], [0.11, 0.11, 0.09]);
    arm.parts.push(ball(hoof, [0.425, 0.31, 0.27], [0.105, 0.105, 0.1]));
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(34),
        ring(scarf, 0.96, 0.33, 0.085),
        ball(scarf, [0.15, 0.92, 0.34], [0.1, 0.1, 0.08]),
        ...both(leg(body, fur, 0.21, 0.13)),
        ...both(ball(hoof, [0.22, foot(0.11), 0.05], [0.15, 0.11, 0.18])),
        // A fawn's spots.
        ...[[0.14, 0.62], [0.24, 0.44], [0.03, 0.42]].map(([x, y]) => body.patch(cream, x!, y!, 0.05, 0.05, { turn: Math.PI, fade: 0.3 })),
      ],
      head: [
        head.mesh(48),
        head.dot({ color: '#ff2a20', roughness: 0.16, glow: 0.35 }, 0, 1.33, [0.115, 0.105, 0.11]),
        ...both(limb(antler, [[0.16, 1.88, -0.06], [0.25, 2.12, -0.08], [0.48, 2.28, -0.06], [0.54, 2.56, 0]], [0.065, 0.06, 0.055, 0.045])),
        ...both(limb(antler, [[0.25, 2.1, -0.08], [0.17, 2.25, -0.04], [0.18, 2.41, 0]], [0.05, 0.05, 0.042])),
        ...both(limb(antler, [[0.43, 2.24, -0.07], [0.62, 2.28, -0.04], [0.75, 2.42, 0]], [0.05, 0.05, 0.042])),
        // A tuft of hair between the antlers.
        ...[-0.08, 0, 0.08].map((x) =>
          head.join(limb(hoof, [[x * 0.6, 1.92, -0.08], [x, 1.98, 0.1], [x * 1.7, 1.87, 0.3]], [0.06, 0.06, 0.02])),
        ),
        ...head.blush(0, 1.36, 0.75),
      ],
      mouth: head.smile(1.18, 0.12, 0.055),
      eye: [0.22, 1.57, 0.105],
      arm,
      loose: [
        ...ears(ear, [0.4, 1.64, -0.05], [0.86, 1.55, 0.02], 0.2),
        // One end of the scarf in front, and the other down its back.
        { part: limb(scarf, [[0.15, 0.92, 0.36], [0.24, 0.74, 0.46], [0.25, 0.55, 0.48]], [0.06, 0.08, 0.09], 0.4), on: 'chest', pivot: [0.15, 0.92, 0.36], tip: [0.25, 0.5, 0.48] },
        { part: limb(scarf, [[-0.1, 0.96, -0.36], [-0.13, 0.76, -0.42], [-0.14, 0.52, -0.46]], [0.07, 0.09, 0.1], 0.4), on: 'chest', pivot: [-0.1, 0.96, -0.36], tip: [-0.14, 0.48, -0.46] },
        // A pale tail held up.
        { part: limb({ color: cream }, [[0, 0.22, -0.34], [0, 0.32, -0.48], [0, 0.42, -0.5]], [0.08, 0.09, 0.04]), on: 'hips', pivot: [0, 0.22, -0.34], tip: [0, 0.42, -0.5], twitch: 0.5 },
      ],
      itch: 1.2,
      brow: 0.08,
      // Light on its hooves, prancing.
      manner: { pace: 1.05, bounce: 1, hop: 0.8, weight: 0.7, step: 0.09 },
    };
  },

  't-rex'() {
    const skin: Paint = { color: '#6fc24c', roughness: 0.7 };
    const pale = '#f6f0a0';
    const dark = '#3f9140';
    const plate: Paint = { color: '#ff9d3e', roughness: 0.55 };
    const body = new Clay(
      skin,
      [
        [[0, 0.42, 0], [0.46, 0.47, 0.44]],
        [[0, 0.9, 0.02], [0.34, 0.28, 0.32]],
        ...sides([0.3, 0.14, 0.02], [0.25, 0.27, 0.3]),
        [[0.04, 0.2, -0.32], [0.25, 0.21, 0.26]],
      ],
      [[pale, [0, 0.46, 0.52], [0.27, 0.5, 0.36]], [dark, [0, 0.55, -0.46], [0.27, 0.6, 0.36]]],
    );
    const head = new Clay(
      skin,
      [
        [[0, 1.52, -0.02], [0.47, 0.42, 0.42]],
        [[0, 1.36, 0.36], [0.37, 0.22, 0.36]],
        [[0, 1.17, 0.24], [0.36, 0.17, 0.4]],
        ...sides([0.24, 1.75, 0.14], [0.16, 0.14, 0.17]),
        ...sides([0.13, 1.5, 0.56], [0.1, 0.08, 0.1]),
      ],
      [[pale, [0, 1.02, 0.36], [0.6, 0.215, 0.62]], [dark, [0, 1.62, -0.44], [0.25, 0.42, 0.4]]],
    );
    /** The mouth's height, `turn` radians round from the front. */
    const lips = {
      smile: (turn: number) => 1.235 + 0.1 * turn ** 2,
      flat: (turn: number) => 1.285 + 0.01 * turn ** 2,
      wail: (turn: number) => 1.3 - 0.09 * turn ** 2,
    };
    /** Something along the mouth, which moves with it. */
    const onLips = (make: (lip: (turn: number) => number) => BufferGeometry) =>
      express(make(lips.smile), { flat: make(lips.flat), wail: make(lips.wail) });
    /** Plates down the back: made flat to the front, then turned sideways. */
    const ridge = (...plates: [back: number, y: number, tipBack: number, tipY: number, width: number][]) =>
      plates.map(([back, y, tipBack, tipY, width]) =>
        limb(plate, [[back, y, 0], [tipBack, tipY, 0]], [width, width * 0.4], 0.45).rotateY(Math.PI / 2),
      );
    // Tiny, with two claws each. They reach for things, and get nowhere near.
    const arm = bent(body, skin, [0.31, 0.82, 0.16], [0.42, 0.72, 0.34], [0.36, 0.75, 0.5], [0.085, 0.07, 0.06]);
    arm.parts.push(...[0.33, 0.39].map((x) => ball(TOOTH, [x, 0.755, 0.505], [0.022, 0.022, 0.04])));
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(36),
        ...both(leg(body, skin, 0.3, 0.19)),
        ...both(ball(skin, [0.32, foot(0.1), 0.14], [0.19, 0.1, 0.28], [0, 0.15, 0])),
        ...both(ball(TOOTH, [0.28, foot(0.05), 0.4], [0.04, 0.04, 0.05])),
        ...both(ball(TOOTH, [0.42, foot(0.05), 0.37], [0.04, 0.04, 0.05])),
        ...ridge([0.28, 0.86, 0.46, 0.94, 0.11], [0.38, 0.6, 0.6, 0.66, 0.12], [0.5, 0.32, 0.72, 0.42, 0.1]),
      ],
      head: [
        head.mesh(48),
        ...both(head.dot(LINE, 0.12, 1.53, [0.03, 0.022, 0.012])),
        ...head.blush(0, 1.43, 0.95),
        ...ridge([0.12, 1.86, 0.18, 2.04, 0.12], [0.34, 1.7, 0.5, 1.84, 0.13], [0.42, 1.44, 0.6, 1.5, 0.12]),
      ],
      mouth: [
        onLips((lip) => {
          const turns = [-1.15, -0.8, -0.4, 0, 0.4, 0.8, 1.15];
          return head.line(LINE, [0.008, 0.016, 0.016, 0.016, 0.008], ...turns.map((turn): Spot => [0, lip(turn), turn]));
        }),
        ...[-0.75, -0.45, -0.15, 0.15, 0.45, 0.75].map((turn) =>
          onLips((lip) => head.line(TOOTH, [0.036, 0.012], [0, lip(turn) + 0.005, turn], [0, lip(turn) - 0.075, turn])),
        ),
        head.open(1.17, 0.19, 0.1, 1.17),
      ],
      eye: [0.245, 1.72, 0.105],
      arm: { ...arm, stretch: 1.1 },
      loose: [
        {
          part: body.join(limb(skin, [[0.04, 0.2, -0.35], [0.3, 0.02, -0.62], [0.68, -0.05, -0.62], [0.95, 0.12, -0.42]], [0.2, 0.17, 0.12, 0.04])),
          on: 'hips', pivot: [0.04, 0.2, -0.3], tip: [0.95, 0.12, -0.42], wag: 0.16,
        },
      ],
      // It stamps.
      manner: { pace: 1, bounce: 1.1, hop: 0.9, weight: 1.35, waddle: 0.03, step: 0.08 },
      moves: { nope: NEARLY, sob: HOWL, hmm: STRAIN, wave: WHOLE_BODY_WAVE },
    };
  },

  hippo() {
    const skin: Paint = { color: '#948ee6', roughness: 0.7 };
    const pale = '#eec3e2';
    const dark = '#6d62c4';
    const body = new Clay(
      skin,
      [
        [[0, 0.42, 0], [0.63, 0.47, 0.52]],
        [[0, 0.86, 0], [0.45, 0.28, 0.37]],
        ...sides([0.4, 0.74, 0.06], [0.18, 0.18, 0.18]),
      ],
      [[pale, [0, 0.38, 0.54], [0.4, 0.36, 0.3]]],
    );
    const head = new Clay(
      skin,
      [
        [[0, 1.44, 0], [0.46, 0.43, 0.42]],
        [[0, 1.19, 0.32], [0.5, 0.25, 0.32]],
        ...sides([0.24, 1.3, 0.42], [0.21, 0.17, 0.21]),
      ],
      [[pale, [0, 1.14, 0.62], [0.72, 0.36, 0.5]]],
    );
    const ear = head.join(lined(ball(skin, [0.38, 1.83, -0.05], [0.105, 0.125, 0.07], [0, 0, -0.5]), '#ff8fa6'));
    /** The mouth, given its height at the corners, cheeks, sides and middle. */
    const lips = ([corner, cheek, side, middle]: [number, number, number, number]) => {
      const half: Spot[] = [[0, side, 0.2], [0, cheek, 0.42], [0, corner, 0.62]];
      const other = half.map(([x, y, turn]): Spot => [x, y, -turn!]).reverse();
      return head.line(LINE, [0.008, 0.017, 0.017, 0.008], ...other, [0, middle], ...half);
    };
    const tooth = (y: number) => head.dot(TOOTH, 0.13, y, [0.042, 0.05, 0.03]);
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(36),
        ...both(leg(body, skin, 0.33, 0.21)),
        ...both(body.patch(dark, 0.24, 0.62, 0.15, 0.12, { turn: Math.PI, spin: 0.4, fade: 0.4 })),
        ...both(ball({ color: dark }, [0.34, foot(0.12), 0.07], [0.22, 0.12, 0.25])),
      ],
      head: [
        head.mesh(46),
        ...both(head.dot({ color: '#6a4a86' }, 0.17, 1.42, [0.045, 0.06, 0.02], { spin: -0.3 })),
        ...head.blush(0, 1.33, 0.62),
      ],
      mouth: [
        express(lips([1.22, 1.16, 1.125, 1.115]), { flat: lips([1.15, 1.15, 1.15, 1.15]), wail: lips([1.06, 1.13, 1.17, 1.185]) }),
        ...both(express(tooth(1.073), { flat: tooth(1.108), wail: tooth(1.143) })),
        head.open(1.07, 0.2, 0.1, 1.08),
      ],
      eye: [0.225, 1.67, 0.1],
      // Paws resting on its belly.
      arm: bent(body, skin, [0.43, 0.8, 0.06], [0.68, 0.56, 0.18], [0.44, 0.42, 0.5], [0.14, 0.155, 0.135], { paw: dark }),
      loose: [
        ...ears(ear, [0.34, 1.75, -0.05], [0.43, 1.94, -0.05], -0.35),
        { part: body.join(limb(skin, [[0, 0.34, -0.48], [0.03, 0.26, -0.64], [0.1, 0.32, -0.74]], [0.05, 0.04, 0.05])), on: 'hips', pivot: [0, 0.34, -0.48], tip: [0.1, 0.32, -0.74], wag: 0.25 },
      ],
      // Heavy: slow to start, and it shakes the dock when it lands.
      manner: { pace: 0.78, bounce: 1, hop: 0.6, weight: 1.65, waddle: 0.05, jiggle: 1 },
    };
  },

  sheep() {
    const wool: Paint = { color: '#fff4de', roughness: 0.95 };
    const shade = '#cfae98';
    const skin: Paint = { color: '#ba9084' };
    const hoof = '#4a3038';
    const pink = '#ffa3a6';
    /** Which ways the curls of wool lie: in a loose spiral, jostled so that they make no rows. */
    const curls = Array.from({ length: 64 }, (_, i) => {
      const [down, round] = [Math.sin(i * 7.1) * 0.08, Math.sin(i * 4.7) * 0.16];
      return new Vector3().setFromSphericalCoords(1, Math.acos(1 - (i + 0.5) / 32) + down, i * 2.4 + round);
    });
    /** Covers a shape in curls, with shade between them. */
    const woolly = (clay: Clay) => {
      const center = new Vector3(...clay.lumps[0]![0]);
      const geometry = clay.mesh(53);
      const position = geometry.getAttribute('position');
      const normals = geometry.getAttribute('normal');
      let i = 0;
      return repaint(geometry, (point, normal) => {
        const out = point.clone().sub(center).normalize();
        const curl = curls.reduce((a, b) => (a.distanceTo(out) < b.distanceTo(out) ? a : b));
        const across = out.sub(curl).divideScalar(0.255);
        const rim = Math.min(across.length(), 1);
        point.addScaledVector(normal, 0.06 * (1 - rim * rim) - 0.015);
        normal.addScaledVector(across, 0.9 * (1 - smoothstep(rim, 0.65, 1.05))).normalize();
        position.setXYZ(i, point.x, point.y, point.z);
        normals.setXYZ(i++, normal.x, normal.y, normal.z);
        return [shade, (rim - 0.6) / 0.6];
      });
    };
    const body = new Clay(wool, [[[0, 0.42, 0], [0.57, 0.52, 0.53]], [[0, 0.85, 0], [0.31, 0.25, 0.3]]]);
    const face = new Clay(skin, [[[0, 1.4, 0.08], [0.42, 0.42, 0.42]], [[0, 1.24, 0.34], [0.25, 0.2, 0.22]]]);
    const cap = new Clay(wool, [[[0, 1.5, -0.13], [0.56, 0.5, 0.47]]]);
    /** What hands have to stay out of: the shape with its curls. */
    const thick = ({ lumps }: Clay) => lumps.map(([at, [w, h, d]]): Lump => [at, [w + 0.02, h + 0.02, d + 0.02]]);
    // They point back a little, out of the way of a waving arm, and are darker, to tell them from it.
    const ear = lined(limb({ color: '#8a625a' }, [[0.42, 1.54, -0.1], [0.68, 1.55, -0.18], [0.9, 1.4, -0.25]], [0.08, 0.14, 0.06], 0.5), pink);
    const arm = bent(body, skin, [0.3, 0.78, 0.08], [0.575, 0.57, 0.21], [0.575, 0.35, 0.31], [0.09, 0.09, 0.08]);
    arm.parts.push(ball({ color: hoof, roughness: 0.5 }, [0.575, 0.33, 0.32], [0.105, 0.105, 0.105]));
    const tail = mergeGeometries([[0, 0.22, -0.52], [-0.08, 0.13, -0.52], [0.08, 0.13, -0.52], [0, 0.12, -0.59]].map((at) => ball(wool, at as Point, [0.09, 0.09, 0.09])));
    return {
      bodyClay: new Clay(wool, thick(body)),
      headClay: new Clay(skin, [...face.lumps, ...thick(cap)]),
      body: [
        woolly(body),
        ...both(leg(body, skin, 0.24, 0.13)),
        ...both(ball({ color: hoof, roughness: 0.5 }, [0.25, foot(0.1), 0.06], [0.15, 0.1, 0.19])),
      ],
      head: [
        face.mesh(26),
        woolly(cap),
        // A forelock.
        ...both(ball(wool, [0.15, 1.8, 0.24], [0.14, 0.13, 0.13])),
        ball(wool, [0, 1.76, 0.33], [0.13, 0.12, 0.12]),
        face.dot({ color: pink, roughness: 0.4 }, 0, 1.33, [0.07, 0.045, 0.04]),
        ...face.blush(0, 1.28, 0.7),
      ],
      mouth: face.smile(1.26, 0.1, 0.045),
      eye: [0.2, 1.47, 0.105],
      arm,
      loose: [
        ...ears(ear, [0.48, 1.54, -0.12], [0.9, 1.4, -0.25], -0.25),
        { part: tail, on: 'hips', pivot: [0, 0.16, -0.42], tip: [0, 0.14, -0.66], twitch: 0.5 },
      ],
      brow: 0.1,
      // Springy, and soft all through.
      manner: { pace: 1.05, bounce: 1.25, hop: 0.9, weight: 1.1, waddle: 0.04, jiggle: 0.8 },
    };
  },

  fox() {
    const fur: Paint = { color: '#f5792a' };
    const white = '#fff6e8';
    const dark = '#4d2a24';
    const body = new Clay(
      fur,
      [
        [[0, 0.38, 0], [0.42, 0.43, 0.38]],
        [[0, 0.86, 0], [0.31, 0.3, 0.28]],
        ...sides([0.27, 0.77, 0.04], [0.13, 0.14, 0.14]),
      ],
      [[white, [0, 0.62, 0.44], [0.26, 0.46, 0.32]]],
    );
    // Wide at the cheeks, with a slim muzzle.
    const head = new Clay(
      fur,
      [
        [[0, 1.45, 0], [0.52, 0.45, 0.45]],
        ...sides([0.33, 1.3, 0.08], [0.24, 0.18, 0.26]),
        ...sides([0.5, 1.27, 0.02], [0.14, 0.11, 0.15]),
        [[0, 1.27, 0.44], [0.14, 0.115, 0.28]],
        ...sides([0.08, 1.2, 0.41], [0.11, 0.085, 0.18]),
      ],
      [[white, [0, 1.12, 0.6], [0.26, 0.17, 0.4]], ...sides([0.36, 1.17, 0.32], [0.3, 0.19, 0.32]).map((lump): [string, ...Lump] => [white, ...lump])],
    );
    // Each ear has a smaller white one set into its front.
    const ear = mergeGeometries([
      repaint(
        head.join(limb(fur, [[0.29, 1.66, -0.04], [0.35, 1.88, -0.05], [0.41, 2.09, -0.04], [0.47, 2.32, -0.02]], [0.24, 0.2, 0.125, 0.03], 0.42)),
        ({ x, y }) => [dark, (y + x * 0.27 - 2.12) / 0.05],
      ),
      limb({ color: white }, [[0.3, 1.7, 0.02], [0.35, 1.88, 0.005], [0.4, 2.07, 0]], [0.16, 0.14, 0.04], 0.42),
    ]);
    // It leaves low, so that flossing arms pass over it, then curls up behind.
    const tail = repaint(
      body.join(limb(fur, [[0, 0.14, -0.2], [0.08, 0, -0.6], [0.3, 0.1, -0.9], [0.48, 0.42, -0.98], [0.52, 0.72, -0.95], [0.46, 1.02, -0.85]], [0.12, 0.15, 0.24, 0.27, 0.19, 0.03])),
      ({ x, y }) => [white, (y + x * 0.35 - 0.68) / 0.04],
    );
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(34),
        ...both(leg(body, { color: dark }, 0.21, 0.135)),
        ...both(ball({ color: dark }, [0.22, foot(0.095), 0.09], [0.145, 0.095, 0.22], [0, 0.2, 0])),
      ],
      head: [
        head.mesh(48),
        head.dot(NOSE, 0, 1.33, [0.07, 0.055, 0.055]),
        ...head.blush(0, 1.27, 0.75),
      ],
      // Its mouth opens higher than most, to stay on the slim muzzle.
      mouth: [...head.smile(1.245, 0.1, 0.04).slice(0, 2), head.open(1.2, 0.065, 0.08, 1.19)],
      eye: [0.22, 1.5, 0.1],
      arm: bent(body, fur, [0.29, 0.8, 0.04], [0.47, 0.57, 0.08], [0.42, 0.34, 0.24], [0.11, 0.11, 0.11], { paw: dark }),
      loose: [
        ...ears(ear, [0.31, 1.72, -0.04], [0.47, 2.32, -0.02], -0.14),
        { part: tail, on: 'hips', pivot: [0.02, 0.1, -0.35], tip: [0.46, 1.02, -0.85], wag: 0.14 },
      ],
      // Quick and light, with a tail that takes its time.
      manner: { pace: 1.2, bounce: 0.9, hop: 1.05, weight: 0.75, step: 0.04 },
    };
  },
};

function makeMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const finish: Vec2 = attribute('finish', 'vec2');
  const base: Vec3 = attribute('color', 'vec3');
  const second = attribute('second', 'vec4');
  const color = mix(base, second.rgb, smooth(0, 1, second.a)).toVar();
  material.colorNode = color;
  material.roughnessNode = finish.x;
  // The lanterns' and the fireworks' light is worked out here, not by the renderer's own lights, so that
  // it can stop at the animals' bodies, never bleach an arm close to a lantern, and wrap softly like felt.
  const facing = cameraPosition.sub(positionWorld).normalize().dot(normalWorld).clamp(0, 1);
  // Below the head, what faces inwards is where an arm meets the chest, and has no outline to light.
  const middle = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
  const inwards = normalWorld.xz.dot(middle.xz.sub(positionWorld.xz).normalize());
  const height = positionWorld.y.div(modelWorldMatrix.mul(vec4(0, 1, 0, 0)).length());
  const tucked = smooth(0.05, 0.5, inwards).mul(smooth(1.35, 1.1, height));
  const edge = smooth(0.32, 0.95, facing.oneMinus()).mul(tucked.oneMinus());
  /** Light from one side: broad on what faces it, and a rim on the outline of that side only. */
  const broad = (way: Vec3): Float => normalWorld.dot(way).mul(0.68).add(0.32).clamp(0, 1).pow(1.5);
  const rim = (way: Vec3): Float => edge.mul(smooth(-0.35, 0.3, normalWorld.dot(way)));
  const up = normalWorld.y.mul(0.5).add(0.5);
  const sky = mix(vec3(0.03, 0.036, 0.055), vec3(0.1, 0.145, 0.2), up);
  // The moon from over the viewer's shoulder gives form to the backs, which no lantern reaches.
  const moon = vec3(0.13, 0.165, 0.23).mul(broad(vec3(0.62, 0.52, 0.59)));
  // Warm light thrown up by the table.
  const toTable = vec3(0, 0.9, 0).sub(positionWorld);
  const bounce = normalWorld.dot(toTable.normalize()).mul(0.5).add(0.5).pow(2).div(toTable.dot(toTable).mul(0.012).add(1));
  let light: Vec3 = sky.add(moon).add(vec3(1, 0.64, 0.38).mul(bounce.mul(0.4)));
  // What glances off the tips of the fur keeps the color of the light, even on blue or brown.
  let glance: Vec3 = edge.mul(up).mul(vec3(0.02, 0.035, 0.065));
  for (const { position, color: tint } of LAMPS) {
    const way = position.sub(positionWorld);
    const toward = way.normalize();
    const reach = float(1).div(way.dot(way).mul(0.05).add(1));
    const past = pastBodies(positionWorld, position);
    const outline = rim(toward).mul(reach.sqrt()).mul(past);
    light = light.add(tint.mul(broad(toward).mul(reach).mul(past).mul(2.5).add(outline.mul(1.1))));
    glance = glance.add(tint.mul(outline.mul(0.65)));
  }
  const burst = flash.color.rgb.div(flash.color.r.max(flash.color.g).max(flash.color.b).mul(0.5).add(1));
  const toBurst = flash.position.sub(positionWorld).normalize();
  light = light.add(burst.mul(broad(toBurst).mul(0.5).add(rim(toBurst).mul(2.2))));
  glance = glance.add(burst.mul(rim(toBurst).mul(1.2)));
  // However close the lantern, fur keeps its color.
  light = light.div(light.r.max(light.g).max(light.b).mul(0.32).add(1));
  // It takes the place of the fur's own color there. Added on top, warm light on blue would turn white.
  const gleam = glance.mul(color.g.mul(0.6).oneMinus());
  const lit = color.mul(light.add(finish.y));
  material.emissiveNode = lit.mul(gleam.r.max(gleam.g).max(gleam.b).mul(1.5).oneMinus().clamp(0, 1)).add(gleam);
  // The lamp above and the bomb still light it as they do everything else, but more softly.
  material.colorNode = color.mul(0.5);
  // Looks up its shadow from just outside the surface, which would otherwise shade itself in stripes.
  material.receivedShadowPositionNode = positionWorld.add(normalWorld.mul(0.03));
  return material;
}
const material = makeMaterial();

/** 0 at rest, rising to 1 and back during the last `length` seconds of every `period`. */
function pulse(seconds: number, period: number, length: number): number {
  const into = (seconds % period) - (period - length);
  return into < 0 ? 0 : Math.sin((into / length) * Math.PI) ** 2;
}

/**
 * How far each part of a pose goes. Everything is 0 at rest. `shrug` brings the shoulders up and forward, with the head sunk between them,
 * `elbows` sticks them out, to show from behind, or below 0 tucks them in before the chest,
 * `akimbo` holds them as wide as they go, for hands on hips,
 * `swing` goes from -1 at the top of a golf swing through 0 at the ground to 1, `tap` lifts the toes of a foot, and `pep` brings out the manner.
 */
const CHANNELS = [
  'jump', 'squash', 'lean', 'twist', 'yaw', 'nod', 'turn', 'tilt', 'shut', 'joy', 'flat', 'wail', 'laugh', 'tears',
  'swing', 'grip', 'sway', 'lift', 'shrug', 'elbows', 'akimbo', 'hips', 'tap', 'pep',
] as const;
type Channel = (typeof CHANNELS)[number];

/** Places for a hand to go. */
type Place = 'rest' | 'hip' | 'low' | 'high' | 'wave' | 'out' | 'face' | 'chin' | 'side' | 'grip' | 'floss';

interface Pose extends Partial<Record<Channel, number>> {
  /** Where both hands go, or the one at +x and then the other. */
  hands?: Place | [Place, Place];
  /** What goes to and fro around the pose: how far, and how often a second. */
  shake?: [channel: Channel, reach: number, rate: number][];
  /** How quickly the pose is taken up. */
  speed?: number;
}

/**
 * Each action is a few poses and when to strike them. Springs carry the avatar from one to the next,
 * which overshoot a little and settle, and pick up from wherever an interrupted action had got to.
 * With reduced motion, the pose at `still` is taken up slowly and held. Only the hips still sway, gently.
 */
interface Action {
  poses: [seconds: number, pose: Pose][];
  still: number;
  end: number;
}

/** Side on, so that the club swings along the table and not into it. */
const ADDRESS: Pose = { hands: 'grip', grip: 1, yaw: 1.5, lean: 0.12, nod: 0.34 };
const FOLLOW: Pose = { hands: 'grip', grip: 1, yaw: 0.25, swing: 1, twist: 0.2, turn: 0.1, nod: -0.12, tilt: 0.14, squash: -0.05 };
/** Hands on hips, chest out. */
const AKIMBO: Pose = { hands: 'hip', akimbo: 1, flat: 1, squash: -0.05, lean: -0.08 };
/** Bowed over, with its face in its paws. */
const WEEP: Pose = {
  hands: 'face', elbows: -1, shrug: 1, squash: -0.04, nod: 0.34, lean: 0.04, shut: 1, wail: 1, tears: 1, pep: 0.3, speed: 14,
  shake: [['squash', 0.08, 2.8], ['shrug', 0.12, 2.8], ['nod', 0.07, 2.8], ['tilt', 0.1, 0.7]],
};
/** When the club comes down to the ground. */
const IMPACT = 1.45;

const MOVES: Record<ActionId, Action> = {
  nope: {
    still: 1,
    end: 2.5,
    poses: [
      [0, { hands: 'out', squash: 0.05, nod: 0.08, shut: 0.3, flat: 1 }],
      [0.2, { ...AKIMBO, nod: 0.04, shut: 0.4, speed: 15, shake: [['turn', 0.95, 1.6], ['tap', 0.4, 3.2]] }],
      [1.95, { ...AKIMBO, nod: -0.22, tilt: 0.12, shut: 1 }],
    ],
  },
  yay: {
    still: 1,
    end: 2.4,
    poses: [
      [0, { hands: 'low', squash: 0.2, nod: 0.2, lean: 0.12, joy: 0.6 }],
      [0.24, { hands: 'high', jump: 1, joy: 1, laugh: 1, nod: -0.14, speed: 17, shake: [['tilt', 0.16, 1.25]] }],
      [2, { hands: 'high', squash: 0.12, joy: 1, laugh: 1, nod: -0.1 }],
    ],
  },
  golf: {
    still: 5,
    end: 3,
    poses: [
      [0, { ...ADDRESS, speed: 9 }],
      [0.5, { ...ADDRESS, shake: [['swing', 0.07, 2.4]] }],
      [0.9, { ...ADDRESS, swing: -1, twist: -0.5, turn: 0.35, nod: 0.22, tilt: -0.08, squash: -0.04, speed: 10 }],
      [IMPACT, { ...ADDRESS, squash: 0.05, speed: 22 }],
      [IMPACT + 0.2, { ...FOLLOW, speed: 12 }],
      [2.05, { ...FOLLOW, joy: 1, laugh: 1 }],
      [2.75, { hands: 'low' }],
    ],
  },
  sob: {
    still: 1,
    end: 3,
    poses: [
      [0, { hands: 'out', squash: -0.06, nod: -0.24, flat: 1 }],
      [0.3, WEEP],
      // Peeps over its paws, to see whether anyone minds.
      [2.05, { ...WEEP, lift: -0.17, shut: 0, wail: 0.4, shake: [] }],
      [2.6, { hands: 'low', squash: -0.03, nod: -0.1, tilt: 0.1, shut: 0.6, flat: 1 }],
    ],
  },
  // Waves and scratches with the hand that the player's own seat shows best, the one away from the table.
  wave: {
    still: 1,
    end: 2.4,
    poses: [
      [0, { hands: ['rest', 'low'], squash: 0.09, tilt: -0.1 }],
      [0.18, { hands: ['rest', 'wave'], squash: -0.04, tilt: 0.2, nod: -0.06, joy: 1, laugh: 0.6, pep: 1, speed: 15, shake: [['sway', 0.24, 2.4], ['lift', 0.14, 2.4]] }],
    ],
  },
  hmm: {
    still: 1,
    end: 2.9,
    poses: [
      [0, { hands: ['rest', 'out'], squash: 0.05, nod: 0.08 }],
      [0.22, { hands: ['rest', 'chin'], elbows: 1, shrug: 0.4, nod: 0.12, lean: 0.05, tilt: 0.06, turn: -0.2, shut: 0.35, flat: 1, pep: 0.25, speed: 10, shake: [['lift', 0.03, 2.4]] }],
      // Round the outside, so that the hand never passes the brow.
      [1.3, { hands: ['rest', 'out'], nod: -0.05, flat: 1, speed: 17 }],
      [1.48, { hands: ['rest', 'side'], elbows: 1, shrug: 0.5, nod: 0.1, tilt: 0.32, turn: 0.05, flat: 1, speed: 20, shake: [['lift', 0.08, 2.7], ['tilt', 0.05, 2.7]] }],
      [2.66, { hands: ['rest', 'out'], tilt: 0.05, flat: 1, speed: 17 }],
    ],
  },
  floss: {
    still: 1,
    end: 3.1,
    poses: [
      [0, { hands: 'out', flat: 1, speed: 20 }],
      [0.12, { hands: 'floss', flat: 1, speed: 20, shake: [['hips', 0.17, 1.9], ['squash', 0.035, 3.8]] }],
    ],
  },
};

/** Nope for arms too short to reach any hips: it looks down and wriggles for them, then makes do. */
const NEARLY: Action = {
  still: 2,
  end: 3,
  poses: [
    MOVES.nope.poses[0]!,
    [0.2, { ...AKIMBO, nod: 0.36, lean: 0.06, shut: 0.3, speed: 15, shake: [['tilt', 0.13, 3.4], ['twist', 0.2, 3.4]] }],
    [0.95, MOVES.nope.poses[1]![1]],
    [2.45, MOVES.nope.poses[2]![1]],
  ],
};

/** Hmm for arms too short to scratch a head: two tries, then the head comes down to the claw, for nothing. */
const STRAIN: Action = {
  still: 1,
  end: 3.7,
  poses: [
    [0, MOVES.hmm.poses[0]![1]],
    [0.22, MOVES.hmm.poses[1]![1]],
    [0.95, { hands: ['rest', 'side'], elbows: 1, squash: -0.07, nod: -0.1, tilt: 0.22, turn: 0.2, shut: 0.7, flat: 1, speed: 16, shake: [['tilt', 0.035, 9]] }],
    [1.45, { hands: ['rest', 'low'], squash: 0.08, nod: 0.1, flat: 1 }],
    [1.65, { hands: ['rest', 'side'], elbows: 1, squash: -0.12, lean: -0.1, nod: -0.16, tilt: 0.34, turn: 0.3, shut: 1, flat: 1, speed: 18, shake: [['tilt', 0.045, 10]] }],
    [2.25, { hands: ['rest', 'side'], elbows: 1, squash: 0.1, lean: 0.16, nod: 0.42, tilt: 0.5, turn: 0.45, shut: 0.3, flat: 1, speed: 12, shake: [['tilt', 0.04, 7]] }],
    [2.95, { hands: 'low', squash: 0.13, nod: 0.3, shut: 0.55, flat: 1, speed: 8 }],
  ],
};

/** A sob for arms too short to cover any eyes: it wails at the sky, with its claws in the air. */
const HOWL: Action = {
  still: 1,
  end: 3,
  poses: [
    MOVES.sob.poses[0]!,
    [0.3, { ...WEEP, elbows: 1, shrug: 0.4, nod: -0.16, lean: -0.05 }],
    MOVES.sob.poses[3]!,
  ],
};

/** A wave from the feet up, for arms too short to show over anything. */
const WHOLE_BODY_WAVE: Action = {
  still: 1,
  end: 2.4,
  poses: [
    MOVES.wave.poses[0]!,
    [0.18, { hands: 'wave', squash: -0.1, nod: -0.1, joy: 1, laugh: 1, pep: 1, speed: 15, shake: [['tilt', 0.3, 1.9], ['twist', 0.25, 1.9], ['sway', 0.2, 3.8]] }],
  ],
};

const GROUND: Point = [0, -LEGS, 0];
const WAIST: Point = [0, 0.2, 0];
const CHEST: Point = [0, 0.3, 0];
const NECK: Point = [0, 0.95, 0];
const DROPS = 6;
/** The bones, in the order they are made. An arm has four: upper, elbow, lower and hand. Loose parts have one each. */
const [ROOT, HIPS, CHESTBONE, HEAD, FOOT, OTHER_FOOT, ARM, OTHER_ARM, CLUB, DROP] = [0, 1, 2, 3, 4, 5, 6, 10, 14, 15] as const;
const LOOSE = DROP + DROPS;

/** The shortest turn from one direction to another, or a `share` of it. */
function fold(from: Vector3, to: Vector3, share: number): Quaternion {
  return new Quaternion().slerp(new Quaternion().setFromUnitVectors(from, to), share);
}

/** Ties each vertex to up to four bones, by weight. */
function tie(part: BufferGeometry, weigh: (point: Vector3) => [bone: number, weight: number][]): BufferGeometry {
  const position = part.getAttribute('position');
  const joints = new Uint16BufferAttribute(position.count * 4, 4);
  const weights = new Float32BufferAttribute(position.count * 4, 4);
  for (let i = 0; i < position.count; i++) {
    weigh(new Vector3().fromBufferAttribute(position, i)).forEach(([bone, weight], j) => {
      joints.setComponent(i, j, bone);
      weights.setComponent(i, j, weight);
    });
  }
  part.setAttribute('skinIndex', joints);
  part.setAttribute('skinWeight', weights);
  return part;
}

/** From the hands to the middle of the club's head. */
const CLUB_LENGTH = 1.32;

/** A golf club, held at the origin and hanging down, with its toe turned up towards +z. */
function makeClub(): BufferGeometry[] {
  return [
    limb({ color: '#f2eee2', roughness: 0.3 }, [[0, 0.1, 0], [0, -CLUB_LENGTH, 0]], [0.019, 0.017]),
    limb({ color: '#b8423a' }, [[0, 0.15, 0], [0, -0.2, 0]], [0.03, 0.026]),
    limb({ color: '#ffb52e', roughness: 0.3 }, [[0, 0.03 - CLUB_LENGTH, -0.03], [0, -0.09 - CLUB_LENGTH, 0.19]], [0.045, 0.065]),
  ];
}

/** A drop with its tip up. */
function makeTear(): BufferGeometry {
  const tear = new SphereGeometry(0.07, 6, 5);
  const position = tear.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const up = Math.max(0, position.getY(i)) / 0.07;
    position.setXYZ(i, position.getX(i) * (1 - up * 0.6), position.getY(i) * (1 + up), position.getZ(i) * (1 - up * 0.6));
  }
  return paint(tear, { color: '#6cc8ff', roughness: 0.1, glow: 0.45 });
}

export function makeAvatar(name: AvatarName): Avatar {
  const animal = ANIMALS[name]();
  const { bodyClay, headClay, eye, manner, brow } = animal;
  const moves = { ...MOVES, ...animal.moves };
  const shoulder = new Vector3(...animal.arm.shoulder);
  const hand = new Vector3(...animal.arm.hand);
  const elbow = new Vector3(...animal.arm.elbow);
  const upper = elbow.clone().sub(shoulder);
  const lower = hand.clone().sub(elbow);
  const upperWay = upper.clone().normalize();
  const lowerWay = lower.clone().normalize();
  const crease = upperWay.clone().add(lowerWay).normalize();
  /** The shoulder gives way a little into the chest, and the elbow bends smoothly. */
  const tieArm = (part: BufferGeometry, side: number, first: number) =>
    tie(part, (point) => {
      point.x *= side;
      const free = smoothstep(point.clone().sub(shoulder).dot(upperWay), -0.1, 0.1);
      const held = 1 - smoothstep(point.distanceTo(hand), 0.12, 0.2);
      const past = point.sub(elbow).dot(crease);
      const bending = (1 - smoothstep(Math.abs(past), 0, 0.17)) * (1 - held);
      return [[CHESTBONE, 1 - free], [first + 1, free * bending], [first + 3, free * held], [first + (past > 0 ? 2 : 0), free * (1 - bending - held)]];
    });

  // One mesh and one skeleton for everything but the face.
  const skin = mergeGeometries([
    ...animal.body.map((part, i) =>
      tie(part, ({ x, y }) => {
        const legs = 1 - smoothstep(y, 0.05 - LEGS, 0.05);
        const top = smoothstep(y, 0.2, 0.7);
        // The first part is the trunk, and stays down when the feet lift.
        return [[i ? (x > 0 ? FOOT : OTHER_FOOT) : ROOT, legs], [HIPS, 1 - legs - top], [CHESTBONE, top]];
      }),
    ),
    ...animal.arm.parts.map((part) => tieArm(mirror(part), -1, OTHER_ARM)),
    ...animal.arm.parts.map((part) => tieArm(part, 1, ARM)),
    ...animal.head.map((part) => tie(part, () => [[HEAD, 1]])),
    ...animal.loose.map(({ part, on, pivot, tip }, i) => {
      const parent = { head: HEAD, chest: CHESTBONE, hips: HIPS }[on];
      const from = new Vector3(...pivot);
      const line = new Vector3(...tip).sub(from);
      return tie(part, (point) => {
        const along = smoothstep(point.sub(from).dot(line) / line.lengthSq(), -0.1, 0.35);
        return [[LOOSE + i, along], [parent, 1 - along]];
      });
    }),
    ...makeClub().map((part) => tie(part, () => [[CLUB, 1]])),
    ...Array.from({ length: DROPS }, (_, i) => tie(makeTear(), () => [[DROP + i, 1]])),
  ]);

  const bones: Bone[] = [];
  const inverses: Matrix4[] = [];
  /** A bone at `pivot`. Its parts are made in place, or for props around the origin. */
  const bone = (pivot: Point, parent?: Bone, parentPivot = pivot, made = pivot): Bone => {
    const next = new Bone();
    next.position.set(...pivot).sub(new Vector3(...parentPivot));
    parent?.add(next);
    bones.push(next);
    inverses.push(new Matrix4().makeTranslation(-made[0], -made[1], -made[2]));
    return next;
  };
  const root = bone(GROUND);
  const hips = bone(WAIST, root, GROUND);
  const chest = bone(CHEST, root, GROUND);
  const head = bone(NECK, chest, CHEST);
  const feet = [1, -1].map((side) => bone([side * 0.25, 0.1 - LEGS, 0], root, GROUND));
  const arms = [1, -1].map((side) => {
    const flip = (line: Vector3): Vector3 => line.clone().setX(line.x * side);
    const middle = upperWay.clone().add(lowerWay);
    const ways = { upper: flip(upperWay), lower: flip(lowerWay) };
    const parts = [upper, middle, lower, lower].map((line, i) => ({
      bone: bone(CHEST, chest, CHEST),
      length: line.length(),
      bend: Math.min(i / 2, 1),
      // Which way it lies at rest, before the elbow bends.
      turn: fold(ways.upper, ways.lower, Math.min(i / 2, 1)).invert().multiply(new Quaternion().setFromUnitVectors(UP, flip(line).normalize())),
    }));
    /** Lays the arm along points measured on the resting chest at +x, stretching it to fit. */
    const lay = (bend: Vector3, end: Vector3, from = shoulder, larger = 1): void => {
      const lines = [bend.clone().sub(from), middle, end.clone().sub(bend), lower];
      const [down, on] = [flip(lines[0]!).normalize(), flip(lines[2]!).normalize()];
      const swung = fold(ways.upper, down, 1);
      parts.forEach(({ bone, length, bend: share, turn }, i) => {
        const longer = lines[i]!.length() / length;
        const wider = 1 + (longer - 1) * 0.12;
        bone.position.copy(flip([from, bend, bend, end][i]!)).sub(new Vector3(...CHEST));
        bone.quaternion.copy(fold(down, on, share)).multiply(swung).multiply(turn);
        bone.scale.set(wider, longer, wider).multiplyScalar(i === 3 ? larger : 1);
      });
    };
    lay(elbow, hand);
    parts.forEach(({ bone }, i) => {
      bone.updateMatrix();
      inverses[inverses.length - parts.length + i] = new Matrix4().makeTranslation(...CHEST).multiply(bone.matrix).invert();
    });
    const still = parts[3]!.bone.quaternion.clone().invert();
    /** How the hand is turned from the way it rests. */
    const lying = (): Quaternion => parts[3]!.bone.quaternion.clone().multiply(still);
    return { side, lay, lying, spot: 'chin' as Spot, press: 0, bend: elbow.clone(), end: new Vector3(), hand: hand.clone().setX(hand.x * side) };
  });
  const club = bone(CHEST, chest, CHEST, [0, 0, 0]);
  const drops = Array.from({ length: DROPS }, () => bone(NECK, head, NECK, [0, 0, 0]));
  const loose = animal.loose.map(({ on, pivot, tip, twitch = 0, wag = 0 }) => {
    const [parent, from] = { head: [head, NECK], chest: [chest, CHEST], hips: [hips, WAIST] }[on] as [Bone, Point];
    const pivotAt = new Vector3(...pivot).sub(new Vector3(...from));
    const line = new Vector3(...tip).sub(new Vector3(...pivot));
    return { on, bone: bone(pivot, parent, from), pivotAt, line, twitch, wag, aim: new Vector3(), at: new Vector3(NaN), speed: new Vector3() };
  });

  const group = new Group();
  const body = new SkinnedMesh(skin, material);
  body.add(root);
  body.bind(new Skeleton(bones, inverses), new Matrix4());
  body.frustumCulled = false;
  const face = new Mesh(mergeGeometries([...headClay.eyes(...eye), ...animal.mouth]), material);
  face.position.set(-NECK[0], -NECK[1], -NECK[2]);
  head.add(face);
  group.add(body);
  body.castShadow = true;
  for (const mesh of [body, face]) {
    mesh.receiveShadow = true;
    mesh.layers.set(UNREFLECTED);
    mesh.layers.enable(ON_TABLE);
  }

  const neck = new Vector3(...NECK);
  /** Carries a point on the resting head to where the head is now. */
  const onHead = (point: Vector3): Vector3 => point.clone().sub(neck).applyQuaternion(head.quaternion).add(head.position).add(new Vector3(...CHEST));
  /** And back. */
  const offHead = (point: Vector3): Vector3 => point.clone().sub(head.position).sub(new Vector3(...CHEST)).applyQuaternion(head.quaternion.clone().invert()).add(neck);
  const belly = bodyClay.touch(0, 0.6).z;
  /** Where hands touch the resting head, for the one at +x. They stroke it as they `lift`. */
  const stroke = (): number => MathUtils.clamp(now('lift'), -0.2, 0.08);
  const spots = {
    face: () => headClay.touch(brow ? 0.03 : eye[0] * 0.78, eye[1] + (brow ?? 0.065) + stroke()),
    chin: () => headClay.hit(new Vector3(0.1, 0.55 + stroke(), 1.1), new Vector3(0, 0.62, -0.78)),
    // Beside the eyes, where a hand gets to without a longer arm, and shows from both the front and behind.
    side: () => headClay.touch(0, Math.min(eye[1], 1.6) + stroke(), animal.itch ?? 1.42),
  };
  type Spot = keyof typeof spots;
  /** How far a hand goes on past its bone, and so how far off the hip that has to be for the two to touch. */
  let fist = 0;
  for (const part of animal.arm.parts) {
    const points = part.getAttribute('position');
    for (let i = 0; i < points.count; i++) fist = Math.max(fist, new Vector3().fromBufferAttribute(points, i).sub(hand).dot(lowerWay) - 0.03);
  }
  // At the side, a little to the front.
  const onHip = bodyClay.touch(0, 0.4, 1.4);
  onHip.addScaledVector(bodyClay.normal(onHip), fist);
  // Flossing arms go round the body, wherever it is widest.
  const girth = { side: bodyClay.touch(0, 0.4, Math.PI / 2).x + 0.2, front: belly + 0.2, back: 0.2 - bodyClay.touch(0, 0.4, Math.PI).z };
  /** Where the arms are in their swing from one side, -1, to the other, and which passes in front. */
  let beat = 0;
  const inFront = { 1: 1, [-1]: -1 };
  const nearHead = (spot: Spot): Vector3 => {
    const point = spots[spot]();
    return point.addScaledVector(headClay.normal(point), 0.1);
  };
  /** For the hand at +x. The other's is its mirror image, but for `side`, which keeps the two from colliding. */
  const places: Record<Place, (side: number) => Vector3> = {
    rest: () => hand.clone(),
    hip: () => onHip.clone(),
    low: () => new Vector3(shoulder.x + 0.32, 0.45, 0.25),
    high: () => new Vector3(shoulder.x + 0.82, 1.6, 0.32),
    // Out to the side, clear of the widest head and ears.
    wave: () => new Vector3(shoulder.x + 0.95, 1.42, 0.12),
    out: () => new Vector3(shoulder.x + 0.5, 0.95, 0.3),
    face: () => nearHead('face'),
    chin: () => nearHead('chin'),
    side: () => nearHead('side'),
    // Low in front of the belly at the ground, and up beside the shoulder at both ends, one hand above the other.
    grip: (side) => {
      const swing = now('swing');
      return new Vector3((0.62 - 0.2 * Math.max(0, swing)) * Math.sin(swing * 1.5) * side + 0.03, 0.6 + 0.5 * swing ** 2 + 0.05 * side, belly + 0.15 - 0.12 * swing ** 2 - 0.25 * Math.max(0, swing));
    },
    floss: (side) => {
      const round = ((1 - beat * side) / 2) * 2.3;
      const way = inFront[side as 1 | -1];
      // Low past the body, and flung up at each side, to show over the cards.
      const out = Math.cos(round) * (girth.side + 0.16 * beat ** 2);
      return new Vector3(out, 0.45 + 0.5 * beat ** 2, Math.sin(round) * (way > 0 ? girth.front : -girth.back));
    },
  };
  const placeHand = (place: Place, side: number): Vector3 => {
    const point = places[place](side);
    point.x *= side;
    return place in spots ? onHead(point) : point;
  };
  /** Points all over the hand at +x, from its bone. */
  const paw: Vector3[] = [];
  for (const part of animal.arm.parts) {
    const points = part.getAttribute('position');
    for (let i = 0; i < points.count; i += 3) {
      const point = new Vector3().fromBufferAttribute(points, i).sub(hand);
      if (point.length() < 0.17) paw.push(point);
    }
  }
  const middleOfPaw = paw.reduce((sum, each) => sum.add(each), new Vector3()).divideScalar(paw.length);
  /** How far the elbows are tucked in, for a sob. */
  const tucked = (): number => MathUtils.clamp(-now('elbows'), 0, 1);
  /** Paws over eyes are a little larger, to cover them. */
  const larger = (): number => 1 + (brow ? 0 : 0.15) * tucked();
  /** Where an arm's bone has to be for the middle of its paw, as it lies now, to rest on a spot. */
  const against = (spot: Spot, { side, lying }: (typeof arms)[number]): Vector3 => {
    const point = spots[spot]();
    point.x *= side;
    const normal = headClay.normal(point);
    const turn = head.quaternion.clone().invert().multiply(lying());
    const laid = (each: Vector3): Vector3 => each.clone().setX(each.x * side).applyQuaternion(turn).multiplyScalar(larger());
    point.sub(laid(middleOfPaw).projectOnPlane(normal));
    const around = paw.map((each) => laid(each).add(point));
    for (let i = 0; i < 3; i++) {
      const off = -SUNK - Math.min(...around.map((each) => headClay.distance(each)));
      for (const each of [point, ...around]) each.addScaledVector(normal, off);
    }
    return onHead(point);
  };

  // The springs: the channels, then each hand's place on the resting chest.
  const at = new Float64Array(CHANNELS.length + 6);
  const speed = new Float64Array(at.length);
  const goal = new Float64Array(at.length);
  const handSlot = (i: number): number => CHANNELS.length + i * 3;
  const now = (channel: Channel): number => at[CHANNELS.indexOf(channel)]!;
  arms.forEach(({ side }, i) => placeHand('rest', side).toArray(at, handSlot(i)));

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // Each animal keeps its own time, so they don't blink together.
  const offset = AVATARS.indexOf(name) * 7.3;
  const tempo = (1 + manner.pace) / 2;
  const damping = 1.25 / Math.sqrt(manner.bounce);
  let action: Action | undefined;
  let elapsed = 0;
  let hops = 0;
  let stride = 0;
  let wagged = 0;
  /** The belly's wobble, which lags behind the squash, and its speed. */
  let wobbled = 0;
  let wobbling = 0;
  /** The size of the club, which pops in and out. */
  let clubSize = 0;
  let clock: number | undefined;

  function step(delta: number): void {
    let pose: Pose = {};
    let since = 0;
    if (action && elapsed < action.end) {
      const entry = calm.matches ? action.poses[action.still]! : action.poses.findLast(([time]) => time <= elapsed)!;
      since = elapsed - entry[0];
      pose = entry[1];
    }
    const gentle = calm.matches ? 0.5 : 1;
    const wave = (rate: number): number => Math.sin(since * rate * Math.PI * 2 * (calm.matches ? 0.25 : 1));
    CHANNELS.forEach((channel, i) => (goal[i] = pose[channel] ?? 0));
    if (calm.matches) goal[CHANNELS.indexOf('jump')] = goal[CHANNELS.indexOf('pep')] = 0;
    for (const [channel, reach, rate] of pose.shake ?? []) {
      if (channel === 'hips') {
        beat = -wave(rate) * gentle;
        // Every third swing the arms trade places, each while it is out at its own side.
        const trade = Math.floor((since * rate * 2) / 3) % 2 ? -1 : 1;
        if (beat > 0.6) inFront[1] = trade;
        if (beat < -0.6) inFront[-1] = -trade;
      } else if (calm.matches) continue;
      goal[CHANNELS.indexOf(channel)]! += reach * wave(rate) * gentle;
    }
    arms.forEach((arm, i) => {
      const { side } = arm;
      const place = typeof pose.hands === 'object' ? pose.hands[i]! : (pose.hands ?? 'rest');
      const target = placeHand(place, side);
      const pressed = place in spots;
      if (pressed) arm.spot = place as Spot;
      arm.press += (+pressed - arm.press) * (1 - Math.exp(-delta * (calm.matches ? 4 : 14)));
      if (!pressed && place !== 'rest') target.add(new Vector3(now('sway'), now('lift'), 0));
      target.toArray(goal, handSlot(i));
    });
    const pace = calm.matches ? 4.4 : (pose.speed ?? 13) * manner.pace;
    const drag = calm.matches ? 2 : damping;
    for (let i = 0; i < at.length; i++) {
      speed[i]! += ((goal[i]! - at[i]!) * pace - speed[i]! * drag) * pace * delta;
      at[i]! += speed[i]! * delta;
    }
    elapsed += delta * tempo;
    // Hops start from the ground, and one that is interrupted still lands.
    hops = now('jump') > 0.03 ? hops + delta * 2.6 * tempo : 0;
    stride += delta * 12 * tempo;
    wagged += delta * (6 + 14 * lively());
    wobbling += ((squash().total - wobbled) * 300 - wobbling * 6) * delta;
    wobbled += wobbling * delta;

    const golfing = action === moves.golf && elapsed < action.end;
    const shown = golfing && pose.grip === 1 && now('grip') > 0.9;
    clubSize += MathUtils.clamp(+shown - clubSize, -delta / 0.05, delta / 0.05);
  }

  /** How lively it is, from 0 to 1. */
  const lively = (): number => MathUtils.clamp(now('pep') + now('joy') + now('jump'), 0, 1);

  /** How high it is in a hop, from 0 to 1, and how squashed. */
  function squash(): { height: number; total: number } {
    const jump = Math.max(0, now('jump'));
    const height = jump * 4 * (hops % 1) * (1 - (hops % 1));
    const landing = jump * 0.2 * manner.weight * (1 - 4 * (hops % 1) * (1 - (hops % 1))) ** 3;
    return { height, total: now('squash') + landing - 0.03 * height };
  }

  /** Moves a hand out of the body and head, but not from where it rests. */
  function clear(point: Vector3, side: number): Vector3 {
    const gap = MathUtils.lerp(0.11, fist, MathUtils.clamp(now('akimbo'), 0, 1)) * smoothstep(point.distanceTo(placeHand('rest', side)), 0.02, 0.25);
    if (!gap) return point;
    point.addScaledVector(bodyClay.normal(point), Math.max(0, gap - bodyClay.distance(point)));
    const still = offHead(point);
    const inside = gap - headClay.distance(still);
    return inside > 0 ? onHead(still.addScaledVector(headClay.normal(still), inside)) : point;
  }

  /** Bends an arm so its hand is at `target`, or as near as it can stretch. */
  function reach(arm: (typeof arms)[number], target: Vector3, delta: number): void {
    // Worked out for the arm at +x.
    const shrug = now('shrug');
    const from = shoulder.clone().add(new Vector3(0.03, 0.13, 0.27).multiplyScalar(shrug));
    const line = target.clone().setX(target.x * arm.side).sub(from);
    const [a, b] = [upper.length(), lower.length()];
    const { press } = arm;
    const longest = animal.arm.stretch ?? LONGEST;
    const stretch = MathUtils.lerp(longest, Math.min(longest, NATURAL), Math.min(1, press * 4));
    const wanted = line.length() / (a + b) / 0.98;
    // Elbows go out to the side, or in, only as far as the hand has left its rest.
    const elbows = MathUtils.clamp(now('elbows'), -1, 1);
    const out = Math.abs(elbows) * smoothstep(target.distanceTo(placeHand('rest', arm.side)), 0.05, 0.3);
    const longer = MathUtils.clamp(wanted, elbows < 0 ? MathUtils.lerp(1, stretch, out) : 1, stretch);
    const length = MathUtils.clamp(line.length() / longer, Math.abs(a - b) + 0.01, (a + b) * 0.995);
    line.normalize();
    const forward = (a * a - b * b + length * length) / (2 * length);
    /** The part of a direction that is square to the line from shoulder to hand. */
    const square = (way: Vector3): Vector3 => way.addScaledVector(line, -way.dot(line)).normalize();
    // In front of a bowed head, they go round its cheeks.
    const cheek = offHead(line.clone().multiplyScalar(forward).add(from));
    const way = square(elbows > 0 ? new Vector3(0.8, -0.6, 0.1) : headClay.normal(cheek).applyQuaternion(head.quaternion));
    const bend = square(square(upper.clone()).lerp(way, out));
    const middle = line.clone().multiplyScalar(forward).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - forward * forward)));
    middle.multiplyScalar(longer).add(from);
    const end = line.multiplyScalar(length * longer).add(from);
    // For a hand on a hip it is far enough out to leave a gap beside the body, or as far as a short arm goes.
    const akimbo = MathUtils.clamp(now('akimbo'), 0, 1);
    const wide = new Vector3(target.x * arm.side + 0.46, 0.7, -0.08).sub(from).clampLength(0, a * stretch * 1.1).add(from);
    middle.lerp(wide, akimbo);
    // An arm swinging past the belly bends round it.
    const buried = 0.13 - bodyClay.distance(middle);
    if (buried > 0) middle.addScaledVector(bodyClay.normal(middle), buried * smoothstep(Math.abs(now('hips')) + press, 0, 0.05));
    // An arm far too short flails beside whatever it can't get to.
    const short = Math.max(out, akimbo) * smoothstep(wanted / stretch, 1, 1.2);
    end.x += (0.2 + 0.15 * press) * short;
    end.y += 0.1 * short * Math.sin((clock ?? 0) * 24 + arm.side);
    // The elbow lags a little, which hides the moment an arm passes straight and bends the other way.
    arm.bend.lerp(middle, 1 - Math.exp(-delta * 18));
    if (press > 0.001) arm.bend.sub(from).clampLength(0, (a * stretch) / Math.min(1, press * 4)).add(from);
    end.sub(arm.bend).clampLength(0, b * stretch).add(arm.bend);
    arm.lay(arm.bend, end, from, larger());
    arm.end.copy(end).setX(end.x * arm.side);
  }

  /** Swings the loose parts. Each has a weight at its tip on a spring, which is left behind when its rest place moves. */
  function follow(delta: number, steps: number, flick: number, moving: number): void {
    for (const each of [root, hips, chest, head]) each.updateMatrix();
    const upper = root.matrix.clone().multiply(chest.matrix);
    const parents = { hips: root.matrix.clone().multiply(hips.matrix), chest: upper, head: upper.clone().multiply(head.matrix) };
    for (const { on, bone, pivotAt, line, twitch, wag, aim, at, speed } of loose) {
      const parent = parents[on];
      const turn = twitch * flick + wag * (0.35 + 0.65 * lively()) * Math.sin(wagged) * moving;
      const rest = line.clone().applyAxisAngle(on === 'hips' ? UP : FRONT, turn).add(pivotAt).applyMatrix4(parent);
      if (Number.isNaN(at.x)) at.copy(aim.copy(rest));
      const goal = aim.clone();
      for (let i = 1; i <= steps; i++) {
        goal.lerpVectors(aim, rest, i / steps);
        // As a pendulum, the longer the slower.
        speed.addScaledVector(goal.sub(at), (60 / line.length()) * (delta / steps)).multiplyScalar(Math.exp((-4.5 * delta) / steps));
        at.addScaledVector(speed, delta / steps);
      }
      aim.copy(rest);
      // Never far enough round to flip over.
      at.sub(rest).clampLength(0, line.length() * 0.6).add(rest);
      if (on === 'hips') at.y = Math.max(at.y, rest.y - 0.02);
      const now = at.clone().applyMatrix4(parent.clone().invert()).sub(pivotAt);
      const swing = new Quaternion().setFromUnitVectors(line.clone().normalize(), now.normalize());
      const angle = 2 * Math.acos(Math.min(1, swing.w));
      bone.quaternion.identity().slerp(swing, angle > 0.001 ? (0.6 * Math.tanh(angle / 0.6)) / angle : 1);
    }
  }

  return {
    group,
    play(id) {
      action = moves[id];
      elapsed = 0;
    },
    update(seconds) {
      // Small steps keep the springs steady. After a pause, such as a hidden tab, there is little catching up.
      const delta = MathUtils.clamp(seconds - (clock ?? seconds), 0, 1);
      clock = seconds;
      const steps = Math.ceil(delta * 90);
      for (let i = 0; i < steps; i++) step(delta / steps);

      const t = seconds + offset;
      const moving = calm.matches ? 0 : 1;
      const breath = Math.sin(t * 1.7) * moving;
      const tilt = (pulse(t, 13, 3.2) - pulse(t + 6, 17, 3.6)) * moving;
      const flick = (pulse(t, 6.1, 0.4) + pulse(t + 0.45, 6.1, 0.4)) * moving;

      const { height, total } = squash();
      const pep = now('pep');
      const roll = (manner.waddle ?? 0) * pep * Math.sin(stride);
      root.position.y = height * 0.25 * manner.hop + Math.abs(roll) * 0.25;
      root.rotation.set(0, now('yaw'), roll);
      root.scale.set(1 + total * 0.5, 1 - total, 1 + total * 0.5);
      feet.forEach((foot, i) => {
        // Tucked up in a hop, or lifted in turn.
        const step = (manner.step ?? 0) * pep * Math.max(0, Math.sin(stride) * (i ? 1 : -1));
        const toes = i ? Math.max(0, now('tap')) : 0;
        foot.position.y = 0.1 + height * 0.12 + step + toes * 0.12;
        foot.rotation.x = height * 0.5 + step * 3 - toes;
      });
      chest.rotation.set(now('lean'), now('twist') - now('turn') * 0.2, 0);
      // Arms too short to dance leave it all to the hips.
      const swing = now('hips') * (animal.arm.stretch ? 1.7 : 1);
      hips.position.set(swing, WAIST[1] - GROUND[1] + Math.abs(swing) * 0.2, 0);
      hips.rotation.set(now('lean') * 0.4, chest.rotation.y * 0.4, swing * 1.5);
      // The shoulders and head go the other way from the hips.
      chest.position.x = -swing * 0.3;
      chest.rotation.z = -swing * 0.9;
      const jiggle = 1 + (wobbled - total) * (manner.jiggle ?? 0) * 0.5;
      hips.scale.set(jiggle, 1, jiggle);
      chest.scale.set(1 + breath * 0.008, 1 + breath * 0.012, 1 + breath * 0.014);
      const shrug = now('shrug');
      head.position.set(-swing * 0.5, NECK[1] - CHEST[1] - 0.14 * shrug - (brow ? 0.08 * tucked() : 0), 0.04 * shrug);
      head.rotation.set(
        now('nod') + (brow ? 0.24 * tucked() : 0) + Math.sin(t * 0.6) * 0.015 * moving,
        now('turn') + Math.sin(t * 0.43) * 0.05 * moving,
        now('tilt') + tilt * 0.13 - now('turn') * 0.12 + swing * 0.6 - roll * 0.6,
      );
      follow(delta, steps, flick, moving);
      const joy = MathUtils.clamp(now('joy'), 0, 1);
      const shut = Math.max(pulse(t, 4.7, 0.4), MathUtils.clamp(now('shut'), 0, 1));
      const wail = MathUtils.clamp(now('wail'), 0, 1);
      const wobble = 1 + (0.12 + 0.3 * Math.sin(t * 19)) * moving;
      const flat = MathUtils.clamp(now('flat'), 0, 1);
      const laugh = MathUtils.clamp(now('laugh'), 0, 1);
      face.morphTargetInfluences = [shut * (1 - joy), joy, flat * (1 - wail), wail * wobble, laugh * (1 - wail)];

      arms.forEach((each, i) => {
        // A top speed smooths the moment a hand slips from one side of the body to another.
        // On the club, both hands go exactly where the swing does.
        const target = new Vector3().fromArray(at, handSlot(i)).lerp(placeHand('grip', each.side), MathUtils.clamp(now('grip'), 0, 1));
        // A hand behind the body comes round its own side, not through it.
        if (each.hand.z < 0 && each.hand.y < 1.1 && target.z > 0 && each.hand.x * each.side < girth.side * 0.9) target.set(each.side * (girth.side + 0.1), each.hand.y, -0.25);
        const to = clear(target, each.side);
        if (each.press > 0.001) to.lerp(against(each.spot, each), each.press);
        each.hand.add(to.sub(each.hand).clampLength(0, 11 * delta));
        reach(each, each.hand, delta);
      });

      // The club is in the hand at -x, which leads, and one swing moves both. It reaches the ground at the bottom,
      // and lies back over a shoulder at either end.
      club.position.copy(arms[1]!.end).sub(new Vector3(...CHEST));
      chest.updateMatrix();
      const held = club.position.clone().applyMatrix4(chest.matrix);
      const swung = now('swing');
      const round = swung * 2.35;
      const across = Math.min(1, (held.y - 0.06) / CLUB_LENGTH / Math.max(0.01, Math.cos(round)));
      const away = Math.max(MathUtils.lerp(0.4, swung > 0 ? -0.5 : -0.65, smoothstep(Math.abs(swung), 0.3, 1)), Math.cos(round) > 0 ? Math.sqrt(1 - across ** 2) : -1);
      const broad = Math.sqrt(1 - away ** 2);
      const down = new Vector3(Math.sin(round) * broad, -Math.cos(round) * broad, away);
      club.quaternion.setFromUnitVectors(UP.clone().negate(), down.applyQuaternion(chest.quaternion.clone().invert()));
      club.scale.setScalar(clubSize);

      const tears = MathUtils.clamp(now('tears'), 0, 1);
      drops.forEach((drop, i) => {
        const side = i % 2 ? 1 : -1;
        // Each spurts from an eye and falls, at its own time and pace.
        const fall = (moving * t * (1.35 + 0.13 * (i % 3)) + i * 0.37) % 1;
        const [out, up] = [0.6 + 0.16 * (i % 3), 1.15 + 0.2 * ((i * 2) % 3)];
        drop.position.set(side * (eye[0] + 0.14 + fall * out), eye[1] - NECK[1] + 0.06 + fall * up - fall * fall * 2, 0.4 + fall * 0.12);
        drop.quaternion.setFromUnitVectors(UP, new Vector3(-side * out, 4 * fall - up, -0.12).normalize());
        drop.scale.setScalar(tears * Math.sqrt(Math.sin(Math.PI * fall)));
      });
    },
    dispose() {
      for (const mesh of [body, face]) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      body.skeleton.dispose();
    },
  };
}
