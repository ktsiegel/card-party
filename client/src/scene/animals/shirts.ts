// The shirts that the animals can wear. Each is made on an animal's own body, just outside it.

import { BufferAttribute, type BufferGeometry, MathUtils, PlaneGeometry, Quaternion, SphereGeometry, Vector3 } from 'three/webgpu';
import type { Shirt } from '../../messages';
import { both, type Clay, limb, type Paint, paint, repaint, reshape, type Spot, starry } from './clay';

const { smoothstep } = MathUtils;
const FRONT = new Vector3(0, 0, 1);

/** How far the cloth is off the body, over whatever is painted on that. */
const THICK = 0.045;
/** Where the shirt begins and ends. The head covers its top. */
const [HEM, COLLAR] = [0.14, 0.95];
const BACK = Math.PI;

type Outline = (turn: number) => [x: number, y: number];
const round = (size: (turn: number) => number): Outline => (turn) => [Math.sin(turn) * size(turn), Math.cos(turn) * size(turn)];
const DISC = round(() => 1);
const STAR = round((turn) => starry(turn) * 0.9 + 0.12);
/** Five wide petals. */
const FLOWER = round((turn) => 0.74 + 0.26 * Math.abs(Math.cos(turn * 2.5)) ** 0.6);
/** A palm leaf, with its fingers to both sides. */
const PALM: Outline = (turn) => {
  const size = 0.35 + 0.65 * Math.abs(Math.cos(turn / 2)) ** 1.5;
  const out = size * (0.72 + 0.28 * Math.cos(turn * 9));
  return [Math.sin(turn) * out * 0.75, Math.cos(turn) * out];
};

/** What each kind of shirt is made of. Heights and turns are measured on the body. */
interface Tailor {
  /** The trunk's cloth. `rows` is for patterns that need more of them. */
  coat(cloth: Paint, options?: { from?: number; to?: number; rows?: number; lift?: number }): BufferGeometry;
  /** A soft band all round the trunk, such as a collar or a hem. */
  band(cloth: Paint, y: number, high: number, thick: number, ribs?: number): BufferGeometry;
  /** A piece of cloth sewn on. `at` gives the place of each point of a square, whose sides are 1. */
  panel(cloth: Paint, [across, down]: [number, number], at: (u: number, v: number) => Spot, lift?: number, options?: { margin?: number; closed?: boolean }): BufferGeometry;
  /** The sleeve of the arm at +x, down to a share of it: 0.5 is the elbow. */
  sleeve(cloth: Paint, until: number, loose?: number): BufferGeometry;
  /** A soft band round the end of that sleeve. */
  cuff(cloth: Paint, until: number, high: number, thick: number): BufferGeometry;
  /** A flat shape on the cloth. `turn` is how far round it is from the front. */
  stamp(color: string, outline: Outline, spot: Spot, size: number, options?: { spin?: number; lift?: number; parts?: number }): BufferGeometry;
  line(cloth: Paint, radii: number[], ...spots: Spot[]): BufferGeometry;
  button(cloth: Paint, spot: Spot, size: number, lift?: number): BufferGeometry;
  /** A place on the cloth. */
  touch(spot: Spot, lift?: number): Vector3;
  /** For what lies on another piece, that high. */
  over(lift: number): Tailor;
}

