import {
  type BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  type Mesh,
  PlaneGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, exp, mix, normalize, positionGeometry, positionWorld, texture, uv, varying, vec3 } from 'three/tsl';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { seededRandom, time, tint } from '../shared';
import { alongBanks, inAir, spun } from './banks';
import { SUN } from './course';

/** Leaves, drawn once: brightness in red and their outline in green. Clumps on the left, hanging strands on the right. */
function leafPrint(): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size * 2;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#000';
  context.fillRect(0, 0, size * 2, size);
  const random = seededRandom(8);
  const leaf = (x: number, y: number, angle: number, length: number, width: number, light: number): void => {
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    context.fillStyle = `rgb(${Math.round(light * 255)} 255 0)`;
    context.beginPath();
    context.moveTo(0, 0);
    context.quadraticCurveTo(length * 0.4, -width, length, 0);
    context.quadraticCurveTo(length * 0.4, width, 0, 0);
    context.fill();
    context.restore();
  };
  // Darker leaves first, so that the lighter ones lie on top.
  for (let i = 0; i < 260; i++) {
    const [angle, out] = [random() * 6.28, Math.sqrt(random()) * size * 0.36];
    leaf(size / 2 + Math.cos(angle) * out, size / 2 + Math.sin(angle) * out, angle + (random() - 0.5) * 1.8, 42 + random() * 26, 11 + random() * 6, 0.3 + (i / 260) * 0.45 + random() * 0.25);
  }
  for (let strand = 0; strand < 9; strand++) {
    let x = size * 1.08 + ((strand + random() * 0.5) / 9) * size * 0.88;
    const length = size * (0.6 + random() * 0.38);
    const light = 0.35 + random() * 0.4;
    for (let y = 4; y < length; y += 12) {
      x += Math.sin(y * 0.02 + strand) * 0.7;
      for (const side of [-1, 1]) leaf(x, y, Math.PI / 2 + side * (0.35 + random() * 0.35), 36 + random() * 16, 7.5, light + random() * 0.25);
    }
  }
  const print = new CanvasTexture(canvas);
  print.anisotropy = 4;
  return print;
}

type Point = [x: number, y: number, z: number];

