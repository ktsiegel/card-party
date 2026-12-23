import {
  BackSide,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { attribute, cameraPosition, exp, mix, normalize, positionGeometry, positionWorld, smoothstep, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { flash, type Float, noise, seededRandom, tint, UNREFLECTED, type Vec3 } from '../shared';
import { clock, curve, haze, land, onBank, RIVER, shore, SUN, thickness, travel } from './course';

const sun = vec3(SUN);

function makeSky(): Mesh {
  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
  const direction = normalize(positionWorld.sub(cameraPosition));
  const height = direction.y.max(0);
  const low = haze(direction);
  const upper = mix(tint('#2b5674'), tint('#0b1a3a'), smoothstep(0.1, 0.5, height));
  const evening = mix(low, upper, smoothstep(-0.02, 0.145, height));

  // Long thin clouds, lit from below by the sun and by the fireworks.
  const sheet = vec2(direction.x.div(height.add(0.2)).mul(0.13).add(clock.mul(0.0006)), height.mul(1.7));
  const cloud = noise(sheet).a.mul(0.6).add(noise(sheet.mul(vec2(2.4, 3.1))).r.mul(0.4));
  const wisps = smoothstep(0.48, 0.7, cloud).mul(smoothstep(0.03, 0.16, height));
  const near = direction.dot(sun).oneMinus();
  const lit = mix(vec3(0.3, 0.2, 0.2), vec3(0.9, 0.34, 0.12), exp(near.mul(-7)));
  const glow = vec3(1, 0.5, 0.14).mul(exp(near.mul(-75)).mul(0.42));
  const toFlash = normalize(flash.position.sub(cameraPosition));
  const flashed = exp(direction.dot(toFlash).oneMinus().mul(-24)).mul(0.05);
  material.colorNode = mix(evening, lit, wisps.mul(0.6)).add(glow).add(flash.color.rgb.mul(flashed).mul(wisps.add(0.5)));
  const sky = new Mesh(new SphereGeometry(300, 48, 32), material);
  sky.renderOrder = -10;
  return sky;
}

/** How something on the land looks from here: its own color in the evening light, with air in between. */
function inAir(color: Vec3): Vec3 {
  const offset = positionWorld.sub(cameraPosition);
  const toFlash = positionWorld.sub(flash.position);
  const flashed = flash.color.rgb.div(toFlash.dot(toFlash).mul(0.004).add(1));
  return mix(color.add(color.add(0.01).mul(flashed).mul(1.6)), haze(normalize(offset)).mul(0.62), thickness(offset.length()));
}

/** Everything of one kind along the banks. `place` is its side, distance inland, place along the river and size, and `look` up to the kind. */
function alongBanks(shape: BufferGeometry, places: number[][], looks: number[][]) {
  const geometry = new InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const [name, values] of Object.entries(shape.attributes)) geometry.setAttribute(name, values);
  geometry.setAttribute('aPlace', new InstancedBufferAttribute(new Float32Array(places.flat()), 4));
  geometry.setAttribute('aLook', new InstancedBufferAttribute(new Float32Array(looks.flat()), 4));
  geometry.instanceCount = places.length;
  const place = attribute('aPlace', 'vec4');
  const { at, grown } = onBank(place.x, place.y, place.z);
  const material = new MeshBasicNodeMaterial();
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, material, at, size: place.w.mul(grown), look: attribute('aLook', 'vec4') };
}

/** Turns a point round the vertical. */
const spun = (point: Vec3, turn: Float): Vec3 =>
  vec3(point.x.mul(turn.cos()).add(point.z.mul(turn.sin())), point.y, point.z.mul(turn.cos()).sub(point.x.mul(turn.sin())));

