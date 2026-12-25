// The shirts that the animals can wear. Each is made on an animal's own body, just outside it.

import { BufferAttribute, type BufferGeometry, MathUtils, PlaneGeometry, RingGeometry, Vector3 } from 'three/webgpu';
import type { Shirt } from '../../messages';
import { ball, both, Clay, limb, type Lump, type Paint, paint, repaint, reshape, type Spot, starry } from './clay';

/** How far the cloth is off the body, over whatever is painted on that. */
const THICK = 0.04;
/** Where the shirt begins and ends. The head covers its top. */
const [HEM, COLLAR] = [0.15, 0.99];
const AROUND = 44;
const BACK = Math.PI;

type Outline = (turn: number) => [x: number, y: number];
const round = (size: (turn: number) => number): Outline => (turn) => [Math.sin(turn) * size(turn), Math.cos(turn) * size(turn)];
const STAR = round(starry);
const HEART: Outline = (turn) => [Math.sin(turn) ** 3, (13 * Math.cos(turn) - 5 * Math.cos(2 * turn) - 2 * Math.cos(3 * turn) - Math.cos(4 * turn)) / 16 + 0.1];
const FLOWER = round((turn) => 0.62 + 0.38 * Math.abs(Math.cos(turn * 2.5)));
const LEAF: Outline = (turn) => [Math.sin(turn) * 0.32, Math.cos(turn)];
const DISC = round(() => 1);

/** What each kind of shirt is made of. */
interface Tailor {
  /** The body with the cloth on. */
  cloth: Clay;
  /** The trunk's cloth, from one height to another. */
  tube(coat: Paint, from?: number, to?: number): BufferGeometry;
  /** The sleeve of the arm at +x, down to a share of it: 0.5 is the elbow. */
  sleeve(coat: Paint, until: number, cuff: Paint): BufferGeometry;
  /** A flat shape on the cloth. `turn` is how far round it is from the front. */
  stamp(color: string, outline: Outline, x: number, y: number, size: number, turn?: number, spin?: number): BufferGeometry;
}

function tailor(body: Clay, arm: BufferGeometry): Tailor {
  const cloth = new Clay({ color: '#ffffff' }, body.lumps.map(([at, [w, h, d]]): Lump => [at, [w + THICK, h + THICK, d + THICK]]));
  return {
    cloth,
    tube(coat, from = HEM, to = COLLAR) {
      const hem = from === HEM;
      const rows = Math.max(2, Math.ceil((to - from) / 0.055));
      const sheet = new PlaneGeometry(1, 1, AROUND, rows + (hem ? 1 : 0));
      const uv = sheet.getAttribute('uv');
      reshape(paint(sheet, coat), (point, normal, i) => {
        const turn = uv.getX(i) * Math.PI * 2;
        const row = Math.floor(i / (AROUND + 1));
        // The last row goes in under the hem.
        point.copy((row > rows ? body : cloth).touch(0, to + ((from - to) * Math.min(row, rows)) / rows, turn));
        normal.copy(cloth.normal(point));
      });
      return sheet;
    },
    sleeve(coat, until, cuff) {
      const corners: number = arm.userData.corners + 1;
      const rings = arm.getAttribute('position').count / corners - 1;
      const last = Math.round(rings * until);
      const sleeve = arm.clone();
      const index = [...arm.getIndex()!.array];
      sleeve.setIndex(new BufferAttribute(new Uint16Array(index.slice(0, (last + 1) * (corners - 1) * 6)), 1));
      const position = arm.getAttribute('position');
      // Away from the arm's middle, because its normals turn towards the body's near the shoulder.
      const middles = Array.from({ length: rings + 1 }, (_, ring) => {
        const middle = new Vector3();
        for (let i = 0; i < corners - 1; i++) middle.add(new Vector3().fromBufferAttribute(position, ring * corners + i));
        return middle.divideScalar(corners - 1);
      });
      reshape(paint(sleeve, coat), (point, _, i) => {
        const ring = Math.floor(i / corners);
        // The ring after the last goes in under the cuff.
        if (ring === last + 1) point.fromBufferAttribute(position, i - corners);
        else point.addScaledVector(point.clone().sub(middles[ring]!).normalize(), THICK * (ring >= last - 1 ? 1.15 : 0.95));
      });
      return repaint(sleeve, (_, __, i) => [cuff.color, Math.floor(i / corners) < last - 1 ? -4 : 1]);
    },
    stamp(color, outline, x, y, size, turn = 0, spin = 0) {
      const [parts, rings] = [40, 3];
      const shape = paint(new RingGeometry(0, 1, parts, rings), { color });
      return reshape(shape, (point, normal, i) => {
        const [across, up] = outline(((i % (parts + 1)) / parts) * Math.PI * 2);
        const share = (size * Math.floor(i / (parts + 1))) / rings;
        // The outline goes round the other way than the ring, whose triangles would face inwards.
        const [a, b] = [-across * share, up * share];
        point.copy(cloth.touch(x + a * Math.cos(spin) - b * Math.sin(spin), y + a * Math.sin(spin) + b * Math.cos(spin), turn));
        normal.copy(cloth.normal(point));
        point.addScaledVector(normal, 0.012);
      });
    },
  };
}

