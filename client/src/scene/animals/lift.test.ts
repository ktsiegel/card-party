import { Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { avatarSchema } from '../../messages';
import { makeAnimal } from './act';
import { ANIMALS } from './animals';
import { LIFT } from './moves';
import { WEIGHTS_SIZE } from './rig';

const LIFTS = ['curls', 'lunge', 'press', 'deadlift', 'squat'] as const;
/** The bones of the hands, the one at +x first, and of the dumbbells. */
const HANDS = [9, 13];
const WEIGHTS = [26, 27];

function make(name: (typeof avatarSchema.options)[number], behind = 0) {
  const animal = makeAnimal(ANIMALS[name](), 0);
  animal.equip(true, behind);
  const { bones } = animal.body.skeleton;
  const joints = animal.body.geometry.getAttribute('skinIndex');
  let clock = 0;
  const run = (seconds: number, each: (since: number) => void = () => {}): void => {
    for (let i = 1; i <= Math.round(seconds * 60); i++) {
      animal.update({ seconds: (clock += 1 / 60), delta: 1 / 60, still: false });
      animal.body.updateMatrixWorld(true);
      each(i / 60);
    }
  };
  const place = (bone: number): Vector3 => new Vector3().setFromMatrixPosition(bones[bone]!.matrixWorld);
  /** The lowest of every fifth point, without what is only there in other moves. */
  const lowest = (): number => {
    let low = Infinity;
    for (let i = 0; i < joints.count; i += 5) {
      if (joints.getX(i) < 14 || joints.getX(i) > 25) low = Math.min(low, animal.body.getVertexPosition(i, new Vector3()).y);
    }
    return low;
  };
  run(1);
  return { ...animal, bones, run, place, lowest };
}

test.each(avatarSchema.options)('%s picks its dumbbells up, holds them through every lift and puts them back', (name) => {
  const { play, run, place, bones, lowest } = make(name, 1.3);
  const before = WEIGHTS.map(place);
  for (const { y } of before) expect(y).toBeLessThan(WEIGHTS_SIZE.high + 0.001);
  for (const lift of LIFTS) {
    let highest = 0;
    let deepest = 0;
    play(lift);
    run(7, (since) => {
      const [weights, hands] = [WEIGHTS.map(place), HANDS.map(place)];
      highest = Math.max(highest, ...weights.map(({ y }) => y));
      if (since < LIFT.grab) weights.forEach((each, i) => expect(each.distanceTo(before[i]!)).toBeLessThan(0.001));
      // The handle is in the paw, whose bone is at its wrist.
      if (since > LIFT.up + 0.1 && since < LIFT.drop) weights.forEach((each, i) => expect(each.distanceTo(hands[i]!)).toBeLessThan(0.35));
      if (Math.round(since * 60) % 8 === 0) deepest = Math.min(deepest, lowest());
    });
    // The tip of the fox's tail is the lowest.
    expect(deepest, lift).toBeGreaterThan(-0.08);
    expect(highest, lift).toBeGreaterThan(0.4);
    WEIGHTS.map(place).forEach((each, i) => expect(each.distanceTo(before[i]!)).toBeLessThan(0.001));
    for (const bone of WEIGHTS) expect(bones[bone]!.scale.x).toBeGreaterThan(0.5);
  }
});

test('the lifts look like the real ones', () => {
  const { play, run, place, bones } = make('dog');
  /** What `look` gives at each moment of a lift between picking up and putting down. */
  const during = <T>(lift: (typeof LIFTS)[number], look: () => T): T[] => {
    const seen: T[] = [];
    play(lift);
    run(7, (since) => since > 1.2 && since < 4.2 && seen.push(look()));
    return seen;
  };
  const heights = () => WEIGHTS.map((bone) => place(bone).y);
  const range = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;

  // One dumbbell after the other, never both.
  const curls = during('curls', heights);
  for (const side of [0, 1]) expect(range(curls.map((each) => each[side]!))[1]).toBeGreaterThan(0.85);
  expect(range(curls.map((each) => Math.min(...each)))[1]).toBeLessThan(0.75);
  // The elbow stays where it is, and the hand comes up in front of it, never behind.
  const arms = during('curls', () => [7, 11].map((upper) => ({ elbow: place(upper + 1), hand: place(upper + 2) })));
  for (const side of [0, 1]) {
    const first = arms[0]![side]!.elbow;
    for (const each of arms) {
      expect(each[side]!.elbow.distanceTo(first)).toBeLessThan(0.12);
      expect(each[side]!.hand.z).toBeGreaterThan(each[side]!.elbow.z - 0.05);
    }
  }
  // Both overhead at once.
  expect(range(during('press', () => Math.min(...heights())))[1]).toBeGreaterThan(1.4);
  // The palms face forward, so the handles go straight across, as far as the hands are up.
  const handles = during('press', () => WEIGHTS.map((bone) => ({ high: place(bone).y, across: Math.abs(new Vector3(1, 0, 0).transformDirection(bones[bone]!.matrixWorld).x) }))).flat();
  for (const { across } of handles.filter(({ high }) => high > 1.35)) expect(across).toBeGreaterThan(0.95);
  // Each foot goes far behind the other once, with the dumbbells low at its sides.
  const lunge = during('lunge', () => ({ turn: bones[0]!.rotation.y, front: Math.max(place(4).z, place(5).z), apart: bones[4]!.position.z - bones[5]!.position.z, high: Math.max(...heights()) }));
  expect(range(lunge.map(({ apart }) => apart))[0]).toBeLessThan(-0.7);
  expect(range(lunge.map(({ apart }) => apart))[1]).toBeGreaterThan(0.7);
  expect(range(lunge.map(({ high }) => high))[1]).toBeLessThan(0.75);
  // It keeps facing the table, and the foot in front stays where it is.
  for (const { turn } of lunge) expect(Math.abs(turn)).toBeLessThan(0.02);
  const [nearest, furthest] = range(lunge.map(({ front }) => front));
  expect(furthest - nearest).toBeLessThan(0.06);
  // Bent at the hips, with the dumbbells near the shins.
  const deadlift = during('deadlift', () => ({ lean: bones[2]!.rotation.x, high: Math.max(...heights()) }));
  expect(range(deadlift.map(({ lean }) => lean))[1]).toBeGreaterThan(0.8);
  expect(range(deadlift.map(({ high }) => high))[0]).toBeLessThan(0.45);
  // Down in the knees with the feet wide, and the chest up.
  const steps: number[][] = [];
  play('squat');
  run(7, (since) => since > 0.75 && since < 1.45 && steps.push([4, 5].map((foot) => place(foot).y)));
  // One foot after the other is lifted and set down, and never both at once.
  for (const i of [0, 1]) expect(Math.max(...steps.map((feet) => feet[i]!))).toBeGreaterThan(steps.at(-1)![i]! + 0.08);
  expect(Math.max(...steps.map((feet) => Math.min(...feet)))).toBeLessThan(steps.at(-1)![0]! + 0.05);
  const squat = during('squat', () => ({ wide: bones[4]!.position.x - bones[5]!.position.x, down: bones[0]!.position.y, lean: bones[2]!.rotation.x }));
  expect(range(squat.map(({ wide }) => wide))[1]).toBeGreaterThan(0.75);
  expect(range(squat.map(({ down }) => down))[0]).toBeLessThan(-0.1);
  expect(range(squat.map(({ lean }) => lean))[1]).toBeLessThan(0.35);
});

test('a lift that cuts off curls brings both hands to where it holds them', () => {
  for (const name of ['penguin', 'hippo'] as const) {
    const fresh = make(name);
    fresh.play('squat');
    fresh.run(1.8);
    const { play, run, place, rest } = make(name);
    play('curls');
    run(1.7);
    rest();
    play('squat');
    run(1.8);
    HANDS.forEach((hand) => expect(place(hand).distanceTo(fresh.place(hand))).toBeLessThan(0.1));
  }
});

test('a flex bends both arms up beside the head, and its muscles bulge', () => {
  for (const name of avatarSchema.options) {
    const { play, run, place, bones } = make(name);
    const muscles = [28, 29];
    for (const muscle of muscles) expect(bones[muscle]!.scale.x).toBeLessThan(0.01);
    play('flex');
    run(1.2);
    const hands = HANDS.map(place);
    hands.forEach((hand, i) => expect(hand.y).toBeGreaterThan(place([8, 12][i]!).y + 0.05));
    for (const muscle of muscles) expect(bones[muscle]!.scale.x).toBeGreaterThan(0.7);
    run(6);
    for (const muscle of muscles) expect(bones[muscle]!.scale.x).toBeLessThan(0.01);
  }
});

test('away from the gym, the dumbbells are only there for a lift', () => {
  const { equip, play, run, bones } = make('fox');
  equip(false);
  run(1);
  expect(bones[26]!.scale.x).toBe(0);
  play('curls');
  run(2);
  expect(bones[26]!.scale.x).toBe(1);
  run(5);
  expect(bones[26]!.scale.x).toBe(0);
});

test('dumbbells that are in the air when another move begins fall back to their place', () => {
  const { play, run, place } = make('bear');
  const before = place(26);
  play('press');
  run(1.9);
  expect(place(26).y).toBeGreaterThan(1);
  play('yay');
  let last = Infinity;
  run(1.5, () => {
    const { y } = place(26);
    expect(y).toBeLessThan(last + 0.001);
    last = y;
  });
  expect(place(26).distanceTo(before)).toBeLessThan(0.001);
});

test('its dumbbells are out of sight while it walks to another place, and lie beside it again there', () => {
  const { update, run, bones } = make('dog');
  for (let i = 0; i < 60; i++) update({ seconds: 1 + i / 60, delta: 1 / 60, still: false }, undefined, { way: i / 20, much: 1 });
  for (const bone of WEIGHTS) expect(bones[bone]!.scale.x).toBeLessThan(0.01);
  run(1);
  for (const bone of WEIGHTS) expect(bones[bone]!.scale.x).toBeGreaterThan(0.5);
});
