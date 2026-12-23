import {
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  Euler,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  RingGeometry,
  SphereGeometry,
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
}

type Point = [x: number, y: number, z: number];

/** How a part is coloured. `glow` is light of its own, for highlights in the eyes. */
interface Paint {
  color: string;
  roughness?: number;
  glow?: number;
}

const FRONT = new Vector3(0, 0, 1);
const INK: Paint = { color: '#140c10', roughness: 0.12 };
const NOSE: Paint = { color: '#2a1717', roughness: 0.25 };
const LINE: Paint = { color: '#3a1d1a', roughness: 0.7 };
const SPARKLE: Paint = { color: '#ffffff', glow: 0.95 };
const BLUSH: Paint = { color: '#ffa39c' };
const TOOTH: Paint = { color: '#fff6e2', roughness: 0.35, glow: 0.08 };

/** Stores the paint in the vertices, so that every part of every avatar shares one material. */
function paint(geometry: BufferGeometry, { color, roughness = 0.78, glow = 0 }: Paint): BufferGeometry {
  const { r, g, b } = new Color(color);
  const count = geometry.getAttribute('position').count;
  geometry.deleteAttribute('uv');
  geometry.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  geometry.setAttribute('finish', new Float32BufferAttribute(Array.from({ length: count }, () => [roughness, glow]).flat(), 2));
  return geometry;
}

