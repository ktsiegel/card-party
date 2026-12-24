// The animals are made of these shapes: smooth clay, with details that stick to its surface.

import {
  type BufferGeometry,
  CatmullRomCurve3,
  Color,
  Euler,
  Float32BufferAttribute,
  MathUtils,
  Matrix4,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three/webgpu';

const { smoothstep } = MathUtils;

export type Point = [x: number, y: number, z: number];
/** A place on the front of some clay, or `turn` radians round from it. */
export type Spot = [x: number, y: number, turn?: number];
/** An ellipsoid of clay, or a dab of color on it. `size` is its half-widths. */
export type Lump = [at: Point, size: Point];

/** How a part is colored. `glow` is light of its own, for highlights in the eyes. */
export interface Paint {
  color: string;
  roughness?: number;
  glow?: number;
}

export const NOSE: Paint = { color: '#2a1717', roughness: 0.25 };
export const LINE: Paint = { color: '#3a1d1a', roughness: 0.7 };
export const TOOTH: Paint = { color: '#fffaf0', roughness: 0.35, glow: 0.15 };
const INK: Paint = { color: '#120b10', roughness: 0.12 };
const SPARKLE: Paint = { color: '#ffffff', glow: 0.95 };
const MOUTH: Paint = { color: '#7c1f2c', roughness: 0.6 };
const BLUSH = '#ff8d8a';

const FRONT = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
/** How far lumps of clay melt into each other. */
const SOFTNESS = 0.07;

/** Lets `change` move each vertex and turn its normal. */
function reshape(geometry: BufferGeometry, change: (point: Vector3, normal: Vector3, i: number) => void): BufferGeometry {
  const position = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    const point = new Vector3().fromBufferAttribute(position, i);
    const normal = new Vector3().fromBufferAttribute(normals, i);
    change(point, normal, i);
    position.setXYZ(i, point.x, point.y, point.z);
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return geometry;
}

/** Stores the paint in the vertices, so that every part of every animal shares one material. */
function paint(geometry: BufferGeometry, { color, roughness = 0.78, glow = 0 }: Paint): BufferGeometry {
  const { count } = geometry.getAttribute('position');
  const fill = (...values: number[]) => new Float32BufferAttribute(Array.from({ length: count }, () => values).flat(), values.length);
  geometry.deleteAttribute('uv');
  geometry.setAttribute('color', fill(...new Color(color).toArray()));
  geometry.setAttribute('second', fill(0, 0, 0, 0));
  geometry.setAttribute('finish', fill(roughness, glow));
  return geometry;
}

/**
 * Gives each vertex a second color, and how much of it shows: none at 0, all at 1. The amount goes on past
 * both, so that it varies evenly and its edge, found for each pixel, is smooth however few vertices there are.
 */
export function repaint(geometry: BufferGeometry, second: (point: Vector3, normal: Vector3, i: number) => [color: string, amount: number]): BufferGeometry {
  const seconds = geometry.getAttribute('second');
  return reshape(geometry, (point, normal, i) => {
    const [color, amount] = second(point, normal, i);
    const { r, g, b } = new Color(color);
    seconds.setXYZW(i, r, g, b, amount);
  });
}

/** Another color on the side that faces forward: the inside of an ear, or the sole of a foot. */
export const lined = (geometry: BufferGeometry, color: string): BufferGeometry => repaint(geometry, (_, { z }) => [color, (z - 0.76) / 0.16]);

/** What a face can do. Each is a morph target of the parts it changes. */
export const EXPRESSIONS = ['shut', 'joy', 'flat', 'wail', 'laugh'] as const;

/** Gives part of a face other shapes, with as many vertices, for some expressions. */
export function express(part: BufferGeometry, shapes: Partial<Record<(typeof EXPRESSIONS)[number], BufferGeometry>>): BufferGeometry {
  part.morphAttributes.position = EXPRESSIONS.map((name) => (shapes[name] ?? part).getAttribute('position').clone());
  return part;
}

/** An ellipsoid. */
export function ball(coat: Paint, at: Point, size: Point, turn: Point = [0, 0, 0]): BufferGeometry {
  const detail = Math.round(Math.min(20, 9 + Math.max(...size) * 60));
  const geometry = new SphereGeometry(1, detail, Math.round(detail * 0.65));
  const rotation = new Quaternion().setFromEuler(new Euler(...turn));
  return paint(geometry.applyMatrix4(new Matrix4().compose(new Vector3(...at), rotation, new Vector3(...size))), coat);
}

/** A ring round the neck. */
export function ring(coat: Paint, y: number, width: number, thickness: number): BufferGeometry {
  const geometry = new TorusGeometry(width, thickness, 10, 32).rotateX(Math.PI / 2).scale(1, 1.25, 0.92);
  return paint(geometry.translate(0, y, 0.01), coat);
}

/** A rounded tube through `points`, as thick as `radii` along the way. `flat` squashes it front to back. */
export function limb(coat: Paint, points: Point[], radii: number[], flat = 1): BufferGeometry {
  const [ox, oy, oz] = points[0]!;
  const curve = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x - ox, y - oy, (z - oz) / flat)));
  const length = curve.getLength();
  // More rings towards the ends, to round them off.
  const ease = (t: number): number => (1 - Math.cos(t * Math.PI)) / 2;
  const even = curve.getUtoTmapping.bind(curve);
  curve.getUtoTmapping = (u, distance) => even(ease(u), distance);
  const thickest = Math.max(...radii);
  const rings = points.length * (thickest > 0.1 ? 6 : 4);
  const corners = thickest > 0.1 ? 14 : thickest > 0.03 ? 9 : 6;
  const cap = Math.max(radii[0]!, radii.at(-1)!) / length;
  const radius = (t: number): number => {
    const at = t * (radii.length - 1);
    const i = Math.min(Math.floor(at), radii.length - 2);
    const end = Math.max(0, 1 - Math.min(t, 1 - t) / cap);
    return (radii[i]! + (radii[i + 1]! - radii[i]!) * ease(at - i)) * Math.sqrt(1 - end * end);
  };
  const tube = reshape(new TubeGeometry(curve, rings, 1, corners), (point, normal, i) => {
    const along = Math.floor(i / (corners + 1)) / rings;
    const t = ease(along);
    point.addScaledVector(normal, radius(t) - 1);
    const [from, to] = [Math.max(0, t - 0.01), Math.min(1, t + 0.01)];
    const slope = (radius(to) - radius(from)) / ((to - from) * length);
    normal.addScaledVector(curve.getTangentAt(along), -slope).normalize();
  });
  return paint(tube.scale(1, 1, flat).translate(ox, oy, oz), coat);
}

