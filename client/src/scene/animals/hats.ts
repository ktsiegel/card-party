// The hats that the animals can wear, all made for the same round head and then fitted to each animal's own.

import { type BufferGeometry, Color, Euler, LatheGeometry, MathUtils, Matrix4, PlaneGeometry, Quaternion, SphereGeometry, SplineCurve, TorusGeometry, Vector2, Vector3 } from 'three/webgpu';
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
  /** How thick the wool on its head is, for what goes round it. */
  wool?: number;
  /** How far above the middle of its eyes glasses sit. */
  glasses?: number;
}

/** The height of the head's surface at a place. */
type Rest = (x: number, z: number) => number;
/** How far out it is at a height, `around` from the front. */
type Girth = (around: number, y: number) => number;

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

/** Like a ball of long wool, pressed flat. */
const fluff = (coat: Paint, [x, y, z]: Point, [w, h, d]: Point): BufferGeometry =>
  smooth(reshape(repaint(paint(new SphereGeometry(1, 64, 44), coat), (point) => ['#d3e9f6', 0.3 + 0.3 * tufted(point)]), (point) => {
    point.multiplyScalar(1 + 0.05 * tufted(point)).multiply(new Vector3(w, h, d)).add(new Vector3(x, y, z));
  }));
/** From -1 between the tufts to 1 at their tips. */
function tufted({ x, y, z }: Vector3): number {
  return Math.sin(x * 15 + 1 + Math.sin(y * 7)) * Math.sin(y * 14 + Math.sin(z * 8)) * Math.sin(z * 14 + 2 + Math.sin(x * 6));
}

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
const ribbons = (coat: Paint, wide: number, long: number, dark = `#${new Color(coat.color).multiplyScalar(0.62).getHexString()}`): BufferGeometry[] => [
  ...[1, -1].flatMap((side) => [
    // Pulled into folds at the knot, and full at the other end.
    smooth(reshape(repaint(paint(new SphereGeometry(1, 40, 26), coat), (point) => [dark, 0.9 - (point.x + 1) * 1.15 - 0.45 * Math.cos(Math.atan2(point.y, point.z) * 9)]), (point) => {
      const out = (point.x + 1) / 2;
      const folds = 1 + 0.09 * (1 - out) * Math.cos(Math.atan2(point.y, point.z) * 9);
      const full = (0.3 + 0.7 * out) * folds;
      point.set(side * out * wide, point.y * full * wide * 0.52 + 0.1 * wide * out, point.z * full * wide * 0.3);
    })),
    limb(coat, [[0, 0, -0.03], [side * wide * 0.3, -long * 0.45, 0.02], [side * wide * 0.52, -long, -0.02]], [wide * 0.1, wide * 0.2, wide * 0.24], 0.35),
  ]),
  bead({ ...coat, color: dark }, [0, 0.02 * wide, wide * 0.06], [wide * 0.19, wide * 0.24, wide * 0.24], 16),
];

/** From one side of the head over its top to the other, `z` in front of the middle. */
const headband = (coat: Paint, rest: Rest, z: number, thick: number): BufferGeometry =>
  limb(coat, Array.from({ length: 13 }, (_, i): Point => {
    const x = (i / 6 - 1) * 1.45;
    return [x, rest(x, z) + thick * 0.4, z];
  }), [thick, thick]);

