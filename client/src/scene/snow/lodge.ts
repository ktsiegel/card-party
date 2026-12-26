// What people have put up on the terrace: the lodge, lights on strings, skis and the fire.

import {
  AdditiveBlending, BoxGeometry, BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, IcosahedronGeometry, Mesh,
  MeshBasicNodeMaterial, MeshStandardNodeMaterial, Shape, SphereGeometry, Sprite, SpriteNodeMaterial, TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three/webgpu';
import { attribute, exp, float, mix, modelPosition, normalize, normalWorldGeometry, positionLocal, positionWorld, smoothstep, uv, varying, vec2, vec3 } from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { RADIUS as TABLE_RADIUS } from '../night-water/table';
import type { Arrangement, Lying } from '../setting';
import { type Float, noise, seededRandom, time } from '../shared';
import { DUSK, FIRE, LODGE, snowAt, warmth } from './terrace';

const SNOW = '#c9d0e2';

/** `glow` is how brightly it shines by itself, and `boards` how much it shows planks laid along it. */
export function paint(shape: BufferGeometry, color: string, glow = 0, boards = 0): BufferGeometry {
  const part = shape.index ? shape.toNonIndexed() : shape;
  const { count } = part.getAttribute('position');
  const { r, g, b } = new Color(color);
  part.setAttribute('aColor', new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  part.setAttribute('aKind', new Float32BufferAttribute(Array.from({ length: count }, () => [glow, boards]).flat(), 2));
  return part;
}

export function propMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  const normal = normalize(varying(normalWorldGeometry));
  const kind = attribute('aKind', 'vec2');
  const base = attribute('aColor', 'vec3');
  const plank = positionLocal.y.mul(3.4);
  const seam = smoothstep(0, 0.12, plank.fract()).mul(smoothstep(1, 0.88, plank.fract()));
  const grain = noise(vec2(positionLocal.x.add(positionLocal.z).mul(0.12), positionLocal.y.mul(1.3))).r;
  const wooden = base.mul(seam.mul(0.65).add(0.35)).mul(grain.mul(1.2).add(0.4)).mul(plank.floor().mul(7.31).sin().mul(0.16).add(1));
  const color = mix(base, wooden, kind.y);
  const light = DUSK.mul(1.35).mul(normal.y.mul(0.45).add(0.6)).add(warmth(positionWorld, normal, false));
  material.colorNode = color.mul(light).add(base.mul(kind.x));
  return material;
}

/** All parts in one, as the material needs no texture coordinates. */
export const merged = (parts: BufferGeometry[]): BufferGeometry => mergeGeometries(parts.map((part) => (part.deleteAttribute('uv'), part)))!;

/** A slab of snow lying on a slope, with a rounded, uneven lip. */
function slab(wide: number, deep: number, thick: number, seed: number): BufferGeometry {
  const random = seededRandom(seed);
  const outline: Vector2[] = [];
  for (const [fromX, fromY, toX, toY] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) {
    for (let i = 0; i < 12; i++) {
      const waver = 1 + (random() - 0.5) * 0.035;
      outline.push(new Vector2(((fromX + ((toX - fromX) * i) / 12) * wide * waver) / 2, ((fromY + ((toY - fromY) * i) / 12) * deep * waver) / 2));
    }
  }
  const shape = new ExtrudeGeometry(new Shape(outline), { depth: thick * 0.4, bevelThickness: thick * 0.3, bevelSize: thick * 0.45, bevelSegments: 4 });
  return toCreasedNormals(shape.rotateX(-Math.PI / 2), 1.2);
}

function makeLodge(): Mesh {
  const parts: BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new BoxGeometry(w, h, d).translate(x, y, z);
  const [wide, deep, wall, slope] = [LODGE.wide, 6, 2.7, 0.62];
  const rise = (wide / 2) * Math.tan(slope);
  const front = new Shape([new Vector2(-wide / 2, 0), new Vector2(wide / 2, 0), new Vector2(wide / 2, wall), new Vector2(0, wall + rise), new Vector2(-wide / 2, wall)]);
  parts.push(paint(new ExtrudeGeometry(front, { depth: deep, bevelEnabled: false }).translate(0, 0, -deep), '#5a3018', 0, 1));
  // Its foot is of stones, in three rows.
  const pick = seededRandom(12);
  parts.push(paint(box(wide + 0.1, 0.74, 0.16, 0, 0.3, 0.02), '#2f2d36'));
  for (let row = 0; row < 3; row++) {
    for (let x = -wide / 2 - (row % 2) * 0.12; x < wide / 2 + 0.05; ) {
      const long = 0.34 + pick() * 0.34;
      if (Math.abs(x + long / 2) - long / 2 > 0.62) {
        const stone = new IcosahedronGeometry(0.5, 2).scale(long * 1.08, 0.27, 0.16).translate(x + long / 2, 0.1 + row * 0.235, 0.09);
        parts.push(paint(stone, ['#77727c', '#625e69', '#8a8288', '#6b6a78'][Math.floor(pick() * 4)]!));
      }
      x += long;
    }
  }
  const long = wide / 2 / Math.cos(slope) + 0.9;
  for (const side of [-1, 1]) {
    const lay = (shape: BufferGeometry, up: number): BufferGeometry =>
      shape.translate(side * (long / 2), up, 0).rotateZ(-side * slope).translate(0, wall + rise, -deep / 2 + 0.35);
    parts.push(paint(lay(new BoxGeometry(long, 0.16, deep + 1.9), 0.08), '#2c1a10', 0, 0));
    parts.push(paint(lay(slab(long + 0.02, deep + 1.8, 0.5, 4 + side), 0.3), SNOW));
  }
  parts.push(paint(box(0.13, 0.7, 0.1, 0, wall + rise - 0.2, 1.44), '#6e3a1e'));
  // Windows, with the evening's warmth behind them.
  const pane = (x: number, y: number, w: number, h: number): void => {
    parts.push(paint(box(w + 0.22, h + 0.22, 0.08, x, y, 0.05), '#2a160b'));
    parts.push(paint(box(w, h, 0.06, x, y, 0.09), '#ff9a3c', 1.15));
    // Curtains drawn aside, and it is brighter by the lamp inside.
    for (const side of [-1, 1]) {
      const cloth = new Shape([new Vector2(side * (w / 2), -h / 2), new Vector2(side * (w / 2), h / 2), new Vector2(side * w * 0.04, h / 2), new Vector2(side * w * 0.26, h * 0.12), new Vector2(side * w * 0.36, -h / 2)]);
      parts.push(paint(new ExtrudeGeometry(cloth, { depth: 0.012, bevelEnabled: false }).translate(x, y, 0.122), '#e0642c', 0.72));
    }
    parts.push(paint(box(w, h * 0.09, 0.02, x, y + h * 0.46, 0.13), '#c2461f', 0.6));
    parts.push(paint(box(0.06, h, 0.08, x, y, 0.1), '#2a160b'), paint(box(w, 0.06, 0.08, x, y, 0.1), '#2a160b'));
    parts.push(paint(slab(w + 0.3, 0.22, 0.14, x * 10 + 50).translate(x, y - h / 2 - 0.06, 0.18), SNOW));
    for (const side of [-1, 1]) {
      const at = x + side * (w / 2 + 0.32);
      parts.push(paint(box(0.36, h + 0.1, 0.05, at, y, 0.07), '#8a2f25'));
      // Slats in a frame.
      for (const edge of [-0.155, 0.155]) parts.push(paint(box(0.05, h + 0.1, 0.05, at + edge, y, 0.1), '#a63c2e'));
      const slats = Math.round((h + 0.1) / 0.15);
      for (let i = 0; i <= slats; i++) parts.push(paint(box(0.28, 0.05, 0.05, at, y - (h + 0.05) / 2 + (i / slats) * (h + 0.05), 0.095), '#a63c2e'));
    }
  };
  pane(-2.1, 1.55, 1.15, 1);
  pane(2.1, 1.55, 1.15, 1);
  pane(0, 3.85, 1.2, 0.95);
  // The door, with a frame, a step, a wreath and a lantern on each side.
  parts.push(paint(box(1.1, 2.05, 0.1, 0, 1.02, 0.06), '#a5532a', 0, 1), paint(box(0.1, 0.1, 0.1, 0.4, 0.98, 0.14), '#e8b04a', 0.25));
  for (const side of [-1, 1]) parts.push(paint(box(0.15, 2.2, 0.16, side * 0.62, 1.08, 0.08), '#d9a066'));
  parts.push(paint(box(1.6, 0.17, 0.2, 0, 2.16, 0.09), '#d9a066'), paint(slab(1.55, 0.2, 0.12, 33).translate(0, 2.27, 0.12), SNOW));
  parts.push(paint(box(1.7, 0.16, 0.7, 0, 0.06, 0.45), '#77727c'));
  parts.push(paint(new TorusGeometry(0.2, 0.065, 8, 20).translate(0, 1.5, 0.16), '#2f7a48', 0.08));
  for (let i = 0; i < 6; i++) parts.push(paint(new SphereGeometry(0.032, 8, 6).translate(Math.cos(i * 1.047) * 0.2, 1.5 + Math.sin(i * 1.047) * 0.2, 0.225), '#e0392b', 0.2));
  for (const side of [-1, 1]) {
    parts.push(paint(box(0.17, 0.27, 0.17, side * 0.92, 1.72, 0.18), '#ffb050', 1.7), paint(new ConeGeometry(0.17, 0.13, 4).rotateY(Math.PI / 4).translate(side * 0.92, 1.92, 0.18), '#1d1614'), paint(box(0.2, 0.04, 0.2, side * 0.92, 1.57, 0.18), '#1d1614'));
  }
  // A balcony under the gable.
  parts.push(paint(box(5, 0.14, 1, 0, 2.78, 0.5), '#3a2010'), paint(box(5, 0.1, 0.1, 0, 3.4, 0.98), '#3a2010'), paint(slab(5, 0.16, 0.12, 71).translate(0, 3.44, 0.98), SNOW));
  for (let i = 0; i <= 16; i++) parts.push(paint(box(0.14, 0.56, 0.05, -2.45 + (i / 16) * 4.9, 3.1, 0.98), '#4a2814'));
  parts.push(paint(new CapsuleGeometry(0.3, deep + 1.3, 6, 14).rotateX(Math.PI / 2).scale(1, 0.8, 1).translate(0, wall + rise + 0.34, -deep / 2 + 0.35), SNOW));
  for (let row = 0; row < 6; row++) {
    for (let i = 0; i < 12; i++) {
      // Three on each of its sides, every other row moved along.
      const [side, along] = [Math.floor(i / 3), ((i % 3) - 1 + (row % 2 ? 0.25 : -0.2)) * 0.29];
      const stone = new IcosahedronGeometry(0.5, 1).scale(0.31, 0.25, 0.14).translate(along, wall + rise - 0.9 + row * 0.235, 0.45).rotateY((side * Math.PI) / 2).translate(2.1, 0, -3.6);
      parts.push(paint(stone, ['#77727c', '#625e69', '#8a8288', '#6b6a78'][Math.floor(pick() * 4)]!));
    }
  }
  parts.push(paint(box(0.86, 1.5, 0.86, 2.1, wall + rise - 0.35, -3.6), '#2f2d36'), paint(slab(1, 1, 0.3, 90).translate(2.1, wall + rise + 0.42, -3.6), SNOW));
  const random = seededRandom(3);
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1;
    const out = random() * (long - 0.2);
    const tall = 0.12 + random() ** 2 * 0.42;
    parts.push(paint(new ConeGeometry(0.035, tall, 5).rotateX(Math.PI).translate(side * out * Math.cos(slope), wall + rise - out * Math.sin(slope) - tall / 2, 1.24), '#8fb0e0', 0.12));
  }
  const lodge = new Mesh(merged(parts), propMaterial());
  lodge.position.set(LODGE.x, -0.05, LODGE.z);
  lodge.rotation.y = LODGE.turn;
  return lodge;
}

