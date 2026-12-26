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
/** Whether the ball goes over whoever is hit, in so many seconds. Undefined unless they duck. */
let under: (soon: number) => boolean | undefined;
let others: { x: number; z: number; top: number }[];
const aside = vi.fn();
/** Flat snow, up to a wall far behind the face. */
const snow = { meets: ({ y, z }: Vector3) => (y <= 0 ? new Vector3(0, 1, 0) : z < -40 ? new Vector3(0, 0, 1) : undefined), throwAt: aside, held: () => held };
const setting: { snowballs?: typeof snow } = {};
/** From how far round the head the ball comes. */
let bearing: number;
const [play, hit, throwAt, heard] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];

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
  under = () => undefined;
  others = [];
  bearing = 0.4;
  held = { size: 1, at: HAND, thrown: false };
  const seats = {
    play,
    hit,
    bearing: () => bearing,
    throwAt,
    snowball: () => held,
    under: (_: number, soon: number) => under(soon),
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
  run(0.5, true);
  const [ball, splat, crumbs] = parts();
  expect([ball.visible, splat.visible]).toEqual([false, false]);
  run(0.5, true);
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

test('it falls evenly all the way, over the head of someone who ducks, and bursts in the snow behind', () => {
  const [ball, splat] = parts();
  held!.thrown = true;
  under = () => true;
  snowballs.throwAt(0, 2);
  expect(snowballs.comesAt(2)).toBe(true);
  expect(snowballs.comesAt(1)).toBe(false);
  run(0.05);
  const [heights, along] = [[] as number[], [] as number[]];
  let over = Infinity;
  while (!splat.visible) {
    run(0.05);
    if (!ball.visible) break;
    heights.push(ball.position.y);
    along.push(ball.position.z);
    if (ball.position.z < FACE.z && over === Infinity) over = ball.position.y;
  }
  // As high as the face was, and not on the way down to where that is now.
  expect(over).toBeGreaterThan(FACE.y - 0.35);
  const steps = (list: number[]) => list.slice(1).map((each, i) => each - list[i]!);
  for (const each of steps(along)) expect(each).toBeCloseTo(steps(along)[0]!, 5);
  const falls = steps(steps(heights));
  for (const each of falls) expect(each).toBeCloseTo(-12 * 0.05 ** 2, 5);
  expect(falls.length).toBeGreaterThan(10);

  expect(hit).not.toHaveBeenCalled();
  expect(snowballs.comesAt(2)).toBe(false);
  expect(splat.position.y).toBeCloseTo(0, 0);
  expect(splat.position.z).toBeLessThan(FACE.z - 1.5);
  run(2);
  expect(splat.visible).toBe(true);
  expect(run(2)).toBe(false);
  expect(heard.mock.calls).toEqual([['throw'], ['miss']]);
});

test('someone who ducks too late, or is up again too soon, is hit', () => {
  held!.thrown = true;
  under = () => false;
  snowballs.throwAt(0, 2);
  run(1.2);
  expect(hit.mock.calls).toEqual([[2, expect.closeTo(0)]]);
  expect(parts()[1].position.distanceTo(FACE)).toBe(0);
});

test('one from someone who isn’t a player makes those in between duck, but not those beside its way', () => {
  others = [{ x: 0, z: 1, top: 2.5 }, { x: 4, z: 1, top: 2.5 }, { x: 0, z: -5, top: 2.5 }];
  snowballs.throwFromAside(2);
  expect(aside.mock.calls[0]![0].distanceTo(FACE)).toBe(0);
  expect(snowballs.comesAt(2)).toBe(true);
  run(2.4);
  expect(play).not.toHaveBeenCalled();
  run(0.3);
  expect(play.mock.calls).toEqual([[0, 'duck']]);
  held!.thrown = true;
  run(1.2);
  expect(hit).toHaveBeenLastCalledWith(2, expect.closeTo(0));

  snowballs.stop();
  aside.mockClear();
  setting.snowballs = undefined;
  snowballs.throwFromAside(1);
  expect(aside).not.toHaveBeenCalled();
  expect(snowballs.comesAt(1)).toBe(false);
});
