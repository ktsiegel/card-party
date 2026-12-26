import { Group, type Mesh, type SkinnedMesh, Vector3 } from 'three/webgpu';
import { afterEach, expect, test } from 'vitest';
import { avatarSchema } from '../../messages';
import { makeAnimal } from '../animals/act';
import { ANIMALS } from '../animals/animals';
import { layoutFor } from '../layout';
import { CLEAR, curveAt } from './course';
import { roomAt, setEdges } from './raft';
import { makeTubes } from './tubes';

const PARTS = avatarSchema.options.map((avatar) => ANIMALS[avatar]());
const BODIES = PARTS.map((parts) => makeAnimal(parts, 0).body);
const tubesOf = (body: SkinnedMesh) => body.skeleton.bones[0]!.children.filter((child) => 'isMesh' in child);
afterEach(() => BODIES.forEach((body) => body.skeleton.bones[0]!.remove(...tubesOf(body))));

test.each([1.6, 0.46].flatMap((aspect) => [2, 3, 4, 5].map((count) => [aspect, count] as const)))('no tube touches the raft or the banks, whoever sits in it (window shape %s, %s players)', (aspect, count) => {
  const { table, players } = layoutFor(aspect, count);
  setEdges(table);
  const tubes = makeTubes(count);
  for (const [which, parts] of PARTS.entries()) {
    const body = BODIES[which]!;
    players.forEach(({ x, z, turn, size, mirrored }, i) => {
      new Group().add(body);
      body.position.set(x, 0, z);
      body.rotation.y = turn;
      body.scale.set(mirrored ? -size : size, size, size);
      // Broad enough to look like one.
      expect(tubes.sit(i, body, parts)).toBeGreaterThan(0.8);
      // As wide as animals get when they land.
      body.skeleton.bones[0]!.scale.set(1.2, 0.6, 1.2);
      tubes.update(20, () => {});
      body.updateMatrixWorld(true);
      const tube = tubesOf(body)[0] as Mesh;
      const points = tube.geometry.getAttribute('position');
      for (let j = 0; j < points.count; j += 5) {
        const point = new Vector3().fromBufferAttribute(points, j).applyMatrix4(tube.matrixWorld);
        expect(roomAt(point.x, point.z)).toBeGreaterThan(0);
        expect(Math.abs(point.x - curveAt(point.z))).toBeLessThan(CLEAR);
      }
    });
  }
});

test.each([1.6, 0.46].flatMap((aspect) => [2, 3, 4, 5].flatMap((count) => [false, true].map((watching) => [aspect, count, watching] as const))))(
  'the tubes of those who watch are clear of the raft and the banks too (window shape %s, %s players, watching: %s)',
  (aspect, count, watching) => {
    const { table, watchers } = layoutFor(aspect, count, false, watching);
    setEdges(table);
    // As wide as the largest tube, for the smallest animal.
    for (const { x, z, size } of watchers) {
      expect(roomAt(x, z)).toBeGreaterThan(0.75 * size);
      expect(Math.abs(x - curveAt(z)) + 0.75 * size).toBeLessThan(CLEAR);
    }
  },
);

test('each animal has just the tube of its place, and an empty place leaves no ripples', () => {
  const tubes = makeTubes(3);
  const all = new Group();
  const bodies = BODIES.slice(0, 3);
  const seat = (order: number[]): number[] => {
    all.clear();
    order.forEach((which, i) => {
      all.add(bodies[which]!);
      tubes.sit(i, bodies[which]!, PARTS[which]!);
    });
    const sizes: number[] = [];
    tubes.update(20, (i, _x, _z, radius) => (sizes[i] = radius));
    return sizes;
  };
  expect(seat([0, 1, 2]).every((radius) => radius > 0.7)).toBe(true);
  const own = tubesOf(bodies[0]!)[0];
  const sizes = seat([2, 0]);
  expect(tubesOf(bodies[2]!)).toEqual([own]);
  expect(tubesOf(bodies[0]!)).toHaveLength(1);
  expect(sizes.map((radius) => radius > 0)).toEqual([true, true, false]);
});
