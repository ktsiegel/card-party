import { Group, RenderPipeline } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Stage } from '../stage';
import type { Viewport } from '../viewport';
import { makeNightWater } from './night-water/night-water';
import { FULL } from './quality';
import { startScene } from './scene';
import type { Frame, MakeSetting } from './setting';

const calm = { matches: false };
/** What happened, in order. */
let calls: string[] = [];
let sizes: (Viewport | null)[] = [];
let frame: (now: number) => void;

const stage = {
  renderer: { shadowMap: {}, setAnimationLoop: async (loop: typeof frame) => (frame = loop) },
  resize: () => sizes.shift() ?? null,
} as unknown as Stage;

const makeSetting: MakeSetting = (camera) => ({
  description: 'A test',
  group: new Group(),
  setQuality: ({ reflections }) => calls.push(`quality ${reflections}`),
  arrange: () => {},
  update: () => calls.push(`setting sees camera at ${camera.matrixWorld.elements[12]}`),
});

beforeEach(() => {
  calls = [];
  calm.matches = false;
  sizes = [{ width: 800, height: 400, pixelRatio: 1 }];
  vi.stubGlobal('matchMedia', () => calm);
  vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => void calls.push('render'));
});

test('a frame runs the steps in order, then the setting, then draws', () => {
  const view = startScene(stage, makeSetting);
  view.onFrame(() => calls.push('first'));
  view.onFrame(() => {
    calls.push('second');
    view.camera.position.x = 3;
  });
  frame(0);
  expect(calls).toEqual([`quality ${FULL.reflections}`, 'first', 'second', 'setting sees camera at 3', 'render']);
  expect(view.camera.aspect).toBe(2);
  view.setQuality({ reflections: 0.25 });
  expect(calls.at(-1)).toBe('quality 0.25');
});

test('the clock skips long pauses, and stands still with reduced motion', () => {
  const seen: Frame[] = [];
  startScene(stage, makeSetting).onFrame((each) => seen.push(each));
  frame(1000);
  frame(1050);
  frame(9000);
  calm.matches = true;
  frame(9050);
  const start = seen[0]!.seconds;
  expect(seen.map(({ seconds }) => +(seconds - start).toFixed(3))).toEqual([0, 0.05, 0.15, 0.15]);
  expect(seen.map(({ delta }) => delta)).toEqual([0, 0.05, 0.1, 0.05]);
  expect(seen.at(-1)!.still).toBe(true);
});

test('steps can tell when the picture changes size', () => {
  const seen: Viewport[] = [];
  startScene(stage, makeSetting).onFrame(({ viewport }) => seen.push(viewport));
  sizes.push(null, { width: 400, height: 800, pixelRatio: 1 });
  for (const now of [0, 16, 32]) frame(now);
  expect(seen[1]).toBe(seen[0]);
  expect(seen[2]).not.toBe(seen[0]);
});

test('the lake works as a setting', () => {
  const view = startScene(stage, makeNightWater);
  view.setting.arrange({ table: { x: 6, z: 2.5 }, panels: [] });
  frame(0);
  view.setQuality({ reflections: 0.25 });
  expect(calls).toEqual(['render']);
  expect(view.setting.description).not.toBe('');
});
