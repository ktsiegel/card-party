// The hats that the animals can wear, all made for the same round head and then fitted to each animal's own.

import { type BufferGeometry, Euler, LatheGeometry, MathUtils, Matrix4, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3 } from 'three/webgpu';
import type { Hat } from '../../messages';
import { type Clay, limb, type Paint, paint, type Point, repaint, reshape, starry } from './clay';

/** Where on its head an animal wears a hat, if not in the usual way. */
export interface HatFit {
  /** Half the width of the head where the hat's edge is, which is higher up the smaller it is. */
  half?: number;
  /** How far forward it is moved. */
  forward?: number;
  /** How far up. */
  up?: number;
  /** How far it is tipped to the front, in radians. */
  tip?: number;
}

const FRONT = new Vector3(0, 0, 1);
const { smoothstep } = MathUtils;

/** Turned round the y axis, from the bottom of its outside over the top to the inside. */
const turned = (coat: Paint, outline: [out: number, y: number][], around = 40): BufferGeometry =>
  paint(new LatheGeometry(outline.map(([out, y]) => new Vector2(out, y)), around), coat);

const bead = (coat: Paint, [x, y, z]: Point, [w, h, d]: Point, detail = 10): BufferGeometry =>
  paint(new SphereGeometry(1, detail, Math.round(detail * 0.7)).scale(w, h, d).translate(x, y, z), coat);

const band = (coat: Paint, y: number, out: number, thick: number, high = 1): BufferGeometry =>
  paint(new TorusGeometry(out, thick, 9, 36).rotateX(Math.PI / 2).scale(1, high, 1).translate(0, y, 0), coat);

/** Something flat lying on a cone or a cylinder, `out` from its middle, `around` from the front, leaning back by `lean`. */
const pinned = (part: BufferGeometry, out: number, y: number, around: number, lean = 0): BufferGeometry =>
  part.applyMatrix4(new Matrix4().compose(new Vector3(Math.sin(around) * out, y, Math.cos(around) * out), new Quaternion().setFromEuler(new Euler(-lean, around, 0, 'YXZ')), new Vector3(1, 1, 1)));

/** A flat star. */
const star = (coat: Paint, size: number): BufferGeometry =>
  reshape(paint(new SphereGeometry(1, 20, 6).rotateX(Math.PI / 2), coat), (point, normal) => {
    const angle = Math.atan2(point.x, point.y);
    point.multiply(new Vector3(1, 1, 0.3)).multiplyScalar(size * starry(angle));
    normal.lerp(FRONT, 0.5).normalize();
  });

/** A round hat, `high`, with its edge at `y`. */
const dome = (coat: Paint, high: number, y = -0.05): BufferGeometry =>
  turned(coat, Array.from({ length: 13 }, (_, i) => {
    const up = (i / 12) * (Math.PI / 2);
    return [1.05 * Math.cos(up) ** 0.8, y + Math.sin(up) * high];
  }));

/** A flat brim from the head to `out`, a little rounded at its edge. */
const brim = (coat: Paint, out: number, thick = 0.05): BufferGeometry =>
  turned(coat, [[0.8, -thick], [out - 0.05, -thick], [out, -thick * 0.5], [out, thick * 0.5], [out - 0.05, thick], [(out + 0.9) / 2, thick], [0.8, thick]], 44);

