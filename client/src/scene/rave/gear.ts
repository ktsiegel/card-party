// What the dancers wear. Each piece is made to fit the animal, and tied to one of its bones.

import { type BufferGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, LatheGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3 } from 'three/webgpu';
import { ball, limb, mirror, type Paint, paint, type Point } from '../animals/clay';
import type { Parts } from '../animals/rig';
import { foot } from '../animals/rig';

/** Which bone carries a piece. Hands are at +x and at -x. */
export type On = 'chest' | 'hips' | 'head' | 'hand' | 'otherHand' | 'foot' | 'otherFoot';
export interface Piece {
  part: BufferGeometry;
  on: On;
}

/** Stands for the first or second bright color of whoever wears it. */
export const [FIRST, SECOND] = ['#010000', '#020000'];
const GLOW = 1.5;
const glowing = (color: string): Paint => ({ color, glow: GLOW });
const cloth = (color: string): Paint => ({ color, glow: 0 });
const BLACK: Paint = { color: '#0e0d13' };

/** A closed band round some clay at a height, `off` its surface. */
function band(at: (turn: number) => Vector3, normal: (point: Vector3) => Vector3, coat: Paint, thick: number, off: number, from = -Math.PI, to = Math.PI, tall = 1): BufferGeometry {
  const whole = to - from > 6.2;
  const steps = 26;
  const points = Array.from({ length: whole ? steps : steps + 1 }, (_, i) => {
    const point = at(from + ((to - from) * i) / steps);
    return point.addScaledVector(normal(point), off);
  });
  const tube = new TubeGeometry(new CatmullRomCurve3(points, whole), steps * 2, thick, 6, whole);
  if (tall !== 1) {
    const position = tube.getAttribute('position');
    const curve = new CatmullRomCurve3(points, whole);
    for (let i = 0; i < position.count; i++) {
      const middle = curve.getPointAt(Math.min(1, Math.floor(i / 7) / (steps * 2)));
      position.setY(i, middle.y + (position.getY(i) - middle.y) * tall);
    }
    tube.computeVertexNormals();
  }
  return paint(tube, coat);
}

const crown = ({ clay }: Parts, x = 0, z = -0.02): Vector3 => clay.head.hit(new Vector3(x, 3, z), new Vector3(0, -1, 0));

