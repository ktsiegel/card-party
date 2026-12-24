import { Group, type Mesh, Object3D, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { avatarSchema } from '../../messages';
import { ANIMALS } from '../animals/animals';
import { layoutFor } from '../layout';
import { roomAt, setEdges } from './raft';
import { makeTubes } from './tubes';

const PARTS = avatarSchema.options.map((avatar) => ANIMALS[avatar]());

test.each([1.6, 0.46].flatMap((aspect) => [2, 3, 4, 5].map((count) => [aspect, count] as const)))('no tube touches the raft, whoever sits in it (window shape %s, %s players)', (aspect, count) => {
  const { table, players } = layoutFor(aspect, count);
  setEdges(table);
  const tubes = makeTubes(count);
  for (const parts of PARTS) {
    players.forEach(({ x, z, turn, size, mirrored }, i) => {
      const body = new Object3D();
      new Group().add(body);
      body.position.set(x, 0, z);
      body.rotation.y = turn;
      body.scale.set(mirrored ? -size : size, size, size);
      // Broad enough to look like one.
      expect(tubes.sit(i, body, parts)).toBeGreaterThan(0.8);
      tubes.update(20, () => {});
      body.updateMatrixWorld(true);
      const tube = body.children[0] as Mesh;
      const points = tube.geometry.getAttribute('position');
      for (let j = 0; j < points.count; j += 5) {
        const point = new Vector3().fromBufferAttribute(points, j).applyMatrix4(tube.matrixWorld);
        expect(roomAt(point.x, point.z)).toBeGreaterThan(0);
      }
    });
  }
});

test('each animal has just the tube of its place, and an empty place leaves no ripples', () => {
  const tubes = makeTubes(3);
  const all = new Group();
  const bodies = PARTS.slice(0, 3).map(() => new Object3D().translateX(20));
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
  const own = bodies[0]!.children[0];
  const sizes = seat([2, 0]);
  expect(bodies[2]!.children).toEqual([own]);
  expect(bodies[0]!.children).toHaveLength(1);
  expect(sizes.map((radius) => radius > 0)).toEqual([true, true, false]);
});
