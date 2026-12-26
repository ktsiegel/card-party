import { BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicNodeMaterial, DoubleSide, Vector3, Euler, Quaternion } from 'three/webgpu';
import { attribute, mix, normalize, normalWorldGeometry, positionGeometry, positionWorld, smoothstep, varying, vec3 } from 'three/tsl';
import { noise, seededRandom, type Solid } from '../shared';
import { DUSK, EDGE, snowAt, warmth } from './terrace';

/** A fir one unit tall: skirts of drooping branches, one over another. `aBough` is how far out on a branch, and how high in the tree. */
function firShape(skirts: number, branches: number, seed: number): BufferGeometry {
  const random = seededRandom(seed);
  const [places, boughs, index]: [number[], number[], number[]] = [[], [], []];
  const point = (radius: number, y: number, angle: number, out: number): number => {
    places.push(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
    boughs.push(out, y);
    return places.length / 3 - 1;
  };
  for (let skirt = 0; skirt < skirts; skirt++) {
    const share = skirt / (skirts - 1);
    const y = 0.1 + share ** 0.92 * 0.84;
    const reach = (0.235 * (1 - share) ** 0.9 + 0.022) * (0.9 + random() * 0.2);
    const tall = 0.075 + 0.055 * (1 - share);
    const turn = random() * 6.28;
    const across = Math.max(5, Math.round(branches * (1 - share * 0.5)));
    // Each branch has its own length, and hangs under the snow on it.
    const lengths = Array.from({ length: across }, () => 0.82 + random() * 0.3);
    const rings: number[][] = [0, 0.35, 0.72, 1].map((out) =>
      Array.from({ length: across * 2 }, (_, i) => {
        const tip = i % 2 === 0;
        const long = tip ? lengths[i / 2]! : ((lengths[(i - 1) / 2]! + lengths[((i + 1) / 2) % across]!) / 2) * (0.92 - 0.2 * out);
        const radius = out === 0 ? 0.008 : reach * out * long;
        const hang = tall * (1 - out) + (tip ? 0.05 : -0.02) * reach * Math.sin(out * 2.6) * 2 - reach * 0.32 * out ** 2;
        return point(radius, y + hang, turn + (i / (across * 2)) * Math.PI * 2, out);
      }),
    );
    for (let ring = 1; ring < rings.length; ring++) {
      const [inner, outer] = [rings[ring - 1]!, rings[ring]!];
      inner.forEach((a, i) => {
        const next = (i + 1) % inner.length;
        index.push(a, inner[next]!, outer[i]!, inner[next]!, outer[next]!, outer[i]!);
      });
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setAttribute('aBough', new Float32BufferAttribute(boughs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Those in front, on the right: across, in depth, and how tall. */
const NEAR: readonly [number, number, number][] = [
  [10.9, -2.5, 4.4], [9.7, -0.5, 3.7], [10.9, 1, 5], [9, 1.5, 2.7], [9.3, 3.1, 3.6], [8.1, 3.4, 1.9], [13.2, -1.4, 6.2], [12.4, 2.8, 5.8],
];

/** What wreckage of the table meets of them. */
export const TRUNKS: Solid[] = NEAR.map(([x, z, tall]) => ({ x, z, radius: tall * 0.13, bottom: 0, top: tall * 0.8 }));

/** All that stand on the terrace. */
export const ON_TERRACE: readonly [x: number, z: number, tall: number][] = [
  ...NEAR,
  [13.4, -11.6, 6.2], [16.6, -10.2, 7.6], [15.2, -13.2, 5], [19.8, -12, 8], [10.8, -13, 4.2], [19, -7.4, 6.6], [22.5, -9, 8.5], [21.5, -3.5, 7],
  [-20.5, -9, 7.8], [-23, -12, 8.6], [-21.5, -4.6, 6.8], [-24, -6.4, 8], [-6.8, -13.4, 3.6], [-17.6, -4, 4.4], [24, 0.5, 7.5], [-24, 0, 7.4],
];

/** Firs at the edges of the terrace, heavy with snow. */
export function makeFirs(): InstancedMesh {
  const random = seededRandom(31);
  const spots = [...ON_TERRACE];
  // More of them down the slope, of which only the tops show.
  const below: [number, number, number][] = [];
  for (let i = 0; i < 64; i++) {
    const z = -17 - (i / 64) * 26;
    below.push([(((i * 0.618) % 1) - 0.5) * (70 + (i / 64) * 50) + random() * 3, z, 6 + random() * 4.5]);
  }
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  const bough = attribute('aBough', 'vec2');
  const seed = attribute('aSeed', 'float');
  const normal = normalize(varying(normalWorldGeometry).add(vec3(0, 0.15, 0)));
  const patches = noise(positionGeometry.xz.mul(1.3).add(positionGeometry.y.mul(1.9)).add(seed)).r.sub(0.5);
  const tufts = noise(positionGeometry.xz.mul(4.2).add(positionGeometry.y.mul(5)).add(seed)).r.sub(0.5);
  const laden = smoothstep(0.4, 0.62, smoothstep(0.2, 0.62, bough.x).mul(0.62).add(patches.mul(0.9)).add(tufts.mul(0.7)).add(smoothstep(0.86, 0.97, bough.y).mul(0.3)));
  const needles = mix(vec3(0.012, 0.035, 0.045), vec3(0.05, 0.12, 0.115), bough.x).mul(tufts.add(1));
  const snow = vec3(0.62, 0.66, 0.78);
  const color = mix(needles, snow, laden);
  const open = smoothstep(0, 0.9, bough.x).mul(0.8).add(0.2);
  const sky = DUSK.mul(1.7).mul(normal.y.mul(0.5).add(0.5));
  const near = color.mul(sky.add(warmth(positionWorld, normal, false).mul(0.8))).mul(open);
  // Those down the slope stand in the blue air of the valley.
  material.colorNode = mix(near, vec3(0.045, 0.07, 0.19), smoothstep(-13, -44, positionWorld.z).mul(0.8));
  const firs = new InstancedMesh(firShape(15, 11, 4), material, spots.length + below.length);
  firs.geometry.setAttribute('aSeed', new InstancedBufferAttribute(new Float32Array([...spots, ...below].map(() => random())), 1));
  [...spots, ...below].forEach(([x, z, tall], i) => {
    const wide = tall * (0.92 + random() * 0.22);
    const place = new Matrix4().compose(new Vector3(x, z < -16 ? -3 + (z + 17) * 0.4 - tall * 0.8 + random() * 2.2 : snowAt(x, Math.max(z, EDGE)) - 0.25, z), new Quaternion().setFromEuler(new Euler(0, random() * 6.28, (random() - 0.5) * 0.05)), new Vector3(wide, tall, wide));
    firs.setMatrixAt(i, place);
  });
  firs.frustumCulled = false;
  return firs;
}
