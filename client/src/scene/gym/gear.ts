import { BoxGeometry, type BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, LatheGeometry, Matrix4, Mesh, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { dumbbell, FLAT, type Stuff } from '../dumbbell';
import { UNREFLECTED } from '../shared';
import { finish, type Finish, makeGearMaterial, ROOM } from './light';

export const STEEL: Finish = { color: '#15161a', rough: 0.38 };
export const CHROME: Finish = { color: '#d5d8de', rough: 0.16, metal: 1 };
const PAD: Finish = { color: '#26262b', rough: 0.42 };
/** The gym's own color. */
const CORAL: Finish = { color: '#f0532d', rough: 0.4 };
/** Bumper plates, by weight as in a competition. */
export const PLATES = ['#c9252b', '#1f56b8', '#eeb31c', '#23914a'] as const;

/** The dumbbells on the rack, from left to right. */
const SHADES = ['#e04440', '#ec7034', '#f0b52e', '#52b45a', '#2cb0aa', '#3f80dc', '#8a62d6'] as const;

const UP = new Vector3(0, 1, 0);

/** Where the rack of dumbbells stands before the window, and how high it is. */
export const RACK = { z: ROOM.back + 1.15, high: 1.9 };

/** What stands on the floor, seen from above, for the shade round it. */
export const FOOTPRINTS = [
  { x: 0, z: RACK.z, wide: 9.2, deep: 1 },
  { x: -9.6, z: -10.6, wide: 2.9, deep: 2.6 },
  { x: 9.6, z: -10.6, wide: 2.9, deep: 2.6 },
  { x: -12.6, z: -4.6, wide: 1.5, deep: 4 },
  { x: 12.2, z: -5.4, wide: 1.5, deep: 1.5 },
  { x: 13.4, z: -0.6, wide: 2, deep: 2 },
  { x: -13.4, z: 0.8, wide: 1.8, deep: 1.8 },
] as const;

const at = (part: BufferGeometry, x: number, y: number, z: number, turn = 0): BufferGeometry => part.rotateY(turn).translate(x, y, z);
export const block = (look: Finish, [w, h, d]: [number, number, number], round = 0.04): BufferGeometry => finish(new RoundedBoxGeometry(w, h, d, 2, Math.min(round, Math.min(w, h, d) / 2.01)), look);
/** The same with sharp edges, for what is too small to show round ones. */
const chip = (look: Finish, [w, h, d]: [number, number, number], x: number, y: number, z: number): BufferGeometry => finish(new BoxGeometry(w, h, d).translate(x, y, z), look);
export function rod(look: Finish, from: Vector3, to: Vector3, radius: number, sides = 12): BufferGeometry {
  const line = to.clone().sub(from);
  const place = new Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), new Quaternion().setFromUnitVectors(UP, line.clone().normalize()), new Vector3(1, 1, 1));
  return finish(new CylinderGeometry(radius, radius, line.length(), sides).applyMatrix4(place), look);
}
const v = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

/** A round plate that lies flat, with its middle at the origin: a thick rim, a sunken face and a steel hub. */
export function plate(color: string, radius = 0.5, thick = 0.17, sides = 40): BufferGeometry[] {
  const half = thick / 2;
  const side = [
    [0.17, half * 0.55], [0.42, half * 0.5], [0.72, half * 0.5], [0.77, half * 0.86], [0.8, half], [0.95, half], [1, half * 0.72],
  ].map(([x, y]) => [x! * radius, y!] as const);
  const line = [...side, ...side.map(([x, y]) => [x, -y] as const).reverse()].map(([x, y]) => new Vector2(x, y)).reverse();
  const hub = [[0.05, half * 0.9], [0.15, half * 0.9], [0.18, half * 0.5]].map(([x, y]) => [x! * radius, y!] as const);
  const ring = [...hub, ...hub.map(([x, y]) => [x, -y] as const).reverse()].map(([x, y]) => new Vector2(x, y)).reverse();
  const stripe = (y: number) => finish(new TorusGeometry(radius * 0.6, radius * 0.022, 4, sides).rotateX(Math.PI / 2).translate(0, y, 0), { color: '#f2eee6', rough: 0.6 });
  return [finish(new LatheGeometry(line, sides), { color, rough: 0.58 }), finish(new LatheGeometry(ring, 20), CHROME), stripe(half * 0.5), stripe(-half * 0.5)];
}

