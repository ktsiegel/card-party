// The hats that the animals can wear, all made for the same round head and then fitted to each animal's own.

import { type BufferGeometry, Euler, LatheGeometry, MathUtils, Matrix4, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3 } from 'three/webgpu';
import type { Hat } from '../../messages';
import { both, type Clay, limb, type Paint, paint, type Point, repaint, reshape, starry } from './clay';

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

/** The height of the head's surface at a place. */
type Rest = (x: number, z: number) => number;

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

/** Works out the normals again after a change, without a seam at the back. */
function smooth(part: BufferGeometry): BufferGeometry {
  const at = part.getAttribute('position');
  const same = new Map<string, number[]>();
  for (let i = 0; i < at.count; i++) {
    const key = [at.getX(i), at.getY(i), at.getZ(i)].map((x) => Math.round(x * 1e4)).join();
    const group = same.get(key);
    if (group) group.push(i);
    else same.set(key, [i]);
  }
  part.computeVertexNormals();
  const normals = part.getAttribute('normal');
  for (const group of same.values()) {
    if (group.length === 1) continue;
    const { x, y, z } = group.reduce((all, i) => all.add(new Vector3().fromBufferAttribute(normals, i)), new Vector3()).normalize();
    for (const i of group) normals.setXYZ(i, x, y, z);
  }
  return part;
}

/** Lit as if it stood up a little, because flat felt seen from the side shines. */
const upright = (part: BufferGeometry, share: number): BufferGeometry =>
  reshape(part, (point, normal) => void normal.add(new Vector3(point.x, 0, point.z).normalize().multiplyScalar(share)).normalize());

/** A round hat, `high`, with its edge just below y = 0. */
const dome = (coat: Paint, high: number, around = 48): BufferGeometry =>
  turned(coat, Array.from({ length: 15 }, (_, i) => {
    const up = (i / 14) * (Math.PI / 2);
    return [1.05 * Math.cos(up) ** 0.75, Math.sin(up) * high - 0.05];
  }), around);

/** A brim from the head to `out`, a little rounded at its edge. `bend` is how far it goes up at a point. */
function brim(coat: Paint, out: number, thick: number, bend: (point: Vector3) => number): BufferGeometry {
  const half = (out + 1) / 2;
  const flat = turned(coat, [[0.8, -thick], [1.1, -thick], [half, -thick], [out - 0.06, -thick], [out, -thick / 2], [out, thick / 2], [out - 0.06, thick], [half, thick], [1.1, thick], [0.8, thick]], 64);
  return upright(smooth(reshape(flat, (point) => void (point.y += bend(point)))), 0.75);
}

/** A fluffy ball. */
const pom = (coat: Paint, [x, y, z]: Point, size: number): BufferGeometry =>
  smooth(reshape(paint(new SphereGeometry(1, 28, 18), coat), (point) => {
    const tufts = Math.sin(point.x * 9 + 1) * Math.sin(point.y * 9) * Math.sin(point.z * 9 + 2);
    point.multiplyScalar(size * (1 + 0.13 * tufts)).add(new Vector3(x, y, z));
  }));

/** Fluffy trim round the edge. */
const fur = (coat: Paint, y: number, out: number, thick: number): BufferGeometry =>
  smooth(reshape(paint(new TorusGeometry(out, thick, 12, 64).rotateX(Math.PI / 2).translate(0, y, 0), coat), (point) => {
    const around = Math.atan2(point.x, point.z);
    const tufts = 1 + 0.035 * Math.sin(around * 16) * Math.cos(point.y * 14) + 0.03 * Math.sin(around * 27 + point.y * 9);
    point.set(point.x * tufts, point.y + 0.03 * Math.sin(around * 11), point.z * tufts);
  }));

/** Knitted, with ribs up and down. */
const knit = (part: BufferGeometry, ribs: number, deep: number): BufferGeometry =>
  smooth(reshape(part, (point) => {
    const rib = 1 + deep * (Math.abs(Math.cos((Math.atan2(point.x, point.z) * ribs) / 2)) - 0.6);
    point.set(point.x * rib, point.y, point.z * rib);
  }));

/** A seam on a dome, from its edge to the top. */
const seam = (coat: Paint, around: number, high: number): BufferGeometry =>
  limb(coat, Array.from({ length: 7 }, (_, i): Point => {
    const up = (i / 6) * (Math.PI / 2) * 0.97;
    const out = 1.055 * Math.cos(up) ** 0.75;
    return [Math.sin(around) * out, Math.sin(up) * high - 0.045, Math.cos(around) * out];
  }), [0.016, 0.016]);

