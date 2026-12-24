import { Box3, Mesh, type SkinnedMesh, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import type { Frame } from '../setting';
import { ANIMALS } from './animals';
import { penguin } from './penguin';
import { makeAnimal } from './rig';

/** All points of the body as they are now. */
function points(body: SkinnedMesh): Vector3[] {
  body.updateMatrixWorld(true);
  return Array.from({ length: body.geometry.getAttribute('position').count }, (_, i) => body.getVertexPosition(i, new Vector3()));
}

test.each(Object.entries(ANIMALS))('the %s stands on the ground, and is light enough for five on a phone', (_, parts) => {
  const { body, update } = makeAnimal(parts(), 0);
  for (let seconds = 0; seconds < 40; seconds += 0.7) {
    update({ seconds, still: false } as Frame);
    // Broken geometry gives NaN here, which fails every comparison.
    const { min, max } = new Box3().setFromPoints(points(body));
    expect(Math.abs(min.y)).toBeLessThan(0.03);
    expect(max.y).toBeGreaterThan(2);
    expect(max.y).toBeLessThan(3);
  }
  const meshes: Mesh[] = [];
  body.traverse((part) => void (part instanceof Mesh && meshes.push(part)));
  expect(meshes).toHaveLength(2);
  expect(meshes.reduce((sum, { geometry }) => sum + geometry.index!.count / 3, 0)).toBeLessThan(17_000);
});

test('with reduced motion, an animal stands still with its eyes open, whenever the clock stops', () => {
  const { body, update } = makeAnimal(penguin(), 0);
  const face = body.getObjectsByProperty('isMesh', true)[1] as Mesh;
  const at = (seconds: number, still: boolean) => {
    update({ seconds, still } as Frame);
    return { points: points(body), shut: face.morphTargetInfluences![0]! };
  };
  expect(at(4.5, false).shut).toBeGreaterThan(0.9);
  const rest = at(4.5, true);
  expect(rest.shut).toBe(0);
  expect(at(12, true)).toEqual(rest);
  expect(at(12, false)).not.toEqual(rest);
});