/** Three shelves of dumbbells, smaller towards the top. */
function rack(): BufferGeometry[] {
  const parts: BufferGeometry[] = [];
  const half = 4.4;
  for (const x of [-half, 0, half]) {
    parts.push(rod(STEEL, v(x, 0, 0.35), v(x, 1.8, -0.38), 0.06, 6), at(block(STEEL, [0.14, 0.1, 1]), x, 0.05, 0));
  }
  [[0.36, 0.3, 0.25], [1, 0.02, 0.22], [1.6, -0.24, 0.18]].forEach(([y, z, size]) => {
    parts.push(...[-0.2, 0.2].map((off) => at(block(STEEL, [half * 2 + 0.1, 0.06, 0.09]).rotateX(0.35), 0, y! - off * 0.36, z! + off)));
    // From the rails to the middle of what lies on them.
    const rest = size! * FLAT + 0.03;
    const count = Math.floor((half * 2 - 0.2) / (size! * 2.25));
    for (let i = 0; i < count; i++) {
      const x = ((i + 0.5) / count - 0.5) * (half * 2 - 0.2);
      if (Math.abs(x) < 0.16) continue;
      const looks: Record<Stuff, Finish> = { rubber: { color: '#41434b', rough: 0.36 }, steel: { ...CHROME, rough: 0.35 }, color: { color: SHADES[Math.floor((i / count) * SHADES.length)]!, rough: 0.5 } };
      for (const { part, stuff } of dumbbell(size!, 0.12, 22)) parts.push(at(finish(part, looks[stuff]).rotateY(Math.PI / 2).rotateX(0.35), x, y! + rest * 0.94, z! + rest * 0.34));
    }
  });
  return parts;
}

/** A cage of steel posts with a loaded bar in it, and a bench below. */
function cage(): BufferGeometry[] {
  const [half, deep, tall] = [0.95, 0.85, 3.7];
  const parts: BufferGeometry[] = [];
  for (const x of [-half, half]) {
    for (const z of [-deep, deep]) {
      parts.push(at(block(CORAL, [0.16, tall, 0.16], 0.02), x, tall / 2, z));
      // The holes for the hooks.
      for (let y = 0.5; y < tall - 0.2; y += 0.22) parts.push(finish(new CylinderGeometry(0.03, 0.03, 0.166, 8).rotateX(Math.PI / 2).translate(x, y, z), { color: '#0a0a0c', rough: 0.9 }));
    }
    parts.push(at(block(STEEL, [0.14, 0.14, deep * 2]), x, 0.07, 0), at(block(CORAL, [0.14, 0.14, deep * 2]), x, tall - 0.1, 0));
    // A hook with a lip that keeps the bar in, and a long one lower down to catch it.
    parts.push(at(block(STEEL, [0.12, 0.2, 0.36]), x, 1.94, deep + 0.18), at(block(STEEL, [0.12, 0.28, 0.07]), x, 2.02, deep + 0.35));
    parts.push(at(block(STEEL, [0.1, 0.13, deep * 2]), x, 1.18, 0));
  }
  for (const z of [-deep, deep]) parts.push(rod(STEEL, v(-half, tall - 0.1, z), v(half, tall - 0.1, z), 0.055));
  parts.push(rod(CHROME, v(-1.95, 2.08, deep + 0.18), v(1.95, 2.08, deep + 0.18), 0.045));
  for (const side of [-1, 1]) {
    const sleeve = (from: number, to: number, radius: number, look = CHROME) => parts.push(rod(look, v(side * from, 2.08, deep + 0.18), v(side * to, 2.08, deep + 0.18), radius, 16));
    sleeve(1.19, 1.95, 0.068);
    sleeve(1.13, 1.19, 0.115);
    sleeve(1.69, 1.76, 0.12, STEEL);
    [PLATES[0], PLATES[1], PLATES[2]].forEach((color, i) => {
      for (const part of plate(color, 0.62 - (i === 2 ? 0.12 : 0), 0.15)) parts.push(part.rotateZ(Math.PI / 2).translate(side * (1.27 + i * 0.16), 2.08, deep + 0.18));
    });
  }
  parts.push(...bench().map((part) => part.translate(0, 0, 0.1)));
  return parts;
}

function bench(): BufferGeometry[] {
  return [
    at(block(PAD, [0.58, 0.17, 1.9], 0.07), 0, 0.72, 0),
    ...[-0.75, 0.75].flatMap((z) => [at(block(STEEL, [0.12, 0.64, 0.12]), 0, 0.33, z), at(block(STEEL, [0.8, 0.09, 0.14]), 0, 0.045, z)]),
    at(block(STEEL, [0.12, 0.1, 1.5]), 0, 0.4, 0),
  ];
}