const POSTS = [new Vector3(-9.6, 0, -8.6), new Vector3(-2.9, 0, -10.4), new Vector3(4.2, 0, -10.2), new Vector3(12, 0, -8.8)] as const;

/** Bulbs on wires from the lodge, from post to post. */
function makeStrings(): Mesh {
  const parts: BufferGeometry[] = [];
  const tops = POSTS.map((post, i) => {
    const y = snowAt(post.x, post.z);
    const tall = 4.1 + (i % 2) * 0.25;
    parts.push(paint(new CylinderGeometry(0.07, 0.1, tall, 8).translate(post.x, y + tall / 2, post.z), '#3b2212'));
    parts.push(paint(new SphereGeometry(0.15, 10, 6).scale(1, 0.6, 1).translate(post.x, y + tall + 0.03, post.z), SNOW));
    parts.push(paint(new SphereGeometry(0.42, 12, 6).scale(1, 0.45, 1).translate(post.x, y, post.z), SNOW));
    return new Vector3(post.x, y + tall - 0.12, post.z);
  });
  // From a beam at the peak of the lodge's gable.
  const gable = new Vector3(0, 4.98, 1.52).applyAxisAngle(new Vector3(0, 1, 0), LODGE.turn).add(new Vector3(LODGE.x, 0, LODGE.z));
  const ends = [gable, ...tops, new Vector3(18.5, 4.4, -9.5)];
  ends.slice(1).forEach((to, i) => {
    const from = ends[i]!;
    const at = (share: number): Vector3 => from.clone().lerp(to, share).add(new Vector3(0, -4 * share * (1 - share) * (i ? 0.75 : 0.35), 0));
    parts.push(paint(new TubeGeometry(new CatmullRomCurve3(Array.from({ length: 9 }, (_, j) => at(j / 8))), 20, 0.014, 4), '#15100e'));
    const bulbs = Math.round(from.distanceTo(to) / 0.72);
    for (let j = 1; j < bulbs; j++) parts.push(paint(new SphereGeometry(0.075, 8, 6).scale(1, 1.25, 1).translate(...at(j / bulbs).add(new Vector3(0, -0.11, 0)).toArray()), '#ffa14a', 1.7));
  });
  return new Mesh(merged(parts), propMaterial());
}