/** An ellipsoid. `size` is its half-widths. */
function ball(coat: Paint, at: Point, size: Point, turn: Point = [0, 0, 0]): BufferGeometry {
  const detail = Math.round(Math.min(28, 9 + Math.max(...size) * 50));
  const geometry = new SphereGeometry(1, detail, Math.round(detail * 0.65));
  const rotation = new Quaternion().setFromEuler(new Euler(...turn));
  return paint(geometry.applyMatrix4(new Matrix4().compose(new Vector3(...at), rotation, new Vector3(...size))), coat);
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
  const rings = points.length * (thickest > 0.1 ? 8 : 4);
  const sides = thickest > 0.1 ? 14 : thickest > 0.03 ? 9 : 5;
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

/** Ellipsoids melted into one smooth shape, like clay. Details stick to its surface. */
class Clay {
  readonly lumps: [at: Point, size: Point][];
  readonly softness: number;

  constructor(softness: number, ...lumps: [at: Point, size: Point][]) {
    this.softness = softness;
    this.lumps = lumps;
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
      total += Math.exp(-(near * (near - 1)) / slope / this.softness);
    }
    return -this.softness * Math.log(total);
  }

  /** The first point of the surface met from `from`, and the way it faces there. */
  private hit(from: Vector3, direction: Vector3): { point: Vector3; normal: Vector3 } {
    const point = from.clone();
    for (let i = 0; i < 60; i++) point.addScaledVector(direction, this.distance(point) * 0.7);
    const slope = (x: number, y: number, z: number): number =>
      this.distance(point.clone().add(new Vector3(x, y, z))) - this.distance(point.clone().sub(new Vector3(x, y, z)));
    const e = 0.004;
    return { point, normal: new Vector3(slope(e, 0, 0), slope(0, e, 0), slope(0, 0, e)).normalize() };
  }

  private inFront = (x: number, y: number) => this.hit(new Vector3(x, y, 2.5), new Vector3(0, 0, -1));

  /** The whole shape. The first lump must see all of the surface from its center. */
  mesh(coat: Paint): BufferGeometry {
    const geometry = new SphereGeometry(1, 40, 28);
    const center = new Vector3(...this.lumps[0]![0]);
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const out = new Vector3().fromBufferAttribute(position, i);
      const { point, normal } = this.hit(center.clone().addScaledVector(out, 2.5), out.negate());
      position.setXYZ(i, point.x, point.y, point.z);
      normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return paint(geometry, coat);
  }

  /** An oval of another color, lying on the front of the shape. */
  patch(coat: Paint, x: number, y: number, width: number, height: number, spin = 0): BufferGeometry {
    // Blush lies on top of other patches.
    const lift = coat === BLUSH ? 0.01 : 0.006;
    const geometry = new RingGeometry(0, 1, 32, 5).scale(width, height, 1).rotateZ(spin);
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    for (let i = 0; i < position.count; i++) {
      const { point, normal } = this.inFront(x + position.getX(i), y + position.getY(i));
      point.addScaledVector(normal, lift);
      position.setXYZ(i, point.x, point.y, point.z);
      normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    return paint(geometry, coat);
  }

  /** An ellipsoid half sunk into the front of the shape, lying along its surface. */
  dot(coat: Paint, x: number, y: number, size: Point, spin = 0): BufferGeometry {
    const { point, normal } = this.inFront(x, y);
    const facing = new Quaternion().setFromUnitVectors(FRONT, normal);
    return ball(coat, [0, 0, 0], size, [0, 0, spin]).applyMatrix4(new Matrix4().compose(point, facing, new Vector3(1, 1, 1)));
  }

  /** A line drawn on the front of the shape. */
  line(coat: Paint, thickness: number, ...points: [x: number, y: number][]): BufferGeometry {
    const path = points.map(([x, y]) => this.inFront(x, y).point.toArray() as Point);
    return limb(coat, path, [thickness, thickness]);
  }

  /** Two shiny eyes. Their highlights are on the same side of both, as from one lantern. */
  eyes(x: number, y: number, size: number): BufferGeometry[] {
    return [-x, x].flatMap((side) => {
      const { point, normal } = this.inFront(side, y);
      // Turned only part of the way with the surface, so both look ahead.
      normal.y *= 0.4;
      const facing = new Quaternion().setFromUnitVectors(FRONT, normal.lerp(FRONT, 0.4).normalize());
      const place = new Matrix4().compose(point, facing, new Vector3(1, 1, 1));
      const oval = (coat: Paint, at: Point, half: Point) =>
        ball(coat, at.map((n) => n * size) as Point, half.map((n) => n * size) as Point).applyMatrix4(place);
      return [
        oval(INK, [0, 0, 0.05], [0.88, 1.08, 0.6]),
        oval(SPARKLE, [-0.27, 0.42, 0.55], [0.3, 0.33, 0.12]),
        oval(SPARKLE, [0.32, -0.38, 0.55], [0.14, 0.15, 0.08]),
      ];
    });
  }
}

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

/** A smile from two curves under the nose. */
function smile(head: Clay, y: number, width: number, drop: number): BufferGeometry[] {
  return both(head.line(LINE, 0.016, [0, y], [width * 0.25, y - drop * 0.8], [width * 0.65, y - drop], [width, y - drop * 0.3]));
}

const ANIMALS: Record<AvatarName, () => Animal> = {
  penguin() {
    const navy: Paint = { color: '#2b4a86' };
    const white: Paint = { color: '#fff7ea' };
    const orange: Paint = { color: '#ff9422', roughness: 0.45 };
    const body = new Clay(0.08, [[0, 0.5, 0], [0.52, 0.52, 0.46]], [[0, 0.9, 0], [0.36, 0.3, 0.32]]);
    const head = new Clay(0.05, [[0, 1.42, 0], [0.58, 0.54, 0.52]]);
    const flippers = limb(navy, [[0.4, 0.88, 0], [0.6, 0.66, 0.04], [0.74, 0.4, 0.1]], [0.1, 0.14, 0.07], 0.55);
    return {
      body: [
        body.mesh(navy),
        body.patch(white, 0, 0.52, 0.37, 0.42),
        ...both(ball(orange, [0.22, 0.05, 0.42], [0.17, 0.07, 0.2])),
      ],
      head: [
        head.mesh(navy),
        // Two rounds and a chin make the heart-shaped face.
        ...both(head.patch(white, 0.2, 1.46, 0.235, 0.26, -0.1)),
        head.patch(white, 0, 1.27, 0.37, 0.24),
        ball(orange, [0, 1.36, 0.58], [0.13, 0.075, 0.17], [0.12, 0, 0]),
        ball({ color: '#e0701a', roughness: 0.5 }, [0, 1.31, 0.55], [0.09, 0.05, 0.12], [0.3, 0, 0]),
        limb(navy, [[0, 1.9, 0], [0.02, 2.05, 0], [0.12, 2.12, 0.02]], [0.07, 0.05, 0.02]),
        limb(navy, [[0, 1.9, 0], [-0.05, 2.0, 0], [-0.14, 2.03, 0.02]], [0.07, 0.045, 0.02]),
        ...both(head.patch(BLUSH, 0.31, 1.29, 0.085, 0.06)),
      ],
      eyes: head.eyes(0.2, 1.47, 0.11),
      eyeHeight: 1.47,
      twitch: { parts: both(flippers), pivot: [0, 0.85, 0], reach: [-0.12, 0, 0], onBody: true },
    };
  },

  bear() {
    const fur: Paint = { color: '#8f5236' };
    const cream: Paint = { color: '#f2cf98' };
    const body = new Clay(0.08, [[0, 0.5, 0], [0.52, 0.52, 0.45]], [[0, 0.88, 0], [0.38, 0.28, 0.32]]);
    const head = new Clay(0.07, [[0, 1.42, 0], [0.6, 0.53, 0.5]], [[0, 1.27, 0.12], [0.5, 0.33, 0.4]]);
    const muzzle = new Clay(0.05, [[0, 1.26, 0.46], [0.25, 0.19, 0.17]]);
    const ear = [ball(fur, [0.43, 1.85, -0.04], [0.21, 0.21, 0.12]), ball(cream, [0.44, 1.85, 0.04], [0.13, 0.13, 0.07])];
    return {
      body: [
        body.mesh(fur),
        body.patch(cream, 0, 0.5, 0.29, 0.32),
        ...both(limb(fur, [[0.38, 0.84, 0.05], [0.58, 0.62, 0.2], [0.48, 0.5, 0.46]], [0.13, 0.14, 0.14])),
        ...both(ball(fur, [0.3, 0.13, 0.42], [0.18, 0.18, 0.15])),
        ...both(ball(cream, [0.3, 0.13, 0.52], [0.11, 0.11, 0.08])),
      ],
      head: [
        head.mesh(fur),
        muzzle.mesh(cream),
        muzzle.dot(NOSE, 0, 1.35, [0.1, 0.07, 0.06]),
        ...smile(muzzle, 1.25, 0.12, 0.06),
        ...both(head.patch(BLUSH, 0.4, 1.27, 0.09, 0.065)),
        ...ear.map(mirror),
      ],
      eyes: head.eyes(0.24, 1.5, 0.108),
      eyeHeight: 1.5,
      twitch: { parts: ear, pivot: [0.38, 1.7, -0.04], reach: [0, 0, -0.16] },
    };
  },

  bunny() {
    const fur: Paint = { color: '#fff0ec' };
    const pink: Paint = { color: '#f59aa8' };
    const body = new Clay(0.08, [[0, 0.48, 0], [0.47, 0.5, 0.42]], [[0, 0.88, 0], [0.32, 0.28, 0.3]]);
    const head = new Clay(0.07, [[0, 1.4, 0], [0.55, 0.5, 0.49]], [[0.2, 1.22, 0.12], [0.33, 0.27, 0.36]], [[-0.2, 1.22, 0.12], [0.33, 0.27, 0.36]]);
    const upright = [
      limb(fur, [[-0.2, 1.75, -0.05], [-0.27, 2.15, -0.06], [-0.32, 2.6, -0.04]], [0.12, 0.17, 0.1], 0.55),
      limb(pink, [[-0.22, 1.86, 0.03], [-0.27, 2.15, 0.03], [-0.31, 2.5, 0.03]], [0.06, 0.1, 0.05], 0.4),
    ];
    return {
      body: [
        body.mesh(fur),
        body.patch({ color: '#ffffff' }, 0, 0.48, 0.25, 0.31),
        ...both(limb(fur, [[0.33, 0.82, 0.05], [0.5, 0.62, 0.2], [0.38, 0.52, 0.42]], [0.11, 0.12, 0.12])),
        ...both(ball(fur, [0.27, 0.09, 0.42], [0.15, 0.1, 0.26])),
      ],
      head: [
        head.mesh(fur),
        limb(fur, [[0.2, 1.75, -0.05], [0.3, 2.12, -0.06], [0.5, 2.3, 0], [0.69, 2.08, 0.08]], [0.12, 0.16, 0.16, 0.09], 0.6),
        limb(pink, [[0.22, 1.86, 0.03], [0.31, 2.1, 0.04], [0.48, 2.23, 0.1], [0.63, 2.06, 0.16]], [0.06, 0.09, 0.09, 0.05], 0.4),
        head.dot(pink, 0, 1.33, [0.065, 0.045, 0.04]),
        ...smile(head, 1.28, 0.11, 0.055),
        ...both(head.dot(TOOTH, 0.032, 1.19, [0.034, 0.055, 0.025])),
        ...both(head.patch(BLUSH, 0.36, 1.25, 0.095, 0.07)),
      ],
      eyes: head.eyes(0.24, 1.44, 0.115),
      eyeHeight: 1.44,
      twitch: { parts: upright, pivot: [-0.2, 1.75, -0.05], reach: [0, 0, 0.14] },
    };
  },

  dog() {
    const fur: Paint = { color: '#efb765' };
    const brown: Paint = { color: '#7a4020' };
    const white: Paint = { color: '#fff4e0' };
    const collar: Paint = { color: '#1c9aa8', roughness: 0.4 };
    const body = new Clay(0.08, [[0, 0.48, 0], [0.48, 0.5, 0.43]], [[0, 0.88, 0], [0.34, 0.28, 0.31]]);
    const head = new Clay(0.07, [[0, 1.43, 0], [0.55, 0.52, 0.5]]);
    const muzzle = new Clay(0.05, [[0, 1.27, 0.45], [0.2, 0.17, 0.2]], [[0.12, 1.23, 0.48], [0.15, 0.13, 0.16]], [[-0.12, 1.23, 0.48], [0.15, 0.13, 0.16]]);
    const ear = limb(brown, [[0.36, 1.82, -0.02], [0.62, 1.74, 0], [0.7, 1.4, 0.06], [0.68, 1.12, 0.1]], [0.09, 0.15, 0.2, 0.12], 0.5);
    return {
      body: [
        body.mesh(fur),
        body.patch(white, 0, 0.56, 0.27, 0.38),
        ball(collar, [0, 0.98, 0.02], [0.4, 0.075, 0.37]),
        ball({ color: '#ffd04a', roughness: 0.25 }, [0, 0.86, 0.39], [0.08, 0.08, 0.035]),
        ...both(limb(fur, [[0.35, 0.82, 0.05], [0.53, 0.62, 0.2], [0.42, 0.5, 0.44]], [0.12, 0.13, 0.13])),
        ...both(ball(white, [0.42, 0.49, 0.5], [0.13, 0.12, 0.1])),
        ...both(ball(fur, [0.28, 0.1, 0.42], [0.16, 0.12, 0.22])),
      ],
      head: [
        head.mesh(fur),
        // A patch around one eye, and a blaze between them.
        head.patch({ color: '#a45c30' }, 0.24, 1.54, 0.18, 0.22, -0.2),
        muzzle.mesh(white),
        muzzle.dot(NOSE, 0, 1.38, [0.1, 0.075, 0.07]),
        ...smile(muzzle, 1.27, 0.16, 0.07),
        ball({ color: '#f0607a', roughness: 0.4 }, [0, 1.11, 0.58], [0.075, 0.12, 0.035], [-0.2, 0, 0]),
        ...both(head.patch(BLUSH, 0.4, 1.26, 0.08, 0.06)),
        mirror(ear),
      ],
      eyes: head.eyes(0.23, 1.53, 0.11),
      eyeHeight: 1.53,
      twitch: { parts: [ear], pivot: [0.4, 1.8, 0], reach: [0, 0, 0.16] },
    };
  },

  reindeer() {
    const fur: Paint = { color: '#c79a78' };
    const cream: Paint = { color: '#f6dcb4' };
    const antler: Paint = { color: '#6b432a' };
    const scarf: Paint = { color: '#2f8f5b' };
    const body = new Clay(0.08, [[0, 0.48, 0], [0.46, 0.5, 0.41]], [[0, 0.88, 0], [0.32, 0.28, 0.3]]);
    const head = new Clay(0.08, [[0, 1.45, 0], [0.5, 0.5, 0.47]], [[0, 1.24, 0.2], [0.34, 0.27, 0.36]]);
    const muzzle = new Clay(0.05, [[0, 1.2, 0.42], [0.27, 0.2, 0.2]]);
    const ear = [
      limb(fur, [[0.4, 1.66, -0.05], [0.62, 1.7, -0.02], [0.84, 1.62, 0.02]], [0.08, 0.13, 0.05], 0.55),
      limb(cream, [[0.48, 1.67, 0.03], [0.62, 1.69, 0.06], [0.76, 1.64, 0.07]], [0.03, 0.07, 0.03], 0.4),
    ];
    return {
      body: [
        body.mesh(fur),
        body.patch(cream, 0, 0.5, 0.26, 0.33),
        ball(scarf, [0, 0.96, 0.02], [0.42, 0.11, 0.39]),
        limb(scarf, [[0.16, 0.95, 0.34], [0.2, 0.78, 0.44], [0.21, 0.58, 0.47]], [0.08, 0.09, 0.09], 0.45),
        ...both(limb(fur, [[0.33, 0.82, 0.05], [0.5, 0.62, 0.2], [0.4, 0.5, 0.42]], [0.11, 0.12, 0.11])),
        ...both(ball(antler, [0.39, 0.49, 0.48], [0.115, 0.11, 0.1])),
        ...both(ball(antler, [0.27, 0.1, 0.44], [0.15, 0.12, 0.17])),
      ],
      head: [
        head.mesh(fur),
        muzzle.mesh(cream),
        ball({ color: '#f02a20', roughness: 0.16, glow: 0.3 }, [0, 1.32, 0.6], [0.125, 0.115, 0.11]),
        ...smile(muzzle, 1.17, 0.13, 0.06),
        ...both(limb(antler, [[0.17, 1.84, -0.04], [0.28, 2.1, -0.06], [0.5, 2.28, -0.04], [0.54, 2.56, 0]], [0.06, 0.06, 0.055, 0.045])),
        ...both(limb(antler, [[0.27, 2.08, -0.06], [0.2, 2.24, -0.03], [0.2, 2.4, 0]], [0.05, 0.05, 0.042])),
        ...both(limb(antler, [[0.44, 2.24, -0.05], [0.62, 2.28, -0.02], [0.74, 2.42, 0]], [0.05, 0.05, 0.042])),
        ...[-0.08, 0, 0.08].map((x) => limb(antler, [[x * 0.6, 1.9, 0], [x, 1.93, 0.16], [x * 1.6, 1.84, 0.3]], [0.06, 0.055, 0.02])),
        ...both(head.patch(BLUSH, 0.36, 1.33, 0.08, 0.06)),
        ...ear.map(mirror),
      ],
      eyes: head.eyes(0.22, 1.54, 0.11),
      eyeHeight: 1.53,
      twitch: { parts: ear, pivot: [0.42, 1.66, -0.05], reach: [0, 0, 0.2] },
    };
  },

  't-rex'() {
    const skin: Paint = { color: '#5fae48', roughness: 0.6 };
    const pale: Paint = { color: '#eef0a4', roughness: 0.65 };
    const spike: Paint = { color: '#ff9a3c', roughness: 0.55 };
    const body = new Clay(0.08, [[0, 0.48, 0], [0.48, 0.5, 0.44]], [[0, 0.9, 0], [0.33, 0.28, 0.32]]);
    const head = new Clay(
      0.07,
      [[0, 1.53, 0.02], [0.48, 0.42, 0.42]],
      [[0, 1.4, 0.42], [0.37, 0.22, 0.36]],
      [[0.25, 1.76, 0.12], [0.19, 0.2, 0.2]],
      [[-0.25, 1.76, 0.12], [0.19, 0.2, 0.2]],
    );
    const jaw = new Clay(0.05, [[0, 1.09, 0.24], [0.36, 0.13, 0.42]]);
    const arm = [
      limb(skin, [[0.36, 0.78, 0.2], [0.44, 0.7, 0.38], [0.36, 0.72, 0.52]], [0.075, 0.065, 0.055]),
      ...[0.03, -0.03].map((x) => ball(TOOTH, [0.36 + x, 0.73, 0.575], [0.02, 0.022, 0.035])),
    ];
    return {
      body: [
        body.mesh(skin),
        body.patch(pale, 0, 0.5, 0.28, 0.4),
        limb(skin, [[0, 0.25, -0.25], [0.45, 0.17, -0.4], [0.85, 0.24, -0.2], [1.0, 0.5, -0.02]], [0.3, 0.22, 0.13, 0.05]),
        ...both(ball(skin, [0.32, 0.12, 0.4], [0.19, 0.13, 0.26])),
      ],
      head: [
        head.mesh(skin),
        jaw.mesh(pale),
        ball({ color: '#a8323f' }, [0, 1.17, 0.26], [0.34, 0.1, 0.4]),
        // Teeth along the edge of the upper lip.
        ...[-0.24, -0.085, 0.085, 0.24].map((x) => {
          const z = 0.42 + 0.26 * Math.sqrt(1 - (x / 0.32) ** 2);
          return limb(TOOTH, [[x, 1.28, z], [x, 1.135, z]], [0.065, 0.035]);
        }),
        ...both(head.dot(LINE, 0.12, 1.53, [0.032, 0.024, 0.015])),
        ...both(head.patch(BLUSH, 0.32, 1.4, 0.075, 0.055)),
        // Plates down the back of the head, made flat to the front and then turned sideways.
        ...[[-0.08, 1.86, -0.1, 2.2], [0.2, 1.82, 0.32, 2.12], [0.36, 1.6, 0.6, 1.78], [0.38, 1.32, 0.62, 1.38]].map(([x, y, tipX, tipY]) =>
          limb(spike, [[x!, y!, 0], [tipX!, tipY!, 0]], [0.17, 0.05], 0.5).rotateY(Math.PI / 2),
        ),
      ],
      eyes: head.eyes(0.25, 1.75, 0.115),
      eyeHeight: 1.75,
      twitch: { parts: arm.flatMap(both), pivot: [0, 0.78, 0.2], reach: [-0.35, 0, 0], onBody: true },
    };
  },

  hippo() {
    const skin: Paint = { color: '#8f84d2', roughness: 0.55 };
    const pale: Paint = { color: '#d9b6d8', roughness: 0.6 };
    const pink: Paint = { color: '#f08fa8' };
    const body = new Clay(0.08, [[0, 0.5, 0], [0.56, 0.52, 0.47]], [[0, 0.88, 0], [0.4, 0.28, 0.34]]);
    const head = new Clay(0.08, [[0, 1.48, 0], [0.46, 0.44, 0.42]], [[0, 1.24, 0.1], [0.5, 0.3, 0.38]]);
    const muzzle = new Clay(0.08, [[0, 1.2, 0.4], [0.5, 0.25, 0.28]], [[0.25, 1.3, 0.42], [0.25, 0.2, 0.25]], [[-0.25, 1.3, 0.42], [0.25, 0.2, 0.25]]);
    const ear = [ball(skin, [0.38, 1.87, -0.05], [0.1, 0.12, 0.07], [0, 0, -0.5]), ball(pink, [0.385, 1.875, 0], [0.055, 0.07, 0.04], [0, 0, -0.5])];
    return {
      body: [
        body.mesh(skin),
        body.patch(pale, 0, 0.48, 0.33, 0.33),
        ...both(limb(skin, [[0.4, 0.84, 0.05], [0.6, 0.62, 0.2], [0.48, 0.48, 0.46]], [0.13, 0.14, 0.14])),
        ...both(ball(skin, [0.32, 0.12, 0.42], [0.19, 0.16, 0.17])),
      ],
      head: [
        head.mesh(skin),
        muzzle.mesh(pale),
        ...both(muzzle.dot({ color: '#6a4a86' }, 0.17, 1.41, [0.05, 0.065, 0.02], -0.3)),
        muzzle.line(LINE, 0.017, [-0.34, 1.2], [-0.18, 1.12], [0, 1.1], [0.18, 1.12], [0.34, 1.2]),
        ...both(muzzle.dot(TOOTH, 0.13, 1.075, [0.055, 0.06, 0.035])),
        ...both(muzzle.patch(BLUSH, 0.36, 1.28, 0.075, 0.055)),
        ...ear.map(mirror),
      ],
      eyes: head.eyes(0.22, 1.63, 0.108),
      eyeHeight: 1.63,
      twitch: { parts: ear, pivot: [0.34, 1.78, -0.05], reach: [0, 0, -0.35] },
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
  material.emissiveNode = color.mul(finish.y.add(edge.mul(0.3)).add(0.07));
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
  };
}