function kettlebell(size: number, color: string): BufferGeometry[] {
  const handle = new TorusGeometry(size * 0.62, size * 0.15, 10, 20, Math.PI * 1.3).rotateZ(-Math.PI * 0.15);
  // Wide, and nearly straight along the top, where hands go.
  const bend = handle.getAttribute('position');
  for (let i = 0; i < bend.count; i++) bend.setY(i, bend.getY(i) > 0 ? bend.getY(i) * 0.82 : bend.getY(i) * 1.3);
  handle.scale(1.12, 1, 1).translate(0, size * 1.92, 0).computeVertexNormals();
  const body = new SphereGeometry(size, 24, 16).scale(1, 0.94, 1).translate(0, size * 0.86, 0);
  // It stands on a flat foot.
  const round = body.getAttribute('position');
  for (let i = 0; i < round.count; i++) round.setY(i, Math.max(0, round.getY(i)));
  return [
    finish(body, { color: '#3a3c44', rough: 0.7 }),
    finish(handle, { color: '#4a4c55', rough: 0.5 }),
    // Its weight by color: bands round the horns, and a badge in front.
    ...[-1, 1].map((side) => finish(new CylinderGeometry(size * 0.185, size * 0.2, size * 0.17, 14).translate(side * size * 0.69, size * 1.8, 0), { color, rough: 0.5 })),
    finish(new SphereGeometry(size * 1.03, 24, 6, 0, Math.PI * 2, 0, 0.38).rotateX(Math.PI / 2).scale(1, 0.94, 1).translate(0, size * 0.86, 0), { color, rough: 0.5 }),
  ];
}

/** Two low shelves with kettlebells, along the left wall. */
function bells(): BufferGeometry[] {
  const parts: BufferGeometry[] = [];
  [[0.3, 0.3, 0.29], [1.05, -0.25, 0.24]].forEach(([y, z, size], row) => {
    parts.push(at(block({ color: '#6b4327', rough: 0.6 }, [3.9, 0.1, 0.8]), 0, y!, z!));
    for (const x of [-1.8, 1.8]) parts.push(at(block(STEEL, [0.1, y!, 0.7]), x, y! / 2, z!));
    const count = row ? 6 : 5;
    for (let i = 0; i < count; i++) for (const part of kettlebell(size!, PLATES[(i + row) % 4]!)) parts.push(at(part, ((i + 0.5) / count - 0.5) * 3.7, y! + 0.05, z!, Math.sin(i * 2.6 + row) * 0.2));
  });
  return parts;
}

/** Plates on a stand with pegs. */
function tree(): BufferGeometry[] {
  const parts: BufferGeometry[] = [at(block(STEEL, [0.9, 0.1, 1.4]), 0, 0.05, 0), at(block(STEEL, [0.14, 2.8, 0.14]), 0, 1.4, 0)];
  const pegs: [number, number, number][] = [[2.5, 0.3, 2], [1.72, 0.45, 1], [0.68, 0.55, 0]];
  for (const side of [-1, 1]) {
    pegs.forEach(([y, radius, color]) => {
      parts.push(rod(CHROME, v(0, y, 0), v(side * 0.75, y + 0.05, 0), 0.045));
      for (const i of [0, 1, 2]) for (const part of plate(PLATES[(color + (i > 1 ? 1 : 0)) % 4]!, radius, 0.13, 30)) parts.push(part.rotateZ(Math.PI / 2).translate(side * (0.18 + i * 0.145), y + 0.02, 0));
    });
  }
  return parts;
}

