import { Mesh, Raycaster, Triangle, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { type Avatar, avatarActionSchema, avatarSchema } from '../../messages';
import { makeAnimal } from './act';
import { ANIMALS } from './animals';
import { HEART } from './rig';

const AVATARS = avatarSchema.options;
const ACTIONS = avatarActionSchema.options;

function make(name: Avatar, still = false) {
  const animal = makeAnimal(ANIMALS[name](), 0);
  const { body } = animal;
  let clock = 0;
  const update = (seconds: number) => {
    // With reduced motion the scene's clock stands still.
    animal.update({ seconds: still ? 0 : seconds, delta: seconds - clock, still });
    clock = seconds;
  };
  const joints = body.geometry.getAttribute('skinIndex');
  // Every seventh point, without the club, tears and curses, which come and go.
  const chosen = Array.from({ length: Math.floor(joints.count / 7) }, (_, i) => i * 7).filter((i) => joints.getX(i) < 14 || joints.getX(i) > 25);
  /** Where those points are now. */
  const points = (): Vector3[] => {
    body.updateMatrixWorld(true);
    return chosen.map((i) => body.getVertexPosition(i, new Vector3()));
  };
  /** How far the paw at one side, 1 or -1, is from the head, below 0 if it is inside, and how far its arm is stretched. */
  const paw = (side: number) => {
    body.updateMatrixWorld(true);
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
  return { ...animal, update, points, paw };
}
/** The farthest that any point moved. */
const change = (before: Vector3[], after: Vector3[]): number => Math.max(...before.map((point, i) => point.distanceTo(after[i]!)));

test.each(AVATARS)('%s stands on the ground, and is light enough for five on a phone', (name) => {
  const { body, update, points } = make(name);
  for (let seconds = 0; seconds < 40; seconds += 0.7) {
    update(seconds);
    const heights = points().map(({ y }) => y);
    // Broken geometry gives NaN here, which fails every comparison.
    expect(Math.abs(Math.min(...heights))).toBeLessThan(0.03);
    expect(Math.max(...heights)).toBeGreaterThan(2);
    expect(Math.max(...heights)).toBeLessThan(3);
  }
  let triangles = 0;
  let draws = 0;
  body.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    draws++;
    triangles += part.geometry.index!.count / 3;
  });
  expect(draws).toBe(2);
  expect(triangles).toBeLessThan(18_000);
});

test.each(AVATARS)('%s blends from one action into the next, stays above the ground, and comes to rest', (name) => {
  const { update, play, points } = make(name);
  let frame = 0;
  update(0);
  const rest = points();
  let before = rest;
  // Every action is cut off by every other, then the last one plays out.
  for (const id of ACTIONS.flatMap((from) => ACTIONS.flatMap((to) => [from, to]))) {
    play(id);
    for (let i = 0; i < 40; i++) {
      update(++frame / 60);
      const after = points();
      expect(change(before, after)).toBeLessThan(0.45);
      expect(Math.min(...after.map(({ y }) => y))).toBeGreaterThan(-0.03);
      before = after;
    }
  }
  for (let i = 0; i < 300; i++) update(++frame / 60);
  expect(change(rest, points())).toBeLessThan(0.3);
});

