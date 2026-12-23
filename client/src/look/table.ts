import {
  BufferGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  Shape,
  type PerspectiveCamera,
  type Texture,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  attribute,
  bumpMap,
  cameraPosition,
  exp,
  float,
  hash,
  luminance,
  mix,
  mx_noise_float,
  normalize,
  normalWorldGeometry,
  output,
  positionGeometry,
  positionWorld,
  reflector,
  screenUV,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Layout } from './layout';
import { atFeet, DECK, type Float, LANTERNS, nightLift, noise, ON_TABLE, pastBodies, seededRandom, type Solid, UNREFLECTED, type Vec2, type Vec3 } from './shared';

export const TABLE_TOP = 0.86;
/** The table is built round, at this radius, then stretched into an oval. */
const RADIUS = 3;
const THICKNESS = 0.26;
/** Length of board that can hold one knot. */
const KNOT_EVERY = 2.4;

/** Boards with their grain along x: color in rgb, surface height in alpha. */
function wood(at: Vec2, boardWidth: number) {
  const board = at.y.div(boardWidth).floor();
  const seed = hash(board.add(50));
  const across = at.y.div(boardWidth).fract();

  // At most one knot in each stretch of a board. The grain parts and flows round it, like water.
  const stretch = at.x.div(KNOT_EVERY).add(seed.mul(9));
  const chance = hash(stretch.floor().mul(37).add(board.mul(11)).add(400));
  const knotAt = vec2(chance.mul(7).fract().mul(0.5).add(0.25), chance.mul(13).fract().mul(0.4).add(0.3));
  const knot = vec2(stretch.fract(), across).sub(knotAt).mul(vec2(KNOT_EVERY * 0.6, boardWidth));
  const girth = chance.greaterThan(0.52).select(chance.sub(0.4).mul(0.09), float(0.0001));
  const fromKnot = knot.length().add(mx_noise_float(vec3(at.mul(22), seed.mul(3))).mul(0.005));
  const parted = knot.y.mul(girth.mul(girth).mul(1.6).div(fromKnot.mul(fromKnot).max(girth.mul(girth))));
  const inKnot = smoothstep(1.15, 0.8, fromKnot.div(girth)).mul(girth.greaterThan(0.001).select(float(1), float(0)));

  const wander = mx_noise_float(vec3(at.x.mul(0.35).add(seed.mul(60)), at.y.mul(1.6), seed.mul(17))).mul(0.42);
  const line = at.y.sub(parted).add(wander);
  const rings = line.mul(seed.mul(26).add(44)).add(mx_noise_float(vec3(at.x.mul(1.4), line.mul(8), seed.mul(9))).mul(1.6));
  const late = mix(rings.sin(), fromKnot.mul(420).sin().mul(0.5), inKnot).mul(0.5).add(0.5).pow(2);
  const fibre = mx_noise_float(vec3(at.x.mul(4), line.mul(130), seed.mul(31))).mul(0.5).add(0.5);
  const pores = smoothstep(0.62, 0.84, mx_noise_float(vec3(at.x.mul(6), line.mul(210), seed.mul(77))).mul(0.5).add(0.5));
  const blotch = mx_noise_float(vec3(at.mul(vec2(0.6, 1.3)), seed.mul(5))).mul(0.5).add(0.5);

  // Years of use: shallow dents, and a few fine scratches at odd angles.
  const dents = smoothstep(0.5, 0.78, mx_noise_float(vec3(at.mul(4.3), 3)).mul(0.5).add(0.5));
  const scratch = (x: number, y: number, z: number): Float =>
    smoothstep(0.8, 0.86, mx_noise_float(vec3(at.dot(vec2(x, y)).mul(0.9), at.dot(vec2(-y, x)).mul(48), z)).mul(0.5).add(0.5));
  const scratches = scratch(0.94, 0.34, 11).max(scratch(0.8, -0.6, 23));

  // Long splits where a board has dried, opening and closing along the grain.
  const opening = smoothstep(0.16, 0.5, mx_noise_float(vec3(at.x.mul(0.8), board.mul(3.7), 41)));
  const splitAt = seed.mul(0.4).add(0.3).add(mx_noise_float(vec3(at.x.mul(1.6), board, 7)).mul(0.05));
  const split = smoothstep(0.011, 0.002, across.sub(splitAt).abs().mul(boardWidth).add(opening.oneMinus().mul(0.012)));
  // Shaped by hand, so the surface rolls a little.
  const hewn = mx_noise_float(vec3(at.mul(vec2(1.7, 3.4)), 19)).mul(0.11);

  const pale = vec3(0.3, 0.172, 0.09);
  const dark = vec3(0.105, 0.05, 0.024);
  const grain = late.mul(0.42).add(fibre.mul(0.34)).add(blotch.mul(0.34)).sub(0.05).clamp(0, 1);
  const tone = mix(mix(pale, dark, grain), vec3(0.05, 0.022, 0.011), inKnot.mul(late.mul(0.4).add(0.5)))
    .mul(seed.mul(0.4).add(0.78))
    .mul(pores.mul(0.35).oneMinus())
    .mul(scratches.mul(0.22).add(1))
    .mul(dents.mul(0.12).oneMinus())
    .mul(split.mul(0.8).oneMinus());
  // Boards worn round at their edges, not cut sharp.
  const edge = across.min(across.oneMinus()).mul(boardWidth).add(fibre.sub(0.5).mul(0.006));
  const seam = smoothstep(0.002, 0.013, edge);
  const worn = smoothstep(0, 0.06, edge);
  const height = seam.mul(0.35).add(worn.mul(0.35)).add(grain.oneMinus().mul(0.16)).add(0.12);
  const marks = dents.mul(0.1).add(scratches.mul(0.05)).add(inKnot.mul(0.06)).add(split.mul(0.3)).sub(hewn);
  return vec4(tone.mul(seam.mul(0.72).add(0.28)).mul(worn.mul(0.14).add(0.86)), height.sub(marks));
}

