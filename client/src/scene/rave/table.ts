import { type BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Mesh, MeshStandardNodeMaterial, BoxGeometry, Shape, Vector2 } from 'three/webgpu';
import { attribute, mix, normalWorldGeometry, positionWorld, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Arrangement, TABLE_TOP } from '../setting';
import { noise } from '../shared';

/** The top is built this far from its middle to its sides, then stretched to fit. */
const RADIUS = 3;
const THICKNESS = 0.24;
/** Half its width and depth. */
const size = uniform(new Vector2(6, 2.5));
/** How wide it is at a depth, from -1 at the back to 1, as shares. The cut corners leave room for the players there. */
const reach = (depth: number): number => Math.min(1 + 0.5 * (depth + 0.05), 1, 1 - 0.6 * Math.max(0, depth - 0.55));
const PANELS = 4;

/** Panels of black plywood, side by side. `aPlank` is the same as for the night lake's table. */
function topShape(): BufferGeometry {
  const deep = (RADIUS * 2) / PANELS;
  return mergeGeometries(
    Array.from({ length: PANELS }, (_, i) => {
      const [from, to] = [-RADIUS + i * deep + 0.006, -RADIUS + (i + 1) * deep - 0.006];
      const edge = (side: number): Vector2[] =>
        Array.from({ length: 9 }, (_, step) => {
          const z = side > 0 ? from + ((to - from) * step) / 8 : to - ((to - from) * step) / 8;
          return new Vector2(side * reach(z / RADIUS) * RADIUS, z);
        });
      const bevel = 0.02;
      const panel = new ExtrudeGeometry(new Shape([...edge(1), ...edge(-1)]), { depth: THICKNESS - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2 });
      panel.rotateX(Math.PI / 2).translate(0, -bevel, 0);
      const smooth = toCreasedNormals(panel, 0.6);
      const look = [(from + to) / 2, i + deep / 2, i * 0.37, (i * 0.618) % 1];
      return smooth.setAttribute('aPlank', new Float32BufferAttribute(Array.from({ length: smooth.getAttribute('position').count }, () => look).flat(), 4));
    }),
  );
}

export interface Table {
  darkWood: MeshStandardNodeMaterial;
  parts: Mesh[];
  arrange(table: Arrangement['table']): void;
}

/** Stage decks on flight cases: black plywood with an aluminium edge. */
export function makeTable(): Table {
  const plank = attribute('aPlank', 'vec4');
  const at = positionWorld.xz;
  const wear = noise(at.mul(0.06).add(plank.w)).r;
  const grit = noise(at.mul(0.9)).a;
  const material = new MeshStandardNodeMaterial({ metalness: 0 });
  // Aluminium along the outer edge.
  const depth = at.y.div(size.y);
  const wide = depth.add(0.05).mul(0.5).add(1).min(1).min(depth.sub(0.55).max(0).mul(0.6).oneMinus()).mul(size.x);
  const inside = wide.sub(at.x.abs()).mul(0.94).min(size.y.sub(at.y.abs()));
  const metal = smoothstep(0.13, 0.115, inside).max(smoothstep(0.9, 0.6, normalWorldGeometry.y));
  const scratched = smoothstep(0.52, 0.72, noise(at.mul(vec2(0.11, 1.3))).r).mul(0.05);
  const ply = vec3(0.052, 0.05, 0.062).mul(wear.mul(0.9).add(0.55)).mul(grit.mul(0.3).add(0.85)).add(scratched);
  const seam = smoothstep(0.012, 0.03, plank.y.fract().mul(size.y).div(RADIUS).sub(at.y.sub(plank.x.mul(size.y).div(RADIUS)).abs())).mul(0.7).add(0.3);
  material.colorNode = mix(ply, vec3(0.42, 0.43, 0.46).mul(wear.mul(0.4).add(0.7)), metal).mul(seam);
  material.roughnessNode = mix(vec3(0.62), vec3(0.36), metal).x;
  material.emissiveNode = mix(vec3(0), vec3(0.03, 0.02, 0.05), metal);
  const top = new Mesh(topShape(), material);
  top.position.y = TABLE_TOP;

  const casing = new MeshStandardNodeMaterial({ roughness: 0.6 });
  casing.colorNode = vec3(0.05, 0.05, 0.06);
  const cases = new Mesh(mergeGeometries([-1, 0, 1].map((x) => new BoxGeometry(0.56, TABLE_TOP - THICKNESS, 1.2).translate(x * 0.6, (TABLE_TOP - THICKNESS) / 2, 0))), casing);

  const parts = [top, cases];
  for (const part of parts) part.castShadow = part.receiveShadow = true;
  const rail = new MeshStandardNodeMaterial({ roughness: 0.45 });
  rail.colorNode = vec3(0.035, 0.034, 0.042);
  return {
    darkWood: rail,
    parts,
    arrange({ x, z }) {
      size.value.set(x, z);
      top.scale.set(x / RADIUS, 1, z / RADIUS);
      cases.scale.set(x, 1, z);
    },
  };
}