/** The same part on the animal's other side. */
export function mirror(geometry: BufferGeometry): BufferGeometry {
  const copy = geometry.clone().scale(-1, 1, 1);
  // Mirroring turns the triangles inside out.
  copy.setIndex([...copy.getIndex()!.array].reverse());
  for (const shape of copy.morphAttributes.position ?? []) shape.applyMatrix4(new Matrix4().makeScale(-1, 1, 1));
  return copy;
}
export const both = (geometry: BufferGeometry): BufferGeometry[] => [geometry, mirror(geometry)];
/** The same lump on both sides. */
export const sides = ([x, y, z]: Point, size: Point): Lump[] => [[[x, y, z], size], [[-x, y, z], size]];

/** Ellipsoids melted into one smooth shape. */
export class Clay {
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
      // Not Math.hypot, which makes building the animals half as slow again.
      const near = Math.sqrt(dx ** 2 + dy ** 2 + dz ** 2);
      const slope = Math.sqrt((dx / size[0]) ** 2 + (dy / size[1]) ** 2 + (dz / size[2]) ** 2);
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
  private touch(x: number, y: number, turn = 0): Vector3 {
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
    const uv = geometry.getAttribute('uv');
    reshape(geometry, (point, normal, i) => {
      // The sphere's pole faces forward, with more rings near it, where the details are.
      const around = uv.getX(i) * Math.PI * 2;
      const back = (1 - uv.getY(i)) ** 1.25 * Math.PI;
      const out = new Vector3(-Math.cos(around) * Math.sin(back), -Math.sin(around) * Math.sin(back), Math.cos(back));
      point.copy(this.hit(center.clone().addScaledVector(out, 2.5), out.negate()));
      normal.copy(this.normal(point));
    });
    return repaint(paint(geometry, this.coat), (point) => this.dabAt(point));
  }