const plain = (color: string, roughness = 0.85): Paint => ({ color, roughness });

/** The trunk's cloth in stripes, from the top. */
function stripes({ tube }: Tailor, colors: string[]): BufferGeometry[] {
  const high = (COLLAR - HEM) / colors.length;
  return colors.map((color, i) => tube(plain(color), i === colors.length - 1 ? HEM : COLLAR - high * (i + 1), COLLAR - high * i));
}

/** A line of buttons down the front. */
const buttons = ({ cloth }: Tailor, coat: Paint, heights: number[], size = 0.032): BufferGeometry[] => heights.map((y) => cloth.dot(coat, 0, y, [size, size, 0.018]));

/** The body's cloth, and one sleeve, for the arm at +x. */
interface Sewn {
  trunk: BufferGeometry[];
  sleeve: BufferGeometry;
}

const SHIRTS: Record<Shirt, (tailor: Tailor) => Sewn> = {
  striped(on) {
    const [white, navy] = ['#fff8ec', '#27468f'];
    return { trunk: stripes(on, Array.from({ length: 9 }, (_, i) => (i % 2 ? navy : white))), sleeve: on.sleeve(plain(white), 0.5, plain(navy)) };
  },
  aloha(on) {
    const teal = plain('#0f9aa0');
    const spots: [turn: number, y: number, size: number][] = [[-0.55, 0.72, 0.12], [0.5, 0.5, 0.13], [-0.35, 0.33, 0.11], [1.35, 0.72, 0.12], [-1.4, 0.45, 0.12], [2.2, 0.42, 0.13], [2.75, 0.75, 0.13], [-2.6, 0.5, 0.14], [-2.1, 0.8, 0.11]];
    return {
      trunk: [
        on.tube(teal),
        ...spots.flatMap(([turn, y, size], i) => [
          on.stamp('#7ddf8a', LEAF, size * 0.7, y - size * 0.7, size, turn, 0.9),
          on.stamp(['#ff6f61', '#fff1d6', '#ffc23d'][i % 3]!, FLOWER, 0, y, size, turn, i),
          on.stamp(i % 3 === 2 ? '#e8503f' : '#ffd23e', DISC, 0, y, size * 0.28, turn),
        ].map((part, layer) => (layer ? lift(part, layer * 0.006) : part))),
        ...buttons(on, plain('#fff1d6', 0.4), [0.8, 0.62, 0.44, 0.26], 0.026),
      ],
      sleeve: on.sleeve(teal, 0.5, plain('#0c7f86')),
    };
  },
  tuxedo(on) {
    const black = plain('#262433', 0.55);
    const suit = repaint(on.tube(black), ({ x, y, z }) => ['#fffaf0', z > 0 ? (0.03 + 0.24 * MathUtils.smoothstep(y, 0.2, 0.95) - Math.abs(x)) / 0.03 : -5]);
    const { z } = on.cloth.touch(0, 0.86);
    const red = plain('#d8283c', 0.5);
    // Two loops and a knot, in front of the chin's shadow.
    const loop = limb(red, [[0.02, 0.85, z + 0.02], [0.1, 0.86, z + 0.035], [0.17, 0.865, z + 0.01]], [0.028, 0.055, 0.07], 0.55);
    return {
      trunk: [suit, ...both(loop), ball(red, [0, 0.85, z + 0.035], [0.036, 0.042, 0.03]), ...buttons(on, plain('#262433', 0.3), [0.7, 0.54, 0.38], 0.026)],
      sleeve: on.sleeve(black, 0.68, plain('#fffaf0')),
    };
  },
  sweater(on) {
    const [red, cream] = [plain('#c8323c', 0.95), plain('#fff3dc', 0.95)];
    const zigzag = Array.from({ length: 29 }, (_, i): Spot => [0, 0.6 + (i % 2 ? 0.05 : -0.05), (i / 28) * Math.PI * 2]);
    return {
      trunk: [
        on.tube(red, 0.25),
        on.tube(cream, HEM, 0.25),
        on.cloth.line(cream, [0.022, 0.022], ...zigzag),
        ...[0.76, 0.42].flatMap((y) => Array.from({ length: 12 }, (_, i) => on.stamp('#fff3dc', DISC, 0, y, 0.03, ((i + 0.5) / 12) * Math.PI * 2))),
      ],
      sleeve: on.sleeve(red, 0.7, cream),
    };
  },
  heart: (on) => ({
    trunk: [on.tube(plain('#ffb3c7')), on.stamp('#e3264a', HEART, 0, 0.55, 0.2), on.stamp('#e3264a', HEART, 0, 0.58, 0.2, BACK)],
    sleeve: on.sleeve(plain('#ffb3c7'), 0.5, plain('#e3264a')),
  }),
  star: (on) => ({
    trunk: [on.tube(plain('#d92f3a'), 0.24), on.tube(plain('#ffd23e'), HEM, 0.24), on.stamp('#ffd23e', STAR, 0, 0.58, 0.23), on.stamp('#ffd23e', STAR, 0, 0.6, 0.24, BACK)],
    sleeve: on.sleeve(plain('#2f6fe0'), 0.5, plain('#ffd23e')),
  }),
  fireworks(on) {
    const night = plain('#1d2350');
    const bursts: [color: string, turn: number, y: number, size: number][] = [
      ['#ffb52e', 0, 0.55, 0.23], ['#ff5f7e', 0.85, 0.72, 0.13], ['#5fd3ff', -0.9, 0.4, 0.14],
      ['#ffb52e', BACK + 0.35, 0.68, 0.18], ['#6fe08a', BACK - 0.45, 0.48, 0.2], ['#ff5f7e', 1.9, 0.4, 0.13], ['#c58bff', -1.8, 0.7, 0.13],
    ];
    return {
      trunk: [
        on.tube(night),
        ...bursts.flatMap(([color, turn, y, size]) => {
          const rays = Array.from({ length: 10 }, (_, i) => {
            const angle = (i / 10) * Math.PI * 2;
            const at = (out: number): Spot => [Math.sin(angle) * size * out, y + Math.cos(angle) * size * out, turn];
            return [on.cloth.line({ color, glow: 0.35 }, [0.007, 0.015], at(0.3), at(0.95))];
          });
          return [...rays.flat(), on.stamp('#fff3c4', DISC, 0, y, size * 0.14, turn)];
        }),
      ],
      sleeve: on.sleeve(night, 0.5, plain('#ffb52e')),
    };
  },
  rainbow(on) {
    const colors = ['#e8403a', '#ff9427', '#ffd93b', '#46b955', '#3183e6', '#9150d0'];
    return { trunk: stripes(on, colors), sleeve: on.sleeve(plain('#e8403a'), 0.5, plain('#ffd93b')) };
  },
  raincoat(on) {
    const yellow = plain('#ffc61a', 0.35);
    const [seam, dark] = [plain('#d99a00', 0.5), plain('#4a3a2a', 0.35)];
    return {
      trunk: [
        on.tube(yellow),
        on.cloth.line(seam, [0.012, 0.012], [0.06, 0.93], [0.06, 0.7], [0.06, 0.45], [0.06, 0.17]),
        ...buttons(on, dark, [0.74, 0.54, 0.34], 0.04),
        // Pockets.
        ...[-0.75, 0.75].map((turn) => on.cloth.line(seam, [0.016, 0.02, 0.016], [-0.09, 0.4, turn], [0, 0.4, turn], [0.09, 0.4, turn])),
      ],
      sleeve: on.sleeve(yellow, 0.7, seam),
    };
  },
};

/** Moves a part out of the cloth, so that it lies over another. */
const lift = (part: BufferGeometry, by: number): BufferGeometry => reshape(part, (point, normal) => void point.addScaledVector(normal, by));

/** Draws the trunk in where a shirt covers it, so that it doesn't come through the cloth when the animal bends. */
export const tuck = (trunk: BufferGeometry): BufferGeometry =>
  reshape(trunk.clone(), (point, normal) => {
    const under = MathUtils.smoothstep(point.y, HEM + 0.03, HEM + 0.12) * (1 - MathUtils.smoothstep(point.y, COLLAR - 0.12, COLLAR - 0.03));
    point.addScaledVector(normal, -0.07 * under);
  });

/** `arm` is the bare arm at +x. */
export function makeShirt(shirt: Shirt, body: Clay, arm: BufferGeometry): Sewn {
  return SHIRTS[shirt](tailor(body, arm));
}
