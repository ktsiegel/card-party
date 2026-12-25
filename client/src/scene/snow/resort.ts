import { BoxGeometry, type BufferGeometry, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, Quaternion, SphereGeometry, Vector3 } from 'three/webgpu';
import { attribute, normalGeometry, normalWorldGeometry, positionGeometry, smoothstep, varying, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Quality } from '../quality';
import { seededRandom } from '../shared';
import { landAt, LIFT, offLift, offRuns, RUNS } from './land';

// What people have put on the mountains: the forest that they left between the ski runs, the chairlift, and themselves.

const UP = new Vector3(0, 1, 0);
/** The blue air between us and them. */
const AIR = new Color(0.05, 0.075, 0.2);
/** Up to here firs grow, more or less. */
const TREELINE = 15;
const [FIRS, CHAIRS, SKIERS] = [14_000, 20, 14];
/** How high the cable hangs, how far apart its two sides are, and seconds for a chair to go up. */
const [CABLE, APART, RIDE] = [4.6, 1.5, 46];

const airy = (distance: number): number => (1 - Math.exp(-Math.max(0, distance - 60) * 0.0034)) * 0.55;

/** Paints a whole part. */
function dye(part: BufferGeometry, color: string): BufferGeometry {
  const { r, g, b } = new Color(color);
  const { count } = part.getAttribute('position');
  part.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  part.deleteAttribute('uv');
  return part.index ? part.toNonIndexed() : part;
}

function makeForest(): InstancedMesh {
  const random = seededRandom(47);
  const places: Vector3[] = [];
  for (let tries = 0; tries < 60_000 && places.length < FIRS; tries++) {
    const [across, far] = [(random() - 0.5) * 1.9, 76 + 190 * random() ** 1.35];
    const [x, z] = [Math.sin(across) * far, -Math.cos(across) * far];
    const y = landAt(x, z);
    // They thin out towards the peaks, and stand in stands with glades between them.
    const clumps = Math.sin(x * 0.09 + Math.sin(z * 0.05) * 2) * Math.cos(z * 0.08 + x * 0.03);
    if (y > TREELINE + clumps * 3 - random() ** 3 * 12 || clumps < random() * 0.6 - 1.0) continue;
    const steep = Math.hypot(landAt(x + 2, z) - y, landAt(x, z + 2) - y) / 2;
    if (steep > 2.6 || offRuns(x, z) < 0.3 + random() * 0.5 || offLift(x, z) < 2.6 + random()) continue;
    places.push(new Vector3(x, y, z));
  }
  const skirt = (radius: number, height: number, y: number) => new ConeGeometry(radius, height, 7, 1, true).translate(0, y, 0);
  const shape = mergeGeometries([skirt(0.27, 0.5, 0.33), skirt(0.21, 0.44, 0.57), skirt(0.14, 0.38, 0.81)]);
  const material = new MeshBasicNodeMaterial();
  const light = varying(attribute<'vec3'>('aLight', 'vec3'));
  const haze = varying(attribute<'float'>('aHaze', 'float'));
  // Snow on the upper side of each skirt, and on the side that the wind comes from.
  const under = varying(positionGeometry.y);
  const laden = smoothstep(0.35, 0.75, varying(normalWorldGeometry.x.mul(-0.3).add(normalWorldGeometry.z.mul(0.12)).add(0.34)).add(under.mul(9).sin().mul(0.16)).add(under.mul(0.16)));
  const color = vec3(0.02, 0.05, 0.085).mul(laden.oneMinus()).add(vec3(0.62, 0.72, 0.95).mul(laden).mul(0.29)).mul(light);
  // Dark at the foot, where the next one stands in the way of the sky.
  const foot = smoothstep(0.02, 0.45, under).mul(0.55).add(0.45);
  material.colorNode = color.mul(foot).mul(haze.oneMinus()).add(vec3(AIR.r, AIR.g, AIR.b).mul(haze));
  const firs = new InstancedMesh(shape, material, places.length);
  const [lights, hazes]: [number[], number[]] = [[], []];
  places.forEach((place, i) => {
    const tall = (1.5 + random() ** 1.6 * 2.1) * (1 + 0.25 * MathUtils.smoothstep(place.length(), 150, 260));
    firs.setMatrixAt(i, new Matrix4().compose(place.clone().setY(place.y - 0.2), new Quaternion().setFromAxisAngle(UP, random() * 6.28), new Vector3(tall * 1.05, tall, tall * 1.05)));
    // The last sun is only on the highest ones.
    const sun = MathUtils.smoothstep(place.y + (random() - 0.5) * 6, 2, 16) * 0.8;
    lights.push(0.75 + sun * 1.1, 0.8 + sun * 0.25, 1 - sun * 0.25);
    hazes.push(airy(place.length()));
  });
  shape.setAttribute('aLight', new InstancedBufferAttribute(new Float32Array(lights), 3));
  shape.setAttribute('aHaze', new InstancedBufferAttribute(new Float32Array(hazes), 1));
  firs.frustumCulled = false;
  return firs;
}