interface Boards {
  map: Texture;
  /** World size covered by one texture, along the grain and across it. */
  span: Vector2;
}

/** Draws the boards into a texture once, so the grain is filtered smoothly and costs little per frame. */
export function bakeWood(renderer: WebGPURenderer, span: Vector2, boardWidth: number): Boards {
  const target = new RenderTarget(2048, 2048, { type: HalfFloatType, generateMipmaps: true, depthBuffer: false });
  const map = target.texture;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 8;
  const material = new NodeMaterial();
  material.fragmentNode = wood(uv().sub(0.5).mul(vec2(span)), boardWidth);
  const quad = new QuadMesh(material);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(previous);
  material.dispose();
  return { map, span };
}

/** Bare wood: the caller sets the color, starting from the sample it returns. */
export function woodMaterial({ map, span }: Boards, at: Vec2, roughness: number) {
  const material = new MeshStandardNodeMaterial();
  const sample = texture(map, at.div(vec2(span)).add(0.5));
  material.roughnessNode = float(roughness).add(sample.a.oneMinus().mul(0.4)).add(sample.r.mul(0.25)).min(1);
  material.normalNode = bumpMap(sample.a, float(0.8));
  return { material, sample };
}

/** Marks a sawn end in a shape's texture coordinates, which otherwise run along and around it in world units. */
const SAWN = 100;

/** The table's wood for beams, legs and blocks, with its grain along their length. */
export function timber(boards: Boards, stain: number): MeshStandardNodeMaterial {
  const { material, sample } = woodMaterial(boards, uv().add(vec2(0, 0.375)), 0.8);
  // Sawn ends show the tree's rings.
  const across = uv().sub(vec2(SAWN * 1.5, 0));
  const rings = across.sub(vec2(0.05, -0.08)).length().add(sample.r.mul(0.02)).mul(170).sin().mul(0.22).add(0.8);
  const color = mix(sample.rgb.mul(1.15), vec3(0.2, 0.125, 0.072).mul(rings), step(SAWN, uv().x));
  material.colorNode = color.mul(stain);
  material.emissiveNode = sideLight(color.mul(stain));
  return material;
}

