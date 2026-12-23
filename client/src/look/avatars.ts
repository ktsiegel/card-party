import {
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
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, normalWorld, positionWorld } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ON_TABLE, UNREFLECTED, type Vec2, type Vec3 } from './shared';

export const AVATARS = ['penguin', 'bear', 'bunny', 'dog', 'reindeer', 't-rex', 'hippo'] as const;
export type AvatarName = (typeof AVATARS)[number];

export interface Avatar {
  /** Faces +z, with its origin at the seat. About 2 units tall without ears. */
  group: Group;
  update(seconds: number): void;
  /** Frees its GPU memory. Call it after taking the avatar out of the scene. */
  dispose(): void;
}

type Point = [x: number, y: number, z: number];

/** How a part is coloured. `glow` is light of its own, for highlights in the eyes. */
interface Paint {
  color: string;
  roughness?: number;
  glow?: number;
}

const FRONT = new Vector3(0, 0, 1);
const INK: Paint = { color: '#120b10', roughness: 0.12 };
const NOSE: Paint = { color: '#2a1717', roughness: 0.25 };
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

/** An ellipsoid. `size` is its half-widths. */
function ball(coat: Paint, at: Point, size: Point, turn: Point = [0, 0, 0]): BufferGeometry {
  const detail = Math.round(Math.min(24, 9 + Math.max(...size) * 60));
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
  private distance({ x, y, z }: Vector3): number {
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
  private normal(point: Vector3): Vector3 {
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
  private touch(x: number, y: number, turn = 0): Vector3 {
    const up = new Vector3(0, 1, 0);
    return this.hit(new Vector3(x, y, 2.5).applyAxisAngle(up, turn), new Vector3(0, 0, -1).applyAxisAngle(up, turn));
  }

  private colorAt(point: Vector3): Color {
    const color = new Color(this.coat.color);
    for (const [dab, at, size] of this.dabs) {
      const near = Math.hypot((point.x - at[0]) / size[0], (point.y - at[1]) / size[1], (point.z - at[2]) / size[2]);
      color.lerp(new Color(dab), 1 - smoothstep(near, 0.8, 1.12));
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
    const geometry = fade ? new RingGeometry(0, 1, 20, 4) : new RingGeometry(0, 1, 36, 4);
    geometry.scale(width, height, 1).rotateZ(spin);
    const flat = geometry.getAttribute('position').clone();
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const point = this.touch(x + position.getX(i), y + position.getY(i), turn);
      const normal = this.normal(point);
      point.addScaledVector(normal, fade ? 0.003 : 0.006);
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
  line(coat: Paint, radii: number[], ...points: [x: number, y: number, turn?: number][]): BufferGeometry {
    return limb(coat, points.map((point) => this.touch(...point).toArray()), radii);
  }

  /** A smile from two curves under the nose. */
  smile(y: number, width: number, drop: number): BufferGeometry[] {
    return both(this.line(LINE, [0.013, 0.014, 0.01], [0, y], [width * 0.25, y - drop * 0.8], [width * 0.65, y - drop], [width, y - drop * 0.3]));
  }

  /** Two shiny eyes. Their highlights are on the same side of both, as from one lantern. */
  eyes(x: number, y: number, size: number): BufferGeometry[] {
    const shine = new Color('#8a4a22');
    return [-x, x].flatMap((side) => {
      const point = this.touch(side, y);
      // Turned only part of the way with the surface, so both look ahead.
      const normal = this.normal(point);
      normal.y *= 0.5;
      const facing = new Quaternion().setFromUnitVectors(FRONT, normal.lerp(FRONT, 0.35).normalize());
      const eye = (detail: number, coat: Paint, at: Point, half: Point) => {
        const shape = new SphereGeometry(1, detail, Math.round(detail * 0.6));
        return paint(shape, coat).applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion(), new Vector3(...half)));
      };
      return [
        // Brown light gathers at the bottom, opposite the highlight.
        repaint(eye(22, INK, [0, 0, 0.16], [0.88, 1.06, 0.55]), (color, { x, y }) =>
          color.lerp(shine, 0.75 * smoothstep(-y - Math.abs(x) * 0.4, 0.25, 1)),
        ),
        eye(16, SPARKLE, [-0.27, 0.38, 0.62], [0.28, 0.3, 0.1]),
        eye(10, SPARKLE, [0.3, -0.36, 0.64], [0.13, 0.13, 0.06]),
      ].map((part) => part.applyMatrix4(new Matrix4().compose(point, facing, new Vector3(size, size, size))));
    });
  }
}
/** The same lump on both sides. */
const sides = ([x, y, z]: Point, size: Point): Lump[] => [[[x, y, z], size], [[-x, y, z], size]];

/** How far lumps of clay melt into each other. */
const SOFTNESS = 0.07;

/** Parts that move together, around `pivot`. */
interface Joint {
  parts: BufferGeometry[];
  pivot: Point;
}

/** All positions are measured from the seat. */
interface Animal {
  body: BufferGeometry[];
  head: BufferGeometry[];
  eyes: BufferGeometry[];
  eyeHeight: number;
  /** An ear, or arms, that twitch now and then by `reach` radians. */
  twitch: Joint & { reach: Point; onBody?: boolean };
}

const NECK: Point = [0, 0.95, 0];

const ANIMALS: Record<AvatarName, () => Animal> = {
  penguin() {
    const blue: Paint = { color: '#4f82d6' };
    const white = '#fff7ea';
    const orange: Paint = { color: '#ff9a24', roughness: 0.45 };
    const body = new Clay(blue, [[[0, 0.52, 0], [0.54, 0.53, 0.48]], [[0, 0.92, 0], [0.41, 0.32, 0.36]]]);
    const head = new Clay(blue, [[[0, 1.42, 0], [0.57, 0.53, 0.51]]]);
    // The face is painted white, which its blush fades into.
    const face = new Clay({ color: white }, [[[0, 1.42, 0], [0.578, 0.538, 0.518]]]);
    const beak = (y: number, width: number, height: number, length: number) =>
      limb(orange, [[0, 0, 0.42], [0, 0, 0.56], [0, -0.03, 0.5 + length]], [0.11, 0.1, 0.03]).scale(width, height, 1).translate(0, y, 0);
    return {
      body: [
        body.mesh(30),
        body.patch(white, 0, 0.55, 0.4, 0.46),
        ...both(ball(orange, [0.22, 0.05, 0.42], [0.18, 0.07, 0.21], [0, 0.25, 0])),
        body.join(limb(blue, [[0, 0.26, -0.36], [0, 0.17, -0.52], [0, 0.2, -0.66]], [0.14, 0.11, 0.04])),
      ],
      head: [
        head.mesh(40),
        // Two rounds and a chin make the heart-shaped face.
        ...both(head.patch(white, 0.2, 1.45, 0.235, 0.29, { spin: -0.1 })),
        head.patch(white, 0, 1.28, 0.4, 0.25),
        beak(1.36, 1.35, 0.72, 0.3),
        beak(1.3, 0.95, 0.5, 0.22),
        head.join(limb(blue, [[0, 1.88, 0], [0.01, 2.04, 0], [0.13, 2.13, 0.02]], [0.08, 0.06, 0.02])),
        head.join(limb(blue, [[0, 1.88, 0], [-0.05, 1.99, 0], [-0.15, 2.03, 0.02]], [0.08, 0.05, 0.02])),
        ...face.blush(0.27, 1.31, 0, 0.11),
      ],
      eyes: head.eyes(0.21, 1.48, 0.108),
      eyeHeight: 1.48,
      twitch: {
        parts: both(body.join(limb(blue, [[0.36, 0.92, 0], [0.62, 0.76, 0.04], [0.8, 0.5, 0.1]], [0.12, 0.15, 0.07], 0.5))),
        pivot: [0, 0.9, 0],
        reach: [-0.14, 0, 0],
        onBody: true,
      },
    };
  },

  bear() {
    const fur: Paint = { color: '#81502f' };
    const honey = '#f6cf95';
    const body = new Clay(
      fur,
      [
        [[0, 0.5, 0], [0.58, 0.53, 0.49]],
        [[0, 0.9, 0], [0.4, 0.28, 0.34]],
        ...sides([0.37, 0.78, 0.05], [0.17, 0.17, 0.17]),
        ...sides([0.34, 0.2, 0.22], [0.22, 0.2, 0.24]),
      ],
      [[honey, [0, 0.46, 0.5], [0.36, 0.36, 0.3]]],
    );
    const head = new Clay(
      fur,
      [[[0, 1.42, 0], [0.61, 0.52, 0.5]], [[0, 1.26, 0.1], [0.54, 0.33, 0.4]], [[0, 1.27, 0.46], [0.23, 0.17, 0.17]]],
      [[honey, [0, 1.26, 0.62], [0.27, 0.205, 0.24]]],
    );
    const ear = head.join(lined(ball(fur, [0.44, 1.83, -0.02], [0.2, 0.2, 0.12], [0, 0.2, 0]), honey));
    return {
      body: [
        body.mesh(36),
        ...both(body.join(limb(fur, [[0.4, 0.8, 0.05], [0.62, 0.6, 0.18], [0.5, 0.45, 0.46]], [0.14, 0.155, 0.15]))),
        ...both(body.join(lined(ball(fur, [0.33, 0.16, 0.46], [0.18, 0.19, 0.14], [0, 0.15, 0]), honey))),
      ],
      head: [
        head.mesh(48),
        head.dot(NOSE, 0, 1.36, [0.095, 0.068, 0.06]),
        ...head.smile(1.27, 0.12, 0.06),
        ...head.blush(0, 1.27, 0.75, 0.14),
        mirror(ear),
      ],
      eyes: head.eyes(0.25, 1.48, 0.088),
      eyeHeight: 1.48,
      twitch: { parts: [ear], pivot: [0.38, 1.7, -0.02], reach: [0, 0, -0.16] },
    };
  },

  bunny() {
    const fur: Paint = { color: '#f7e3ea' };
    const pink = '#ff8fa6';
    const white = '#ffffff';
    const body = new Clay(
      fur,
      [
        [[0, 0.46, 0], [0.45, 0.48, 0.4]],
        [[0, 0.88, 0], [0.31, 0.26, 0.28]],
        ...sides([0.27, 0.78, 0.05], [0.13, 0.14, 0.14]),
        ...sides([0.28, 0.22, 0.16], [0.21, 0.22, 0.26]),
      ],
      [[white, [0, 0.46, 0.44], [0.27, 0.34, 0.3]]],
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
    const bent = limb(
      fur,
      [[0.19, 1.72, -0.05], [0.27, 2.08, -0.06], [0.42, 2.33, -0.02], [0.62, 2.31, 0.05], [0.74, 2.05, 0.1]],
      [0.11, 0.16, 0.17, 0.155, 0.1],
      0.5,
    );
    return {
      body: [
        body.mesh(36),
        // Paws held together at the chest.
        ...both(body.join(limb(fur, [[0.28, 0.8, 0.06], [0.42, 0.62, 0.22], [0.15, 0.6, 0.45]], [0.105, 0.115, 0.1]))),
        ...both(body.join(lined(ball(fur, [0.29, 0.19, 0.44], [0.145, 0.23, 0.12], [-0.15, 0.2, -0.12]), pink))),
        ball({ color: white }, [0, 0.24, -0.46], [0.17, 0.17, 0.15]),
      ],
      head: [
        head.mesh(48),
        lined(bent, pink),
        head.dot({ color: pink, roughness: 0.4 }, 0, 1.325, [0.06, 0.042, 0.04]),
        ...head.smile(1.265, 0.09, 0.04),
        ...both(head.line(TOOTH, [0.026, 0.026], [0.027, 1.22], [0.027, 1.145])),
        ...head.blush(0, 1.27, 0.68, 0.15),
      ],
      eyes: head.eyes(0.24, 1.46, 0.118),
      eyeHeight: 1.46,
      twitch: { parts: [lined(upright, pink)], pivot: [-0.2, 1.75, -0.05], reach: [0, 0, 0.14] },
    };
  },

  dog() {
    const fur: Paint = { color: '#ffdca6' };
    const brown = '#94502c';
    const white = '#fffaf0';
    const body = new Clay(
      fur,
      [
        [[0, 0.5, 0], [0.45, 0.5, 0.42]],
        [[0, 0.88, 0.02], [0.35, 0.28, 0.32]],
        ...sides([0.24, 0.74, 0.16], [0.15, 0.17, 0.16]),
        ...sides([0.36, 0.22, 0.06], [0.24, 0.23, 0.3]),
      ],
      [[white, [0, 0.62, 0.5], [0.26, 0.4, 0.34]]],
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
    return {
      body: [
        body.mesh(36),
        ring({ color: '#19a7b4', roughness: 0.4 }, 0.95, 0.375, 0.05),
        ball({ color: '#ffd04a', roughness: 0.25 }, [0, 0.84, 0.4], [0.075, 0.08, 0.03], [-0.15, 0, 0]),
        // Sits up on straight front legs.
        ...both(body.join(limb(fur, [[0.24, 0.74, 0.2], [0.27, 0.42, 0.38], [0.25, 0.12, 0.46]], [0.13, 0.115, 0.125]))),
        ...both(ball({ color: white }, [0.25, 0.09, 0.5], [0.135, 0.09, 0.15])),
        ...both(body.join(ball(fur, [0.47, 0.08, 0.3], [0.13, 0.08, 0.2], [0, 0.3, 0]))),
        body.join(limb({ color: brown }, [[0.1, 0.25, -0.35], [0.38, 0.32, -0.52], [0.62, 0.62, -0.5]], [0.1, 0.09, 0.06])),
      ],
      head: [
        head.mesh(48),
        head.patch(brown, 0.255, 1.56, 0.175, 0.21, { spin: -0.25 }),
        // One brow is on the patch, so only the other needs color.
        head.patch(brown, -0.2, 1.71, 0.06, 0.035, { spin: 0.25, fade: 0.5 }),
        head.dot(NOSE, 0, 1.4, [0.095, 0.07, 0.065]),
        ...head.smile(1.29, 0.17, 0.07),
        head.dot({ color: '#ff8b9c', roughness: 0.5, glow: 0.15 }, 0.06, 1.13, [0.055, 0.095, 0.022]),
        ...head.blush(0, 1.27, 0.85),
        mirror(ear),
      ],
      eyes: head.eyes(0.22, 1.54, 0.105),
      eyeHeight: 1.54,
      twitch: { parts: [ear], pivot: [0.36, 1.84, 0], reach: [0, 0, 0.16] },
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
        [[0, 0.48, 0], [0.43, 0.49, 0.39]],
        [[0, 0.92, 0], [0.29, 0.28, 0.27]],
        ...sides([0.26, 0.78, 0.06], [0.14, 0.15, 0.14]),
        ...sides([0.28, 0.2, 0.16], [0.19, 0.19, 0.25]),
      ],
      [[cream, [0, 0.54, 0.44], [0.25, 0.4, 0.3]]],
    );
    // A longer face than the others.
    const head = new Clay(
      fur,
      [[[0, 1.52, -0.02], [0.47, 0.45, 0.44]], [[0, 1.27, 0.2], [0.29, 0.24, 0.34]], [[0, 1.21, 0.38], [0.24, 0.17, 0.2]]],
      [[cream, [0, 1.16, 0.6], [0.33, 0.2, 0.36]]],
    );
    const ear = head.join(lined(limb(fur, [[0.36, 1.64, -0.06], [0.62, 1.66, -0.03], [0.86, 1.55, 0.02]], [0.08, 0.135, 0.05], 0.5), cream));
    return {
      body: [
        body.mesh(36),
        ring(scarf, 0.96, 0.33, 0.085),
        ball(scarf, [0.15, 0.92, 0.34], [0.1, 0.1, 0.08]),
        limb(scarf, [[0.15, 0.92, 0.36], [0.24, 0.74, 0.46], [0.25, 0.55, 0.48]], [0.06, 0.08, 0.09], 0.4),
        limb(scarf, [[0.14, 0.92, 0.36], [0.1, 0.78, 0.45], [0.09, 0.66, 0.48]], [0.06, 0.07, 0.08], 0.4),
        ...both(body.join(limb(fur, [[0.27, 0.8, 0.07], [0.43, 0.6, 0.2], [0.33, 0.46, 0.42]], [0.105, 0.11, 0.09]))),
        ...both(ball(hoof, [0.32, 0.45, 0.47], [0.1, 0.1, 0.09])),
        ...both(body.join(limb(fur, [[0.26, 0.18, 0.2], [0.3, 0.13, 0.46]], [0.13, 0.12]))),
        ...both(ball(hoof, [0.3, 0.12, 0.54], [0.12, 0.12, 0.08])),
      ],
      head: [
        head.mesh(48),
        head.dot({ color: '#ff2a20', roughness: 0.16, glow: 0.35 }, 0, 1.33, [0.115, 0.105, 0.11]),
        ...head.smile(1.18, 0.12, 0.055),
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
      eyes: head.eyes(0.22, 1.57, 0.105),
      eyeHeight: 1.57,
      twitch: { parts: [ear], pivot: [0.4, 1.64, -0.05], reach: [0, 0, 0.2] },
    };
  },

  't-rex'() {
    const skin: Paint = { color: '#6fc24c', roughness: 0.7 };
    const pale = '#f6f0a0';
    const plate: Paint = { color: '#ff9d3e', roughness: 0.55 };
    const body = new Clay(
      skin,
      [
        [[0, 0.5, 0], [0.47, 0.51, 0.44]],
        [[0, 0.9, 0.02], [0.33, 0.28, 0.32]],
        ...sides([0.36, 0.24, 0.08], [0.27, 0.27, 0.33]),
        [[0.1, 0.24, -0.34], [0.25, 0.21, 0.26]],
      ],
      [[pale, [0, 0.52, 0.52], [0.27, 0.45, 0.34]]],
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
      [[pale, [0, 1.02, 0.36], [0.6, 0.215, 0.62]]],
    );
    /** The mouth's height, `turn` radians round from the front. */
    const lip = (turn: number): number => 1.235 + 0.1 * turn ** 2;
    const mouth = [-1.15, -0.8, -0.4, 0, 0.4, 0.8, 1.15];
    /** Plates down the back: made flat to the front, then turned sideways. */
    const ridge = (...plates: [back: number, y: number, tipBack: number, tipY: number, width: number][]) =>
      plates.map(([back, y, tipBack, tipY, width]) =>
        limb(plate, [[back, y, 0], [tipBack, tipY, 0]], [width, width * 0.4], 0.45).rotateY(Math.PI / 2),
      );
    return {
      body: [
        body.mesh(36),
        body.join(limb(skin, [[0.1, 0.24, -0.35], [0.5, 0.17, -0.48], [0.84, 0.2, -0.3], [0.98, 0.42, -0.1]], [0.23, 0.19, 0.12, 0.04])),
        ...both(body.join(ball(skin, [0.35, 0.09, 0.4], [0.19, 0.1, 0.26], [0, 0.15, 0]))),
        ...both(ball(TOOTH, [0.3, 0.07, 0.65], [0.04, 0.04, 0.05])),
        ...both(ball(TOOTH, [0.43, 0.07, 0.62], [0.04, 0.04, 0.05])),
        ...ridge([0.28, 0.86, 0.46, 0.94, 0.11], [0.38, 0.62, 0.58, 0.68, 0.12]),
      ],
      head: [
        head.mesh(50),
        head.line(LINE, [0.008, 0.016, 0.016, 0.016, 0.008], ...mouth.map((turn): [number, number, number] => [0, lip(turn), turn])),
        ...[-0.75, -0.45, -0.15, 0.15, 0.45, 0.75].map((turn) =>
          head.line(TOOTH, [0.036, 0.012], [0, lip(turn) + 0.005, turn], [0, lip(turn) - 0.075, turn]),
        ),
        ...both(head.dot(LINE, 0.12, 1.53, [0.03, 0.022, 0.012])),
        ...head.blush(0, 1.43, 0.95),
        ...ridge([0.12, 1.86, 0.18, 2.04, 0.12], [0.34, 1.7, 0.5, 1.84, 0.13], [0.42, 1.44, 0.6, 1.5, 0.12]),
      ],
      eyes: head.eyes(0.245, 1.72, 0.105),
      eyeHeight: 1.72,
      twitch: {
        // Tiny arms, with two claws each.
        parts: [
          body.join(limb(skin, [[0.3, 0.8, 0.16], [0.4, 0.72, 0.34], [0.32, 0.75, 0.48]], [0.085, 0.07, 0.06])),
          ...[0.29, 0.35].map((x) => ball(TOOTH, [x, 0.755, 0.485], [0.022, 0.022, 0.04])),
        ].flatMap(both),
        pivot: [0, 0.8, 0.16],
        reach: [-0.35, 0, 0],
        onBody: true,
      },
    };
  },

  hippo() {
    const skin: Paint = { color: '#948ee6', roughness: 0.7 };
    const pale = '#eec3e2';
    const body = new Clay(
      skin,
      [
        [[0, 0.48, 0], [0.64, 0.5, 0.52]],
        [[0, 0.86, 0], [0.44, 0.28, 0.36]],
        ...sides([0.4, 0.74, 0.08], [0.18, 0.18, 0.18]),
        ...sides([0.36, 0.2, 0.24], [0.24, 0.2, 0.26]),
      ],
      [[pale, [0, 0.42, 0.54], [0.4, 0.34, 0.3]]],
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
    return {
      body: [
        body.mesh(36),
        // Paws resting on its belly.
        ...both(body.join(limb(skin, [[0.42, 0.78, 0.08], [0.66, 0.56, 0.22], [0.42, 0.44, 0.5]], [0.14, 0.155, 0.135]))),
        ...both(body.join(lined(ball(skin, [0.35, 0.14, 0.48], [0.18, 0.16, 0.13]), pale))),
      ],
      head: [
        head.mesh(50),
        ...both(head.dot({ color: '#6a4a86' }, 0.17, 1.42, [0.045, 0.06, 0.02], { spin: -0.3 })),
        head.line(LINE, [0.008, 0.017, 0.017, 0.008], [0, 1.22, -0.62], [0, 1.16, -0.42], [0, 1.125, -0.2], [0, 1.115, 0], [0, 1.125, 0.2], [0, 1.16, 0.42], [0, 1.22, 0.62]),
        ...both(head.dot(TOOTH, 0.13, 1.073, [0.042, 0.05, 0.03])),
        ...head.blush(0, 1.33, 0.62),
        mirror(ear),
      ],
      eyes: head.eyes(0.225, 1.67, 0.1),
      eyeHeight: 1.67,
      twitch: { parts: [ear], pivot: [0.34, 1.75, -0.05], reach: [0, 0, -0.35] },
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

export function makeAvatar(name: AvatarName): Avatar {
  const animal = ANIMALS[name]();
  const joint = (parent: Group | Mesh, { parts, pivot }: Joint): Mesh => {
    const geometry = mergeGeometries(parts).translate(-pivot[0], -pivot[1], -pivot[2]);
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...pivot).sub(parent.userData.pivot ?? new Vector3());
    mesh.userData.pivot = new Vector3(...pivot);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.set(UNREFLECTED);
    mesh.layers.enable(ON_TABLE);
    parent.add(mesh);
    return mesh;
  };
  const group = new Group();
  const body = joint(group, { parts: animal.body, pivot: [0, 0, 0] });
  const head = joint(group, { parts: animal.head, pivot: NECK });
  const eyes = joint(head, { parts: animal.eyes, pivot: [0, animal.eyeHeight, 0] });
  eyes.castShadow = false;
  const { twitch } = animal;
  const twitching = joint(twitch.onBody ? body : head, twitch);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // Each animal keeps its own time, so they don't blink together.
  const offset = AVATARS.indexOf(name) * 7.3;
  return {
    group,
    update(seconds) {
      const t = seconds + offset;
      eyes.scale.y = 1 - pulse(t, 4.7, 0.4) * 0.92;
      const moving = calm.matches ? 0 : 1;
      const breath = Math.sin(t * 1.7) * moving;
      body.scale.set(1 + breath * 0.008, 1 + breath * 0.012, 1 + breath * 0.014);
      head.position.y = NECK[1] * body.scale.y;
      const tilt = (pulse(t, 13, 3.2) - pulse(t + 6, 17, 3.6)) * moving;
      head.rotation.set(Math.sin(t * 0.6) * 0.015 * moving, Math.sin(t * 0.43) * 0.05 * moving, tilt * 0.13);
      const flick = (pulse(t, 6.1, 0.4) + pulse(t + 0.45, 6.1, 0.4)) * moving;
      twitching.rotation.set(twitch.reach[0] * flick, twitch.reach[1] * flick, twitch.reach[2] * flick);
    },
    dispose() {
      for (const mesh of [body, head, eyes, twitching]) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
    },
  };
}
