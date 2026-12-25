import { BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicNodeMaterial, Vector3, Euler, Quaternion } from 'three/webgpu';
import { attribute, mix, normalize, normalWorldGeometry, positionGeometry, positionWorld, smoothstep, varying, vec2, vec3 } from 'three/tsl';
import { noise, seededRandom, type Solid } from '../shared';
import { DUSK, EDGE, snowAt, warmth } from './terrace';

/**
 * A fir one unit tall: rings of drooping boughs, one over another, round and thick like paws. `aBough` is how far out on a
 * bough, how high on its back, from 0 below to 1 on top, and a number of its own.
 */
function firShape(rings: number, most: number, [long, round]: readonly [number, number], seed: number): BufferGeometry {
  const random = seededRandom(seed);
  const [places, boughs, index]: [number[], number[], number[]] = [[], [], []];
  const lay = (angle: number, y: number, reach: number, wide: number, thick: number, droop: number): void => {
    const [c, s, own, first] = [Math.cos(angle), Math.sin(angle), random(), places.length / 3];
    for (let i = 0; i <= long; i++) {
      // Closer together towards the round tip.
      const out = Math.sin((i / long) * 1.57);
      // Widest past the middle, and blunt at the tip.
      const full = Math.sqrt(Math.max(0, 1 - (Math.max(0, out - 0.6) / 0.4) ** 2.6)) * (0.45 + 0.55 * Math.sin(Math.min(1, out / 0.55) * 1.57));
      const spine = -droop * out ** 1.7 + thick * 0.5 * Math.sin(out * 3.1);
      for (let j = 0; j < round; j++) {
        const about = (j / round) * Math.PI * 2;
        const [side, up] = [Math.cos(about) * wide * full, Math.sin(about)];
        const along = reach * out;
        places.push(c * along - s * side, y + spine + up * thick * full * (up > 0 ? 1 : 0.55), s * along + c * side);
        boughs.push(out, up * 0.5 + 0.5, own);
        if (i === long) continue;
        const [a, b] = [first + i * round + j, first + i * round + ((j + 1) % round)];
        index.push(a, a + round, b, b, a + round, b + round);
      }
    }
  };
  for (let ring = 0; ring < rings; ring++) {
    const share = ring / (rings - 1);
    const reach = 0.25 * (1 - share) ** 0.85 + 0.025;
    const count = Math.max(5, Math.round(most * (1 - share * 0.55)));
    for (let i = 0; i < count; i++) {
      const angle = ((i + (ring % 2) * 0.5 + (random() - 0.5) * 0.35) / count) * Math.PI * 2;
      const own = reach * (0.86 + random() * 0.26);
      lay(angle, 0.13 + share ** 0.9 * 0.8 + (random() - 0.5) * 0.012, own, ((own * Math.PI) / count) * 0.98, 0.012 + reach * 0.07, own * (0.42 + random() * 0.16));
    }
  }
  // A slim tip, with snow on it.
  for (const [y, radius] of [[0.915, 0.02], [0.95, 0.017], [0.985, 0.009], [1.005, 0]] as const) {
    for (let j = 0; j < round; j++) {
      const about = (j / round) * Math.PI * 2;
      places.push(Math.cos(about) * radius, y, -Math.sin(about) * radius);
      boughs.push(0.7, 0.75, 0.3);
      if (radius === 0) continue;
      const [a, b] = [places.length / 3 - 1, places.length / 3 - 1 - j + ((j + 1) % round)];
      index.push(a, b, a + round, b, b + round, a + round);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setAttribute('aBough', new Float32BufferAttribute(boughs, 3));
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

/** Firs at the edges of the terrace, heavy with snow. */
export function makeFirs(): InstancedMesh[] {
  const random = seededRandom(31);
  const behind: [number, number, number][] = [
    [13.4, -11.6, 6.2], [16.6, -10.2, 7.6], [15.2, -13.2, 5], [19.8, -12, 8], [10.8, -13, 4.2], [19, -7.4, 6.6], [22.5, -9, 8.5], [21.5, -3.5, 7],
    [-20.5, -9, 7.8], [-23, -12, 8.6], [-21.5, -4.6, 6.8], [-24, -6.4, 8], [-6.8, -13.4, 3.6], [-17.6, -4, 4.4], [24, 0.5, 7.5], [-24, 0, 7.4],
  ];
  // More of them down the slope, of which only the tops show.
  const below: [number, number, number][] = [];
  for (let i = 0; i < 64; i++) {
    const z = -17 - (i / 64) * 26;
    below.push([(((i * 0.618) % 1) - 0.5) * (70 + (i / 64) * 50) + random() * 3, z, 6 + random() * 4.5]);
  }
  const material = new MeshBasicNodeMaterial();
  // At the edge of a thin sliver it could be anything, and one such pixel would glow all over the picture.
  const bough = attribute<'vec3'>('aBough', 'vec3').clamp(0, 1);
  const seed = attribute('aSeed', 'float');
  // Never of no length, as at the tips, where the sides meet.
  const normal = normalize(varying(normalWorldGeometry).add(vec3(0, 0.03, 0)));
  const patches = noise(vec2(bough.z.mul(5.3).add(seed), bough.x.mul(0.35).add(positionGeometry.y.mul(0.7)))).r.sub(0.5);
  // Snow lies on the back of each bough, thicker on some, and its edge is soft.
  const laden = smoothstep(0.7, 0.84, bough.y.add(patches.mul(0.55)).sub(smoothstep(0.8, 1, bough.x).mul(0.32)));
  const tufts = noise(vec2(bough.x.mul(1.5).add(bough.z.mul(3)), bough.y.mul(1.1).add(seed))).r.sub(0.5);
  const needles = mix(vec3(0.02, 0.06, 0.06), vec3(0.06, 0.19, 0.15), bough.x).mul(tufts.mul(1.1).add(1));
  const snow = vec3(0.6, 0.64, 0.76).mul(tufts.mul(0.12).add(1));
  const color = mix(needles, snow, laden);
  // Little light gets in between the boughs.
  const open = smoothstep(0.05, 0.75, bough.x).mul(0.78).add(0.22).mul(bough.y.mul(0.5).add(0.5));
  const sky = DUSK.mul(1.75).mul(normal.y.mul(0.42).add(0.58));
  const near = color.mul(sky.add(warmth(positionWorld, normal, false).mul(0.8))).mul(open);
  // Those down the slope stand in the blue air of the valley.
  material.colorNode = mix(near, vec3(0.045, 0.07, 0.19), smoothstep(-13, -44, positionWorld.z).mul(0.8));
  const plant = (shape: BufferGeometry, where: readonly [number, number, number][]): InstancedMesh => {
    const firs = new InstancedMesh(shape, material, where.length);
    shape.setAttribute('aSeed', new InstancedBufferAttribute(new Float32Array(where.map(() => random() * 7)), 1));
    where.forEach(([x, z, tall], i) => {
      const wide = tall * (0.95 + random() * 0.22);
      const y = z < -16 ? -3 + (z + 17) * 0.4 - tall * 0.8 + random() * 2.2 : snowAt(x, Math.max(z, EDGE)) - 0.25;
      firs.setMatrixAt(i, new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, random() * 6.28, (random() - 0.5) * 0.05)), new Vector3(wide, tall, wide)));
    });
    firs.frustumCulled = false;
    return firs;
  };
  return [plant(firShape(15, 15, [7, 8], 4), NEAR), plant(firShape(14, 13, [6, 6], 4), behind), plant(firShape(9, 9, [3, 5], 4), below)];
}