/** Light thrown up by the dock and the lake, which is all that reaches the sides of things under the lamp. */
const sideLight = (color: Vec3): Vec3 => color.mul(vec3(0.44, 0.31, 0.22)).mul(normalWorldGeometry.y.abs().oneMinus().max(0.12));

/**
 * A squared timber between two points with its corners worn off, and faces that waver as if cut by
 * hand. `size` is its width and height where it starts, and `end` how much of that is left where it ends.
 */
export function hewnBeam(from: Vector3, to: Vector3, size: [number, number], end = 1, seed = 1): BufferGeometry {
  const random = seededRandom(seed);
  const [halfWidth, halfHeight] = [size[0] / 2, size[1] / 2];
  const corner = Math.min(halfWidth, halfHeight) * 0.24;
  const outline = [
    [halfWidth, -halfHeight + corner],
    [halfWidth, halfHeight - corner],
    [halfWidth - corner, halfHeight],
    [-halfWidth + corner, halfHeight],
    [-halfWidth, halfHeight - corner],
    [-halfWidth, -halfHeight + corner],
    [-halfWidth + corner, -halfHeight],
    [halfWidth - corner, -halfHeight],
  ] as const;
  const length = from.distanceTo(to);
  const rows = Math.max(2, Math.round(length / 0.22));
  // Out from the start, with its height as near upright as it can be.
  const frame = new Matrix4().lookAt(to, from, Math.abs(to.y - from.y) > length * 0.7 ? new Vector3(0, 0, -1) : new Vector3(0, 1, 0)).setPosition(from);
  const points = Array.from({ length: rows + 1 }, (_, row) =>
    outline.map(([x, y]) => {
      const share = 1 + (end - 1) * (row / rows);
      const cut = () => (random() - 0.5) * corner * 0.5;
      return new Vector3(x * share + cut(), y * share + cut(), (row / rows) * length).applyMatrix4(frame);
    }),
  );
  const positions: number[] = [];
  const uvs: number[] = [];
  const add = (point: Vector3, u: number, v: number): void => {
    positions.push(point.x, point.y, point.z);
    uvs.push(u, v);
  };
  for (let row = 0; row < rows; row++) {
    let around = -size[1] / 2;
    for (let i = 0; i < 8; i++) {
      const next = (i + 1) % 8;
      const wide = Math.hypot(outline[next]![0] - outline[i]![0], outline[next]![1] - outline[i]![1]);
      const [u, w] = [(row / rows) * length + seed * 1.7, ((row + 1) / rows) * length + seed * 1.7];
      // Each face uses its own strip of the board, so no seam ever falls on one.
      const [v, t] = i % 4 < 2 ? [around, around + wide] : [-around, -around - wide];
      const [a, b, c, d] = [points[row]![i]!, points[row]![next]!, points[row + 1]![next]!, points[row + 1]![i]!];
      const [low, high] = [Math.max(-0.3, Math.min(0.3, v)), Math.max(-0.3, Math.min(0.3, t))];
      add(a, u, low), add(b, u, high), add(c, w, high);
      add(a, u, low), add(c, w, high), add(d, w, low);
      around += wide;
      if (i === 3) around = -size[1] / 2;
    }
  }
  for (const [row, order] of [[0, [0, 2, 1]], [rows, [0, 1, 2]]] as const) {
    for (let i = 1; i < 7; i++) {
      const fan = [0, i, i + 1];
      for (const pick of order) add(points[row]![fan[pick]!]!, SAWN * 1.5 + outline[fan[pick]!]![0], outline[fan[pick]!]![1]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** One stout leg, leaning out a little towards +z, with the pegs that hold the beam running through it. */
function legShape(): BufferGeometry {
  const leg = hewnBeam(new Vector3(0, TABLE_TOP - THICKNESS + 0.02, -0.13), new Vector3(0, -0.05, 0.02), [0.46, 0.42], 0.8, 3);
  const pegs = [-0.09, 0.09].map((x, i) => hewnBeam(new Vector3(x, STRETCHER + 0.03 - i * 0.06, 0), new Vector3(x, STRETCHER + 0.03 - i * 0.06, 0.185), [0.06, 0.06], 0.9, 5 + i));
  return mergeGeometries([leg, ...pegs]);
}

/** How high the beams between the legs run. */
const STRETCHER = 0.27;
/** Where the legs stand, as shares of the table's half width and depth. */
const STANCE = { x: 0.56, z: 0.79 };

/** The beams that tie the legs together: one under the top across each pair, and one along each side. */
function frameShape({ x: halfWidth, z: halfDepth }: Layout['table']): BufferGeometry {
  const [x, z] = [halfWidth * STANCE.x, halfDepth * STANCE.z];
  const under = TABLE_TOP - THICKNESS - 0.09;
  return mergeGeometries([
    ...[-1, 1].map((side) => hewnBeam(new Vector3(side * x, under, -z - 0.05), new Vector3(side * x, under, z + 0.05), [0.3, 0.2], 1, 8 + side)),
    ...[-1, 1].map((side) => hewnBeam(new Vector3(-x - 0.48, STRETCHER, side * z), new Vector3(x + 0.48, STRETCHER, side * z), [0.15, 0.2], 1, 11 + side)),
  ]);
}

/** How wide each plank of the top is, back to front, in the round table's units. */
const PLANKS = [0.74, 0.82, 0.68, 0.79, 0.72, 0.83, 0.67, 0.75];

/**
 * The top: thick planks laid side by side and sawn to an oval by hand, so that no two end quite in
 * line. `aPlank` carries each one's middle, its board in the texture
 * plus half its width as a fraction, how far along that board it lies, and its tone.
 */
function topShape(): BufferGeometry {
  const random = seededRandom(14);
  let back = -RADIUS;
  const planks = PLANKS.map((width, i) => {
    const [from, to] = [back + (i ? 0.016 : 0), back + width - (i < PLANKS.length - 1 ? 0.016 : 0)];
    const middle = back + width / 2;
    back += width;
    const reach = (z: number): number => Math.sqrt(Math.max(0, RADIUS ** 2 - z ** 2));
    const outline: Vector2[] = [];
    // Along each end the saw went nearly straight, a little off the oval.
    for (const side of [1, -1]) {
      const off = (random() - 0.5) * 0.05;
      const [first, last] = side > 0 ? [from, to] : [to, from];
      for (let step = 0; step <= 12; step++) {
        const z = first + ((last - first) * step) / 12;
        const chord = reach(first) + ((reach(last) - reach(first)) * step) / 12;
        const outer = i === 0 || i === PLANKS.length - 1;
        const x = outer ? reach(z) : reach(z) * 0.35 + chord * 0.65;
        const waver = Math.sin(z * 19 + side + i) * 0.007 + Math.sin(z * 43 + i * 2) * 0.004;
        outline.push(new Vector2(side * Math.max(0, x + off + waver), z));
      }
    }
    // The first and last planks also have a long curved side, which the steps above are too coarse for.
    if (i === 0 || i === PLANKS.length - 1) {
      const inner = i === 0 ? to : from;
      const sign = i === 0 ? -1 : 1;
      const turn = Math.acos(Math.abs(inner) / RADIUS);
      outline.length = 0;
      for (let step = 0; step <= 56; step++) {
        const angle = turn * (1 - step / 28) * -sign;
        const waver = Math.sin(angle * 21 + i) * 0.008 + Math.sin(angle * 9 + 2) * 0.014 + Math.sin(angle * 47) * 0.004;
        outline.push(new Vector2(Math.sin(angle) * (RADIUS + waver), sign * Math.max(Math.abs(inner), Math.cos(angle) * (RADIUS + waver))));
      }
    }
    const [bevel, lift] = [0.034, -random() * 0.012];
    const plank = new ExtrudeGeometry(new Shape(outline), { depth: THICKNESS - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3 });
    plank.rotateX(Math.PI / 2).translate(0, lift - bevel, 0);
    const smooth = toCreasedNormals(plank, 0.75);
    const look = [middle, i + width / 2, random() * 0.9, random()];
    smooth.setAttribute('aPlank', new Float32BufferAttribute(Array.from({ length: smooth.getAttribute('position').count }, () => look).flat(), 4));
    return smooth;
  });
  return mergeGeometries(planks);
}

/** Where the dock's boards rest on beams, and are nailed to them. The first is by the water. */
const BEAMS = [-6, -3.35, -0.7, 1.95, 4.6, 7.25];
const DOCK = { halfWidth: DECK.right, start: DECK.back, end: DECK.front, pitch: 0.375 };

/** A round pile, its top at height 0, with texture coordinates like a hewn beam's. */
function pileShape(): BufferGeometry {
  const shape = new CylinderGeometry(0.105, 0.125, 1.5, 14).translate(0, -0.75, 0);
  const [at, normal, map] = [shape.getAttribute('position'), shape.getAttribute('normal'), shape.getAttribute('uv')];
  for (let i = 0; i < map.count; i++) {
    if (normal.getY(i) > 0.9) map.setXY(i, SAWN * 1.5 + at.getX(i), at.getZ(i));
    else map.setXY(i, at.getY(i), map.getX(i) * 0.6 - 0.3);
  }
  return shape;
}

/** The dock: separate weathered boards laid side by side, and the piles that stand in the lake. */
function makeDock(renderer: WebGPURenderer, wood: MeshStandardNodeMaterial, shade: Float): { boards: InstancedMesh; piles: InstancedMesh; solids: Solid[] } {
  const random = seededRandom(2);
  const places: Matrix4[] = [];
  const looks: number[] = [];
  const span = new Vector2(8, 3);
  const rows = Math.round((DOCK.halfWidth * 2) / DOCK.pitch);
  for (let row = 0; row < rows; row++) {
    // Neighbours are joined over different beams, and none ends quite in line with the next.
    const joints = BEAMS.filter((_, i) => i > 0 && i % 2 === row % 2);
    const ends = [DOCK.start - random() ** 1.7 * 0.25, ...joints, DOCK.end];
    const lift = random();
    for (let i = 1; i < ends.length; i++) {
      const [from, to] = [ends[i - 1]!, ends[i]!];
      const place = new Matrix4().makeRotationY((random() - 0.5) * 0.003);
      place.setPosition(-DOCK.halfWidth + (row + 0.5) * DOCK.pitch, -0.002 - ((lift + random()) / 2) * 0.016, (from + to) / 2);
      places.push(place.scale(new Vector3(0.92 + random() * 0.045, 1, to - from - 0.012)));
      // Which board of the texture, how far along it, its tone, and its place in the row.
      looks.push(Math.floor(random() * 8), -span.x / 2 - from + random() * (span.x - to + from), random(), row);
    }
  }

  // One board: thick, with its long edges worn round. Its length runs along z, from -0.5 to 0.5.
  const half = DOCK.pitch / 2;
  const side = [[0.014, -0.075], [0, -0.06], [0, -0.026], [0.007, -0.009], [0.022, 0]] as const;
  const outline = [...side.map(([x, y]) => new Vector2(half - x, y)), ...side.map(([x, y]) => new Vector2(x - half, y)).reverse()];
  const shape = new ExtrudeGeometry(new Shape(outline), { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
  shape.setAttribute('aLook', new InstancedBufferAttribute(new Float32Array(looks), 4));

  const look = attribute('aLook', 'vec4');
  const across = positionGeometry.x.div(DOCK.pitch);
  const at = vec2(positionWorld.z.add(look.y), look.x.add(across.mul(0.86)).add(0.5).mul(DOCK.pitch).sub(span.y / 2));
  const { material, sample } = woodMaterial(bakeWood(renderer, span, DOCK.pitch), at, 0.92);

  // Silvered by the weather next to the oiled table, so the table stays the warm thing in the frame.
  const grey = vec3(0.62, 0.86, 1.05).mul(luminance(sample.rgb).mul(0.62).add(0.014));
  const bare = mix(sample.rgb.mul(0.42), grey, look.z.mul(0.2).add(0.8));
  const tone = look.z.mul(5).fract().mul(0.45).add(0.72);
  // Nailed in pairs over each beam, with a little rust run into the grain.
  const beam = positionWorld.z.sub(BEAMS[0]!).div(2.65);
  const nearest = beam.round();
  const jointed = look.w.mod(2).sub(nearest.mod(2)).abs().lessThan(0.5).select(float(0.05), float(0));
  const nail = vec2(positionGeometry.x.abs().sub(0.115), beam.sub(nearest).mul(2.65).abs().sub(jointed));
  const head = smoothstep(0.021, 0.014, nail.length());
  const rust = exp(nail.mul(vec2(60, 9)).length().negate()).mul(0.45);
  // Damp creeps in from the lake, and moss holds on along the edges of the wettest boards.
  const patchy = noise(positionWorld.xz.mul(vec2(0.11, 0.07))).r.sub(0.5);
  const lakeward = smoothstep(-4.7, -6.7, positionWorld.z.add(patchy.mul(3)));
  const lakeside = lakeward.max(smoothstep(7.2, 8.7, positionWorld.x.abs().add(patchy.mul(2))));
  const tuft = noise(positionWorld.xz.mul(0.62)).a;
  const byEdge = smoothstep(0.36, 0.5, across.abs());
  const moss = smoothstep(0.44, 0.58, tuft.add(byEdge.mul(0.2)).sub(lakeside.oneMinus().mul(0.4)));
  const gap = smoothstep(0.5, 0.45, across.abs()).mul(0.75).add(0.25);

  const nailed = mix(bare.mul(tone), vec3(0.012, 0.009, 0.008), head.mul(0.9).max(rust.mul(0.6)));
  const damp = nailed.mul(lakeside.mul(0.45).oneMinus());
  const board = mix(damp, vec3(0.026, 0.058, 0.014).mul(tuft.mul(1.6).add(0.3)), moss.mul(0.8)).mul(gap);
  material.colorNode = board;
  // A warm pool under each lantern, with the long shadows of whoever stands in it.
  let pool: Vec3 = vec3(0);
  let open: Float = float(1);
  for (const { position, brightness } of LANTERNS) {
    const way = vec3(position).sub(positionWorld);
    const past = pastBodies(positionWorld, vec3(position));
    const reach = float(brightness).div(way.dot(way).mul(way.dot(way)).mul(0.0022).add(1));
    pool = pool.add(vec3(1, 0.5, 0.25).mul(reach.mul(past).mul(way.normalize().y.mul(0.8).add(0.2))));
    open = open.mul(mix(1, past, reach.mul(0.75)));
  }
  // Shadow on the finished light rather than the color, or the lamp's sheen would still show in it.
  const dimmed = output.rgb.add(nightLift(output.rgb).mul(0.7)).mul(shade).mul(open);
  material.outputNode = vec4(dimmed.add(board.mul(pool).mul(1.7)).mul(atFeet(positionWorld.xz)), output.a);
  const boards = new InstancedMesh(shape, material, places.length);
  places.forEach((place, i) => boards.setMatrixAt(i, place));

  // Piles stand in the lake just outside the boards, each driven in and sawn off a little differently.
  const spots = [-7.4, -5.2, -3.05, -0.95, 1.2, 3.3, 5.5, 7.3].map((x) => [x + (random() - 0.5) * 0.3, DOCK.start - 0.42] as const);
  for (const z of [-5.6, -2.6, 0.5, 3.6]) {
    for (const edge of [-1, 1]) spots.push([edge * (DOCK.halfWidth + 0.15), z + random() * 0.5]);
  }
  const piles = new InstancedMesh(pileShape(), wood, spots.length);
  const lean = new Euler();
  const solids: Solid[] = [];
  spots.forEach(([x, z], i) => {
    lean.set((random() - 0.5) * 0.07, random() * 6.28, (random() - 0.5) * 0.07);
    const place = new Matrix4().makeRotationFromEuler(lean).setPosition(x, 0.1 + random() ** 1.5 * 0.34, z);
    const size = 0.9 + random() * 0.3;
    piles.setMatrixAt(i, place.scale(new Vector3().setScalar(size)));
    solids.push({ x, z, radius: 0.115 * size, bottom: -1.2, top: place.elements[13]! });
  });
  return { boards, piles, solids };
}

export interface Furniture {
  group: Group;
  /** The table's wood stained dark. A shape's texture coordinates give the distance along the grain and across it. */
  darkWood: MeshStandardNodeMaterial;
  /** The table's own parts. The apron is the frame of beams that holds the legs together. */
  table: { top: Mesh; apron: Mesh; legs: InstancedMesh };
  /** The dock's piles. */
  piles: Solid[];
  arrange(layout: Layout): void;
}

export function makeFurniture(renderer: WebGPURenderer, camera: PerspectiveCamera): Furniture {
  const group = new Group();
  /** Half the table's width and depth. */
  const size = uniform(new Vector2());

  const tableWood = bakeWood(renderer, new Vector2(14, 6), 0.75);
  const darkWood = timber(tableWood, 0.45);
  // Each plank is cut from its own board. The grain carries on down the edge.
  const plank = attribute('aPlank', 'vec4');
  const offMiddle = positionWorld.z.sub(plank.x.mul(size.y).div(RADIUS));
  const across = offMiddle.add(TABLE_TOP - 0.05).sub(positionWorld.y.min(TABLE_TOP - 0.05)).clamp(-0.36, 0.36);
  const alongTop = vec2(positionWorld.x.add(plank.z), plank.y.floor().add(0.5).mul(0.75).sub(3).add(across));
  // Rough, dry wood: the lanterns light it without shining in it.
  const { material: tableMaterial, sample: grain } = woodMaterial(tableWood, alongTop, 0.92);

  // Faded by sun and rain in patches, darker where it has been handled least.
  const faded = smoothstep(0.35, 0.68, noise(positionWorld.xz.mul(vec2(0.035, 0.11)).add(plank.w)).r);
  const silver = vec3(1, 0.84, 0.66).mul(luminance(grain.rgb).mul(0.95).add(0.02));
  const planed = mix(grain.rgb.mul(vec3(0.92, 0.95, 1)), silver, faded.mul(0.5).add(0.3)).mul(plank.w.mul(0.62).add(0.7));
  // Edges worn down, with years of dirt in the gaps.
  const toSeam = plank.y.fract().mul(size.y).div(RADIUS).sub(offMiddle.abs());
  const seam = smoothstep(0.012, 0.075, toSeam).mul(0.62).add(0.38);
  // Splits run in from the ends, where the wood dries first.
  const reach = size.x.mul(plank.x.div(RADIUS).pow(2).oneMinus().max(0).sqrt());
  const fromEnd = reach.sub(positionWorld.x.abs());
  const leftOrRight = positionWorld.x.sign().mul(1.7).add(plank.w.mul(9));
  const wander = noise(vec2(positionWorld.x.mul(0.21), plank.w)).r.sub(0.5).mul(0.12);
  const checkAt = (offset: number): Float => offMiddle.add(wander).sub(leftOrRight.add(offset).sin().mul(0.2)).abs();
  const opening = (length: number): Float => fromEnd.div(length).oneMinus().clamp(0, 1).mul(0.013);
  const check = smoothstep(0.006, -0.002, checkAt(0).sub(opening(0.9)).min(checkAt(2.4).sub(opening(0.55)))).mul(smoothstep(0.95, 0.8, fromEnd));
  // Iron nails, two to a plank, hold the top to the beams below. Rust has run into the grain round them.
  const nail = vec2(positionWorld.x.abs().sub(size.x.mul(STANCE.x)), offMiddle.abs().sub(0.16));
  const nailHead = smoothstep(0.036, 0.028, nail.length());
  const rust = exp(nail.mul(vec2(5, 22)).length().negate()).mul(0.6);
  const ironed = mix(planed.mul(rust.oneMinus()), vec3(0.022, 0.018, 0.017).add(smoothstep(0.03, 0, nail.add(0.01).length()).mul(0.03)), nailHead);
  // Sawn ends show the tree's rings, and the rubbed corner between is paler.
  const sawn = smoothstep(0.55, 0.85, normalWorldGeometry.x.abs());
  const rings = vec2(offMiddle.add(plank.w.sub(0.5).mul(0.3)), positionWorld.y.sub(TABLE_TOP + 0.25)).length().add(grain.r.mul(0.03)).mul(95).sin().mul(0.24).add(0.8);
  const corner = smoothstep(0.98, 0.8, normalWorldGeometry.y).mul(smoothstep(0.2, 0.6, normalWorldGeometry.y));
  const wooden = mix(ironed, vec3(0.2, 0.128, 0.078).mul(rings), sawn).mul(corner.mul(0.4).add(1)).mul(seam).mul(check.mul(0.85).oneMinus());
  tableMaterial.colorNode = wooden;

  // A faint, blurred glow of the cards and fireworks on the wood, broken up by the grain.
  const mirror = reflector({ resolutionScale: 0.5, bounces: false, generateMipmaps: true });
  mirror.target.rotation.x = -Math.PI / 2;
  mirror.target.position.y = TABLE_TOP;
  mirror.reflector.getVirtualCamera(camera).layers.set(ON_TABLE);
  const wobble = vec2(grain.r.sub(0.12).mul(0.07), grain.a.sub(0.9).mul(0.06));
  const polish = normalize(cameraPosition.sub(positionWorld)).y.oneMinus().pow(3).mul(0.13).add(0.015).mul(grain.a);
  const facingUp = smoothstep(0.9, 0.99, normalWorldGeometry.y);
  const reflected = mirror.sample(screenUV.flipX().add(wobble)).level(float(3)).rgb;
  tableMaterial.emissiveNode = reflected.mul(polish).mul(facingUp).add(sideLight(wooden).mul(facingUp.oneMinus()));
  group.add(mirror.target);

  const top = new Mesh(topShape(), tableMaterial);
  top.position.y = TABLE_TOP;
  top.name = 'tabletop';
  const bareWood = timber(tableWood, 0.9);
  const legs = new InstancedMesh(legShape(), bareWood, 4);
  legs.name = 'legs';
  legs.frustumCulled = false;
  const apron = new Mesh(new BufferGeometry(), bareWood);
  apron.name = 'apron';
  group.add(top, apron, legs);

  // Boards run away from the viewer, leading the eye out to the water. Little light reaches under the table.
  const underTable = smoothstep(0.45, 1.35, positionWorld.xz.div(size).length()).mul(0.88).add(0.12);
  // Darkest close round the feet, so that they stand on the dock.
  const foot = positionWorld.xz.abs().sub(size.mul(vec2(STANCE.x, STANCE.z))).abs().sub(vec2(0.17, 0.15)).max(0).length();
  const contact = smoothstep(-0.05, 0.4, foot).mul(0.85).add(0.15);
  const { boards, piles, solids } = makeDock(renderer, timber(tableWood, 0.36), underTable.mul(contact));
  group.add(boards, piles);

  for (const mesh of group.children) mesh.receiveShadow = mesh.castShadow = true;
  boards.castShadow = false;
  // Hidden from the lake's low viewpoint, or too dark to matter in it.
  for (const mesh of [top, apron, legs, boards]) mesh.layers.set(UNREFLECTED);
  return {
    group,
    darkWood,
    table: { top, apron, legs },
    piles: solids,
    arrange({ table }) {
      size.value.set(table.x, table.z);
      top.scale.set(table.x / RADIUS, 1, table.z / RADIUS);
      apron.geometry.dispose();
      apron.geometry = frameShape(table);
      for (let i = 0; i < 4; i++) {
        const [x, z] = [i % 2 ? 1 : -1, i < 2 ? 1 : -1];
        const place = new Matrix4().makeRotationY(z > 0 ? 0 : Math.PI);
        legs.setMatrixAt(i, place.setPosition(x * table.x * STANCE.x, 0, z * table.z * STANCE.z));
      }
      legs.instanceMatrix.needsUpdate = true;
    },
  };
}
