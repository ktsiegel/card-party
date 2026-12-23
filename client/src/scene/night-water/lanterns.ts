import {
  AdditiveBlending,
  type BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  PointLight,
  Quaternion,
  Sprite,
  SpriteNodeMaterial,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  exp,
  float,
  frontFacing,
  instanceIndex,
  mix,
  normalGeometry,
  normalView,
  positionGeometry,
  positionViewDirection,
  positionWorld,
  smoothstep,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAMPS, standIn } from '../animal-light';
import { noise, seededRandom, time, UNREFLECTED } from '../shared';
import { placeBoats, WANDER } from './fleet';
import { type Lantern, LANTERNS, nightLift, postOf, WATER_LEVEL } from './lake';

/** Tall enough to read as a paper lantern: a barrel shape with fine bamboo ribs. */
const HEIGHT = 2.35;
const RIBS = 15;

function paperMaterial(brightness: number): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  const up = positionGeometry.y.div(HEIGHT).add(0.5);
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  // The candle hangs low in the middle, so paper seen face-on near it is the brightest.
  const candle = exp(up.sub(0.42).pow(2).mul(-9)).mul(facing.pow(1.5).mul(0.85).add(0.15));
  const rib = up.mul(RIBS).fract().sub(0.5).abs().mul(2);
  const bamboo = smoothstep(0.78, 0.98, rib);
  const fibre = noise(vec2(uv().x.mul(3), up.mul(1.6))).r.sub(0.5);
  const flicker = time.mul(2.3).sin().mul(time.mul(3.7).sin()).mul(0.035).add(1);
  const paper = mix(vec3(0.62, 0.085, 0.012), vec3(1, 0.55, 0.19), candle);
  material.colorNode = paper
    .mul(candle.mul(3.1).add(0.34))
    .mul(fibre.mul(0.5).add(1))
    .mul(bamboo.mul(0.42).oneMinus())
    .mul(flicker.mul(brightness));
  return material;
}

/** The soft glow of light caught in the damp air round a lantern. */
function makeHalo(size: number, strength: number): Sprite {
  const material = new SpriteNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const reach = uv().sub(0.5).length().mul(2);
  const wisps = noise(uv().mul(0.22).add(vec2(time.mul(0.006), time.mul(-0.004)))).r.add(0.5);
  const fall = exp(reach.mul(-4.2)).sub(Math.exp(-4.2)).max(0);
  // Paler further out: pure orange over the blue night would turn mauve.
  const color = mix(vec3(0.72, 0.6, 0.46), vec3(1, 0.47, 0.17), exp(reach.mul(-3)));
  const light = color.mul(fall.mul(wisps).mul(strength));
  // Drawn over the lake at night, about this blue.
  material.colorNode = light.add(nightLift(light.add(vec3(0.012, 0.04, 0.1))));
  const halo = new Sprite(material);
  halo.scale.setScalar(size);
  halo.layers.set(UNREFLECTED);
  return halo;
}

function makeHangingLantern({ radius, brightness }: Lantern, wood: MeshStandardNodeMaterial): Group {
  const profile = Array.from({ length: RIBS * 6 + 1 }, (_, i) => {
    const up = i / (RIBS * 6);
    const barrel = 1 - Math.abs(up * 2 - 1) ** 2.6 * 0.4;
    const pleat = Math.abs(((up * RIBS) % 1) - 0.5) * 2;
    return new Vector2(barrel - pleat ** 3 * 0.028, (up - 0.5) * HEIGHT);
  });
  const paper = new Mesh(new LatheGeometry(profile, 72), paperMaterial(brightness));
  const lantern = new Group();
  lantern.add(paper);
  // Wooden hoops hold the paper at both ends, and the candle shines up through the open top one.
  const hoop = [[0.4, -0.1], [0.63, -0.1], [0.67, -0.07], [0.67, 0.05], [0.63, 0.09], [0.45, 0.09], [0.4, 0.05], [0.4, -0.1]];
  const ring = new LatheGeometry(hoop.map(([x, y]) => new Vector2(x, y)), 48);
  for (const end of [-1, 1]) {
    const cap = new Mesh(ring, wood);
    cap.position.y = end * (HEIGHT / 2 + 0.03);
    lantern.add(cap);
  }
  const inside = new MeshBasicNodeMaterial();
  inside.colorNode = mix(vec3(1, 0.5, 0.16), vec3(0.42, 0.09, 0.015), uv().sub(0.5).length().mul(2)).mul(brightness);
  const opening = new Mesh(new CircleGeometry(0.42, 32), inside);
  opening.rotation.x = -Math.PI / 2;
  opening.position.y = HEIGHT / 2;
  // A bamboo rod across the hoop, for the cord to hold.
  const rod = new Mesh(new CylinderGeometry(0.035, 0.035, 1.2, 8), wood);
  rod.rotation.z = Math.PI / 2;
  rod.position.y = HEIGHT / 2 + 0.1;
  lantern.add(opening, rod);
  const cord = new Mesh(new CylinderGeometry(0.022, 0.022, 1.5, 8), wood);
  cord.position.y = HEIGHT / 2 + 0.8;
  const tassel = new Mesh(
    new LatheGeometry([new Vector2(0, 0.62), new Vector2(0.05, 0.58), new Vector2(0.075, 0.42), new Vector2(0.05, 0.38), new Vector2(0.1, 0)], 16),
    new MeshStandardNodeMaterial({ color: '#8a1d0c', roughness: 0.9, emissive: '#5a1206', emissiveIntensity: 0.35 }),
  );
  tassel.position.y = -HEIGHT / 2 - 0.68;
  lantern.add(cord, tassel);
  lantern.scale.setScalar(radius);
  return lantern;
}

