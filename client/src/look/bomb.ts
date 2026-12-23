import {
  AdditiveBlending,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type Object3D,
  PlaneGeometry,
  PointLight,
  Quaternion,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteNodeMaterial,
  TubeGeometry,
  Vector2,
  Vector3,
  Vector4,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  exp,
  float,
  mix,
  normalize,
  normalView,
  normalGeometry,
  normalWorldGeometry,
  overrideNodes,
  positionGeometry,
  positionViewDirection,
  positionWorld,
  smoothstep,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { Block, Debris, fitShape, floor, GRAVITY, STEP, upright } from './debris';
import { flash, type Float, noise, ON_TABLE, seededRandom, type Solid, time, UNREFLECTED, type Vec3 } from './shared';
import { SUIT_NAMES, SUITS } from './suits';

export const STRIKES = 3;
/** How much of the fuse is left after 0, 1, 2 and 3 wrong cards. The last bit is inside the collar. */
const FUSE = [1, 0.4, 0.15, 0.04];
/** Seconds for the fuse to burn to its next length, and for the bomb to swell before it goes off. */
const BURN = 1;
const BEAT = 0.75;
/** Seconds after the blast until the last ember is out and nothing moves any more. The smoke clears in five. */
const SETTLED = 9;

/** What the pieces come down on. */
export interface Landing {
  /** The height of the water. */
  water: number;
  /** The edges of a deck at height 0. Without one, everything falls in the water. */
  deck?: { left: number; right: number; back: number; front: number };
  /** Upright things that never move. */
  posts: Solid[];
  /** Rocks a piece that floats, for as long as it lies there. */
  rock?: (middle: Vector3, turn: Quaternion) => void;
}

export interface BombOptions {
  /** The parts of the table, tabletop first. They are swapped for broken pieces. The top's planks are told apart by `aPlank`. */
  table: Mesh[];
  /** Its planks end square, and not along an oval. */
  square?: boolean;
  /** Whatever else the blast throws about, on its own or in groups. Labels on it disappear. */
  loose: Object3D[];
  /** The animals round the table, which the pieces go round. */
  animals: () => Solid[];
  landing: Landing;
  /** True to fade to the wrecked table, without shaking or flying pieces. */
  still: () => boolean;
  onExplode?: () => void;
  onReset?: () => void;
}

export interface Bomb {
  group: Group;
  readonly strikes: number;
  readonly exploded: boolean;
  /** The wreck, once the third wrong card is played. */
  readonly debris: Debris | undefined;
  /** How far the blast shakes the camera at the moment. */
  readonly shake: Vector3;
  /** Stands the bomb at a point on the table. `size` is its radius. */
  place(x: number, y: number, z: number, size: number): void;
  strike(): void;
  reset(): void;
  update(delta: number): void;
}

// ---- The bomb itself, built with radius 1.

/** Up out of the collar, over in an arch, then once round in a loop that faces the camera. */
const fuseCurve = new CatmullRomCurve3([
  ...[[0, 1.05, 0], [0.03, 1.48, 0], [0.27, 1.84, 0.02], [0.66, 1.84, 0.12], [0.95, 1.5, 0.3]].map(([x, y, z]) => new Vector3(x, y, z)),
  ...Array.from({ length: 9 }, (_, i) => {
    const angle = -2.2 + i * 0.77;
    const nearer = i * 0.045;
    return new Vector3(1.42 + Math.cos(angle) * 0.42, 1.42 + Math.sin(angle) * 0.32 + nearer, 0.35 - Math.sin(angle) * 0.28 + nearer);
  }),
  new Vector3(2.1, 1.52, 0.95),
]);
const FUSE_STEPS = 220;
const FUSE_SIDES = 10;

function makeBombBody() {
  const heat = uniform(0);
  const left = uniform(1);

  const iron = new MeshStandardNodeMaterial({ color: '#0d0f14', roughness: 0.42 });
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  // Night sky caught at the edge and one soft window of light, as on polished cast iron.
  const sheen = vec3(0.06, 0.1, 0.17).mul(facing.oneMinus().pow(3));
  const spot = smoothstep(0.9, 1, normalView.dot(vec3(-0.45, 0.58, 0.68))).pow(2).mul(0.3);
  const pitted = noise(positionGeometry.xy.mul(0.7)).r.sub(0.5);
  iron.roughnessNode = pitted.mul(0.35).add(0.42);
  iron.emissiveNode = sheen.add(vec3(1, 0.8, 0.58).mul(spot)).add(vec3(0.95, 0.1, 0.012).mul(heat).mul(facing.pow(2.5)));
  const ball = new Mesh(new SphereGeometry(1, 48, 32), iron);

  const brass = new MeshStandardNodeMaterial({ color: '#8a5a22', roughness: 0.45, metalness: 0.35, emissive: '#3a1f08', emissiveIntensity: 0.5 });
  const profile = [[0, 0.9], [0.36, 0.9], [0.4, 0.96], [0.4, 1.02], [0.33, 1.05], [0.3, 1.16], [0.35, 1.2], [0.35, 1.27], [0.3, 1.3], [0.17, 1.3], [0.15, 1.2], [0, 1.2]];
  const collar = new Mesh(new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 40), brass);

  // Cream and red strands plaited round each other, charred just behind the flame.
  const cord = new MeshStandardNodeMaterial({ roughness: 0.9 });
  const along = uv().x.mul(38);
  const strand = (turn: number) => along.add(uv().y.mul(turn)).fract().sub(0.5).abs().mul(2);
  const [over, under] = [strand(2), strand(-2)];
  const plait = mix(vec3(0.95, 0.8, 0.55), vec3(0.6, 0.05, 0.02), smoothstep(0.68, 0.76, under)).mul(smoothstep(0, 0.45, over).mul(0.65).add(0.35));
  const behind = left.sub(uv().x);
  cord.colorNode = mix(vec3(0.012), plait, smoothstep(0.012, 0.045, behind));
  cord.emissiveNode = plait.mul(0.16).add(vec3(2, 0.45, 0.05).mul(smoothstep(0.014, 0, behind)));
  const fuse = new Mesh(new TubeGeometry(fuseCurve, FUSE_STEPS, 0.115, FUSE_SIDES), cord);

  // Leaning a little to the side the fuse curls, as if it had rolled there.
  const tilted = new Group();
  tilted.position.y = 1;
  tilted.rotation.set(0.24, 0, -0.2);
  tilted.add(ball, collar, fuse);
  for (const mesh of [ball, collar, fuse]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.layers.set(UNREFLECTED);
    mesh.layers.enable(ON_TABLE);
  }
  // Settles it on the wood, where its own shadow is faint.
  const shadeMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  shadeMaterial.colorNode = vec4(vec3(0), smoothstep(1, 0.15, positionGeometry.xz.length()).mul(0.75));
  const shade = new Mesh(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), shadeMaterial);
  shade.position.y = 0.012;
  shade.layers.set(UNREFLECTED);
  const body = new Group();
  body.add(tilted, shade);
  return {
    body,
    collar,
    heat,
    /** Cuts the fuse to a fraction of its length and puts `tip` at its burning end. */
    cut(length: number, tip: Vector3): void {
      left.value = length;
      fuse.geometry.setDrawRange(0, Math.round(length * FUSE_STEPS) * FUSE_SIDES * 6);
      fuse.updateWorldMatrix(true, false);
      fuse.localToWorld(fuseCurve.getPointAt(length, tip));
    },
  };
}