  /** Smooths the shading where another part comes out of this shape, so that it looks grown, not stuck on. */
  join(part: BufferGeometry): BufferGeometry {
    return reshape(part, (point, normal) => {
      normal.copy(this.normal(point).lerp(normal, smoothstep(this.distance(point), 0, 0.12)).normalize());
    });
  }

  /** An oval of color lying on the shape, fading out over the outer `fade` of its width. */
  patch(color: string, x: number, y: number, width: number, height: number, { turn = 0, spin = 0, fade = 0 } = {}): BufferGeometry {
    const geometry = fade ? new RingGeometry(0, 1, 20, 4) : new RingGeometry(0, 1, 36, 3);
    /** How far each vertex is from the middle, 1 at the edge. */
    const out: number[] = [];
    reshape(geometry, (point, normal) => {
      out.push(point.length());
      point.multiply(new Vector3(width, height, 1)).applyAxisAngle(FRONT, spin);
      point.copy(this.touch(x + point.x, y + point.y, turn));
      normal.copy(this.normal(point));
      point.addScaledVector(normal, fade ? 0.003 : 0.018);
    });
    return repaint(paint(geometry, { ...this.coat, color }), (point, _, i) => {
      const [dab, amount] = this.dabAt(point);
      const under = new Color(this.coat.color).lerp(new Color(dab), smoothstep(amount, 0, 1));
      return [`#${under.getHexString()}`, fade ? 0.33 + (0.67 * (out[i]! - 1 + fade)) / fade : 0];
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
    const opened = (at: number, wide: number, high: number, top = high): BufferGeometry =>
      reshape(hidden.clone(), (point, normal) => {
        const [x, up, out] = [normal.x * wide, normal.y * high, normal.z];
        point.copy(this.touch(x, at + Math.min(up, top + 0.25 * Math.abs(x))));
        normal.copy(this.normal(point));
        point.addScaledVector(normal, 0.006 + out * 0.012);
      });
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
      const eye = (detail: number, coat: Paint, at: Point, half: Point) =>
        paint(new SphereGeometry(1, detail, Math.round(detail * 0.6)).scale(...half).translate(...at), coat);
      return [
        // Brown light gathers at the bottom, opposite the highlight.
        repaint(eye(18, INK, [0, 0, 0.16], [0.88, 1.06, 0.55]), ({ x, y }) => ['#8a4a22', 0.75 * smoothstep(-y - Math.abs(x) * 0.4, 0.25, 1)]),
        eye(16, SPARKLE, [-0.27, 0.38, 0.62], [0.28, 0.3, 0.1]),
        eye(10, SPARKLE, [0.3, -0.36, 0.64], [0.13, 0.13, 0.06]),
      ].map((part, i) => {
        const closed = (height: number, bend: number) =>
          reshape(part.clone(), (point) => {
            const { x, y, z } = point;
            if (i) point.set(0, height, 0);
            else point.set(x, y * 0.11 + height + x * x * bend - x * Math.sign(side) * 0.18, z);
          }).applyMatrix4(place);
        const [shut, joy] = [closed(-0.35, 0.4), closed(0.3, -0.6)];
        return express(part.applyMatrix4(place), { shut, joy });
      });
    });
  }
}
