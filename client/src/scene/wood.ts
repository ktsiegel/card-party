import {
  BufferGeometry,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshStandardNodeMaterial,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  type Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { bumpMap, float, hash, mix, mx_noise_float, normalWorldGeometry, smoothstep, step, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { drawOnce } from '../shaders';
import { type Float, seededRandom, type Vec2, type Vec3 } from './shared';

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

export interface Boards {
  map: Texture;
  /** World size covered by one texture, along the grain and across it. */
  span: Vector2;
}

/**
 * Draws the boards into a texture once, so the grain is filtered smoothly and costs little per frame. Eight
 * bits a channel are enough for the wood's dark colors only because they are stored as sRGB.
 */
export function bakeWood(renderer: WebGPURenderer, span: Vector2, boardWidth: number): Boards {
  const target = new RenderTarget(2048, 2048, { colorSpace: SRGBColorSpace, generateMipmaps: true, depthBuffer: false });
  const map = target.texture;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 8;
  const material = new NodeMaterial();
  material.fragmentNode = wood(uv().sub(0.5).mul(vec2(span)), boardWidth);
  const quad = new QuadMesh(material);
  void drawOnce(() => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(previous);
  }).then(() => material.dispose());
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
export const SAWN = 100;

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
export const sideLight = (color: Vec3): Vec3 => color.mul(vec3(0.44, 0.31, 0.22)).mul(normalWorldGeometry.y.abs().oneMinus().max(0.12));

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