/** Skis, poles and snowboards stuck in the snow. */
function makeThings(): Mesh {
  const parts: BufferGeometry[] = [];
  const ski = (color: string, x: number, z: number, lean: number, turn: number): void => {
    for (const side of [-0.09, 0.09]) {
      const curve = [[0, 0], [0.9, 0.02], [1.7, 0], [1.88, 0.05], [2, 0.16]] as const;
      const outline = new Shape([...curve.map(([y, bend]) => new Vector2(bend, y)), ...[...curve].reverse().map(([y, bend]) => new Vector2(bend - 0.03, y))]);
      const shape = new ExtrudeGeometry(outline, { depth: 0.13, bevelEnabled: false }).translate(0, 0, -0.065).rotateY(-Math.PI / 2);
      parts.push(paint(shape.rotateZ(lean + side * 0.3).rotateY(turn).translate(x + side * 1.3, snowAt(x, z) - 0.2, z), color));
    }
  };
  ski('#d23b2e', 7, -8.7, 0.06, 0.3);
  ski('#2f8fd0', 7.75, -8.9, -0.05, 0.1);
  ski('#f0b429', 8.5, -8.8, 0.04, -0.2);
  ski('#31a872', -7.6, -8.4, 0.07, 0.2);
  for (const [x, z, lean] of [[7.35, -8.3, 0.12], [8.2, -8.4, -0.1], [-7.05, -8.1, -0.12]] as const) {
    parts.push(paint(new CylinderGeometry(0.018, 0.018, 1.5, 6).translate(0, 0.75, 0).rotateZ(lean).translate(x, snowAt(x, z) - 0.1, z), '#cfd4df'));
    parts.push(paint(new CapsuleGeometry(0.035, 0.12, 3, 6).translate(0, 1.5, 0).rotateZ(lean).translate(x, snowAt(x, z) - 0.1, z), '#1b1c22'));
  }
  /** A snowboard on its end, with a stripe, a badge and bindings on the side that we see. */
  const snowboard = ([base, stripe, badge]: readonly [string, string, string], x: number, z: number, lean: number, turn: number, size = 1): void => {
    const oval = (halfWide: number, from: number, to: number, waist: number): Shape => {
      const points: Vector2[] = [];
      for (let i = 0; i <= 12; i++) points.push(new Vector2(-Math.cos((i / 12) * Math.PI) * halfWide, to + Math.sin((i / 12) * Math.PI) * halfWide));
      points.push(new Vector2(halfWide * waist, (from + to) / 2));
      for (let i = 0; i <= 12; i++) points.push(new Vector2(Math.cos((i / 12) * Math.PI) * halfWide, from - Math.sin((i / 12) * Math.PI) * halfWide));
      points.push(new Vector2(-halfWide * waist, (from + to) / 2));
      return new Shape(points);
    };
    const put = (shape: BufferGeometry, color: string) =>
      parts.push(paint(shape.scale(size, size, size).rotateX(-0.1).rotateZ(lean).rotateY(turn).translate(x, snowAt(x, z) - 0.32 * size, z), color));
    const flat = (shape: Shape, thick: number, at: number) => new ExtrudeGeometry(shape, { depth: thick, bevelThickness: 0.008, bevelSize: 0.012, bevelSegments: 1 }).translate(0, 0, at);
    put(flat(oval(0.23, 0.25, 1.85, 0.86), 0.035, 0), base);
    put(flat(oval(0.1, 0.45, 1.68, 0.9), 0.006, 0.04), stripe);
    put(new CylinderGeometry(0.15, 0.15, 0.02, 20).rotateX(Math.PI / 2).translate(0, 1.72, 0.06), badge);
    for (const y of [0.78, 1.36]) {
      put(new BoxGeometry(0.4, 0.13, 0.09).rotateZ(0.16).translate(0, y, 0.09), '#17181f');
      put(new BoxGeometry(0.36, 0.05, 0.05).rotateZ(0.16).translate(0, y + 0.02, 0.15), '#4a4d5a');
    }
  };
  snowboard(['#e8487a', '#ffd24a', '#37c3c9'], 5.35, -8.5, 0.1, 0.12, 1.05);
  snowboard(['#2c6fe0', '#f3f0e6', '#ff8a2a'], 6.0, -8.75, -0.05, -0.1, 1.05);
  snowboard(['#7a4be0', '#59e0a2', '#ffe25a'], -6.5, -8.7, -0.09, 0.25, 1.05);
  snowboard(['#f2782a', '#20284a', '#f6efe0'], 8.7, -1.9, -0.1, -0.4, 1.1);
  snowboard(['#1fae9c', '#f8d94a', '#e8487a'], 8.3, -0.2, 0.12, -0.45, 1);
  return new Mesh(merged(parts), propMaterial());
}