/** Each has its edge at about y = 0, where the head is 1 from the middle, and faces +z. */
const HATS: Record<Hat, () => BufferGeometry[]> = {
  party() {
    const cone = turned({ color: '#ff5fa2' }, Array.from({ length: 11 }, (_, i) => [0.86 * (1 - i / 10) + 0.02, -0.1 + i * 0.19]), 48);
    return [
      repaint(cone, ({ x, y, z }) => ['#ffe14d', Math.sin(Math.atan2(x, z) * 4 + y * 3.4) * 5 - 1]),
      bead({ color: '#5fd3ff' }, [0, 1.82, 0], [0.24, 0.24, 0.24], 14),
      ...Array.from({ length: 12 }, (_, i) => bead({ color: '#5fd3ff' }, [Math.sin(i * 0.5236) * 0.84, 0.1, Math.cos(i * 0.5236) * 0.84], [0.17, 0.15, 0.17], 8)),
    ];
  },
  topHat() {
    const black: Paint = { color: '#2c2a3a', roughness: 0.45 };
    const flare = reshape(brim(black, 1.55), (point) => void (point.y += 0.12 * smoothstep(Math.abs(point.x), 0.9, 1.6)));
    return [flare, turned(black, [[0.93, 0], [0.9, 0.5], [0.92, 1], [0.99, 1.34], [0.96, 1.4], [0.8, 1.42], [0, 1.42]]), turned({ color: '#d8364a' }, [[0.955, 0.05], [0.945, 0.35], [0.9, 0.35]])];
  },
  crown() {
    const gold: Paint = { color: '#ffc531', roughness: 0.28, glow: 0.12 };
    const [points, high] = [8, 0.62];
    const wall = turned(gold, [[0.98, -0.12], [1.02, 0.1], [1.06, high], [1.0, high], [0.95, 0.1], [0.93, -0.12]], points * 6);
    /** From 0 in the dips to 1 at the points. */
    const peak = (x: number, z: number): number => Math.abs((((Math.atan2(x, z) / Math.PI / 2) * points + points) % 1) - 0.5) * 2;
    const jewels = ['#ff3f5f', '#38c6ff', '#4fe08a', '#c06bff'];
    return [
      reshape(wall, (point) => void (point.y *= point.y > 0.3 ? 0.55 + 0.75 * peak(point.x, point.z) : 1)),
      band(gold, -0.08, 1, 0.075),
      ...Array.from({ length: points }, (_, i) => {
        const around = (i / points) * Math.PI * 2;
        return [pinned(bead(gold, [0, 0, 0], [0.09, 0.09, 0.09], 8), 1.04, high * 1.3 + 0.06, around), pinned(bead({ color: jewels[i % 4]!, roughness: 0.15, glow: 0.2 }, [0, 0, 0], [0.11, 0.13, 0.07], 8), 1.03, 0.16, around)];
      }).flat(),
    ];
  },
  cowboy() {
    const felt: Paint = { color: '#a9672f' };
    const curl = reshape(brim(felt, 1.85), (point) => void (point.y += 0.42 * smoothstep(Math.abs(point.x), 0.75, 1.9) - 0.14 * smoothstep(Math.abs(point.z), 0.9, 1.9)));
    const top = reshape(turned(felt, [[1, 0], [0.95, 0.4], [0.88, 0.75], [0.76, 0.98], [0.5, 1.08], [0.25, 1.1], [0, 1.1]]), (point) => {
      // Creased along the middle, and pinched in front.
      const up = smoothstep(point.y, 0.5, 1.05);
      point.y -= up * 0.24 * Math.exp(-((point.x / 0.3) ** 2));
      point.x *= 1 - up * 0.22 * smoothstep(point.z, 0, 0.7);
    });
    top.computeVertexNormals();
    return [curl, top, turned({ color: '#5a2f18' }, [[1.03, 0.04], [1.005, 0.24], [0.95, 0.24]]), pinned(star({ color: '#ffd04a', roughness: 0.25 }, 0.17), 1.03, 0.17, 0)];
  },
  santa: () => [
    limb({ color: '#d92b34' }, [[0, -0.75, 0], [0, 0.15, 0], [0.12, 0.95, -0.1], [0.72, 1.15, -0.1], [1.12, 0.62, 0.02]], [0.98, 1, 0.74, 0.4, 0.17]),
    band({ color: '#fffaf0', roughness: 0.95 }, 0, 1.0, 0.2, 1.05),
    bead({ color: '#fffaf0', roughness: 0.95 }, [1.16, 0.5, 0.04], [0.26, 0.26, 0.26], 14),
  ],
  cap() {
    const blue: Paint = { color: '#2f6fe0' };
    const red: Paint = { color: '#e8453c' };
    const visor = reshape(bead(red, [0, 0, 0], [0.82, 0.06, 0.8], 24), (point) => {
      point.y -= 0.22 * point.x ** 2 + 0.05 * Math.max(0, point.z);
    });
    return [
      repaint(dome(blue, 0.95), ({ x, y, z }) => ['#fff6e6', z > 0 ? (0.52 - Math.abs(x) - Math.max(0, y - 0.35) * 0.7) / 0.05 : -5]),
      visor.translate(0, 0.05, 1.02),
      bead(red, [0, 0.91, 0], [0.12, 0.07, 0.12], 8),
      pinned(star(red, 0.24), 0.98, 0.42, 0, 0.35),
    ];
  },
  beanie: () => [
    repaint(dome({ color: '#2fae9b', roughness: 0.95 }, 1.05), ({ y }) => ['#ffd873', (0.13 - Math.abs(y - 0.55)) / 0.05]),
    // Ribbed.
    reshape(turned({ color: '#ffd873', roughness: 0.95 }, [[1.0, -0.2], [1.13, -0.16], [1.15, 0.02], [1.13, 0.2], [1, 0.24]], 96), (point) => {
      const rib = 1 + 0.025 * Math.cos(Math.atan2(point.x, point.z) * 24);
      point.set(point.x * rib, point.y, point.z * rib);
    }),
    bead({ color: '#ff7a59', roughness: 0.95 }, [0, 1.16, 0], [0.32, 0.3, 0.32], 14),
  ],
  wizard() {
    const purple: Paint = { color: '#5a3bb0' };
    const gold: Paint = { color: '#ffd84a', glow: 0.2 };
    const cone = reshape(turned(purple, Array.from({ length: 12 }, (_, i) => [0.97 * (1 - i / 11) ** 0.85 + 0.03, i * 0.17]), 36), (point) => {
      point.x += 0.55 * smoothstep(point.y, 0.9, 2.1) ** 2;
      point.y -= 0.12 * smoothstep(point.y, 1.4, 1.9);
    });
    const stars: [number, number, number][] = [[-0.35, 0.62, 0.2], [0.55, 0.95, 0.15], [2.2, 0.6, 0.18], [3.5, 0.85, 0.2], [4.7, 0.55, 0.16]];
    return [
      reshape(brim(purple, 1.75), (point) => void (point.y -= 0.12 * smoothstep(Math.hypot(point.x, point.z), 1.1, 1.8) - 0.05 * Math.sin(Math.atan2(point.x, point.z) * 3))),
      cone,
      turned(gold, [[1.0, 0.04], [0.92, 0.22], [0.86, 0.22]]),
      ...stars.map(([around, y, size]) => pinned(star(gold, size), 0.97 * (1 - y / 1.87) ** 0.85 + 0.05, y, around, 0.45)),
    ];
  },
  flowers() {
    const colors = ['#ff6f91', '#fff4e6', '#ffb03a', '#b98cff'];
    return [
      band({ color: '#3f9b4c' }, 0.02, 1.02, 0.09),
      ...Array.from({ length: 9 }, (_, i) => {
        const around = (i / 9) * Math.PI * 2;
        const [size, y] = [i % 2 ? 0.17 : 0.21, 0.05 + (i % 2) * 0.05];
        const petals = Array.from({ length: 5 }, (_, j) => {
          const angle = (j / 5) * Math.PI * 2;
          return bead({ color: colors[i % 4]! }, [Math.sin(angle) * size * 0.85, Math.cos(angle) * size * 0.85, 0], [size * 0.7, size * 0.7, 0.07], 7);
        });
        const flower = [...petals, bead({ color: i % 4 === 2 ? '#a5522a' : '#ffd23e' }, [0, 0, 0.05], [size * 0.5, size * 0.5, 0.07], 8)];
        const leaf = pinned(bead({ color: '#56b65f' }, [0, 0, 0], [0.2, 0.09, 0.05], 8), 1.06, 0.02, around + 0.35);
        return [...flower.map((part) => pinned(part, 1.1, y, around, 0.25)), leaf];
      }).flat(),
    ];
  },
};