/** A round post on the dock's edge, with an arm and a brace that carry the lantern. */
function makePost(lantern: Lantern): BufferGeometry {
  const { position, radius } = lantern;
  const side = Math.sign(position.x);
  const armHeight = position.y + radius * 2.68;
  const postX = postOf(lantern).x;
  const parts: BufferGeometry[] = [];
  /** A pole between two points, its thickness easing from one end to the other. */
  function pole(from: Vector3, to: Vector3, start: number, end: number, sides = 14): void {
    const along = to.clone().sub(from);
    const length = along.length();
    const geometry = new CylinderGeometry(end, start, length, sides, 1);
    const map = geometry.getAttribute('uv');
    for (let i = 0; i < map.count; i++) map.setXY(i, map.getY(i) * length + parts.length * 1.7, map.getX(i) * 0.6 - 0.3);
    geometry.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), along.normalize()));
    const middle = from.clone().add(to).multiplyScalar(0.5);
    parts.push(geometry.translate(middle.x, middle.y, middle.z));
  }
  const at = (x: number, y: number, z = 0): Vector3 => new Vector3(postX - side * x, y, position.z + z);
  pole(at(0, 0), at(0, armHeight + 0.34), 0.125, 0.1);
  // A small turned cap sheds the rain.
  pole(at(0, armHeight + 0.34), at(0, armHeight + 0.39), 0.15, 0.15);
  pole(at(0, armHeight + 0.39), at(0, armHeight + 0.5), 0.14, 0.02);
  pole(at(-0.32, armHeight + 0.035), at(1.42, armHeight + 0.085), 0.066, 0.05, 10);
  pole(at(0, armHeight - 0.72), at(0.66, armHeight + 0.02), 0.045, 0.04, 8);
  // Rope lashed round the joints, and over the arm where the cord hangs.
  for (const y of [-0.075, -0.045, 0.15, 0.18]) pole(at(0, armHeight + y - 0.014), at(0, armHeight + y + 0.014), 0.122, 0.122);
  for (const x of [1.12, 1.15, 1.18]) pole(at(x - 0.013, armHeight + 0.077), at(x + 0.013, armHeight + 0.077), 0.066, 0.066, 10);
  return mergeGeometries(parts);
}

export interface Lanterns {
  group: Group;
  update(seconds: number): void;
}

const FLOATING = 14;
const FLOAT_HEIGHT = 0.36;