/** The radius of the table's rim, before it is stretched to fit, and how many steps the snow on it takes around and across. */
const RIM = 3.035;
const [AROUND, ACROSS] = [260, 6];
/** How far the snow keeps from what lies on the table, and how fast it may get wider again beside that, for each step. */
const [CLEAR, WIDENS] = [0.09, 0.022];

export interface Rim {
  mesh: Mesh;
  /** Fits it to a table, of which it gets half the width and depth, and leaves what lies there uncovered. */
  arrange(table: Arrangement['table'], lying?: Arrangement['lying']): void;
}

/** How far in from the rim the snow may come at each step around. */
function roomFor({ x, z }: Arrangement['table'], lying: readonly Lying[]): number[] {
  const free = Array.from({ length: AROUND }, (_, i) => {
    const angle = (i / AROUND) * Math.PI * 2;
    const [c, s] = [(Math.cos(angle) * x) / TABLE_RADIUS, (Math.sin(angle) * z) / TABLE_RADIUS];
    let room = 0;
    const covers = (out: number): boolean => lying.some((each) => Math.abs(c * out - each.x) < each.across + CLEAR && Math.abs(s * out - each.z) < each.deep + CLEAR);
    while (room < 1 && !covers(RIM - room)) room += 0.01;
    return room;
  });
  // Without steps in it: both ways round, and twice, as it has no beginning.
  for (let i = 0; i < AROUND * 2; i++) free[i % AROUND] = Math.min(free[i % AROUND]!, free[(i + AROUND - 1) % AROUND]! + WIDENS);
  for (let i = AROUND * 2; i--; ) free[i % AROUND] = Math.min(free[i % AROUND]!, free[(i + 1) % AROUND]! + WIDENS);
  return free;
}

