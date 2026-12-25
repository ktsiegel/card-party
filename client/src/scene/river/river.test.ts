import { Box3, PerspectiveCamera, QuadMesh, SpotLight, Vector3, type WebGPURenderer } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { LEVELS } from '../quality';
import { type Frame, TABLE_TOP } from '../setting';
import { CLEAR, curveAt, RIVER, wider } from './course';
import { makeRiver } from './river';

const viewport = { width: 800, height: 400, pixelRatio: 1 };

function river(camera = new PerspectiveCamera()) {
  // The wood is drawn once, into a texture.
  vi.spyOn(QuadMesh.prototype, 'render').mockImplementation(() => {});
  // So are the leaves.
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  return makeRiver(camera, { getRenderTarget() {}, setRenderTarget() {} } as unknown as WebGPURenderer);
}

test.each([{ x: 7.29, z: 2.77 }, { x: 5.1, z: 2.83 }])('the raft fits the table, and floats on its logs (%o)', (table) => {
  const setting = river();
  setting.arrange({ table, viewport, panels: [] });
  setting.group.updateMatrixWorld(true);
  const [deck, logs] = setting.table.map((mesh) => new Box3().setFromObject(mesh, true)) as [Box3, Box3];
  expect(deck.max.y).toBeCloseTo(TABLE_TOP, 1);
  expect(deck.max.x).toBeGreaterThan(table.x - 0.15);
  expect(deck.max.x).toBeLessThan(table.x + 0.15);
  expect(deck.max.z).toBeCloseTo(table.z * 0.9, 1);
  expect(deck.min.y).toBeGreaterThan(RIVER);
  expect(logs.max.y).toBeLessThan(TABLE_TOP);
  expect(logs.min.y).toBeLessThan(RIVER);
  expect(logs.max.y).toBeGreaterThan(deck.min.y);
});

test('the river grows as wide as the animals in the lobby need, and shrinks again for the game', () => {
  const camera = new PerspectiveCamera(50, 820 / 700);
  camera.position.set(0, 6.6, 10.46);
  camera.lookAt(0, 0, -4);
  camera.updateMatrixWorld();
  const setting = river(camera);
  const table = { x: 6.1, z: 2.5 };
  const place = (left: number) => ({ left, right: left + 140, top: 280, bottom: 330 });
  /** Where the water is that shows at a point of the page. */
  const waterAt = (x: number, y: number): Vector3 => {
    const ahead = new Vector3((x / 820) * 2 - 1, 1 - (y / 700) * 2, 0.5).unproject(camera).sub(camera.position);
    return ahead.multiplyScalar((RIVER - camera.position.y) / ahead.y).add(camera.position);
  };
  const arrange = (floating?: ReturnType<typeof place>[]) => setting.arrange({ table, viewport: { width: 820, height: 700, pixelRatio: 1 }, panels: [], floating });
  arrange([place(20), place(660)]);
  expect(wider.value).toBeGreaterThan(0);
  for (const x of [20, 800]) {
    const at = waterAt(x, 305);
    expect(Math.abs(at.x - curveAt(at.z))).toBeLessThan(CLEAR + wider.value);
  }
  // Already wide enough for those in the middle.
  arrange([place(340)]);
  expect(wider.value).toBe(0);
  arrange([place(20), place(660)]);
  arrange();
  expect(wider.value).toBe(0);
});

test("the daylight's shadow is redrawn when it is asked for, even at the lowest quality", () => {
  const setting = river();
  setting.setQuality(LEVELS.low);
  const daylight = setting.group.children.find((child) => child instanceof SpotLight)!;
  expect(daylight.shadow.mapSize.x).toBe(LEVELS.low.shadows);
  for (const shadows of [true, false, true]) {
    daylight.shadow.needsUpdate = false;
    setting.update({} as Frame, shadows);
    expect(daylight.shadow.needsUpdate).toBe(shadows);
  }
});
