import {
  type BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  Shape,
  TorusGeometry,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { attribute, float, luminance, mix, normalGeometry, normalWorldGeometry, positionWorld, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Arrangement, TABLE_TOP } from '../setting';
import { type Float, noise, seededRandom, type Vec2, type Vec3 } from '../shared';
import { bakeWood, timber, woodMaterial } from '../wood';
import { RIVER } from './course';

/** The deck is built this far from its middle to its sides, then stretched to fit. */
const RADIUS = 3;
const THICKNESS = 0.17;
/** Where the deck ends, as shares of its depth, and how much narrower it gets towards the back, which leaves room for the tubes there. */
const [FRONT, BACK, CUT] = [0.9, 0.94, 0.5];
/** Half its width and depth. */
const size = uniform(new Vector2(6, 2.5));

/** How wide the deck is at a depth, from -1 at the back to 1, as shares. */
const reach = (depth: number): number => Math.min(1 + CUT * depth, 1 - 0.5 * Math.max(0, depth - 0.3) ** 2);

/** 1 while the raft is whole, and 0 once it is blown to pieces. */
export const whole = uniform(1);

/** The raft's sides, front, back and cut corners: which way each faces, with x to the right or left alike, and how far out it is. */
const edges = Array.from({ length: 4 }, () => uniform(new Vector3()));

export function setEdges({ x, z }: Arrangement['table']): void {
  const long = Math.hypot(z, CUT * x);
  [[1, 0, x], [0, 1, z * FRONT], [0, -1, z * BACK], [z / long, (-CUT * x) / long, (x * z) / long]].forEach((edge, i) => edges[i]!.value.fromArray(edge));
}

/** How far a point of the water is from the raft's edge. Negative under it. */
export const fromRaft = (at: Vec2): Float =>
  edges.reduce<Float>((most, edge) => most.max(vec2(at.x.abs(), at.y).dot(edge.xy).sub(edge.z)), float(-9));

/** The same, outside shaders. */
export const roomAt = (x: number, z: number): number => Math.max(...edges.map(({ value }) => Math.abs(x) * value.x + z * value.y - value.z));

/** Where the logs lie, as shares of the raft's width, and how thick they are. */
const LOGS = [-0.8, -0.41, 0, 0.41, 0.8];
const LOG = 0.31;

/** How far a point of the water is from the nearest log, in front of the raft. */
export const fromLogs = (at: Vec2): Float =>
  LOGS.reduce<Float>((nearest, log) => nearest.min(vec2(at.x.sub(size.x.mul(log)).abs().sub(LOG * 0.95).max(0), at.y.sub(size.y.mul(FRONT).add(0.14)).max(at.y.negate().sub(size.y.mul(BACK))).max(0)).length()), float(9));

/** Thick planks laid side by side, none quite as long as the next. `aPlank` is the same as for the night lake's table. */
function deckShape(): BufferGeometry {
  const random = seededRandom(17);
  const widths = [0.67, 0.75, 0.63, 0.7, 0.67, 0.76, 0.64, 0.7];
  let back = -RADIUS * BACK;
  const planks = widths.map((width, i) => {
    const [from, to] = [back + 0.022, back + width - 0.022];
    const middle = back + width / 2;
    back += width;
    const long = RADIUS * Math.min(reach(from / RADIUS), reach(to / RADIUS));
    const outline = [-1, 1].flatMap((side) => {
      const [end, askew] = [long - random() * 0.09, (random() - 0.5) * 0.03];
      return Array.from({ length: 7 }, (_, step) => {
        const across = side > 0 ? step / 6 : 1 - step / 6;
        return new Vector2(side * (end + askew * (across - 0.5) + (random() - 0.5) * 0.008), from + (to - from) * across);
      });
    });
    const bevel = 0.026;
    const plank = new ExtrudeGeometry(new Shape(outline), { depth: THICKNESS - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2 });
    plank.rotateX(Math.PI / 2).translate(0, -random() * 0.012 - bevel, 0);
    const smooth = toCreasedNormals(plank, 0.75);
    const look = [middle, i + width / 2, random() * 0.9, random()];
    smooth.setAttribute('aPlank', new Float32BufferAttribute(Array.from({ length: smooth.getAttribute('position').count }, () => look).flat(), 4));
    return smooth;
  });
  return mergeGeometries(planks);
}

/** Darker and greener towards the water, which soaks into the wood. */
const soaked = (color: Vec3): Vec3 => {
  const rise = positionWorld.y.sub(RIVER).add(noise(positionWorld.xz.mul(0.4)).r.sub(0.5).mul(0.12));
  const wet = smoothstep(0.26, 0.08, rise);
  const moss = smoothstep(0.16, 0.02, rise).mul(0.6);
  return mix(color.mul(wet.mul(0.66).oneMinus()), vec3(0.03, 0.045, 0.012), moss);
};

export interface Raft {
  darkWood: MeshStandardNodeMaterial;
  /** Its deck, logs and ropes. */
  parts: Mesh[];
  arrange(table: Arrangement['table']): void;
}

/** A deck of planks lashed to five logs, half under water. */
export function makeRaft(renderer: WebGPURenderer): Raft {
  const boards = bakeWood(renderer, new Vector2(14, 6), 0.75);
  const plank = attribute('aPlank', 'vec4');
  const offMiddle = positionWorld.z.sub(plank.x.mul(size.y).div(RADIUS));
  const across = offMiddle.add(TABLE_TOP - 0.05).sub(positionWorld.y.min(TABLE_TOP - 0.05)).clamp(-0.36, 0.36);
  const { material, sample } = woodMaterial(boards, vec2(positionWorld.x.add(plank.z), plank.y.floor().add(0.5).mul(0.75).sub(3).add(across)), 0.95);

  // Bleached by sun and river, each plank differently, and darker in the gaps.
  const bleached = vec3(1.12, 0.9, 0.66).mul(luminance(sample.rgb).mul(1.25).add(0.03));
  const faded = noise(positionWorld.xz.mul(vec2(0.04, 0.13)).add(plank.w)).r;
  const planed = mix(sample.rgb.mul(1.15), bleached, faded.mul(0.5).add(0.35)).mul(plank.w.mul(0.5).add(0.78));
  const toSeam = plank.y.fract().mul(size.y).div(RADIUS).sub(offMiddle.abs());
  const seam = smoothstep(0.015, 0.08, toSeam).mul(0.7).add(0.3);
  const pegged = smoothstep(0.045, 0.034, LOGS.reduce<Float>((nearest, log) => nearest.min(vec2(positionWorld.x.sub(size.x.mul(log)), offMiddle.abs().sub(0.13)).length()), float(9)));
  const sawn = smoothstep(0.55, 0.85, normalWorldGeometry.x.abs());
  // Splashed along its edges.
  const splashed = smoothstep(-0.5, 0.02, fromRaft(positionWorld.xz).add(faded.sub(0.5).mul(0.9))).mul(0.42);
  const wooden = mix(mix(planed, vec3(0.05, 0.026, 0.012), pegged.mul(0.85)), vec3(0.26, 0.16, 0.085).mul(sample.r.add(0.75)), sawn).mul(seam).mul(splashed.oneMinus());
  material.colorNode = wooden;
  material.emissiveNode = wooden.mul(0.12);
  const deck = new Mesh(deckShape(), material);
  deck.position.y = TABLE_TOP;

  // One unit long and one thick, with its bark along it and its rings at the ends.
  const bark = new MeshStandardNodeMaterial({ roughness: 0.95 });
  // Both from the shape itself, as the logs keep their look when they are blown about.
  const end = smoothstep(0.7, 0.9, normalGeometry.z.abs());
  const fromMiddle = uv().sub(0.5).length().mul(2);
  const furrows = noise(vec2(uv().x.mul(1.1), positionWorld.z.mul(0.12))).r;
  const rings = fromMiddle.add(furrows.mul(0.05)).mul(34).sin().mul(0.14).add(0.86);
  const barked = mix(vec3(0.07, 0.04, 0.022), vec3(0.26, 0.15, 0.08), smoothstep(0.32, 0.68, furrows));
  const cut = vec3(0.5, 0.31, 0.16).mul(rings).mul(smoothstep(1.02, 0.86, fromMiddle).mul(0.6).add(0.4));
  const log = soaked(mix(barked, cut, end));
  bark.colorNode = log;
  bark.emissiveNode = log.mul(0.14);
  const round = new CylinderGeometry(1, 1, 1, 22, 1).rotateX(Math.PI / 2);
  const logs = new InstancedMesh(round, bark, LOGS.length * 2);

  const hemp = new MeshStandardNodeMaterial({ roughness: 1 });
  const twist = uv().x.mul(70).add(uv().y.mul(2)).fract().sub(0.5).abs().mul(2);
  const rope = soaked(mix(vec3(0.2, 0.12, 0.055), vec3(0.62, 0.45, 0.24), twist));
  hemp.colorNode = rope;
  hemp.emissiveNode = rope.mul(0.12);
  const loop = mergeGeometries([-0.055, 0, 0.055].map((z, i) => new TorusGeometry(1.055, 0.085, 6, 22).rotateY((i - 1) * 0.05).translate(0, 0, z * 3.1)));
  const ropes = new InstancedMesh(loop, hemp, LOGS.length);

  const parts = [deck, logs, ropes];
  for (const part of parts) {
    part.castShadow = part.receiveShadow = true;
    part.frustumCulled = false;
  }
  return {
    darkWood: timber(boards, 0.6),
    parts,
    arrange({ x, z }) {
      size.value.set(x, z);
      setEdges({ x, z });
      deck.scale.set(x / RADIUS, 1, z / RADIUS);
      const random = seededRandom(6);
      const still = new Quaternion();
      // Each is in two lengths, joined out of sight.
      LOGS.forEach((share, i) => {
        const back = -z * Math.min(BACK, (1 - Math.abs(share)) / CUT) + 0.12;
        const front = z * FRONT + 0.1 + random() * 0.08;
        const thick = LOG * (0.92 + random() * 0.14);
        const at = new Vector3(x * share, TABLE_TOP - THICKNESS - thick + 0.015, 0);
        const middle = (back + front) / 2;
        for (const [j, from, to] of [[0, back, middle], [1, middle, front]] as const) {
          logs.setMatrixAt(i * 2 + j, new Matrix4().compose(at.setZ((from + to) / 2), still, new Vector3(thick, thick, to - from)));
        }
        ropes.setMatrixAt(i, new Matrix4().compose(at.setZ(front - 0.15), still, new Vector3(thick, thick, thick)));
      });
      logs.instanceMatrix.needsUpdate = ropes.instanceMatrix.needsUpdate = true;
    },
  };
}
