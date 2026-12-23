import { Box3, Group, MeshStandardNodeMaterial, QuadMesh, RenderPipeline } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Stage } from '../stage';
import type { Viewport } from '../viewport';
import { makeNightWater } from './night-water/night-water';
import { LEVELS } from './quality';
import { startScene } from './scene';
import { type Frame, type MakeSetting, TABLE_TOP } from './setting';

const calm = { matches: false };
const phone = { matches: false };
/** What happened, in order. */
let calls: string[] = [];
let sizes: (Viewport | null)[] = [];
/** The pixel ratio limit in each frame. */
let ratios: number[] = [];
let frame: (now: number) => void;

const stage = {
  renderer: { shadowMap: {}, getRenderTarget() {}, setRenderTarget() {}, setAnimationLoop: async (loop: typeof frame) => (frame = loop) },
  resize(ratio: number) {
    ratios.push(ratio);
    return sizes.shift() ?? null;
  },
} as unknown as Stage;

const makeSetting: MakeSetting = (camera) => ({
  description: 'A test',
  group: new Group(),
  darkWood: new MeshStandardNodeMaterial(),
  table: [],
  landing: { water: 0, posts: [] },
  setQuality: ({ reflections }) => calls.push(`quality ${reflections}`),
  arrange: () => {},
  update: () => calls.push(`setting sees camera at ${camera.matrixWorld.elements[12]}`),
});

beforeEach(() => {
  calls = [];
  ratios = [];
  calm.matches = phone.matches = false;
  sizes = [{ width: 800, height: 400, pixelRatio: 1 }];
  vi.stubGlobal('matchMedia', (query: string) => (query.includes('reduced-motion') ? calm : phone));
  // The wood is drawn once, into a texture.
  vi.spyOn(QuadMesh.prototype, 'render').mockImplementation(() => {});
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
  expect(calls).toEqual([`quality ${LEVELS.high.reflections}`, 'first', 'second', 'setting sees camera at 3', 'render']);
  expect(view.camera.aspect).toBe(2);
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

test('a phone starts at medium and goes down if frames stay slow, unless the quality is fixed', () => {
  phone.matches = true;
  const view = startScene(stage, makeSetting);
  let now = 0;
  const run = (frames: number): void => {
    for (let i = 0; i < frames; i++) frame((now += 33));
  };
  run(1000);
  expect(ratios[0]).toBe(LEVELS.medium.pixelRatio);
  expect(ratios.at(-1)).toBe(LEVELS.low.pixelRatio);
  expect(calls.filter((call) => call.startsWith('quality'))).toEqual([LEVELS.medium, LEVELS.low].map(({ reflections }) => `quality ${reflections}`));

  view.setQuality(LEVELS.high);
  run(1000);
  expect(ratios.at(-1)).toBe(LEVELS.high.pixelRatio);
});

test('steps can tell when the picture changes size', () => {
  const seen: Viewport[] = [];
  startScene(stage, makeSetting).onFrame(({ viewport }) => seen.push(viewport));
  sizes.push(null, { width: 400, height: 800, pixelRatio: 1 });
  for (const now of [0, 16, 32]) frame(now);
  expect(seen[1]).toBe(seen[0]);
  expect(seen[2]).not.toBe(seen[0]);
});

test('the dock holds its table, whatever its size, and tells others what stands on it', () => {
  const { setting } = startScene(stage, makeNightWater);
  const { deck, posts } = setting.landing;
  // The widest and the deepest tables of the look test, both for five players.
  for (const table of [{ x: 7.29, z: 2.77 }, { x: 5.85, z: 2.97 }]) {
    setting.arrange({ table, panels: [] });
    setting.group.updateMatrixWorld(true);
    const [top, ...rest] = setting.table.map((mesh) => new Box3().setFromObject(mesh, true));
    expect(top!.max.y).toBeCloseTo(TABLE_TOP, 1);
    expect(top!.max.x).toBeCloseTo(table.x, 0);
    expect(top!.max.z).toBeCloseTo(table.z, 0);
    for (const { min, max } of rest) {
      // The frame and the legs are under the top, and on the dock.
      expect(max.y).toBeLessThan(TABLE_TOP);
      expect(min.x > deck!.left && max.x < deck!.right && min.z > deck!.back && max.z < deck!.front).toBe(true);
    }
    // Neither the posts nor the lanterns touch the table.
    for (const { x, z, radius } of posts) expect((x / (table.x + radius)) ** 2 + (z / (table.z + radius)) ** 2).toBeGreaterThan(1);
  }
  frame(0);
  setting.setQuality(LEVELS.low);
  expect(calls).toEqual(['render']);
});
