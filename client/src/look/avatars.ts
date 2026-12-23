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
import { attribute, cameraPosition, normalWorld, positionWorld } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ON_TABLE, UNREFLECTED, type Vec2, type Vec3 } from './shared';

export const AVATARS = ['penguin', 'bear', 'bunny', 'dog', 'reindeer', 't-rex', 'hippo'] as const;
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
  geometry.setAttribute('finish', new Float32BufferAttribute(Array.from({ length: count }, () => [roughness, glow]).flat(), 2));
  return geometry;
}

/** Changes the color of each vertex, given where it is and which way it faces. */
function repaint(geometry: BufferGeometry, change: (color: Color, point: Vector3, normal: Vector3) => void): BufferGeometry {
  const position = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const colors = geometry.getAttribute('color');
  for (let i = 0; i < position.count; i++) {
    const color = new Color(colors.getX(i), colors.getY(i), colors.getZ(i));
    change(color, new Vector3().fromBufferAttribute(position, i), new Vector3().fromBufferAttribute(normals, i));
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  return geometry;
}

/** Another color on the side that faces forward: the inside of an ear, or the sole of a foot. */
function lined(geometry: BufferGeometry, color: string): BufferGeometry {
  const lining = new Color(color);
  return repaint(geometry, (coat, _, normal) => coat.lerp(lining, smoothstep(normal.z, 0.82, 0.95)));
}

/** What a face can do. Each is a morph target of the parts it changes. */
const EXPRESSIONS = ['shut', 'joy', 'flat', 'wail'] as const;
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
  private hit(from: Vector3, direction: Vector3): Vector3 {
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

  private colorAt(point: Vector3): Color {
    const color = new Color(this.coat.color);
    for (const [dab, at, size] of this.dabs) {
      const near = Math.hypot((point.x - at[0]) / size[0], (point.y - at[1]) / size[1], (point.z - at[2]) / size[2]);
      color.lerp(new Color(dab), 1 - smoothstep(near, 0.72, 1.15));
    }
    return color;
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
    return repaint(paint(geometry, this.coat), (color, point) => color.copy(this.colorAt(point)));
  }

  /** Smooths the shading where another part comes out of this shape, so that it looks grown, not stuck on. */
  join(part: BufferGeometry): BufferGeometry {
    const position = part.getAttribute('position');
    const normals = part.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const point = new Vector3().fromBufferAttribute(position, i);
      const own = new Vector3().fromBufferAttribute(normals, i);
      const { x, y, z } = this.normal(point).lerp(own, smoothstep(this.distance(point), 0, 0.07)).normalize();
      normals.setXYZ(i, x, y, z);
    }
    return part;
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
    return repaint(geometry, (dab, point) => {
      const out = new Vector3().fromBufferAttribute(flat, i++).applyAxisAngle(FRONT, -spin);
      if (fade) dab.lerp(this.colorAt(point), smoothstep(Math.hypot(out.x / width, out.y / height), 1 - fade, 1) * 0.75 + 0.25);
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
    return [...both(express(smile, { flat, wail })), this.wail(y - 0.055, width * 0.62, 0.055)];
  }

  /** An open mouth, hidden inside the head until it wails. */
  wail(y: number, width: number, height: number): BufferGeometry {
    const wail = this.dot(MOUTH, 0, y, [width, height, 0.025]);
    const { x, y: up, z } = this.touch(0, y);
    const hidden = wail.clone().translate(-x, -up, -z).scale(0.01, 0.01, 0.01).translate(x, up, z - 0.05);
    return express(hidden, { wail });
  }

  /**
   * Two shiny eyes, with highlights on the same side of both, as from one lantern. Shut or in joy they
   * become curved lines, with the highlights hidden inside.
   */
  eyes(x: number, y: number, size: number): BufferGeometry[] {
    const shine = new Color('#8a4a22');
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
        repaint(eye(18, INK, [0, 0, 0.16], [0.88, 1.06, 0.55]), (color, { x, y }) =>
          color.lerp(shine, 0.75 * smoothstep(-y - Math.abs(x) * 0.4, 0.25, 1)),
        ),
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

/** How far the legs hold the body off the ground. Everything is measured from the top of them. */
const LEGS = 0.3;

interface Arm {
  shoulder: Point;
  elbow: Point;
  hand: Point;
  parts: BufferGeometry[];
  /** How much longer it can grow to reach something. */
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
  /** An ear that twitches now and then, by `reach` radians. Animals without one twitch their arms. */
  ear?: { part: BufferGeometry; pivot: Point; reach: number };
}

/** An arm that bends at the elbow, with a `paw` of another color. */
function bent(body: Clay, coat: Paint, shoulder: Point, elbow: Point, hand: Point, radii: number[], { paw = coat.color, flat = 1 } = {}): Arm {
  const arm = body.join(limb(coat, [shoulder, elbow, hand], radii, flat));
  const end = new Vector3(...hand);
  repaint(arm, (color, point) => color.lerp(new Color(paw), 1 - smoothstep(point.distanceTo(end), 0.17, 0.22)));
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
      [[navy, [0, 0.36, -0.5], [0.42, 0.52, 0.42]], [pale, [0, 1, -0.36], [0.34, 0.2, 0.3]]],
    );
    const head = new Clay(
      blue,
      [[[0, 1.42, 0], [0.57, 0.53, 0.51]]],
      [
        [navy, [0, 1.72, -0.2], [0.42, 0.34, 0.5]],
        // A pale nape.
        [pale, [0, 1.12, -0.44], [0.32, 0.3, 0.32]],
      ],
    );
    // The face is painted white, which its blush fades into.
    const face = new Clay({ color: white }, [[[0, 1.42, 0], [0.594, 0.554, 0.534]]]);
    const beak = (y: number, width: number, height: number, length: number) =>
      limb(orange, [[0, 0, 0.42], [0, 0, 0.56], [0, -0.03, 0.5 + length]], [0.11, 0.1, 0.03]).scale(width, height, 1).translate(0, y, 0);
    const jaw = beak(1.3, 0.95, 0.5, 0.22);
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(32),
        body.patch(white, 0, 0.44, 0.4, 0.52),
        ...both(ball(orange, [0.23, foot(0.075), 0.2], [0.2, 0.075, 0.27], [0, 0.3, 0])),
        body.join(limb({ color: navy }, [[0, 0.12, -0.34], [0, 0.05, -0.56], [0, 0.2, -0.78]], [0.16, 0.15, 0.05])),
      ],
      head: [
        head.mesh(32),
        // Two rounds and a chin make the heart-shaped face.
        ...both(head.patch(white, 0.2, 1.45, 0.235, 0.29, { spin: -0.1 })),
        head.patch(white, 0, 1.28, 0.4, 0.25),
        // Golden patches like a king penguin's, which show from behind.
        ...both(head.patch('#ffc04d', 0, 1.32, 0.13, 0.22, { turn: 2, spin: 0.2, fade: 0.35 })),
        beak(1.36, 1.35, 0.72, 0.3),
        head.join(limb(blue, [[0, 1.88, 0], [0.01, 2.04, 0], [0.13, 2.13, 0.02]], [0.08, 0.06, 0.02])),
        head.join(limb(blue, [[0, 1.88, 0], [-0.05, 1.99, 0], [-0.15, 2.03, 0.02]], [0.08, 0.05, 0.02])),
        ...face.blush(0.27, 1.31, 0, 0.11),
      ],
      mouth: [
        express(jaw, { wail: jaw.clone().translate(0, -1.3, -0.45).rotateX(0.45).translate(0, 1.27, 0.45) }),
        head.wail(1.25, 0.09, 0.06),
      ],
      eye: [0.21, 1.48, 0.108],
      arm: bent(body, blue, [0.37, 0.92, 0], [0.62, 0.72, 0.03], [0.76, 0.42, 0.09], [0.12, 0.15, 0.07], { flat: 0.5, paw: pale }),
    };
  },

  bear() {
    const fur: Paint = { color: '#81502f' };
    const honey = '#f6cf95';
    const dark = '#4f2d1c';
    const red: Paint = { color: '#e8503f' };
    const body = new Clay(
      fur,
      [[[0, 0.46, 0], [0.57, 0.5, 0.48]], [[0, 0.88, 0], [0.42, 0.28, 0.35]], ...sides([0.37, 0.78, 0.03], [0.17, 0.17, 0.17])],
      [[honey, [0, 0.42, 0.5], [0.36, 0.38, 0.3]]],
    );
    const head = new Clay(
      fur,
      [[[0, 1.42, 0], [0.61, 0.52, 0.5]], [[0, 1.26, 0.1], [0.54, 0.33, 0.4]], [[0, 1.27, 0.46], [0.23, 0.17, 0.17]]],
      [[honey, [0, 1.26, 0.62], [0.27, 0.205, 0.24]]],
    );
    const ear = head.join(lined(ball(fur, [0.44, 1.83, -0.02], [0.2, 0.2, 0.12], [0, 0.2, 0]), honey));
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(36),
        ...both(leg(body, fur, 0.29, 0.19)),
        ...both(ball({ color: dark }, [0.31, foot(0.11), 0.1], [0.2, 0.11, 0.27], [0, 0.25, 0])),
        ball(fur, [0, 0.24, -0.5], [0.15, 0.15, 0.13]),
        // A neckerchief, knotted at the back.
        ring(red, 0.95, 0.42, 0.055),
        ball(red, [0, 0.93, -0.42], [0.08, 0.075, 0.06]),
        limb(red, [[0, 0.93, -0.43], [0.13, 0.8, -0.5], [0.2, 0.66, -0.5]], [0.04, 0.08, 0.07], 0.4),
        limb(red, [[0, 0.93, -0.43], [-0.11, 0.78, -0.5], [-0.13, 0.62, -0.51]], [0.04, 0.08, 0.07], 0.4),
      ],
      head: [
        head.mesh(46),
        head.dot(NOSE, 0, 1.36, [0.095, 0.068, 0.06]),
        ...head.blush(0, 1.27, 0.75, 0.14),
        mirror(ear),
      ],
      mouth: head.smile(1.27, 0.12, 0.06),
      eye: [0.25, 1.48, 0.088],
      arm: bent(body, fur, [0.42, 0.82, 0.03], [0.64, 0.58, 0.08], [0.6, 0.32, 0.24], [0.14, 0.15, 0.155], { paw: dark }),
      ear: { part: ear, pivot: [0.38, 1.7, -0.02], reach: -0.16 },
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
        ball({ color: white }, [0, 0.2, -0.44], [0.17, 0.17, 0.15]),
      ],
      head: [
        head.mesh(42),
        lined(folded, pink),
        head.dot({ color: pink, roughness: 0.4 }, 0, 1.325, [0.06, 0.042, 0.04]),
        ...both(head.line(TOOTH, [0.026, 0.026], [0.027, 1.22], [0.027, 1.145])),
        ...head.blush(0, 1.27, 0.68, 0.15),
      ],
      mouth: head.smile(1.265, 0.09, 0.04),
      eye: [0.24, 1.46, 0.118],
      // Paws held together at the chest.
      arm: bent(body, fur, [0.28, 0.8, 0.06], [0.42, 0.62, 0.22], [0.15, 0.6, 0.45], [0.105, 0.115, 0.1], { paw: white }),
      ear: { part: lined(upright, pink), pivot: [-0.2, 1.75, -0.05], reach: 0.14 },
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
    const tongue = head.dot({ color: '#ff8b9c', roughness: 0.5, glow: 0.15 }, 0.06, 1.13, [0.055, 0.095, 0.022]);
    const arm = bent(body, fur, [0.33, 0.8, 0.05], [0.52, 0.58, 0.1], [0.48, 0.34, 0.26], [0.12, 0.115, 0.12]);
    arm.parts.push(ball({ color: white }, [0.475, 0.31, 0.28], [0.13, 0.12, 0.13]));
    return {
      bodyClay: body,
      headClay: head,
      body: [
        body.mesh(34),
        ring({ color: '#19a7b4', roughness: 0.4 }, 0.95, 0.375, 0.05),
        ball({ color: '#ffd04a', roughness: 0.25 }, [0, 0.84, 0.4], [0.075, 0.08, 0.03], [-0.15, 0, 0]),
        ...both(leg(body, fur, 0.24, 0.16)),
        ...both(ball({ color: white }, [0.26, foot(0.1), 0.1], [0.165, 0.1, 0.24], [0, 0.2, 0])),
        body.join(limb({ color: brown }, [[0, 0.24, -0.36], [0.06, 0.38, -0.62], [0.2, 0.7, -0.6]], [0.1, 0.1, 0.06])),
      ],
      head: [
        head.mesh(48),
        head.patch(brown, 0.255, 1.56, 0.175, 0.21, { spin: -0.25 }),
        // One brow is on the patch, so only the other needs color.
        head.patch(brown, -0.2, 1.71, 0.06, 0.035, { spin: 0.25, fade: 0.5 }),
        head.dot(NOSE, 0, 1.4, [0.095, 0.07, 0.065]),
        ...head.blush(0, 1.27, 0.85),
        mirror(ear),
      ],
      mouth: [
        ...head.smile(1.29, 0.17, 0.07),
        express(tongue, { flat: tongue.clone().translate(0, 0, -0.12), wail: tongue.clone().translate(-0.06, 0.02, -0.02) }),
      ],
      eye: [0.22, 1.54, 0.105],
      arm,
      ear: { part: ear, pivot: [0.36, 1.84, 0], reach: 0.16 },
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
        limb(scarf, [[0.15, 0.92, 0.36], [0.24, 0.74, 0.46], [0.25, 0.55, 0.48]], [0.06, 0.08, 0.09], 0.4),
        // The other end hangs down its back.
        limb(scarf, [[-0.1, 0.96, -0.36], [-0.13, 0.76, -0.42], [-0.14, 0.52, -0.46]], [0.07, 0.09, 0.1], 0.4),
        ...both(leg(body, fur, 0.21, 0.13)),
        ...both(ball(hoof, [0.22, foot(0.11), 0.05], [0.15, 0.11, 0.18])),
        // A fawn's spots, and a pale tail held up.
        ...[[0.14, 0.62], [0.24, 0.44], [0.03, 0.42]].map(([x, y]) => body.patch(cream, x!, y!, 0.05, 0.05, { turn: Math.PI, fade: 0.3 })),
        limb({ color: cream }, [[0, 0.22, -0.34], [0, 0.32, -0.48], [0, 0.42, -0.5]], [0.08, 0.09, 0.04]),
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
        mirror(ear),
      ],
      mouth: head.smile(1.18, 0.12, 0.055),
      eye: [0.22, 1.57, 0.105],
      arm,
      ear: { part: ear, pivot: [0.4, 1.64, -0.05], reach: 0.2 },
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
        body.join(limb(skin, [[0.04, 0.2, -0.35], [0.3, 0.02, -0.62], [0.68, -0.05, -0.62], [0.95, 0.12, -0.42]], [0.2, 0.17, 0.12, 0.04])),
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
        head.wail(1.2, 0.13, 0.075),
      ],
      eye: [0.245, 1.72, 0.105],
      arm: { ...arm, stretch: 1.1 },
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
        body.join(limb(skin, [[0, 0.34, -0.48], [0.03, 0.26, -0.64], [0.1, 0.32, -0.74]], [0.05, 0.04, 0.05])),
      ],
      head: [
        head.mesh(46),
        ...both(head.dot({ color: '#6a4a86' }, 0.17, 1.42, [0.045, 0.06, 0.02], { spin: -0.3 })),
        ...head.blush(0, 1.33, 0.62),
        mirror(ear),
      ],
      mouth: [
        express(lips([1.22, 1.16, 1.125, 1.115]), { flat: lips([1.15, 1.15, 1.15, 1.15]), wail: lips([1.06, 1.13, 1.17, 1.185]) }),
        ...both(express(tooth(1.073), { flat: tooth(1.108), wail: tooth(1.143) })),
        head.wail(1.1, 0.15, 0.075),
      ],
      eye: [0.225, 1.67, 0.1],
      // Paws resting on its belly.
      arm: bent(body, skin, [0.43, 0.8, 0.06], [0.68, 0.56, 0.18], [0.44, 0.42, 0.5], [0.14, 0.155, 0.135], { paw: dark }),
      ear: { part: ear, pivot: [0.34, 1.75, -0.05], reach: -0.35 },
    };
  },
};

function makeMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ vertexColors: true });
  const finish: Vec2 = attribute('finish', 'vec2');
  const color: Vec3 = attribute('color', 'vec3');
  material.roughnessNode = finish.x;
  // A soft edge, as on felt, that keeps the outline clear of the dark lake.
  const edge = cameraPosition.sub(positionWorld).normalize().dot(normalWorld).clamp(0, 1).oneMinus().pow(3);
  material.emissiveNode = color.mul(finish.y.add(edge.mul(0.3)).add(0.11));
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

/** How far each part of a pose goes. Everything is 0 at rest. `elbows` sticks them out, to show from behind. */
const CHANNELS = [
  'jump', 'squash', 'lean', 'twist', 'nod', 'turn', 'tilt', 'shut', 'joy', 'swing', 'club', 'flat', 'wail', 'tears', 'sway', 'lift', 'elbows', 'hips',
] as const;
type Channel = (typeof CHANNELS)[number];

/** Places for a hand to go. */
type Place = 'rest' | 'crossed' | 'low' | 'high' | 'out' | 'face' | 'chin' | 'scratch' | 'grip' | 'floss';

interface Pose extends Partial<Record<Channel, number>> {
  /** Where both hands go, or the one at +x and then the other. */
  hands?: Place | [Place, Place];
  /** Goes to and fro around the pose: how far, and how often a second. */
  shake?: [channel: Channel, reach: number, rate: number];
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

const MOVES: Record<ActionId, Action> = {
  nope: {
    still: 1,
    end: 2.5,
    poses: [
      [0, { hands: 'out', squash: -0.05, nod: -0.16, shut: 0.3, flat: 1 }],
      [0.28, { hands: 'crossed', elbows: 1, flat: 1, squash: 0.06, nod: 0.04, shut: 0.4, speed: 15, shake: ['turn', 0.95, 1.6] }],
      [1.95, { hands: 'crossed', elbows: 1, flat: 1, squash: -0.03, nod: -0.22, tilt: 0.12, shut: 1 }],
    ],
  },
  yay: {
    still: 1,
    end: 2.35,
    poses: [
      [0, { hands: 'low', squash: 0.2, nod: 0.2, lean: 0.12 }],
      [0.24, { hands: 'high', jump: 1, joy: 1, squash: 0.06, nod: -0.06, speed: 17, shake: ['tilt', 0.14, 1.6] }],
      [2, { hands: 'high', squash: 0.14, joy: 1 }],
    ],
  },
  golf: {
    still: 2,
    end: 3,
    poses: [
      [0, { hands: 'grip', club: 1, lean: 0.16, nod: 0.3 }],
      [0.45, { hands: 'grip', club: 1, lean: 0.16, nod: 0.3, shake: ['swing', 0.22, 2.4] }],
      [0.95, { hands: 'grip', club: 1, swing: -2.1, twist: -0.65, turn: 0.5, nod: 0.2, squash: -0.05, tilt: -0.08, speed: 9 }],
      [1.5, { hands: 'grip', club: 1, swing: 2.1, twist: 0.7, turn: -0.25, nod: -0.2, squash: 0.05, speed: 19 }],
      [2, { hands: 'grip', club: 1, swing: 2.1, twist: 0.5, turn: -0.35, nod: -0.24, tilt: 0.1, joy: 1 }],
      [2.7, { hands: 'low' }],
    ],
  },
  sob: {
    still: 1,
    end: 3,
    poses: [
      [0, { hands: 'out', squash: -0.05, nod: -0.2, flat: 1 }],
      [0.3, { hands: 'face', elbows: 1, squash: 0.06, nod: 0.24, lean: 0.08, shut: 1, wail: 1, tears: 1, speed: 15, shake: ['squash', 0.12, 2.8] }],
      [2.5, { hands: 'low', squash: -0.03, nod: -0.1, tilt: 0.1, shut: 0.6, flat: 1 }],
    ],
  },
  wave: {
    still: 1,
    end: 2.2,
    poses: [
      [0, { hands: ['low', 'rest'], squash: 0.07, tilt: 0.08 }],
      [0.2, { hands: ['high', 'rest'], squash: -0.03, tilt: -0.16, joy: 1, shake: ['sway', 0.17, 2.6] }],
    ],
  },
  hmm: {
    still: 1,
    end: 2.9,
    poses: [
      [0, { hands: ['out', 'rest'], squash: 0.05, nod: 0.08 }],
      [0.22, { hands: ['chin', 'rest'], elbows: 1, nod: -0.06, tilt: 0.2, turn: 0.28, shut: 0.35, flat: 1, speed: 10, shake: ['lift', 0.05, 2.4] }],
      // Round the outside, so that the hand never passes the brow.
      [1.35, { hands: ['out', 'rest'], nod: -0.05, flat: 1, speed: 17 }],
      [1.52, { hands: ['scratch', 'rest'], elbows: 1, nod: -0.12, tilt: -0.2, turn: -0.3, flat: 1, speed: 20, shake: ['lift', 0.13, 4] }],
      [2.68, { hands: ['out', 'rest'], tilt: -0.05, flat: 1, speed: 17 }],
    ],
  },
  floss: {
    still: 1,
    end: 3.1,
    poses: [
      [0, { hands: 'out', flat: 1, speed: 20 }],
      [0.12, { hands: 'floss', flat: 1, shut: 0.2, speed: 20, shake: ['hips', 0.17, 1.9] }],
    ],
  },
};

const GROUND: Point = [0, -LEGS, 0];
const WAIST: Point = [0, 0.2, 0];
const CHEST: Point = [0, 0.3, 0];
const NECK: Point = [0, 0.95, 0];
const DROPS = 6;
/** The bones, in the order they are made. An arm has four: upper, elbow, lower and hand. */
const [ROOT, HIPS, CHESTBONE, HEAD, EAR, ARM, OTHER_ARM, CLUB, DROP] = [0, 1, 2, 3, 4, 5, 9, 13, 14] as const;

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

/** From the hands to the sole of the club. */
const CLUB_LENGTH = 0.92;

/** A golf club, held at the origin and hanging down. */
function makeClub(): BufferGeometry[] {
  const sole = 0.075 - CLUB_LENGTH;
  return [
    limb({ color: '#f2eee2', roughness: 0.3 }, [[0, 0.12, 0], [0, sole, 0]], [0.026, 0.024]),
    limb({ color: '#b8423a' }, [[0, 0.17, 0], [0, -0.14, 0]], [0.045, 0.038]),
    limb({ color: '#ffb52e', roughness: 0.3 }, [[-0.06, sole, 0], [0.21, sole + 0.01, 0]], [0.075, 0.095]),
  ];
}

export function makeAvatar(name: AvatarName): Avatar {
  const animal = ANIMALS[name]();
  const { bodyClay, headClay, eye, ear } = animal;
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
    ...animal.body.map((part) =>
      tie(part, ({ y }) => {
        const legs = 1 - smoothstep(y, 0.05 - LEGS, 0.05);
        const top = smoothstep(y, 0.2, 0.7);
        return [[ROOT, legs], [HIPS, 1 - legs - top], [CHESTBONE, top]];
      }),
    ),
    ...animal.arm.parts.map((part) => tieArm(mirror(part), -1, OTHER_ARM)),
    ...animal.arm.parts.map((part) => tieArm(part, 1, ARM)),
    ...animal.head.map((part) => tie(part, () => [[HEAD, 1]])),
    ...(ear ? [tie(ear.part, () => [[EAR, 1]])] : []),
    ...makeClub().map((part) => tie(part, () => [[CLUB, 1]])),
    ...Array.from({ length: DROPS }, (_, i) =>
      tie(paint(new SphereGeometry(0.075, 8, 6), { color: '#6cc8ff', roughness: 0.1, glow: 0.45 }), () => [[DROP + i, 1]]),
    ),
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
  const earBone = bone(ear?.pivot ?? NECK, head, NECK);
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
    const lay = (bend: Vector3, end: Vector3): void => {
      const lines = [bend.clone().sub(shoulder), middle, end.clone().sub(bend), lower];
      const [from, to] = [flip(lines[0]!).normalize(), flip(lines[2]!).normalize()];
      const swung = fold(ways.upper, from, 1);
      parts.forEach(({ bone, length, bend: share, turn }, i) => {
        const longer = lines[i]!.length() / length;
        const wider = 1 + (longer - 1) * 0.12;
        bone.position.copy(flip([shoulder, bend, bend, end][i]!)).sub(new Vector3(...CHEST));
        bone.quaternion.copy(fold(from, to, share)).multiply(swung).multiply(turn);
        bone.scale.set(wider, longer, wider);
      });
    };
    lay(elbow, hand);
    parts.forEach(({ bone }, i) => {
      bone.updateMatrix();
      inverses[inverses.length - parts.length + i] = new Matrix4().makeTranslation(...CHEST).multiply(bone.matrix).invert();
    });
    return { side, lay, bend: elbow.clone(), end: new Vector3(), hand: hand.clone().setX(hand.x * side) };
  });
  const club = bone(CHEST, chest, CHEST, [0, 0, 0]);
  const drops = Array.from({ length: DROPS }, () => bone(NECK, head, NECK, [0, 0, 0]));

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
  const onHead = (point: Vector3): Vector3 => point.clone().sub(neck).applyQuaternion(head.quaternion).add(neck);
  const front = bodyClay.touch(0, 0.78).z;
  const overEye = headClay.touch(eye[0] * 0.7, eye[1] + 0.02).add(new Vector3(0, 0, 0.06));
  // The back of the head, below any ears and beside any plates.
  const atBack = headClay.touch(0, eye[1] + 0.12, 2.35);
  atBack.addScaledVector(headClay.normal(atBack), 0.1);
  const atChin = headClay.touch(0.14, eye[1] - 0.4).add(new Vector3(0, -0.03, 0.1));
  // Flossing arms go round the body, wherever it is widest.
  const girth = { side: bodyClay.touch(0, 0.4, Math.PI / 2).x + 0.2, front: bodyClay.touch(0, 0.4).z + 0.2, back: 0.2 - bodyClay.touch(0, 0.4, Math.PI).z };
  /** Where the arms are in their swing from one side, -1, to the other, and which passes in front. */
  let beat = 0;
  const inFront = { 1: 1, [-1]: -1 };
  /** For the hand at +x. The other's is its mirror image, but for `side`, which keeps the two from colliding. */
  const places: Record<Place, (side: number) => Vector3> = {
    rest: () => hand.clone(),
    crossed: (side) => new Vector3(-0.2, 0.79 + 0.05 * side, front + 0.07 + 0.1 * side),
    low: () => new Vector3(shoulder.x + 0.32, 0.45, 0.25),
    high: () => new Vector3(shoulder.x + 0.42, 1.55, 0.2),
    out: () => new Vector3(shoulder.x + 0.5, 0.95, 0.3),
    face: () => overEye.clone(),
    chin: () => atChin.clone(),
    scratch: () => atBack.clone(),
    // Round a circle in front of the chest, one hand above the other on the club.
    grip: (side) => {
      const swing = now('swing');
      return new Vector3(0.55 * Math.sin(swing) * side + 0.03, 1.02 - 0.25 * Math.cos(swing) + 0.05 * side, front + 0.14);
    },
    floss: (side) => {
      const round = ((1 - beat * side) / 2) * 2.3;
      const way = inFront[side as 1 | -1];
      return new Vector3(Math.cos(round) * girth.side, 0.32, Math.sin(round) * (way > 0 ? girth.front : -girth.back));
    },
  };
  const placeHand = (place: Place, side: number): Vector3 => {
    const point = places[place](side);
    point.x *= side;
    return place === 'face' || place === 'chin' || place === 'scratch' ? onHead(point) : point;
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
  let action: Action | undefined;
  let elapsed = 0;
  let hops = 0;
  let clock: number | undefined;

  function step(delta: number): void {
    let pose: Pose = {};
    let since = 0;
    if (action && elapsed < action.end) {
      const entry = calm.matches ? action.poses[action.still]! : action.poses.findLast(([time]) => time <= elapsed)!;
      since = elapsed - entry[0];
      pose = entry[1];
    }
    const { shake } = pose;
    const wave = shake ? Math.sin(since * shake[2] * Math.PI * 2 * (calm.matches ? 0.25 : 1)) : 0;
    CHANNELS.forEach((channel, i) => (goal[i] = pose[channel] ?? 0));
    if (calm.matches) goal[CHANNELS.indexOf('jump')] = 0;
    if (shake && (!calm.matches || shake[0] === 'hips')) goal[CHANNELS.indexOf(shake[0])]! += shake[1] * wave * (calm.matches ? 0.5 : 1);
    if (shake?.[0] === 'hips') {
      beat = -wave * (calm.matches ? 0.5 : 1);
      // Every third swing the arms trade places, each while it is out at its own side.
      const trade = Math.floor((since * shake[2] * 2) / 3) % 2 ? -1 : 1;
      if (beat > 0.6) inFront[1] = trade;
      if (beat < -0.6) inFront[-1] = -trade;
    }
    arms.forEach(({ side }, i) => {
      const place = typeof pose.hands === 'object' ? pose.hands[i]! : (pose.hands ?? 'rest');
      const target = placeHand(place, side);
      if (place !== 'rest') target.add(new Vector3(now('sway'), now('lift'), 0));
      target.toArray(goal, handSlot(i));
    });
    const pace = calm.matches ? 4.6 : (pose.speed ?? 13);
    const damping = calm.matches ? 2 : 1.25;
    for (let i = 0; i < at.length; i++) {
      speed[i]! += ((goal[i]! - at[i]!) * pace - speed[i]! * damping) * pace * delta;
      at[i]! += speed[i]! * delta;
    }
    elapsed += delta;
    // Hops start from the ground, and one that is interrupted still lands.
    hops = now('jump') > 0.03 ? hops + delta * 3.2 : 0;
  }

  /** Moves a hand out of the body and head, but not from where it rests. */
  function clear(point: Vector3, side: number): Vector3 {
    const gap = 0.11 * smoothstep(point.distanceTo(placeHand('rest', side)), 0.02, 0.25);
    if (!gap) return point;
    point.addScaledVector(bodyClay.normal(point), Math.max(0, gap - bodyClay.distance(point)));
    const still = point.clone().sub(neck).applyQuaternion(head.quaternion.clone().invert()).add(neck);
    const inside = gap - headClay.distance(still);
    return inside > 0 ? onHead(still.addScaledVector(headClay.normal(still), inside)) : point;
  }

  /** Bends an arm so its hand is at `target`, or as near as it can stretch. */
  function reach(arm: (typeof arms)[number], target: Vector3, delta: number): void {
    // Worked out for the arm at +x.
    const line = target.clone().setX(target.x * arm.side).sub(shoulder);
    const [a, b] = [upper.length(), lower.length()];
    const { stretch = 3.3 } = animal.arm;
    const wanted = line.length() / (a + b) / 0.98;
    const longer = MathUtils.clamp(wanted, 1, stretch);
    const length = MathUtils.clamp(line.length() / longer, Math.abs(a - b) + 0.01, (a + b) * 0.995);
    line.normalize();
    const forward = (a * a - b * b + length * length) / (2 * length);
    const bend = upper.clone().addScaledVector(line, -upper.dot(line)).normalize();
    const middle = line.clone().multiplyScalar(forward).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - forward * forward)));
    middle.multiplyScalar(longer).add(shoulder);
    const end = line.multiplyScalar(length * longer).add(shoulder);
    // Elbows go out to the side only as far as the hand has left its rest.
    const out = MathUtils.clamp(now('elbows'), 0, 1) * smoothstep(end.distanceTo(hand), 0.05, 0.3);
    // They hang down for a hand at the chest, and rise with it.
    const rise = MathUtils.clamp((end.y - shoulder.y) * 1.6, 0, 1);
    const elbowAt = new Vector3(0.6 + 0.3 * rise, -0.8 + 0.9 * rise, 0.45 - 0.15 * rise);
    // Reaching behind the head lifts it high.
    const behind = smoothstep(-end.z, 0, 0.3) * rise;
    elbowAt.add(new Vector3(0.1, 0.75, -0.35).multiplyScalar(behind));
    middle.lerp(elbowAt.multiplyScalar(a * Math.min(stretch, 1.2)).add(shoulder), out);
    // An arm swinging past the belly bends round it.
    const buried = 0.13 - bodyClay.distance(middle);
    if (buried > 0) middle.addScaledVector(bodyClay.normal(middle), buried * smoothstep(Math.abs(now('hips')), 0, 0.05));
    // An arm far too short flails beside whatever it can't get to.
    const short = out * smoothstep(wanted / stretch, 1, 1.2);
    end.x += 0.2 * short;
    end.y += 0.1 * short * Math.sin((clock ?? 0) * 24 + arm.side);
    // The elbow lags a little, which hides the moment an arm passes straight and bends the other way.
    arm.bend.lerp(middle, 1 - Math.exp(-delta * 25));
    end.sub(arm.bend).clampLength(0, b * stretch).add(arm.bend);
    arm.lay(arm.bend, end);
    arm.end.copy(end).setX(end.x * arm.side);
  }

  return {
    group,
    play(id) {
      action = MOVES[id];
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

      const jump = Math.max(0, now('jump'));
      const height = 4 * (hops % 1) * (1 - (hops % 1));
      const squash = now('squash') + jump * (0.24 * (1 - height) ** 3 - 0.03 * height);
      root.position.y = jump * height * 0.15;
      root.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
      chest.rotation.set(now('lean'), now('twist') - now('turn') * 0.2, 0);
      // Arms too short to dance leave it all to the hips.
      const swing = now('hips') * (animal.arm.stretch ? 1.7 : 1);
      const snap = speed[CHANNELS.indexOf('hips')]!;
      hips.position.set(swing, WAIST[1] - GROUND[1] + Math.abs(swing) * 0.2, 0);
      hips.rotation.set(now('lean') * 0.4, chest.rotation.y * 0.4, swing * 1.5);
      chest.position.x = -swing * 0.2;
      chest.rotation.z = -swing * 0.5;
      chest.scale.set(1 + breath * 0.008, 1 + breath * 0.012, 1 + breath * 0.014);
      head.rotation.set(
        now('nod') + Math.sin(t * 0.6) * 0.015 * moving,
        now('turn') + Math.sin(t * 0.43) * 0.05 * moving,
        now('tilt') + tilt * 0.13 - now('turn') * 0.12 + swing * 0.5,
      );
      earBone.rotation.z = (ear?.reach ?? 0) * flick - snap * 0.1;
      const joy = MathUtils.clamp(now('joy'), 0, 1);
      const shut = Math.max(pulse(t, 4.7, 0.4), MathUtils.clamp(now('shut'), 0, 1));
      const wail = MathUtils.clamp(now('wail'), 0, 1);
      const wobble = 1 - 0.25 * (1 + Math.sin(t * 17)) * moving;
      const flat = MathUtils.clamp(now('flat'), 0, 1);
      face.morphTargetInfluences = [shut * (1 - joy), joy, flat * (1 - wail), wail * wobble];

      arms.forEach((each, i) => {
        // A top speed smooths the moment a hand slips from one side of the body to another.
        const move = clear(new Vector3().fromArray(at, handSlot(i)), each.side).sub(each.hand);
        each.hand.add(move.clampLength(0, 15 * delta));
        reach(each, each.hand.clone().setY(each.hand.y + (ear ? 0 : flick * 0.08)), delta);
      });

      // The club is in the hand at -x, which leads.
      club.position.copy(arms[1]!.end).sub(new Vector3(...CHEST));
      const round = now('swing') * 1.1;
      // It leans away from the feet, and farther when the hands are too low for its length.
      chest.updateMatrix();
      const held = club.position.clone().applyMatrix4(chest.matrix).y - 0.05;
      const drop = CLUB_LENGTH * Math.max(0.01, Math.cos(round));
      const slant = Math.max(0.05, Math.acos(MathUtils.clamp(held / drop, 0, 1)));
      club.rotation.set(-chest.rotation.x - slant, 0, round, 'ZYX');
      club.scale.setScalar(Math.max(0, now('club')));

      const tears = MathUtils.clamp(now('tears'), 0, 1);
      drops.forEach((drop, i) => {
        const side = i % 2 ? 1 : -1;
        const fall = (moving * t * 1.5 + i / DROPS) % 1;
        drop.position.set(side * (eye[0] + 0.12 + fall * 0.75), eye[1] - NECK[1] + fall * 0.75 - fall * fall * 1.35, 0.42 - fall * 0.1);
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