test.each(AVATARS)('%s never stretches an arm by more than a third, whatever action cuts off another', (name) => {
  const { body, update, play } = make(name);
  const { bones } = body.skeleton;
  let frame = 0;
  update(0);
  for (const from of ACTIONS) {
    for (const to of ACTIONS) {
      for (const [id, frames] of [[from, 50], [to, from === to ? 200 : 40]] as const) {
        play(id);
        for (let i = 0; i < frames; i++) {
          update(++frame / 60);
          // The upper and lower halves of both arms.
          expect(Math.max(...[6, 8, 10, 12].map((bone) => bones[bone]!.scale.y))).toBeLessThan(4 / 3 + 0.001);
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
    const scratching = frame > 108 && name !== 'tRex';
    if (frame % 3 || !(onChin || scratching)) continue;
    const { gap, stretch } = paw(-1);
    expect(Math.abs(gap)).toBeLessThan(0.035);
    expect(stretch).toBeLessThan(1.21);
  }
});

test.each(AVATARS.filter((name) => name !== 'tRex'))('%s sobs with its paws over its eyes, without longer arms', (name) => {
  const { body, update, play, paw } = make(name);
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

// The arms of the T. rex are too short for this.
test.each(AVATARS.filter((name) => name !== 'tRex'))('%s flosses with low arms, which swing to the same side together', (name) => {
  const { body, update, play } = make(name);
  const hands = [9, 13].map((bone) => body.skeleton.bones[bone]!.position);
  const { clay } = ANIMALS[name]();
  let together = 0;
  /** Where each hand was a frame ago, and how far it moved to get there. */
  const before = hands.map((hand) => ({ at: hand.clone(), moved: new Vector3() }));
  update(0);
  play('floss');
  for (let frame = 1; frame <= 180; frame++) {
    update(frame / 60);
    before.forEach((last, i) => {
      const moved = hands[i]!.clone().sub(last.at);
      // Any more until it stops, and it twitches, such as when the arms trade places.
      if (frame > 3 && frame < 160) expect(moved.distanceTo(last.moved)).toBeLessThan(0.3);
      last.at.copy(hands[i]!);
      last.moved.copy(moved);
    });
    if (frame < 30) continue;
    const [one, other] = hands as [Vector3, Vector3];
    body.updateMatrixWorld(true);
    const [left, right] = [9, 13].map((bone) => body.skeleton.bones[bone]!.getWorldPosition(new Vector3()));
    if (left!.x * right!.x > 0) together++;
    // No shoulder lets a hand cross the back. The chest turns instead.
    if (one.z < 0) expect(one.x).toBeGreaterThan(0);
    if (other.z < 0) expect(other.x).toBeLessThan(0);
    // The middle of its paws is outside its body, or nobody would see them from behind.
    for (const hand of hands) expect(clay.body.distance(new Vector3(...HEART).add(hand))).toBeGreaterThan(0);
    // Above its heart. Any higher, and it looks like a wave.
    expect(Math.max(one.y, other.y)).toBeLessThan(0.5);
  }
  // They pass its middle in between.
  expect(together / 151).toBeGreaterThan(0.7);
});

test.each(['tRex', 'cow'] as const)('%s can sob for twice as long', (name) => {
  /** Seconds until its paws are at rest again. */
  const lasts = (long: boolean): number => {
    const { body, update, play } = make(name);
    const paw = body.skeleton.bones[9]!.position;
    update(0);
    const rest = paw.clone();
    play('sob', long);
    let last = 0;
    for (let frame = 1; frame < 600; frame++) {
      update(frame / 60);
      if (paw.distanceTo(rest) > 0.1) last = frame / 60;
    }
    return last;
  };
  const times = lasts(true) / lasts(false);
  expect(times).toBeGreaterThan(1.9);
  expect(times).toBeLessThan(2.1);
});

test('a cry ends early when the animal is told to rest', () => {
  const { body, update, play, rest } = make('cow');
  const paw = body.skeleton.bones[9]!.position;
  update(0);
  const before = paw.clone();
  play('sob', true);
  for (let frame = 1; frame <= 60; frame++) update(frame / 60);
  expect(paw.distanceTo(before)).toBeGreaterThan(0.3);
  rest();
  for (let frame = 61; frame <= 120; frame++) update(frame / 60);
  expect(paw.distanceTo(before)).toBeLessThan(0.05);
});

test.each(AVATARS)('with reduced motion, %s is still until an action, which it eases into and holds', (name) => {
  const { update, play, points } = make(name, true);
  let seconds = 0;
  update(0);
  const rest = points();
  update((seconds = 20));
  expect(change(rest, points())).toBeLessThan(0.001);
  for (const id of ACTIONS) {
    play(id);
    let before = points();
    for (let i = 0; i < 300; i++) {
      update((seconds += 1 / 60));
      const after = points();
      expect(change(before, after)).toBeLessThan(0.15);
      before = after;
    }
  }
  expect(change(rest, points())).toBeLessThan(0.05);
});

test('with reduced motion, eyes stay open even if the clock stops in a blink', () => {
  const { body, update } = makeAnimal(ANIMALS.penguin(), 0);
  const face = body.getObjectsByProperty('isMesh', true)[1] as Mesh;
  const shut = (still: boolean): number => {
    update({ seconds: 4.58, delta: 1 / 60, still });
    return face.morphTargetInfluences![0]!;
  };
  expect(shut(false)).toBeGreaterThan(0.9);
  expect(shut(true)).toBe(0);
});

test.each(AVATARS)('with reduced motion switched on halfway through a dance, %s still gets its paws back to rest', (name) => {
  for (let cut = 100; cut < 170; cut += 8) {
    const { body, update, play } = makeAnimal(ANIMALS[name](), 0);
    const paws = (): Vector3[] => [9, 13].map((bone) => body.skeleton.bones[bone]!.position.clone());
    update({ seconds: 0, delta: 0, still: false });
    const rest = paws();
    play('floss');
    for (let frame = 1; frame <= cut + 500; frame++) update({ seconds: Math.min(frame, cut) / 60, delta: 1 / 60, still: frame > cut });
    expect(change(rest, paws())).toBeLessThan(0.05);
  }
});
