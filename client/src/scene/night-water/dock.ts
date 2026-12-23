import {
  type BufferGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  type MeshStandardNodeMaterial,
  Shape,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { attribute, exp, float, luminance, mix, output, positionGeometry, positionWorld, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import { atFeet, pastBodies } from '../animal-light';
import { type Float, noise, seededRandom, type Solid, UNREFLECTED, type Vec3 } from '../shared';
import { bakeWood, SAWN, woodMaterial } from '../wood';
import { DECK, LANTERNS, nightLift } from './lake';

/** Where the dock's boards rest on beams, and are nailed to them. The first is by the water. */
const BEAMS = [-6, -3.35, -0.7, 1.95, 4.6, 7.25];
/** How far apart the boards are, and the area that they cover. */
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

export interface Dock {
  boards: InstancedMesh;
  piles: InstancedMesh;
  /** Where the piles stand. */
  posts: Solid[];
}

/**
 * The dock: separate weathered boards laid side by side, and the piles that stand in the lake.
 * `shade` is how much light gets past the table.
 */
export function makeDock(renderer: WebGPURenderer, wood: MeshStandardNodeMaterial, shade: Float): Dock {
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
  const posts: Solid[] = [];
  spots.forEach(([x, z], i) => {
    lean.set((random() - 0.5) * 0.07, random() * 6.28, (random() - 0.5) * 0.07);
    const place = new Matrix4().makeRotationFromEuler(lean).setPosition(x, 0.1 + random() ** 1.5 * 0.34, z);
    const size = 0.9 + random() * 0.3;
    piles.setMatrixAt(i, place.scale(new Vector3().setScalar(size)));
    posts.push({ x, z, radius: 0.115 * size, bottom: -1.2, top: place.elements[13]! });
  });
  // The dock lies too low to cast a shadow on anything, and out of sight of the lake's low viewpoint.
  boards.receiveShadow = piles.receiveShadow = piles.castShadow = true;
  boards.layers.set(UNREFLECTED);
  return { boards, piles, posts };
}