/** A tree one unit tall: cards of leaves over a few round masses, on a trunk. */
function treeShape(masses: [at: Point, size: Point, hanging?: true][], cards: number, card: number, trunk: Point[], seed: number): BufferGeometry {
  const random = seededRandom(seed);
  const middle = new Vector3(0, 0.55, 0);
  const parts: BufferGeometry[] = [];
  /** `shade` is how open to the sky each point is. A texture place at the middle of a clump is solid. */
  const add = (part: BufferGeometry, normalAt: (point: Vector3) => Vector3, shade: (point: Vector3) => number, leafy: number, corners: Vector2[] = []): void => {
    const order = part.index!.array;
    const flat = part.toNonIndexed();
    flat.setAttribute('aCorner', new Float32BufferAttribute([...order].flatMap((i) => [corners[i]?.x ?? 0, corners[i]?.y ?? 0]), 2));
    const position = flat.getAttribute('position');
    const [normals, shades]: [number[], number[]] = [[], []];
    for (let i = 0; i < position.count; i++) {
      const point = new Vector3().fromBufferAttribute(position, i);
      normals.push(...normalAt(point).toArray());
      shades.push(shade(point), leafy);
    }
    flat.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    flat.setAttribute('aShade', new Float32BufferAttribute(shades, 2));
    parts.push(flat);
  };
  const total = masses.reduce((sum, [, size]) => sum + size[0] * size[1], 0);
  for (const [at, size, hanging] of masses) {
    const center = new Vector3(...at);
    const reach = new Vector3(...size);
    const round = (point: Vector3): Vector3 => point.clone().sub(center).divide(reach).normalize().lerp(point.clone().sub(middle).normalize(), 0.35).normalize();
    const open = (point: Vector3): number => Math.max(0.05, Math.min(1, 0.5 + ((point.y - at[1]) / size[1]) * 0.45));
    const core = mergeVertices(new IcosahedronGeometry(0.85, 0)).scale(...size).translate(...at);
    const { count } = core.getAttribute('position');
    core.setAttribute('uv', new Float32BufferAttribute(new Float32Array(count * 2).map((_, i) => (i % 2 ? 0.5 : 0.25)), 2));
    if (!hanging) add(core, round, (point) => open(point) * 0.5, 1);
    for (let i = 0; i < Math.round((cards * size[0] * size[1]) / total); i++) {
      const y = 1 - ((i + 0.5) / ((cards * size[0] * size[1]) / total)) * (hanging ? 1 : 1.75);
      const angle = i * 2.4 + random() * 0.5;
      const out = new Vector3(Math.cos(angle) * Math.sqrt(Math.max(0, 1 - y * y)), y, Math.sin(angle) * Math.sqrt(Math.max(0, 1 - y * y)));
      const wide = card * (0.8 + random() * 0.5);
      // The strands from the top are short, and lie over the longer ones round them.
      const long = hanging ? 0.2 + (1 - y) * 0.3 + random() * 0.16 : wide;
      const leaves = new PlaneGeometry(wide, long);
      let corners: Vector2[] = [];
      const map = leaves.getAttribute('uv');
      for (let j = 0; j < 4; j++) map.setX(j, map.getX(j) / 2 + (hanging ? 0.5 : 0));
      if (hanging) leaves.rotateX(-0.12).translate(0, -long * 0.42, 0).rotateY(Math.PI / 2 - angle + (random() - 0.5) * 0.9);
      else {
        // Drawn facing the viewer from their middle, or they would be streaks when seen from the side.
        const spin = random() * 6.28;
        const position = leaves.getAttribute('position');
        corners = Array.from({ length: 4 }, (_, j) => new Vector2(position.getX(j), position.getY(j)).rotateAround(new Vector2(), spin));
        leaves.scale(0, 0, 0);
      }
      leaves.translate(...out.clone().multiply(reach).multiplyScalar(0.9).add(center).toArray());
      add(leaves, round, open, 1, corners);
    }
  }
  for (let i = 1; i < trunk.length; i++) {
    const [from, to] = [new Vector3(...trunk[i - 1]!), new Vector3(...trunk[i]!)];
    const wide = (step: number): number => 0.034 * (1 - (step / trunk.length) * 0.6);
    const log = new CylinderGeometry(wide(i), wide(i - 1), 1, 7, 1, true).translate(0, 0.5, 0);
    const position = log.getAttribute('position');
    for (let j = 0; j < position.count; j++) {
      const at = from.clone().lerp(to, position.getY(j));
      position.setXYZ(j, at.x + position.getX(j), at.y, at.z + position.getZ(j));
    }
    const map = log.getAttribute('uv');
    for (let j = 0; j < map.count; j++) map.setXY(j, 0.25, 0.5);
    add(log, (point) => new Vector3(point.x - (from.x + to.x) / 2, 0, point.z - (from.z + to.z) / 2).normalize(), () => 0.5, 0);
  }
  return mergeGeometries(parts);
}