/** Snow that has settled along the rim of the table, built for the round one that is stretched to fit. */
export function makeRim(top: Mesh): Rim {
  const index: number[] = [];
  for (let i = 0; i < AROUND; i++) {
    for (let j = 0; j < ACROSS; j++) {
      const a = i * (ACROSS + 1) + j;
      index.push(a, a + 1, a + ACROSS + 1, a + 1, a + ACROSS + 2, a + ACROSS + 1);
    }
  }
  const shape = new BufferGeometry();
  const position = new Float32BufferAttribute(new Float32Array((AROUND + 1) * (ACROSS + 1) * 3), 3);
  shape.setAttribute('position', position);
  shape.setIndex(index);
  function settle(room: readonly number[]): void {
    for (let i = 0; i <= AROUND; i++) {
      const angle = (i / AROUND) * Math.PI * 2;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      // It comes and goes, and is cleared where you sit.
      const drift = Math.sin(angle * 3 + 0.8) * 0.5 + Math.sin(angle * 7 + 2) * 0.35 + Math.sin(angle * 13) * 0.2 + 0.3 - Math.max(0, s - 0.55) * 1.6;
      const deep = Math.min(1, Math.max(0, drift * 1.5));
      const full = (0.02 + deep * (0.17 + 0.05 * Math.sin(angle * 23) + 0.03 * Math.sin(angle * 41))) * 1.6;
      const wide = Math.min(full, room[i % AROUND]!);
      const much = deep * (wide / full);
      for (let j = 0; j <= ACROSS; j++) {
        const share = j / ACROSS;
        const out = RIM - wide * (1 - share) + (share === 1 ? 0 : 0.01);
        const up = share === 1 ? -0.09 * much - 0.03 : Math.sin(Math.PI * Math.min(1, share * 0.62)) * 0.085 * much - 0.006;
        position.setXYZ(i * (ACROSS + 1) + j, c * out, up, s * out);
      }
    }
    position.needsUpdate = true;
    shape.computeVertexNormals();
  }
  const material = new MeshStandardNodeMaterial({ roughness: 1, side: DoubleSide });
  const normal = normalize(varying(normalWorldGeometry));
  material.colorNode = vec3(0.5, 0.54, 0.64);
  material.emissiveNode = DUSK.mul(1.1).add(warmth(positionWorld, vec3(normal.x, normal.y.abs(), normal.z), false).mul(0.25));
  const mesh = new Mesh(shape, material);
  mesh.receiveShadow = true;
  mesh.position.copy(top.position);
  let fitted: string | undefined;
  return {
    mesh,
    arrange(table, lying = []) {
      mesh.scale.copy(top.scale);
      const next = JSON.stringify([table, lying]);
      if (next === fitted) return;
      fitted = next;
      settle(roomFor(table, lying));
    },
  };
}

