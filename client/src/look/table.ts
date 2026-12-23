import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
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
import { type Float, LANTERNS, noise, ON_TABLE, seededRandom, UNREFLECTED, type Vec2, type Vec3 } from './shared';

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
function bakeWood(renderer: WebGPURenderer, span: Vector2, boardWidth: number): Boards {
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
function woodMaterial({ map, span }: Boards, at: Vec2, roughness: number) {
  const material = new MeshStandardNodeMaterial();
  const sample = texture(map, at.div(vec2(span)).add(0.5));
  material.roughnessNode = float(roughness).add(sample.a.oneMinus().mul(0.4)).add(sample.r.mul(0.25)).min(1);
  material.normalNode = bumpMap(sample.a, float(0.8));
  return { material, sample };
}

/** Marks a sawn end in a shape's texture coordinates, which otherwise run along and around it in world units. */
const SAWN = 100;

/** The table's wood for beams, legs and blocks, with its grain along their length. */
function timber(boards: Boards, stain: number): MeshStandardNodeMaterial {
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

export interface Furniture {
  group: Group;
  /** The table's wood stained dark. A shape's texture coordinates give the distance along the grain and across it. */
  darkWood: MeshStandardNodeMaterial;
  /** The table's own parts. The apron is the frame of beams that holds the legs together. */
  table: { top: Mesh; apron: Mesh; legs: InstancedMesh };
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

  // Boards run away from the viewer, leading the eye out to the water.
  const { material: deckMaterial, sample: boards } = woodMaterial(bakeWood(renderer, new Vector2(16, 6), 0.375), positionWorld.zx, 0.62);
  // Weathered grey next to the oiled table, so the table stays the warm thing in the frame.
  const planks = boards.rgb.mul(0.5);
  const underTable = smoothstep(0.45, 1.35, positionWorld.xz.div(size).length());
  // Darkest close round the feet, so that they stand on the dock.
  const foot = positionWorld.xz.abs().sub(size.mul(vec2(STANCE.x, STANCE.z))).abs().sub(vec2(0.17, 0.15)).max(0).length();
  const contact = smoothstep(-0.05, 0.4, foot).mul(0.85).add(0.15);
  deckMaterial.colorNode = mix(planks, vec3(0.62, 0.72, 0.8).mul(luminance(planks).mul(0.65).add(0.045)), 0.95).mul(underTable.mul(0.88).add(0.12));
  // On the finished light rather than the color, or the lamp's sheen would still show in it.
  deckMaterial.outputNode = vec4(output.rgb.mul(contact), output.a);
  const deck = new Mesh(new BoxGeometry(17, 0.16, 15.9), deckMaterial);
  deck.position.set(0, -0.08, 3.05);
  group.add(deck);

  const random = seededRandom(2);
  const piles = new InstancedMesh(new CylinderGeometry(0.11, 0.12, 1.4, 16), darkWood, 9);
  for (let i = 0; i < 9; i++) piles.setMatrixAt(i, new Matrix4().makeTranslation(-8 + i * 2 + random() * 0.05, -0.72, -4.7));
  group.add(piles);

  // A post and arm for each lantern.
  const posts: Mesh[] = [];
  for (const { position, radius } of LANTERNS) {
    const side = Math.sign(position.x);
    const armHeight = position.y + radius * 2.68;
    const postX = position.x + side * 1.15;
    const post = new Mesh(new BoxGeometry(0.17, armHeight + 0.45, 0.17), darkWood);
    post.position.set(postX, (armHeight + 0.45) / 2, position.z);
    const arm = new Mesh(new BoxGeometry(1.75, 0.12, 0.12), darkWood);
    arm.position.set(position.x + side * 0.45, armHeight + 0.05, position.z);
    const brace = new Mesh(new BoxGeometry(0.75, 0.075, 0.075), darkWood);
    brace.position.set(postX - side * 0.27, armHeight - 0.24, position.z);
    brace.rotation.z = side * 0.8;
    group.add(post, arm, brace);
    posts.push(post, arm, brace);
  }

  for (const mesh of group.children) mesh.receiveShadow = mesh.castShadow = true;
  // The overhead light's shadow map barely reaches the posts and would cut them in half.
  for (const mesh of posts) mesh.receiveShadow = mesh.castShadow = false;
  // Hidden from the lake's low viewpoint, or too dark to matter in it.
  for (const mesh of [top, apron, legs, deck]) mesh.layers.set(UNREFLECTED);
  return {
    group,
    darkWood,
    table: { top, apron, legs },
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