/** Each has its edge at about y = 0, where the head is 1 from the middle, and faces +z. */
const HATS: Record<Exclude<Hat, keyof typeof GLASSES>, (rest: Rest, girth: Girth) => BufferGeometry[]> = {
  party() {
    const [blush, cream, mint] = ['#f2a3ab', '#fff3de', '#8fcfbd'];
    const out = (y: number): number => 0.9 * (1 - (y + 0.08) / 1.98) + 0.02;
    const cone = turned({ color: blush }, Array.from({ length: 13 }, (_, i) => {
      const y = i * 0.16 - 0.08;
      return [out(y), y];
    }), 60);
    const frill = turned({ color: '#c3e4d6' }, [[0.84, 0.02], [1.02, -0.05], [1.17, 0], [1.18, 0.05], [1.02, 0.14], [0.8, 0.2]], 96);
    return [
      repaint(cone, ({ x, y, z }) => [cream, Math.sin(Math.atan2(x, z) * 5 + y * 3) * 4 - 1.2]),
      smooth(reshape(frill, (point) => {
        point.y += 0.11 * smoothstep(Math.hypot(point.x, point.z), 0.95, 1.15) * Math.sin(Math.atan2(point.x, point.z) * 14);
      })),
      band({ color: mint }, 0.2, out(0.2) + 0.01, 0.075),
      pom({ color: mint, roughness: 1 }, [0, 1.88, 0], 0.3),
    ];
  },
  earmuffs(rest, girth) {
    const wool: Paint = { color: '#8dbfe2', roughness: 1 };
    const cream: Paint = { color: '#f7ead6', roughness: 0.5 };
    // Over where the ears of a person are.
    const low = -0.8;
    const side = girth(Math.PI / 2, low) + 0.1;
    /** From one side to the other. */
    const arch = Array.from({ length: 25 }, (_, i) => {
      const turn = (i / 12 - 1) * (Math.PI / 2);
      return { x: Math.sign(turn) * Math.abs(Math.sin(turn)) ** 0.85 * side, up: Math.max(0, Math.cos(turn)) ** 0.85 };
    });
    // High enough to stand a little off the head everywhere.
    const high = Math.max(...arch.filter(({ x }) => Math.abs(x) < 1.05).map(({ x, up }) => (rest(x, 0) + 0.07 - low) / up));
    return [
      limb(cream, arch.map(({ x, up }): Point => [x, low + high * up, 0]), [0.1, 0.1]),
      ...[1, -1].flatMap((way) => [
        bead(cream, [way * (side - 0.13), low, 0], [0.2, 0.56, 0.56], 24),
        fluff(wool, [way * (side + 0.03), low, 0], [0.36, 0.7, 0.7]),
      ]),
    ];
  },
  crown() {
    const gold: Paint = { color: '#f2bf4f', roughness: 0.25, glow: 0.08 };
    const pearl: Paint = { color: '#fff6e8', roughness: 0.2, glow: 0.1 };
    const [points, low, high] = [6, 0.36, 0.95];
    /** From 0 in the dips to 1 at the points, both rounded. */
    const peak = (around: number): number => (0.5 + 0.5 * Math.cos(around * points)) ** 1.6;
    /** Lower at the back, where the points would crowd those in front. */
    const height = (around: number): number => high * (0.89 + 0.11 * Math.cos(around));
    const wall = turned(gold, [[0.94, -0.1], [1.03, -0.1], [1.05, 0.1], [1.05, 0.25], [1.07, 0.5], [1.09, 0.75], [1.11, 0.98], [1.08, 1], [1.04, 0.98], [1, 0.5], [0.96, 0.1]], points * 14);
    const jewels = ['#d9596e', '#6aa9d9', '#6dbb98'];
    return [
      // A velvet cushion inside.
      dome({ color: '#a8445a', roughness: 1 }, 0.55, 36).scale(0.93, 1, 0.93),
      smooth(reshape(wall, (point) => {
        if (point.y > 0.1) point.y = 0.1 + ((point.y - 0.1) / 0.9) * (low + (height(Math.atan2(point.x, point.z)) - low) * peak(Math.atan2(point.x, point.z)) - 0.1);
      })),
      band(gold, -0.06, 1.04, 0.075),
      band(gold, 0.27, 1.05, 0.035),
      ...Array.from({ length: points }, (_, i) => {
        const around = (i / points) * Math.PI * 2;
        return [
          pinned(bead(pearl, [0, 0, 0], [0.095, 0.095, 0.095], 12), 1.09, height(around) + 0.05, around),
          pinned(bead({ color: jewels[i % 3]!, roughness: 0.12, glow: 0.12 }, [0, 0, 0], [0.135, 0.14, 0.085], 14), 1.05, 0.105, around),
          pinned(bead(pearl, [0, 0, 0], [0.06, 0.06, 0.05], 10), 1.06, 0.105, around + Math.PI / points),
        ];
      }).flat(),
    ];
  },
  cowboy() {
    const felt: Paint = { color: '#a87d58', roughness: 0.95 };
    const top = turned(felt, new SplineCurve([[1, 0], [0.98, 0.25], [0.94, 0.5], [0.87, 0.76], [0.78, 0.94], [0.65, 1.05], [0.48, 1.1], [0.3, 1.12], [0.15, 1.13], [0, 1.13]].map(([x, y]) => new Vector2(x, y))).getPoints(32).map(({ x, y }) => [x, y]), 72);
    return [
      brim(felt, 1.8, 0.055, ({ x, z }) => 0.5 * smoothstep(Math.abs(x), 0.8, 1.9) ** 1.3 - 0.16 * smoothstep(Math.abs(z), 0.85, 1.8)),
      smooth(reshape(top, (point) => {
        // Creased along the middle, and pinched in front.
        const up = smoothstep(point.y, 0.3, 1.1);
        point.y -= up * (0.22 * Math.exp(-((point.x / 0.33) ** 2)) + 0.06 * point.z);
        point.x *= 1 - up * 0.25 * smoothstep(point.z, -0.1, 0.8);
      })),
      turned({ color: '#5f4034', roughness: 0.6 }, [[1, 0.03], [1.045, 0.05], [1.03, 0.22], [0.97, 0.25]], 48),
      pinned(star({ color: '#f3cc6b', roughness: 0.25 }, 0.18), 1.05, 0.15, 0),
    ];
  },
  cap() {
    const [blue, cream] = [{ color: '#86a9c8', roughness: 0.95 }, '#fbf1dd'];
    const coral: Paint = { color: '#e58f7b', roughness: 0.8 };
    const visor = reshape(bead(coral, [0, 0, 0], [0.92, 0.08, 0.95], 36), (point) => {
      point.y -= 0.32 * point.x ** 2 + 0.22 * Math.max(0, point.z) ** 1.6;
    });
    return [
      // Cream in front.
      repaint(dome(blue, 0.98, 60), ({ x, y, z }) => [cream, z > 0 ? (0.66 - Math.abs(x) - Math.max(0, y - 0.3) * 0.75) / 0.06 : -8]),
      ...[0.72, -0.72, 1.92, -1.92, Math.PI].map((around) => seam({ color: '#7497b8' }, around, 0.98)),
      upright(smooth(repaint(visor, ({ x, z }) => [cream, (Math.hypot(x / 0.92, z / 0.95) - 0.93) / 0.03])).translate(0, 0.07, 1), 0.6),
      bead(coral, [0, 0.94, 0], [0.13, 0.07, 0.13], 12),
      // A little heart, sewn on.
      ...[1, -1].map((side) => pinned(bead(coral, [0, 0.07, 0], [0.095, 0.16, 0.05], 12).rotateZ(-side * 0.7), 0.99, 0.35, 0, 0.32)),
      // Pulled well down.
    ].map((part) => part.scale(1.1, 1.06, 1.1).translate(0, -0.06, 0));
  },
  beanie() {
    const [sage, cream, blush] = [{ color: '#9dbb9f', roughness: 1 }, { color: '#fbf2e2', roughness: 1 }, { color: '#e9a294', roughness: 1 }];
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
        const at = new Vector3(Math.sin(around) * (out(y) + 0.015), y, Math.cos(around) * (out(y) + 0.015));
        const bent = at.clone();
        bend(bent);
        return pinned(star(gold, size).scale(1, 1, 0.55), out(y) + 0.015, y, around, 0.45).translate(...bent.sub(at).toArray());
      }),
    ];
  },
  flowers() {
    const [rose, daisy, poppy, violet] = [
      { petal: '#f3a6b0', heart: '#fbe3a6', petals: 6, size: 0.4 },
      { petal: '#fff6e6', heart: '#f2c25c', petals: 8, size: 0.31 },
      { petal: '#f0b98a', heart: '#a96a48', petals: 6, size: 0.36 },
      { petal: '#c3b0e0', heart: '#fbe9b8', petals: 5, size: 0.29 },
    ];
    const wreath = [rose, daisy, poppy, violet, rose, daisy, violet, poppy, daisy];
    return [
      band({ color: '#7fa37c' }, 0.02, 1.03, 0.085),
      ...wreath.flatMap(({ petal, heart, petals, size }, i) => {
        const around = (i / wreath.length) * Math.PI * 2;
        const y = 0.08 + (i % 2) * 0.09 - (size - 0.24) * 0.4;
        const flower = [
          // Cupped.
          ...Array.from({ length: petals }, (_, j) => bead({ color: petal }, [0, size * 0.62, 0], [(size * 2.1) / petals, size * 0.46, size * 0.17], 10).rotateX(0.35).rotateZ((-j / petals) * Math.PI * 2)),
          bead({ color: heart, roughness: 1 }, [0, 0, size * 0.1], [size * 0.32, size * 0.32, size * 0.24], 10),
        ];
        const leaf = (color: string, turn: number, off: number): BufferGeometry =>
          pinned(limb({ color }, [[0, 0, 0], [0, 0.18, 0.04], [0, 0.38, 0]], [0.04, 0.12, 0.02], 0.4).rotateZ(turn), 1.09, 0.02, around + off);
        return [...flower.map((part) => pinned(part, 1.12, y, around, 0.3)), leaf('#6f9a74', -1.9, 0.24), leaf('#8fb58a', 1.1, -0.28)];
      }),
    ];
  },
  newYear(rest) {
    const gold: Paint = { color: '#f6c851', roughness: 0.25, glow: 0.28 };
    const silver: Paint = { color: '#e9ecf4', roughness: 0.3, glow: 0.14 };
    const pink: Paint = { color: '#ee8fa8', roughness: 0.35, glow: 0.1 };
    const plum: Paint = { color: '#5b3a66', roughness: 0.6 };
    const top = rest(0, 0.1) + 0.22;
    /** Gold with a dark edge, so that it can be read against fur and antlers. */
    const line = (points: Point[]): BufferGeometry[] => [limb(gold, points, [0.115, 0.115]), limb(plum, points, [0.195, 0.195], 0.4)];
    /** Each is 0.6 wide and 1.1 high, from its middle at the bottom. */
    const two = (): BufferGeometry[] => [
      ...line([[-0.22, 0.82, 0], [-0.12, 1.03, 0], [0.1, 1.06, 0], [0.24, 0.86, 0], [0.14, 0.58, 0], [-0.08, 0.32, 0], [-0.24, 0.08, 0]]),
      ...line([[-0.24, 0.07, 0], [0.26, 0.07, 0]]),
    ];
    const ring = (coat: Paint, thick: number, flat: number): BufferGeometry =>
      reshape(paint(new TorusGeometry(1, 1, 10, 36), coat), (point, normal) => {
        const turn = Math.atan2(point.y - normal.y, point.x - normal.x);
        point.set(Math.cos(turn) * 0.25 + normal.x * thick, 0.56 + Math.sin(turn) * 0.49 + normal.y * thick, normal.z * thick * flat);
      });
    const zero = (): BufferGeometry[] => [ring(gold, 0.115, 1), ring(plum, 0.195, 0.4)];
    const seven = (): BufferGeometry[] => [...line([[-0.27, 1.05, 0], [0.27, 1.05, 0]]), ...line([[0.27, 1.05, 0], [0.12, 0.6, 0], [-0.08, 0.06, 0]])];
    /** Strips of foil that stick out all round. */
    const tuft = ([x, y, z]: Point, size: number, coats: Paint[]): BufferGeometry[] =>
      Array.from({ length: 11 }, (_, i) => {
        const up = 1 - ((i + 0.5) / 11) * 1.5;
        const [turn, out] = [i * 2.4, Math.sqrt(1 - up * up) * size];
        return limb(coats[i % coats.length]!, [[x, y, z], [x + Math.cos(turn) * out, y + up * size, z + Math.sin(turn) * out]], [0.035, 0.06]);
      });
    return [
      headband(gold, rest, 0.1, 0.075),
      ...[two, zero, two, seven].flatMap((digit, i) =>
        // Fanned out a little.
        digit().map((part) => part.translate(0, 0.9, 0).rotateZ((1.5 - i) * 0.13).translate((i - 1.5) * 0.62, top - 0.9 - Math.abs(i - 1.5) ** 2 * 0.045 + 0.05, 0.3))),
      ...Array.from({ length: 7 }, (_, i) => {
        const x = (i / 3 - 1) * 0.85;
        return tuft([x, rest(x, 0.1) + 0.1, 0.1], 0.27, i % 2 ? [silver, pink] : [silver, gold]);
      }).flat(),
      // Two stars on springs.
      ...[1, -1].flatMap((side) => {
        const from = rest(side * 1.3, 0.05);
        return [
          limb(silver, [[side * 1.3, from, 0.05], [side * 1.6, from + 0.3, 0.05], [side * 1.75, from + 0.6, 0.05]], [0.04, 0.04]),
          star(side > 0 ? pink : silver, 0.36).rotateZ(-side * 0.25).translate(side * 1.8, from + 0.78, 0.05),
        ];
      }),
    ];
  },
  bow(rest) {
    const satin: Paint = { color: '#d9738b', roughness: 0.45 };
    const x = 0.5;
    return [
      headband({ color: '#b9546f', roughness: 0.5 }, rest, 0.15, 0.06),
      // Worn to one side.
      ...ribbons(satin, 0.92, 0.62).map((part) => part.rotateX(-0.15).rotateZ(-0.24).translate(x, rest(x, 0.2) + 0.36, 0.25)),
    ];
  },
  tiara(rest) {
    const silver: Paint = { color: '#c6cff0', roughness: 0.18, glow: 0.12 };
    const pearl: Paint = { color: '#fff6e8', roughness: 0.2, glow: 0.1 };
    const pink: Paint = { color: '#ec86a6', roughness: 0.1, glow: 0.14 };
    /** A place on it, `around` from the front, that leans out a little as it goes up. */
    const at = (around: number, up: number): Point => {
      // Its ends go down the sides of the head.
      const wider = 1 + 0.22 * smoothstep(Math.abs(around), 1, 1.7);
      const out = 1.02 * wider + up * 0.06;
      const [x, z] = [Math.sin(around) * out, Math.cos(around) * out * 0.95];
      return [x, rest(Math.sin(around) * 0.98 * wider, Math.cos(around) * 0.93 * wider) + 0.05 + up, z];
    };
    const arc = (y: number, thick: number): BufferGeometry => limb(silver, Array.from({ length: 17 }, (_, i) => at((i / 8 - 1) * 1.5, y * (1 - 0.8 * Math.abs(i / 8 - 1) ** 6))), [thick * 0.6, thick, thick, thick * 0.6]);
    const arches: [around: number, high: number][] = [[0, 0.95], [0.46, 0.68], [-0.46, 0.68], [0.88, 0.45], [-0.88, 0.45], [1.24, 0.28], [-1.24, 0.28]];
    return [
      arc(0.02, 0.07),
      arc(0.19, 0.042),
      ...arches.flatMap(([around, high], i) => {
        const half = [0.24, 0.22, 0.22, 0.2, 0.2, 0.16, 0.16][i]!;
        const gem = i ? high * 0.16 : 0.2;
        return [
          // Two curls that meet in a point.
          ...[1, -1].map((side) => limb(silver, [at(around + side * half, 0.15), at(around + side * half * 0.95, high * 0.5), at(around + side * half * 0.3, high * 0.78), at(around, high)], [0.052, 0.044])),
          bead(pearl, at(around, high + 0.05), i ? [0.08, 0.08, 0.08] : [0.11, 0.11, 0.11], 12),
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
        const [cx, cy, cz] = [side * 1.24, from + 1.12, 0.12];
        const [inner, outer]: Paint[] = side > 0
          ? [{ color: '#ffd977', glow: 0.35 }, { color: '#ea5a74', glow: 0.3 }]
          : [{ color: '#ffe9b0', glow: 0.35 }, { color: '#5fb4dc', glow: 0.3 }];
        return [
          // A spring.
          limb(gold, Array.from({ length: 41 }, (_, i): Point => {
            const [up, turn] = [i / 40, (i / 40) * Math.PI * 2 * 4];
            return [x + (cx - x) * up ** 1.3 + 0.08 * Math.cos(turn), from + (cy - from) * up, 0.1 + 0.07 * Math.sin(turn)];
          }), [0.035, 0.035]),
          bead(inner!, [cx, cy, cz], [0.1, 0.1, 0.1], 12),
          // Its sparks fly out all round, and droop a little at the end.
          ...([[outer!, 18, 0.56], [inner!, 7, 0.34]] as const).flatMap(([coat, count, long]) =>
            Array.from({ length: count }, (_, i) => {
              const up = 1 - ((i + 0.5) / count) * 2;
              const turn = i * 2.4;
              const way = new Vector3(Math.cos(turn) * Math.sqrt(1 - up * up), Math.sin(turn) * Math.sqrt(1 - up * up), up);
              const at = (share: number): Point => [cx + way.x * long * share, cy + way.y * long * share - 0.05 * share ** 3, cz + way.z * long * share];
              return [limb(coat, [at(0.15), at(0.6), at(1)], [0.026, 0.045]), bead(coat, at(1.03), [0.078, 0.078, 0.078], 8)];
            }).flat(),
          ),
        ];
      }),
    ];
  },
  skiGoggles(_, girth) {
    const frame: Paint = { color: '#f7f3ec', roughness: 0.45 };
    const strap: Paint = { color: '#4c7f9e', roughness: 0.9 };
    const foam = '#57556a';
    // Pushed up on the forehead, where they lean back a little.
    const lean = 0.42;
    const [ahead, up] = [new Vector3(0, Math.sin(lean), Math.cos(lean)), new Vector3(0, Math.cos(lean), -Math.sin(lean))];
    const middle = new Vector3(0, 0.05, girth(0, 0.05)).addScaledVector(ahead, 0.4);
    /** Seen from the front: `turn` round from the top, `inset` from the outside, with a notch for the nose. `out` is 0 in the middle. */
    const edge = (turn: number, inset: number, out = 1): [x: number, y: number] => {
      const [x, y] = [Math.sin(turn), Math.cos(turn)];
      const corner = out / (Math.abs(x) ** 3.2 + Math.abs(y) ** 3.2) ** (1 / 3.2);
      const [u, v] = [x * corner * (1 - inset), y * corner * (0.47 - inset)];
      return [u, v + 0.18 * smoothstep(-v, 0, 0.4) * Math.exp(-((u / 0.27) ** 2))];
    };
    /** In front of the face, bent round it less than the head is. */
    const at = ([x, y]: [x: number, y: number], near: number): Vector3 => middle.clone().setX(x).addScaledVector(up, y).addScaledVector(ahead, near - 0.4 * x * x);
    /** Straight back from there to the head. */
    const back = (from: Vector3): Vector3 => {
      const point = from.clone();
      for (let i = 0; i < 60 && (point.y > 0.3 || Math.hypot(point.x, point.z) > girth(Math.atan2(point.x, point.z), point.y)); i++) point.addScaledVector(ahead, -0.02);
      return point;
    };
    // From the lens over the rim, and back along the side to the foam on the head.
    const rim: [inset: number, near: number][] = [[0.13, -0.05], [0.115, 0.02], [0.09, 0.05], [0.05, 0.055], [0.015, 0.035], [0, -0.01], [0, -0.06], [0.012, -0.085], [0.03, -0.1]];
    const walls = [0.12, 0.35, 0.6, 0.66, 0.85, 1];
    const [around, along] = [72, rim.length + walls.length - 1];
    const shell = paint(new PlaneGeometry(1, 1, around, along), frame);
    const backs = Array.from({ length: around + 1 }, (_, i) => back(at(edge((i / around) * Math.PI * 2, 0.03), -0.1)));
    repaint(shell, ({ y }) => [foam, Math.round((y + 0.5) * along) >= rim.length + 3 || Math.round((y + 0.5) * along) === 0 ? 1 : 0]);
    smooth(reshape(shell, (point) => {
      const [i, j] = [Math.round((point.x + 0.5) * around), Math.round((point.y + 0.5) * along)];
      const turn = (i / around) * Math.PI * 2;
      const [inset, near] = rim[Math.min(j, rim.length - 1)]!;
      point.copy(at(edge(turn, inset), near));
      if (j >= rim.length) point.lerp(backs[i]!, walls[j - rim.length]!);
    }));
    /** On the lens, which bulges. */
    const glass = (turn: number, out: number, off = 0): Vector3 => at(edge(turn, 0.115, out), 0.005 + 0.13 * Math.sqrt(1 - Math.min(1, out) ** 2.6) + off);
    const lens = paint(new PlaneGeometry(1, 1, around, 14), { color: '#f09a5c', roughness: 0.06, glow: 0.06 });
    // Like a mirror in the sunset.
    repaint(lens, ({ x, y }) => {
      const [u, v] = edge((0.5 - x) * Math.PI * 2, 0, 0.5 - y);
      return ['#a35fc0', smoothstep(v + u * 0.2, -0.22, 0.3)];
    });
    smooth(reshape(lens, (point) => void point.copy(glass((0.5 - point.x) * Math.PI * 2, 1 - (point.y + 0.5)))));
    return [
      // Round the back of the head, with a stripe.
      repaint(smooth(reshape(paint(new TorusGeometry(1, 1, 8, 48).rotateX(Math.PI / 2), strap), (point, normal) => {
        const around = Math.atan2(point.x - normal.x, point.z - normal.z);
        const outwards = normal.x * Math.sin(around) + normal.z * Math.cos(around);
        const y = 0.02 + 0.17 * normal.y;
        const away = girth(around, y) + 0.05 + 0.04 * outwards;
        point.set(Math.sin(around) * away, y, Math.cos(around) * away);
      })), ({ y }) => [frame.color, (0.045 - Math.abs(y - 0.02)) / 0.03]),
      shell,
      lens,
      // Light on the lens.
      ...[[-0.5, 0.034], [-0.36, 0.015]].map(([x, thick]) => limb({ color: '#fff1df', roughness: 0.1, glow: 0.2 }, [-0.5, 0, 0.5].map((v): Point => {
        const [u, w] = [x! + v * 0.16, v * 0.34 + 0.04];
        return glass(Math.atan2(u / 0.885, w / 0.355), Math.hypot(u / 0.885, w / 0.355), 0.004).toArray();
      }), [thick!, thick!])),
    ];
  },
  // The kind with a big tinted shield that comes down over the face.
  visor(_, girth) {
    const pink: Paint = { color: '#eeb0b8', roughness: 0.85 };
    const [middle, high] = [0.1, 0.24];
    /** How much lower the band is further back. */
    const down = (around: number): number => 0.16 * (1 - Math.cos(around));
    /** It leans in with the head, but not as much. */
    const out = (around: number, y: number): number => MathUtils.lerp(girth(around, -down(around) - 0.05), girth(around, y - down(around)), 0.55) + 0.06;
    const [half, long] = [1.45, 1.35];
    const [front, side] = [out(0, 0), out(half, 0)];
    /** How far out it is at the band, and how much further at its bottom. */
    const start = (around: number): number => MathUtils.lerp(side, front, Math.max(0, Math.cos(around)) ** 2) + 0.09;
    const flare = (around: number): number => 0.34 + 0.45 * Math.max(0, Math.cos(around));
    const height = (around: number, share: number): number => 0.06 - down(around) - share * long;
    // As far as it takes to clear the eyes and the cheeks.
    const more = Math.max(1, ...[0.2, 0.35, 0.5, 0.65, 0.8, 1].flatMap((share) => [0, 0.3, 0.6, 0.9, 1.2, half].map((around) =>
      (girth(around, height(around, share)) + 0.1 + 0.3 * Math.max(0, Math.cos(around)) - start(around)) / (share ** 0.55 * flare(around)))));
    /** On the shield, `u` from one side to the other and `v` from its top to its bottom, both from -1 to 1. */
    const shield = (u: number, v: number, off = 0): Vector3 => {
      const [around, share] = [u * half, (v + 1) / 2];
      const away = start(around) + share ** 0.55 * flare(around) * more + off;
      return new Vector3(Math.sin(around) * away, height(around, share), Math.cos(around) * away);
    };
    /** From a square to one with round corners. */
    const rounded = (x: number, y: number): [u: number, v: number] => {
      const corner = Math.max(Math.abs(x), Math.abs(y)) / ((x ** 4 + y ** 4) ** (1 / 4) || 1);
      return [x * corner, y * corner];
    };
    /** Its outside, or with `way` -1 its inside. */
    const pane = (way: number): BufferGeometry =>
      smooth(reshape(repaint(
        paint(new PlaneGeometry(2, 2, 48, 20).rotateY(way > 0 ? 0 : Math.PI), { color: '#2f2d38', roughness: 0.16 }),
        // Lighter further down, with the sky in streaks.
        ({ x, y }) => ['#a7a3b4', 0.4 * smoothstep(-y, -0.2, 1) + (way > 0 ? 0.5 * Math.exp(-(((x + 0.42) / 0.09) ** 2)) + 0.3 * Math.exp(-(((x + 0.18) / 0.05) ** 2)) + 0.35 * Math.exp(-(((x - 0.55) / 0.06) ** 2)) : 0)],
      ), (point) => void point.copy(shield(...rounded(point.x, -point.y), way * 0.015))));
    return [
      // Open at the top.
      smooth(reshape(paint(new TorusGeometry(1, 1, 16, 64).rotateX(Math.PI / 2), pink), (point, normal) => {
        const around = Math.atan2(point.x - normal.x, point.z - normal.z);
        const outwards = normal.x * Math.sin(around) + normal.z * Math.cos(around);
        const y = middle + high * Math.sign(normal.y) * Math.abs(normal.y) ** 0.7;
        const away = out(around, y) + 0.1 * outwards;
        point.set(Math.sin(around) * away, y - down(around), Math.cos(around) * away);
      })),
      pane(1),
      pane(-1),
      // Piping round its edge.
      limb(pink, Array.from({ length: 67 }, (_, i): Point => {
        const turn = (i / 64) * Math.PI * 2;
        const [x, y] = [Math.sin(turn), Math.cos(turn)];
        const out = Math.max(Math.abs(x), Math.abs(y));
        return shield(...rounded(x / out, y / out)).toArray();
      }), [0.055, 0.055]),
      // The hinges.
      ...[1, -1].map((way) => {
        const [x, y, z] = shield(way * 0.97, -0.8, 0.03).toArray();
        return bead({ color: '#2c2a33', roughness: 0.4 }, [x, y, z], [0.09, 0.16, 0.16], 16);
      }),
    ];
  },
  propeller() {
    const colors = ['#d0636a', '#f0c25c', '#6fa9d2', '#7fbb8b'];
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
        const flat = new Vector3(0, point.y * 0.035, point.z * (0.12 + 0.2 * Math.sin(Math.min(1, along * 1.1) * Math.PI * 0.75))).applyAxisAngle(new Vector3(1, 0, 0), 0.55);
        point.set(0.03 + along * 0.95, flat.y + 0.06 * along, flat.z);
      }));
    return [
      ...Array.from({ length: 8 }, (_, i) => panel(i)),
      ...Array.from({ length: 8 }, (_, i) => seam({ color: '#fbf1dd' }, (i / 8) * Math.PI * 2, 0.92)),
      turned(yellow!, [[0.97, -0.09], [1.08, -0.1], [1.12, -0.03], [1.1, 0.06], [0.98, 0.09]], 48),
      limb({ color: '#f7f3ec', roughness: 0.4 }, [[0, 0.8, 0], [0, 1.42, 0]], [0.05, 0.05]),
      bead(yellow!, [0, 0.89, 0], [0.16, 0.08, 0.16], 14),
      ...[blade(red!), blade({ ...blue!, color: '#5fb0ea', glow: 0.2 }).rotateY(Math.PI)].map((part) => part.rotateY(0.45).translate(0, 1.4, 0)),
      bead(yellow!, [0, 1.45, 0], [0.1, 0.09, 0.1], 14),
    ];
  },
  // A small one, sitting on top.
  snowman(rest) {
    const snow: Paint = { color: '#e9effb', roughness: 0.85, glow: 0.08 };
    const teal: Paint = { color: '#3f8f9c', roughness: 0.95 };
    const cream: Paint = { color: '#fbf2e2', roughness: 1 };
    const coal: Paint = { color: '#2c2430', roughness: 0.3 };
    const bark: Paint = { color: '#6b4632', roughness: 0.9 };
    const [body, face] = [{ up: 0.42, wide: 0.66, tall: 0.53 }, { up: 1.14, wide: 0.52, tall: 0.46 }];
    /** On a ball, `around` from the front and `high` up, in radians. */
    const on = ({ up, wide, tall }: typeof body, around: number, high: number, off = 0): Point =>
      [Math.sin(around) * Math.cos(high) * (wide + off), up + Math.sin(high) * (tall + off), Math.cos(around) * Math.cos(high) * (wide + off)];
    /** Rolled by paws, so not quite round. */
    const rolled = ({ up, wide, tall }: typeof body, seed: number): BufferGeometry =>
      smooth(reshape(paint(new SphereGeometry(1, 40, 28), snow), (point) => {
        const pats = 1 + 0.03 * Math.sin(point.x * 3.1 + seed) * Math.sin(point.y * 3.7 + seed * 2) * Math.sin(point.z * 3.3 - seed);
        point.multiply(new Vector3(wide, tall, wide)).multiplyScalar(pats).setY(point.y + up);
      }));
    const cheeks = [1, -1].map((side) => new Vector3(...on(face, side * 0.72, -0.13)));
    // Pulled down on one side.
    const worn = (part: BufferGeometry): BufferGeometry => part.scale(0.46, 0.44, 0.46).rotateZ(-0.16).rotateX(-0.16).translate(0.02, face.up + 0.27, -0.04);
    return [
      rolled(body, 5),
      repaint(rolled(face, 2), (point) => ['#f0a3a6', 0.8 - Math.min(...cheeks.map((cheek) => cheek.distanceTo(point))) / 0.17]),
      ...[1, -1].flatMap((side) => {
        const [x, y, z] = on(face, side * 0.4, 0.13);
        return [bead(coal, [x, y, z], [0.07, 0.088, 0.05], 14), bead({ color: '#ffffff', glow: 0.3 }, [x - 0.02, y + 0.035, z + 0.043], [0.024, 0.026, 0.016], 8)];
      }),
      // A carrot, a bit crooked.
      limb({ color: '#ee8a45', roughness: 0.6 }, [on(face, 0, -0.03, -0.05), on(face, 0.02, -0.03, 0.12), on(face, 0.05, 0.01, 0.27)], [0.085, 0.06, 0.02]),
      limb(coal, [-0.26, -0.13, 0, 0.13, 0.26].map((around) => on(face, around, -0.42 + around ** 2 * 2.6, 0.005)), [0.02, 0.02]),
      ...[0.3, -0.1].map((high) => bead(coal, on(body, 0, high), [0.055, 0.055, 0.035], 10)),
      // A striped scarf, with one end down its front.
      repaint(paint(new TorusGeometry(0.4, 0.13, 12, 60).rotateX(Math.PI / 2).scale(1, 0.85, 1).translate(0, 0.79, 0.01), teal), ({ x, z }) => [cream.color, Math.sin(Math.atan2(x, z) * 8) * 1.6 - 0.7]),
      repaint(limb(teal, [[0.2, 0.8, 0.46], on(body, 0.5, 0.42, 0.06), on(body, 0.62, 0.02, 0.05)], [0.12, 0.12, 0.12], 0.45), ({ y }) => [cream.color, (0.05 - Math.abs(y - 0.46)) / 0.03]),
      // Twigs. One of them waves.
      limb(bark, [[0.55, 0.5, 0.06], [0.84, 0.68, 0.1], [1.02, 1, 0.12]], [0.05, 0.035]),
      limb(bark, [[0.9, 0.78, 0.1], [1.12, 0.86, 0.14]], [0.035, 0.028]),
      limb(bark, [[-0.55, 0.5, 0.06], [-0.84, 0.5, 0.14], [-1.06, 0.36, 0.22]], [0.05, 0.035]),
      limb(bark, [[-0.88, 0.48, 0.15], [-1.08, 0.56, 0.2]], [0.035, 0.028]),
      worn(knit(repaint(dome(teal, 0.85, 90), ({ y }) => [cream.color, (0.07 - Math.abs(y - 0.46)) / 0.05]), 22, 0.05)),
      worn(knit(turned({ ...teal, color: '#357c89' }, [[0.96, -0.2], [1.1, -0.21], [1.2, -0.12], [1.215, 0.02], [1.2, 0.17], [1.1, 0.26], [0.98, 0.26]], 90), 22, 0.06)),
      worn(pom(cream, [0, 0.98, 0], 0.36)),
    ].map((part) => part.scale(0.94, 0.94, 0.94).rotateY(0.12).translate(0, rest(0, 0) - 0.05, 0.05));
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
    ].map((part) => part.rotateY(0.22).translate(0, rest(0, 0) + 0.27, 0.05));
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

