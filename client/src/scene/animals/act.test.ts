import { Mesh, Object3D, Raycaster, Triangle, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { type Avatar, avatarActionSchema, avatarSchema } from '../../messages';
import { makeAnimal } from './act';
import { ANIMALS } from './animals';
import { type Act, MOVES } from './moves';
import { HEART } from './rig';

const AVATARS = avatarSchema.options;
const ACTIONS = avatarActionSchema.options;
/** In milliseconds. For tests of every pair of actions, which get slower with each new one. */
const PAIRS_TIMEOUT = 20_000;

function make(name: Avatar, still = false) {
  const animal = makeAnimal(ANIMALS[name](), 0);
  const { body } = animal;
  let clock = 0;
  const update = (seconds: number) => {
    // With reduced motion the scene's clock stands still.
    const acting = animal.update({ seconds: still ? 0 : seconds, delta: seconds - clock, still });
    clock = seconds;
    return acting;
  };
  const joints = body.geometry.getAttribute('skinIndex');
  // Every seventh point, without the club, tears, curses and dumbbells, which come and go.
  const chosen = Array.from({ length: Math.floor(joints.count / 7) }, (_, i) => i * 7).filter((i) => joints.getX(i) < 14 || joints.getX(i) > 27);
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
  return { ...animal, step: animal.update, update, points, paw };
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
  expect(triangles).toBeLessThan(18_500);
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
      // The tip of the T. rex's tail gets to -0.046 in the Floss, whether or not it is one of those chosen.
      expect(Math.min(...after.map(({ y }) => y))).toBeGreaterThan(-0.05);
      before = after;
    }
  }
  for (let i = 0; i < 480; i++) update(++frame / 60);
  expect(change(rest, points())).toBeLessThan(0.3);
}, PAIRS_TIMEOUT);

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
}, PAIRS_TIMEOUT);

