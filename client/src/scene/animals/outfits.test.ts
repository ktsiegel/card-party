import { type BufferGeometry, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { avatarSchema, hatSchema, shirtSchema } from '../../messages';
import { makeAnimal } from './act';
import { ANIMALS } from './animals';
import { makeHat } from './hats';
import { makeShirt } from './shirts';

const points = (part: BufferGeometry): Vector3[] => {
  const at = part.getAttribute('position');
  return Array.from({ length: at.count }, (_, i) => new Vector3().fromBufferAttribute(at, i));
};

for (const avatar of avatarSchema.options) {
  test(`every hat fits the ${avatar}, clear of its eyes and below its name`, () => {
    const { clay, eye: [x, y, size], hat: fit } = ANIMALS[avatar]();
    const eyes = clay.head.touch(x, y);
    for (const hat of hatSchema.options) {
      const all = makeHat(hat, clay.head, fit).flatMap(points);
      // As tall as the bunny's ears at the most, or the animal would have to shrink.
      const top = Math.max(...all.map((point) => point.y));
      expect(top, hat).toBeGreaterThan(1.8);
      expect(top, hat).toBeLessThan(2.75);
      // Only what is in front of an eye could cover it.
      const lowest = Math.min(...all.filter((point) => Math.abs(point.x) < x + size && point.z > eyes.z).map((point) => point.y));
      expect(lowest, hat).toBeGreaterThan(y + size * 0.6);
    }
  });

  test(`every shirt covers the ${avatar}'s body`, () => {
    const { clay, arm } = ANIMALS[avatar]();
    for (const shirt of shirtSchema.options) {
      const { trunk, sleeve } = makeShirt(shirt, clay.body, arm.parts[0]!);
      for (const point of [...trunk, ...sleeve].flatMap(points)) expect(point.toArray().every(Number.isFinite), shirt).toBe(true);
      // All but its inner hem lies outside the body.
      const outside = points(trunk[0]!).filter((point) => clay.body.distance(point) > 0.02);
      expect(outside.length / points(trunk[0]!).length, shirt).toBeGreaterThan(0.6);
    }
  });
}

test('an animal changes its clothes in place, without another drawing step', () => {
  const { body, wear } = makeAnimal(ANIMALS.cow(), 0);
  const bare = body.geometry;
  const { children } = body;
  const meshes = [...children];
  expect(wear({})).toBe(false);
  expect(wear({ hat: 'topHat', shirt: 'aloha' })).toBe(true);
  expect(wear({ hat: 'topHat', shirt: 'aloha' })).toBe(false);
  expect(body.geometry).not.toBe(bare);
  expect(Object.keys(body.geometry.attributes).sort()).toEqual(Object.keys(bare.attributes).sort());
  expect(body.children).toEqual(meshes);
  expect(wear({})).toBe(true);
  expect(body.geometry.getAttribute('position').count).toBe(bare.getAttribute('position').count);
});
