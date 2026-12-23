import { Group, Mesh, Vector3 } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { AVATARS, makeAvatar } from '../avatars';
import { layoutFor } from '../layout';
import { roomAt, setEdges } from './raft';
import { makeTubes } from './tubes';

test.each([1.6, 0.46].flatMap((aspect) => [2, 3, 4, 5].map((count) => [aspect, count] as const)))('no tube touches the raft, whoever sits in it (window shape %s, %s players)', (aspect, count) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const { table, players } = layoutFor(aspect, count);
  setEdges(table);
  for (const name of AVATARS) {
    const avatar = makeAvatar(name).group;
    players.forEach(({ x, z, turn, size, mirrored }) => {
      const [place, body] = [new Group(), new Group()];
      place.position.set(x, 0, z);
      body.rotation.y = turn;
      body.scale.set(mirrored ? -size : size, size, size);
      place.add(body.add(avatar));
      const { sit, update } = makeTubes();
      const radius = sit(0, body, avatar);
      // Broad enough to look like one.
      expect(radius).toBeGreaterThan(0.75);
      update(() => {});
      place.updateMatrixWorld(true);
      const tube = body.children.find((child) => child instanceof Mesh)!;
      const points = (tube as Mesh).geometry.getAttribute('position');
      for (let i = 0; i < points.count; i += 5) {
        const point = new Vector3().fromBufferAttribute(points, i).applyMatrix4(tube.matrixWorld);
        expect(roomAt(point.x, point.z)).toBeGreaterThan(0);
      }
    });
  }
});