/** A ribbon tied in a bow round the origin, which faces +z. Its loops are `wide`, and its tails hang `long`. */
const ribbon = (coat: Paint, wide: number, long: number): BufferGeometry[] => [
  ...[1, -1].flatMap((side) => [
    // Pulled into folds at the knot, and full at the other end.
    smooth(reshape(paint(new SphereGeometry(1, 40, 26), coat), (point) => {
      const out = (point.x + 1) / 2;
      const folds = 1 + 0.09 * (1 - out) * Math.cos(Math.atan2(point.y, point.z) * 9);
      const full = (0.3 + 0.7 * out) * folds;
      point.set(side * out * wide, point.y * full * wide * 0.52 + 0.1 * wide * out, point.z * full * wide * 0.3);
    })),
    limb(coat, [[0, 0, -0.03], [side * wide * 0.3, -long * 0.45, 0.02], [side * wide * 0.52, -long, -0.02]], [wide * 0.1, wide * 0.2, wide * 0.24], 0.35),
  ]),
  bead(coat, [0, 0.02 * wide, wide * 0.06], [wide * 0.19, wide * 0.24, wide * 0.24], 16),
];

/** From one side of the head over its top to the other, `z` in front of the middle. */
const headband = (coat: Paint, rest: Rest, z: number, thick: number): BufferGeometry =>
  limb(coat, Array.from({ length: 13 }, (_, i): Point => {
    const x = (i / 6 - 1) * 1.45;
    return [x, rest(x, z) + thick * 0.4, z];
  }), [thick, thick]);

