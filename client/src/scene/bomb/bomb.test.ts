import { type Object3D, PointLight } from 'three/webgpu';
import { expect, test } from 'vitest';
import { LEVELS } from '../quality';
import type { Frame } from '../setting';
import { makeBomb, STRIKES } from './bomb';

const SPOT = { x: 3.3, z: 1.6, size: 0.36 };

function setUp(still = false) {
  const bomb = makeBomb();
  bomb.place(SPOT);
  const light = bomb.group.children.find((child) => child instanceof PointLight)!;
  /** Draws frames for a while, and says how bright the flame was in each. */
  const run = (duration: number): number[] =>
    Array.from({ length: Math.round(duration * 30) }, () => {
      // Without the flicker, which follows the clock.
      const frame: Frame = { seconds: 0, delta: 1 / 30, still, viewport: { width: 390, height: 844, pixelRatio: 2 }, quality: LEVELS.medium };
      bomb.update(frame);
      return light.intensity;
    });
  /** How far the flame is from the middle of the bomb, in radii, or 0 if it is out. */
  const reach = (): number => (light.intensity ? Math.hypot(light.position.x - SPOT.x, light.position.z - SPOT.z) / SPOT.size : 0);
  /** All that shows, but for the smoke. */
  const picture = (): unknown[] => {
    const seen: unknown[] = [];
    bomb.group.traverse((object: Object3D) => {
      const { drawRange } = (object as { geometry?: { drawRange?: object } }).geometry ?? {};
      seen.push([object.visible, object.position.toArray(), object.scale.toArray(), { ...drawRange }]);
    });
    return JSON.parse(JSON.stringify([...seen, light.intensity], (_, value) => (typeof value === 'number' ? +value.toFixed(6) : value)));
  };
  return { bomb, light, run, reach, picture };
}

test('each wrong card burns the fuse clearly shorter, and the third puts it out', () => {
  const { bomb, run, reach } = setUp();
  run(1);
  let last = reach();
  for (let strikes = 1; strikes <= STRIKES; strikes++) {
    bomb.strike();
    run(0.1);
    // It takes a moment to burn down.
    expect(last - reach()).toBeLessThan(0.3);
    run(2);
    expect(bomb.strikes).toBe(strikes);
    expect(last - reach()).toBeGreaterThan(0.4);
    last = reach();
  }
  expect(last).toBe(0);
  bomb.strike();
  expect(bomb.strikes).toBe(STRIKES);
});

test('a second wrong card carries on from where the fuse is, and ends in the same place', () => {
  const { bomb, light, run, picture } = setUp();
  bomb.strike();
  run(0.4);
  const halfway = light.position.clone();
  bomb.strike();
  run(1 / 30);
  expect(light.position.distanceTo(halfway) / SPOT.size).toBeLessThan(0.1);
  run(2);
  const end = picture();
  bomb.show(2);
  run(1 / 30);
  expect(end).toEqual(picture());
});

test('a count that makes no sense shows the nearest that does', () => {
  const { bomb, run } = setUp();
  for (const [count, shown] of [[4, 3], [-1, 0], [1.5, 1], [NaN, 0]] as const) {
    bomb.show(count);
    expect(run(0.1).every(Number.isFinite)).toBe(true);
    expect(bomb.strikes).toBe(shown);
  }
});

test('after a reconnect or a restart, the bomb looks as it did to those who watched', () => {
  for (let strikes = 0; strikes <= STRIKES; strikes++) {
    const [watched, back] = [setUp(), setUp()];
    for (let i = 0; i < strikes; i++) {
      watched.bomb.strike();
      watched.run(2);
    }
    watched.run(1);
    back.bomb.show(strikes);
    back.run(1 / 30);
    expect(back.picture()).toEqual(watched.picture());

    // Even while the fuse is burning.
    watched.bomb.show(1);
    watched.bomb.strike();
    watched.run(0.5);
    watched.bomb.show(strikes);
    watched.run(1 / 30);
    expect(watched.picture()).toEqual(back.picture());
  }
});

test('the flame leaps up and smokes as the fuse burns, but not with reduced motion', () => {
  const [normal, calm] = [false, true].map((still) => {
    const { bomb, run } = setUp(still);
    const [steady] = run(1);
    bomb.strike();
    const leap = Math.max(...run(1)) / steady!;
    return { leap, shown: bomb.group.children.filter(({ visible }) => visible).length };
  });
  expect(normal!.leap).toBeGreaterThan(1.5);
  expect(calm!.leap).toBeCloseTo(1);
  expect(calm!.shown).toBe(normal!.shown - 1);
});
