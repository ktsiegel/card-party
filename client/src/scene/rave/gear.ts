// What the dancers wear. Each piece is made to fit the animal, and tied to one of its bones.

import { Box3, type BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Color, Float32BufferAttribute, LatheGeometry, Quaternion, TorusGeometry, TubeGeometry, Vector2, Vector3 } from 'three/webgpu';
import { ball, limb, mirror, type Paint, paint, type Point } from '../animals/clay';
import type { Parts } from '../animals/rig';
import { foot } from '../animals/rig';

/** Which bone carries a piece. Hands are at +x and at -x. On the trunk or the legs it bends just as the fur under it does. */
export type On = 'trunk' | 'legs' | 'chest' | 'hips' | 'head' | 'hand' | 'otherHand' | 'foot' | 'otherFoot';
export interface Piece {
  part: BufferGeometry;
  on: On;
}

/** Stands for the first or second bright color of whoever wears it. */
export const [FIRST, SECOND] = ['#010000', '#020000'];
const GLOW = 1.2;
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

/** How far out the head reaches at some heights, wool and tufts included but not the ears. */
function headAt({ head }: Parts, low: number, high: number): { top: number; wide: number } {
  let [top, wide] = [0, 0];
  for (const part of head) {
    const at = part.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      top = Math.max(top, at.getY(i));
      if (at.getY(i) > low && at.getY(i) < high) wide = Math.max(wide, Math.hypot(at.getX(i), at.getZ(i)));
    }
  }
  return { top, wide };
}

/** An upright round shape about the clay at some places: its middle, and how far that clay reaches from it. */
function around(parts: BufferGeometry[], counts: (at: Vector3) => boolean): { x: number; z: number; radius: number } | undefined {
  const box = new Box3();
  for (const part of parts) {
    const at = part.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const point = new Vector3().fromBufferAttribute(at, i);
      if (counts(point)) box.expandByPoint(point);
    }
  }
  if (box.isEmpty()) return undefined;
  const [middle, size] = [box.getCenter(new Vector3()), box.getSize(new Vector3())];
  return { x: middle.x, z: middle.z, radius: Math.max(size.x, size.z) / 2 };
}

/** How long a stick of light is, without its round ends. */
export const STICK = 0.5;

/** Where the hand at +x holds its stick, and which way that points. */
export function stickOf({ arm }: Parts): { middle: Vector3; way: Vector3 } {
  const [hand, elbow] = [new Vector3(...arm.hand), new Vector3(...arm.elbow)];
  const way = hand.clone().sub(elbow).normalize();
  return { middle: hand.addScaledVector(way, 0.27).add(new Vector3(0.02, 0, 0.03)), way };
}