export const GEAR = {
  /** One wide lens across both eyes. */
  visor({ clay, eye }: Parts): Piece[] {
    const [, y] = eye;
    return [
      { part: band((turn) => clay.head.touch(0, y, turn), (at) => clay.head.normal(at).setY(0).normalize(), glowing(FIRST), 0.05, 0.05, -1.05, 1.05, 2.3), on: 'head' },
      { part: band((turn) => clay.head.touch(0, y, turn), (at) => clay.head.normal(at).setY(0).normalize(), BLACK, 0.025, 0.025, 1, Math.PI * 2 - 1, 1.6), on: 'head' },
    ];
  },
  /** Round dark glasses with bright rims. */
  shades({ clay, eye: [x, y, size] }: Parts): Piece[] {
    const reach = Math.max(size * 1.65, 0.15);
    const out = Math.max(x, reach + 0.03);
    const lens = (side: number): BufferGeometry[] => {
      const at = clay.head.touch(side * out, y);
      const front = Math.max(at.z, clay.head.touch(side * x, y).z) + 0.09;
      const place = (part: BufferGeometry): BufferGeometry => part.rotateY(side * 0.22).translate(side * out, y, front);
      return [place(ball({ color: '#0b0a12', glow: 0.02 }, [0, 0, 0], [reach, reach, 0.03])), place(paint(new TorusGeometry(reach, 0.026, 6, 22), glowing(FIRST)))];
    };
    return [...lens(1), ...lens(-1)].map((part) => ({ part, on: 'head' as const }));
  },
  bucket(parts: Parts): Piece[] {
    const top = crown(parts).y;
    const width = Math.max(0.3, Math.abs(parts.clay.head.hit(new Vector3(2, top - 0.16, 0), new Vector3(-1, 0, 0)).x) + 0.03);
    const shape = [[0, 0.17], [width * 0.72, 0.165], [width * 0.84, 0.12], [width, -0.1], [width * 1.42, -0.25], [width * 1.44, -0.28], [width * 0.98, -0.14]].map(([x, y]) => new Vector2(x, y));
    const hat = new LatheGeometry(shape.reverse(), 22).rotateX(-0.12).translate(0, top - 0.02, -0.03);
    return [{ part: paint(hat, { ...cloth(FIRST), glow: 0.12 }), on: 'head' }];
  },
  headphones({ clay, eye }: Parts): Piece[] {
    const side = clay.head.touch(0, eye[1] - 0.02, Math.PI / 2);
    const top = clay.head.hit(new Vector3(0, 3, 0.06), new Vector3(0, -1, 0));
    const arch: Point[] = Array.from({ length: 9 }, (_, i) => {
      const angle = (i / 8) * Math.PI;
      return [Math.cos(angle) * (side.x + 0.07), side.y + Math.sin(angle) * (top.y - side.y + 0.06), 0.06];
    });
    const cup = (x: number): BufferGeometry[] => [
      ball(BLACK, [x * (side.x + 0.05), side.y, 0.04], [0.1, 0.2, 0.2]),
      paint(new TorusGeometry(0.125, 0.026, 6, 20).rotateY(Math.PI / 2).translate(x * (side.x + 0.14), side.y, 0.04), glowing(FIRST)),
    ];
    return [limb(BLACK, arch, [0.045, 0.06, 0.045]), ...cup(1), ...cup(-1)].map((part) => ({ part, on: 'head' as const }));
  },
  /** A tube of light round the neck. */
  necklace({ clay }: Parts): Piece[] {
    const ring = (y: number, coat: Paint, off: number) => ({ part: band((turn) => clay.body.touch(0, y, turn), (at) => clay.body.normal(at), coat, 0.026, off), on: 'chest' as const });
    return [ring(0.84, glowing(FIRST), 0.05), ring(0.76, glowing(SECOND), 0.05)];
  },
  /** Rings of light at both wrists. */
  bracelets({ arm }: Parts): Piece[] {
    const [hand, elbow] = [new Vector3(...arm.hand), new Vector3(...arm.elbow)];
    const way = elbow.clone().sub(hand).normalize();
    const ring = (far: number, coat: Paint): BufferGeometry => {
      const torus = new TorusGeometry(0.125, 0.026, 6, 18).lookAt(way);
      const at = hand.clone().addScaledVector(way, far);
      return paint(torus.translate(at.x, at.y, at.z), coat);
    };
    const both = [ring(0.09, glowing(FIRST)), ring(0.155, glowing(SECOND))];
    return both.flatMap((part) => [{ part: mirror(part), on: 'otherHand' as const }, { part, on: 'hand' as const }]);
  },
  /** A stick of light in each hand. */
  sticks({ arm }: Parts): Piece[] {
    const [hand, elbow] = [new Vector3(...arm.hand), new Vector3(...arm.elbow)];
    const way = hand.clone().sub(elbow).normalize();
    const at = (far: number): Point => hand.clone().addScaledVector(way, far).add(new Vector3(0.02, 0, 0.03)).toArray();
    const stick = (color: string): BufferGeometry => limb(glowing(color), [at(-0.02), at(0.5)], [0.036, 0.036]);
    return [{ part: mirror(stick(SECOND)), on: 'otherHand' }, { part: stick(FIRST), on: 'hand' }];
  },
  /** Fluffy boots. */
  boots(): Piece[] {
    const boot = [ball({ ...cloth(SECOND), glow: 0.22 }, [0.23, foot(0.13), 0.06], [0.2, 0.135, 0.25]), ball({ ...cloth(SECOND), glow: 0.22 }, [0.21, foot(0.27), 0.01], [0.19, 0.1, 0.19])];
    return boot.flatMap((part) => [{ part: mirror(part), on: 'otherFoot' as const }, { part, on: 'foot' as const }]);
  },
  /** Two pairs of fluffy wings on the back. */
  wings({ clay }: Parts): Piece[] {
    const back = clay.body.touch(0, 0.66, Math.PI).z;
    const wing = [
      limb({ ...cloth(FIRST), glow: 0.35 }, [[0.05, 0.62, back], [0.4, 0.92, back - 0.14], [0.78, 1.18, back - 0.2]], [0.08, 0.24, 0.1], 0.3),
      limb({ ...cloth(FIRST), glow: 0.35 }, [[0.05, 0.56, back], [0.36, 0.5, back - 0.14], [0.62, 0.36, back - 0.18]], [0.07, 0.17, 0.08], 0.3),
    ];
    return wing.flatMap((part) => [{ part: mirror(part), on: 'chest' as const }, { part, on: 'chest' as const }]);
  },
  /** A short net skirt that sticks out. */
  tutu({ clay }: Parts): Piece[] {
    const width = clay.body.touch(0, 0.24, Math.PI / 2).x;
    const layers = [0, 1].map((i) => {
      const geometry = new LatheGeometry([new Vector2(width * 0.93, 0.3 - i * 0.05), new Vector2(width * 1.5, 0.21 - i * 0.1), new Vector2(width * 1.48, 0.19 - i * 0.1), new Vector2(width * 0.9, 0.24 - i * 0.05)].reverse(), 40);
      const position = geometry.getAttribute('position');
      for (let j = 0; j < position.count; j++) {
        const out = Math.hypot(position.getX(j), position.getZ(j));
        const angle = Math.atan2(position.getZ(j), position.getX(j));
        position.setY(j, position.getY(j) + Math.sin(angle * 10 + i * 2) * 0.05 * ((out - width) / (width * 0.5)));
      }
      geometry.computeVertexNormals();
      return paint(geometry, { ...cloth(i ? SECOND : FIRST), glow: 0.2 });
    });
    return layers.map((part) => ({ part, on: 'hips' as const }));
  },
  /** A vest with two bright stripes. */
  vest({ clay }: Parts): Piece[] {
    const [rows, columns] = [9, 26];
    const [low, high] = [0.26, 0.86];
    const points: number[] = [];
    const normals: number[] = [];
    const index: number[] = [];
    const stripes: boolean[] = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column <= columns; column++) {
        // Open at the front.
        const turn = 0.2 + (column / columns) * (Math.PI * 2 - 0.4);
        const at = clay.body.touch(0, low + ((high - low) * row) / (rows - 1), turn);
        const normal = clay.body.normal(at);
        at.addScaledVector(normal, 0.03);
        points.push(...at.toArray());
        normals.push(...normal.toArray());
        stripes.push(row === 2 || row === 3 || row === 5);
        if (row && column) {
          const here = row * (columns + 1) + column;
          index.push(here - 1, here - columns - 1, here, here - 1, here - columns - 2, here - columns - 1);
        }
      }
    }
    const geometry = new LatheGeometry();
    geometry.setIndex(index);
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array((points.length / 3) * 2), 2));
    paint(geometry, { ...cloth(FIRST), glow: 0.16 });
    const [color, finish] = [geometry.getAttribute('color'), geometry.getAttribute('finish')];
    stripes.forEach((on, i) => {
      if (!on) return;
      color.setXYZ(i, ...(new Color('#e8f0ff').toArray() as [number, number, number]));
      finish.setY(i, 0.35);
    });
    return [{ part: geometry, on: 'chest' }];
  },
} satisfies Record<string, (parts: Parts) => Piece[]>;
export type Gear = keyof typeof GEAR;
