import { type BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial, Shape, Vector2 } from 'three/webgpu';
import { attribute, float, luminance, mix, normalWorldGeometry, positionWorld, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Arrangement, TABLE_TOP } from '../setting';
import { noise, seededRandom } from '../shared';
import { type Boards, woodMaterial } from '../wood';
import { plate, PLATES } from './gear';
import { lit } from './light';

/** The top is built this far from its middle to its sides, then stretched to fit. */
const RADIUS = 3;
const THICKNESS = 0.24;
const BOARDS = 9;
/** Half its width and depth. */
export const size = uniform(new Vector2(6, 2.5));
/** Where its legs stand, as shares of that. */
const STANCE = { x: 0.62, z: 0.6 };
/** The width of the rubber round its edge. */
const RIM = 0.17;

/** How far it reaches to the side at a depth, both as shares: a rectangle with round ends. */
const reach = (depth: number): number => (1 - Math.abs(depth) ** 3.4) ** (1 / 3.4);

/** Boards side by side, as on a platform for lifting. `aPlank` is the same as for the night lake's table. */
function topShape(): BufferGeometry {
  const random = seededRandom(8);
  const deep = (RADIUS * 2) / BOARDS;
  return mergeGeometries(
    Array.from({ length: BOARDS }, (_, i) => {
      const [from, to] = [-RADIUS + i * deep, -RADIUS + (i + 1) * deep];
      const steps = i === 0 || i === BOARDS - 1 ? 26 : 8;
      // The outermost ones end in a curve, where the steps have to be closest.
      const depth = (t: number): number => (i === 0 ? from + (to - from) * t ** 3 : i === BOARDS - 1 ? to - (to - from) * (1 - t) ** 3 : from + (to - from) * t);
      const edge = (side: number): Vector2[] =>
        Array.from({ length: steps + 1 }, (_, step) => {
          const z = depth(side > 0 ? step / steps : 1 - step / steps);
          return new Vector2(side * reach(z / RADIUS) * RADIUS, z);
        });
      const outline = [...edge(1), ...edge(-1)].filter((point, j, all) => point.distanceTo(all[(j + 1) % all.length]!) > 0.002);
      const bevel = 0.02;
      const board = new ExtrudeGeometry(new Shape(outline), { depth: THICKNESS - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2 });
      board.rotateX(Math.PI / 2).translate(0, -bevel, 0);
      const smooth = toCreasedNormals(board, 0.6);
      const look = [(from + to) / 2, i + deep / 2, random() * 0.9, random()];
      return smooth.setAttribute('aPlank', new Float32BufferAttribute(Array.from({ length: smooth.getAttribute('position').count }, () => look).flat(), 4));
    }),
  );
}

export interface Table {
  parts: Mesh[];
  darkWood: MeshStandardNodeMaterial;
  arrange(table: Arrangement['table']): void;
}

/** A platform of maple with a rim of black rubber, on stacks of weight plates. */
export function makeTable(boards: Boards): Table {
  const plank = attribute('aPlank', 'vec4');
  const offMiddle = positionWorld.z.sub(plank.x.mul(size.y).div(RADIUS));
  const along = vec2(positionWorld.x.mul(0.8).add(plank.z.mul(9)), plank.y.floor().mul(0.75).add(offMiddle.mul(0.8)).add(0.375));
  const { material, sample } = woodMaterial(boards, along, 0.42);
  const grain = luminance(sample.rgb);
  // Pale wood, oiled, each board from another tree.
  const maple = mix(vec3(0.3, 0.145, 0.06), vec3(0.62, 0.36, 0.17), smoothstep(0.02, 0.2, grain)).mul(plank.w.mul(0.32).add(0.72));
  const toSeam = size.y.div(BOARDS).sub(offMiddle.abs());
  const seam = smoothstep(0.004, 0.018, toSeam).mul(0.55).add(0.45);
  // The distance to the edge, near enough: how far the outline is, over how quickly it falls.
  const share = positionWorld.xz.div(size).abs();
  const [px, pz] = [share.x.pow(2.4), share.y.pow(2.4)];
  const full = px.mul(share.x).add(pz.mul(share.y));
  const inside = full.oneMinus().div(vec2(px.div(size.x), pz.div(size.y)).mul(3.4).length().max(0.05));
  const rim = smoothstep(RIM + 0.008, RIM - 0.008, inside).max(smoothstep(0.75, 0.5, normalWorldGeometry.y));
  const stripe = smoothstep(0.022, 0.012, inside.sub(RIM + 0.1).abs());
  const flecks = noise(positionWorld.xz.mul(6.7)).r;
  const rubber = vec3(0.03, 0.03, 0.035).add(vec3(0.1, 0.11, 0.13).mul(smoothstep(0.68, 0.74, flecks)));
  const wood = mix(maple.mul(seam), vec3(0.75, 0.16, 0.055), stripe.mul(0.9));
  const color = mix(wood, rubber, rim);
  material.colorNode = color;
  material.roughnessNode = mix(sample.a.oneMinus().mul(0.35).add(0.36), float(0.8), rim);
  material.emissiveNode = lit(color, mix(float(0.42), float(0.75), rim), float(0)).mul(0.36);
  const top = new Mesh(topShape(), material);
  top.position.y = TABLE_TOP;

  const steel = new MeshStandardNodeMaterial();
  const painted = attribute<'vec3'>('aColor', 'vec3');
  const look = attribute<'vec3'>('aLook', 'vec3');
  steel.colorNode = painted.mul(0.6);
  steel.roughnessNode = look.x;
  steel.emissiveNode = lit(painted, look.x, look.y).mul(0.75);
  const under = TABLE_TOP - THICKNESS;
  const each = under / 4;
  // Without the painted rings, which would lie about on their own after an explosion.
  const stack = PLATES.map((color, i) => plate(color, 0.62 - (i % 2) * 0.03, each * 0.97, 28)[0]!.rotateY(i * 2).translate(((i * 7) % 3) * 0.02 - 0.02, each * (i + 0.5), ((i * 5) % 3) * 0.02 - 0.02));
  const legs = new InstancedMesh(mergeGeometries(stack), steel, 4);
  legs.frustumCulled = false;

  const parts = [top, legs];
  for (const part of parts) part.castShadow = part.receiveShadow = true;
  const rail = new MeshStandardNodeMaterial({ roughness: 0.4 });
  rail.colorNode = vec3(0.03, 0.03, 0.035);
  return {
    parts,
    darkWood: rail,
    arrange({ x, z }) {
      size.value.set(x, z);
      top.scale.set(x / RADIUS, 1, z / RADIUS);
      for (let i = 0; i < 4; i++) legs.setMatrixAt(i, new Matrix4().makeRotationY(i * 1.3).setPosition((i % 2 ? 1 : -1) * x * STANCE.x, 0, (i < 2 ? 1 : -1) * z * STANCE.z));
      legs.instanceMatrix.needsUpdate = true;
    },
  };
}