/** How far the surface of a head is from a point inside it, in some direction. */
function reach(head: Clay, from: Vector3, way: Vector3): number {
  let [inside, outside] = [0, 1.5];
  for (let i = 0; i < 24; i++) {
    const middle = (inside + outside) / 2;
    if (head.distance(from.clone().addScaledVector(way, middle)) < 0) inside = middle;
    else outside = middle;
  }
  return inside;
}

/** Makes a hat that sits on this head. */
export function makeHat(hat: Hat, head: Clay, { half = 0.37, forward = 0, up = 0, tip = 0 }: HatFit = {}): BufferGeometry[] {
  // Down from the top, to where the head is wide enough.
  const middle = new Vector3(0, 2.2, head.lumps[0]![0][2]);
  const RIGHT = new Vector3(1, 0, 0);
  while (middle.y > 1.5 && reach(head, middle, RIGHT) < half) middle.y -= 0.01;
  const [front, back] = [reach(head, middle, FRONT), reach(head, middle, FRONT.clone().negate())];
  const deep = (front + back) / 2;
  const place = new Matrix4().compose(
    new Vector3(0, middle.y + up, middle.z + (front - back) / 2 + forward),
    new Quaternion().setFromEuler(new Euler(tip, 0, 0)),
    new Vector3(half, (half + deep) / 2, deep),
  );
  return HATS[hat]().map((part) => part.applyMatrix4(place));
}