function tailor(body: Clay, arm: BufferGeometry, base = 0): Tailor {
  /** How far the cloth hangs off the body: close at the neck, and wider with soft folds at the hem. */
  const drape = (turn: number, y: number): number => {
    const low = smoothstep(-y, -0.55, -HEM);
    return THICK * (1 - 0.6 * smoothstep(y, 0.8, COLLAR)) + low * (0.022 + 0.009 * Math.sin(turn * 5 + 0.8) + 0.006 * Math.sin(turn * 8 + 2));
  };
  const touch = ([x, y, turn = 0]: Spot, lift = 0): Vector3 => {
    const point = body.touch(x, y, turn);
    const normal = body.normal(point);
    return point.addScaledVector(normal, drape(Math.atan2(point.x, point.z), point.y) + base + lift);
  };

  /** Cloth over a grid of points, from left to right and up as seen from outside. A `closed` one goes all the way round. */
  function weave(cloth: Paint, across: number, up: number, at: (u: number, v: number) => Vector3, closed = false): BufferGeometry {
    const sheet = paint(new PlaneGeometry(1, 1, across, up), cloth);
    const row = across + 1;
    reshape(sheet, (point, _, i) => void point.copy(at((i % row) / across, 1 - Math.floor(i / row) / up)));
    sheet.computeVertexNormals();
    if (closed) {
      const normals = sheet.getAttribute('normal');
      for (let i = 0; i < normals.count; i += row) {
        const seam = new Vector3().fromBufferAttribute(normals, i).add(new Vector3().fromBufferAttribute(normals, i + across)).normalize();
        for (const j of [i, i + across]) normals.setXYZ(j, seam.x, seam.y, seam.z);
      }
    }
    return sheet;
  }

  const corners: number = arm.userData.corners + 1;
  const armPoints = arm.getAttribute('position');
  const rings = armPoints.count / corners - 1;
  const onArm = (ring: number, corner: number): Vector3 => new Vector3().fromBufferAttribute(armPoints, ring * corners + (corner % (corners - 1)));
  const middles = Array.from({ length: rings + 1 }, (_, ring) => {
    const middle = new Vector3();
    for (let i = 0; i < corners - 1; i++) middle.add(onArm(ring, i));
    return middle.divideScalar(corners - 1);
  });
  /** Between two corners of a ring, as round as the rings of a thicker arm. */
  const roundArm = (ring: number, turn: number): Vector3 => {
    const at = turn * (corners - 1);
    const [from, to] = [Math.floor(at), Math.floor(at) + 1].map((corner) => onArm(ring, corner).sub(middles[ring]!));
    const share = at - Math.floor(at);
    const far = MathUtils.lerp(from!.length(), to!.length(), share);
    return from!.lerp(to!, share).setLength(far).add(middles[ring]!);
  };
  /** Thin arms have narrower sleeves. */
  const width = Math.min(1, onArm(Math.round(rings / 2), 0).distanceTo(middles[Math.round(rings / 2)]!) / 0.11);
  /** From the arm's middle, because its normals turn towards the body's near the shoulder. */
  const outward = (point: Vector3, ring: number): Vector3 => point.clone().sub(middles[ring]!).normalize();

  return {
    touch,
    over: (lift) => tailor(body, arm, base + lift),
    coat(cloth, { from = HEM, to = COLLAR, rows = Math.ceil((to - from) / 0.05), lift = 0 } = {}) {
      return weave(cloth, 60, rows, (u, v) => {
        const y = from + (to - from) * v;
        return touch([0, y, (u * 2 - 1) * BACK], lift);
      }, true);
    },
    band(cloth, y, high, thick, ribs = 0) {
      return weave(cloth, ribs ? ribs * 4 : 48, 7, (u, v) => {
        const turn = (u * 2 - 1) * BACK;
        const around = v * Math.PI;
        const rib = ribs ? 1 + 0.22 * Math.cos(u * ribs * Math.PI * 2) : 1;
        return touch([0, y - (Math.cos(around) * high) / 2, turn], Math.sin(around) ** 0.7 * thick * rib - 0.012);
      }, true);
    },
    panel(cloth, [across, up], at, lift = 0.016, { margin = 0.04, closed = false } = {}) {
      // The outer points are pulled in under the edge, so that it looks as thick as cloth.
      const ease = (t: number, parts: number): number => {
        const i = Math.round(t * parts);
        return i === 0 || i === parts ? t : margin + ((i - 1) / Math.max(1, parts - 2)) * (1 - margin * 2);
      };
      return weave(cloth, across, up, (u, v) => {
        const edge = (!closed && (u === 0 || u === 1)) || v === 0 || v === 1;
        return touch(at(closed ? u : ease(u, across), ease(v, up)), edge ? -0.012 : lift);
      }, closed);
    },
    sleeve(cloth, until, loose = 1.1) {
      const last = Math.round(rings * until);
      const sleeve = arm.clone();
      const index = [...arm.getIndex()!.array];
      sleeve.setIndex(new BufferAttribute(new Uint16Array(index.slice(0, (last + 1) * (corners - 1) * 6)), 1));
      return reshape(paint(sleeve, cloth), (point, _, i) => {
        const ring = Math.floor(i / corners);
        // The ring after the last goes in under the edge.
        if (ring === last + 1) point.copy(onArm(last, i % corners));
        else point.addScaledVector(outward(point, ring), THICK * width * (0.9 + (loose - 0.9) * smoothstep(ring / last, 0.3, 1)));
      });
    },
    cuff(cloth, until, high, thick) {
      const last = Math.round(rings * until);
      const along = middles[last + 1]!.clone().sub(middles[last - 1]!).normalize();
      return weave(cloth, 24, 6, (u, v) => {
        const point = roundArm(last, u);
        const around = v * Math.PI;
        // Downwards along the arm.
        return point.addScaledVector(outward(point, last), (THICK * 0.7 + Math.sin(around) ** 0.7 * thick) * width).addScaledVector(along, (Math.cos(around) * high) / 2);
      }, true);
    },
    stamp(color, outline, [x, y, turn = 0], size, { spin = 0, lift = 0.012, parts = 40 } = {}) {
      const shape = weave({ color }, parts, 3, (u, v) => {
        const [a, b] = outline(-u * Math.PI * 2); // Backwards, or its triangles would face inwards.
        const share = size * (1 - v);
        return touch([x + (a * Math.cos(spin) + b * Math.sin(spin)) * share, y + (b * Math.cos(spin) - a * Math.sin(spin)) * share, turn], lift);
      });
      // Lit like the cloth it lies on.
      return reshape(shape, (point, normal) => void normal.copy(body.normal(point)));
    },
    line: (cloth, radii, ...spots) => limb(cloth, spots.map((spot) => touch(spot, 0.006).toArray()), radii),
    button(cloth, spot, size, lift = 0.01) {
      const point = touch(spot, lift);
      const facing = new Quaternion().setFromUnitVectors(FRONT, body.normal(point));
      return paint(new SphereGeometry(1, 12, 8).scale(size, size, size * 0.5).applyQuaternion(facing).translate(...point.toArray()), cloth);
    },
  };
}