/** Wooden boxes for jumping on, with a big ball on the floor beside them. */
function boxes(): BufferGeometry[] {
  const wood: Finish = { color: '#b98d58', rough: 0.75 };
  const ply: Finish = { color: '#e2bd8a', rough: 0.8 };
  const ink: Finish = { color: '#4a2f1c', rough: 0.9 };
  /** The pale ends of the plywood: along the top, and as fingers that lock into each other at the corners. */
  const joints = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const fingers = 6;
    const parts = [-1, 1].flatMap((side) => [chip(ply, [w - 0.02, 0.045, 0.012], x, y + h / 2 - 0.05, z + (side * d) / 2), chip(ply, [0.012, 0.045, d - 0.02], x + (side * w) / 2, y + h / 2 - 0.05, z)]);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < fingers; i++) {
      const at = y - h / 2 + ((i + 0.5) / fingers) * (h - 0.08);
      const tall = (h - 0.08) / fingers - 0.012;
      parts.push(i % 2 ? chip(ply, [0.07, tall, 0.012], x + sx * (w / 2 - 0.05), at, z + (sz * d) / 2) : chip(ply, [0.012, tall, 0.07], x + (sx * w) / 2, at, z + sz * (d / 2 - 0.05)));
    }
    return parts;
  };
  /** How high it is, painted on the front through a stencil: strokes from corner to corner of a digit. */
  const strokes: Record<string, [number, number, number, number][]> = {
    2: [[0, 2, 1, 2], [1, 2, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0]],
    4: [[0, 2, 0, 1], [0, 1, 1, 1], [1, 2, 1, 0]],
    0: [[0, 2, 1, 2], [1, 2, 1, 0], [0, 2, 0, 0], [0, 0, 1, 0]],
  };
  const stencil = (text: string, x: number, y: number, z: number, size = 0.13) => [...text].flatMap((digit, i) => strokes[digit]!.map(([ax, ay, bx, by]) => chip(ink, [Math.abs(bx - ax) * size * 0.66 + 0.04, Math.abs(by - ay) * size * 0.8 + 0.04, 0.006], x + (i - 0.75 + (ax + bx) / 2 / 1.6) * size * 1.6, y + ((ay + by) / 2 - 1) * size, z)));
  const slot = (x: number, y: number, z: number, turn = 0) => at(finish(new CapsuleGeometry(0.06, 0.24, 4, 10).rotateZ(Math.PI / 2).scale(1, 1, 0.1), { color: '#1c1009', rough: 1 }), x, y, z, turn);
  return [
    at(block(wood, [1.6, 0.95, 1.3], 0.03), 0, 0.475, 0), at(block(wood, [1.25, 0.7, 1], 0.03), 0.05, 1.3, -0.05),
    ...joints(1.6, 0.95, 1.3, 0, 0.475, 0), ...joints(1.25, 0.7, 1, 0.05, 1.3, -0.05),
    ...stencil('24', 0, 0.3, 0.652), ...stencil('20', 0.05, 1.17, 0.452, 0.1),
    slot(0, 0.62, 0.652), slot(0.05, 1.42, 0.452), slot(-0.802, 0.62, 0, Math.PI / 2), slot(-0.576, 1.42, -0.05, Math.PI / 2),
  ];
}

function ball(color: string, size: number): BufferGeometry[] {
  // It sinks in a little where it lies.
  const skin = new SphereGeometry(size, 36, 26);
  const round = skin.getAttribute('position');
  for (let i = 0; i < round.count; i++) round.setY(i, Math.max(-0.95 * size, round.getY(i)));
  const lines = `#${new Color(color).lerp(new Color('#ffffff'), 0.1).getHexString()}`;
  return [
    finish(skin.translate(0, size * 0.95, 0), { color, rough: 0.7 }),
    ...[-0.5, -0.25, 0, 0.25, 0.5].map((y) => finish(new TorusGeometry(Math.sqrt(1 - y * y) * size - 0.012, 0.024, 6, 36).rotateX(Math.PI / 2).translate(0, size * (0.95 + y), 0), { color: lines, rough: 0.7 })),
  ];
}

/** Bars to climb and stretch on, flat against a wall, with its middle at the origin. */
function wallBars(): BufferGeometry[] {
  const wood: Finish = { color: '#7d5535', rough: 0.6 };
  return [
    ...[-1.7, 0, 1.7].map((x) => at(block(wood, [0.12, 5.5, 0.34], 0.03), x, 2.75, 0)),
    ...Array.from({ length: 13 }, (_, i) => rod(wood, v(-1.7, 0.75 + i * 0.36, 0.08), v(1.7, 0.75 + i * 0.36, 0.08), 0.05, 8)),
  ];
}

/** Everything that stands around in the gym. */
export function makeGear(): Mesh {
  const put = (parts: BufferGeometry[], x: number, z: number, turn = 0, y = 0) => parts.map((part) => at(part, x, y, z, turn));
  const parts = [
    ...put(rack(), 0, RACK.z),
    ...put(cage(), -9.6, -10.9, 0.22),
    ...put(cage(), 9.6, -10.9, -0.22),
    ...put(bells(), -12.6, -4.6, Math.PI / 2 - 0.12),
    ...put(tree(), 12.2, -5.4, 0.9),
    ...put(boxes(), 13.4, -0.8, -0.35),
    ...put(wallBars(), 0.2 - ROOM.side, -9, Math.PI / 2),
    ...put(wallBars(), ROOM.side - 0.2, -9, -Math.PI / 2),
    ...put(ball('#2f9fb5', 0.95), -13.2, 0.8),
  ];
  const mesh = new Mesh(mergeGeometries(parts), makeGearMaterial());
  mesh.layers.set(UNREFLECTED);
  return mesh;
}