/** Round trees and willows along both banks, with taller ones behind them. */
export function makeTrees(): Mesh[] {
  const print = leafPrint();
  const random = seededRandom(12);
  const oak = treeShape(
    [[[0, 0.72, 0], [0.24, 0.24, 0.24]], [[-0.2, 0.56, 0.05], [0.2, 0.17, 0.2]], [[0.21, 0.6, -0.04], [0.19, 0.17, 0.2]], [[0.04, 0.5, 0.2], [0.18, 0.14, 0.15]], [[-0.02, 0.5, -0.2], [0.19, 0.14, 0.15]]],
    74, 0.21, [[0, -0.06, 0], [0.015, 0.25, 0], [-0.01, 0.6, 0.01]], 3,
  );
  const willow = treeShape(
    [[[0, 0.56, 0], [0.4, 0.4, 0.4], true], [[0.02, 0.8, 0], [0.26, 0.16, 0.26]], [[-0.17, 0.68, 0.08], [0.2, 0.14, 0.2]], [[0.18, 0.66, -0.05], [0.2, 0.15, 0.2]]],
    96, 0.2, [[0, -0.06, 0], [0.04, 0.3, 0], [-0.01, 0.8, 0]], 4,
  );
  const trees: Mesh[] = [];
  for (const kind of ['oak', 'willow'] as const) {
    const [places, looks]: [number[][], number[][]] = [[], []];
    for (const side of [-1, 1]) {
      for (let i = 0; i < 22; i++) {
        // Openings here and there, where the evening shows.
        if ((i * 5 + side) % 11 === 4) continue;
        const droops = (i + (side > 0 ? 2 : 0)) % 5 === 0;
        const along = (i + random() * 0.55) * 6;
        const look = (): number[] => [random() * 6.28, random(), random(), 0];
        if (droops === (kind === 'willow')) places.push([side, droops ? 1.5 : 2.6 + random() * 2.2, along, droops ? 8 + random() * 1.5 : 6.6 + random() * 3.4]), looks.push(look());
        // The wood behind, which closes the gaps.
        if (kind === 'oak') for (const back of [7.5, 13]) places.push([side, back + random() * 3.5, along + 2 + random() * 3, 9.5 + random() * 4]), looks.push(look());
      }
    }
    const { mesh, material, at, size, look } = alongBanks(kind === 'oak' ? oak : willow, places, looks);
    material.side = DoubleSide;
    const shade = attribute('aShade', 'vec2');
    const breeze = time.mul(0.7).add(look.x.mul(3)).add(positionGeometry.x.mul(4)).sin().mul(positionGeometry.y.pow(2)).mul(kind === 'oak' ? 0.006 : 0.012);
    const rooted = at.add(spun(positionGeometry.add(vec3(breeze, 0, 0)), look.x).mul(size));
    const toViewer = normalize(cameraPosition.sub(rooted));
    const right = normalize(vec3(0, 1, 0).cross(toViewer));
    const corner = attribute('aCorner', 'vec2').mul(size);
    material.positionNode = rooted.add(right.mul(corner.x)).add(toViewer.cross(right).mul(corner.y));
    const leaf = texture(print, uv());
    material.maskNode = leaf.g.greaterThan(0.4);
    const facing = varying(normalize(spun(attribute('normal', 'vec3'), look.x)));
    const toward = facing.dot(vec3(SUN)).mul(0.5).add(0.5);
    // Leaves between us and the sun glow with the light that comes through them.
    const through = exp(normalize(positionWorld.sub(cameraPosition)).dot(vec3(SUN)).oneMinus().mul(-5));
    const [open, leafy] = [varying(shade.x), varying(shade.y)];
    const hue = varying(look.y);
    const green = mix(tint('#10382a'), tint('#234322'), hue);
    const gold = mix(tint('#93801f'), tint('#a8621c'), hue);
    const sunlit = toward.pow(2.2).mul(open).mul(leaf.r.mul(0.65).add(0.5));
    const foliage = mix(green.mul(open.mul(0.75).add(0.12)).mul(leaf.r.mul(0.6).add(0.55)), gold, sunlit.mul(0.75)).add(vec3(0.5, 0.27, 0.05).mul(through.mul(sunlit).mul(kind === 'oak' ? 0.7 : 1.3)));
    const bark = mix(tint('#120c07'), tint('#5b3a1a'), toward.pow(2)).mul(0.8);
    material.colorNode = inAir(mix(bark, foliage, leafy));
    trees.push(mesh);
  }
  return trees;
}