export const GEAR = {
  /** One wide lens across both eyes: a dark frame with a strip of light in it. */
  visor({ clay, eye: [, y] }: Parts): Piece[] {
    const round = (coat: Paint, thick: number, off: number, from: number, to: number, tall: number) => ({
      part: band((turn) => clay.head.touch(0, y, turn), (at) => clay.head.normal(at).setY(0).normalize(), coat, thick, off, from, to, tall),
      on: 'head' as const,
    });
    return [round(BLACK, 0.055, 0.045, -1.1, 1.1, 2.7), round(glowing(FIRST), 0.03, 0.085, -0.95, 0.95, 2.6), round(BLACK, 0.025, 0.025, 1, Math.PI * 2 - 1, 1.6)];
  },
  /** Round dark glasses with bright rims, and a glint on each lens. */
  shades({ clay, eye: [x, y, size] }: Parts): Piece[] {
    const reach = Math.max(size * 1.65, 0.15);
    const out = Math.max(x, reach + 0.03);
    const lens = (side: number): BufferGeometry[] => {
      const brow = Math.max(clay.head.touch(side * out, y).z, clay.head.touch(side * x, y).z) + 0.09;
      // A big snout would come through the lower half.
      const front = Math.min(brow + 0.13, Math.max(brow, clay.head.touch(side * out, y - reach * 0.8).z + 0.05));
      const place = (part: BufferGeometry): BufferGeometry => part.rotateY(side * 0.22).translate(side * out, y, front);
      return [
        place(ball({ color: '#0b0a12' }, [0, 0, 0], [reach, reach, 0.03])),
        place(ball({ color: '#cfe6ff', glow: 0.55 }, [-reach * 0.35, reach * 0.4, 0.03], [reach * 0.3, reach * 0.12, 0.012], [0, 0, 0.7])),
        place(paint(new TorusGeometry(reach, 0.026, 6, 22), glowing(FIRST))),
      ];
    };
    return [...lens(1), ...lens(-1)].map((part) => ({ part, on: 'head' as const }));
  },
  bucket(parts: Parts): Piece[] {
    const { top } = headAt(parts, 0, 0);
    const low = headAt(parts, top - 0.34, top - 0.2).wide + 0.02;
    // On a pointed head it would look like a cone.
    const high = Math.max(low * 0.78, headAt(parts, top - 0.16, top).wide + 0.02);
    const shape: [number, number][] = [[0, 0.055], [high * 0.6, 0.053], [high * 0.86, 0.042], [high * 0.96, 0.022], [high, -0.012], [low, -0.2], [low * 1.28, -0.35], [low * 1.29, -0.38], [low * 0.98, -0.27]];
    const hat = new LatheGeometry(shape.map(([x, y]) => new Vector2(x, y)).reverse(), 32).rotateX(-0.1).translate(0, top, -0.03);
    // As wide as the hat is there.
    const trim = new TorusGeometry(high + (low - high) * 0.85 + 0.006, 0.024, 6, 32).rotateX(Math.PI / 2 - 0.1).translate(0, top - 0.17, -0.015);
    return [{ part: paint(hat, { ...cloth(FIRST), glow: 0.1 }), on: 'head' }, { part: paint(trim, { ...cloth(SECOND), glow: 0.5 }), on: 'head' }];
  },
  headphones({ clay, eye }: Parts): Piece[] {
    const side = clay.head.touch(0, eye[1] - 0.02, Math.PI / 2);
    const arch: Point[] = Array.from({ length: 17 }, (_, i) => {
      // Lies on the head all the way over.
      const angle = (i / 16) * Math.PI;
      const way = new Vector3(Math.cos(angle), Math.sin(angle), 0);
      const from = new Vector3(0, side.y, 0.06).addScaledVector(way, 3);
      const { x, y } = clay.head.hit(from, way.clone().negate()).addScaledVector(way, 0.085);
      return [x, y, 0.06];
    });
    const cup = (x: number): BufferGeometry[] => [
      ball(BLACK, [x * (side.x + 0.05), side.y, 0.04], [0.1, 0.2, 0.2]),
      paint(new TorusGeometry(0.125, 0.026, 6, 20).rotateY(Math.PI / 2).translate(x * (side.x + 0.14), side.y, 0.04), glowing(FIRST)),
    ];
    return [limb(BLACK, arch, [0.045, 0.06, 0.045]), ...cup(1), ...cup(-1)].map((part) => ({ part, on: 'head' as const }));
  },
  /** A tube of light round the neck. */
  necklace({ clay }: Parts): Piece[] {
    const ring = (y: number, coat: Paint, off: number) => ({ part: band((turn) => clay.body.touch(0, y, turn), (at) => clay.body.normal(at), coat, 0.032, off), on: 'trunk' as const });
    return [ring(0.86, glowing(FIRST), 0.045)];
  },
  /** A ring of light at both wrists. */
  bracelets({ arm }: Parts): Piece[] {
    const [hand, elbow] = [new Vector3(...arm.hand), new Vector3(...arm.elbow)];
    const way = elbow.clone().sub(hand).normalize();
    const at = hand.clone().addScaledVector(way, 0.1);
    // As wide as the wrist is there.
    let wrist = 0;
    for (const clay of arm.parts) {
      const points = clay.getAttribute('position');
      for (let i = 0; i < points.count; i++) {
        const point = new Vector3().fromBufferAttribute(points, i).sub(at);
        const along = point.dot(way);
        if (Math.abs(along) < 0.07) wrist = Math.max(wrist, point.addScaledVector(way, -along).length());
      }
    }
    const part = paint(new TorusGeometry(Math.min(wrist || 0.1, 0.13) + 0.012, 0.028, 6, 18).lookAt(way).translate(at.x, at.y, at.z), glowing(SECOND));
    return [{ part: mirror(part), on: 'otherHand' }, { part, on: 'hand' }];
  },
  /** A stick of light in each hand. */
  sticks(parts: Parts): Piece[] {
    const { middle, way } = stickOf(parts);
    const stick = (color: string): BufferGeometry => {
      const rod = new CapsuleGeometry(0.036, STICK, 4, 8, 1).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), way));
      return paint(rod.translate(middle.x, middle.y, middle.z), glowing(color));
    };
    return [{ part: mirror(stick(SECOND)), on: 'otherHand' }, { part: stick(FIRST), on: 'hand' }];
  },
  /** Ribbed leg warmers, each round its own leg and a little wider at the foot. Without legs to speak of, there are none. */
  boots({ body }: Parts): Piece[] {
    const [low, high] = [foot(0.13), foot(0.32)];
    // Above the foot, which is wider.
    const found = around(body.slice(1), (at) => at.x > 0.02 && at.y > foot(0.24) && at.y < foot(0.36));
    if (!found) return [];
    found.radius = Math.min(found.radius + 0.012, 0.165, found.x - 0.045);
    const RIBS = 3;
    const line = Array.from({ length: RIBS * 4 + 1 }, (_, i) => {
      const up = i / (RIBS * 4);
      return new Vector2(found.radius + 0.03 + 0.02 * (1 - up) + 0.011 * Math.sin(up * RIBS * Math.PI * 2), low + up * (high - low));
    });
    const wool = paint(new LatheGeometry([new Vector2(found.radius * 0.8, low), ...line, new Vector2(found.radius * 0.7, high)], 18).translate(found.x, 0, found.z), { ...cloth(SECOND), glow: 0.08 });
    return [{ part: mirror(wool), on: 'legs' }, { part: wool, on: 'legs' }];
  },
  /** Two pairs of fluffy wings on the back. */
  wings({ clay }: Parts): Piece[] {
    const back = clay.body.touch(0, 0.66, Math.PI).z;
    const wing = [
      limb({ ...cloth(FIRST), glow: 0.12 }, [[0.05, 0.62, back], [0.4, 0.92, back - 0.14], [0.78, 1.18, back - 0.2]], [0.08, 0.24, 0.1], 0.3),
      limb({ ...cloth(FIRST), glow: 0.12 }, [[0.05, 0.56, back], [0.36, 0.5, back - 0.14], [0.62, 0.36, back - 0.18]], [0.07, 0.17, 0.08], 0.3),
    ];
    return wing.flatMap((part) => [{ part: mirror(part), on: 'trunk' as const }, { part, on: 'trunk' as const }]);
  },
  /** A short net skirt that sticks out. */
  tutu({ clay }: Parts): Piece[] {
    const width = clay.body.touch(0, 0.24, Math.PI / 2).x;
    const layers = [0, 1, 2].map((i) => {
      const geometry = new LatheGeometry([new Vector2(width * 0.93, 0.32 - i * 0.04), new Vector2(width * (1.36 - i * 0.05), 0.17 - i * 0.065), new Vector2(width * (1.34 - i * 0.05), 0.15 - i * 0.065), new Vector2(width * 0.9, 0.26 - i * 0.04)].reverse(), 96);
      const position = geometry.getAttribute('position');
      for (let j = 0; j < position.count; j++) {
        const out = Math.hypot(position.getX(j), position.getZ(j));
        const angle = Math.atan2(position.getZ(j), position.getX(j));
        position.setY(j, position.getY(j) + Math.sin(angle * 16) * 0.04 * Math.max(0, (out - width) / (width * 0.35)));
      }
      geometry.computeVertexNormals();
      return paint(geometry, { ...cloth(i % 2 ? SECOND : FIRST), glow: 0.1 });
    });
    return layers.map((part) => ({ part, on: 'trunk' as const }));
  },
  /** A vest with two bright stripes. */
  vest({ clay }: Parts): Piece[] {
    const [rows, columns] = [14, 30];
    const [low, high] = [0.24, 0.86];
    const points: number[] = [];
    const normals: number[] = [];
    const index: number[] = [];
    const stripes: boolean[] = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column <= columns; column++) {
        // Open at the front.
        const open = 0.12 + 0.3 * (row / (rows - 1)) ** 1.5;
        const turn = open + (column / columns) * (Math.PI * 2 - open * 2);
        const at = clay.body.touch(0, low + ((high - low) * row) / (rows - 1), turn);
        const normal = clay.body.normal(at);
        // Its hem turns in, so that no gap shows under it.
        at.addScaledVector(normal, row && row < rows - 1 ? 0.042 : -0.015);
        points.push(...at.toArray());
        normals.push(...normal.toArray());
        stripes.push(row === 4 || row === 5 || row === 8 || !column || column === columns);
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
      color.setXYZ(i, ...(new Color('#c6d0e0').toArray() as [number, number, number]));
      finish.setY(i, 0.2);
    });
    return [{ part: geometry, on: 'trunk' }];
  },
} satisfies Record<string, (parts: Parts) => Piece[]>;
export type Gear = keyof typeof GEAR;
