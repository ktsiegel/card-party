import { type BufferGeometry, BoxGeometry, ExtrudeGeometry, Float32BufferAttribute, type Mesh, MeshStandardNodeMaterial, type Node, Shape, Vector2, Vector3 } from 'three/webgpu';
import { attribute, exp, mix, normalWorldGeometry, overrideNodes, positionGeometry, positionWorld, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import type { Wreck } from '../setting';
import { type Float, noise, seededRandom, type Vec3 } from '../shared';
import { ink } from './lights';

/** The table as it stands: half its size, where its top is, and the outline and seams of its sheets. */
export interface Plan {
  half: Vector2;
  top: number;
  /** Half its width at a depth from -1, at the back, to 1, as a share. */
  reach(depth: number): number;
  /** How wide the sheets are, with one in the middle. */
  sheet: number;
}

const SHEET_THICKNESS = 0.05;
const BAR = 0.15;

const middleOf = (outline: Vector2[]): Vector2 => outline.reduce((sum, point) => sum.add(point), new Vector2()).divideScalar(outline.length);

/** The part of an outline where `side` is above 0. */
function cut(outline: Vector2[], side: (point: Vector2) => number): Vector2[] {
  return outline.flatMap((point, i) => {
    const next = outline[(i + 1) % outline.length]!;
    const [here, there] = [side(point), side(next)];
    const crossing = here > 0 !== there > 0 ? [point.clone().lerp(next, here / (here - there))] : [];
    return here > 0 ? [point, ...crossing] : crossing;
  });
}

/** Tears a sheet in two along a ragged line through a point. Metal tears in long, uneven runs with the odd tongue. */
function tear(outline: Vector2[], through: Vector2, angle: number, random: () => number): Vector2[][] {
  const along = new Vector2(Math.cos(angle), Math.sin(angle));
  const across = new Vector2(-along.y, along.x);
  const height = (point: Vector2): number => point.clone().sub(through).dot(across);
  const crossings = outline.flatMap((point, i) => {
    const next = outline[(i + 1) % outline.length]!;
    const [here, there] = [height(point), height(next)];
    return here > 0 !== there > 0 ? [{ i, at: point.clone().lerp(next, here / (here - there)) }] : [];
  });
  if (crossings.length !== 2) return [outline];
  const [first, last] = crossings as [{ i: number; at: Vector2 }, { i: number; at: Vector2 }];
  const length = first.at.distanceTo(last.at);
  const steps = Math.max(5, Math.round(length / 0.13));
  let drift = 0;
  const ragged = Array.from({ length: steps - 1 }, (_, j) => {
    const share = (j + 1 + (random() - 0.5) * 0.7) / steps;
    drift = drift * 0.72 + (random() - 0.5) * 0.17;
    const tongue = random() < 0.14 ? (random() - 0.5) * 0.3 : 0;
    return first.at.clone().lerp(last.at, share).addScaledVector(across, (drift + tongue) * Math.min(1, share * 5, (1 - share) * 5));
  });
  const between = outline.slice(first.i + 1, last.i + 1);
  const around = [...outline.slice(last.i + 1), ...outline.slice(0, first.i + 1)];
  return [
    [first.at, ...between, last.at, ...[...ragged].reverse()],
    [last.at, ...around, first.at, ...ragged],
  ].map((part) => part.map((point) => point.clone()));
}

/** Bends a sheet or a bar up and down by `height`, and turns the way it faces along with it. */
function bend(geometry: BufferGeometry, height: (x: number, z: number) => number): BufferGeometry {
  const [position, normal] = [geometry.getAttribute('position'), geometry.getAttribute('normal')];
  const facing = new Vector3();
  geometry.setAttribute('aWas', normal.clone());
  for (let i = 0; i < position.count; i++) {
    const [x, z] = [position.getX(i), position.getZ(i)];
    const up = height(x, z);
    facing.fromBufferAttribute(normal, i);
    facing.x -= ((height(x + 0.01, z) - up) / 0.01) * facing.y;
    facing.z -= ((height(x, z + 0.01) - up) / 0.01) * facing.y;
    facing.normalize();
    normal.setXYZ(i, facing.x, facing.y, facing.z);
    position.setY(i, position.getY(i) + up);
  }
  return geometry;
}

/** Fills an attribute with the same numbers for each corner. */
const fill = (geometry: BufferGeometry, name: string, look: number[]): BufferGeometry =>
  geometry.setAttribute(name, new Float32BufferAttribute(Array.from({ length: geometry.getAttribute('position').count }, () => look).flat(), look.length));

/** The sheets come off at their seams. The nearer to the bomb, the more they are torn and buckled. */
function sheets({ half, top, reach, sheet }: Plan, looks: number[][], blast: Vector2, random: () => number): BufferGeometry[] {
  const split = new TessellateModifier(0.65, 14);
  const depths = [-1, -0.5, -0.05, 0.3, 0.55, 0.8, 1];
  const whole = [...depths.map((z) => new Vector2(reach(z) * half.x, z * half.y)), ...depths.map((z) => new Vector2(-reach(z) * half.x, z * half.y)).reverse()];
  // Not where hardly anything would be left beside the seam.
  const seams = Array.from({ length: 12 }, (_, i) => (i - 5.5) * sheet).filter((x) => Math.abs(x) < half.x - 0.7);
  const ends = [-half.x - 1, ...seams, half.x + 1];
  return looks.flatMap((look, row) => {
    const panel = cut(whole, ({ y }) => (row ? y : -y));
    return ends.slice(1).flatMap((right, i) => {
      const cell = cut(cut(panel, ({ x }) => x - ends[i]!), ({ x }) => right - x);
      if (cell.length < 3) return [];
      const middle = middleOf(cell);
      const near = Math.max(0, 1 - middle.distanceTo(blast) / 5);
      let parts = [cell];
      for (let tears = near > 0.55 ? 3 : near > 0.2 ? 2 : 1; tears; tears--) {
        // The largest that is left.
        const [largest, ...rest] = parts.sort((a, b) => area(b) - area(a));
        const angle = random() * Math.PI;
        parts = [...tear(largest!, middleOf(largest!).add(new Vector2(random() - 0.5, random() - 0.5).multiplyScalar(0.4)), angle, random), ...rest];
      }
      return parts.map((outline) => {
        const at = middleOf(outline);
        const long = Math.max(...outline.map((point) => point.distanceTo(at)));
        const flat = new ExtrudeGeometry(new Shape(outline), { depth: SHEET_THICKNESS, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, top, 0);
        flat.deleteAttribute('uv');
        const piece = split.modify(flat.index ? flat.toNonIndexed() : flat);
        // One bow over the whole sheet, a crease, and a few dents.
        const [turn, crease, phase] = [random() * Math.PI, random() * Math.PI, random() * 6];
        const bow = (0.1 + near * 0.16 + random() * 0.1) * long * (random() < 0.6 ? 1 : -1);
        const fold = (0.12 + near * 0.3) * (random() < 0.5 ? 1 : -1) * (0.4 + random() * 0.6);
        bend(piece, (x, z) => {
          const [dx, dz] = [x - at.x, z - at.y];
          const over = (dx * Math.cos(turn) + dz * Math.sin(turn)) / long;
          const past = dx * Math.cos(crease) + dz * Math.sin(crease) - long * 0.25;
          return bow * over ** 2 + fold * (Math.hypot(past, 0.12) + past) * 0.5 + 0.018 * Math.sin(dx * 4.1 + phase) * Math.sin(dz * 4.7 + phase * 2);
        });
        return fill(piece, 'aPlank', look);
      });
    });
  });
}

const area = (outline: Vector2[]): number => Math.abs(outline.reduce((sum, point, i) => sum + point.cross(outline[(i + 1) % outline.length]!), 0)) / 2;

/** The frame under the sheets, in lengths that broke at the joints, with the strip of light along the outer side. */
function bars({ half, top, reach }: Plan, random: () => number): BufferGeometry[] {
  const corner = (depth: number, side: number): Vector2 => new Vector2(side * (reach(depth) * half.x - 0.1), depth * (half.y - 0.1));
  const run = (from: Vector2, to: Vector2, count: number, lit: number): BufferGeometry[] =>
    Array.from({ length: count }, (_, i) => {
      const [a, b] = [from.clone().lerp(to, i / count), from.clone().lerp(to, (i + 1) / count)];
      const length = a.distanceTo(b) * 0.96;
      const bar = new BoxGeometry(length, BAR, BAR, 10, 1, 1);
      // Lit on the side that faces out, and above and below, so that it can be seen whichever way it lands.
      const across = bar.getAttribute('uv');
      const facing = bar.getAttribute('normal');
      const [seed, ends] = [random(), Array.from({ length: across.count }, (_, j) => bar.getAttribute('position').getX(j) / length + 0.5)];
      bar.setAttribute('aStrip', new Float32BufferAttribute(ends.flatMap((share, j) => [across.getY(j) - 0.5, lit * Number(facing.getZ(j) > 0.5 || Math.abs(facing.getY(j)) > 0.5), seed, share]), 4));
      bar.deleteAttribute('uv');
      const bow = (random() - 0.5) * 0.5;
      bend(bar, (x) => bow * (x / length) ** 2 * length * 0.6);
      return bar.toNonIndexed().rotateY(-Math.atan2(b.y - a.y, b.x - a.x)).translate((a.x + b.x) / 2, top - SHEET_THICKNESS - BAR / 2 - 0.02, (a.y + b.y) / 2);
    });
  const sides = [-1, 1].flatMap((side) => [
    // From left to right as seen from outside, so that the light is on the outer side.
    ...run(side < 0 ? corner(-1, side) : corner(-0.05, side), side < 0 ? corner(-0.05, side) : corner(-1, side), 1, 1),
    ...run(side < 0 ? corner(0.55, side) : corner(1, side), side < 0 ? corner(1, side) : corner(0.55, side), 1, 1),
  ]);
  const inner = [-0.45, 0.45].map((x) => run(new Vector2(x * half.x, half.y * 0.8), new Vector2(x * half.x, -half.y * 0.8), 1, 0));
  return [...run(corner(1, -1), corner(1, 1), 4, 1), ...run(corner(-1, 1), corner(-1, -1), 2, 1), ...sides, ...inner.flat()];
}

/** The flight cases that it stood on stay whole. */
const cases = ({ half, top }: Plan): BufferGeometry[] =>
  [-1, 0, 1].map((x) => {
    const [wide, high, deep] = [1.35, top - 0.3, 0.95];
    const box = new BoxGeometry(wide, high, deep);
    const at = box.getAttribute('position');
    // How far each corner is from the middle, and the size, for the trim along the edges.
    box.setAttribute('aBox', at.clone());
    box.deleteAttribute('uv');
    return box.toNonIndexed().translate(x * half.x * 0.42, high / 2, 0);
  });

/** What `aPlank` tells of each panel, from the back to the front. */
function looksOf(top: Mesh): number[][] {
  const all = top.geometry.getAttribute('aPlank');
  const looks = new Map(Array.from({ length: all.count }, (_, i) => [all.getX(i), [all.getX(i), all.getY(i), all.getZ(i), all.getW(i)]] as [number, number[]]));
  return [...looks.values()].sort((a, b) => a[0]! - b[0]!);
}

/** Breaks the table into torn sheets of metal, the lengths of its frame and the cases under it. */
export function makeWreck(topMesh: Mesh, plan: () => Plan): Wreck {
  return (blast: Vec3, age: Float) => {
    const metal = (topMesh.material as MeshStandardNodeMaterial).clone();
    const was = attribute('aWas', 'vec3');
    // Its shader asks where in the world the metal is and which way it faces. Answer as before the blast.
    const asBefore = new Map<Node, () => Node>([[positionWorld, () => positionGeometry], [normalWorldGeometry, () => was]]);
    const at = positionGeometry;
    const brushed = vec3(overrideNodes(asBefore, metal.colorNode!) as unknown as Vec3);
    const fine = noise(at.xz.mul(vec2(0.4, 1.7))).r;
    const face = smoothstep(0.5, 0.8, was.y);
    const edge = smoothstep(0.6, 0.3, was.y.abs());
    const fromBlast = at.xz.sub(blast.xz).length();
    const patches = noise(at.xz.mul(0.23)).r.sub(0.5).mul(3).add(noise(at.xz.mul(0.9)).a.sub(0.5).mul(0.5));
    const heat = fromBlast.add(patches);
    // Black with soot next to the bomb, then blue and straw where the heat stained it.
    const soot = smoothstep(2.5, 0.7, heat);
    const blued = smoothstep(2.8, 2.2, heat).mul(0.35);
    const straw = smoothstep(3.5, 2.8, heat).mul(0.35);
    const stained = mix(mix(brushed, brushed.mul(vec3(1.35, 1, 0.6)), straw), brushed.mul(vec3(0.55, 0.65, 1.35)), blued);
    const under = vec3(0.1, 0.11, 0.15).mul(fine.mul(0.5).add(0.75));
    const surface = mix(mix(under, stained, face), vec3(0.42, 0.45, 0.52), edge);
    // Pieces that fly up come close to the lamp, and would turn white. A little blue, as the fire would make them look like wood.
    const lamp = positionWorld.y.sub(0.9).max(0).mul(0.45).add(1).reciprocal();
    const color = mix(surface, vec3(0.018, 0.017, 0.02).mul(fine.add(0.5)), soot.mul(0.93)).mul(lamp).mul(vec3(0.66, 0.75, 0.94));
    const glowing = smoothstep(3.2, 1, fromBlast).mul(edge).mul(smoothstep(0.35, 0.7, noise(at.xz.mul(0.9)).a)).mul(exp(age.max(0).mul(-0.55)));
    metal.colorNode = color;
    metal.roughnessNode = mix(vec3(0.55), vec3(0.9), soot).x;
    metal.emissiveNode = color.mul(0.08).add(vec3(1.6, 0.34, 0.04).mul(glowing));

    const frame = new MeshStandardNodeMaterial({ roughness: 0.5 });
    const strip = attribute('aStrip', 'vec4');
    frame.colorNode = mix(vec3(0.028, 0.034, 0.055), vec3(0.4, 0.42, 0.48), smoothstep(0.985, 0.992, strip.w).max(smoothstep(0.015, 0.008, strip.w)));
    // Some of the strips go out for good, some only at one end, and the others flicker for a while.
    const survives = step(0.16, strip.z).mul(smoothstep(0, 0.02, strip.w.sub(strip.z.mul(7).fract().mul(0.6).sub(0.25))));
    const flicker = step(0.45, noise(vec2(age.mul(1.9).add(strip.z.mul(13)), strip.z)).a);
    const on = mix(flicker.mul(0.85).add(0.1), 1, smoothstep(2, 4, age.sub(strip.z.mul(1.5)))).mul(survives);
    frame.emissiveNode = mix(ink(0), vec3(1), 0.15).mul(smoothstep(0.24, 0.17, strip.x.abs()).mul(1.3).add(0.05)).mul(on).mul(strip.y);

    const casing = new MeshStandardNodeMaterial({ roughness: 0.55 });
    const box = attribute('aBox', 'vec3').abs();
    const [x, y, z] = [box.x.sub(1.35 / 2).abs(), box.y.sub((plan().top - 0.3) / 2).abs(), box.z.sub(0.95 / 2).abs()];
    // Along an edge, two of them are small.
    const second = x.max(y).min(x.max(z)).min(y.max(z));
    const third = x.max(y).max(z);
    casing.colorNode = mix(vec3(0.02, 0.024, 0.038), vec3(0.42, 0.44, 0.5), smoothstep(0.05, 0.044, second).max(smoothstep(0.13, 0.12, third)));

    return {
      chip: {
        // A torn scrap.
        geometry: new ExtrudeGeometry(new Shape([[-0.5, -0.3], [-0.1, -0.42], [0.5, -0.12], [0.2, 0.1], [0.28, 0.4], [-0.32, 0.22]].map(([a, b]) => new Vector2(a, b))), { depth: 0.09, bevelEnabled: false }).translate(0, 0, -0.045).rotateX(Math.PI / 2),
        material: new MeshStandardNodeMaterial({ color: '#7f8494', roughness: 0.55 }),
      },
      parts: [
        { material: metal, slab: true, thin: true, pieces: ({ x: left, z: deep }) => sheets(plan(), looksOf(topMesh), new Vector2(left, deep), seededRandom(11)) },
        { material: frame, slab: false, pieces: () => bars(plan(), seededRandom(5)) },
        { material: casing, slab: false, pieces: () => cases(plan()) },
      ],
    };
  };
}