/** Somewhere along the lift, from 0 at the bottom to 1 at the top, on the cable at one `side`. It hangs a little between its towers. */
const TOWERS = 7;
const across = LIFT.to.clone().sub(LIFT.from).setY(0).normalize().cross(UP);
const tops = Array.from({ length: TOWERS }, (_, i) => {
  const { x, z } = LIFT.from.clone().lerp(LIFT.to, i / (TOWERS - 1));
  return new Vector3(x, landAt(x, z) + CABLE, z);
});
function onCable(share: number, side: number): Vector3 {
  const at = MathUtils.clamp(share, 0, 1) * (TOWERS - 1);
  const i = Math.min(TOWERS - 2, Math.floor(at));
  const point = tops[i]!.clone().lerp(tops[i + 1]!, at - i);
  point.y -= 4 * (at - i) * (1 - at + i) * 0.55;
  return point.addScaledVector(across, side * APART);
}

/** A bar from one point to another. */
function bar(from: Vector3, to: Vector3, thick: number, color: string): BufferGeometry {
  const line = to.clone().sub(from);
  const part = new CylinderGeometry(thick, thick, line.length(), 5, 1, true);
  part.applyQuaternion(new Quaternion().setFromUnitVectors(UP, line.clone().normalize()));
  const middle = from.clone().add(to).divideScalar(2);
  return dye(part.translate(middle.x, middle.y, middle.z), color);
}

function painted(parts: BufferGeometry[]): { geometry: BufferGeometry; material: MeshBasicNodeMaterial } {
  const material = new MeshBasicNodeMaterial();
  const lit = varying(normalGeometry.y.mul(0.35).add(normalGeometry.x.mul(-0.12)).add(0.75));
  material.colorNode = varying(attribute<'vec3'>('color', 'vec3')).mul(lit);
  return { geometry: mergeGeometries(parts), material };
}

function makeTowers(): Mesh {
  const steel = '#232b49';
  const parts: BufferGeometry[] = [];
  const turn = new Quaternion().setFromAxisAngle(UP, Math.atan2(across.x, across.z));
  tops.forEach((top) => {
    parts.push(bar(top.clone().setY(top.y - CABLE - 1), top.clone().setY(top.y + 0.35), 0.24, steel));
    parts.push(bar(top.clone().addScaledVector(across, -APART - 0.5), top.clone().addScaledVector(across, APART + 0.5), 0.17, steel));
  });
  for (const side of [-1, 1]) {
    for (let i = 0; i < 48; i++) parts.push(bar(onCable(i / 48, side), onCable((i + 1) / 48, side), 0.075, '#1a2140'));
  }
  // A hut at each end, with snow on its roof and light in its window.
  for (const { x, y, z } of [LIFT.from, LIFT.to]) {
    const place = (part: BufferGeometry, up: number) => part.applyQuaternion(turn).translate(x, y + up, z);
    parts.push(dye(place(new BoxGeometry(3, 1.7, 3.9), 4.4), '#5b2a26'));
    parts.push(dye(place(new BoxGeometry(3.7, 0.5, 4.7), 5.45), '#8f9bcf'));
    parts.push(dye(place(new BoxGeometry(3.1, 0.6, 2.4), 4.5), '#ffbf6a'));
    for (const out of [-1.3, 1.3]) parts.push(dye(place(new BoxGeometry(0.5, 4.5, 0.5).translate(0, 0, out), 1.6), steel));
  }
  const { geometry, material } = painted(parts);
  const towers = new Mesh(geometry, material);
  towers.frustumCulled = false;
  return towers;
}

function makeChairs(): InstancedMesh {
  const dark = '#141a33';
  const { geometry, material } = painted([
    bar(new Vector3(), new Vector3(0, -1.3, 0), 0.07, dark),
    dye(new BoxGeometry(1.7, 0.16, 0.6).translate(0, -1.95, 0.15), '#c8372f'),
    dye(new BoxGeometry(1.7, 0.75, 0.14).translate(0, -1.6, -0.15), '#c8372f'),
    dye(new BoxGeometry(1.8, 0.1, 0.1).translate(0, -1.25, 0), dark),
    // Two people, in helmets.
    ...([[-0.42, '#3f62b5', '#f2f2f2'], [0.42, '#d9a13a', '#a8322c']] as const).flatMap(([x, coat, helmet]) => [
      dye(new CapsuleGeometry(0.23, 0.32, 3, 8).translate(x, -1.5, 0.1), coat),
      dye(new SphereGeometry(0.2, 8, 6).translate(x, -1, 0.12), helmet),
      dye(new CapsuleGeometry(0.1, 0.45, 2, 6).rotateX(0.35).translate(x, -2.2, 0.5), '#2a3150'),
      dye(new BoxGeometry(0.2, 0.05, 1.3).translate(x, -2.5, 0.6), dark),
    ]),
  ]);
  const chairs = new InstancedMesh(geometry, material, CHAIRS);
  chairs.frustumCulled = false;
  return chairs;
}