// Its arms are so thin that they come off if a shoulder leaves the body at all.
test('the T. rex keeps both arms on its body, whatever it does', () => {
  const { body, update, play } = make('tRex');
  const { clay } = ANIMALS.tRex();
  let frame = 0;
  update(0);
  for (const id of Object.keys(MOVES) as Act[]) {
    play(id);
    for (let i = 0; i < 360; i++) {
      update(++frame / 60);
      for (const bone of [6, 10]) {
        // Both sides of the body are alike.
        const shoulder = body.skeleton.bones[bone]!.position.clone().add(new Vector3(...HEART));
        expect(clay.body.distance(shoulder), id).toBeLessThan(-0.01);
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

test.each(AVATARS.filter((name) => name !== 'tRex'))('%s wipes the sweat off its brow, without a longer arm', (name) => {
  const { update, play, paw } = make(name);
  update(0);
  play('sweat');
  for (let frame = 1; frame <= 123; frame++) {
    update(frame / 60);
    if (frame < 105 || frame % 3) continue;
    const { gap, stretch } = paw(-1);
    // It never quite settles, as it moves all the time.
    expect(Math.abs(gap)).toBeLessThan(0.07);
    expect(stretch).toBeLessThan(1.21);
  }
});

test.each(AVATARS.filter((name) => name !== 'tRex'))('%s has its face in its palm, without a longer arm', (name) => {
  const { update, play, paw } = make(name);
  update(0);
  play('facepalm');
  for (let frame = 1; frame <= 95; frame++) {
    update(frame / 60);
    if (frame < 65 || frame % 3) continue;
    const { gap, stretch } = paw(-1);
    expect(Math.abs(gap)).toBeLessThan(0.07);
    expect(stretch).toBeLessThan(1.21);
  }
});

test.each(AVATARS)('%s faces the table again after a dance that turns it round, also one that is cut off', (name) => {
  for (const id of ['spin', 'twerk'] as const) {
    for (const cut of [20, 45, 70, 110, 400]) {
      const { body, update, play } = make(name);
      const root = body.skeleton.bones[0]!;
      let frame = 0;
      let most = 0;
      const run = (frames: number) => {
        for (let i = 0; i < frames; i++) {
          update(++frame / 60);
          most = Math.max(most, Math.abs(root.rotation.y));
        }
      };
      update(0);
      play(id);
      run(cut);
      if (cut > 60) expect(most).toBeGreaterThan(id === 'spin' ? 5 : 2);
      if (cut < 400) play('nope');
      run(90);
      expect(Math.cos(root.rotation.y)).toBeGreaterThan(0.999);
    }
  }
});

// The arms of the T. rex are too short for this.
test.each(AVATARS.filter((name) => name !== 'tRex'))('%s flosses with both arms to one side and its hips to the other, and no joint bends too far', (name) => {
  const { body, update, play } = make(name);
  const { bones } = body.skeleton;
  const { clay } = ANIMALS[name]();
  /** Whether each paw was behind the body in each swing. */
  const behind: [boolean, boolean][] = [];
  let way = 0;
  update(0);
  play('floss');
  // From the first swing until the arms come to rest again.
  for (let frame = 1; frame < 150; frame++) {
    update(frame / 60);
    if (frame < 27) continue;
    body.updateMatrixWorld(true);
    const hips = bones[1]!.position.x;
    const paws = [9, 13].map((bone) => bones[bone]!.getWorldPosition(new Vector3()).x - hips);
    const out = Math.abs(hips) > 0.12 ? -Math.sign(hips) : 0;
    if (out && out !== way) behind.push([bones[9]!.position.z < -0.2, bones[13]!.position.z < -0.2]);
    if (out) way = out;
    // Once the hips are out, both paws are on their other side, or at least at their middle.
    if (Math.abs(hips) > 0.15) expect(Math.min(...paws.map((x) => x * way))).toBeGreaterThan(-0.02);
    [6, 10].forEach((first, i) => {
      // As if for the arm at +x, seen from the turned chest.
      const [shoulder, elbow, hand] = [0, 2, 3].map((j) => bones[first + j]!.position.clone().multiply(new Vector3(i ? -1 : 1, 1, 1))) as [Vector3, Vector3, Vector3];
      const upper = elbow.clone().sub(shoulder).normalize();
      const lower = hand.clone().sub(elbow).normalize();
      const degrees = (angle: number): number => (angle * 180) / Math.PI;
      // People get an arm about 60 degrees back.
      expect(degrees(Math.asin(upper.z))).toBeGreaterThan(-58);
      // Nor does the upper arm cross the back.
      if (upper.z < 0) expect(upper.x).toBeGreaterThan(0);
      expect(degrees(Math.acos(Math.min(1, upper.dot(lower))))).toBeLessThan(65);
      // An elbow doesn't fold backwards, beyond what looks straight.
      expect(lower.clone().addScaledVector(upper, -lower.dot(upper)).z).toBeGreaterThan(-0.4);
      expect(hand.y).toBeLessThan(shoulder.y - 0.2);
      expect(clay.body.distance(hand.add(new Vector3(...HEART)))).toBeGreaterThan(0.05);
    });
  }
  expect(behind.length).toBeGreaterThan(6);
  // Never both, and they take turns: one goes behind in every third swing.
  behind.forEach(([one, other], i) => {
    expect(one && other).toBe(false);
    expect(one || other).toBe(behind[i % 3]!.includes(true));
  });
  expect(behind.slice(0, 3).filter((each) => each.includes(true)).length).toBe(1);
  expect(new Set(behind.map(([one]) => one)).size + new Set(behind.map(([, other]) => other)).size).toBe(4);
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
  // The last one can be a lift, which takes longer.
  for (let i = 0; i < 240; i++) update((seconds += 1 / 60));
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

test('an animal says while it acts, and breathing alone is calm', () => {
  const { update, play } = make('bear');
  let clock = 0;
  /** What it answers during some seconds. */
  const during = (seconds: number): Set<boolean> => new Set(Array.from({ length: seconds * 30 }, () => update((clock += 1 / 30))));
  during(3);
  expect([...during(10)]).toEqual([false]);
  play('floss');
  expect([...during(1)]).toEqual([true]);
  during(10);
  expect([...during(5)]).toEqual([false]);
});

test.each(AVATARS)('%s scoops up snow, throws it, and shakes one off, without a longer arm or a jump', (name) => {
  const { body, update, hit, onHead, throwAt, snowball, points } = make(name);
  const { bones } = body.skeleton;
  let clock = 0;
  update(0);
  const rest = points();
  expect(snowball()).toBeUndefined();
  for (const angle of [0, 1.2, -1.2, 3]) {
    let [low, thrown, before] = [Infinity, 0, points()];
    throwAt(angle);
    for (let i = 1; i <= 260; i++) {
      update((clock += 1 / 60));
      const [after, ball] = [points(), snowball()];
      expect(change(before, after)).toBeLessThan(0.7);
      // The snow is soft.
      expect(Math.min(...after.map(({ y }) => y))).toBeGreaterThan(-0.13);
      expect(Math.max(...[6, 8, 10, 12].map((bone) => bones[bone]!.scale.y))).toBeLessThan(4 / 3 + 0.001);
      if (ball && !ball.thrown) low = Math.min(low, ball.at.y);
      if (ball?.thrown && !thrown) thrown = i / 60;
      before = after;
    }
    // Down to the snow, as far as its arms reach, and away in the same moment to every side.
    expect(low).toBeLessThan(name === 'tRex' ? 0.35 : 0.15);
    expect(thrown).toBeGreaterThan(1.7);
    expect(thrown).toBeLessThan(2.4);
  }
  // Snow sticks to the side that it comes from, on the outside, and knocks the head the other way.
  const spot = new Object3D();
  const out = (): Vector3 => new Vector3(0, 0, 1).applyQuaternion(spot.quaternion);
  for (const turn of [0, 1.5, -1.5, Math.PI]) {
    const way = new Vector3(Math.sin(turn), 0, Math.cos(turn));
    onHead(spot, turn);
    const before = spot.position.clone();
    expect(out().dot(way)).toBeGreaterThan(0.4);
    expect(before.dot(way)).toBeGreaterThan(0.3);
    hit(turn);
    for (let i = 0; i < 12; i++) update((clock += 1 / 60));
    onHead(spot, turn);
    expect(spot.position.clone().sub(before).dot(way)).toBeLessThan(-0.05);
    for (let i = 0; i < 300; i++) {
      update((clock += 1 / 60));
      if (i % 10 === 0) expect(Math.min(...points().map(({ y }) => y))).toBeGreaterThan(-0.13);
    }
    expect(change(rest, points())).toBeLessThan(0.3);
  }
});

test.each(AVATARS)('%s grooves to the music with its feet on the ground, but not while it acts or with reduced motion', (name) => {
  const { points, play, step } = make(name);
  let clock = 0;
  /** How far anything gets from where it was at the start, and whether it said that it acts. */
  const run = (seconds: number, still = false) => {
    const before = points();
    let [far, acting] = [0, false];
    for (const until = clock + seconds; clock < until; ) {
      clock += 0.06;
      acting = step({ seconds: still ? 0 : clock, delta: 0.06, still }, { beats: clock * 2, cheer: 0 });
      const now = points();
      far = Math.max(far, change(before, now));
      expect(Math.min(...now.map(({ y }) => y))).toBeGreaterThan(-0.03);
    }
    return { far, acting };
  };
  run(2);
  const grooving = run(1);
  expect(grooving.far).toBeGreaterThan(0.15);
  // It never asks for more frames than a calm table gets.
  expect(grooving.acting).toBe(false);
  play('wave');
  expect(run(0.5).acting).toBe(true);
  run(4, true);
  expect(run(1, true).far).toBeLessThan(0.01);
});

test.each(AVATARS)('%s ducks low enough for a snowball to go over it in every hat', (name) => {
  const { body, update, play, under, onHead, wear, points } = make(name);
  let clock = 0;
  const run = (seconds: number) => {
    for (const until = clock + seconds; clock < until; ) update((clock += 1 / 60));
  };
  for (const hat of [undefined, 'cowboy', 'crown', 'party', 'propeller', 'skiGoggles'] as const) {
    wear(hat);
    run(3);
    const rest = points();
    const face = new Object3D();
    onHead(face, 0);
    expect(under(0)).toBeUndefined();
    play('duck');
    const head = (): Vector3[] => {
      const all = points();
      const count = body.geometry.getAttribute('position').count;
      for (let i = 0; i < count; i += 5) if (body.geometry.getAttribute('skinIndex').getX(i) === 3) all.push(body.getVertexPosition(i, new Vector3()));
      return all;
    };
    let [first, last] = [0, 0];
    for (let i = 1; i <= 150; i++) {
      run(1 / 60);
      if (i % 6 && under(0)) continue;
      if (!under(0)) continue;
      first ||= i / 60;
      last = i / 60;
      // It comes down over the face's old place, from ahead and from both sides, about as steeply as one from across the table.
      for (const angle of [-0.9, 0, 0.9]) {
        const ahead = new Vector3(Math.sin(angle), 0, Math.cos(angle));
        for (const point of head()) {
          const from = point.clone().sub(face.position);
          const behind = -from.dot(ahead);
          const aside = from.x * ahead.z - from.z * ahead.x;
          if (Math.abs(aside) > 0.17 || behind > 1.4) continue;
          expect(from.y).toBeLessThan(-0.4 * behind - 0.07 * behind ** 2 - Math.sqrt(0.17 ** 2 - aside ** 2));
        }
      }
    }
    // Down fast, and long enough to be in time without a very quick eye.
    expect(first).toBeLessThan(0.31);
    expect(last - first).toBeGreaterThan(0.9);
    run(2);
    expect(change(rest, points())).toBeLessThan(0.3);
  }
  // Ducking again while it is down keeps it there.
  play('duck');
  run(0.6);
  play('duck');
  expect(under(0)).toBe(true);
  play('wave');
  expect(under(0)).toBeUndefined();
});

test('after a move, the groove goes on', () => {
  const { points, play, step } = make('fox');
  let clock = 0;
  const run = (seconds: number): number => {
    const before = points();
    let far = 0;
    for (const until = clock + seconds; clock < until; ) {
      clock += 0.06;
      step({ seconds: clock, delta: 0.06, still: false }, { beats: clock * 2, cheer: 0 });
      far = Math.max(far, change(before, points()));
    }
    return far;
  };
  for (const move of ['twerk', 'wave'] as const) {
    play(move);
    run(8);
    expect(run(1)).toBeGreaterThan(0.15);
  }
});

test.each(AVATARS)('%s lifts its feet in turn as it walks, and stands as before afterwards', (name) => {
  const { body, update } = makeAnimal(ANIMALS[name](), 0);
  let seconds = 0;
  const run = (gait?: { way: number; much: number }) => update({ seconds: (seconds += 1 / 60), delta: 1 / 60, still: false }, undefined, gait);
  const feet = body.skeleton.bones.filter(({ position: { x, y } }) => Math.abs(x) > 0.05 && Math.abs(y - 0.1) < 0.001).slice(0, 2);
  expect(feet).toHaveLength(2);
  const stood = feet.map(({ position }) => position.toArray());
  const lifted = [0, 0];
  for (let i = 0; i < 90; i++) {
    expect(run({ way: i * 0.03, much: 1 })).toBe(true);
    const up = feet.map(({ position }) => position.y - 0.1);
    expect(Math.min(...up)).toBeLessThan(0.03); // One is always on the ground.
    up.forEach((each, foot) => (lifted[foot] = Math.max(lifted[foot]!, each)));
  }
  expect(Math.min(...lifted)).toBeGreaterThan(0.1);
  for (let i = 0; i < 90; i++) run();
  expect(feet.map(({ position }) => position.toArray())).toEqual(stood);
  expect(run()).toBe(false);
});