interface Glasses {
  frame: Paint;
  lens: Paint;
  shine: string;
  /** The color that the lens turns to further down. */
  fade?: string;
  /** How thick the frame is. */
  rim: number;
  /** How big the lenses are, next to the first ones. */
  size: Point;
  /** The edge of the lens at +x, about 1 from its middle, `turn` radians round from its top. */
  edge: (turn: number) => [x: number, y: number];
  /** How high the bar between the lenses is. */
  bar: number;
  /** Where the outside of the frame is, next to the lens's edge, if it isn't as thick all round. */
  brow?: (at: [x: number, y: number]) => [x: number, y: number];
  /** How much thicker the bar and the arms are than the frame, with a rivet at each corner. */
  heavy?: number;
}

/** Unlike the hats, they leave the hair on top as it is. */
const GLASSES = {
  // Thick frames, with a straight top that sweeps up at the corners, and lenses that get narrower further down.
  sunglasses: {
    frame: { color: '#1d1c22', roughness: 0.16 }, lens: { color: '#27302e', roughness: 0.05 }, shine: '#dbe6e0', fade: '#66776f', rim: 0.03, size: [1.04, 0.98, 1], bar: 0.5, heavy: 1.9,
    edge(turn) {
      const [x, y] = [Math.sin(turn), Math.cos(turn)];
      const out = (Math.abs(x) ** 3 + Math.abs(y) ** 3) ** (-1 / 3);
      const [u, v] = [x * out, y * out];
      return [u * (0.97 + 0.1 * v), v * (v > 0 ? 0.92 : 1.02) + 0.08 * u * Math.max(0, v + 0.2)];
    },
    brow: ([u, v]) => [u + 0.13 * Math.max(0, u) * smoothstep(v, -0.4, 0.9), v + 0.12 * smoothstep(v, 0, 0.8) + 0.05 * Math.max(0, u) * smoothstep(v, 0, 0.8)],
  },
  heartGlasses: {
    frame: { color: '#d9485f', roughness: 0.3 }, lens: { color: '#f08aa6', roughness: 0.06, glow: 0.05 }, shine: '#ffe6ee', fade: '#d95c86', rim: 0.022, size: [1.1, 1.22, 1], bar: 0.28,
    edge: (turn) => [1.02 * Math.sign(Math.sin(turn)) * Math.abs(Math.sin(turn)) ** 1.6, 0.2 + 0.92 * (Math.cos(turn) - 0.32 * Math.cos(2 * turn) - 0.13 * Math.cos(3 * turn) - 0.06 * Math.cos(4 * turn))],
  },
} satisfies Partial<Record<Hat, Glasses>>;

