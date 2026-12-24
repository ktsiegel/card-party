import { Mesh, Raycaster, SkinnedMesh, Triangle, Vector3 } from 'three/webgpu';
import { afterEach, expect, test, vi } from 'vitest';
import { ACTIONS, AVATARS, type AvatarName, makeAvatar } from './avatars';

function make(name: AvatarName, reducedMotion = false) {
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  const avatar = makeAvatar(name);
  const body = avatar.group.children[0] as SkinnedMesh;
  const joints = body.geometry.getAttribute('skinIndex');
  // Every seventh point, without the club and tears, which come and go.
  const chosen = Array.from({ length: Math.floor(joints.count / 7) }, (_, i) => i * 7).filter((i) => joints.getX(i) < 14 || joints.getX(i) > 20);
  /** Where those points are now. */
  const points = (): Vector3[] => {
    avatar.group.updateMatrixWorld(true);
    return chosen.map((i) => body.getVertexPosition(i, new Vector3()));
  };
  /** How far the paw at one side, 1 or -1, is from the head, below 0 if it is inside, and how far its arm is stretched. */
  const paw = (side: number) => {
    avatar.group.updateMatrixWorld(true);
    const first = side > 0 ? 6 : 10;
    const weights = body.geometry.getAttribute('skinWeight');
    const index = body.geometry.index!;
    const at = (i: number): Vector3 => body.getVertexPosition(i, new Vector3());
    const center = new Vector3().setFromMatrixPosition(body.skeleton.bones[first + 3]!.matrixWorld);
    const head = Array.from({ length: index.count / 3 }, (_, i) => i * 3)
      .filter((i) => joints.getX(index.getX(i)) === 3)
      .map((i) => new Triangle(at(index.getX(i)), at(index.getX(i + 1)), at(index.getX(i + 2))))
      .filter((face) => face.a.distanceTo(center) < 0.45 && face.getArea() > 1e-9);
    let gap = Infinity;
    for (let i = 0; i < joints.count; i++) {
      // The third weight of a point on an arm is its hand's.
      if (joints.getZ(i) !== first + 3 || weights.getZ(i) < 0.5) continue;
      const point = at(i);
      const near = head.map((face) => ({ face, to: face.closestPointToPoint(point, new Vector3()) }));
      const { face, to } = near.reduce((a, b) => (a.to.distanceTo(point) < b.to.distanceTo(point) ? a : b));
      gap = Math.min(gap, to.distanceTo(point) * Math.sign(point.clone().sub(to).dot(face.getNormal(new Vector3()))));
    }
    return { gap, stretch: Math.max(...[0, 2].map((i) => body.skeleton.bones[first + i]!.scale.y)) };
  };
  return { ...avatar, points, paw };
}
/** The farthest that any point moved. */
const change = (before: Vector3[], after: Vector3[]): number => Math.max(...before.map((point, i) => point.distanceTo(after[i]!)));
afterEach(() => vi.unstubAllGlobals());

test.each(AVATARS)('%s stands on the ground, and is light enough for five on a phone', (name) => {
  const { group, update, points } = make(name);
  update(0);
  const heights = points().map(({ y }) => y);
  // Broken geometry gives NaN here, which fails every comparison.
  expect(Math.abs(Math.min(...heights))).toBeLessThan(0.03);
  expect(Math.max(...heights)).toBeGreaterThan(2);
  expect(Math.max(...heights)).toBeLessThan(3);
  let triangles = 0;
  let draws = 0;
  group.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    draws++;
    triangles += part.geometry.index!.count / 3;
  });
  expect(draws).toBe(2);
  expect(triangles).toBeLessThan(17_000);
});