/** Each has its edge at about y = 0, where the head is 1 from the middle, and faces +z. */
const HATS: Record<Exclude<Hat, 'sunglasses'>, (rest: Rest) => BufferGeometry[]> = {
  party() {
    const [blush, cream, mint] = ['#f2a3ab', '#fff3de', '#8fcfbd'];
    const out = (y: number): number => 0.9 * (1 - (y + 0.08) / 1.98) + 0.02;
    const cone = turned({ color: blush }, Array.from({ length: 13 }, (_, i) => {
      const y = i * 0.16 - 0.08;
      return [out(y), y];
    }), 60);
    const frill = turned({ color: cream }, [[0.84, 0.02], [1.02, -0.05], [1.17, 0], [1.18, 0.05], [1.02, 0.14], [0.8, 0.2]], 96);
    return [
      repaint(cone, ({ x, y, z }) => [cream, Math.sin(Math.atan2(x, z) * 5 + y * 3) * 4 - 1.2]),
      smooth(reshape(frill, (point) => {
        point.y += 0.075 * smoothstep(Math.hypot(point.x, point.z), 0.95, 1.15) * Math.sin(Math.atan2(point.x, point.z) * 14);
      })),
      band({ color: mint }, 0.2, out(0.2) + 0.01, 0.05),
      pom({ color: mint, roughness: 1 }, [0, 1.88, 0], 0.3),
    ];
  },
  topHat() {
    const silk: Paint = { color: '#474b66', roughness: 0.42 };
    const ribbon: Paint = { color: '#b5485a', roughness: 0.4 };
    return [
      brim(silk, 1.52, 0.06, ({ x, z }) => 0.2 * smoothstep(Math.abs(x), 0.85, 1.55) - 0.06 * smoothstep(Math.abs(z), 0.9, 1.5)),
      turned(silk, [[0.96, 0], [0.91, 0.3], [0.89, 0.65], [0.92, 1], [1, 1.27], [1.01, 1.33], [0.98, 1.385], [0.92, 1.41], [0.75, 1.42], [0, 1.4]], 48),
      turned(ribbon, [[0.94, 0.05], [0.985, 0.07], [0.965, 0.37], [0.9, 0.4]], 48),
      // Tied at the side.
      ...[1, -1].map((side) => pinned(limb(ribbon, [[0, 0, 0.02], [side * 0.14, 0.05, 0.07], [side * 0.3, 0.04, 0]], [0.05, 0.11, 0.15], 0.5), 0.97, 0.22, 0.75)),
      pinned(bead(ribbon, [0, 0, 0.05], [0.07, 0.09, 0.06]), 0.97, 0.22, 0.75),
    ];
  },
  crown() {
    const gold: Paint = { color: '#f2bf4f', roughness: 0.25, glow: 0.08 };
    const pearl: Paint = { color: '#fff6e8', roughness: 0.2, glow: 0.1 };
    const [points, low, high] = [6, 0.36, 0.95];
    /** From 0 in the dips to 1 at the points, both rounded. */
    const peak = (around: number): number => (0.5 + 0.5 * Math.cos(around * points)) ** 1.6;
    const wall = turned(gold, [[0.94, -0.1], [1.03, -0.1], [1.05, 0.1], [1.05, 0.25], [1.07, 0.5], [1.09, 0.75], [1.11, 0.98], [1.08, 1], [1.04, 0.98], [1, 0.5], [0.96, 0.1]], points * 14);
    const jewels = ['#d9596e', '#6aa9d9', '#6dbb98'];
    return [
      // A velvet cushion inside.
      dome({ color: '#a8445a', roughness: 1 }, 0.55, 36).scale(0.93, 1, 0.93),
      smooth(reshape(wall, (point) => {
        if (point.y > 0.1) point.y = 0.1 + ((point.y - 0.1) / 0.9) * (low + (high - low) * peak(Math.atan2(point.x, point.z)) - 0.1);
      })),
      band(gold, -0.06, 1.04, 0.075),
      band(gold, 0.27, 1.05, 0.035),
      ...Array.from({ length: points }, (_, i) => {
        const around = (i / points) * Math.PI * 2;
        return [
          pinned(bead(pearl, [0, 0, 0], [0.095, 0.095, 0.095], 12), 1.09, high + 0.05, around),
          pinned(bead({ color: jewels[i % 3]!, roughness: 0.12, glow: 0.12 }, [0, 0, 0], [0.1, 0.105, 0.07], 12), 1.05, 0.105, around),
          pinned(bead(pearl, [0, 0, 0], [0.045, 0.045, 0.04], 8), 1.06, 0.105, around + Math.PI / points),
        ];
      }).flat(),
    ];
  },
  cowboy() {
    const felt: Paint = { color: '#b98252', roughness: 0.95 };
    const top = turned(felt, [[1, 0], [0.98, 0.25], [0.94, 0.5], [0.87, 0.76], [0.78, 0.94], [0.65, 1.05], [0.48, 1.1], [0.3, 1.12], [0.15, 1.13], [0, 1.13]], 56);
    return [
      brim(felt, 1.8, 0.055, ({ x, z }) => 0.5 * smoothstep(Math.abs(x), 0.8, 1.9) ** 1.3 - 0.16 * smoothstep(Math.abs(z), 0.85, 1.8)),
      smooth(reshape(top, (point) => {
        // Creased along the middle, and pinched in front.
        const up = smoothstep(point.y, 0.55, 1.05);
        point.y -= up * (0.27 * Math.exp(-((point.x / 0.27) ** 2)) + 0.08 * point.z);
        point.x *= 1 - up * 0.25 * smoothstep(point.z, -0.1, 0.8);
      })),
      turned({ color: '#6d4632', roughness: 0.6 }, [[1, 0.03], [1.045, 0.05], [1.03, 0.22], [0.97, 0.25]], 48),
      pinned(star({ color: '#f3cc6b', roughness: 0.25 }, 0.18), 1.05, 0.15, 0),
    ];
  },
  santa() {
    const fluff: Paint = { color: '#fffaf0', roughness: 1 };
    // Its tip hangs over to one side.
    const sock = limb({ color: '#cf4a4f', roughness: 0.95 }, [[0, -0.6, 0], [0, 0.1, 0], [0.04, 0.55, -0.04], [0.22, 0.98, -0.08], [0.62, 1.12, -0.06], [0.98, 0.86, 0], [1.14, 0.48, 0.04]], [0.94, 1, 0.86, 0.62, 0.42, 0.28, 0.16]);
    return [
      // With soft folds where it bends.
      smooth(reshape(sock, (point) => void (point.y += smoothstep(point.y, 0.3, 0.8) * 0.02 * Math.sin(point.x * 8 - point.y * 5)))),
      fur(fluff, 0.02, 1, 0.22),
      pom(fluff, [1.17, 0.36, 0.05], 0.29),
    ];
  },
  cap() {
    const [blue, cream] = [{ color: '#86a9c8', roughness: 0.95 }, '#fbf1dd'];
    const coral: Paint = { color: '#e58f7b', roughness: 0.8 };
    const visor = reshape(bead(coral, [0, 0, 0], [0.88, 0.075, 0.86], 36), (point) => {
      point.y -= 0.3 * point.x ** 2 + 0.1 * Math.max(0, point.z) ** 2;
    });
    return [
      // Cream in front.
      repaint(dome(blue, 0.98, 60), ({ x, y, z }) => [cream, z > 0 ? (0.66 - Math.abs(x) - Math.max(0, y - 0.3) * 0.75) / 0.06 : -8]),
      ...[0.72, -0.72, 1.92, -1.92, Math.PI].map((around) => seam({ color: '#7497b8' }, around, 0.98)),
      upright(smooth(visor).translate(0, 0.07, 1), 0.6),
      bead(coral, [0, 0.94, 0], [0.13, 0.07, 0.13], 12),
      // A little heart, sewn on.
      ...[1, -1].map((side) => pinned(bead(coral, [0, 0.07, 0], [0.095, 0.16, 0.05], 12).rotateZ(-side * 0.7), 0.99, 0.35, 0, 0.32)),
    ];
  },
  beanie() {
    const [sage, cream, blush] = [{ color: '#9dbb9f', roughness: 1 }, { color: '#fbf0dc', roughness: 1 }, { color: '#eeb0a3', roughness: 1 }];
    return [
      knit(repaint(dome(sage, 1.08, 120), ({ y }) => [cream.color, (0.055 - Math.abs(y - 0.52)) / 0.05]), 30, 0.05),
      knit(turned(cream, [[0.98, -0.2], [1.1, -0.21], [1.17, -0.13], [1.185, 0.02], [1.17, 0.17], [1.1, 0.25], [1, 0.25]], 120), 30, 0.055),
      pom(blush, [0, 1.17, 0], 0.36),
    ];
  },
  wizard() {
    const night: Paint = { color: '#6a5da6', roughness: 0.9 };
    const gold: Paint = { color: '#f4d27a', roughness: 0.4, glow: 0.12 };
    const [tall, rows] = [1.95, 21];
    const out = (y: number): number => 0.97 * Math.max(0, 1 - y / tall) ** 0.85 + 0.035;
    /** Its tip leans over, with a kink halfway. */
    const bend = (point: Vector3): void => {
      const up = smoothstep(point.y, 0.75, tall);
      point.x += 0.62 * up ** 1.6 - 0.09 * Math.sin(smoothstep(point.y, 0.5, 1.5) * Math.PI);
      point.y -= 0.22 * up ** 2 + 0.035 * Math.sin(point.y * 9) * smoothstep(point.y, 0.5, 0.9);
    };
    const stars: [around: number, y: number, size: number][] = [[-0.3, 0.62, 0.17], [0.62, 0.86, 0.11], [-0.85, 1.02, 0.09], [1.5, 0.55, 0.13], [2.3, 0.7, 0.17], [3.3, 0.9, 0.13], [3.9, 0.52, 0.12], [4.7, 0.68, 0.16]];
    return [
      brim(night, 1.72, 0.055, ({ x, z }) => smoothstep(Math.hypot(x, z), 1, 1.75) * (0.09 * Math.sin(Math.atan2(x, z) * 3 + 0.6) - 0.1)),
      smooth(reshape(turned(night, Array.from({ length: rows + 1 }, (_, i) => [out((i / rows) * tall), (i / rows) * tall]), 48), bend)),
      turned({ color: '#4c4180', roughness: 0.6 }, [[1, 0.04], [1.03, 0.07], [0.96, 0.27], [0.88, 0.29]], 48),
      // A buckle.
      pinned(paint(new TorusGeometry(0.15, 0.032, 8, 4).rotateZ(Math.PI / 4), gold), 1, 0.165, 0, 0.3),
      ...stars.map(([around, y, size]) => {
        const at = new Vector3(Math.sin(around) * (out(y) + 0.03), y, Math.cos(around) * (out(y) + 0.03));
        const bent = at.clone();
        bend(bent);
        return pinned(star(gold, size), out(y) + 0.03, y, around, 0.45).translate(...bent.sub(at).toArray());
      }),
    ];
  },
  flowers() {
    const [rose, daisy, poppy, violet] = [
      { petal: '#f3a6b0', heart: '#fbe3a6', petals: 6, size: 0.32 },
      { petal: '#fff6e6', heart: '#f2c25c', petals: 8, size: 0.25 },
      { petal: '#f0b98a', heart: '#a96a48', petals: 6, size: 0.28 },
      { petal: '#c3b0e0', heart: '#fbe9b8', petals: 5, size: 0.23 },
    ];
    const wreath = [rose, daisy, violet, poppy, daisy, rose, violet, daisy, poppy, rose, daisy, violet];
    return [
      band({ color: '#7fa37c' }, 0.02, 1.03, 0.085),
      ...wreath.flatMap(({ petal, heart, petals, size }, i) => {
        const around = (i / wreath.length) * Math.PI * 2 + 0.08;
        const y = 0.08 + (i % 2) * 0.09 - (size - 0.24) * 0.4;
        const flower = [
          // Cupped.
          ...Array.from({ length: petals }, (_, j) => bead({ color: petal }, [0, size * 0.62, 0], [(size * 2.1) / petals, size * 0.46, size * 0.17], 10).rotateX(0.35).rotateZ((-j / petals) * Math.PI * 2)),
          bead({ color: heart, roughness: 1 }, [0, 0, size * 0.1], [size * 0.32, size * 0.32, size * 0.24], 10),
        ];
        const leaf = (color: string, turn: number, off: number): BufferGeometry =>
          pinned(limb({ color }, [[0, 0, 0], [0, 0.13, 0.03], [0, 0.27, 0]], [0.03, 0.085, 0.015], 0.4).rotateZ(turn), 1.09, 0.02, around + off);
        return [...flower.map((part) => pinned(part, 1.12, y, around, 0.3)), leaf('#6f9a74', -1.9, 0.17), leaf('#8fb58a', 1.2, -0.2)];
      }),
    ];
  },
  newYear(rest) {
    const gold: Paint = { color: '#f6c851', roughness: 0.25, glow: 0.28 };
    const silver: Paint = { color: '#e9ecf4', roughness: 0.3, glow: 0.14 };
    const pink: Paint = { color: '#ee8fa8', roughness: 0.35, glow: 0.1 };
    const top = rest(0, 0.1) + 0.2;
    const line = (points: Point[]): BufferGeometry => limb(gold, points, [0.125, 0.125]);
    /** Each is 0.6 wide and 1.1 high, from its middle at the bottom. */
    const two = (): BufferGeometry[] => [
      line([[-0.22, 0.82, 0], [-0.12, 1.03, 0], [0.1, 1.06, 0], [0.24, 0.86, 0], [0.14, 0.58, 0], [-0.08, 0.32, 0], [-0.24, 0.08, 0]]),
      line([[-0.24, 0.07, 0], [0.26, 0.07, 0]]),
    ];
    const zero = (): BufferGeometry[] => [paint(new TorusGeometry(1, 0.24, 10, 32).scale(0.26, 0.49, 0.5).translate(0, 0.56, 0), gold)];
    const seven = (): BufferGeometry[] => [line([[-0.24, 1.04, 0], [0.24, 1.04, 0]]), line([[0.24, 1.03, 0], [0.08, 0.55, 0], [-0.06, 0.07, 0]])];
    /** Strips of foil that stick out all round. */
    const tuft = ([x, y, z]: Point, size: number, coats: Paint[]): BufferGeometry[] =>
      Array.from({ length: 16 }, (_, i) => {
        const up = 1 - ((i + 0.5) / 16) * 1.5;
        const [turn, out] = [i * 2.4, Math.sqrt(1 - up * up) * size];
        return limb(coats[i % coats.length]!, [[x, y, z], [x + Math.cos(turn) * out, y + up * size, z + Math.sin(turn) * out]], [0.02, 0.035]);
      });
    return [
      headband(gold, rest, 0.1, 0.075),
      ...[two, zero, two, seven].flatMap((digit, i) =>
        // Fanned out a little.
        digit().map((part) => part.translate(0, 0.9, 0).rotateZ((1.5 - i) * 0.13).translate((i - 1.5) * 0.58, top - 0.9 - Math.abs(i - 1.5) ** 2 * 0.045, 0.12))),
      ...Array.from({ length: 9 }, (_, i) => {
        const x = (i / 4 - 1) * 1.1;
        return tuft([x, rest(x, 0.1) + 0.1, 0.1], 0.27, i % 2 ? [silver, pink] : [silver, gold]);
      }).flat(),
      // Two stars on springs.
      ...[1, -1].flatMap((side) => {
        const from = rest(side * 1.3, 0.05);
        return [
          limb(silver, [[side * 1.3, from, 0.05], [side * 1.6, from + 0.3, 0.05], [side * 1.75, from + 0.6, 0.05]], [0.025, 0.025]),
          star(side > 0 ? pink : silver, 0.27).rotateZ(-side * 0.25).translate(side * 1.8, from + 0.78, 0.05),
        ];
      }),
    ];
  },
  bow(rest) {
    const satin: Paint = { color: '#e58c9f', roughness: 0.45 };
    const x = 0.5;
    return [
      headband({ color: '#d5788d', roughness: 0.5 }, rest, 0.15, 0.06),
      // Worn to one side.
      ...ribbon(satin, 0.92, 0.62).map((part) => part.rotateX(-0.15).rotateZ(-0.24).translate(x, rest(x, 0.2) + 0.36, 0.25)),
    ];
  },
  tiara(rest) {
    const silver: Paint = { color: '#e6e9f3', roughness: 0.18, glow: 0.12 };
    const pearl: Paint = { color: '#fff6e8', roughness: 0.2, glow: 0.1 };
    const pink: Paint = { color: '#ec86a6', roughness: 0.1, glow: 0.14 };
    /** A place on it, `around` from the front, that leans out a little as it goes up. */
    const at = (around: number, up: number): Point => {
      const out = 1.02 + up * 0.06;
      const [x, z] = [Math.sin(around) * out, Math.cos(around) * out * 0.95];
      return [x, rest(Math.sin(around) * 0.98, Math.cos(around) * 0.93) + 0.05 + up, z];
    };
    const arc = (y: number, thick: number): BufferGeometry => limb(silver, Array.from({ length: 17 }, (_, i) => at((i / 8 - 1) * 1.45, y)), [thick * 0.6, thick, thick, thick * 0.6]);
    const arches: [around: number, high: number][] = [[0, 0.95], [0.46, 0.68], [-0.46, 0.68], [0.88, 0.45], [-0.88, 0.45], [1.24, 0.28], [-1.24, 0.28]];
    return [
      arc(0.02, 0.055),
      arc(0.17, 0.03),
      ...arches.flatMap(([around, high], i) => {
        const half = [0.24, 0.22, 0.22, 0.2, 0.2, 0.16, 0.16][i]!;
        const gem = i ? high * 0.13 : 0.15;
        return [
          // Two curls that meet in a point.
          ...[1, -1].map((side) => limb(silver, [at(around + side * half, 0.15), at(around + side * half * 0.95, high * 0.5), at(around + side * half * 0.3, high * 0.78), at(around, high)], [0.036, 0.03])),
          bead(pearl, at(around, high + 0.05), i ? [0.06, 0.06, 0.06] : [0.085, 0.085, 0.085], 12),
          bead(i % 4 === 1 || i % 4 === 2 ? { ...pink, color: '#bfd8f5' } : pink, at(around, high * 0.42), [gem * 0.8, gem * 1.25, gem * 0.6], 14),
        ];
      }),
      ...Array.from({ length: 13 }, (_, i) => bead({ color: '#ffffff', roughness: 0.08, glow: 0.2 }, at((i / 6 - 1) * 1.3, 0.095), [0.035, 0.035, 0.035], 8)),
    ];
  },
  fireworks(rest) {
    const night: Paint = { color: '#4f5788', roughness: 0.5 };
    const gold: Paint = { color: '#f6c851', roughness: 0.3, glow: 0.25 };
    return [
      headband(night, rest, 0.1, 0.07),
      ...[1, -1].flatMap((side) => {
        const [x, from] = [side * 0.62, rest(side * 0.62, 0.1)];
        const [cx, cy, cz] = [side * 1.15, from + 1.12, 0.12];
        const [inner, outer]: Paint[] = side > 0
          ? [{ color: '#ffd977', glow: 0.35 }, { color: '#f0738a', glow: 0.3 }]
          : [{ color: '#ffe9b0', glow: 0.35 }, { color: '#5fb4dc', glow: 0.3 }];
        const count = 34;
        return [
          // A spring.
          limb(gold, Array.from({ length: 41 }, (_, i): Point => {
            const [up, turn] = [i / 40, (i / 40) * Math.PI * 2 * 4];
            return [x + (cx - x) * up ** 1.3 + 0.07 * Math.cos(turn), from + (cy - from) * up, 0.1 + 0.07 * Math.sin(turn)];
          }), [0.022, 0.022]),
          bead(inner!, [cx, cy, cz], [0.11, 0.11, 0.11], 12),
          // Its sparks fly out all round, and droop a little at the end.
          ...Array.from({ length: count }, (_, i) => {
            const up = 1 - ((i + 0.5) / count) * 2;
            const turn = i * 2.4;
            const way = new Vector3(Math.cos(turn) * Math.sqrt(1 - up * up), up, Math.sin(turn) * Math.sqrt(1 - up * up));
            const long = i % 3 ? 0.56 : 0.36;
            const at = (share: number): Point => [cx + way.x * long * share, cy + way.y * long * share - 0.07 * share ** 3, cz + way.z * long * share];
            const coat = i % 3 ? outer! : inner!;
            return [limb(coat, [at(0.15), at(0.6), at(1)], [0.016, 0.028]), bead(coat, at(1.03), [0.05, 0.05, 0.05], 8)];
          }).flat(),
        ];
      }),
    ];
  },
  skiGoggles() {
    const frame: Paint = { color: '#f7f3ec', roughness: 0.5 };
    const strap: Paint = { color: '#4c7f9e', roughness: 0.9 };
    /** About how far out a head is at a height. */
    const out = (y: number): number => Math.sqrt(Math.max(0, 3.09 - (y + 1.445) ** 2));
    /** Something puffed on the forehead, `half` of the way round and `high` to each side of its middle. */
    const pad = (coat: Paint, half: number, high: number, near: number, puff: number): BufferGeometry =>
      smooth(reshape(paint(new SphereGeometry(1, 56, 32).rotateX(Math.PI / 2), coat), (point) => {
        const corner = Math.hypot(point.x, point.y) / ((Math.abs(point.x) ** 3.4 + Math.abs(point.y) ** 3.4) ** (1 / 3.4) || 1);
        const [u, v] = [point.x * corner, point.y * corner];
        // With a notch for the nose.
        const y = 0.02 + v * high + 0.15 * smoothstep(-v, 0, 1) * Math.exp(-((u / 0.24) ** 2));
        // It stands more upright than the head does there.
        const away = MathUtils.lerp(out(y), out(-0.3), 0.55) + near + Math.sign(point.z) * Math.abs(point.z) ** 0.6 * (point.z < 0 ? puff + 0.12 : puff);
        point.set(Math.sin(u * half) * away, y + 0.08, Math.cos(u * half) * away);
      }));
    const lens = pad({ color: '#f09a5c', roughness: 0.08, glow: 0.06 }, 0.86, 0.29, 0.13, 0.13);
    return [
      // Round the back of the head, with a stripe.
      repaint(turned(strap, Array.from({ length: 9 }, (_, i) => {
        const y = -0.17 + (i / 8) * 0.34;
        return [out(y) + 0.05, y];
      }), 60), ({ y }) => [frame.color, (0.045 - Math.abs(y)) / 0.03]),
      pad(frame, 1, 0.4, 0.05, 0.12),
      // Like a mirror in the sunset.
      repaint(lens, ({ x, y }) => ['#b86fc0', smoothstep(y + x * 0.25, -0.15, 0.35)]),
      ...[-0.45, -0.3].map((x, i) => limb({ color: '#ffe9d2', roughness: 0.1, glow: 0.15 }, [-0.13, 0, 0.13].map((v): Point => {
        const [y, around] = [0.06 + v, x + v * 0.45];
        const away = MathUtils.lerp(out(y), out(-0.3), 0.55) + 0.262;
        return [Math.sin(around) * away, y + 0.08, Math.cos(around) * away];
      }), [i ? 0.014 : 0.03, i ? 0.014 : 0.03])),
    ];
  },
  propeller() {
    const colors = ['#d9606a', '#f0c25c', '#6fa9d2', '#7fbb8b'];
    const [red, yellow, blue]: Paint[] = colors.map((color) => ({ color, roughness: 0.9 }));
    /** One of the eight panels, between two seams. */
    const panel = (i: number): BufferGeometry => {
      const outline = Array.from({ length: 13 }, (_, k) => {
        const up = (k / 12) * (Math.PI / 2);
        return new Vector2(1.05 * Math.cos(up) ** 0.75, Math.sin(up) * 0.92 - 0.05);
      });
      return paint(new LatheGeometry(outline, 8, (i / 8) * Math.PI * 2, Math.PI / 4), { color: colors[i % 4]!, roughness: 0.95 });
    };
    /** A twisted blade, one of two. */
    const blade = (coat: Paint): BufferGeometry =>
      smooth(reshape(paint(new SphereGeometry(1, 28, 16), coat), (point) => {
        const along = (point.x + 1) / 2;
        const flat = new Vector3(0, point.y * 0.035, point.z * (0.1 + 0.16 * Math.sin(Math.min(1, along * 1.1) * Math.PI * 0.75))).applyAxisAngle(new Vector3(1, 0, 0), 0.55);
        point.set(0.03 + along * 0.95, flat.y + 0.06 * along, flat.z);
      }));
    return [
      ...Array.from({ length: 8 }, (_, i) => panel(i)),
      ...Array.from({ length: 8 }, (_, i) => seam({ color: '#fbf1dd' }, (i / 8) * Math.PI * 2, 0.92)),
      turned(yellow!, [[0.97, -0.09], [1.08, -0.1], [1.12, -0.03], [1.1, 0.06], [0.98, 0.09]], 48),
      limb({ color: '#f7f3ec', roughness: 0.4 }, [[0, 0.8, 0], [0, 1.3, 0]], [0.05, 0.05]),
      bead(yellow!, [0, 0.89, 0], [0.16, 0.08, 0.16], 14),
      ...[blade(red!), blade({ ...blue!, color: '#8ac3ea', glow: 0.12 }).rotateY(Math.PI)].map((part) => part.rotateY(-0.3).translate(0, 1.28, 0)),
      bead(yellow!, [0, 1.33, 0], [0.1, 0.09, 0.1], 14),
    ];
  },
  duck(rest) {
    const rubber: Paint = { color: '#fadb62', roughness: 0.35 };
    const beak: Paint = { color: '#ec8c4a', roughness: 0.4 };
    const body = smooth(reshape(paint(new SphereGeometry(1, 40, 28), rubber), (point) => {
      // Full in front, with its tail up.
      const back = smoothstep(-point.z, 0.25, 1);
      point.set(point.x * 0.68 * (1 - 0.35 * back), (point.y < 0 ? point.y * 0.38 : point.y * 0.46) + 0.42 * back ** 1.5, point.z * 0.84);
    }));
    return [
      body,
      bead(rubber, [0, 0.72, 0.3], [0.46, 0.45, 0.45], 28),
      // A wing on each side.
      ...[1, -1].map((side) => bead({ ...rubber, color: '#efc244' }, [side * 0.55, 0.12, -0.1], [0.15, 0.2, 0.44], 18)),
      // An open beak, turned up like a smile.
      smooth(reshape(bead(beak, [0, 0, 0], [0.24, 0.055, 0.24], 24), (point) => void (point.y += 0.9 * point.x ** 2 + 0.25 * Math.max(0, point.z) ** 2)).translate(0, 0.68, 0.72)),
      bead({ ...beak, color: '#d97638' }, [0, 0.6, 0.68], [0.16, 0.045, 0.18], 16),
      ...[1, -1].flatMap((side) => [
        bead({ color: '#2c2430', roughness: 0.15 }, [side * 0.2, 0.84, 0.67], [0.065, 0.085, 0.045], 14),
        bead({ color: '#ffffff', glow: 0.3 }, [side * 0.2 - 0.02, 0.875, 0.71], [0.024, 0.026, 0.016], 8),
        bead({ color: '#f2a65a' }, [side * 0.35, 0.68, 0.59], [0.08, 0.055, 0.03], 10),
      ]),
    ].map((part) => part.rotateY(0.22).translate(0, rest(0, 0) + 0.3, 0.05));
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

/** Sunglasses, over the eyes. Unlike the hats, they are made in place. */
function makeSunglasses(head: Clay, [x, y, size]: Point): BufferGeometry[] {
  const frame: Paint = { color: '#e0707f', roughness: 0.3 };
  const eye = head.touch(x, y);
  // Turned a little to the side and up, like the face.
  const facing = head.normal(eye).lerp(FRONT, 0.45).setY(0.04).normalize();
  const place = new Matrix4().compose(eye.addScaledVector(facing, size * 0.72), new Quaternion().setFromUnitVectors(FRONT, facing), new Vector3(1, 1, 1));
  const [wide, high] = [x * 0.76, size * 1.28];
  const pane = (coat: Paint, more: number, thick: number, near: number): BufferGeometry =>
    smooth(reshape(paint(new SphereGeometry(1, 48, 24).rotateX(Math.PI / 2), coat), (point) => {
      const corner = Math.hypot(point.x, point.y) / ((Math.abs(point.x) ** 3 + Math.abs(point.y) ** 3) ** (1 / 3) || 1);
      const [u, v] = [point.x * corner, point.y * corner];
      // Wider at the top, with the outer corner up.
      point.set(u * (wide + more) * (1 + 0.1 * v), v * (high + more) + 0.028 * u * Math.max(0, v), near + Math.sign(point.z) * Math.abs(point.z) ** 0.5 * thick);
    }));
  const lens = [pane(frame, 0.024, 0.02, 0), pane({ color: '#2d2b3d', roughness: 0.06 }, 0, 0.012, 0.018)].map((part) => part.applyMatrix4(place));
  /** Two streaks of light, which lean the same way on both lenses. */
  const shine = (side: number): BufferGeometry[] =>
    [[-0.035, 0.011], [0.002, 0.005]].map(([off, thick]) =>
      limb({ color: '#a9b1da', roughness: 0.1 }, [-0.55, 0.6].map((v): Point => [off! + v * high * 0.55, v * high, 0.027]), [thick!, thick!]).applyMatrix4(
        side > 0 ? place : new Matrix4().makeScale(-1, 1, 1).multiply(place).multiply(new Matrix4().makeScale(-1, 1, 1)),
      ));
  const at = (across: number, up: number): Point => new Vector3(across, up, 0).applyMatrix4(place).toArray();
  const beside = (turn: number): Point => {
    const point = head.touch(0, y + 0.05, turn);
    return point.addScaledVector(head.normal(point), 0.012).toArray();
  };
  const arm = limb(frame, [at(wide * 1.02, high * 0.55), beside(1.05), beside(1.35), beside(1.65)], [0.022, 0.02]);
  const nose = head.touch(0, y + high * 0.35);
  const [inX, inY, inZ] = at(-wide, high * 0.35);
  return [
    ...[...lens, arm].flatMap(both), ...shine(1), ...shine(-1),
    limb(frame, [[inX, inY, inZ], [0, inY + 0.02, Math.max(inZ, nose.z) + 0.03], [-inX, inY, inZ]], [0.022, 0.02, 0.022]),
  ];
}

/** Makes a hat that sits on this head. */
export function makeHat(hat: Hat, head: Clay, eye: Point, { half = 0.37, forward = 0, up = 0, tip = 0 }: HatFit = {}): BufferGeometry[] {
  if (hat === 'sunglasses') return makeSunglasses(head, eye);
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
  const above = new Vector3(0, 1, 0).transformDirection(place);
  const rest: Rest = (x, z) => -0.8 + reach(head, new Vector3(x, -0.8, z).applyMatrix4(place), above) / ((half + deep) / 2);
  return HATS[hat](rest).map((part) => part.applyMatrix4(place));
}
