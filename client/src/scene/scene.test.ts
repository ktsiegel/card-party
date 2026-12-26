import { Box3, Group, MeshStandardNodeMaterial, QuadMesh, RenderPipeline, SpotLight } from 'three/webgpu';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Stage } from '../stage';
import type { Limits, Viewport } from '../viewport';
import { LAMPS } from './animal-light';
import { makeNightWater } from './night-water/night-water';
import { MOON } from './night-water/sky';
import { LEVELS, type Quality, TRIAL } from './quality';
import { startScene } from './scene';
import { type Frame, type MakeSetting, TABLE_TOP } from './setting';

const calm = { matches: false };
const phone = { matches: false };
/** What happened, in order. */
let calls: string[] = [];
let size: Viewport;
/** The limits on the picture's size, in each frame. */
let limits: Limits[] = [];
let frame: (now: number) => void;

const stage = {
  renderer: { shadowMap: {}, getRenderTarget() {}, setRenderTarget() {}, setAnimationLoop: async (loop: typeof frame) => (frame = loop) },
  resize(limit: Limits) {
    limits.push(limit);
    return size;
  },
} as unknown as Stage;

const makeSetting: MakeSetting = (camera) => ({
  description: 'A test',
  group: new Group(),
  darkWood: new MeshStandardNodeMaterial(),
  table: [],
  landing: { water: 0, posts: [] },
  bursts: [],
  farthest: 55,
  setQuality: ({ reflections }) => calls.push(`quality ${reflections}`),
  arrange: () => {},
  update: () => calls.push(`setting sees camera at ${camera.matrixWorld.elements[12]}`),
});

beforeEach(() => {
  calls = [];
  limits = [];
  calm.matches = phone.matches = false;
  size = { width: 800, height: 400, pixelRatio: 1 };
  vi.stubGlobal('matchMedia', (query: string) => (query.includes('reduced-motion') ? calm : phone));
  // The wood is drawn once, into a texture.
  vi.spyOn(QuadMesh.prototype, 'render').mockImplementation(() => {});
  vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => void calls.push('render'));
});

test('a frame runs the steps in order, then the setting, then draws', () => {
  const view = startScene(stage, makeSetting);
  view.onFrame(() => void calls.push('first'));
  view.onFrame(() => {
    calls.push('second');
    view.camera.position.x = 3;
  });
  frame(0);
  expect(calls).toEqual([`quality ${LEVELS.high.reflections}`, 'first', 'second', 'setting sees camera at 3', 'render']);
  expect(view.camera.aspect).toBe(2);
});

test('a setting can be swapped, and comes back as it was', () => {
  const view = startScene(stage, makeNightWater);
  const night = view.setting.group;
  const lamps = () => LAMPS.map(({ position, color }) => [position.value.toArray(), color.value.toArray()]);
  const lanterns = lamps();
  view.setQuality(LEVELS.low);
  view.useSetting((...args) => {
    LAMPS[0]!.color.value.set(5, 5, 5);
    LAMPS[1]!.position.value.set(5, 5, 5);
    return makeSetting(...args);
  });
  const other = view.setting.group;
  expect([night.parent, other.parent]).toEqual([null, view.cards.parent]);
  expect(lamps()).not.toEqual(lanterns);
  view.useSetting(makeNightWater);
  expect(view.setting.group).toBe(night);
  expect([night.parent, other.parent]).toEqual([view.cards.parent, null]);
  expect(lamps()).toEqual(lanterns);

  calls = [];
  view.useSetting(makeSetting);
  expect(calls).toEqual([`quality ${LEVELS.low.reflections}`]);
  view.useSetting(makeSetting); // Already in use.
  frame(0);
  expect(calls.slice(1).map((call) => call.split(' ')[0])).toEqual(['setting', 'render']);
});

test('what only one setting has goes when it does', () => {
  const sit = () => 1;
  const view = startScene(stage, makeNightWater);
  const makeOther: MakeSetting = (...args) => ({ ...makeSetting(...args), sit, dry: true });
  view.useSetting(makeOther);
  expect(view.setting.sit).toBe(sit);
  view.useSetting(makeNightWater);
  expect(view.setting.sit).toBeUndefined();
  expect(view.setting.dry).toBeUndefined();
  view.useSetting(makeOther);
  expect(view.setting.sit).toBe(sit);
});

test('the clock skips long pauses, and stands still with reduced motion', () => {
  const seen: Frame[] = [];
  startScene(stage, makeSetting).onFrame((each) => void seen.push(each));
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
  const seen: Quality[] = [];
  view.onFrame(({ quality }) => void seen.push(quality));
  let now = 0;
  const run = (frames: number): void => {
    for (let i = 0; i < frames; i++) frame((now += 40));
  };
  run(1000);
  expect([...new Set(limits)]).toEqual([LEVELS.medium, LEVELS.low]);
  expect([...new Set(seen)]).toEqual([LEVELS.medium, LEVELS.low]);
  expect(calls.filter((call) => call.startsWith('quality'))).toEqual([LEVELS.medium, LEVELS.low].map(({ reflections }) => `quality ${reflections}`));

  view.setQuality(LEVELS.high);
  run(1000);
  expect(seen.at(-1)).toBe(LEVELS.high);
});