/** Small flames around the big one. */
const LICKS = 9;

/** Logs that burn in a ring of stones. */
function makeFire(): Group {
  const parts: BufferGeometry[] = [];
  const random = seededRandom(15);
  for (let i = 0; i < 13; i++) {
    const angle = (i / 13) * Math.PI * 2;
    const stone = new IcosahedronGeometry(0.26 + random() * 0.09, 1).scale(1, 0.75, 1).rotateY(random() * 6);
    parts.push(paint(stone.translate(Math.cos(angle) * 1.05, 0.1, Math.sin(angle) * 1.05), i % 3 ? '#3a3a45' : '#4b4a55'));
  }
  // They lean on each other, over the embers.
  for (let i = 0; i < 6; i++) {
    const tall = 1.05 + random() * 0.25;
    const log = new CylinderGeometry(0.085, 0.115, tall, 9).translate(0, tall / 2, 0).rotateZ(0.52 + random() * 0.1);
    parts.push(paint(log.translate(0.52, 0.04, 0).rotateY((i / 6) * Math.PI * 2 + 0.3 + random() * 0.3), i % 2 ? '#3a1e10' : '#4b2815', 0.12));
  }
  for (let i = 0; i < 16; i++) {
    const [angle, out] = [i * 2.4, 0.7 * Math.sqrt(i / 16)];
    parts.push(paint(new IcosahedronGeometry(0.07 + random() * 0.05, 0).translate(Math.cos(angle) * out, 0.07, Math.sin(angle) * out), i % 3 ? '#ff5a14' : '#2a1712', i % 3 ? 1.1 : 0));
  }
  const pit = new Mesh(merged(parts), propMaterial());

  // Tongues of fire, each at its own pace.
  const at = uv().sub(vec2(0.5, 0));
  const tongue = (x: number, tall: number, wide: number, pace: number, seed: Float): Float => {
    const up = at.y.div(tall);
    const sway = noise(vec2(seed, at.y.mul(0.35).sub(time.mul(pace)))).r.sub(0.5).mul(0.5).add(noise(vec2(at.x.mul(0.5).add(seed), at.y.mul(0.8).sub(time.mul(pace * 2)))).a.sub(0.5).mul(0.28));
    const off = at.x.sub(up.oneMinus().mul(x)).add(sway.mul(up)).abs();
    const reach = up.add(0.1).clamp(0, 1).pow(0.45).mul(up.oneMinus().max(0).pow(0.85)).mul(wide);
    return off.div(reach.max(0.001)).oneMinus().max(0).mul(up.lessThan(1).select(float(1), float(0)));
  };
  /** Hotter in the middle. Not only light, as that wouldn't show before snow. */
  const burning = (heat: Float): SpriteNodeMaterial => {
    const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    material.colorNode = mix(mix(vec3(0.9, 0.1, 0.015), vec3(1.5, 0.5, 0.06), smoothstep(0.05, 0.4, heat)), vec3(1.9, 1.35, 0.55), smoothstep(0.35, 0.8, heat.sub(at.y.mul(0.25))));
    material.opacityNode = smoothstep(0.02, 0.22, heat).mul(smoothstep(0, 0.06, at.y)).mul(0.95);
    return material;
  };
  const heat = tongue(0, 0.92, 0.3, 0.3, float(0.1)).max(tongue(-0.2, 0.62, 0.2, 0.38, float(0.4))).max(tongue(0.21, 0.7, 0.21, 0.34, float(0.7))).max(tongue(-0.31, 0.36, 0.13, 0.42, float(0.25))).max(tongue(0.33, 0.4, 0.13, 0.4, float(0.9)));
  const flame = new Sprite(burning(heat));
  flame.center.set(0.5, 0);
  flame.position.set(0, 0.1, 0);
  flame.scale.set(2.3, 2.1, 1);

  // That one is flat and stands in the middle, behind the nearer logs. Smaller ones come up between and before them, all
  // the way round, so that some are in front from everywhere.
  const seed = modelPosition.x.mul(1.7).add(modelPosition.z.mul(2.9));
  // Less hot than the big one, so redder, and most of all at the tips.
  const lick = burning(tongue(0.04, 0.95, 0.5, 0.36, seed).max(tongue(-0.3, 0.62, 0.32, 0.44, seed.add(0.37))).max(tongue(0.32, 0.46, 0.3, 0.41, seed.add(0.71))).mul(at.y.mul(-0.55).add(0.95)));
  const licks = Array.from({ length: LICKS }, (_, i) => {
    // Lower ones before the logs, one of them right before the players, and higher ones between those.
    const outer = i < 6;
    const angle = outer ? 1.85 + (i / 6) * Math.PI * 2 : i * 2.1;
    const [out, tall] = outer ? [0.62, 0.55 + (i % 2 ? 0 : 0.35) + random() * 0.15] : [0.34, 1.1 + random() * 0.25];
    const each = new Sprite(lick);
    each.center.set(0.5, 0);
    each.position.set(Math.cos(angle) * out, 0.05, Math.sin(angle) * out);
    each.scale.set(0.55 + tall * 0.35, tall, 1);
    return each;
  });

  const halo = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  halo.colorNode = vec3(1, 0.42, 0.13).mul(exp(uv().sub(0.5).length().mul(-9)).sub(0.011).max(0)).mul(0.2);
  const glow = new Sprite(halo);
  glow.position.y = 1;
  glow.scale.setScalar(9);
  const group = new Group().add(pit, flame, ...licks, glow);
  group.position.copy(FIRE).setY(snowAt(FIRE.x, FIRE.z));
  return group;
}

export const makeLodgeAndAll = (): (Mesh | Group)[] => [makeLodge(), makeStrings(), makeThings(), makeFire()];