/** The two banks: wet earth at the water's edge, then grass. Rows of points move with the land until the next takes their place. */
function makeBanks(): Mesh {
  const out = [-1.6, -0.3, 0.1, 0.5, 1.2, 2.4, 5, 10, 26];
  const [rows, step] = [112, 1.1];
  const [places, index]: [number[], number[]] = [[], []];
  for (const side of [-1, 1]) {
    for (let row = 0; row <= rows; row++) {
      out.forEach((inland, i) => {
        const corner = places.length / 3;
        places.push(side, inland, 5 - row * step);
        if (row === rows || i === out.length - 1) return;
        const [a, b, c, d] = [corner, corner + 1, corner + out.length, corner + out.length + 1];
        index.push(...(side > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
      });
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setIndex(index);

  const [side, inland] = [positionGeometry.x, positionGeometry.y];
  const z = positionGeometry.z.add(travel.div(step).fract().mul(step));
  const along = z.sub(travel);
  const material = new MeshBasicNodeMaterial();
  const lumps = along.mul(0.9).add(inland.mul(1.7)).sin().mul(along.mul(0.37).sub(inland).sin()).mul(inland.max(0).min(2)).mul(0.13);
  material.positionNode = vec3(curve(z).add(side.mul(shore(side, along).add(inland))), land(inland).add(lumps).add(RIVER), z);
  const ground = varying(vec2(along, inland));
  const [large, small] = [noise(ground.mul(vec2(0.035, 0.07))).r, noise(ground.mul(vec2(0.17, 0.28))).a];
  const earth = mix(tint('#0d0a06'), tint('#33240f'), small);
  const grass = mix(tint('#10251a'), tint('#4a5a1e'), large.sub(0.3).mul(2).add(small.sub(0.5)).clamp(0, 1));
  const edge = smoothstep(0.15, 0.75, ground.y.add(small.sub(0.5).mul(0.9)));
  // Wet where the river laps at it.
  const dry = smoothstep(-0.05, 0.4, ground.y).mul(0.65).add(0.35);
  material.colorNode = inAir(mix(earth, grass, edge).mul(dry).mul(0.8));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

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
function makeTrees(): Group {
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
  const group = new Group();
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
    const breeze = clock.mul(0.7).add(look.x.mul(3)).add(positionGeometry.x.mul(4)).sin().mul(positionGeometry.y.pow(2)).mul(kind === 'oak' ? 0.006 : 0.012);
    const rooted = at.add(spun(positionGeometry.add(vec3(breeze, 0, 0)), look.x).mul(size));
    const toViewer = normalize(cameraPosition.sub(rooted));
    const right = normalize(vec3(0, 1, 0).cross(toViewer));
    const corner = attribute('aCorner', 'vec2').mul(size);
    material.positionNode = rooted.add(right.mul(corner.x)).add(toViewer.cross(right).mul(corner.y));
    const leaf = texture(print, uv());
    material.maskNode = leaf.g.greaterThan(0.4);
    const facing = varying(normalize(spun(attribute('normal', 'vec3'), look.x)));
    const toward = facing.dot(sun).mul(0.5).add(0.5);
    // Leaves between us and the sun glow with the light that comes through them.
    const through = exp(normalize(positionWorld.sub(cameraPosition)).dot(sun).oneMinus().mul(-5));
    const [open, leafy] = [varying(shade.x), varying(shade.y)];
    const hue = varying(look.y);
    const green = mix(tint('#10382a'), tint('#234322'), hue);
    const gold = mix(tint('#93801f'), tint('#a8621c'), hue);
    const sunlit = toward.pow(2.2).mul(open).mul(leaf.r.mul(0.65).add(0.5));
    const foliage = mix(green.mul(open.mul(0.75).add(0.12)).mul(leaf.r.mul(0.6).add(0.55)), gold, sunlit.mul(0.75)).add(vec3(0.5, 0.27, 0.05).mul(through.mul(sunlit).mul(kind === 'oak' ? 0.7 : 1.3)));
    const bark = mix(tint('#120c07'), tint('#5b3a1a'), toward.pow(2)).mul(0.8);
    material.colorNode = inAir(mix(bark, foliage, leafy));
    group.add(mesh);
  }
  return group;
}

/** Reeds with brown heads and tufts of grass at the water's edge, in uneven clumps. */
function makeReeds(): Mesh {
  const random = seededRandom(31);
  const [places, looks]: [number[][], number[][]] = [[], []];
  for (let clump = 0; clump < 120; clump++) {
    const side = clump % 2 ? 1 : -1;
    const along = (clump + random()) * 1.1;
    const tall = clump % 3 ? 0.6 + random() * 0.4 : 1.1 + random() * 0.7;
    for (let i = 0; i < 13; i++) {
      const head = clump % 3 === 0 && i < 3;
      places.push([side, (random() - 0.42) * 0.9, along + (random() - 0.5) * 1.3, tall * (head ? 1.25 : 0.55 + random() * 0.6)]);
      looks.push([random() * 6.28, head ? 0.06 : 0.25 + random() * 0.4, head ? 1 : 0, random()]);
    }
  }
  // Tufts all over the grass behind them.
  for (let tuft = 0; tuft < 260; tuft++) {
    const [inland, along] = [0.7 + random() ** 1.6 * 6, random() * 132];
    for (let i = 0; i < 6; i++) {
      places.push([tuft % 2 ? 1 : -1, inland + (random() - 0.5) * 0.4, along + (random() - 0.5) * 0.5, 0.28 + random() * 0.34]);
      looks.push([random() * 6.28, 0.5 + random() * 0.5, 0, random() * 0.6]);
    }
  }
  const blade = new PlaneGeometry(1, 1, 1, 5).translate(0, 0.5, 0);
  const { mesh, material, at, size, look } = alongBanks(blade, places, looks);
  material.side = DoubleSide;
  const [turn, lean, head, seed] = [look.x, look.y, look.z, look.w];
  const up = positionGeometry.y;
  const breeze = clock.mul(1.1).add(at.x).add(turn).sin().mul(0.05);
  const bend = lean.add(breeze).mul(up.pow(2)).mul(size);
  // A cattail is a thin stalk with a thick brown head near its tip.
  const cattail = mix(0.018, 0.085, smoothstep(0.7, 0.73, up).mul(smoothstep(0.96, 0.93, up)));
  const width = mix(up.pow(2.5).oneMinus().mul(0.055), cattail, head);
  material.positionNode = vec3(at.x.add(turn.cos().mul(bend)).add(positionGeometry.x.mul(width)), at.y.sub(0.12).add(up.mul(size)).sub(bend.mul(lean).mul(0.4)), at.z.add(turn.sin().mul(bend)));
  const high = varying(up);
  const leaf = mix(tint('#101c08'), mix(tint('#5d6a1c'), tint('#9a7a24'), varying(seed)), high.pow(1.3));
  const brown = smoothstep(0.71, 0.73, high).mul(smoothstep(0.95, 0.94, high)).mul(varying(head));
  material.colorNode = inAir(mix(leaf, tint('#3a1c0a'), brown));
  return mesh;
}

/** Smooth, wet stones along the shore. */
function makeRocks(): Mesh {
  const random = seededRandom(44);
  const [places, looks]: [number[][], number[][]] = [[], []];
  for (let i = 0; i < 54; i++) {
    const along = Math.floor(i / 3) * 7.3 + random() * 2.4;
    places.push([i % 6 < 3 ? -1 : 1, (random() - 0.62) * 1.5, along, 0.22 + random() ** 2 * 0.75]);
    looks.push([random() * 6.28, 0.5 + random() * 0.35, 0.75 + random() * 0.5, random()]);
  }
  const { mesh, material, at, size, look } = alongBanks(new IcosahedronGeometry(1, 2), places, looks);
  const dents = positionGeometry.mul(2.3).add(look.w.mul(40)).sin();
  const lumpy = positionGeometry.mul(dents.x.mul(dents.y).add(dents.z.mul(dents.x)).mul(0.08).add(1));
  material.positionNode = at.add(spun(lumpy.mul(vec3(look.z, look.y, 1)), look.x).mul(size));
  const facing = varying(normalize(spun(positionGeometry, look.x)));
  const wet = smoothstep(0.02, 0.2, positionWorld.y.sub(RIVER)).mul(0.6).add(0.4);
  const speckle = noise(varying(positionGeometry.xy.add(positionGeometry.z)).mul(0.4)).r;
  const lit = facing.dot(sun).mul(0.5).add(0.5).pow(2).mul(0.8);
  const stone = mix(tint('#17191a'), tint('#5c5a52'), facing.y.mul(0.5).add(0.5).mul(speckle.add(0.4))).add(vec3(0.34, 0.17, 0.05).mul(lit));
  material.colorNode = inAir(stone.mul(wet));
  return mesh;
}

/** Fallen willow leaves, which the current carries past us. */
function makeLeaves(): Mesh {
  const random = seededRandom(52);
  const leaves = Array.from({ length: 44 }, () => [(random() - 0.5) * 19, random(), 0.8 + random() * 0.5, random() * 6.28]);
  const geometry = new InstancedBufferGeometry();
  const leaf = new PlaneGeometry(0.34, 0.13, 2, 2);
  geometry.index = leaf.index;
  geometry.setAttribute('position', leaf.getAttribute('position'));
  geometry.setAttribute('uv', leaf.getAttribute('uv'));
  geometry.setAttribute('aPlace', new InstancedBufferAttribute(new Float32Array(leaves.flat()), 4));
  geometry.instanceCount = leaves.length;
  const place = attribute('aPlace', 'vec4');
  const far = place.y.add(travel.mul(place.z).mul(0.0085)).fract();
  const z = far.mul(66).sub(58);
  const turn = place.w.add(clock.mul(place.z.sub(1.05)).mul(0.3));
  const size = place.z.mul(far.mul(8).min(1)).mul(z.mul(-0.02).add(1));
  const flat = vec3(positionGeometry.x, positionGeometry.x.mul(positionGeometry.x).mul(0.5), positionGeometry.y);
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  material.positionNode = spun(flat, turn).mul(size).add(vec3(place.x.add(curve(z)).add(clock.mul(0.2).add(place.w).sin().mul(0.25)), RIVER + 0.014, z));
  const at = uv().sub(0.5).mul(2);
  material.maskNode = at.y.abs().lessThan(at.x.mul(at.x).oneMinus());
  const vein = smoothstep(0, 0.16, at.y.abs()).mul(0.35).add(0.65);
  material.colorNode = inAir(mix(tint('#8f8a2a'), tint('#c4782a'), varying(place.w.mul(3).fract())).mul(vein).mul(0.7));
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  return mesh;
}

/** A line of wooded hills beyond the river's last bend. */
function makeHills(): Mesh {
  const segments = 500;
  const geometry = new PlaneGeometry(520, 1, segments, 1);
  const position = geometry.getAttribute('position');
  for (let i = 0; i <= segments; i++) {
    const x = position.getX(i) / 40;
    const crest = 9 + 5 * Math.sin(x * 1.1 + 0.6) + 3 * Math.sin(x * 2.7 + 2) + Math.sin(x * 23) * 0.5 + Math.sin(x * 61) * 0.4;
    position.setY(i, crest);
    position.setY(i + segments + 1, -2);
  }
  const material = new MeshBasicNodeMaterial();
  const direction = normalize(positionWorld.sub(cameraPosition));
  material.colorNode = mix(haze(direction).mul(0.6), tint('#26332e'), smoothstep(-2, 20, positionWorld.y).mul(0.5).add(0.1));
  const hills = new Mesh(geometry, material);
  hills.position.z = -170;
  return hills;
}

export function makeScenery(): Group {
  const group = new Group();
  group.add(makeSky(), makeHills(), makeBanks(), makeTrees(), makeReeds(), makeRocks(), makeLeaves());
  return group;
}
