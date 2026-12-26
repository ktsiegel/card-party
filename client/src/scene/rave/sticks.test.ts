import { DataUtils, type InstancedBufferGeometry, Matrix4, Mesh, PerspectiveCamera, Ray, Vector3, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { BODIES } from '../animal-light';
import type { Frame } from '../setting';
import { makeRave } from './rave';
import type { makeSticks } from './sticks';

const kept = vi.hoisted(() => ({ record: undefined as Parameters<typeof makeSticks>[0] | undefined }));
vi.mock(import('./sticks'), async (original) => {
  const real = await original();
  return { ...real, makeSticks: (record, moments) => real.makeSticks((kept.record = record), moments) };
});

const MOMENTS = 32;
/** The bones of both hands. */
const HANDS = [9, 13];

interface Dancer { geometry: InstancedBufferGeometry; place: Matrix4; x: number; z: number; dance: number; jump: number; late: number; sticks: number[][] }

/** Everyone on the floor, as the graphics card gets them. */
function dancers(setting: ReturnType<typeof makeRave>): Dancer[] {
  const found: Dancer[] = [];
  setting.group.traverse((mesh) => {
    const geometry = mesh instanceof Mesh ? (mesh.geometry as InstancedBufferGeometry) : undefined;
    const [places, dances] = [geometry?.getAttribute('aPlace'), geometry?.getAttribute('aDance')];
    if (!geometry || !places || !dances) return;
    const [finish, bones] = [geometry.getAttribute('finish'), geometry.getAttribute('skinIndex')];
    // What shines in a hand, if it is as long as a stick.
    const position = geometry.getAttribute('position');
    const sticks = HANDS.map((hand) => Array.from({ length: finish.count }, (_, i) => i).filter((i) => finish.getY(i) > 1 && bones.getX(i) === hand))
      .filter((corners) => corners.some((i) => new Vector3().fromBufferAttribute(position, i).distanceTo(new Vector3().fromBufferAttribute(position, corners[0]!)) > 0.45));
    for (let i = 0; i < geometry.instanceCount; i++) {
      // Not the DJ, on the stage.
      if (dances.getW(i) > 0) continue;
      const [x, z, turn, size] = [places.getX(i), places.getY(i), places.getZ(i), places.getW(i)];
      const place = new Matrix4().makeRotationY(turn).scale(new Vector3(size, size, size)).setPosition(x, 0, z);
      found.push({ geometry, place, x, z, dance: dances.getX(i), jump: dances.getY(i), late: dances.getZ(i) * (MOMENTS / 4), sticks });
    }
  });
  return found;
}

/** Where all corners of a dancer are at a moment of the dance, or of the jump for a completed stack. */
function corners({ geometry, place, dance, jump, late }: Dancer, moment: number, jumps: boolean): Vector3[] {
  const { data, width } = kept.record!;
  const row = (jumps ? jump : dance) + ((moment + Math.round(late) + MOMENTS) % MOMENTS);
  const bends = Array.from({ length: width / 3 }, (_, bone) => {
    const from = (row * width + bone * 3) * 4;
    const values = Array.from(data.subarray(from, from + 12), DataUtils.fromHalfFloat);
    return new Matrix4().fromArray([...values, 0, 0, 0, 1]).transpose();
  });
  const [position, bones, weights] = [geometry.getAttribute('position'), geometry.getAttribute('skinIndex'), geometry.getAttribute('skinWeight')];
  return Array.from({ length: position.count }, (_, i) => {
    const [at, sum] = [new Vector3(), new Vector3()];
    for (let j = 0; j < 4; j++) {
      const weight = weights.getComponent(i, j);
      if (weight) sum.addScaledVector(at.fromBufferAttribute(position, i).applyMatrix4(bends[bones.getComponent(i, j)]!), weight);
    }
    return sum.applyMatrix4(place);
  });
}

test('no stick of light goes through anyone else on a crowded floor', { timeout: 60_000 }, () => {
  const setting = makeRave(new PerspectiveCamera(), {} as WebGPURenderer);
  setting.arrange({ table: { x: 6.1, z: 2.5 }, viewport: { width: 1200, height: 800, pixelRatio: 1 }, panels: [] });
  [[-5.4, -1.6], [0, -3.7], [5.4, -1.6]].forEach(([x, z], i) => BODIES[i]!.set(x!, z!, 0.7, 2));
  setting.update({ delta: 0, still: false } as Frame, true);
  const all = dancers(setting);
  expect(all.length).toBeGreaterThan(60);
  const holders = all.filter(({ sticks }) => sticks.length);
  expect(holders.length).toBeGreaterThan(8);
  expect(holders.every(({ sticks }) => sticks.length === 2)).toBe(true);

  const through: string[] = [];
  for (const jumps of [false, true]) {
    for (let moment = 0; moment < MOMENTS; moment += 4) {
      const there = new Map<Dancer, Vector3[]>();
      const at = (dancer: Dancer): Vector3[] => there.get(dancer) ?? there.set(dancer, corners(dancer, moment, jumps)).get(dancer)!;
      for (const holder of holders) {
        for (const stick of holder.sticks) {
          const points = stick.map((i) => at(holder)[i]!);
          const far = (from: Vector3): Vector3 => points.reduce((best, point) => (point.distanceTo(from) > best.distanceTo(from) ? point : best));
          const end = far(points[0]!);
          const start = far(end);
          const ray = new Ray(start, end.clone().sub(start).normalize());
          for (const other of all) {
            if (other === holder || Math.hypot(other.x - holder.x, other.z - holder.z) > 4) continue;
            const [body, index, hit] = [at(other), other.geometry.index!, new Vector3()];
            for (let i = 0; i < index.count; i += 3) {
              if (!ray.intersectTriangle(body[index.getX(i)]!, body[index.getX(i + 1)]!, body[index.getX(i + 2)]!, false, hit) || hit.distanceTo(start) > end.distanceTo(start)) continue;
              through.push(`${holder.x.toFixed(1)}, ${holder.z.toFixed(1)} through ${other.x.toFixed(1)}, ${other.z.toFixed(1)}`);
              break;
            }
          }
        }
      }
    }
  }
  expect(through).toEqual([]);
});