test('steps can tell when the picture changes size', () => {
  const seen: Viewport[] = [];
  startScene(stage, makeSetting).onFrame(({ viewport }) => void seen.push(viewport));
  frame(0);
  frame(16);
  size = { width: 400, height: 800, pixelRatio: 1 };
  frame(32);
  expect(seen[1]).toBe(seen[0]);
  expect(seen[2]).toBe(size);
});

test('the projection follows the field of view that a step sets', () => {
  const view = startScene(stage, makeSetting);
  view.onFrame(() => void (view.camera.fov = 90));
  frame(0);
  // At 90 degrees the top edge is one unit up for each unit away, and the picture is twice as wide as tall.
  expect(view.camera.projectionMatrix.elements[5]).toBeCloseTo(1);
  expect(view.camera.projectionMatrix.elements[0]).toBeCloseTo(0.5);
});

/** Refreshes a screen for some seconds, and answers the times of those that got a new frame. */
function refresh(from: number, seconds: number, rate = 60): number[] {
  const drawn: number[] = [];
  for (let i = 1; i <= seconds * rate; i++) {
    const now = from + (i * 1000) / rate;
    calls = [];
    frame(now);
    if (calls.includes('render')) drawn.push(now);
  }
  return drawn;
}

test.each([60, 120])('on a screen with %i a second, 60 frames come while something moves, and 30 once all is calm', (rate) => {
  const view = startScene(stage, makeSetting);
  let moving = false;
  view.onFrame(() => moving);
  view.onFrame(() => {});
  frame(0);
  const perSecond = (from: number): number => refresh(from, 5, rate).length / 5;
  expect(perSecond(0)).toBeCloseTo(60, 0); // To try out the device.
  refresh(5000, TRIAL, rate);
  expect(perSecond(30_000)).toBeCloseTo(30, 0);
  moving = true;
  expect(perSecond(35_000)).toBeGreaterThan(59);
  moving = false;
  refresh(40_000, 1, rate);
  expect(perSecond(41_000)).toBeCloseTo(30, 0);
  view.setQuality(LEVELS.high);
  expect(perSecond(46_000)).toBeCloseTo(60, 0);
});

test('calm frames are not taken for a slow device', () => {
  const view = startScene(stage, makeSetting);
  const seen: Quality[] = [];
  view.onFrame(({ quality }) => void seen.push(quality));
  frame(0);
  refresh(0, 120);
  expect([...new Set(seen)]).toEqual([LEVELS.high]);
});

test("the lamp's shadow is redrawn in every frame while something moves, and in some once all is calm", () => {
  const view = startScene(stage, makeNightWater);
  view.setQuality(LEVELS.low);
  const lamp = view.setting.group.children.find((child) => child instanceof SpotLight)!;
  let moving = true;
  view.onFrame(() => moving);
  const drawn = (from: number): string =>
    Array.from({ length: 8 }, (_, i) => {
      lamp.shadow.needsUpdate = false;
      frame(from + i * 34);
      return lamp.shadow.needsUpdate ? 'x' : '.';
    }).join('');
  frame(0);
  expect(drawn(34)).toBe('xxxxxxxx');
  refresh(1000, TRIAL + 1);
  expect(drawn(30_000)).toBe('xxxxxxxx');
  moving = false;
  refresh(31_000, 1);
  expect(drawn(33_000)).toMatch(/^\.*x\.\.\.x\.*$/);
  moving = true; // It answers so in the first of these frames.
  expect(drawn(34_000)).toBe('xxxxxxxx');
});

test('the moon stays where it was put while the camera moves', () => {
  const view = startScene(stage, makeNightWater);
  view.onFrame(() => void (view.camera.rotation.y = 1));
  view.setting.arrange({ table: { x: 6, z: 3 }, viewport: size, panels: [] });
  const placed = MOON.value.clone();
  frame(0);
  size = { ...size };
  frame(16);
  expect(MOON.value).toEqual(placed);
});

test('the dock holds its table, whatever its size, and tells others what stands on it', () => {
  const { setting } = startScene(stage, makeNightWater);
  const { deck, posts } = setting.landing;
  // The widest and the deepest tables of the look test, both for five players.
  for (const table of [{ x: 7.29, z: 2.77 }, { x: 5.85, z: 2.97 }]) {
    setting.arrange({ table, viewport: size, panels: [] });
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

  // The bomb breaks the table anew when its shape changes, which takes a while.
  const shapes = (): string[] => setting.table.map(({ geometry }) => geometry.uuid);
  const before = shapes();
  const table = { x: 5.85, z: 2.97 };
  setting.arrange({ table, viewport: { width: 400, height: 800, pixelRatio: 2 }, panels: [{ left: 0, right: 10, top: 0, bottom: 10 }] });
  expect(shapes()).toEqual(before);
  setting.arrange({ table: { ...table, x: 6 }, viewport: size, panels: [] });
  expect(shapes()).not.toEqual(before);
});