// ---- Sparks and smoke. Each follows from its age alone, so the GPU works out all the movement.

/** Instances of one quad with three vec4 attributes each. */
function makeSwarm(count: number, material: MeshBasicNodeMaterial) {
  const quad = new PlaneGeometry(2, 2);
  const geometry = new InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.instanceCount = count;
  const parts = ['aFrom', 'aMove', 'aLook'].map((name) => {
    const part = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    geometry.setAttribute(name, part);
    return part;
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    /** `from` and `move` are a position and velocity followed by birth and life in seconds. */
    set(i: number, from: number[], move: number[], look: number[]): void {
      [from, move, look].forEach((values, part) => parts[part]!.set(values, i * 4));
      for (const part of parts) part.needsUpdate = true;
    },
  };
}

const [aFrom, aMove, aLook] = [attribute('aFrom', 'vec4'), attribute('aMove', 'vec4'), attribute('aLook', 'vec4')];

/** Short streaks falling in an arc. Look: color, then width. Those over a deck skip on it once and glow out there. */
function makeSparks(count: number, elapsed: Float, origin: Vec3, strength: Float, deck?: Landing['deck']) {
  const [drag, fall] = [1.6, 3];
  const at = (t: Float): Vec3 => {
    const travel = exp(t.mul(-drag)).oneMinus().div(drag);
    const there = origin.add(aFrom.xyz).add(aMove.xyz.mul(strength).mul(travel)).sub(vec3(0, t.mul(t).mul(fall), 0));
    if (!deck) return there;
    // Close enough to where it meets the deck, taking the way down as a plain fall.
    const speed = aMove.y.mul(0.62);
    const down = speed.add(speed.mul(speed).add(aFrom.y.mul(fall * 4)).max(0).sqrt()).div(fall * 2);
    const since = t.sub(down);
    const hop = since.mul(down.mul(fall * 2).sub(speed).mul(0.36)).sub(since.mul(since).mul(fall)).max(0).add(0.03);
    const early = aFrom.y.add(speed.mul(t)).sub(t.mul(t).mul(fall)).max(0.03);
    const height = since.lessThan(0).select(early, there.x.greaterThan(deck.left).and(there.x.lessThan(deck.right)).and(there.z.greaterThan(deck.back)).select(hop, since.mul(-4)));
    return vec3(there.x, height, there.z);
  };
  const tail = positionGeometry.x.mul(0.5).add(0.5);
  const alive = elapsed.greaterThan(0).and(elapsed.lessThan(aMove.w));
  const here = at(elapsed.sub(tail.mul(0.05)).max(0));
  const toCamera = cameraPosition.sub(here);
  const side = normalize(at(elapsed.add(0.02)).sub(here).cross(toCamera).add(vec3(0.00001, 0, 0)));
  const width = aLook.w.max(toCamera.length().mul(0.0011));
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  // One that lies still is drawn as a dot rather than a streak.
  const dot = deck ? vec3(0, positionGeometry.x, 0).mul(width) : vec3(0);
  material.positionNode = here.add(side.mul(positionGeometry.y).mul(width).add(dot).mul(alive.select(float(1), float(0))));
  const spent = elapsed.div(aMove.w).clamp(0, 1);
  const fade = varying(spent.oneMinus().sqrt().mul(tail.oneMinus()));
  const cooling = deck ? mix(vec3(1), vec3(1, 0.42, 0.16), varying(spent)) : vec3(1);
  material.colorNode = varying(aLook.xyz).mul(cooling).mul(fade).mul(varying(positionGeometry.y).abs().oneMinus()).mul(2.2);
  return makeSwarm(count, material);
}

/** How many animals the smoke can wrap itself softly round. */
const SOFT = 6;

/**
 * Fire and smoke. Look: radius, heat (1 starts as a fireball, 0 is plain smoke), paleness, seed.
 *
 * Every puff takes its lumps from the same cloud in the air around it, so that they run together
 * into one mass instead of showing as separate balls.
 */
function makePuffs(count: number, elapsed: Float, glow: Float, core: Vec3, ground = 0, solids: Node<'vec4'>[] = []) {
  const t = elapsed.max(0);
  const spent = t.div(aMove.w).clamp(0, 1);
  const alive = elapsed.greaterThan(0).and(elapsed.lessThan(aMove.w));
  // Thrown out fast, soon slowed by the air, then rolling up and away on the breeze. Hot ones climb faster.
  const climb = aLook.y.mul(0.55).add(0.32);
  const here = aFrom.xyz.add(aMove.xyz.mul(exp(t.mul(-4)).oneMinus().div(4))).add(vec3(0.16, climb, -0.04).mul(t));
  const radius = aLook.x.mul(exp(t.mul(-7)).mul(0.75).oneMinus().add(spent.mul(0.7))).mul(alive.select(float(1), float(0)));
  const toCamera = normalize(cameraPosition.sub(here));
  const right = normalize(vec3(0, 1, 0).cross(toCamera));
  const upward = toCamera.cross(right);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = here.add(right.mul(positionGeometry.x).add(upward.mul(positionGeometry.y)).mul(radius));

  const [age, life, heat, pale, seed] = [varying(t), varying(spent), varying(aLook.y), varying(aLook.z), varying(aLook.w)];
  const at = varying(positionGeometry.xy);
  const reach = at.length();
  const p = positionWorld;
  const air = vec2(p.x.sub(p.z.mul(0.3)), p.y.add(p.z.mul(0.5)).sub(age.mul(0.5))).mul(0.1).add(seed.mul(0.05));
  const large = noise(air);
  const small = noise(air.mul(2.9).add(large.gb.mul(0.035)).add(vec2(0, age.mul(-0.03))));
  const lumps = large.r.mul(0.62).add(small.r.mul(0.38)).sub(0.5);
  const body = smoothstep(1, 0.05, reach).add(lumps.mul(2.3)).sub(life.mul(life).mul(0.75));
  // Thins out where it meets the deck and the animals, which would cut it off sharply.
  let clear: Float = smoothstep(ground - 0.05, ground + 0.55, p.y);
  for (const solid of solids) clear = clear.mul(smoothstep(-0.1, 0.55, p.xz.sub(solid.xy).length().sub(solid.z).max(p.y.sub(solid.w))));
  const density = smoothstep(0.12, 0.72, body).mul(smoothstep(1, 0.75, reach)).mul(clear);

  // Lit from the lamp overhead, and from the fire inside for as long as it burns.
  const facing = normalize(vec3(at.mul(0.55).sub(large.gb.mul(0.42)).sub(small.gb.mul(0.34)), 0.62));
  const lamp = facing.dot(vec3(-0.29, 0.78, 0.55)).mul(0.5).add(0.5).clamp(0, 1).pow(1.6);
  const toCore = varying(vec2(core.sub(here).dot(right), core.sub(here).dot(upward)));
  const distance = toCore.length();
  const inside = facing.xy.dot(toCore.div(distance.add(0.4))).mul(0.6).add(0.5).clamp(0, 1).mul(exp(distance.mul(-0.42))).mul(glow);
  const soot = mix(vec3(0.012, 0.011, 0.014), vec3(0.2, 0.155, 0.135), lamp).mul(pale.mul(1.5).add(0.75));
  const smoke = soot.add(vec3(1.5, 0.42, 0.08).mul(inside));

  // Hottest at its core, breaking up into dark soot from the outside.
  const warmth = heat.mul(exp(age.mul(-1.9)).mul(1.5)).add(lumps.mul(1.5)).sub(reach.mul(0.42)).mul(smoothstep(0, 0.22, heat.mul(exp(age.mul(-1.6)))));
  const flame = mix(mix(vec3(0.34, 0.022, 0.004), vec3(1.25, 0.27, 0.025), smoothstep(0.1, 0.42, warmth)), vec3(1.6, 1.02, 0.42), smoothstep(0.45, 0.95, warmth));
  const burning = smoothstep(0.03, 0.3, warmth);
  const thick = mix(0.6, 0.95, smoothstep(0, 0.3, heat)).mul(smoothstep(1, 0.4, life));
  material.colorNode = vec4(mix(smoke, flame, burning), density.mul(thick));
  return makeSwarm(count, material);
}

/** Rings spreading over the lake where something fell in. From: position and birth. Move: size and life. */
function makeRings(count: number, elapsed: Float, brightness: number) {
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const t = elapsed.div(aMove.w).clamp(0, 1);
  const alive = elapsed.greaterThan(0).and(elapsed.lessThan(aMove.w)).select(float(1), float(0));
  const size = aMove.x.mul(t.sqrt().mul(0.9).add(0.1)).mul(alive);
  material.positionNode = aFrom.xyz.add(vec3(positionGeometry.x, 0, positionGeometry.y.negate()).mul(size));
  const reach = varying(positionGeometry.xy).length();
  const [grown, strength] = [varying(t), varying(aMove.y)];
  const waves = reach.mul(17).sub(grown.mul(6)).sin().mul(0.5).add(0.5).pow(4);
  material.colorNode = vec3(0.22, 0.3, 0.4).mul(brightness).mul(waves.mul(smoothstep(1, 0.7, reach)).mul(smoothstep(0.05, 0.3, reach)).mul(grown.oneMinus().pow(1.5)).mul(strength));
  return makeSwarm(count, material);
}

/** Soft shade on the deck beneath each piece. From: x, z, turn and darkness. Move: half length and width. */
function makeShades(count: number) {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const [c, s] = [aFrom.z.cos(), aFrom.z.sin()];
  const [x, z] = [positionGeometry.x.mul(aMove.x), positionGeometry.y.negate().mul(aMove.y)];
  material.positionNode = vec3(aFrom.x.add(x.mul(c)).add(z.mul(s)), 0.009, aFrom.y.sub(x.mul(s)).add(z.mul(c)));
  const at = varying(positionGeometry.xy).abs();
  material.colorNode = vec4(vec3(0.002, 0.0015, 0.001), smoothstep(1, 0.45, at.x).mul(smoothstep(1, 0.3, at.y)).mul(varying(aFrom.w)));
  return makeSwarm(count, material);
}

// ---- Breaking the table.

/** Snaps each plank of the top across in a few jagged places. Groups: faces, then edges. */
function breakTop(top: Mesh, square: boolean, random: () => number): BufferGeometry[] {
  top.geometry.computeBoundingBox();
  const { min, max } = top.geometry.boundingBox!;
  const position = top.geometry.getAttribute('position');
  const look = top.geometry.getAttribute('aPlank');
  const planks = new Map<number, { from: number; to: number; long: number; look: number[] }>();
  for (let i = 0; i < position.count; i++) {
    const plank = planks.get(look.getY(i)) ?? { from: Infinity, to: -Infinity, long: 0, look: [look.getX(i), look.getY(i), look.getZ(i), look.getW(i)] };
    plank.from = Math.min(plank.from, position.getZ(i));
    plank.to = Math.max(plank.to, position.getZ(i));
    plank.long = Math.max(plank.long, position.getX(i));
    planks.set(look.getY(i), plank);
  }
  const teeth = 6;
  return [...planks.values()].flatMap(({ from, to, long, look }, row) => {
    const depths = Array.from({ length: teeth + 1 }, (_, i) => from + ((to - from) * i) / teeth);
    const reach = depths.map((z) => square ? long : max.x * Math.sqrt(Math.max(0, 1 - (z / max.z) ** 2)));
    const longest = Math.max(...reach);
    const count = longest < max.x * 0.8 ? 3 : 4 + (row % 2);
    const breaks = Array.from({ length: count + 1 }, (_, i) => {
      if (i === 0 || i === count) return reach.map((x) => (i ? x : -x));
      const middle = ((i + (random() - 0.5) * 0.5) / count) * 2 - 1;
      return reach.map((limit, tooth) => Math.max(-limit, Math.min(limit, middle * longest + (random() * 0.05 + (tooth % 2) * 0.05) * max.x)));
    });
    return breaks.slice(1).map((right, i) => {
      const outline = [
        ...depths.map((z, j) => new Vector2(breaks[i]![j], z)),
        ...depths.map((z, j) => new Vector2(right[j], z)).reverse(),
      ].filter((point, j, all) => j === 0 || point.distanceTo(all[j - 1]!) > 0.001);
      const piece = new ExtrudeGeometry(new Shape(outline), { depth: max.y - min.y, bevelEnabled: false });
      piece.rotateX(Math.PI / 2).translate(0, max.y, 0);
      const { count: corners } = piece.getAttribute('position');
      return piece.setAttribute('aPlank', new BufferAttribute(new Float32Array(Array.from({ length: corners }, () => look).flat()), 4));
    });
  });
}

/** Takes a part made of several beams to pieces, and breaks any that cross the middle in two. */
function breakBase({ geometry }: Mesh): BufferGeometry[] {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = flat.getAttribute('position');
  // Corners at the same place belong to the same beam. Each points to another of its beam, and one to itself.
  const places = new Map<string, number>();
  const corners = Array.from({ length: position.count }, (_, i) => {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((at) => at.toFixed(4)).join();
    if (!places.has(key)) places.set(key, i);
    return places.get(key)!;
  });
  const beam = [...corners.keys()];
  const find = (i: number): number => {
    while (beam[i] !== i) i = beam[i] = beam[beam[i]!]!;
    return i;
  };
  for (let i = 0; i < corners.length; i += 3) for (const j of [i + 1, i + 2]) beam[find(corners[j]!)] = find(corners[i]!);
  const pieces = new Map<string, number[]>();
  for (let i = 0; i < corners.length; i += 3) {
    const right = position.getX(i) + position.getX(i + 1) + position.getX(i + 2) > 0;
    const key = `${find(corners[i]!)} ${right}`;
    if (!pieces.has(key)) pieces.set(key, []);
    pieces.get(key)!.push(i, i + 1, i + 2);
  }
  return [...pieces.values()].map((taken) => {
    const piece = new BufferGeometry();
    for (const [name, { itemSize, array }] of Object.entries(flat.attributes)) {
      const values = taken.flatMap((i) => [...array.slice(i * itemSize, (i + 1) * itemSize)]);
      piece.setAttribute(name, new BufferAttribute(new Float32Array(values), itemSize));
    }
    return piece;
  });
}

/** The tabletop's own wood, which keeps its grain as the pieces turn, and raw wood where it snapped. */
function brokenWood(top: Mesh, placed: Node<'mat4'>, blast: Vec3, age: Float): Material[] {
  const face = (top.material as MeshStandardNodeMaterial).clone();
  // Its shader asks where in the world the wood is and which way it faces. Answer as before the blast.
  const atRest = placed.mul(vec4(positionGeometry, 1)).xyz;
  const asBefore = new Map<Node, () => Node>([[positionWorld, () => atRest], [normalWorldGeometry, () => normalGeometry]]);
  for (const key of ['colorNode', 'roughnessNode', 'normalNode'] as const) {
    if (face[key]) face[key] = overrideNodes(asBefore, face[key]) as never;
  }
  // The polish reflects from where the table stood, so it goes.
  const grain = vec3((face.colorNode ?? vec3(0.2)) as Vec3);
  // Burnt black near the bomb, in patches, with embers that die down along the edge of the burn.
  const patches = noise(atRest.xz.mul(0.23).add(atRest.y.mul(0.4)));
  const fromBlast = atRest.xz.sub(blast.xz).length();
  const char = smoothstep(2.3, 0.7, fromBlast.add(patches.r.sub(0.5).mul(4)));
  const smoulder = smoothstep(0.12, 0.3, char).mul(smoothstep(0.62, 0.36, char)).mul(smoothstep(0.54, 0.68, noise(atRest.xz.mul(2.1)).a)).mul(exp(age.mul(-0.42)));
  const embers = vec3(1.3, 0.2, 0.015).mul(smoulder);
  const charred = (color: Vec3): Vec3 => mix(color, vec3(0.006, 0.005, 0.005), char.mul(0.93));
  face.emissiveNode = charred(grain).mul(0.1).add(embers);
  const edge = face.clone();
  face.colorNode = charred(grain);
  const { max } = top.geometry.boundingBox!;
  const splinters = noise(atRest.xy.mul(vec2(0.35, 1.7)).add(atRest.z.mul(0.21))).r;
  const inside = smoothstep(0.985, 0.965, positionGeometry.xz.div(vec2(max.x, max.z)).length());
  const snapped = smoothstep(0.25, 0.4, normalGeometry.x.abs()).mul(inside);
  const raw = mix(grain, mix(vec3(0.2, 0.085, 0.03), vec3(0.62, 0.36, 0.17), splinters), snapped);
  // Snapped ends nearer the bomb go on glowing.
  const tips = snapped.mul(smoothstep(4.5, 1.2, fromBlast)).mul(smoothstep(0.42, 0.7, splinters)).mul(exp(age.mul(-0.5)));
  edge.colorNode = charred(raw);
  edge.emissiveNode = charred(raw).mul(0.1).add(embers).add(vec3(1.7, 0.32, 0.03).mul(tips));
  return [face, edge];
}

/** Something thrown by the blast. `source` holds its place until then, and is the same unless it breaks. */
interface Thrown {
  object: Mesh;
  source: Mesh;
  /** Which copy it is, if instanced. */
  copy: number;
  scale: Vector3;
  /** Middle of its weight, in the geometry's own space. */
  middle: Vector3;
}

const makeThrown = (object: Mesh, source: Mesh, copy = 0): Thrown => ({ object, source, copy, scale: new Vector3(), middle: new Vector3() });

const turned = new Matrix4();
const thrown = new Matrix4();
const place = new Vector3();
const facing = new Quaternion();
const along = new Vector3();
const UP = new Vector3(0, 1, 0);

/** Shows a body with its middle at `place`, turned as `facing`. */
function show({ object, copy, middle, scale }: Thrown): void {
  thrown.compose(place, facing, scale).multiply(turned.makeTranslation(-middle.x, -middle.y, -middle.z));
  if (object instanceof InstancedMesh) {
    object.setMatrixAt(copy, thrown);
    object.instanceMatrix.needsUpdate = true;
  } else {
    object.matrixWorld.copy(thrown);
    // For marks attached to a card.
    object.matrixWorldNeedsUpdate = true;
  }
}

/** Sends a block off: heavy ones low and near, light ones high and far, and some into the lake. */
function launch(block: Block, index: number, lift: number, blast: Vector3, solids: Solid[], landed: Vector3[], widest: number, back: number, random: () => number): void {
  const { p, v, w } = block;
  const away = Math.atan2(p.z - blast.z, p.x - blast.x);
  const near = Math.hypot(p.x - blast.x, p.z - blast.z);
  const heft = Math.min(1, block.mass / 0.35);
  const swims = p.z < 0.6 && index % 4 === 1;
  block.delay = near * 0.025;
  v.y = (3.6 + random() * 3.6 + 2.2 / (1 + near)) * lift * (1.1 - 0.2 * heft);
  const flight = (v.y + Math.sqrt(v.y ** 2 + 2 * GRAVITY * Math.max(0.1, p.y))) / GRAVITY;
  // Of a few likely spots, the one with the most room, and no animal on the way.
  const to = new Vector3();
  let most = -Infinity;
  for (let i = 0; i < 10; i++) {
    const angle = away + (random() - 0.5) * 2;
    const reach = (0.6 + random() * 2.6) * (1.25 - 0.5 * heft);
    const x = Math.max(-widest, Math.min(widest, p.x * 0.85 + Math.cos(angle) * reach));
    const z = Math.max(back + 0.9, Math.min(2.4, p.z * 0.7 - 0.4 + Math.sin(angle) * reach));
    const spot = swims ? place.set(Math.max(-5.5, Math.min(5.5, p.x * 0.8 + (random() - 0.5) * 6)), 0, back - 1.6 - random() * 4) : place.set(x, 0, z);
    let room = Math.min(3, ...landed.map((other) => other.distanceTo(spot)));
    for (const solid of solids) {
      const along = Math.max(0, Math.min(1, ((solid.x - p.x) * (spot.x - p.x) + (solid.z - p.z) * (spot.z - p.z)) / Math.max(0.01, (spot.x - p.x) ** 2 + (spot.z - p.z) ** 2)));
      const miss = Math.hypot(p.x + (spot.x - p.x) * along - solid.x, p.z + (spot.z - p.z) * along - solid.z) - solid.radius - Math.max(block.half.x, block.half.y, block.half.z) * 0.7;
      room += Math.min(0, miss) * 2;
    }
    if (room > most) most = room, to.copy(spot);
  }
  landed.push(to);
  v.x = (to.x - p.x) / flight;
  v.z = (to.z - p.z) / flight;
  if (block.flutter) v.multiplyScalar(1.45);
  w.set(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5).normalize().multiplyScalar((2 + random() * 5) * (1.2 - 0.5 * heft));
}

/** Fire, smoke and dust; sparks and embers; drops and rings on the lake; and shades under the pieces. */
const [FLAMES, SMOKES, DUSTS] = [25, 16, 12];
const PUFFS = FLAMES + SMOKES + DUSTS;
const SPARKS = 340;
const SHADES = 64;
const CHIPS = 34;

export function makeBomb({ table, square = false, loose, animals, landing: { water, deck, posts, rock }, still, onExplode, onReset }: BombOptions): Bomb {
  // Everything falls in the water where there is no deck.
  const SPLASHES = deck ? 14 : 44;
  const DROPS = SPLASHES * 16;
  const group = new Group();
  const { body, collar, heat, cut } = makeBombBody();
  group.add(body);

  const tip = uniform(new Vector3());
  /** Seconds since the last wrong card, and since the blast. */
  const sinceStrike = uniform(99);
  const sinceBlast = uniform(-1);
  const sputter = uniform(1);

  // At the tip: a fountain of small sparks that never stops while the fuse burns, and its glow.
  const fountain = makeSparks(34, time.mul(1.7).add(aFrom.w).fract().mul(aMove.w), tip, sputter);
  const spray = seededRandom(3);
  for (let i = 0; i < 34; i++) {
    const angle = spray() * 6.28;
    const speed = 0.5 + spray() * 0.9;
    fountain.set(i, [0, 0, 0, i / 34], [Math.cos(angle) * speed, 0.4 + spray() * 1.1, Math.sin(angle) * speed, 0.16 + spray() * 0.26], [1, 0.62, 0.2, 0.008]);
  }
  const glowMaterial = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const reach = uv().sub(0.5).length().mul(2);
  glowMaterial.colorNode = vec3(1, 0.5, 0.14).mul(exp(reach.mul(-6)).sub(Math.exp(-6)).max(0)).mul(2.4).add(vec3(1.4, 1.1, 0.6).mul(smoothstep(0.16, 0.05, reach)));
  const glow = new Sprite(glowMaterial);
  // One light serves the fuse and then the blast: adding one later would recompile every material.
  const light = new PointLight('#ff9d4a', 0, 0, 2);
  const core = uniform(new Vector3());
  const puffs = makePuffs(9, sinceStrike.sub(aFrom.w), float(0), vec3(0));

  // The blast.
  const round = Array.from({ length: SOFT }, () => uniform(new Vector4(0, -99, 0, 0)));
  const fire = makePuffs(PUFFS, sinceBlast.sub(aFrom.w), exp(sinceBlast.max(0).mul(-1.7)).mul(1.5), core, deck ? 0 : water, round);
  const sparks = makeSparks(SPARKS, sinceBlast.sub(aFrom.w), vec3(0), float(1), deck);
  const drops = makeSparks(DROPS, sinceBlast.sub(aFrom.w), vec3(0), float(1));
  const rings = makeRings(SPLASHES * 2, sinceBlast.sub(aFrom.w), deck ? 1 : 0.35);
  const shades = makeShades(SHADES);
  const flat = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const ringMaterial = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const ringAge = sinceBlast.div(0.7).clamp(0, 1);
  const ringEdge = positionGeometry.xz.length();
  ringMaterial.colorNode = vec3(1, 0.62, 0.32).mul(smoothstep(0.84, 0.95, ringEdge).mul(smoothstep(1, 0.96, ringEdge))).mul(ringAge.oneMinus().pow(2)).mul(0.6);
  const ring = new Mesh(flat, ringMaterial);
  const scorchMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const spread = positionGeometry.xz;
  const soot = noise(spread.mul(0.55).add(0.3));
  // Rays of soot, as the blast swept outwards.
  const rays = noise(vec2(spread.y.atan(spread.x).mul(0.48), spread.length().mul(0.06))).r.sub(0.5);
  const burnt = smoothstep(1, 0.2, spread.length().add(soot.r.sub(0.5).mul(1.1)).add(rays.mul(1.2))).mul(smoothstep(1, 0.7, spread.length()));
  const embers = smoothstep(0.56, 0.7, soot.a).mul(exp(sinceBlast.mul(-0.45))).mul(smoothstep(0.75, 0.2, spread.length()));
  scorchMaterial.colorNode = vec4(vec3(0.004, 0.003, 0.003).add(vec3(1.3, 0.22, 0.02).mul(embers)), burnt.mul(0.93));
  const scorch = new Mesh(flat, scorchMaterial);

  // With reduced motion: a dark sheet over the whole view, hiding the change.
  const dark = uniform(0);
  const veilMaterial = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false });
  veilMaterial.vertexNode = vec4(positionGeometry.xy, 0, 1);
  veilMaterial.colorNode = vec4(vec3(0.002, 0.003, 0.009), dark);
  const veil = new Mesh(new PlaneGeometry(2, 2), veilMaterial);
  veil.renderOrder = 100;
  veil.frustumCulled = false;

  const top = table[0]!;
  const placed = uniform(new Matrix4());
  const addPiece = (object: Mesh, source: Mesh): void => {
    object.castShadow = object.receiveShadow = true;
    // Its place is worked out for the whole world, so it doesn't follow its parent.
    object.matrixWorldAutoUpdate = false;
    object.layers.set(UNREFLECTED);
    group.add(object);
    if (object instanceof InstancedMesh) {
      object.frustumCulled = false;
      object.instanceMatrix.array.fill(0);
      for (let i = 0; i < object.instanceMatrix.count; i++) pieces.push(makeThrown(object, source, i));
    } else {
      object.matrixWorld.makeScale(0, 0, 0);
      pieces.push(makeThrown(object, source));
    }
  };
  let pieces: Thrown[] = [];
  const tops = breakTop(top, square, seededRandom(11));
  const wood = brokenWood(top, placed, core, sinceBlast.max(0));
  for (const piece of tops) addPiece(new Mesh(piece, wood), top);
  addPiece(new Mesh(collar.geometry, collar.material), collar);
  // Splinters of all sizes. Their source only holds the places they fly from.
  const chip = new BoxGeometry(1, 0.12, 0.2, 1, 1, 1).toNonIndexed();
  const chips = new InstancedMesh(chip, new MeshStandardNodeMaterial({ color: '#8a5426', roughness: 0.9, emissive: '#8a5426', emissiveIntensity: 0.05 }), CHIPS);
  addPiece(new InstancedMesh(chip, chips.material, CHIPS), chips);

  /** Everything loose at the moment: single things to throw, copies to stand in for, and labels to hide. */
  function findLoose() {
    const found = { single: [] as Mesh[], instanced: [] as InstancedMesh[], labels: [] as Object3D[] };
    const search = (object: Object3D): void => {
      if (object instanceof InstancedMesh) found.instanced.push(object);
      else if (object instanceof Mesh) {
        // Flat ones are shadows and marks on the table.
        object.geometry.computeBoundingBox();
        const { x, y, z } = object.geometry.boundingBox!.getSize(place);
        if (Math.min(x, y, z) < 0.001) found.labels.push(object);
        else found.single.push(object);
      }
      else if (object instanceof Sprite) found.labels.push(object);
      else object.children.forEach(search);
    };
    loose.forEach(search);
    return found;
  }
  for (const part of [...table, ...findLoose().instanced]) {
    if (part instanceof InstancedMesh) addPiece(new InstancedMesh(part.geometry, part.material, part.instanceMatrix.count), part);
  }

  /** Breaks up the rest of the table, again only if its shape has changed since. */
  const bases = table.slice(1).filter((part) => !(part instanceof InstancedMesh)).map((part) => {
    const material = (part.material as Material).clone();
    material.side = DoubleSide;
    return { part, material, broken: undefined as BufferGeometry | undefined };
  });
  function breakBases(): void {
    for (const base of bases) {
      if (base.broken === base.part.geometry) continue;
      base.broken = base.part.geometry;
      for (const { object } of pieces.filter(({ source }) => source === base.part)) {
        object.removeFromParent();
        object.geometry.dispose();
      }
      pieces = pieces.filter(({ source }) => source !== base.part);
      for (const piece of breakBase(base.part)) addPiece(new Mesh(piece, base.material), base.part);
    }
  }

  /** What is flying, and what it took the place of, with whether that was showing. */
  let bodies: Thrown[] = [];
  let debris: Debris | undefined;
  let splashed = 0;
  let hidden: { object: Object3D; visible: boolean }[] = [];
  const showPieces = (visible: boolean): void => pieces.forEach(({ object }) => (object.visible = visible));

  const burning = [fountain.mesh, glow];
  const lying = deck ? [scorch, shades.mesh] : [];
  const blast = [rings.mesh, drops.mesh, fire.mesh, sparks.mesh, ring];
  for (const object of [...burning, puffs.mesh, ...lying, veil]) object.layers.set(UNREFLECTED);
  // These light up the lake as well as the deck.
  for (const object of blast) object.layers.enable(UNREFLECTED);
  scorch.renderOrder = -2;
  shades.mesh.renderOrder = -1;
  group.add(fountain.mesh, glow, light, puffs.mesh, ...blast, ...lying, veil);
  const reveal = (objects: { visible: boolean }[], visible: boolean): void => objects.forEach((object) => (object.visible = visible));

  let strikes = 0;
  let length = 1;
  let burnFrom = 1;
  let burn = 1;
  /** Seconds since the fuse ran out. */
  let clock = 0;
  let exploded = false;
  let gentle = false;
  let settled = false;
  let frame = 0;
  let size = 1;
  const shake = new Vector3();
  const color = new Color();

  /** Works out how everything will fly, ahead of the blast. */
  function prepare(): void {
    const random = seededRandom(29);
    breakBases();
    const { single } = findLoose();
    for (let i = 0; i < CHIPS; i++) {
      const [angle, out] = [random() * 6.28, 0.3 + random() * 2.2];
      place.set(body.position.x + Math.cos(angle) * out * 1.3, body.position.y - 0.1, body.position.z + Math.sin(angle) * out * 0.7);
      const long = 0.16 + random() ** 2 * 0.42;
      chips.setMatrixAt(i, turned.compose(place, facing.setFromAxisAngle(UP, random() * 6.28), new Vector3(long, 0.4 + random() * 0.25, 0.25 + random() * 0.25)));
    }
    bodies = [...pieces.filter(({ source, copy }) => !(source instanceof InstancedMesh) || copy < source.count), ...single.map((mesh) => makeThrown(mesh, mesh))];
    top.updateWorldMatrix(true, false);
    const widest = place.setFromMatrixScale(top.matrixWorld).x * top.geometry.boundingBox!.max.x * 1.03;
    const standing = animals();
    round.forEach(({ value }, i) => {
      const solid = standing[i];
      if (solid) value.set(solid.x, solid.z, solid.radius * 0.85, solid.top);
      else value.set(0, -99, 0, 0);
    });
    const landed: Vector3[] = [];
    const wooden = new Set<Mesh>(table);
    const blocks = bodies.map(({ object, source, copy, middle, scale }, index) => {
      source.updateWorldMatrix(true, false);
      turned.identity();
      if (source instanceof InstancedMesh) source.getMatrixAt(copy, turned);
      turned.premultiply(source.matrixWorld).decompose(place, facing, scale);
      const position = place.clone();
      const shape = fitShape(object.geometry, scale, source === top || source === collar);
      const thin = Math.min(...new Box3().setFromPoints(shape.flat()).getSize(new Vector3()).toArray());
      const card = thin < 0.05 && source !== chips;
      const block = new Block({ shape, position, turn: facing, density: source === collar ? 6 : card ? 3 : source === chips ? 8 : 1, friction: card ? 0.6 : wooden.has(source) ? 0.65 : 0.5, flutter: card ? 1.6 : 0 });
      middle.copy(block.middle).divide(scale);
      launch(block, index, source === top ? 1.3 : card || source === chips ? 1 : 0.85, body.position, standing, landed, widest, deck?.back ?? -6.3, random);
      return block;
    });
    const blocked = standing.flatMap((solid) => upright(solid));
    debris = new Debris({
      blocks,
      fixed: [...(deck ? [floor(deck)] : []), ...blocked, ...posts.flatMap((post) => upright(post, false))],
      animals: blocked,
      water,
      overWater: (x, z) => !deck || x < deck.left || x > deck.right || z < deck.back,
    });
  }

  /** Works ahead for a few milliseconds, or as far as is needed now. */
  function workAhead(needed: number, budget = 5): void {
    if (!debris) return;
    const start = performance.now();
    while (!debris.done && (debris.steps * STEP < needed || performance.now() - start < budget)) debris.step();
  }

  /** Swaps the table for its pieces and sets off the effects. It reuses what is there, so repeating it leaks nothing. */
  function explode(): void {
    exploded = true;
    const random = seededRandom(31);
    if (!debris) prepare();
    const { instanced, labels } = findLoose();
    hidden = [...table, ...instanced, ...labels].map((object) => ({ object, visible: object.visible }));
    for (const { object, source } of pieces) if (object instanceof InstancedMesh) object.count = (source as InstancedMesh).count;
    placed.value.copy(top.matrixWorld);
    const { x: halfWidth, z: halfDepth } = place.setFromMatrixScale(top.matrixWorld).multiply(top.geometry.boundingBox!.max);
    const center = body.position;
    for (const { object } of bodies) object.matrixWorldAutoUpdate = false;

    // Fire where the bomb stood and along the table, black smoke rolling over it, and dust where heavy pieces land.
    core.value.set(center.x * 0.6, 1, center.z * 0.6);
    const middle = center.x * 0.45;
    const puff: [number[], number[], number[]][] = [];
    for (let i = 0; i < FLAMES + SMOKES; i++) {
      const angle = random() * 6.28;
      const out = Math.sqrt(random());
      const push = 3 + random() * 7;
      if (i < FLAMES) {
        // The first few hide the bomb as it vanishes.
        const first = i < 6;
        puff.push([
          first
            ? [center.x + Math.cos(angle) * 0.25, center.y + 0.35, center.z + Math.sin(angle) * 0.25, -0.05]
            : [middle + Math.cos(angle) * out * halfWidth * 0.32, 0.8 + random() * 0.5, center.z * 0.5 + Math.sin(angle) * out * 0.8, random() * 0.14],
          [Math.cos(angle) * push * 1.35, 1.5 + random() * 9, Math.sin(angle) * push * 0.7, 1.2 + random() * 1.3],
          [1 + random() * 0.95, 0.75 + random() * 0.35, 0, random()],
        ]);
      } else {
        const low = i % 2;
        puff.push([
          [middle + Math.cos(angle) * out * halfWidth * 0.5, low ? 0.35 : 1.2, Math.sin(angle) * out * halfDepth * 0.7 - 0.3, 0.12 + random() * 0.9],
          [Math.cos(angle) * push * 0.6, low ? 0.6 : 3 + random() * 4, Math.sin(angle) * push * 0.35, 2.4 + random() * 1.3],
          [0.95 + random() * 0.75, 0.12, 0.25 + random() * 0.3, random()],
        ]);
      }
    }
    const thuds = [...(deck ? debris!.thuds : [])].sort((a, b) => b.weight - a.weight).slice(0, DUSTS);
    for (let i = 0; i < DUSTS; i++) {
      const { x, z, time: birth, weight } = thuds[i] ?? { x: 0, z: 0, time: 99, weight: 0 };
      puff.push([[x, 0.25, z, birth], [(random() - 0.5) * 1.6, 0.5, (random() - 0.5), 1 + random() * 0.6], [0.45 + weight * 0.45, 0, 1.1, random()]]);
    }
    // Furthest first, so that nearer ones are drawn over them.
    puff.sort((a, b) => a[0][2]! - b[0][2]!).forEach((one, i) => fire.set(i, ...one));

    // Sparks in the five suit colors, as it is a fireworks game, among plain embers that last longer.
    for (let i = 0; i < SPARKS; i++) {
      const angle = random() * 6.28;
      const lift = random() * 1.5;
      const speed = 4 + random() * 9;
      const ember = i % 5 < 2;
      const { r, g, b } = color.set(ember ? '#ff8a2a' : SUITS[SUIT_NAMES[i % 5]!].spark);
      sparks.set(i, [middle, 1.1, center.z * 0.5, random() * 0.08], [Math.cos(angle) * Math.cos(lift) * speed, Math.sin(lift) * speed * 1.25 + 1.5, Math.sin(angle) * Math.cos(lift) * speed, ember ? 2 + random() * 2.6 : 0.8 + random() * 1.4], [r, g, b, 0.022]);
    }
    for (let i = 0; i < DROPS; i++) drops.set(i, [0, 0, 0, 99], [0, 0, 0, 0], [0, 0, 0, 0]);
    for (let i = 0; i < SPLASHES * 2; i++) rings.set(i, [0, 0, 0, 99], [0, 0, 0, 0], [0, 0, 0, 0]);
    splashed = 0;
    ring.position.set(center.x, 0.95, center.z);
    scorch.position.set(middle, 0.006, center.z * 0.3);
    scorch.scale.set(halfWidth * 0.72, 1, halfDepth * 1.15);
    light.position.set(middle, 2.2, center.z);

    for (const { object } of hidden) object.visible = false;
    reveal([body, ...burning, puffs.mesh], false);
    reveal(lying, true);
    showPieces(true);
    reveal(blast, !gentle);
    onExplode?.();
  }

  /** Drops and rings for what has fallen into the lake since the last look. */
  function splash(): void {
    const { splashes } = debris!;
    for (; splashed < Math.min(splashes.length, SPLASHES); splashed++) {
      const { x, z, time: at, weight } = splashes[splashed]!;
      const random = seededRandom(splashed + 5);
      for (let i = 0; i < 16; i++) {
        const angle = random() * 6.28;
        const speed = 0.4 + random() * 1.2;
        drops.set(splashed * 16 + i, [x + Math.cos(angle) * 0.3, water, z + Math.sin(angle) * 0.2, at], [Math.cos(angle) * speed, (2 + random() * 3.5) * (0.6 + weight * (deck ? 0.5 : 0.9)), Math.sin(angle) * speed, 0.6 + random() * 0.5], [0.32, 0.44, 0.58, deck ? 0.03 : 0.05]);
      }
      for (const late of [0, 1]) rings.set(splashed * 2 + late, [x, water + 0.02 + splashed * 0.001, z, at + late * 0.35], [1.1 + weight * 1.3, late ? 0.6 : 1, 0, 2.2], [0, 0, 0, 0]);
    }
  }

  /** Puts the pieces where they are at an age of the blast. */
  function pose(age: number): void {
    bodies.forEach((item, i) => {
      debris!.pose(i, age, place, facing);
      rock?.(place, facing);
      show(item);
    });
  }

  /** Lays a shade under each piece of wood, darker the nearer it is to the deck. */
  function shade(): void {
    let used = 0;
    bodies.forEach(({ source }, i) => {
      const block = debris!.world.blocks[i]!;
      if (block.flutter || source === chips || used >= SHADES) return;
      debris!.pose(i, sinceBlast.value, place, facing);
      const long = block.half.x > block.half.z ? 0 : 2;
      const way = along.set(long ? 0 : 1, 0, long ? 1 : 0).applyQuaternion(facing);
      const wide = Math.min(block.half.x, block.half.z);
      const over = deck && place.x > deck.left && place.x < deck.right && place.z > deck.back;
      const dark = over ? 0.75 * Math.max(0, 1 - (place.y - 0.13) / 0.9) : 0;
      shades.set(used++, [place.x, place.z, Math.atan2(-way.z, way.x), dark], [Math.max(block.half.x, block.half.z) * Math.hypot(way.x, way.z) + 0.16, wide + 0.22, 0, 0], [0, 0, 0, 0]);
    });
    for (; used < SHADES; used++) shades.set(used, [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]);
  }

  function burnFuse(delta: number): void {
    sinceStrike.value += delta;
    puffs.mesh.visible = sinceStrike.value < 3;
    if (burn < 1) {
      burn = Math.min(1, burn + delta / BURN);
      length = burnFrom + (FUSE[strikes]! - burnFrom) * burn * burn * (3 - 2 * burn);
    } else if (strikes === STRIKES) clock += delta;
    const lit = clock === 0;
    reveal(burning, lit);
    // The fountain leaps up while the fuse burns down.
    const leap = Math.sin(Math.min(1, burn) * Math.PI);
    sputter.value = size * 2.6 * (1 + leap * 1.3);
    const flicker = 1 + Math.sin(time.value * 11) * 0.06 + Math.sin(time.value * 17.3) * 0.05;
    glow.scale.setScalar(size * (2.1 + leap * 1.4) * flicker);
    light.intensity = lit ? size * size * (3 + leap * 3) * flicker : 0;

    // The tense moment: it ducks, then swells and trembles, glowing from within.
    const tense = gentle ? 0 : Math.min(1, clock / BEAT);
    const swell = tense * tense * 0.3 - Math.sin(Math.min(1, tense * 2.5) * Math.PI) * 0.1;
    heat.value = tense ** 3;
    body.rotation.z = Math.sin(clock * 55) * 0.05 * tense;
    body.scale.set(size * (1 + swell * 0.8), size * (1 + swell), size * (1 + swell * 0.8));
    cut(length, tip.value);
    glow.position.copy(tip.value);
    light.position.copy(tip.value).y += size * 0.5;
  }

  function restore(): void {
    strikes = clock = 0;
    length = burnFrom = burn = 1;
    exploded = settled = gentle = false;
    sinceStrike.value = 99;
    sinceBlast.value = -1;
    dark.value = 0;
    shake.set(0, 0, 0);
    reveal([...blast, ...lying, veil], false);
    showPieces(false);
    body.visible = true;
    for (const { object, visible } of hidden) object.visible = visible;
    hidden = [];
    // Their own positions were never touched, so they go back exactly.
    for (const { object, source } of bodies) if (object === source) object.matrixWorldAutoUpdate = object.matrixWorldNeedsUpdate = true;
    bodies = [];
    debris = undefined;
  }

  const bomb: Bomb = {
    group,
    get strikes() {
      return strikes;
    },
    get exploded() {
      return exploded;
    },
    get debris() {
      return debris;
    },
    shake,
    place(x, y, z, radius) {
      body.position.set(x, y, z);
      size = radius;
      // Everything may have moved, so it has to be worked out again.
      if (!exploded) debris = undefined;
    },
    strike() {
      if (strikes === STRIKES) return;
      strikes++;
      burnFrom = length;
      burn = 0;
      sinceStrike.value = 0;
      const random = seededRandom(strikes);
      // Smoke rises from where the fuse was, behind the running flame.
      for (let i = 0; i < 9; i++) {
        cut(burnFrom + (FUSE[strikes]! - burnFrom) * (i / 8), place);
        puffs.set(i, [place.x, place.y + size * 0.15, place.z, i * 0.11], [random() - 0.5, 0.5 + random() * 0.6, 0, 0.9 + random() * 0.7], [size * (0.38 + random() * 0.3), 0, 1.2, random()]);
      }
    },
    reset() {
      restore();
      onReset?.();
    },
    update(delta) {
      // Draws everything once, too small to see, so the blast doesn't wait for shaders to compile.
      if (frame === 0) breakBases();
      if (frame < 2) {
        reveal([...blast, ...lying, puffs.mesh, veil], frame === 0);
        showPieces(frame === 0);
      }
      frame++;
      if (settled) {
        if (rock) pose(sinceBlast.value);
        return;
      }
      if (!exploded) {
        burnFuse(delta);
        if (strikes === STRIKES) {
          if (!debris) prepare();
          workAhead(0);
        }
        if (clock > 0 && clock <= delta) gentle = still();
        if (clock < BEAT) {
          if (gentle) {
            veil.visible = true;
            dark.value = clock / BEAT;
          }
          return;
        }
        explode();
        sinceBlast.value = gentle ? SETTLED : clock - BEAT;
      } else sinceBlast.value += delta;

      const age = sinceBlast.value;
      workAhead(gentle ? Infinity : age + 0.1);
      pose(age);
      splash();
      if (deck) shade();
      ring.scale.setScalar(0.5 + 8 * (1 - Math.exp(-age * 4)));
      // One flash that only fades.
      const fading = gentle ? 0 : Math.exp(-age * 3.2);
      light.intensity = 60 * fading + (gentle ? 0 : 7 * Math.exp(-age * 0.9));
      // The mist and the lake catch it too.
      if (fading > 0.02 && fading > flash.color.value.r) flash.position.value.copy(light.position);
      flash.color.value.r += fading * 0.7;
      flash.color.value.g += fading * 0.3;
      flash.color.value.b += fading * 0.08;
      const jolt = gentle ? 0 : 0.13 * Math.exp(-age * 4.5);
      shake.set(Math.sin(age * 47) * jolt, Math.sin(age * 61 + 1) * jolt, 0);
      if (gentle) dark.value = 1 - (age - SETTLED) / BEAT;
      if (age < SETTLED + (gentle ? BEAT : 0)) return;
      settled = true;
      light.intensity = dark.value = 0;
      reveal([...blast, veil], false);
    },
  };
  restore();
  return bomb;
}