/** Whether the hair on top still shows. */
export const showsHair = (hat: Hat): boolean => isGlasses(hat) || hat === 'visor';

export const isGlasses = (hat: Hat): hat is keyof typeof GLASSES => hat in GLASSES;

/** Glasses, over the eyes. They are made in place. */
function makeGlasses({ frame, lens, shine, fade, rim, size: [across, tall], edge, bar, brow = (at) => at, heavy }: Glasses, head: Clay, [x, y, size]: Point): BufferGeometry[] {
  const eye = head.touch(x, y);
  // Turned a little to the side and up, like the face.
  const facing = head.normal(eye).lerp(FRONT, 0.45).setY(0.04).normalize();
  const place = new Matrix4().compose(eye.addScaledVector(facing, size * 0.72), new Quaternion().setFromUnitVectors(FRONT, facing), new Vector3(1, 1, 1));
  const [wide, high] = [Math.min(x, 0.212) * 0.76 * across, size * 1.28 * tall];
  const pane = (coat: Paint, more: number, thick: number, near: number, shape = edge): BufferGeometry =>
    smooth(reshape(paint(new SphereGeometry(1, 64, 24).rotateX(Math.PI / 2), coat), (point) => {
      const out = Math.hypot(point.x, point.y);
      const [u, v] = shape(Math.atan2(point.x, point.y));
      point.set(u * out * (wide + more), v * out * (high + more), near + Math.sign(point.z) * Math.abs(point.z) ** 0.5 * thick);
    }));
  const glass = pane(lens, 0, 0.012, 0.018);
  if (fade) repaint(glass, (point) => [fade, smoothstep(-point.y / high, -0.5, 0.9)]);
  const lenses = [pane(frame, rim, heavy ? 0.028 : 0.02, 0, (turn) => brow(edge(turn))), glass, ...(heavy ? [bead({ color: '#e3e6ea', roughness: 0.2, glow: 0.1 }, [wide * 1.1 + rim * 0.5, high * 0.8 + rim * 0.5, 0.022], [0.013, 0.007, 0.008], 10)] : [])].map((part) => part.applyMatrix4(place));
  /** Two streaks of light, which lean the same way on both lenses. */
  const streaks = (side: number): BufferGeometry[] =>
    [[-0.035, 0.011], [0.002, 0.005]].map(([off, thick]) =>
      limb({ color: shine, roughness: 0.1 }, [-0.45, 0.5].map((v): Point => [off! + v * high * 0.55, v * high, 0.027]), [thick!, thick!]).applyMatrix4(
        side > 0 ? place : new Matrix4().makeScale(-1, 1, 1).multiply(place).multiply(new Matrix4().makeScale(-1, 1, 1)),
      ));
  const at = (dx: number, dy: number): Point => new Vector3(dx, dy, 0).applyMatrix4(place).toArray();
  /** Half sunk in the fur. */
  const beside = (turn: number, down = 0): Point => head.touch(0, y + 0.05 - down, turn).toArray();
  const thin = heavy ? 0.013 * heavy : Math.max(0.013, rim * 0.9);
  const arm = limb(frame, [at(wide * 0.98, high * 0.5), beside(1.1), beside(1.4), beside(1.55), beside(1.65, 0.02), beside(1.7, 0.06)], [thin, thin * (heavy ? 0.65 : 1)]);
  const [inX, inY, inZ] = at(-wide * 0.92, high * bar);
  return [
    ...[...lenses, arm].flatMap(both), ...streaks(1), ...streaks(-1),
    limb(frame, [[inX, inY, inZ], [0, inY + 0.015, Math.max(inZ, head.touch(0, inY).z) + 0.03], [-inX, inY, inZ]], [thin, thin]),
  ];
}

/** Makes a hat that sits on this head. */
export function makeHat(hat: Hat, head: Clay, eye: Point, { half = 0.37, forward = 0, up = 0, tip = 0, wool = 0, glasses = 0 }: HatFit = {}): BufferGeometry[] {
  if (isGlasses(hat)) return makeGlasses(GLASSES[hat], head, [eye[0], eye[1] + glasses, eye[2]]);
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
  const from = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z).applyMatrix4(place);
  const above = new Vector3(0, 1, 0).transformDirection(place);
  const rest: Rest = (x, z) => -0.8 + (reach(head, from(x, -0.8, z), above) + wool) / ((half + deep) / 2);
  const girth: Girth = (around, y) => {
    const middle = from(0, y, 0);
    const way = from(Math.sin(around), y, Math.cos(around)).sub(middle);
    return (reach(head, middle, way.clone().normalize()) + wool) / way.length();
  };
  return HATS[hat](rest, girth).map((part) => part.applyMatrix4(place));
}
