import { Group, type InstancedBufferGeometry, Mesh } from 'three/webgpu';
import { beforeEach, expect, test } from 'vitest';
import { LEVELS } from './quality';
import { makeRain, POURS, type Rain } from './rain';
import type { GameScene } from './scene';
import type { Frame } from './setting';

let rain: Rain;
let cloud: Mesh;
let water: Mesh;
let step: (frame: Frame) => boolean | void;

/** Runs frames of 0.05 seconds, and answers for how long the cloud showed. */
function run(seconds: number, more: Partial<Frame> = {}): number {
  let shown = 0;
  for (let i = 0; i < Math.round(seconds * 20); i++) {
    step({ seconds: i / 20, delta: 0.05, still: false, quality: LEVELS.high, ...more } as Frame);
    if (cloud.visible) shown += 0.05;
  }
  return shown;
}

beforeEach(() => {
  const effects = new Group();
  const setting = { landing: { water: -0.6, posts: [] } };
  rain = makeRain({ effects, setting, onFrame: (added: typeof step) => (step = added) } as unknown as GameScene);
  [cloud, water] = effects.children as [Mesh, Mesh];
  run(2); // Its shaders are made ahead, too small to see.
});

test('it rains for as long as an animal cries, and then the cloud goes', () => {
  expect(run(1)).toBe(0);
  rain.pour(false);
  run(1);
  expect(cloud.scale.x).toBeGreaterThan(1);
  expect(water.visible).toBe(true);
  const left = run(9);
  expect(left + 1).toBeGreaterThan(POURS);
  expect(left + 1).toBeLessThan(POURS + 1);
  expect(cloud.visible || water.visible).toBe(false);
});

test('it never draws endless drops, not even while its shaders are made, as WebGPU stops at that', () => {
  const { instanceCount } = water.geometry as InstancedBufferGeometry;
  expect(instanceCount).toBeGreaterThan(0);
  expect(instanceCount).toBeLessThan(1000);
});

test('more tears while it rains make it go on, with the same cloud', () => {
  rain.pour(false);
  run(2);
  const { x } = cloud.scale;
  rain.pour(false);
  run(0.05);
  expect(cloud.scale.x).toBeCloseTo(x, 0);
  expect(run(9)).toBeGreaterThan(POURS);
});

test('it rains twice as long over the long tears after the bomb', () => {
  rain.pour(true, true);
  const shown = run(15);
  expect(shown).toBeGreaterThan(2 * POURS);
  expect(shown).toBeLessThan(2 * POURS + 1);
});

test('a new game ends it', () => {
  rain.pour(false);
  run(1);
  rain.stop();
  expect(run(1)).toBe(0);
});

test('nothing moves with reduced motion, and slow devices draw fewer drops', () => {
  const drops = () => (water.geometry as InstancedBufferGeometry).instanceCount;
  rain.pour(false);
  run(0.5);
  const most = drops();
  const still = { seconds: 20, still: true, quality: LEVELS.low };
  run(0.5, still);
  const before = [...cloud.scale.toArray(), ...cloud.position.toArray()];
  run(1, still);
  expect([...cloud.scale.toArray(), ...cloud.position.toArray()]).toEqual(before);
  expect(drops()).toBeLessThan(most / 2);
  expect(run(9, still)).toBeLessThan(POURS);
});

test('it asks for smooth frames while it rains, and for no more after', () => {
  const frame = { seconds: 0, delta: 0.05, still: false, quality: LEVELS.high } as Frame;
  expect(step(frame)).toBe(false);
  rain.pour(false);
  expect(step(frame)).toBe(true);
  run(9);
  expect(step(frame)).toBe(false);
});

test('WebGPU can draw it while its shaders are made, before it ever rained', () => {
  expect((water.geometry as InstancedBufferGeometry).instanceCount).toBeLessThan(Infinity);
});