test.each(AVATARS)('%s blends from one action into the next, stays above the ground, and comes to rest', (name) => {
  const { update, play, points } = make(name);
  let frame = 0;
  update(0);
  const rest = points();
  let before = rest;
  // Every action is cut off by the next, then the last one plays out.
  for (const { id } of [...ACTIONS, ...ACTIONS].reverse()) {
    play(id);
    for (let i = 0; i < 40; i++) {
      update(++frame / 60);
      const after = points();
      expect(change(before, after)).toBeLessThan(0.35);
      expect(Math.min(...after.map(({ y }) => y))).toBeGreaterThan(-0.03);
      before = after;
    }
  }
  for (let i = 0; i < 300; i++) update(++frame / 60);
  expect(change(rest, points())).toBeLessThan(0.3);
});

test.each(AVATARS)('%s never stretches an arm by more than a third, whatever action cuts off another', (name) => {
  const { group, update, play } = make(name);
  const { bones } = (group.children[0] as SkinnedMesh).skeleton;
  let frame = 0;
  update(0);
  for (const from of ACTIONS) {
    for (const to of ACTIONS) {
      for (const [{ id }, frames] of [[from, 50], [to, from === to ? 200 : 40]] as const) {
        play(id);
        for (let i = 0; i < frames; i++) {
          update(++frame / 60);
          // The upper and lower halves of both arms.
          expect(Math.max(...[6, 8, 10, 12].map((bone) => bones[bone]!.scale.y))).toBeLessThan(1.351);
        }
      }
    }
  }
});

test.each(AVATARS)('%s thinks with its paw on its chin, then on its head, without a longer arm', (name) => {
  const { update, play, paw } = make(name);
  update(0);
  play('hmm');
  for (let frame = 1; frame <= 145; frame++) {
    update(frame / 60);
    const onChin = frame > 33 && frame < 54;
    // The t-rex can't reach the top of its head, which is the joke.
    const scratching = frame > 108 && name !== 't-rex';
    if (frame % 3 || !(onChin || scratching)) continue;
    const { gap, stretch } = paw(-1);
    expect(Math.abs(gap)).toBeLessThan(0.035);
    expect(stretch).toBeLessThan(1.21);
  }
});

test.each(AVATARS.filter((name) => name !== 't-rex'))('%s sobs with its paws over its eyes, without longer arms', (name) => {
  const { group, update, play, paw } = make(name);
  const body = group.children[0] as SkinnedMesh;
  const face = body.skeleton.bones[3]!.children.find((part) => part instanceof Mesh) as Mesh;
  // The first ball of the face is the eye at -x.
  const eye = new Vector3();
  const count = 19 * 12;
  for (let i = 0; i < count; i++) eye.add(new Vector3().fromBufferAttribute(face.geometry.getAttribute('position'), i).divideScalar(count));
  update(0);
  play('sob');
  for (let frame = 1; frame <= 105; frame++) {
    update(frame / 60);
    if (frame < 50 || frame % 6) continue;
    for (const side of [1, -1]) {
      const { gap, stretch } = paw(side);
      expect(Math.abs(gap)).toBeLessThan(0.035);
      expect(stretch).toBeLessThan(1.21);
      // Looking straight at the eye from the front, an arm is what shows.
      const at = face.localToWorld(eye.clone().setX(-side * eye.x));
      body.computeBoundingSphere();
      const ray = new Raycaster(at.setZ(at.z + 3), new Vector3(0, 0, -1));
      ray.layers.enableAll();
      const seen = ray.intersectObject(body)[0]!;
      // Its second weight is an elbow's.
      expect(body.geometry.getAttribute('skinIndex').getY(seen.face!.a)).toBe(side > 0 ? 7 : 11);
    }
  }
});

test('with reduced motion, an avatar is still until an action, which it eases into and holds', () => {
  const { update, play, points } = make('bear', true);
  update(0);
  const rest = points();
  update(20);
  expect(change(rest, points())).toBeLessThan(0.001);
  play('yay');
  let before = points();
  for (let i = 1; i <= 90; i++) {
    update(20 + i / 60);
    const after = points();
    expect(change(before, after)).toBeLessThan(0.05);
    before = after;
  }
  expect(change(rest, before)).toBeGreaterThan(0.3);
  update(20 + 95 / 60);
  expect(change(before, points())).toBeLessThan(0.02);
});
