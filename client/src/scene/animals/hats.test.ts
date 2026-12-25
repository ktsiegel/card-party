import { type BufferGeometry, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { avatarSchema, hatSchema } from '../../messages';
import { makeAnimal } from './act';
import { ANIMALS } from './animals';
import { isGlasses, makeHat } from './hats';

const points = (part: BufferGeometry): Vector3[] => {
  const at = part.getAttribute('position');
  return Array.from({ length: at.count }, (_, i) => new Vector3().fromBufferAttribute(at, i));
};

for (const avatar of avatarSchema.options) {
  test(`every hat fits the ${avatar}, clear of its eyes and below its name`, () => {
    const { clay, eye, hat: fit } = ANIMALS[avatar]();
    const [x, y, size] = eye;
    const eyes = clay.head.touch(x, y);
    for (const hat of hatSchema.options) {
      const all = makeHat(hat, clay.head, eye, fit).flatMap(points);
      if (isGlasses(hat) || hat === 'visor') {
        for (const { z } of all.filter((point) => point.z > 0 && Math.hypot(point.x - x, point.y - y) < size * 0.5)) expect(z).toBeGreaterThan(eyes.z + 0.02);
        continue;
      }
      // As tall as the bunny's ears at the most, or the animal would have to shrink.
      const top = Math.max(...all.map((point) => point.y));
      expect(top, hat).toBeGreaterThan(1.8);
      expect(top, hat).toBeLessThan(2.75);
      // Only what is in front of an eye could cover it.
      const lowest = Math.min(...all.filter((point) => Math.abs(point.x) < x + size && point.z > eyes.z).map((point) => point.y));
      expect(lowest, hat).toBeGreaterThan(y + size * 0.6);
    }
  });
}

test('an animal changes its hat in place, without another drawing step', () => {
  const { body, wear } = makeAnimal(ANIMALS.cow(), 0);
  const bare = body.geometry;
  const { children } = body;
  const meshes = [...children];
  expect(wear()).toBe(false);
  expect(wear('earmuffs')).toBe(true);
  expect(wear('earmuffs')).toBe(false);
  expect(body.geometry).not.toBe(bare);
  expect(Object.keys(body.geometry.attributes).sort()).toEqual(Object.keys(bare.attributes).sort());
  expect(body.children).toEqual(meshes);
  expect(wear()).toBe(true);
  expect(body.geometry.getAttribute('position').count).toBe(bare.getAttribute('position').count);
});