function makeSkiers(): InstancedMesh {
  const material = new MeshBasicNodeMaterial();
  // Black is where the coat is, which each has in its own color.
  const dyed = varying(attribute<'vec3'>('color', 'vec3'));
  const coat = varying(attribute<'vec3'>('aCoat', 'vec3'));
  material.colorNode = dyed.add(coat.mul(smoothstep(0.004, 0, dyed.length()))).mul(varying(normalGeometry.y.mul(0.3).add(0.75)));
  const [coated, trousers, dark] = ['#000000', '#2a3150', '#1b2038'];
  const geometry = mergeGeometries([
    // Knees bent, leaning into the slope.
    dye(new CapsuleGeometry(0.11, 0.42, 2, 6).rotateX(0.35).translate(-0.17, 0.36, -0.02), trousers),
    dye(new CapsuleGeometry(0.11, 0.42, 2, 6).rotateX(0.35).translate(0.17, 0.36, -0.02), trousers),
    dye(new CapsuleGeometry(0.25, 0.42, 3, 8).rotateX(0.35).translate(0, 0.98, 0.06), coated),
    ...[-1, 1].map((side) => dye(new CapsuleGeometry(0.08, 0.4, 2, 6).rotateX(-0.9).rotateZ(side * 0.35).translate(side * 0.32, 1, 0.25), coated)),
    dye(new SphereGeometry(0.21, 8, 6).translate(0, 1.52, 0.2), dark),
    dye(new SphereGeometry(0.17, 8, 6).translate(0, 1.47, 0.27), '#f0b58e'),
    ...[-1, 1].flatMap((side) => [
      dye(new BoxGeometry(0.13, 0.06, 1.9).translate(side * 0.17, 0, 0.05), dark),
      dye(new CylinderGeometry(0.025, 0.025, 1.15, 4).rotateX(-0.7).translate(side * 0.48, 0.65, -0.05), dark),
    ]),
  ]);
  const coats = ['#e2483d', '#f0b13a', '#36b3a0', '#e873a8', '#4a86e0', '#f2f2f2'].map((color) => new Color(color));
  geometry.setAttribute('aCoat', new InstancedBufferAttribute(new Float32Array(Array.from({ length: SKIERS }, (_, i) => coats[i % coats.length]!.toArray()).flat()), 3));
  const skiers = new InstancedMesh(geometry, material, SKIERS);
  skiers.frustumCulled = false;
  return skiers;
}

export interface Resort {
  group: Group;
  setQuality(quality: Quality): void;
  /** Moves the lift and the skiers. */
  update(seconds: number): void;
}

/** In the mountains' own space, with the viewer's eye at the origin. */
export function makeResort(): Resort {
  const [forest, chairs, skiers] = [makeForest(), makeChairs(), makeSkiers()];
  const group = new Group().add(forest, makeTowers(), chairs, skiers);
  const [matrix, turn, one, before, after] = [new Matrix4(), new Quaternion(), new Vector3(1, 1, 1), new Vector3(), new Vector3()];
  const uphill = Math.atan2(LIFT.to.x - LIFT.from.x, LIFT.to.z - LIFT.from.z);
  return {
    group,
    setQuality: ({ particles }) => void (forest.count = Math.round(forest.instanceMatrix.count * (0.45 + 0.55 * particles))),
    update(seconds) {
      for (let i = 0; i < CHAIRS; i++) {
        // Up on one side, and down on the other.
        const round = ((i / CHAIRS + seconds / RIDE / 2) % 1) * 2;
        const side = round < 1 ? 1 : -1;
        turn.setFromAxisAngle(UP, uphill + (side > 0 ? 0 : Math.PI));
        chairs.setMatrixAt(i, matrix.compose(onCable(round < 1 ? round : 2 - round, side), turn, one));
      }
      chairs.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < SKIERS; i++) {
        const { points, wide } = RUNS[[0, 1, 3, 0, 2, 4, 1, 0, 3, 2, 0, 6, 7, 1][i]!]!;
        const share = (seconds / (points.length * 0.62) + i * 0.618) % 1;
        /** Swings from one side of the run to the other. */
        const at = (along: number, onto: Vector3): Vector3 => {
          const step = MathUtils.clamp(along, 0, 0.999) * (points.length - 1);
          const [a, b] = [points[Math.floor(step)]!, points[Math.floor(step) + 1]!];
          const swing = Math.sin(step * 1.5 + i) * wide * 0.55;
          const way = after.copy(b).sub(a).setY(0).normalize();
          onto.lerpVectors(a, b, step % 1);
          return onto.set(onto.x - way.z * swing, onto.y + 0.15, onto.z + way.x * swing);
        };
        const here = at(share, new Vector3());
        const next = at(share + 0.004, before);
        turn.setFromAxisAngle(UP, Math.atan2(next.x - here.x, next.z - here.z));
        skiers.setMatrixAt(i, matrix.compose(here, turn, one));
      }
      skiers.instanceMatrix.needsUpdate = true;
    },
  };
}
