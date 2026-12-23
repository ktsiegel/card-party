import {
  AdditiveBlending,
  Box3,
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
import { type Float, noise, ON_TABLE, seededRandom, time, UNREFLECTED, type Vec3, WATER_LEVEL } from './shared';
import { SUIT_NAMES, SUITS } from './suits';

export const STRIKES = 3;
/** How much of the fuse is left after 0, 1, 2 and 3 wrong cards. The last bit is inside the collar. */
const FUSE = [1, 0.4, 0.15, 0.04];
/** Seconds for the fuse to burn to its next length, and for the bomb to swell before it goes off. */
const BURN = 1;
const BEAT = 0.75;
/** Seconds after the blast until the last smoke is gone and nothing moves any more. */
const SETTLED = 11;
/** Stronger than real gravity, so the pieces come down within the scene's few seconds. */
const GRAVITY = 12;
/** The far edge of the deck, beyond which pieces land in the lake. */
const DECK_EDGE = -6.5;

export interface BombOptions {
  /** The parts of the table, tabletop first. They are swapped for broken pieces. The top's planks are told apart by `aPlank`. */
  table: Mesh[];
  /** Whatever else the blast throws about, on its own or in groups. Labels on it disappear. */
  loose: Object3D[];
  /** True to fade to the wrecked table, without shaking or flying pieces. */
  still: () => boolean;
  onExplode?: () => void;
  onReset?: () => void;
}

export interface Bomb {
  group: Group;
  readonly strikes: number;
  readonly exploded: boolean;
  /** How far the blast shakes the camera at the moment. */
  readonly shake: Vector3;
  /** Stands the bomb at a point on the table. `size` is its radius. */
  place(x: number, y: number, z: number, size: number): void;
  strike(): void;
  reset(): void;
  update(delta: number): void;
}

const up = new Vector3(0, 1, 0);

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

/** Short streaks falling in an arc. Look: color, then width. */
function makeSparks(count: number, elapsed: Float, origin: Vec3, strength: Float) {
  const drag = 1.6;
  const at = (t: Float): Vec3 => {
    const travel = exp(t.mul(-drag)).oneMinus().div(drag);
    return origin.add(aFrom.xyz).add(aMove.xyz.mul(strength).mul(travel)).sub(vec3(0, t.mul(t).mul(3), 0));
  };
  const tail = positionGeometry.x.mul(0.5).add(0.5);
  const alive = elapsed.greaterThan(0).and(elapsed.lessThan(aMove.w));
  const here = at(elapsed.sub(tail.mul(0.05)).max(0));
  const toCamera = cameraPosition.sub(here);
  const side = normalize(at(elapsed.add(0.02)).sub(here).cross(toCamera).add(vec3(0.00001, 0, 0)));
  const width = aLook.w.max(toCamera.length().mul(0.0011));
  const material = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  material.positionNode = here.add(side.mul(positionGeometry.y).mul(width).mul(alive.select(float(1), float(0))));
  const fade = varying(elapsed.div(aMove.w).clamp(0, 1).oneMinus().sqrt().mul(tail.oneMinus()));
  material.colorNode = varying(aLook.xyz).mul(fade).mul(varying(positionGeometry.y).abs().oneMinus()).mul(2.2);
  return makeSwarm(count, material);
}

/** Billowing puffs. Look: radius, heat (1 starts as a fireball, 0 is plain smoke), paleness, seed. */
function makePuffs(count: number, elapsed: Float) {
  const t = elapsed.max(0);
  const spent = t.div(aMove.w).clamp(0, 1);
  const alive = elapsed.greaterThan(0).and(elapsed.lessThan(aMove.w));
  // Thrown out fast, soon slowed by the air, then drifting up and away on the breeze.
  const here = aFrom.xyz.add(aMove.xyz.mul(exp(t.mul(-4)).oneMinus().div(4))).add(vec3(0.16, 0.3, -0.04).mul(t));
  const radius = aLook.x.mul(exp(t.mul(-7)).mul(0.75).oneMinus().add(spent.mul(0.7))).mul(alive.select(float(1), float(0)));
  const toCamera = normalize(cameraPosition.sub(here));
  const right = normalize(vec3(0, 1, 0).cross(toCamera));
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = here.add(right.mul(positionGeometry.x).add(toCamera.cross(right).mul(positionGeometry.y)).mul(radius));

  const [age, life, heat, pale, seed] = [varying(t), varying(spent), varying(aLook.y), varying(aLook.z), varying(aLook.w)];
  const at = varying(positionGeometry.xy);
  const reach = at.length();
  const cloud = noise(at.mul(0.13).add(seed.mul(7.3)).add(age.mul(0.012)));
  const lumps = cloud.r.sub(0.5);
  // Lit like a ball with lumps, from the lamp overhead.
  const lit = at.x.mul(-0.35).add(at.y.mul(0.65)).sub(cloud.g.mul(0.1)).add(cloud.b.mul(0.14)).mul(0.5).add(0.5).clamp(0, 1);
  const smoke = mix(vec3(0.018, 0.017, 0.022), vec3(0.17, 0.13, 0.115), lit).mul(pale.mul(2.4).add(1));
  const burning = heat.mul(exp(age.mul(-2.4)).mul(1.35)).add(lumps.mul(0.9)).sub(reach.mul(0.35)).mul(smoothstep(0, 0.2, heat.mul(exp(age.mul(-1.3)))));
  const fire = mix(mix(vec3(0.42, 0.03, 0.006), vec3(1.25, 0.3, 0.03), smoothstep(0.12, 0.42, burning)), vec3(1.5, 0.95, 0.36), smoothstep(0.42, 0.85, burning));
  const edge = smoothstep(1, 0.62, reach.add(lumps.mul(1.1)).add(life.mul(0.35)));
  const alpha = edge.mul(smoothstep(1, 0.35, life)).mul(smoothstep(1, 0.9, reach));
  material.colorNode = vec4(mix(smoke, fire, smoothstep(0.02, 0.2, burning)), alpha.mul(mix(0.55, 0.94, smoothstep(0, 0.3, heat))));
  return makeSwarm(count, material);
}

// ---- Breaking the table.

/** Snaps each plank of the oval top across in a few jagged places. Groups: faces, then edges. */
function breakTop(top: Mesh, random: () => number): BufferGeometry[] {
  top.geometry.computeBoundingBox();
  const { min, max } = top.geometry.boundingBox!;
  const position = top.geometry.getAttribute('position');
  const look = top.geometry.getAttribute('aPlank');
  const planks = new Map<number, { from: number; to: number; look: number[] }>();
  for (let i = 0; i < position.count; i++) {
    const plank = planks.get(look.getY(i)) ?? { from: Infinity, to: -Infinity, look: [look.getX(i), look.getY(i), look.getZ(i), look.getW(i)] };
    plank.from = Math.min(plank.from, position.getZ(i));
    plank.to = Math.max(plank.to, position.getZ(i));
    planks.set(look.getY(i), plank);
  }
  const teeth = 6;
  return [...planks.values()].flatMap(({ from, to, look }, row) => {
    const depths = Array.from({ length: teeth + 1 }, (_, i) => from + ((to - from) * i) / teeth);
    const reach = depths.map((z) => max.x * Math.sqrt(Math.max(0, 1 - (z / max.z) ** 2)));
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
function brokenWood(top: Mesh, placed: Node<'mat4'>): Material[] {
  const face = (top.material as MeshStandardNodeMaterial).clone();
  // Its shader asks where in the world the wood is and which way it faces. Answer as before the blast.
  const atRest = placed.mul(vec4(positionGeometry, 1)).xyz;
  const asBefore = new Map<Node, () => Node>([[positionWorld, () => atRest], [normalWorldGeometry, () => normalGeometry]]);
  for (const key of ['colorNode', 'roughnessNode', 'normalNode'] as const) {
    if (face[key]) face[key] = overrideNodes(asBefore, face[key]) as never;
  }
  // The polish reflects from where the table stood, so it goes.
  const grain = vec3((face.colorNode ?? vec3(0.2)) as Vec3);
  face.emissiveNode = grain.mul(0.1);
  const edge = face.clone();
  const { max } = top.geometry.boundingBox!;
  const splinters = noise(atRest.xy.mul(vec2(0.35, 1.7)).add(atRest.z.mul(0.21))).r;
  const inside = smoothstep(0.985, 0.965, positionGeometry.xz.div(vec2(max.x, max.z)).length());
  const snapped = smoothstep(0.25, 0.4, normalGeometry.x.abs()).mul(inside);
  edge.colorNode = mix(grain, mix(vec3(0.2, 0.085, 0.03), vec3(0.62, 0.36, 0.17), splinters), snapped);
  return [face, edge];
}

/** Something thrown by the blast. `source` holds its place until then, and is the same unless it breaks. */
interface Thrown {
  object: Mesh;
  source: Mesh;
  /** Which copy it is, if instanced. */
  copy: number;
  /** Middle and half size of the shape, in its own space. */
  middle: Vector3;
  half: Vector3;
  scale: Vector3;
  from: Vector3;
  to: Vector3;
  start: Quaternion;
  end: Quaternion;
  axis: Vector3;
  turns: number;
  delay: number;
  /** Heights of its lowest point at the start and end, first upward speed, and the bounce's. */
  bottom: number;
  floor: number;
  speed: number;
  hop: number;
  flight: number;
}

function makeThrown(object: Mesh, source: Mesh, copy = 0): Thrown {
  object.geometry.computeBoundingBox();
  const box = object.geometry.boundingBox ?? new Box3();
  return {
    object, source, copy,
    middle: box.getCenter(new Vector3()), half: box.getSize(new Vector3()).multiplyScalar(0.5),
    scale: new Vector3(), from: new Vector3(), to: new Vector3(), start: new Quaternion(), end: new Quaternion(), axis: new Vector3(),
    turns: 0, delay: 0, bottom: 0, floor: 0, speed: 0, hop: 0, flight: 0,
  };
}

const turned = new Matrix4();
const thrown = new Matrix4();
const place = new Vector3();
const facing = new Quaternion();
const spin = new Quaternion();

/** How far a turned body reaches below its middle. */
function reachBelow({ half, scale }: Thrown, rotation: Quaternion): number {
  const e = turned.makeRotationFromQuaternion(rotation).elements;
  return Math.abs(e[1]! * half.x * scale.x) + Math.abs(e[5]! * half.y * scale.y) + Math.abs(e[9]! * half.z * scale.z);
}

/** Puts a body where it is `age` seconds after the blast: one long arc, a small bounce, then rest. */
function pose(body: Thrown, age: number): void {
  const { flight, hop, middle, object, copy } = body;
  const t = Math.max(0, age - body.delay);
  const bounce = (2 * hop) / GRAVITY;
  const done = Math.min(1, t / (flight + bounce));
  const slowing = 1 - (1 - done) ** 1.4;
  facing.slerpQuaternions(body.start, body.end, slowing).premultiply(spin.setFromAxisAngle(body.axis, slowing * body.turns * Math.PI * 2));
  const inAir = t < flight;
  const after = Math.min(t - flight, bounce);
  const bottom = inAir ? body.bottom + body.speed * t - (GRAVITY / 2) * t * t : body.floor + hop * after - (GRAVITY / 2) * after * after;
  const across = inAir ? (t / flight) * 0.88 : 0.88 + 0.12 * (bounce ? after / bounce : 1);
  place.lerpVectors(body.from, body.to, across).y = bottom + reachBelow(body, facing);
  thrown.compose(place, facing, body.scale).multiply(turned.makeTranslation(-middle.x, -middle.y, -middle.z));
  if (object instanceof InstancedMesh) {
    object.setMatrixAt(copy, thrown);
    object.instanceMatrix.needsUpdate = true;
  } else {
    object.matrixWorld.copy(thrown);
    // For marks attached to a card.
    object.matrixWorldNeedsUpdate = true;
  }
}

export function makeBomb({ table, loose, still, onExplode, onReset }: BombOptions): Bomb {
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
  const puffs = makePuffs(9, sinceStrike.sub(aFrom.w));

  // The blast.
  const fire = makePuffs(96, sinceBlast.sub(aFrom.w));
  const sparks = makeSparks(420, sinceBlast.sub(aFrom.w), vec3(0), float(1));
  const flat = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const ringMaterial = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const ringAge = sinceBlast.div(0.7).clamp(0, 1);
  const ringEdge = positionGeometry.xz.length();
  ringMaterial.colorNode = vec3(1, 0.62, 0.32).mul(smoothstep(0.84, 0.95, ringEdge).mul(smoothstep(1, 0.96, ringEdge))).mul(ringAge.oneMinus().pow(2)).mul(0.6);
  const ring = new Mesh(flat, ringMaterial);
  const scorchMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const spread = positionGeometry.xz;
  const soot = noise(spread.mul(0.55).add(0.3));
  const burnt = smoothstep(1, 0.25, spread.length().add(soot.r.sub(0.5).mul(1.3)));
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
  const tops = breakTop(top, seededRandom(11));
  const wood = brokenWood(top, placed);
  for (const piece of tops) addPiece(new Mesh(piece, wood), top);
  addPiece(new Mesh(collar.geometry, collar.material), collar);

  /** Everything loose at the moment: single things to throw, copies to stand in for, and labels to hide. */
  function findLoose() {
    const found = { single: [] as Mesh[], instanced: [] as InstancedMesh[], labels: [] as Object3D[] };
    const search = (object: Object3D): void => {
      if (object instanceof InstancedMesh) found.instanced.push(object);
      else if (object instanceof Mesh) found.single.push(object);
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
  let hidden: { object: Object3D; visible: boolean }[] = [];
  const showPieces = (visible: boolean): void => pieces.forEach(({ object }) => (object.visible = visible));

  const burning = [fountain.mesh, glow];
  const blast = [fire.mesh, sparks.mesh, ring];
  for (const object of [...burning, puffs.mesh, scorch, veil]) object.layers.set(UNREFLECTED);
  // These light up the lake as well as the deck.
  for (const object of blast) object.layers.enable(UNREFLECTED);
  scorch.renderOrder = -1;
  group.add(fountain.mesh, glow, light, puffs.mesh, ...blast, scorch, veil);
  const show = (objects: { visible: boolean }[], visible: boolean): void => objects.forEach((object) => (object.visible = visible));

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

  /** Chooses where everything lands and sets off the effects. It reuses the same pieces, so repeating it leaks nothing. */
  function explode(): void {
    exploded = true;
    const random = seededRandom(29);
    breakBases();
    const { single, instanced, labels } = findLoose();
    hidden = [...table, ...instanced, ...labels].map((object) => ({ object, visible: object.visible }));
    bodies = [...pieces.filter(({ source, copy }) => !(source instanceof InstancedMesh) || copy < source.count), ...single.map((mesh) => makeThrown(mesh, mesh))];
    for (const { object, source } of pieces) if (object instanceof InstancedMesh) object.count = (source as InstancedMesh).count;
    top.updateWorldMatrix(true, false);
    placed.value.copy(top.matrixWorld);
    const { x: halfWidth, z: halfDepth } = place.setFromMatrixScale(top.matrixWorld).multiply(top.geometry.boundingBox!.max);
    const center = body.position;
    bodies.forEach((item, index) => {
      const { object, source, from, to, half, scale } = item;
      source.updateWorldMatrix(true, false);
      turned.identity();
      if (source instanceof InstancedMesh) source.getMatrixAt(item.copy, turned);
      turned.premultiply(source.matrixWorld).decompose(from, item.start, scale);
      from.copy(item.middle).applyMatrix4(turned);
      item.bottom = from.y - reachBelow(item, item.start);

      const away = Math.atan2(from.z - center.z, from.x - center.x);
      const near = Math.hypot(from.x - center.x, from.z - center.z);
      const widest = Math.min(7.4, halfWidth * 1.03);
      const swims = from.z < 0.6 && index % 4 === 1;
      // Of a few likely spots, the one with the most room.
      let room = -1;
      for (let i = 0; i < 9; i++) {
        const angle = away + (random() - 0.5) * 2;
        const throwing = 0.6 + random() * 2.6;
        const x = Math.max(-widest, Math.min(widest, from.x * 0.85 + Math.cos(angle) * throwing));
        const z = Math.max(DECK_EDGE + 0.8, Math.min(halfDepth, from.z * 0.7 - 0.4 + Math.sin(angle) * throwing));
        const spot = swims ? [Math.max(-5, Math.min(5, x)), -6.6 - random() * 4.5] : [x, z];
        const free = bodies.slice(0, index).reduce((least, other) => Math.min(least, Math.hypot(other.to.x - spot[0]!, other.to.z - spot[1]!)), 9);
        if (free > room) {
          room = free;
          to.set(spot[0]!, 0, spot[1]!);
        }
      }

      // It comes to rest on its broadest side.
      const thin = half.x * scale.x < half.y * scale.y ? (half.x * scale.x < half.z * scale.z ? 0 : 2) : half.y * scale.y < half.z * scale.z ? 1 : 2;
      place.setComponent(thin, 1).setComponent((thin + 1) % 3, 0).setComponent((thin + 2) % 3, 0);
      item.end.setFromUnitVectors(place, up).premultiply(spin.setFromAxisAngle(up, random() * 6.28));
      item.end.premultiply(spin.setFromAxisAngle(place.set(random() - 0.5, 0, random() - 0.5).normalize(), 0.04 + random() * 0.1));
      item.floor = swims ? WATER_LEVEL - reachBelow(item, item.end) : 0.01;
      // On top of whatever already lies there.
      if (!swims) {
        for (const under of bodies.slice(0, index)) {
          place.copy(to).sub(under.to).setY(0).applyQuaternion(facing.copy(under.end).invert());
          const inside = (['x', 'y', 'z'] as const).every((axis) => Math.abs(place[axis]) < under.half[axis] * under.scale[axis] + 0.15);
          if (inside) item.floor = Math.max(item.floor, under.floor + 2 * reachBelow(under, under.end) - 0.04);
        }
      }

      item.axis.set(random() - 0.5, (random() - 0.5) * 0.5, random() - 0.5).normalize();
      item.turns = (random() < 0.5 ? -1 : 1) * (1 + Math.floor(random() * 2));
      item.delay = near * 0.025;
      item.speed = 3.6 + random() * 3.6 + 2.2 / (1 + near);
      // Fast enough to reach the top of the pile it lands on.
      item.speed = Math.max(item.speed, Math.sqrt(2 * GRAVITY * Math.max(0, item.floor - item.bottom)) + 1);
      const impact = Math.sqrt(item.speed ** 2 + 2 * GRAVITY * (item.bottom - item.floor));
      item.flight = (item.speed + impact) / GRAVITY;
      item.hop = swims ? 0 : impact * 0.2;
      object.matrixWorldAutoUpdate = false;
    });

    // Fire where the bomb stood and along the table, black smoke over it, and paler smoke that lingers.
    const middle = center.x * 0.45;
    for (let i = 0; i < 96; i++) {
      const angle = random() * 6.28;
      const out = Math.sqrt(random());
      if (i < 54) {
        const hot = i < 40;
        const push = 3 + random() * 7;
        // The first few hide the bomb as it vanishes.
        const first = i < 9;
        fire.set(
          i,
          first
            ? [center.x + Math.cos(angle) * 0.25, center.y + 0.35, center.z + Math.sin(angle) * 0.25, -0.05]
            : [middle + Math.cos(angle) * out * halfWidth * 0.32, 0.8 + random() * 0.5, center.z * 0.5 + Math.sin(angle) * out * 0.8, random() * (hot ? 0.12 : 0.35)],
          [Math.cos(angle) * push * 1.35, 1.5 + random() * 9, Math.sin(angle) * push * 0.7, 1.1 + random() * 1.5],
          [0.7 + random() * 0.95, hot ? 0.75 + random() * 0.35 : 0.3, 0, random()],
        );
      } else {
        const late = i >= 72;
        fire.set(
          i,
          [middle + Math.cos(angle) * out * halfWidth * 0.55, 0.15 + random() * 0.4, Math.sin(angle) * out * halfDepth * 0.7 - 0.3, late ? 1 + random() * 4 : 0.2 + random() * 0.7],
          [(random() - 0.5) * 2, 0.8 + random() * 1.4, (random() - 0.5) * 1.2, 2.8 + random() * 2.4],
          [late ? 0.35 + random() * 0.4 : 0.8 + random() * 0.6, 0, 0.35, random()],
        );
      }
    }
    // Sparks in the five suit colors, as it is a fireworks game, and drops where pieces hit the lake.
    const wet = bodies.filter(({ floor }) => floor < 0);
    for (let i = 0; i < 420; i++) {
      const angle = random() * 6.28;
      const drops = wet.length > 0 && i >= 240;
      if (drops) {
        const { to, flight, delay } = wet[i % wet.length]!;
        const speed = 0.4 + random() * 1.3;
        sparks.set(i, [to.x + Math.cos(angle) * 0.3, WATER_LEVEL, to.z + Math.sin(angle) * 0.2, flight + delay - 0.03], [Math.cos(angle) * speed, 2.5 + random() * 3.5, Math.sin(angle) * speed, 0.7 + random() * 0.4], [0.3, 0.42, 0.55, 0.025]);
      } else {
        const lift = random() * 1.5;
        const speed = 5 + random() * 9;
        const { r, g, b } = color.set(i % 3 ? SUITS[SUIT_NAMES[i % 5]!].spark : '#ffb347');
        sparks.set(i, [middle, 1.1, center.z * 0.5, random() * 0.08], [Math.cos(angle) * Math.cos(lift) * speed, Math.sin(lift) * speed * 1.25 + 1.5, Math.sin(angle) * Math.cos(lift) * speed, 0.8 + random() * 1.3], [r, g, b, 0.022]);
      }
    }
    ring.position.set(center.x, 0.95, center.z);
    scorch.position.set(middle, 0.012, -0.2);
    scorch.scale.set(halfWidth * 0.72, 1, halfDepth * 1.15);
    light.position.set(middle, 2.2, center.z);

    for (const { object } of hidden) object.visible = false;
    show([body, ...burning, puffs.mesh], false);
    scorch.visible = true;
    showPieces(true);
    show(blast, !gentle);
    onExplode?.();
  }

  function burnFuse(delta: number): void {
    sinceStrike.value += delta;
    puffs.mesh.visible = sinceStrike.value < 3;
    if (burn < 1) {
      burn = Math.min(1, burn + delta / BURN);
      length = burnFrom + (FUSE[strikes]! - burnFrom) * burn * burn * (3 - 2 * burn);
    } else if (strikes === STRIKES) clock += delta;
    const lit = clock === 0;
    show(burning, lit);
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
    show([...blast, scorch, veil], false);
    showPieces(false);
    body.visible = true;
    for (const { object, visible } of hidden) object.visible = visible;
    hidden = [];
    // Their own positions were never touched, so they go back exactly.
    for (const { object, source } of bodies) if (object === source) object.matrixWorldAutoUpdate = object.matrixWorldNeedsUpdate = true;
    bodies = [];
  }

  const bomb: Bomb = {
    group,
    get strikes() {
      return strikes;
    },
    get exploded() {
      return exploded;
    },
    shake,
    place(x, y, z, radius) {
      body.position.set(x, y, z);
      size = radius;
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
        show([...blast, scorch, puffs.mesh, veil], frame === 0);
        showPieces(frame === 0);
      }
      frame++;
      if (settled) return;
      if (!exploded) {
        burnFuse(delta);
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
      for (const item of bodies) pose(item, age);
      ring.scale.setScalar(0.5 + 8 * (1 - Math.exp(-age * 4)));
      // One flash that only fades.
      light.intensity = gentle ? 0 : 46 * Math.exp(-age * 3.2);
      const jolt = gentle ? 0 : 0.13 * Math.exp(-age * 4.5);
      shake.set(Math.sin(age * 47) * jolt, Math.sin(age * 61 + 1) * jolt, 0);
      if (gentle) dark.value = 1 - (age - SETTLED) / BEAT;
      if (age < SETTLED + (gentle ? BEAT : 0)) return;
      settled = true;
      light.intensity = dark.value = 0;
      show([...blast, veil], false);
    },
  };
  restore();
  return bomb;
}