const plain = (color: string, roughness = 0.9): Paint => ({ color, roughness });

/** Stripes along or across a piece, each `width` of the way between two. `at` counts them. */
const striped = (part: BufferGeometry, color: string, at: (point: Vector3) => number, width = 0.4): BufferGeometry =>
  repaint(part, (point) => {
    const from = Math.abs((((at(point) % 1) + 1) % 1) - 0.5) * 2;
    return [color, (from - (1 - width)) * 8 + 0.5];
  });

/** A bow tie, with tails if they have a length. */
function bow({ touch }: Tailor, cloth: Paint, y: number, size: number, tails = 0): BufferGeometry[] {
  const { z } = touch([0, y]);
  const at = (x: number, up: number, out: number): [number, number, number] => [x * size, y + up * size, z + out * size];
  return [
    ...both(limb(cloth, [at(0, 0, 0.25), at(0.5, 0.12, 0.45), at(1.05, 0.1, 0.15)], [size * 0.16, size * 0.36, size * 0.48], 0.5)),
    ...(tails ? both(limb(cloth, [at(0.05, 0, 0.2), at(0.3, -tails / 2, 0.35), at(0.45, -tails, 0.15)], [size * 0.12, size * 0.2, size * 0.27], 0.4)) : []),
    limb(cloth, [at(0, 0.24, 0.5), at(0, -0.24, 0.5)], [size * 0.24, size * 0.24], 0.8),
  ];
}

/** Two pieces, on the left and the right of the front. */
const twice = ({ panel }: Tailor, cloth: Paint, grid: [number, number], at: (u: number, v: number) => [turn: number, y: number], lift?: number): BufferGeometry[] =>
  [1, -1].map((side) => panel(cloth, grid, (u, v) => {
    // Mirrored, but still from left to right.
    const [turn, y] = at(side > 0 ? u : 1 - u, v);
    return [0, y, turn * side];
  }, lift));