/** Small paper lanterns set adrift on the lake: a paper box round a candle, on a square of wood. */
function makeFleet(): { fleet: InstancedMesh; glow: InstancedMesh } {
  const paper = new CylinderGeometry(0.185, 0.165, FLOAT_HEIGHT, 4, 1, true);
  const raft = new CylinderGeometry(0.235, 0.215, 0.06, 4).translate(0, -FLOAT_HEIGHT / 2 + 0.01, 0);
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  const seed = float(instanceIndex).mul(0.618).fract();
  const up = positionGeometry.y.div(FLOAT_HEIGHT).add(0.5);
  const across = uv().x.mul(4).fract().sub(0.5).abs().mul(2);
  const flicker = time.mul(seed.mul(1.4).add(1.9)).add(seed.mul(30)).sin().mul(time.mul(3.1).add(seed.mul(17)).sin()).mul(0.07).add(1);
  // Brightest round the flame, low in the middle of each side.
  const flame = exp(up.sub(0.3).pow(2).mul(-5).sub(across.pow(2).mul(0.9)));
  const frame = smoothstep(0.84, 0.95, across).max(smoothstep(0.9, 0.95, up)).mul(0.72).oneMinus();
  const inside = frontFacing.select(float(1), float(1.25));
  const lit = mix(vec3(0.72, 0.12, 0.014), vec3(1, 0.58, 0.2), flame).mul(flame.mul(2.6).add(0.35)).mul(frame.mul(inside));
  const wooden = smoothstep(0.238, 0.242, positionGeometry.xz.length().add(smoothstep(0.1, 0.12, up).oneMinus().mul(0.2)));
  material.colorNode = mix(lit, vec3(0.05, 0.02, 0.008), wooden).mul(flicker.mul(seed.mul(0.3).add(0.85)));
  const fleet = new InstancedMesh(mergeGeometries([paper, raft]).rotateY(Math.PI / 4), material, FLOATING);

  // Light spilt on the ripples round each one, and caught in the damp air above it.
  const pool = new PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2).translate(0, -0.13, 0);
  const air = new PlaneGeometry(1.7, 1.7).translate(0, 0, 0.27);
  const light = new MeshBasicNodeMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
  const flat = normalGeometry.y;
  const fall = exp(uv().sub(0.5).length().mul(-9)).sub(Math.exp(-4.5)).max(0);
  // The upright part fades out just above the water, or it would end there in a line.
  const clear = smoothstep(-0.14, 0.12, positionGeometry.y).max(flat);
  const ripple = smoothstep(0.42, 0.6, noise(positionWorld.xz.mul(vec2(0.16, 0.42)).add(time.mul(vec2(0.012, 0.02)))).r);
  light.colorNode = vec3(1, 0.4, 0.11).mul(fall.mul(clear).mul(mix(0.2, ripple.mul(0.42).add(0.02), flat)).mul(flicker));
  const glow = new InstancedMesh(mergeGeometries([pool, air]), light, FLOATING);
  glow.layers.set(UNREFLECTED);
  fleet.frustumCulled = glow.frustumCulled = false;
  return { fleet, glow };
}

export function makeLanterns(wood: MeshStandardNodeMaterial): Lanterns {
  const group = new Group();

  const swinging = LANTERNS.map((lantern, i) => {
    // Hung from a point above, so it swings rather than spins.
    const drop = lantern.radius * (HEIGHT / 2 + 1.5);
    const pivot = new Group();
    pivot.position.copy(lantern.position).y += drop;
    const body = makeHangingLantern(lantern, wood);
    body.position.y = -drop;
    const halo = makeHalo(lantern.radius * 10, 0.55 * lantern.brightness);
    // Nearer than the lantern, so that it isn't cut through, yet behind the cards.
    halo.position.set(0, -drop, 1.15);
    pivot.add(body, halo);
    const light = standIn(new PointLight('#ff9a4c', 56 * lantern.brightness, 0, 2));
    light.position.copy(lantern.position);
    group.add(pivot, light);
    // The same light for the animals.
    LAMPS[i]!.position.value.copy(lantern.position);
    LAMPS[i]!.color.value.setRGB(1, 0.6, 0.28).multiplyScalar(lantern.brightness);
    return pivot;
  });

  group.add(new Mesh(mergeGeometries(LANTERNS.map(makePost)), wood));

  const random = seededRandom(5);
  const { fleet, glow } = makeFleet();
  const boats = placeBoats(FLOATING + 1, random).map((boat) => ({ ...boat, turn: random() * 6.28, phase: random() * 6.28 }));
  // The one nearest the dock would hide behind the far hand.
  boats.sort((a, b) => a.z - b.z).pop();
  group.add(fleet, glow);

  const matrix = new Matrix4();
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  const vertical = new Vector3(0, 1, 0);
  const sideways = new Vector3(0.6, 0, 0.8);
  const upright = new Quaternion();
  const rocking = new Quaternion();

  return {
    group,
    update(seconds) {
      swinging.forEach((pivot, i) => {
        pivot.rotation.z = Math.sin(seconds * 0.9 + i * 2) * 0.022 + Math.sin(seconds * 0.37 + i) * 0.014;
        pivot.rotation.x = Math.sin(seconds * 0.71 + i * 4) * 0.016;
      });
      boats.forEach((boat, i) => {
        position.set(
          boat.x + Math.sin(seconds * 0.06 + boat.phase) * WANDER.x,
          WATER_LEVEL + 0.15 + Math.sin(seconds * 1.1 + boat.phase) * 0.018,
          boat.z + Math.cos(seconds * 0.05 + boat.phase) * WANDER.z,
        );
        glow.setMatrixAt(i, matrix.compose(position, upright, scale.setScalar(boat.size)));
        // Each turns slowly and rocks as the ripples pass under it.
        quaternion.setFromAxisAngle(vertical, boat.turn + Math.sin(seconds * 0.11 + boat.phase) * 0.5);
        rocking.setFromAxisAngle(sideways, Math.sin(seconds * 1.3 + boat.phase * 3) * 0.05);
        fleet.setMatrixAt(i, matrix.compose(position, quaternion.premultiply(rocking), scale.setScalar(boat.size)));
      });
      fleet.instanceMatrix.needsUpdate = glow.instanceMatrix.needsUpdate = true;
    },
  };
}
