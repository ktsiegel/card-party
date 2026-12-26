import { Group, type InstancedMesh, type Mesh, type Object3D, Vector3 } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import type { GameScene } from './scene';
import type { Frame } from './setting';
import { makeSnowballs, type Snowballs } from './snowball';

const HAND = new Vector3(0, 1, 5);
const FACE = new Vector3(0, 1.6, -5);
let snowballs: Snowballs;
let effects: Group;
let step: (frame: Frame) => boolean | void;
/** What the thrower's hand holds. */
let held: { size: number; at: Vector3; thrown: boolean } | undefined;
let others: { x: number; z: number; top: number }[];
const aside = vi.fn();
const snow = { throwAt: aside, held: () => held };
const setting: { snowballs?: typeof snow } = {};
/** From how far round the head the ball comes. */
let bearing: number;
const [hit, throwAt, heard] = [vi.fn(), vi.fn(), vi.fn()];

/** Runs frames of 0.05 seconds, and answers whether the last one moved something. */
function run(seconds: number, still = false): boolean {
  let moving: boolean | void = false;
  for (let i = 0; i < Math.round(seconds * 20); i++) moving = step({ delta: 0.05, still } as Frame);
  return !!moving;
}
/** The balls and splats of the player at place 0. */
const parts = (): [ball: Object3D, splat: Object3D, crumbs: InstancedMesh] => [effects.children[0]!, effects.children[6]!, effects.children[12] as InstancedMesh];

beforeEach(() => {
  vi.clearAllMocks();
  effects = new Group();
  setting.snowballs = snow;
  others = [];
  bearing = 0.4;
  held = { size: 1, at: HAND, thrown: false };
  const seats = {
    hit,
    bearing: () => bearing,
    throwAt,
    snowball: () => held,
    solids: () => others,
    onHead: (_: number, thing: Object3D, turn = 0) => {
      thing.position.copy(FACE).add(new Vector3(Math.sin(turn), 0, Math.cos(turn) - 1).multiplyScalar(0.5));
      return true;
    },
  };
  snowballs = makeSnowballs({ effects, setting, onFrame: (added: typeof step) => (step = added) } as unknown as GameScene, seats as never, heard);
  run(2); // Its shaders are made ahead, too small to see.
});

test('it stays in the hand until it is thrown, flies in an arc, and hits the face', () => {
  expect(run(1)).toBe(false);
  snowballs.throwAt(0, 2);
  expect(throwAt).toHaveBeenCalledWith(0, 2);
  expect(run(1)).toBe(true);
  const [ball, splat] = parts();
  expect(ball.position.distanceTo(HAND)).toBe(0);
  expect(heard).not.toHaveBeenCalled();

  held!.thrown = true;
  run(0.05);
  expect(heard.mock.calls).toEqual([['throw']]);
  held = undefined; // The hand is free, but the ball flies on.
  run(0.4);
  expect(ball.position.y).toBeGreaterThan(Math.max(HAND.y, FACE.y));
  expect([ball.visible, splat.visible]).toEqual([true, false]);
  run(0.6);
  expect(heard.mock.calls).toEqual([['throw'], ['hit']]);
  expect(hit.mock.calls).toEqual([[2, expect.closeTo(0)]]);
  expect([ball.visible, splat.visible]).toEqual([false, true]);
  expect(splat.position.distanceTo(FACE)).toBe(0);
  expect(run(4)).toBe(false);
  expect(heard.mock.calls).toEqual([['throw'], ['hit'], ['shake']]);
  expect(effects.children.some(({ visible }) => visible)).toBe(false);
});

test('it lands on the side or the back of the head that it comes from', () => {
  held!.thrown = true;
  for (const [from, lands] of [[-0.6, 0], [1.6, 1.6], [-2.6, -2.6]] as const) {
    hit.mockClear();
    bearing = from;
    snowballs.throwAt(0, 2);
    run(1.2);
    expect(hit.mock.calls).toEqual([[2, expect.closeTo(lands)]]);
    const [, splat] = parts();
    expect(splat.position.x).toBeCloseTo(FACE.x + 0.5 * Math.sin(lands));
    expect(splat.position.z).toBeCloseTo(FACE.z + 0.5 * (Math.cos(lands) - 1));
  }
});

test('an animal that does something else drops it, and a new game ends it', () => {
  snowballs.throwAt(0, 2);
  run(0.5);
  held = undefined;
  run(0.1);
  expect(run(0.05)).toBe(false);
  held = { size: 1, at: HAND, thrown: true };
  snowballs.throwAt(0, 2);
  expect(run(0.5)).toBe(true);
  snowballs.stop();
  expect(run(0.05)).toBe(false);
  expect(heard.mock.calls).toEqual([['throw']]);
});

test('with reduced motion nothing flies, but it still hits', () => {
  held!.thrown = true;
  snowballs.throwAt(0, 2);
  run(0.1, true);
  const [ball, splat, crumbs] = parts();
  expect(heard.mock.calls).toEqual([['throw'], ['hit']]);
  expect([ball.visible, splat.visible]).toEqual([false, true]);
  run(0.3, true);
  expect(Math.max(...(crumbs.instanceMatrix.array as Float32Array).filter((_, i) => i % 16 === 0))).toBe(0);
});

test('its shaders wait until there is snow', () => {
  setting.snowballs = undefined;
  effects = new Group();
  makeSnowballs({ effects, setting, onFrame: (added: typeof step) => (step = added) } as unknown as GameScene, {} as never, heard);
  expect(run(3)).toBe(false);
  expect(effects.children.every((each) => !each.visible || (each as Mesh).scale.x === 1)).toBe(true);
  setting.snowballs = snow;
  let made = false;
  for (let i = 0; i < 60; i++) made ||= !!step({ delta: 0.05 } as Frame);
  expect(made).toBe(true);
  expect(run(1)).toBe(false);
});

test('one from someone who isn’t a player goes over whoever is in between, and higher only for them', () => {
  const ball = effects.children[5]!;
  held!.thrown = true;
  const flight = (): { over: number; steps: number } => {
    aside.mockClear();
    hit.mockClear();
    snowballs.throwFromAside(2);
    expect(aside.mock.calls[0]![0].distanceTo(FACE)).toBe(0);
    let [over, steps] = [Infinity, 0];
    while (!hit.mock.calls.length && steps < 60) {
      run(0.05);
      steps++;
      if (Math.abs(ball.position.z - 1) < 0.6 && ball.visible) over = Math.min(over, ball.position.y);
    }
    expect(hit.mock.calls).toEqual([[2, expect.closeTo(0)]]);
    snowballs.stop();
    return { over, steps };
  };
  others = [{ x: 4, z: 1, top: 2.5 }, { x: 0, z: -9, top: 2.5 }, { x: FACE.x, z: FACE.z, top: 2.5 }];
  const beside = flight();
  others[0]!.x = 0;
  const between = flight();
  expect(beside.over).toBeLessThan(2.5);
  expect(between.over).toBeGreaterThan(2.5);
  expect(between.steps).toBeGreaterThan(beside.steps);

  aside.mockClear();
  setting.snowballs = undefined;
  snowballs.throwFromAside(1);
  expect(aside).not.toHaveBeenCalled();
});