/** A square piece, such as a pocket, rounded at its lower corners. */
const pocket = ({ panel }: Tailor, cloth: Paint, [x, y, turn = 0]: Spot, width: number, high: number, lift?: number): BufferGeometry =>
  panel(cloth, [7, 7], (u, v) => [x + (u - 0.5) * width * (1 - 0.35 * (1 - v) ** 4), y + (v - 0.5) * high, turn], lift);

/** The trunk's cloth and all that is on it, and one sleeve, for the arm at +x. */
interface Sewn {
  trunk: BufferGeometry[];
  sleeve: BufferGeometry[];
}

const SHIRTS: Record<Shirt, (on: Tailor) => Sewn> = {
  sailor(on) {
    const [white, navy, coral] = [plain('#fbf6ec'), plain('#3d5680'), plain('#e07a6c', 0.7)];
    /** From the neck to the edge: to a point in front, and square behind. */
    const collar = on.panel(navy, [64, 10], (u, v) => {
      const w = u * 2 - 1;
      const turn = Math.sign(w) * Math.abs(w) ** 1.4 * BACK;
      const side = Math.abs(turn);
      const inner = 0.68 + 0.28 * smoothstep(side, 0, 0.55);
      const outer = 0.6 + 0.13 * smoothstep(side, 0.1, 0.8) - 0.1 * smoothstep(side, 2.1, 2.25);
      return [0, outer + (inner - outer) * v, turn];
    }, 0.02, { closed: true });
    // The third row from the edge.
    const trimmed = repaint(collar, (_, __, i) => ['#fbf6ec', Math.floor(i / 65) === 8 ? 1.4 : -0.9]);
    return {
      trunk: [
        on.coat(white),
        on.band(navy, HEM + 0.03, 0.07, 0.022),
        trimmed,
        ...bow(on, coral, 0.62, 0.12, 1.3),
      ],
      sleeve: [on.sleeve(white, 0.6), on.cuff(navy, 0.6, 0.075, 0.026)],
    };
  },
  aloha(on) {
    const cloth = plain('#6fb3b8');
    const flowers: [turn: number, y: number, size: number, color: string][] = [
      [-0.62, 0.62, 0.13, '#fff4e4'], [0.52, 0.34, 0.14, '#fff4e4'], [0.78, 0.7, 0.1, '#f0957f'], [-0.42, 0.29, 0.1, '#f0957f'],
      [1.55, 0.45, 0.13, '#fff4e4'], [-1.5, 0.4, 0.13, '#fff4e4'], [2.35, 0.62, 0.13, '#f0957f'], [-2.45, 0.68, 0.13, '#fff4e4'], [3.0, 0.38, 0.14, '#fff4e4'], [-2.2, 0.32, 0.1, '#f0957f'], [-1.6, 0.74, 0.09, '#f0957f'],
    ];
    const cream = plain('#fbf0dc');
    return {
      trunk: [
        on.coat(cloth),
        on.band(cloth, HEM + 0.02, 0.05, 0.02),
        ...flowers.flatMap(([turn, y, size, color], i) => [
          on.stamp(i % 2 ? '#3f8277' : '#9ccbb0', PALM, [size * 0.85, y - size * 0.55, turn], size * 1.15, { spin: 2.1 + (i % 3) * 0.3, parts: 54 }),
          on.stamp(i % 2 ? '#9ccbb0' : '#3f8277', PALM, [-size * 0.8, y + size * 0.4, turn], size, { spin: -1 - (i % 3) * 0.3, lift: 0.014, parts: 54 }),
          on.stamp(color, FLOWER, [0, y, turn], size, { spin: i, lift: 0.019 }),
          on.stamp(color === '#fff4e4' ? '#eb8f86' : '#fff4e4', STAR, [0, y, turn], size * 0.42, { spin: i + 0.63, lift: 0.025, parts: 20 }),
          on.button(plain('#f6c65b'), [0, y, turn], size * 0.15, 0.028),
        ]),
        // The placket, an open neck, and a wide collar.
        on.panel(cloth, [4, 14], (u, v) => [(u - 0.5) * 0.1, HEM + 0.02 + v * 0.62], 0.024),
        ...[0.66, 0.51, 0.36, 0.21].map((y) => on.button(cream, [0, y], 0.027, 0.028)),
        ...twice(on, cream, [8, 10], (u, v) => [0.05 + 0.5 * v ** 1.2 + u * (0.42 + 0.35 * v) * Math.sin(Math.min(1, v * 1.7 + 0.12) * 1.57), 0.72 + 0.24 * v + u * -0.04 * (1 - v)], 0.032),
      ],
      sleeve: [on.sleeve(cloth, 0.44, 1.15), on.cuff(cream, 0.44, 0.05, 0.03)],
    };
  },
  tuxedo(on) {
    const [ink, satin, white] = [plain('#41465e', 0.75), plain('#2b2e42', 0.3), plain('#fdf8f0')];
    /** How far the jacket is open at a height. */
    const open = (y: number): number => 0.05 + 0.5 * smoothstep(y, 0.36, 0.95) + 0.32 * smoothstep(-y, -0.34, -HEM);
    return {
      trunk: [
        on.coat(ink),
        on.band(ink, HEM + 0.015, 0.04, 0.012),
        // The shirt, where the jacket is open.
        on.panel(white, [14, 22], (u, v) => {
          const y = HEM + (COLLAR - HEM) * v;
          return [0, y, (u - 0.5) * 2 * open(y)];
        }, 0.018, { margin: 0.02 }),
        // Pleats.
        ...[-0.13, -0.075, 0.075, 0.13].map((x) => on.over(0.016).line(plain('#e4dccf'), [0.005, 0.005], [x, 0.78], [x * 0.9, 0.66], [x * 0.8, 0.54])),
        // The lapels have a notch.
        ...twice(on, satin, [6, 14], (u, v) => {
          const y = 0.37 + 0.58 * v;
          const wide = 0.05 + 0.4 * smoothstep(v, 0, 0.62) - 0.13 * smoothstep(v, 0.62, 0.7) + 0.05 * smoothstep(v, 0.72, 0.95);
          return [open(y) - 0.035 + u * wide, y];
        }, 0.036),
        on.button(satin, [0.075, 0.35], 0.03, 0.03),
        ...[0.66, 0.53].map((y) => on.button(satin, [0, y], 0.02, 0.022)),
        // The handkerchief.
        on.panel(white, [4, 4], (u, v) => [(u - 0.5) * 0.13, 0.56 + v * (0.05 + 0.05 * Math.abs(Math.sin(u * 6))), 0.92], 0.034),
        ...bow(on, plain('#b5485a', 0.45), 0.83, 0.125),
      ],
      sleeve: [on.sleeve(ink, 0.66), on.cuff(white, 0.7, 0.07, 0.022)],
    };
  },
  sweater(on) {
    const [berry, cream] = [plain('#ae5e6c', 1), plain('#fbefdc', 1)];
    const around = (count: number, y: number, size: number, outline: Outline, color = cream.color): BufferGeometry[] =>
      Array.from({ length: count }, (_, i) => on.stamp(color, outline, [0, y, ((i + 0.5) / count) * Math.PI * 2], size, { parts: 12, lift: 0.009 }));
    const DIAMOND: Outline = (turn) => {
      const size = 1 / (Math.abs(Math.sin(turn)) + Math.abs(Math.cos(turn)));
      return [Math.sin(turn) * size * 0.8, Math.cos(turn) * size];
    };
    const zigzag = (y: number): BufferGeometry => on.line(cream, [0.013, 0.013], ...Array.from({ length: 41 }, (_, i): Spot => [0, y + (i % 2 ? 0.022 : -0.022), (i / 40) * Math.PI * 2 - BACK]));
    return {
      trunk: [
        on.coat(berry),
        on.band(berry, HEM + 0.055, 0.12, 0.035, 34),
        // Rolled over at the neck.
        on.band(cream, 0.925, 0.13, 0.062, 28),
        zigzag(0.79),
        ...around(16, 0.69, 0.05, DIAMOND),
        zigzag(0.59),
        ...around(24, 0.51, 0.016, DISC, '#f0b7a4'),
        ...around(16, 0.37, 0.016, DISC),
      ],
      sleeve: [on.sleeve(berry, 0.66, 1.35), on.cuff(cream, 0.67, 0.1, 0.04)],
    };
  },
  overalls(on) {
    const [denim, seam, brass] = [plain('#6485ad'), plain('#f0c98c'), plain('#e9b949', 0.3)];
    const cream = plain('#fdf5e8');
    const bib = 0.72;
    return {
      trunk: [
        striped(on.coat(cream, { from: 0.42, rows: 24 }), '#e3897c', ({ y }) => y / 0.115, 0.42),
        on.band(plain('#e3897c'), 0.94, 0.05, 0.025),
        // Up to the waist, and further in front.
        on.coat(denim, { from: 0.08, to: 0.47, lift: 0.014 }),
        on.band(denim, 0.46, 0.075, 0.032),
        on.band(plain('#8fabca'), 0.11, 0.07, 0.036),
        on.panel(denim, [12, 8], (u, v) => [(u - 0.5) * (0.56 - 0.1 * v), 0.44 + (bib - 0.44) * v], 0.03),
        on.line(seam, [0.006, 0.006], [-0.205, bib - 0.035], [0, bib - 0.035], [0.205, bib - 0.035]),
        // Over the shoulders, and crossed behind.
        ...twice(on, denim, [4, 8], (u, v) => [0.36 + 0.16 * v + (u - 0.5) * 0.2, bib - 0.05 + (COLLAR - bib + 0.05) * v], 0.036),
        ...twice(on, denim, [4, 12], (u, v) => [3.05 - 0.55 * v + (u - 0.5) * 0.18, 0.46 + (COLLAR - 0.46) * v], 0.03),
        ...[0.2, -0.2].map((x) => on.button(brass, [x, bib - 0.03], 0.036, 0.045)),
        pocket(on, denim, [0, 0.565], 0.24, 0.17, 0.046),
        on.line(seam, [0.005, 0.005], [-0.1, 0.625], [0, 0.625], [0.1, 0.625]),
        on.stamp('#fdf5e8', FLOWER, [0, 0.56], 0.05, { lift: 0.052, parts: 30 }),
        on.button(brass, [0, 0.56], 0.016, 0.055),
        ...[2.7, -2.7].map((turn) => pocket(on, denim, [0, 0.3, turn], 0.2, 0.17, 0.03)),
      ],
      sleeve: [on.sleeve(cream, 0.44, 1.15), on.cuff(plain('#e3897c'), 0.44, 0.05, 0.03)],
    };
  },
  hoodie(on) {
    const [lilac, dark, cream] = [plain('#b3a2d4', 1), plain('#9a87c2', 1), plain('#fdf6ea')];
    // The hood lies on the shoulders and the back.
    const rim = Array.from({ length: 13 }, (_, i): Spot => {
      const turn = 0.32 + (i / 12) * (2 * BACK - 0.64);
      const back = (1 - Math.cos(turn)) / 2;
      return [0, 0.8 + 0.12 * smoothstep(back, 0, 0.4) - 0.04 * back, turn];
    });
    const hood = (lift: number, radii: number[], cloth: Paint, down = 0): BufferGeometry =>
      limb(cloth, rim.map(([x, y, turn]) => on.touch([x, y - down * smoothstep(1 - Math.cos(turn!), 0.4, 1.6), turn], lift).toArray()), radii);
    const arc = (size: number, color: string): BufferGeometry =>
      on.line(plain(color), [0.02, 0.02], ...Array.from({ length: 9 }, (_, i): Spot => [-Math.cos((i / 8) * Math.PI) * size, 0.51 + Math.sin((i / 8) * Math.PI) * size]));
    return {
      trunk: [
        on.coat(lilac),
        on.band(dark, HEM + 0.045, 0.1, 0.034, 30),
        hood(0.02, [0.05, 0.085, 0.12, 0.13, 0.12, 0.085, 0.05], lilac),
        hood(0.05, [0.03, 0.08, 0.14, 0.17, 0.14, 0.08, 0.03], lilac, 0.15),
        ...[0.1, -0.1].map((x) => on.line(cream, [0.014, 0.014, 0.014, 0.02], [x * 0.8, 0.8], [x * 1.1, 0.7], [x, 0.6 + x * 0.3], [x, 0.59 + x * 0.3])),
        arc(0.15, '#ee9c94'), arc(0.112, '#f6d083'), arc(0.074, '#9fcfb4'), arc(0.036, '#8fbfe0'),
        ...[0.115, -0.115].flatMap((x) => [on.button(cream, [x - 0.03, 0.5], 0.04, 0.012), on.button(cream, [x + 0.03, 0.5], 0.045, 0.012), on.button(cream, [x, 0.525], 0.045, 0.012)]),
        // The pouch.
        on.panel(lilac, [12, 7], (u, v) => [(u - 0.5) * (0.56 - 0.2 * smoothstep(v, 0.3, 1)), 0.21 + 0.2 * v], 0.026),
      ],
      sleeve: [on.sleeve(lilac, 0.66, 1.4), on.cuff(dark, 0.67, 0.09, 0.036)],
    };
  },
  varsity(on) {
    const [green, cream] = [plain('#4f7d6b', 1), plain('#f8edd9', 0.7)];
    const gold = '#eebf62';
    /** With a golden stripe along its middle. */
    const trimmed = (part: BufferGeometry, columns: number): BufferGeometry => repaint(part, (_, __, i) => [gold, [3, 4].includes(Math.floor(i / (columns + 1))) ? 1 : -1]);
    const ribbed = (y: number, high: number): BufferGeometry => trimmed(on.band(green, y, high, 0.036), 48);
    const back = 0.55;
    /** One stroke of the letter, on a larger one behind it. */
    const stroke = (x: number, y: number, wide: number, high: number): BufferGeometry[] => [
      on.panel(plain(gold), [4, 4], (u, v) => [x + (u - 0.5) * (wide + 0.035), y + (v - 0.5) * (high + 0.035), 0.55], 0.016),
      on.panel(plain('#fff8ea', 1), [4, 4], (u, v) => [x + (u - 0.5) * wide, y + (v - 0.5) * high, 0.55], 0.03),
    ];
    return {
      trunk: [
        on.coat(green),
        ribbed(HEM + 0.045, 0.1),
        ribbed(0.925, 0.09),
        on.panel(green, [4, 14], (u, v) => [(u - 0.5) * 0.075, 0.2 + v * 0.7], 0.018),
        ...[0.8, 0.66, 0.52, 0.38, 0.27].map((y) => on.button(plain('#fdf3df', 0.35), [0, y], 0.027, 0.024)),
        // H for Hanabi.
        ...stroke(-0.062, 0.62, 0.05, 0.19), ...stroke(0.062, 0.62, 0.05, 0.19), ...stroke(0, 0.62, 0.1, 0.045),
        ...[0.62, -0.62].map((turn) => on.line(cream, [0.014, 0.014], [-0.06, 0.29, turn], [0.06, 0.36, turn])),
        on.stamp(gold, STAR, [0, back, BACK], 0.24),
        on.stamp('#fff8ea', STAR, [0, back, BACK], 0.18, { lift: 0.022 }),
      ],
      sleeve: [on.sleeve(cream, 0.66, 1.4), on.cuff(green, 0.67, 0.09, 0.036), on.cuff(plain(gold), 0.67, 0.032, 0.05)],
    };
  },
  happi(on) {
    const [indigo, white, red] = [plain('#4a5c94'), plain('#fbf4e6'), plain('#d9685c')];
    const [belt, top] = [0.36, 0.95];
    /** Where the coat's edge is, from the belt up. */
    const edge = (v: number): number => 0.03 + 0.5 * v ** 0.9;
    const at = (v: number): number => belt + (top - belt) * v;
    /** Fireworks: rays with a dot at the end. */
    const burst = (color: string, [x, y, turn]: Spot, size: number, rays = 10): BufferGeometry[] => {
      const out = (share: number, angle: number): Spot => [x + Math.sin(angle) * size * share, y + Math.cos(angle) * size * share, turn];
      return [
        ...Array.from({ length: rays }, (_, i) => {
          const angle = (i / rays) * Math.PI * 2;
          return [on.line(plain(color), [0.007, 0.014], out(0.3, angle), out(0.76, angle)), on.button(plain(i % 2 ? white.color : color), out(1, angle), size * 0.09, 0.004)];
        }).flat(),
        on.button(white, [x, y, turn], size * 0.14, 0.004),
      ];
    };
    const wave = (y: number, shift: number): BufferGeometry =>
      on.line(white, [0.012, 0.012], ...Array.from({ length: 61 }, (_, i): Spot => [0, y + 0.016 * Math.sin((i / 60) * Math.PI * 30 + shift), (i / 60) * 2 * BACK - BACK]));
    return {
      trunk: [
        on.coat(indigo),
        // What is under it.
        on.panel(white, [10, 14], (u, v) => [0, at(v), (u - 0.5) * 2 * (edge(v) + 0.05)], 0.008),
        on.band(white, HEM + 0.015, 0.05, 0.024),
        wave(0.215, 0), wave(0.262, Math.PI),
        // The long collar.
        ...twice(on, white, [5, 16], (u, v) => [edge(v) - 0.05 + u * 0.19, at(v)], 0.034),
        ...twice(on, red, [3, 16], (u, v) => [edge(v) + 0.02 + u * 0.05, at(v)], 0.042),
        on.band(red, belt, 0.1, 0.055),
        ...bow(on.over(0.045), red, belt, 0.095, 1.4),
        ...burst('#f6c470', [0, 0.6, 0.98], 0.14),
        ...burst('#f2a59c', [0, 0.62, -0.98], 0.13),
        ...burst('#f6c470', [0, 0.67, BACK], 0.21, 14),
      ],
      sleeve: [on.sleeve(indigo, 0.6, 1.6), on.cuff(white, 0.6, 0.075, 0.05)],
    };
  },
  raincoat(on) {
    const [yellow, dark, wood] = [plain('#f4cf6e', 0.42), plain('#e0ab48', 0.5), plain('#8a5a3c', 0.5)];
    const lining = plain('#fbf0d8');
    const collar = twice(on, yellow, [9, 7], (u, v) => [0.03 + 0.15 * v + u * (0.95 - 0.1 * v) * (0.75 + 0.25 * v), 0.79 + 0.16 * v - 0.05 * Math.sin(u * 3)], 0.05);
    return {
      trunk: [
        on.coat(yellow),
        on.band(dark, HEM + 0.02, 0.05, 0.024),
        // A cape over the shoulders, behind.
        on.panel(yellow, [30, 7], (u, v) => [0, 0.66 + 0.27 * v - 0.03 * Math.sin(u * Math.PI), 0.95 + u * (2 * BACK - 1.9)], 0.028),
        on.panel(yellow, [5, 14], (u, v) => [(u - 0.5) * 0.17, HEM + 0.02 + v * 0.74], 0.022),
        on.line(dark, [0.006, 0.006], [0.07, 0.88], [0.07, 0.55], [0.07, 0.18]),
        ...[0.68, 0.48, 0.28].flatMap((y) => [
          on.over(0.028).line(lining, [0.011, 0.011], [-0.095, y], [0, y + 0.006], [0.095, y]),
          on.over(0.04).line(wood, [0.018, 0.03, 0.018], [0, y - 0.045], [0, y], [0, y + 0.045]),
        ]),
        ...collar,
        ...[0.68, -0.68].flatMap((turn) => [pocket(on, yellow, [0, 0.31, turn], 0.22, 0.2, 0.022), on.panel(yellow, [6, 4], (u, v) => [(u - 0.5) * 0.25, 0.37 + v * 0.075, turn], 0.042), on.button(wood, [0, 0.39, turn], 0.02, 0.048)]),
      ],
      sleeve: [on.sleeve(yellow, 0.66, 1.4), on.cuff(lining, 0.68, 0.07, 0.03)],
    };
  },
};

/** Draws the trunk in where a shirt covers it, so that it doesn't come through the cloth when the animal bends. */
export const tuck = (trunk: BufferGeometry): BufferGeometry =>
  reshape(trunk.clone(), (point, normal) => {
    const under = smoothstep(point.y, HEM + 0.03, HEM + 0.12) * (1 - smoothstep(point.y, COLLAR - 0.12, COLLAR - 0.03));
    point.addScaledVector(normal, -0.07 * under);
  });

/** `arm` is the bare arm at +x. */
export function makeShirt(shirt: Shirt, body: Clay, arm: BufferGeometry): Sewn {
  return SHIRTS[shirt](tailor(body, arm));
}
